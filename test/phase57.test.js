// Phase 57: the visual Query Builder — SQL per dialect from tables, joins (from foreign keys, and outer joins read
// from either side), columns, aliases, sort, GROUP BY / aggregates (WHERE vs HAVING), OR filters, DISTINCT and
// TOP / LIMIT / FETCH; and the generated SQL run on SQLite (and PostgreSQL / MariaDB when the test servers run).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const net = require('net');

const ctx = { console, DBX: {}, commands: {}, window: {} };
vm.createContext(ctx);
vm.runInContext(`${fs.readFileSync(path.join(__dirname, '..', 'renderer', 'querybuilder.js'), 'utf8')}\nthis.L = { qbSql, qbAddTable, qbRemoveTable, qbToggleColumn };`, ctx);
const L = ctx.L;
const port = (p) => new Promise((r) => { const s = net.connect(p, '127.0.0.1'); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });

const customers = { name: 'customers', type: 'table', columns: [{ name: 'id', pk: true }, { name: 'name' }, { name: 'country' }], foreignKeys: [] };
const orders = { name: 'orders', type: 'table', columns: [{ name: 'id', pk: true }, { name: 'customer_id' }, { name: 'total' }, { name: 'status' }], foreignKeys: [{ from: 'customer_id', table: 'customers', to: 'id' }] };
const lines = { name: 'order_lines', type: 'table', columns: [{ name: 'id', pk: true }, { name: 'order_id' }, { name: 'qty' }], foreignKeys: [{ from: 'order_id', table: 'orders', to: 'id' }] };
const model = () => ({ tables: [], joins: [], cols: [], distinct: false, top: 0 });

test('tables, the join from the foreign key, columns, aliases, sort', () => {
  const m = model();
  const c = L.qbAddTable(m, customers);
  const o = L.qbAddTable(m, orders);
  assert.strictEqual(m.joins.length, 1, 'the foreign key became a join');
  L.qbToggleColumn(m, c.id, 'name', true);
  L.qbToggleColumn(m, o.id, 'total', true);
  m.cols[1].alias = 'amount';
  m.cols[1].sort = 'DESC'; m.cols[1].sortOrder = 1;
  m.cols[0].sort = 'ASC'; m.cols[0].sortOrder = 2;
  assert.strictEqual(L.qbSql(m, 'postgres'), 'SELECT "customers"."name",\n       "orders"."total" AS "amount"\nFROM "customers"\nINNER JOIN "orders" ON "customers"."id" = "orders"."customer_id"\nORDER BY "amount" DESC, "customers"."name" ASC');
  m.top = 10;
  assert.match(L.qbSql(m, 'mssql'), /^SELECT TOP \(10\) \[customers\]\.\[name\]/);
  assert.match(L.qbSql(m, 'mysql'), /FROM `customers`\nINNER JOIN `orders` ON `customers`\.`id` = `orders`\.`customer_id`[\s\S]*\nLIMIT 10$/);
  assert.match(L.qbSql(m, 'oracle'), /\nFETCH FIRST 10 ROWS ONLY$/);
  m.joins[0].type = 'LEFT';
  assert.match(L.qbSql(m, 'sqlite'), /LEFT OUTER JOIN "orders" ON/);
  // the same LEFT join seen from the table that was added first: written as RIGHT from there
  const m2 = model();
  const o2 = L.qbAddTable(m2, orders);
  L.qbAddTable(m2, customers);
  m2.joins[0].type = 'LEFT';
  L.qbToggleColumn(m2, o2.id, 'id', true);
  assert.match(L.qbSql(m2, 'postgres'), /FROM "orders"\nRIGHT OUTER JOIN "customers" ON "orders"\."customer_id" = "customers"\."id"/);
});

