// Phase 56: Navicat / DBeaver features — the table data editor's SQL (pages per dialect, filter, sort, count), export
// formats, TSV paste parsing, the pending-change SQL preview; Data Transfer's type translation, table specs and
// parent-first order; Structure Synchronization's differences — and, with the test servers, a SQLite table copied
// into PostgreSQL and MariaDB and a schema made like another.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const net = require('net');

const R = (f) => fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8');
const ctx = { console, DBX: {}, commands: {}, window: {}, bus: { on() {} }, dbxLoad() {}, dbxObjMenuExtras: () => [], dbdIsSql: () => true, load: (k, d) => d, store() {} };
vm.createContext(ctx);
vm.runInContext(`${R('dbdesign.js')}\n${R('tabledata.js')}\n${R('dbtransfer.js')}\nthis.L = { tdPageSql, tdExport, tdParseTsv, tdLiteral, tdFull, tdTableRef, dtCategory, dtType, dtSpec, dtOrder, dtDiff, dtDefault, dbdCreateSql };`, ctx);
const J = (x) => (x && typeof x === 'object' ? JSON.parse(JSON.stringify(x)) : x);
const L = Object.fromEntries(Object.entries(ctx.L).map(([k, f]) => [k, (...a) => J(f(...a))]));
const port = (p) => new Promise((r) => { const s = net.connect(p, '127.0.0.1'); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });

const orders = { name: 'orders', schema: null, type: 'table', columns: [{ name: 'id', type: 'INTEGER', pk: true, notNull: true, default: null }, { name: 'customer_id', type: 'INTEGER' }, { name: 'total', type: 'NUMERIC(10,2)', default: '0' }, { name: 'note', type: 'TEXT' }], foreignKeys: [{ from: 'customer_id', table: 'customers', to: 'id' }] };

test('table data editor: a page of rows per dialect, with filter and sort; the count', () => {
  const base = { o: orders, filter: '', sort: null, size: 200, page: 0 };
  assert.deepStrictEqual(L.tdPageSql({ ...base, d: 'sqlite' }), { rows: 'SELECT * FROM "orders" LIMIT 200', count: 'SELECT COUNT(*) AS n FROM "orders"' });
  assert.strictEqual(L.tdPageSql({ ...base, d: 'postgres', filter: 'total > 10', sort: { col: 'total', dir: 'desc' }, page: 2 }).rows, 'SELECT * FROM "orders" WHERE total > 10 ORDER BY "total" DESC LIMIT 200 OFFSET 400');
  assert.strictEqual(L.tdPageSql({ ...base, d: 'mysql', sort: { col: 'note', dir: 'asc' } }).rows, 'SELECT * FROM `orders` ORDER BY `note` ASC LIMIT 200');
  assert.strictEqual(L.tdPageSql({ ...base, d: 'mssql', page: 1, size: 100 }).rows, 'SELECT * FROM [orders] ORDER BY [id] OFFSET 100 ROWS FETCH NEXT 100 ROWS ONLY');
  assert.strictEqual(L.tdPageSql({ ...base, d: 'oracle' }).rows, 'SELECT * FROM "orders" OFFSET 0 ROWS FETCH NEXT 200 ROWS ONLY');
  assert.strictEqual(L.tdPageSql({ ...base, d: 'postgres', filter: 'x = 1' }).count, 'SELECT COUNT(*) AS n FROM "orders" WHERE x = 1');
  assert.strictEqual(L.tdFull({ name: 'sales.targets', schema: 'sales', columns: [] }, 'postgres'), '"sales"."targets"');
  assert.strictEqual(L.tdLiteral("it's", 'postgres'), "'it''s'");
  assert.strictEqual(L.tdLiteral('café', 'mssql'), "N'café'");
  assert.strictEqual(L.tdLiteral(null, 'mysql'), 'NULL');
});

