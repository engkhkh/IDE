// Phase 50: SSMS tools in the Database Explorer — Table Designer (new table, Design an existing one: rename, add, drop,
// SQLite rebuild), Database Diagram (boxes, foreign-key lines, drag, Export SVG), Import Flat File (new table with guessed
// types, existing table), Generate Scripts (schema + data, replayed into another database), Results to Text, Template
// Browser. Needs PostgreSQL on 127.0.0.1:5433 (see e2e48).
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = process.env.NOVA_APP || path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c) => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (e) { return `EXIT ${e.status} ${e.stderr || ''}`; } };
const psql = (sql, db = 'postgres') => sh(`PGPASSWORD=novapass psql -h 127.0.0.1 -p 5433 -U postgres -d ${db} -tAqc "${sql}"`);

(async () => {
  if (!/^1$/.test(psql('select 1'))) sh("su postgres -s /bin/bash -c \"/usr/lib/postgresql/16/bin/pg_ctl -D /tmp/pg48/data -o '-p 5433 -k /tmp/pg48' -l /tmp/pg48/log -w start\"");
  for (const db of ['shop50', 'shop50copy']) { psql(`DROP DATABASE IF EXISTS ${db}`); psql(`CREATE DATABASE ${db}`); }
  psql("CREATE TABLE customers (id serial primary key, name text not null, city text); CREATE TABLE orders (id serial primary key, customer_id int references customers(id), total numeric(10,2), note text); INSERT INTO customers (name, city) VALUES ('Ann', 'Riyadh'), ('Bob', 'Jeddah'), ('O''Brien', 'Dammam'); INSERT INTO orders (customer_id, total, note) VALUES (1, 10.5, 'first'), (1, 20, NULL), (2, 7.25, 'it''s fine');", 'shop50');
  const D = path.join(W, 'p50');
  fs.rmSync(D, { recursive: true, force: true });
  const P = path.join(D, 'proj');
  fs.mkdirSync(P, { recursive: true });
  const CSV = path.join(P, 'products.csv');
  fs.writeFileSync(CSV, 'sku,title,price,in_stock,added\nA-1,"Desk, oak",199.90,true,2026-12-01\nB-2,"Lamp ""Arc""",45,false,2026-12-15\nC-3,Chair,,true,2026-12-20\n');
  const CSV2 = path.join(P, 'more.csv');
  fs.writeFileSync(CSV2, 'sku;title;price\nD-4;Shelf;80\n');
  const SVG = path.join(D, 'diagram.svg');

  const ud = path.join(W, 'ud50-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [P] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, SVG);
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  await page.evaluate(() => { window.confirm = () => true; });
  const bw = await app.browserWindow(page); await bw.evaluate((x) => { x.show(); x.focus(); x.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  await page.waitForFunction((p) => state.root === p, P, { timeout: 30000 }).catch(() => {});
  const url = 'postgres://postgres@127.0.0.1:5433/shop50?ssl=disable';
  const conn = await page.evaluate(async (u) => { let x; for (let i = 0; i < 3; i++) { x = await api.db.connect(u, 'novapass', 'session'); if (x.ok) break; await new Promise((r) => setTimeout(r, 1000)); } if (x.ok) await dbxRemember(u); showPanel('database'); $('#bottom').style.height = '430px'; return x; }, url);
  if (!conn.ok) console.log(`connect: ${JSON.stringify(conn)}`);
  // the Database Explorer's own start-up discovery can race with this: choose the connection until it sticks
  for (let i = 0; i < 4; i++) {
    const done = await page.waitForFunction((u) => DBX.current === u && DBX.schema && DBX.schema.objects && DBX.schema.objects.some((o) => o.name === 'orders'), url, { timeout: 5000 }).then(() => true, () => false);
    if (done) break;
    await page.evaluate((u) => dbxRemember(u), url);
  }
  await page.waitForFunction(() => DBX.schema && DBX.schema.objects && DBX.schema.objects.some((o) => o.name === 'orders'), null, { timeout: 20000 }).catch(() => {});
  ok('🛠 menu on a SQL connection', await page.evaluate(() => !$('#dbxToolsMenu').classList.contains('hidden')));

  // ---------- Table Designer: new table ----------
  await page.evaluate(() => commands.dbNewTable());
  await page.waitForSelector('#dbdName', { timeout: 10000 });
  await page.fill('#dbdName', 'suppliers');
  await page.click('#dbdAddCol');
  await page.fill('.dbd-grid tr[data-col="1"] input[data-f="name"]', 'company');
  await page.fill('.dbd-grid tr[data-col="1"] input[data-f="type"]', 'varchar(120)');
  await page.uncheck('.dbd-grid tr[data-col="1"] input[data-f="null"]');
  await page.click('#dbdAddCol');
  await page.fill('.dbd-grid tr[data-col="2"] input[data-f="name"]', 'rating');
  await page.fill('.dbd-grid tr[data-col="2"] input[data-f="type"]', 'integer');
  await page.fill('.dbd-grid tr[data-col="2"] input[data-f="default"]', '3');
  const script = await page.evaluate(() => $('#dbdSql').textContent);
  ok('New Table: the CREATE script follows the grid', /CREATE TABLE "suppliers" \(\n {2}"id" integer GENERATED BY DEFAULT AS IDENTITY NOT NULL,\n {2}"company" varchar\(120\) NOT NULL,\n {2}"rating" integer DEFAULT 3,\n {2}PRIMARY KEY \("id"\)\n\);/.test(script), script);
  await page.click('#dbdSave');
  await page.waitForFunction(() => DBX.schema.objects.some((o) => o.name === 'suppliers'), null, { timeout: 15000 }).catch(() => {});
  ok('…Save creates it (the Object Explorer shows it)', psql("SELECT string_agg(column_name || ':' || data_type, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_name = 'suppliers'", 'shop50') === 'id:integer,company:character varying,rating:integer');

  // ---------- Design an existing table ----------
  await page.evaluate(() => dbdDesigner(DBX.schema.objects.find((o) => o.name === 'orders')));
  await page.waitForSelector('.dbd-grid tr[data-col="3"]', { timeout: 10000 });
  await page.fill('.dbd-grid tr[data-col="3"] input[data-f="name"]', 'comment');
  await page.click('.dbd-grid tr[data-col="2"] button');
  await page.click('#dbdAddCol');
  await page.fill('.dbd-grid tr[data-col="3"] input[data-f="name"]', 'status');
  await page.fill('.dbd-grid tr[data-col="3"] input[data-f="type"]', 'text');
  await page.fill('.dbd-grid tr[data-col="3"] input[data-f="default"]', "'new'");
  const alter = await page.evaluate(() => $('#dbdSql').textContent);
  ok('Design: rename / delete / add become ALTER statements in one transaction', /^BEGIN;\nALTER TABLE "orders" DROP COLUMN "total";\nALTER TABLE "orders" RENAME COLUMN "note" TO "comment";\nALTER TABLE "orders" ADD COLUMN "status" text DEFAULT 'new';\nCOMMIT;$/.test(alter), alter);
  await page.click('#dbdSave');
  await page.waitForFunction(() => { const o = DBX.schema.objects.find((x) => x.name === 'orders'); return o && o.columns.some((c) => c.name === 'status'); }, null, { timeout: 15000 }).catch(() => {});
  ok('…Save changes the table, the rows keep their values', psql("SELECT string_agg(coalesce(comment, '-') || '/' || status, ',' ORDER BY id) FROM orders", 'shop50') === "first/new,-/new,it's fine/new", psql("SELECT string_agg(coalesce(comment, '-') || '/' || status, ',' ORDER BY id) FROM orders", 'shop50'));

  // ---------- Database Diagram ----------
  await page.evaluate(() => commands.dbDiagram());
  await page.waitForSelector('#dbdSvg .dbd-table', { timeout: 10000 });
  const dg = await page.evaluate(() => ({ tables: [...$$('#dbdSvg .dbd-table')].map((g) => g.dataset.table).sort(), fks: [...$$('#dbdSvg .dbd-fk')].map((p) => p.dataset.fk) }));
  ok('Database Diagram: a box per table, a line per foreign key', JSON.stringify(dg.tables) === '["customers","orders","suppliers"]' && JSON.stringify(dg.fks) === '["orders.customer_id->customers.id"]', JSON.stringify(dg));
  const box = await page.$('#dbdSvg .dbd-table[data-table="suppliers"] .dbd-head');
  const bb = await box.boundingBox();
  const before = await page.evaluate(() => $('#dbdSvg .dbd-table[data-table="suppliers"]').getAttribute('transform'));
  await page.mouse.move(bb.x + 30, bb.y + 10); await page.mouse.down(); await page.mouse.move(bb.x + 130, bb.y + 90, { steps: 5 }); await page.mouse.up();
  const after = await page.evaluate(() => $('#dbdSvg .dbd-table[data-table="suppliers"]').getAttribute('transform'));
  ok('…dragging a table moves it and remembers the place', before !== after && await page.evaluate((u) => /suppliers/.test(localStorage.getItem(`nova.dbDiagram:${u}`) || ''), url), `${before} → ${after}`);
  await page.click('#dbdExport');
  await wait(800);
  const svgText = fs.existsSync(SVG) ? fs.readFileSync(SVG, 'utf8') : '';
  ok('…Export SVG writes a standalone picture', /^<\?xml/.test(svgText) && /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svgText) && /<style>/.test(svgText) && /customer_id/.test(svgText));
  await page.keyboard.press('Escape');

  // ---------- Import Flat File ----------
  await page.evaluate((f) => dbdImport(f), CSV);
  await page.waitForSelector('#dbdImpCols tbody tr', { timeout: 10000 });
  const types = await page.evaluate(() => [...$$('#dbdImpCols tbody tr')].map((r) => `${r.children[1].querySelector('input').value}:${r.children[2].querySelector('input').value}`));
  ok('Import Flat File: columns from the header, types guessed (text, numeric, boolean, date)', JSON.stringify(types) === '["sku:text","title:text","price:numeric","in_stock:boolean","added:date"]', types.join(','));
  ok('…a preview of the rows (quoted commas and quotes read right)', await page.evaluate(() => /Desk, oak/.test($('.dbd-prev').textContent) && /Lamp "Arc"/.test($('.dbd-prev').textContent)));
  await page.click('#dbdImportGo');
  await page.waitForFunction(() => DBX.schema.objects.some((o) => o.name === 'products'), null, { timeout: 15000 }).catch(() => {});
  ok('…Import creates "products" and loads 3 rows (empty price = NULL)', psql("SELECT string_agg(sku || '|' || title || '|' || coalesce(price::text, 'NULL') || '|' || in_stock || '|' || added, ';' ORDER BY sku) FROM products", 'shop50') === 'A-1|Desk, oak|199.90|true|2026-12-01;B-2|Lamp "Arc"|45|false|2026-12-15;C-3|Chair|NULL|true|2026-12-20', psql('SELECT count(*) FROM products', 'shop50'));
  await page.evaluate((f) => dbdImport(f), CSV2);
  await page.waitForSelector('#dbdTarget', { timeout: 10000 });
  await page.selectOption('#dbdTarget', 'products');
  const mapped = await page.evaluate(() => [...$$('#dbdImpCols tbody tr select')].map((s) => s.value));
  ok('…into an existing table: columns matched by name (";" delimiter found)', JSON.stringify(mapped) === '["sku","title","price"]', mapped.join(','));
  await page.click('#dbdImportGo');
  await wait(1500);
  ok('…the row is appended', psql("SELECT count(*) || ':' || max(sku) FROM products", 'shop50') === '4:D-4');

  // ---------- Generate Scripts ----------
  await page.evaluate(() => commands.dbGenerateScripts());
  await page.waitForSelector('#dbdGsWhat', { timeout: 10000 });
  await page.selectOption('#dbdGsWhat', 'both');
  await page.click('#dbdGsGo');
  await page.waitForFunction(() => state.active && /-script\.sql$/.test(state.active.path), null, { timeout: 20000 }).catch(() => {});
  const gen = await page.evaluate(() => (state.active ? state.active.model.getValue() : ''));
  ok('Generate Scripts: CREATE for each table (customers before orders) and INSERTs for the rows', /CREATE TABLE "public"\."customers"[\s\S]*CREATE TABLE "public"\."orders"/.test(gen) && /INSERT INTO "customers" \("id", "name", "city"\) VALUES\n\(1, 'Ann', 'Riyadh'\)[\s\S]*'O''Brien'/.test(gen) && /-- products: 4 row\(s\)/.test(gen), gen.slice(0, 200));
  const replay = await page.evaluate(async (u) => { await api.db.connect(u, 'novapass', 'session'); const r = await api.db.query(u, editor.getModel().getValue(), 10); return r.error || 'ok'; }, url.replace('/shop50?', '/shop50copy?'));
  ok('…replayed into another database it gives the same tables and rows (sequences moved past the ids)', replay === 'ok' && psql('SELECT (SELECT count(*) FROM customers) || \',\' || (SELECT count(*) FROM orders) || \',\' || (SELECT count(*) FROM products)', 'shop50copy') === '3,3,4' && psql("INSERT INTO customers (name) VALUES ('New') RETURNING id", 'shop50copy') === '4', `${replay} ${psql('SELECT count(*) FROM products', 'shop50copy')}`);

  // ---------- Results to Text, Templates ----------
  await page.evaluate(() => { showPanel('database'); $('#dbxSql').value = 'SELECT id, name, city FROM customers ORDER BY id'; });
  await page.click('#dbxExec');
  await page.waitForFunction(() => DBX.res && DBX.res.rows && DBX.res.rows.length === 3, null, { timeout: 10000 }).catch(() => {});
  const txt = await page.evaluate(() => commands.dbResultsToText());
  ok('Results to Text: a fixed-width table and the row count', /^id name {4}city\n-- -{7} -{6}\n1 {2}Ann {5}Riyadh\n/.test(txt || '') && /\(3 rows affected\)$/.test(txt || '') && await page.evaluate(() => !$('#dbxMessages').classList.contains('hidden')), JSON.stringify((txt || '').slice(0, 80)));
  await page.evaluate(() => commands.dbTemplates());
  await page.waitForSelector('.dbd-tpls', { timeout: 10000 });
  await page.click('.dbd-tpls [data-tpl="Upsert (insert or update)"]');
  ok('Template Browser: the PostgreSQL upsert', await page.evaluate(() => /ON CONFLICT \(id\) DO UPDATE/.test($('#dbdTplPrev').textContent)));
  await page.click('#dbdTplOpen');
  await page.waitForFunction(() => state.active && /ON CONFLICT/.test(state.active.model.getValue()), null, { timeout: 10000 }).catch(() => {});
  ok('…Open in Query Window', await page.evaluate(() => /Upsert_insert_or_update_\.sql$/.test(state.active.path)), await page.evaluate(() => state.active.path));

  // ---------- SQLite: a type change rebuilds the table ----------
  const LITE = path.join(P, 'app.db');
  await page.evaluate(async (f) => { await api.db.create(f); await dbxRemember(f); }, LITE);
  await page.waitForFunction((f) => DBX.current === f && DBX.schema, LITE, { timeout: 10000 }).catch(() => {});
  await page.evaluate(async () => { await api.db.query(DBX.current, "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT, stars TEXT); INSERT INTO notes (body, stars) VALUES ('hi', '5');", 10); await dbxLoad(); });
  await page.waitForFunction(() => DBX.schema.objects.some((o) => o.name === 'notes'), null, { timeout: 10000 }).catch(() => {});
  await page.evaluate(() => dbdDesigner(DBX.schema.objects.find((o) => o.name === 'notes')));
  await page.waitForSelector('.dbd-grid tr[data-col="2"]', { timeout: 10000 });
  await page.fill('.dbd-grid tr[data-col="2"] input[data-f="type"]', 'INTEGER');
  const liteSql = await page.evaluate(() => $('#dbdSql').textContent);
  await page.click('#dbdSave');
  await page.waitForFunction(() => { const o = DBX.schema.objects.find((x) => x.name === 'notes'); return o && o.columns.find((c) => c.name === 'stars').type === 'INTEGER'; }, null, { timeout: 10000 }).catch(() => {});
  const rows = await page.evaluate(async () => { const r = await api.db.query(DBX.current, 'SELECT body, stars, typeof(stars) FROM notes', 10); return JSON.stringify(r.results[0].rows); });
  ok('SQLite: changing a column type rebuilds the table and keeps the rows', /_nova_new_notes/.test(liteSql) && rows === '[["hi",5,"integer"]]', rows);

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 15000))]);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
