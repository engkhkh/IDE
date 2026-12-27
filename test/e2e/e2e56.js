// Phase 56: Navicat / DBeaver features in the Database Explorer, on a SQLite file (and PostgreSQL on 5433 when it
// runs): Open Table — pages and count, sort by a header, WHERE filter and "filter by this value", typing into a cell,
// new / duplicated / deleted rows, Set NULL, Show SQL, Revert, Save; paste from Excel and copy; the value panel; the
// form view; foreign keys (the referenced values while editing, open the referenced row, rows referencing this one,
// Back); Export CSV / JSON; then Data Transfer to a new SQLite file and to PostgreSQL, and Structure Synchronization.
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs');
const net = require('net');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const port = (p) => new Promise((r) => { const s = net.connect(p, '127.0.0.1'); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });

(async () => {
  const D = path.join(W, 'p56');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  const DB = path.join(D, 'shop.db');
  const sqlJs = require(path.join(APP, 'node_modules', 'sql.js'));
  const S = await sqlJs();
  const db = new S.Database();
  db.run('CREATE TABLE customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT)');
  db.run('CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER REFERENCES customers(id), total NUMERIC(10,2) NOT NULL DEFAULT 0, note TEXT)');
  for (let i = 1; i <= 5; i++) db.run('INSERT INTO customers (name, email) VALUES (?, ?)', [`Customer ${i}`, `c${i}@shop.io`]);
  for (let i = 1; i <= 250; i++) db.run('INSERT INTO orders (customer_id, total, note) VALUES (?, ?, ?)', [((i - 1) % 5) + 1, i * 2, i === 3 ? 'a long note '.repeat(30).trim() : `order ${i}`]);
  fs.writeFileSync(DB, Buffer.from(db.export()));
  db.close();
  const q = async (file, sql) => { const S2 = await sqlJs(); const d2 = new S2.Database(fs.readFileSync(file)); const r = d2.exec(sql); d2.close(); return r[0] ? r[0].values : []; };

  const ud = path.join(W, 'ud56-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [D] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  await page.waitForFunction((p) => state.root === p, D, { timeout: 30000 }).catch(() => {});
  await wait(1500);
  await page.evaluate(async (f) => { await dbxRemember(f); }, DB);
  await page.waitForFunction((f) => DBX.current === f && DBX.schema && DBX.schema.objects && DBX.schema.objects.length >= 2, DB, { timeout: 20000 }).catch(() => {});
  for (let i = 0; i < 10 && !(await page.evaluate((f) => DBX.current === f, DB)); i++) { await page.evaluate(async (f) => { await dbxRemember(f); }, DB); await wait(800); }
  await page.waitForFunction(() => DBX.schema && DBX.schema.objects && DBX.schema.objects.some((o) => o.name === 'orders'), null, { timeout: 20000 }).catch(() => {});
  const tdState = () => page.evaluate(() => { const T = TD.cur; return T && { n: T.rows.length, total: T.total, page: T.page, first: T.rows[0], pending: tdPendingCount(), filter: T.filter, sort: T.sort, title: $('#tdTitle').textContent, pageText: $('#tdPage').textContent, msg: $('#tdMsg').textContent }; });

  // ---------- Open Table ----------
  const menu = await page.evaluate(() => dbxObjMenuExtras(DBX.schema.objects.find((o) => o.name === 'orders')).map((x) => x.label));
  ok('a table\'s menu: Open Table (edit data)', menu[0] === 'Open Table (edit data)', menu.join(', '));
  await page.evaluate(() => tdOpen(DBX.schema.objects.find((o) => o.name === 'orders')));
  await page.waitForFunction(() => TD.cur && TD.cur.rows.length, null, { timeout: 15000 }).catch(() => {});
  let s = await tdState();
  ok('Open Table: 200 rows of 250, page 1 of 2, a full view over the editor', s && s.n === 200 && s.total === 250 && /1–200 of 250 · page 1\/2/.test(s.pageText) && /orders/.test(s.title) && await page.evaluate(() => !$('#tdView').classList.contains('hidden')), JSON.stringify(s && { n: s.n, total: s.total, p: s.pageText }));
  const heads = await page.evaluate(() => [...$$('#tdGrid th .td-colname')].map((x) => x.textContent));
  ok('…headers with 🔑 primary key and 🔗 foreign key, types below', heads.join('|') === '🔑 id|🔗 customer_id|total|note' && await page.evaluate(() => $('#tdGrid th[data-col="2"] .td-coltype').textContent === 'NUMERIC(10,2)'), heads.join('|'));
  await page.click('#tdNext');
  await wait(500);
  s = await tdState();
  ok('next page: rows 201–250', s.n === 50 && s.page === 1 && s.first[0] === 201, s.pageText);
  await page.click('#tdFirst');
  await page.click('#tdGrid th[data-col="2"]');
  await wait(400);
  await page.click('#tdGrid th[data-col="2"]');
  await wait(500);
  s = await tdState();
  ok('click a header twice: sorted by total, descending (▼)', s.sort && s.sort.dir === 'desc' && Number(s.first[2]) === 500 && await page.evaluate(() => /▼/.test($('#tdGrid th[data-col="2"]').textContent)), JSON.stringify(s.sort));
  await page.fill('#tdFilter', 'total <= 20');
  await page.press('#tdFilter', 'Enter');
  await wait(500);
  s = await tdState();
  ok('WHERE filter: total <= 20 → 10 rows (count follows)', s.total === 10 && s.n === 10, s.pageText);
  await page.click('#tdGrid th[data-col="2"]');
  await wait(300);
  await page.click('#tdClearFilter');
  await wait(500);

  // ---------- editing ----------
  await page.click('#tdGrid tr[data-row="0"] td[data-col="3"]');
  await page.keyboard.type('edited by typing');
  await page.keyboard.press('Enter');
  await wait(300);
  s = await tdState();
  ok('select a cell and type: it is edited, highlighted, 1 pending change', s.pending === 1 && await page.evaluate(() => $('#tdGrid tr[data-row="0"] td[data-col="3"]').classList.contains('td-dirty') && $('#tdGrid tr[data-row="0"] td[data-col="3"]').textContent === 'edited by typing'));
  await page.click('#tdGrid tr[data-row="1"] td[data-col="3"]', { button: 'right' });
  await page.click('#ctxMenu div:has-text("Set to NULL")');
  await wait(300);
  await page.click('#tdGrid tr[data-row="4"] .td-rownum');
  await page.keyboard.press('Delete');
  await wait(200);
  await page.click('#tdGrid tr[data-row="2"] td[data-col="2"]');
  await page.keyboard.press('Control+d');
  await wait(300);
  s = await tdState();
  ok('Set NULL (menu), Delete row (Delete key), Duplicate row (Ctrl+D): 4 pending', s.pending === 4 && await page.evaluate(() => $('#tdGrid tr[data-row="4"]').classList.contains('td-del') && TD.cur.added.length === 1), `pending ${s.pending}`);
  await page.click('#tdSql');
  await page.waitForSelector('#tdSqlText', { timeout: 5000 }).catch(() => {});
  const sql = await page.evaluate(() => $('#tdSqlText').textContent);
  ok('Show SQL: the statements Save will run', /DELETE FROM "orders" WHERE "id" = 5;/.test(sql) && /UPDATE "orders" SET "note" = 'edited by typing' WHERE "id" = 1;/.test(sql) && /UPDATE "orders" SET "note" = NULL WHERE "id" = 2;/.test(sql) && /INSERT INTO "orders" \("customer_id", "total", "note"\) VALUES \(3, 6, 'a long note/.test(sql), sql.slice(0, 300));
  await page.keyboard.press('Escape');
  await page.evaluate(() => $('#tdView').focus());
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => /Saved:/.test($('#tdMsg').textContent), null, { timeout: 10000 }).catch(() => {});
  const rows = await q(DB, 'SELECT id, note FROM orders WHERE id IN (1,2,5) ORDER BY id');
  const count = (await q(DB, 'SELECT COUNT(*) FROM orders'))[0][0];
  ok('Ctrl+S: saved in one go (1 updated, 1 NULL, 1 deleted, 1 inserted)', JSON.stringify(rows) === '[[1,"edited by typing"],[2,null]]' && count === 250 && /Saved: 2 updated, 1 inserted, 1 deleted/.test(await page.evaluate(() => $('#tdMsg').textContent)), `${JSON.stringify(rows)} count ${count}`);
  await page.evaluate(() => $('#tdView').focus());
  await page.keyboard.press('Control+n');
  await wait(300);
  await page.keyboard.type('2');
  await page.keyboard.press('Tab');
  await page.keyboard.type('77.5');
  await page.keyboard.press('Tab');
  await page.keyboard.type('new row');
  await page.keyboard.press('Enter');
  await page.click('#tdRevert');
  await wait(200);
  ok('Revert drops the pending changes', (await tdState()).pending === 0 && await page.evaluate(() => TD.cur.added.length === 0));
  await page.evaluate(() => $('#tdView').focus());
  await page.keyboard.press('Insert');
  await wait(300);
  await page.keyboard.type('2');
  await page.keyboard.press('Tab');
  await page.keyboard.type('77.5');
  await page.keyboard.press('Tab');
  await page.keyboard.type('new row');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => TD.cur.added.length === 1 && TD.cur.added[0][3] === 'new row', null, { timeout: 5000 }).catch(() => {});
  await wait(400);
  await page.click('#tdSave');
  await page.waitForFunction(() => /Saved:/.test($('#tdMsg').textContent), null, { timeout: 10000 }).catch(() => {});
  ok('Insert key, type, Tab, type...: a new row saved', JSON.stringify(await q(DB, "SELECT customer_id, total FROM orders WHERE note = 'new row'")) === '[[2,77.5]]');

  // ---------- paste / copy ----------
  await page.click('#tdLast');
  await wait(500);
  const lastRow = await page.evaluate(() => TD.cur.rows.length - 1);
  await page.click(`#tdGrid tr[data-row="${lastRow}"] td[data-col="1"]`);
  await page.evaluate(() => { const dt = new DataTransfer(); dt.setData('text/plain', '4\t11\tpasted 1\n5\t12\tpasted 2\n'); $('#tdView').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })); });
  await wait(300);
  s = await tdState();
  ok('paste rows from Excel at the last row: it is overwritten and 1 row is added', s.pending === 2 && await page.evaluate(() => TD.cur.added.length === 1 && TD.cur.added[0][3] === 'pasted 2'), `pending ${s.pending}`);
  await page.click('#tdSave');
  await page.waitForFunction(() => /Saved:/.test($('#tdMsg').textContent), null, { timeout: 10000 }).catch(() => {});
  ok('…saved', (await q(DB, "SELECT COUNT(*) FROM orders WHERE note LIKE 'pasted %'"))[0][0] === 2);
  await page.click('#tdFirst');
  await wait(400);
  await page.click('#tdGrid tr[data-row="0"] .td-rownum');
  await page.click('#tdGrid tr[data-row="2"] .td-rownum', { modifiers: ['Shift'] });
  const copied = await page.evaluate(() => tdCopyText());
  ok('select rows (Shift+click) and copy: tab-separated lines for Excel', copied.split('\r\n').filter(Boolean).length === 3 && /^1\t1\t2\tedited by typing/.test(copied), JSON.stringify(copied.slice(0, 80)));

  // ---------- value panel, form view ----------
  await page.click('#tdValueBtn');
  await page.click('#tdGrid tr[data-row="2"] td[data-col="3"]');
  await wait(200);
  let vp = await page.evaluate(() => ({ col: $('#tdValueCol').textContent, v: $('#tdValueText').value }));
  ok('value panel: the whole long note', /^note/.test(vp.col) && vp.v.length > 300, `${vp.col} ${vp.v.length}`);
  await page.fill('#tdValueText', '{"gift":true,"wrap":"red"}');
  await page.click('#tdValueJson');
  await page.click('#tdValueApply');
  await wait(200);
  ok('…JSON formatted and applied to the cell', await page.evaluate(() => TD.cur.changes.get(2) && TD.cur.changes.get(2).get(3) === '{\n  "gift": true,\n  "wrap": "red"\n}'));
  await page.click('#tdRevert');
  await page.click('#tdValueBtn');
  await page.click('#tdForm');
  await wait(200);
  let fv = await page.evaluate(() => ({ labels: [...$$('.td-form-label')].map((x) => x.textContent), rec: $('.td-form-nav span').textContent }));
  ok('form view: one record, its fields', fv.labels.join('|') === '🔑 id|🔗 customer_id|total|note' && /Record 3 of/.test(fv.rec), `${fv.labels.join('|')} ${fv.rec}`);
  await page.fill('.td-form-input[data-col="2"]', '999');
  await page.press('.td-form-input[data-col="2"]', 'Tab');
  await page.click('#tdFormNext');
  await wait(200);
  ok('…edit a field, next record', await page.evaluate(() => TD.cur.changes.get(2) && TD.cur.changes.get(2).get(2) === '999' && /Record 4 of/.test($('.td-form-nav span').textContent)));
  await page.click('#tdRevert');
  await page.click('#tdForm');

  // ---------- foreign keys ----------
  await page.dblclick('#tdGrid tr[data-row="0"] td[data-col="1"]');
  await page.waitForFunction(() => $$('#tdFkList option').length === 5, null, { timeout: 5000 }).catch(() => {});
  const opts = await page.evaluate(() => [...$$('#tdFkList option')].map((o) => `${o.value}:${o.textContent}`));
  ok('editing a foreign key: the referenced values (with their names)', opts.length === 5 && opts[0] === '1:Customer 1', opts.join(', '));
  await page.keyboard.press('Escape');
  await page.click('#tdGrid tr[data-row="0"] td[data-col="1"]', { button: 'right' });
  await page.click('#ctxMenu div:has-text("Open Referenced Row")');
  await page.waitForFunction(() => TD.cur && TD.cur.o.name === 'customers', null, { timeout: 5000 }).catch(() => {});
  s = await tdState();
  ok('Open Referenced Row: customers WHERE "id" = 1, Back shown', s && /customers/.test(s.title) && s.filter === '"id" = 1' && s.n === 1 && await page.evaluate(() => !$('#tdBack').classList.contains('hidden')), JSON.stringify(s && { f: s.filter, n: s.n }));
  await page.click('#tdGrid tr[data-row="0"] td[data-col="1"]', { button: 'right' });
  const refLabel = await page.evaluate(() => [...$$('#ctxMenu div')].map((d) => d.textContent).find((t) => /referencing this/.test(t)));
  await page.click('#ctxMenu div:has-text("referencing this")');
  await page.waitForFunction(() => TD.cur && TD.cur.o.name === 'orders' && TD.cur.filter, null, { timeout: 5000 }).catch(() => {});
  s = await tdState();
  ok('Rows in orders referencing this customer', /Rows in orders referencing this \(customer_id\)/.test(refLabel || '') && s.filter === '"customer_id" = 1' && s.total === 50, `${refLabel} · ${s && s.filter} · ${s && s.total}`);
  await page.click('#tdBack');
  await wait(400);
  await page.click('#tdBack');
  await wait(400);
  ok('Back, Back: orders again', /orders/.test((await tdState()).title) && await page.evaluate(() => $('#tdBack').classList.contains('hidden')));

  // ---------- export ----------
  await page.fill('#tdFilter', 'customer_id = 2');
  await page.press('#tdFilter', 'Enter');
  await wait(400);
  const CSV = path.join(D, 'orders2.csv');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, CSV);
  await page.click('#tdExportBtn');
  await page.click('#ctxMenu div:has-text("CSV")');
  await page.waitForFunction(() => /Exported/.test($('#tdMsg').textContent), null, { timeout: 10000 }).catch(() => {});
  const csv = fs.existsSync(CSV) ? fs.readFileSync(CSV, 'utf8').trim().split('\r\n') : [];
  const n2 = (await q(DB, 'SELECT COUNT(*) FROM orders WHERE customer_id = 2'))[0][0];
  ok('Export CSV: the filtered rows (all pages), a header line', csv[0] === 'id,customer_id,total,note' && csv.length === n2 + 1, `${csv.length - 1} vs ${n2}`);
  const JS = path.join(D, 'orders2.json');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, JS);
  await page.click('#tdExportBtn');
  await page.click('#ctxMenu div:has-text("JSON")');
  await wait(1000);
  ok('Export JSON', fs.existsSync(JS) && JSON.parse(fs.readFileSync(JS, 'utf8')).length === n2);
  await page.keyboard.press('Escape');
  await page.evaluate(() => $('#tdView').focus());
  await page.keyboard.press('Escape');
  ok('Esc closes the table view', await page.evaluate(() => $('#tdView').classList.contains('hidden') && !TD.cur));

  // ---------- Data Transfer ----------
  const srcN = (await q(DB, 'SELECT (SELECT COUNT(*) FROM customers), (SELECT COUNT(*) FROM orders)'))[0];
  const COPY = path.join(D, 'copy.db');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, COPY);
  await page.evaluate(() => commands.dbDataTransfer());
  await page.waitForSelector('#dtTarget', { timeout: 5000 }).catch(() => {});
  await page.selectOption('#dtTarget', '__new');
  await page.click('#dtStart');
  await page.waitForFunction(() => /Done:|✗/.test($('#dtLog').textContent), null, { timeout: 30000 }).catch(() => {});
  let log = await page.evaluate(() => $('#dtLog').textContent);
  const copied2 = fs.existsSync(COPY) && /Done:/.test(log) ? await q(COPY, "SELECT (SELECT COUNT(*) FROM customers), (SELECT COUNT(*) FROM orders), (SELECT name FROM sqlite_master WHERE name = 'orders')") : [];
  ok('Data Transfer to a new SQLite file: both tables, customers first, all rows', /created customers[\s\S]*created orders/.test(log) && new RegExp(`Done: 2 table\\(s\\) created, ${srcN[0] + srcN[1]} row\\(s\\) copied`).test(log) && JSON.stringify(copied2) === JSON.stringify([[srcN[0], srcN[1], 'orders']]), `${log.split('\n').slice(-3).join(' | ')} ${JSON.stringify(copied2)}`);
  await page.keyboard.press('Escape');
  if (await port(5433)) {
    const PG = 'postgres://postgres@127.0.0.1:5433/postgres';
    await page.evaluate(async (u) => { await api.db.connect(u, 'novapass', 'session'); const saved = dbxSaved(); if (!saved.includes(u)) { saved.push(u); localStorage.setItem(dbxKey(), JSON.stringify(saved)); } await api.db.query(u, 'DROP TABLE IF EXISTS orders', 1); await api.db.query(u, 'DROP TABLE IF EXISTS customers', 1); }, PG);
    await page.evaluate(() => commands.dbDataTransfer());
    await page.waitForSelector('#dtTarget', { timeout: 5000 }).catch(() => {});
    await page.selectOption('#dtTarget', PG);
    await page.click('#dtStart');
    await page.waitForFunction(() => /Done:|✗/.test($('#dtLog').textContent), null, { timeout: 60000 }).catch(() => {});
    log = await page.evaluate(() => $('#dtLog').textContent);
    const pgRows = await page.evaluate(async (u) => { const r = await api.db.query(u, 'SELECT (SELECT COUNT(*) FROM customers), (SELECT COUNT(*) FROM orders), (SELECT data_type FROM information_schema.columns WHERE table_name = \'orders\' AND column_name = \'total\')', 1); return r.results ? r.results[0].rows[0] : r.error; }, PG);
    ok('Data Transfer SQLite → PostgreSQL: types translated (numeric), all rows', new RegExp(`Done: 2 table\\(s\\) created, ${srcN[0] + srcN[1]} row\\(s\\) copied`).test(log) && pgRows && Number(pgRows[0]) === srcN[0] && Number(pgRows[1]) === srcN[1] && pgRows[2] === 'numeric', `${log.split('\n').slice(-2).join(' | ')} ${JSON.stringify(pgRows)}`);
    const nextId = await page.evaluate(async (u) => { const r = await api.db.query(u, "INSERT INTO customers (name) VALUES ('after copy') RETURNING id", 1); return r.results ? r.results[0].rows[0][0] : r.error; }, PG);
    ok('…the identity continues after the copied ids', nextId === 6, String(nextId));
    await page.keyboard.press('Escape');
    await page.evaluate(async (u) => { await api.db.query(u, 'DROP TABLE IF EXISTS orders', 1); await api.db.query(u, 'DROP TABLE IF EXISTS customers', 1); }, PG);
  }

  // ---------- Structure Synchronization ----------
  await page.evaluate(async (f) => { await api.db.query(f, 'ALTER TABLE customers ADD COLUMN phone TEXT', 1); await dbxLoad(); }, DB);
  await wait(800);
  await page.evaluate(() => commands.dbStructureSync());
  await page.waitForSelector('#dsTarget', { timeout: 5000 }).catch(() => {});
  await page.selectOption('#dsTarget', COPY);
  await page.click('#dsCompare');
  await page.waitForFunction(() => /difference/.test($('#dsMsg').textContent), null, { timeout: 10000 }).catch(() => {});
  const diff = await page.evaluate(() => ({ rows: [...$$('#dsBody tr')].map((r) => r.textContent), script: $('#dsScript').value }));
  ok('Structure Synchronization: the new column is found, with its script', diff.rows.length === 1 && /Add column.*customers\.phone/.test(diff.rows[0]) && diff.script === 'ALTER TABLE "customers" ADD COLUMN "phone" TEXT;', `${diff.rows.join(' | ')} :: ${diff.script}`);
  await page.click('#dsRun');
  await page.waitForFunction(() => /statement\(s\) ran/.test($('#dsMsg').textContent), null, { timeout: 10000 }).catch(() => {});
  ok('…Run on the target: in sync (0 differences)', /✓ 1 statement\(s\) ran on the target · now 0 difference/.test(await page.evaluate(() => $('#dsMsg').textContent)) && (await q(COPY, "SELECT COUNT(*) FROM pragma_table_info('customers') WHERE name = 'phone'"))[0][0] === 1);
  await page.keyboard.press('Escape');

  const m = await app.evaluate(({ Menu }) => { const out = []; const walk = (items) => { for (const i of items) { if (i.label) out.push(i.label); if (i.submenu) walk(i.submenu.items); } }; walk(Menu.getApplicationMenu().items); return out; });
  ok('Tools ▸ Database Tools: Data Transfer, Structure Synchronization', m.includes('Data Transfer...') && m.includes('Structure Synchronization...'));
  ok('PAGE ERRORS: none', errors.length === 0, errors.slice(0, 5).join(' | '));
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