test('GROUP BY, aggregates, WHERE vs HAVING, OR, DISTINCT, three tables, a table twice, no join', () => {
  const m = model();
  const c = L.qbAddTable(m, customers);
  const o = L.qbAddTable(m, orders);
  const l = L.qbAddTable(m, lines);
  assert.strictEqual(m.joins.length, 2);
  L.qbToggleColumn(m, c.id, 'country', true);
  m.cols[0].agg = 'Group By';
  L.qbToggleColumn(m, o.id, 'total', true);
  Object.assign(m.cols[1], { agg: 'SUM', alias: 'revenue', filter: '> 100' });
  L.qbToggleColumn(m, l.id, 'qty', true);
  Object.assign(m.cols[2], { agg: 'COUNT', alias: 'n' });
  L.qbToggleColumn(m, o.id, 'status', true);
  Object.assign(m.cols[3], { out: false, filter: "'paid'", or: "'shipped'" });
  assert.strictEqual(L.qbSql(m, 'postgres'), [
    'SELECT "customers"."country",',
    '       SUM("orders"."total") AS "revenue",',
    '       COUNT("order_lines"."qty") AS "n"',
    'FROM "customers"',
    'INNER JOIN "orders" ON "customers"."id" = "orders"."customer_id"',
    'INNER JOIN "order_lines" ON "orders"."id" = "order_lines"."order_id"',
    'WHERE ("orders"."status" = \'paid\' OR "orders"."status" = \'shipped\')',
    'GROUP BY "customers"."country"',
    'HAVING SUM("orders"."total") > 100'].join('\n'));
  const m2 = model();
  const a = L.qbAddTable(m2, customers);
  const b = L.qbAddTable(m2, customers);
  assert.strictEqual(b.alias, 'customers2');
  L.qbToggleColumn(m2, a.id, 'country', true);
  m2.distinct = true;
  assert.strictEqual(L.qbSql(m2, 'sqlite'), 'SELECT DISTINCT "customers"."country"\nFROM "customers"\nCROSS JOIN "customers" AS "customers2"');
  L.qbRemoveTable(m2, b.id);
  assert.strictEqual(m2.tables.length, 1);
  L.qbToggleColumn(m2, a.id, '*', true);
  assert.match(L.qbSql(m2, 'sqlite'), /"customers"\."\*"|"customers"\.\*/);
  assert.strictEqual(L.qbSql(model(), 'sqlite'), '');
});

test('the SQL runs: SQLite (and PostgreSQL / MariaDB with the test servers)', async () => {
  const D = require('../main/database');
  const S = require('../main/dbserver');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova57-'));
  const ddl = "CREATE TABLE customers (id INTEGER PRIMARY KEY, name VARCHAR(40), country VARCHAR(20)); CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), total NUMERIC(10,2), status VARCHAR(10)); INSERT INTO customers VALUES (1,'Ann','SA'),(2,'Bob','SA'),(3,'Cy','EG'),(4,'Di','EG'); INSERT INTO orders VALUES (1,1,80,'paid'),(2,1,50,'shipped'),(3,2,500,'paid'),(4,3,20,'paid'),(5,3,300,'open');";
  const m = model();
  const c = L.qbAddTable(m, customers);
  const o = L.qbAddTable(m, orders);
  m.joins[0].type = 'LEFT';
  L.qbToggleColumn(m, c.id, 'country', true); m.cols[0].agg = 'Group By'; m.cols[0].sort = 'ASC'; m.cols[0].sortOrder = 1;
  L.qbToggleColumn(m, o.id, 'total', true); Object.assign(m.cols[1], { agg: 'SUM', alias: 'revenue' });
  L.qbToggleColumn(m, o.id, 'id', true); Object.assign(m.cols[2], { agg: 'COUNT', alias: 'orders' });
  const want = [['EG', 320, 2], ['SA', 630, 3]];
  const file = path.join(dir, 's.db');
  await D.create(file);
  await D.query(file, ddl);
  let r = await D.query(file, L.qbSql(m, 'sqlite'));
  assert.deepStrictEqual(r.results[0].rows.map((x) => [x[0], Number(x[1]), Number(x[2])]), want);
  const servers = [];
  if (await port(5433)) { S.init({ app: { getPath: () => dir } }); await S.connect('postgres://postgres@127.0.0.1:5433/postgres', 'novapass', 'session'); servers.push(['postgres', 'postgres://postgres@127.0.0.1:5433/postgres']); }
  if (await port(3306)) { await S.connect('mysql://nova@127.0.0.1:3306/nova50', 'novapass', 'session'); servers.push(['mysql', 'mysql://nova@127.0.0.1:3306/nova50']); }
  for (const [d, url] of servers) {
    await S.query(url, 'DROP TABLE IF EXISTS orders', 1); await S.query(url, 'DROP TABLE IF EXISTS customers', 1);
    for (const stmt of ddl.split(';').map((x) => x.trim()).filter(Boolean)) { const x = await S.query(url, stmt, 1); assert.ok(!x.error, `${d}: ${x.error}`); }
    r = await S.query(url, L.qbSql(m, d), 10);
    assert.ok(!r.error, `${d}: ${r.error}`);
    assert.deepStrictEqual(r.results[0].rows.map((x) => [x[0], Number(x[1]), Number(x[2])]), want, d);
    await S.query(url, 'DROP TABLE IF EXISTS orders', 1); await S.query(url, 'DROP TABLE IF EXISTS customers', 1);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