test('export formats and TSV paste', () => {
  const cols = ['id', 'name', 'note'];
  const rows = [[1, 'Ann, "A"', null], [2, 'Bob\nJr', 'x|y']];
  assert.strictEqual(L.tdExport('csv', cols, rows), 'id,name,note\r\n1,"Ann, ""A""",\r\n2,"Bob\nJr",x|y\r\n');
  assert.strictEqual(L.tdExport('tsv', cols, [[1, 'a\tb', 'c']]), 'id\tname\tnote\r\n1\t"a\tb"\tc\r\n');
  assert.deepStrictEqual(JSON.parse(L.tdExport('json', cols, rows)), [{ id: 1, name: 'Ann, "A"', note: null }, { id: 2, name: 'Bob\nJr', note: 'x|y' }]);
  assert.strictEqual(L.tdExport('sql', cols, rows, { table: '"people"', d: 'postgres' }), 'INSERT INTO "people" ("id", "name", "note") VALUES (1, \'Ann, "A"\', NULL);\nINSERT INTO "people" ("id", "name", "note") VALUES (2, \'Bob\nJr\', \'x|y\');\n');
  assert.strictEqual(L.tdExport('md', cols, rows), '| id | name | note |\n| --- | --- | --- |\n| 1 | Ann, "A" |  |\n| 2 | Bob<br>Jr | x\\|y |\n');
  assert.match(L.tdExport('html', cols, rows), /<tr><td>1<\/td><td>Ann, &quot;A&quot;<\/td><td><i>NULL<\/i><\/td><\/tr>/);
  assert.match(L.tdExport('xml', ['id', 'my col'], [[1, null]]), /<row><id>1<\/id><my_col null="true"\/><\/row>/);
  assert.deepStrictEqual(L.tdParseTsv('a\tb\n"multi\nline"\t"q ""x"""\nlast\t\n'), [['a', 'b'], ['multi\nline', 'q "x"'], ['last', '']]);
});

test('Data Transfer: types between dialects, defaults, specs, parent-first order', () => {
  const t = (x, d) => L.dtType(x, d);
  assert.deepStrictEqual(['integer', 'bigint', 'boolean', 'numeric(10,2)', 'varchar(80)', 'timestamp with time zone', 'jsonb', 'uuid', 'bytea', 'text', 'double precision'].map((x) => t(x, 'mysql')), ['INT', 'BIGINT', 'TINYINT(1)', 'DECIMAL(10,2)', 'VARCHAR(80)', 'DATETIME', 'JSON', 'CHAR(36)', 'LONGBLOB', 'LONGTEXT', 'DOUBLE']);
  assert.deepStrictEqual(['INT', 'TINYINT(1)', 'DATETIME', 'DECIMAL(12,4)', 'VARCHAR(5000)'].map((x) => t(x, 'mssql')), ['int', 'bit', 'datetime2', 'decimal(12,4)', 'nvarchar(max)']);
  assert.deepStrictEqual(['INTEGER', 'TEXT', 'REAL', 'NUMERIC(10,2)', 'BLOB'].map((x) => t(x, 'postgres')), ['integer', 'text', 'real', 'numeric(10,2)', 'bytea']);
  assert.deepStrictEqual(['nvarchar(max)', 'bit', 'datetime2', 'uniqueidentifier'].map((x) => t(x, 'sqlite')), ['TEXT', 'INTEGER', 'TEXT', 'TEXT']);
  assert.deepStrictEqual(['integer', 'varchar(10)', 'timestamp'].map((x) => t(x, 'oracle')), ['NUMBER(10)', 'VARCHAR2(10)', 'TIMESTAMP']);
  assert.deepStrictEqual(["nextval('x_seq'::regclass)", "'open'::character varying", '((0))', "(N'x')", 'now()', 'NULL'].map(L.dtDefault), [null, "'open'", '0', "'x'", null, 'NULL']);
  const pgOrders = { ...orders, columns: [{ name: 'id', type: 'integer', pk: true, notNull: true, default: "nextval('orders_id_seq'::regclass)" }, ...orders.columns.slice(1)] };
  const spec = L.dtSpec(pgOrders, 'sqlite');
  assert.deepStrictEqual(spec.columns.map((c) => [c.name, c.type, c.identity, c.default]), [['id', 'INTEGER', true, null], ['customer_id', 'INTEGER', false, null], ['total', 'NUMERIC', false, '0'], ['note', 'TEXT', false, null]]);
  assert.match(L.dbdCreateSql('sqlite', spec), /"id" INTEGER PRIMARY KEY AUTOINCREMENT/);
  assert.match(L.dbdCreateSql('mysql', L.dtSpec(pgOrders, 'mysql')), /`id` INT AUTO_INCREMENT NOT NULL[\s\S]*FOREIGN KEY \(`customer_id`\) REFERENCES `customers` \(`id`\)/);
  assert.strictEqual(L.dtSpec(pgOrders, 'mssql').columns[0].identity, false, 'SQL Server: explicit ids are copied, so no IDENTITY');
  const customers = { name: 'customers', type: 'table', columns: [{ name: 'id', type: 'INTEGER', pk: true }], foreignKeys: [] };
  const lines = { name: 'lines', type: 'table', columns: [{ name: 'id', type: 'INTEGER', pk: true }], foreignKeys: [{ from: 'order_id', table: 'orders', to: 'id' }] };
  assert.deepStrictEqual(L.dtOrder([lines, orders, customers]).map((x) => x.name), ['customers', 'orders', 'lines']);
});

