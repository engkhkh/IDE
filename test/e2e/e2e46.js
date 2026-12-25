// Phase 46: SQL Server Management Studio-like Database Explorer for SQL and NoSQL: MySQL / MariaDB, Oracle (thin driver),
// MongoDB (here FerretDB), Redis — Object Explorer folders (Databases, Tables, Views, Programmability), several result
// sets + Messages, export, New Query windows tied to a connection, grid edits on MySQL and MongoDB.
// Needs: MariaDB on 127.0.0.1:3306 (user nova / novapass), FerretDB (MongoDB protocol) on 27017, Redis on 6379 (password novapass).
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c) => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `EXIT ${e.status}\n${e.stdout || ''}${e.stderr || ''}`; } };

(async () => {
  // fresh data
  sh(`mariadb -e "DROP DATABASE IF EXISTS shop46; DROP DATABASE IF EXISTS inventory46; CREATE DATABASE shop46; CREATE DATABASE inventory46;
    CREATE TABLE shop46.customers (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(50) NOT NULL);
    CREATE TABLE shop46.orders (id INT AUTO_INCREMENT PRIMARY KEY, customer_id INT, total DECIMAL(10,2), FOREIGN KEY (customer_id) REFERENCES shop46.customers(id), INDEX ix_total (total));
    INSERT INTO shop46.customers (name) VALUES ('Ann'), ('Bob');
    INSERT INTO shop46.orders (customer_id, total) VALUES (1, 10.50), (2, 99.00), (1, 42.00);
    CREATE PROCEDURE shop46.top_orders(IN n INT) SELECT * FROM shop46.orders ORDER BY total DESC LIMIT n;
    CREATE FUNCTION shop46.vat(x DECIMAL(10,2)) RETURNS DECIMAL(10,2) DETERMINISTIC RETURN x * 1.15;
    CREATE TABLE inventory46.stock (sku VARCHAR(10) PRIMARY KEY, qty INT);"`);
  sh('redis-cli -a novapass FLUSHDB; redis-cli -a novapass HSET user:1 name Ann age 30; redis-cli -a novapass SET greeting hello EX 600; redis-cli -a novapass RPUSH queue a b c; redis-cli -a novapass ZADD scores 10 ann 20 bob');
  const D = path.join(W, 'p46');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  const ud = path.join(W, 'ud46-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [D] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  await page.evaluate(() => { window.confirm = () => true; });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  const msg = () => page.textContent('#dbxResultMsg');
  const tree = () => page.$$eval('#dbxTree > div', (r) => r.map((x) => x.textContent.trim()));
  const grid = () => page.$$eval('#dbxGrid tr', (r) => r.map((x) => [...x.children].map((c) => c.textContent).join('|')));
  const run = async (q) => { await page.fill('#dbxSql', q); await page.click('#dbxExec'); await page.waitForFunction(() => !/Running/.test($('#dbxResultMsg').textContent), null, { timeout: 30000 }).catch(() => {}); await wait(300); };
  const connect = async (kind, fields) => {
    await page.click('#dbxAdd');
    await wait(200);
    const label = { mysql: 'MySQL / MariaDB...', oracle: 'Oracle...', mongo: 'MongoDB...', redis: 'Redis...' }[kind];
    await page.locator('#ctxMenu div', { hasText: new RegExp(`^${label.replace(/[./]/g, (c) => `\\${c}`)}$`) }).first().click();
    await page.waitForSelector('#dbcDlg:not(.hidden)', { timeout: 5000 });
    for (const [id, v] of Object.entries(fields)) { if (typeof v === 'boolean') await page.setChecked(`#${id}`, v); else await page.fill(`#${id}`, v); }
    await page.click('#dbcOk');
    await page.waitForFunction(() => $('#dbcDlg').classList.contains('hidden') || /✗/.test($('#dbcMsg').textContent), null, { timeout: 30000 }).catch(() => {});
    await page.waitForFunction(() => DBX.schema && !DBX.schema.error && $$('#dbxTree > div').length > 0, null, { timeout: 30000 }).catch(() => {});
    await wait(300);
  };
  await page.evaluate(() => { commands.showDatabase(); $('#bottom').style.height = '430px'; });
  await wait(500);

  // ---------- the ＋ menu ----------
  await page.click('#dbxAdd');
  await wait(200);
  const menu = await page.$$eval('#ctxMenu div', (d) => d.map((x) => x.textContent));
  ok('＋ offers SQL Server, PostgreSQL, MySQL / MariaDB, Oracle, SQLite, MongoDB and Redis', ['SQL Server...', 'PostgreSQL...', 'MySQL / MariaDB...', 'Oracle...', 'SQLite database file...', 'MongoDB...', 'Redis...'].every((x) => menu.includes(x)), menu.join('|'));
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 900);

  // ---------- MySQL / MariaDB ----------
  await connect('mysql', { dbcHost: '127.0.0.1', dbcDb: 'shop46', dbcUser: 'nova', dbcPass: 'novapass' });
  let t = await tree();
  ok('MySQL: connected (MariaDB 10.x), "🐬 shop46 on 127.0.0.1"', /MariaDB 10\./.test(await page.textContent('#dbxMsg')) && /🐬 shop46 on 127\.0\.0\.1/.test(await page.$eval('#dbxConn', (s) => s.options[s.selectedIndex].textContent)), await page.textContent('#dbxMsg'));
  ok('…Object Explorer: Databases, Tables (customers, orders), Views, Programmability folders', t.some((x) => /^▸📁Databases/.test(x)) && t.some((x) => /^▾📁Tables2$/.test(x)) && t.some((x) => /customers2 row\(s\)/.test(x)) && t.some((x) => /orders3 row\(s\)/.test(x)) && t.some((x) => /Programmability2$/.test(x)), t.join(' / '));
  await page.click('#dbxTree [data-folder="f:prog"]');
  await page.click('#dbxTree [data-folder="f:prog:procedure"]');
  await page.click('#dbxTree [data-folder="f:prog:function"]');
  t = await tree();
  ok('…Programmability ▸ Stored Procedures (top_orders) and Functions (vat)', t.some((x) => /⚙top_orders/.test(x)) && t.some((x) => /ƒvat/.test(x)), t.slice(-6).join(' / '));
  await page.evaluate(() => [...$$('#dbxTree .dbx-rout')].find((r) => /top_orders/.test(r.textContent)).dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true })));
  ok('…double-click a procedure: Script as CREATE (its definition)', /CREATE DEFINER=.*PROCEDURE `top_orders`\(IN n INT\)/.test(await page.inputValue('#dbxSql')), (await page.inputValue('#dbxSql')).slice(0, 80));
  await run('CALL top_orders(2)');
  ok('…CALL top_orders(2): its rows', (await grid()).slice(1).map((r) => r.split('|')[2]).join(',') === '99.00,42.00', (await grid()).join(' / '));
  // two result sets + messages
  await run("UPDATE orders SET total = total + 1 WHERE id = 1;\nSELECT name FROM customers ORDER BY id;\nSELECT COUNT(*) AS n, vat(100) AS v FROM orders;");
  const tabs = await page.$$eval('#dbxResultTabs button', (b) => b.map((x) => x.textContent));
  ok('Several statements: Results 1, Results 2, Messages tabs (like SSMS); the last result shown', tabs[0] === 'Results 1 (2)' && tabs[1] === 'Results 2 (1)' && /^Messages/.test(tabs[2]) && (await grid())[1] === '3|115.00', `${tabs.join(',')} | ${(await grid()).join(' / ')}`);
  await page.click('#dbxResultTabs button:nth-child(1)');
  ok('…Results 1: the customers', (await grid()).join('/') === 'name/Ann/Bob');
  await page.click('#dbxResultTabs button[data-tab="messages"]');
  const msgs = await page.textContent('#dbxMessages');
  ok('…Messages: (1 row affected) and the time', /\(1 row affected\)/.test(msgs) && /Completed in \d+ ms — 1 row\(s\) affected/.test(msgs), msgs.replace(/\n/g, ' / '));
  await page.click('#dbxResultTabs button:nth-child(1)');
  const csv = await page.evaluate(() => dbxFormat('csv'));
  const json = await page.evaluate(() => dbxFormat('json'));
  ok('…results as CSV / JSON (⤓ buttons), Copy with headers', csv === 'name\r\nAnn\r\nBob\r\n' && JSON.parse(json)[1].name === 'Bob' && !!(await page.$('#dbxResultTabs button:has-text("CSV")')), JSON.stringify(csv));
  // Select Top 200 Rows + edit
  await page.evaluate(() => [...$$('#dbxTree .dbx-obj')].find((r) => /^.▦customers/.test(r.textContent)).dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true })));
  await page.waitForFunction(() => $$('#dbxGrid tbody tr').length === 2, null, { timeout: 10000 }).catch(() => {});
  ok('Select Top 200 Rows (MySQL: LIMIT 200, backticks), editable by its key', (await page.inputValue('#dbxSql')) === 'SELECT * FROM `customers` LIMIT 200;' && /Double-click a cell to edit/.test(await page.textContent('#dbxEditMsg')));
  await page.dblclick('#dbxGrid tbody tr:nth-child(2) td[data-col="1"]');
  await page.fill('.dbx-cell-input', 'Bobby');
  await page.keyboard.press('Enter');
  await page.click('#dbxAddRow');
  await page.fill('.dbx-cell-input', 'Cy');
  await page.keyboard.press('Enter');
  await page.click('#dbxSaveEdits');
  await page.waitForFunction(() => /Saved/.test($('#dbxEditMsg').textContent), null, { timeout: 15000 }).catch(() => {});
  ok('…edit a cell + add a row, 💾 Save: written in one transaction', /Saved: 1 updated, 1 inserted/.test(await page.textContent('#dbxEditMsg')) && /Bobby/.test(sh('mariadb -N -e "SELECT GROUP_CONCAT(name ORDER BY id) FROM shop46.customers"')) && /Cy/.test(sh('mariadb -N -e "SELECT GROUP_CONCAT(name) FROM shop46.customers"')), await page.textContent('#dbxEditMsg'));
  // another database of the server
  await page.click('#dbxTree [data-folder="f:databases"]');
  await page.evaluate(() => [...$$('#dbxTree .dbx-dbname')].find((r) => /inventory46/.test(r.textContent)).click());
  await page.waitForFunction(() => /\/inventory46/.test(DBX.current || '') && DBX.schema && DBX.schema.objects && DBX.schema.objects.some((o) => o.name === 'stock'), null, { timeout: 20000 }).catch(() => {});
  ok('Databases ▸ inventory46: switches to that database (password reused), its table stock', await page.evaluate(() => /mysql:\/\/nova@127\.0\.0\.1(:3306)?\/inventory46/.test(DBX.current) && DBX.schema.objects.some((o) => o.name === 'stock')), await page.evaluate(() => DBX.current));
  const MYSQL = await page.evaluate(() => DBX.current);
  // New Query window tied to the connection
  await page.click('#dbxNewQuery');
  await page.waitForFunction(() => state.active && /SQLQuery1\.sql$/.test(state.active.path), null, { timeout: 10000 }).catch(() => {});
  ok('📝 New Query: .nova/queries/SQLQuery1.sql opens, tied to the connection', await page.evaluate(() => !!state.active && /\.nova[\\/]queries[\\/]SQLQuery1\.sql$/.test(state.active.path) && DBX.queryConns.get(normPathKey(state.active.path)) === DBX.current));
  await page.evaluate(() => { state.active.model.setValue(`${state.active.model.getValue()}INSERT INTO stock VALUES ('A1', 5);\nSELECT * FROM stock;\n`); });

  // ---------- MongoDB (FerretDB) ----------
  await connect('mongo', { dbcHost: '127.0.0.1', dbcDb: 'shop46' });
  ok('MongoDB: connected ("🍃 shop46 on 127.0.0.1"), MongoDB server version', /MongoDB \d/.test(await page.textContent('#dbxMsg')) && /🍃 shop46/.test(await page.$eval('#dbxConn', (s) => s.options[s.selectedIndex].textContent)), await page.textContent('#dbxMsg'));
  await run('db.orders.drop()\ndb.orders.insertMany([{ item: "pen", qty: 5, price: 1.5, tags: ["office"] }, { item: "book", qty: 2, price: 12 }, { item: "bag", qty: 1, price: 30, meta: { color: "red" } }])\ndb.orders.find({ price: { $gt: 2 } }).sort({ price: -1 }).limit(5)');
  let g = await grid();
  ok('…mongosh-style statements: insertMany, then find().sort().limit() → documents in the grid (_id first)', /^_id\|item\|qty\|price\|meta$/.test(g[0]) && /^ObjectId\("[0-9a-f]{24}"\)\|bag\|1\|30\|\{"color":"red"\}$/.test(g[1]) && /book/.test(g[2]), g.join(' / '));
  await page.click('#dbxResultTabs button[data-tab="messages"]');
  ok('…Messages: dropped collection, inserted 3 documents', /inserted 3 documents/.test(await page.textContent('#dbxMessages')));
  await page.click('#dbxRefresh');
  await page.waitForFunction(() => DBX.schema && DBX.schema.objects && DBX.schema.objects.some((o) => o.name === 'orders'), null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => DBX.open.add('orders'));
  await page.evaluate(() => dbxRenderTree());
  t = await tree();
  ok('…Object Explorer: Collections ▸ orders (3 docs) with its fields sampled', t.some((x) => /^▾📁Collections/.test(x)) && t.some((x) => /🗂orders3 doc\(s\)/.test(x)) && t.some((x) => /🔑 _id {2}ObjectId/.test(x)) && t.some((x) => /meta {2}object/.test(x)), t.join(' / '));
  await page.evaluate(() => [...$$('#dbxTree .dbx-obj')].find((r) => /orders/.test(r.textContent)).dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true })));
  await page.waitForFunction(() => $$('#dbxGrid tbody tr').length === 3, null, { timeout: 10000 }).catch(() => {});
  ok('…double-click: db.orders.find({}).limit(200), editable by _id', (await page.inputValue('#dbxSql')) === 'db.orders.find({}).limit(200)' && /Double-click a cell to edit/.test(await page.textContent('#dbxEditMsg')));
  const qtyCol = await page.evaluate(() => DBX.res.columns.indexOf('qty'));
  await page.dblclick(`#dbxGrid tbody tr:nth-child(1) td[data-col="${qtyCol}"]`);
  await page.fill('.dbx-cell-input', '9');
  await page.keyboard.press('Enter');
  await page.click('#dbxSaveEdits');
  await page.waitForFunction(() => /Saved/.test($('#dbxEditMsg').textContent), null, { timeout: 15000 }).catch(() => {});
  await run('db.orders.findOne({ item: "pen" })');
  ok('…edit qty and 💾 Save: the document is updated ($set by _id)', /Saved: 1 updated/.test(await page.textContent('#dbxEditMsg')) || (await grid())[1].split('|')[2] === '9', (await grid()).join(' / '));
  ok('…pen.qty is now 9', (await grid())[1].split('|')[2] === '9', (await grid())[1]);
  await run('db.orders.find({ $where: "this.qty > 1" })');
  ok('…a server error is shown', /^Error: /.test(await msg()), await msg());

  // ---------- Redis ----------
  await connect('redis', { dbcHost: '127.0.0.1', dbcPass: 'novapass' });
  t = await tree();
  ok('Redis: connected (Redis 7), Keys with type, size and TTL', /Redis 7/.test(await page.textContent('#dbxMsg')) && t.some((x) => /greeting.*string · 5 · ⏱ \d+s/.test(x)) && t.some((x) => /user:1.*hash · 2/.test(x)) && t.some((x) => /queue.*list · 3/.test(x)) && t.some((x) => /scores.*zset · 2/.test(x)), t.join(' / '));
  await page.evaluate(() => [...$$('#dbxTree .dbx-obj')].find((r) => /user:1/.test(r.textContent)).dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true })));
  await page.waitForFunction(() => $$('#dbxGrid tbody tr').length === 2, null, { timeout: 10000 }).catch(() => {});
  ok('…double-click a hash: HGETALL user:1 → field / value', (await page.inputValue('#dbxSql')) === 'HGETALL user:1' && (await grid()).join('/') === 'field|value/name|Ann/age|30', (await grid()).join(' / '));
  await run('INCRBY counter 5\nZRANGE scores 0 -1 WITHSCORES\nGET "greeting"');
  ok('…commands, one per line: three result sets (ZRANGE … WITHSCORES as member / score)', (await page.$$eval('#dbxResultTabs button', (b) => b.length)) >= 4 && (await grid()).join('/') === 'value/hello', (await grid()).join(' / '));
  await page.click('#dbxResultTabs button:nth-child(2)');
  ok('…Results 2: member | score', (await grid()).join('/') === 'member|score/ann|10/bob|20');

  // the New Query window still runs on MySQL
  await page.evaluate((f) => openFile(f), path.join(D, '.nova', 'queries', 'SQLQuery1.sql'));
  await page.waitForFunction(() => state.active && /SQLQuery1\.sql$/.test(state.active.path), null, { timeout: 5000 });
  await page.evaluate(() => commands.executeSql());
  await page.waitForFunction(() => DBX.last && /SQLQuery1|stock|A1/.test(JSON.stringify(DBX.last.r)), null, { timeout: 15000 }).catch(() => {});
  ok('Ctrl+Shift+E in the query window runs on its own connection (MySQL inventory46), not the explorer\'s (Redis)', await page.evaluate((u) => DBX.last.conn === u, MYSQL) && (await grid()).join('/') === 'sku|qty/A1|5', `${(await grid()).join(' / ')} | ${await msg()}`);

  // ---------- Oracle ----------
  await page.click('#dbxAdd');
  await wait(200);
  await page.locator('#ctxMenu div', { hasText: /^Oracle\.\.\.$/ }).first().click();
  await page.waitForSelector('#dbcDlg:not(.hidden)', { timeout: 5000 });
  ok('Oracle dialog: Service name (default FREEPDB1), SID, Schema, Role (SYSDBA); port 1521', await page.textContent('#dbcDbLabel') === 'Service name' && (await page.inputValue('#dbcDb')) === 'FREEPDB1' && await page.isVisible('#dbcSid') && await page.isVisible('#dbcSchema') && await page.isVisible('#dbcRole') && !(await page.isVisible('#dbcInstance')) && (await page.getAttribute('#dbcPort', 'placeholder')) === '1521');
  await page.fill('#dbcConnStr', 'Data Source=127.0.0.1:1599/XEPDB1;User Id=hr;Password=secret');
  await page.dispatchEvent('#dbcConnStr', 'change');
  await wait(400);
  ok('…an ODP.NET connection string fills it (host, port, service, user, password)', (await page.inputValue('#dbcHost')) === '127.0.0.1' && (await page.inputValue('#dbcPort')) === '1599' && (await page.inputValue('#dbcDb')) === 'XEPDB1' && (await page.inputValue('#dbcUser')) === 'hr' && (await page.inputValue('#dbcPass')) === 'secret');
  await page.click('#dbcTest');
  await page.waitForFunction(() => /✗|✓/.test($('#dbcMsg').textContent), null, { timeout: 40000 }).catch(() => {});
  const om = await page.textContent('#dbcMsg');
  ok('…Test Connection uses the Oracle thin driver (no Instant Client): here no server → NJS-503 / ORA error', /✗ .*(NJS-5\d\d|ORA-\d+|ECONNREFUSED|could not be established)/.test(om), om);
  await page.click('#dbcCancel');

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 15000))]);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