test('Structure Synchronization: what differs and the script', () => {
  const src = { objects: [orders, { name: 'customers', type: 'table', columns: [{ name: 'id', type: 'INTEGER', pk: true }, { name: 'email', type: 'VARCHAR(120)' }], foreignKeys: [] }] };
  const tgt = { objects: [{ name: 'customers', type: 'table', columns: [{ name: 'id', type: 'integer', pk: true }, { name: 'email', type: 'varchar(50)' }, { name: 'legacy', type: 'text' }], foreignKeys: [] }, { name: 'old_stuff', type: 'table', columns: [{ name: 'id', type: 'integer' }], foreignKeys: [] }] };
  const items = L.dtDiff(src, 'sqlite', tgt, 'postgres');
  assert.deepStrictEqual(items.map((x) => [x.kind, x.table, x.column || null, x.checked]), [['type', 'customers', 'email', true], ['dropcol', 'customers', 'legacy', false], ['create', 'orders', null, true], ['drop', 'old_stuff', null, false]]);
  assert.strictEqual(items[0].sql, 'ALTER TABLE "customers" ALTER COLUMN "email" TYPE varchar(120) USING "email"::varchar(120)');
  assert.match(items[2].sql, /^CREATE TABLE "orders"/);
  const add = L.dtDiff({ objects: [{ ...tgt.objects[0], columns: [...tgt.objects[0].columns, { name: 'phone', type: 'TEXT', notNull: true, default: "'n/a'" }] }] }, 'sqlite', { objects: [tgt.objects[0]] }, 'mysql');
  assert.deepStrictEqual(add.map((x) => x.sql), ["ALTER TABLE `customers` ADD COLUMN `phone` LONGTEXT DEFAULT 'n/a' NOT NULL"]);
  const sq = L.dtDiff(src, 'postgres', { objects: [{ ...src.objects[1], columns: [{ name: 'id', type: 'INTEGER', pk: true }, { name: 'email', type: 'INTEGER' }] }] }, 'sqlite').find((x) => x.kind === 'type');
  assert.strictEqual(sq.sql, null);
  assert.match(sq.note, /SQLite can't change a column type/);
});

test('the pending-change SQL preview (Show SQL)', () => {
  const D = require('../main/database');
  assert.strictEqual(D.previewEdits(path.join(os.tmpdir(), 'x.db'), [{ op: 'update', table: { name: 'orders' }, set: [['note', "it's"], ['total', 5]], key: [['id', 1]] }, { op: 'insert', table: { name: 'orders' }, values: [['note', null]] }, { op: 'delete', table: { name: 'orders' }, key: [['id', 2]] }]),
    'UPDATE "orders" SET "note" = \'it\'\'s\', "total" = 5 WHERE "id" = 1;\nINSERT INTO "orders" ("note") VALUES (NULL);\nDELETE FROM "orders" WHERE "id" = 2;');
  assert.strictEqual(D.previewEdits('mysql://u@h:3306/db', [{ op: 'update', table: { name: 't' }, set: [['a', 1]], key: [['id', 9]] }]), 'UPDATE `t` SET `a` = 1 WHERE `id` = 9;');
});

test('with the servers: a SQLite table copied into PostgreSQL and MariaDB, then synchronized', async () => {
  const D = require('../main/database');
  const S = require('../main/dbserver');
  const have = { pg: await port(5433), my: await port(3306) };
  if (!have.pg && !have.my) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova56-'));
  const file = path.join(dir, 'shop.db');
  await D.create(file);
  await D.query(file, "CREATE TABLE customers (id INTEGER PRIMARY KEY AUTOINCREMENT, email VARCHAR(120) NOT NULL, active BOOLEAN DEFAULT 1); CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), total NUMERIC(10,2) DEFAULT 0, note TEXT); INSERT INTO customers (email, active) VALUES ('a@x.io', 1), ('b@x.io', 0); INSERT INTO orders VALUES (1, 1, 19.5, 'first'), (2, 2, 5, NULL);");
  const src = await D.schema(file);
  const targets = [];
  if (have.pg) { S.init({ app: { getPath: () => dir } }); await S.connect('postgres://postgres@127.0.0.1:5433/postgres', 'novapass', 'session'); targets.push(['postgres', 'postgres://postgres@127.0.0.1:5433/postgres']); }
  if (have.my) { await S.connect('mysql://nova@127.0.0.1:3306/nova50', 'novapass', 'session'); targets.push(['mysql', 'mysql://nova@127.0.0.1:3306/nova50']); }
  for (const [d, url] of targets) {
    const run = async (sql) => { const r = await S.query(url, sql, 10); if (r.error) throw new Error(`${d}: ${r.error} in ${sql}`); return r; };
    await S.query(url, 'DROP TABLE IF EXISTS orders', 1); await S.query(url, 'DROP TABLE IF EXISTS customers', 1);
    for (const t of L.dtOrder(src.objects.filter((x) => x.type === 'table'))) {
      await run(L.dbdCreateSql(d, L.dtSpec(t, d, 'sqlite')));
      const rows = (await D.query(file, `SELECT * FROM "${t.name}"`, 100)).results[0];
      const a = await S.apply(url, rows.rows.map((r) => ({ op: 'insert', table: { name: t.name }, values: rows.columns.map((c, i) => [c, d === 'postgres' && c === 'active' ? !!r[i] : r[i]]) })));
      assert.ok(!a.error, `${d} ${t.name}: ${a.error}`);
    }
    const got = (await run('SELECT c.email, o.total, o.note FROM orders o JOIN customers c ON c.id = o.customer_id ORDER BY o.id')).results[0].rows;
    assert.deepStrictEqual(got.map((r) => [r[0], Number(r[1]), r[2]]), [['a@x.io', 19.5, 'first'], ['b@x.io', 5, null]], d);
    // synchronize: the source gets a column and a wider type
    await D.query(file, 'ALTER TABLE customers ADD COLUMN phone TEXT');
    const src2 = await D.schema(file);
    const tgt = await S.schema(url);
    const items = L.dtDiff(src2, 'sqlite', tgt, d).filter((x) => x.checked && x.sql);
    assert.deepStrictEqual(items.map((x) => `${x.kind}:${x.table}.${x.column}`), ['add:customers.phone'], `${d}: ${JSON.stringify(items)}`);
    for (const it of items) await run(it.sql);
    assert.deepStrictEqual(L.dtDiff(src2, 'sqlite', await S.schema(url), d).filter((x) => x.checked && x.sql), [], `${d}: in sync`);
    await D.query(file, 'ALTER TABLE customers DROP COLUMN phone');
    await S.query(url, 'DROP TABLE IF EXISTS orders', 1); await S.query(url, 'DROP TABLE IF EXISTS customers', 1);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
