// Phase 28: editing rows in the Database Explorer (PostgreSQL server + SQLite file), AI next-edit suggestions,
// OAuth sign-in for MCP servers
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http'); const { spawn } = require('child_process'); const { pathToFileURL } = require('url');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  // ---- PostgreSQL ----
  const { default: EmbeddedPostgres } = await import(pathToFileURL(path.join(APP, 'node_modules/embedded-postgres/dist/index.js')).href);
  const pgDir = path.join(W, 'pg28');
  fs.rmSync(pgDir, { recursive: true, force: true });
  const pgs = new EmbeddedPostgres({ databaseDir: pgDir, user: 'nova', password: 'secret', port: 5497, persistent: false, createPostgresUser: true, onLog: () => {}, onError: () => {} });
  await pgs.initialise();
  await pgs.start();
  await pgs.createDatabase('shop');
  const { Client } = require(path.join(APP, 'node_modules/pg'));
  const pg = new Client({ host: '127.0.0.1', port: 5497, user: 'nova', password: 'secret', database: 'shop' });
  await pg.connect();
  await pg.query(`CREATE TABLE customers (id serial PRIMARY KEY, name text NOT NULL, email text UNIQUE, joined date DEFAULT '2026-12-01');
    INSERT INTO customers (name, email) VALUES ('Ada', 'ada@x.io'), ('Linus', 'linus@x.io'), ('Grace', 'grace@x.io');
    CREATE TABLE events (at timestamptz, what text);
    INSERT INTO events VALUES ('2026-12-01T08:00:00Z', 'boot');`);
  const pgRows = async () => (await pg.query('SELECT id, name, email FROM customers ORDER BY id')).rows.map((r) => `${r.id}:${r.name}:${r.email}`).join(' ');

  // ---- the model: next-edit answers ----
  const neCalls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const j = JSON.parse(body || '{}');
      const send = (text) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ content: [{ type: 'text', text }], stop_reason: 'end_turn' })); };
      if (/NEXT edit/.test(j.system || '')) {
        neCalls.push(j);
        const n = neCalls.length;
        if (n === 1) return send('{"start_line": 30, "end_line": 31, "new_text": "const small = area(2, 3, 1);\\nconst big = area(40, 50, 1);", "reason": "pass the new depth argument"}');
        if (n === 2) return send('{"none": true}');
        return send('```json\n{"start_line": 2, "end_line": 2, "new_text": "  return w * h * d * 2;", "reason": "double it"}\n```');
      }
      send('');
    });
  });
  await new Promise((r) => server.listen(5796, '127.0.0.1', r));

  // ---- an MCP server that needs OAuth ----
  const mcp = spawn(process.execPath, [path.join(APP, 'test', 'mock-mcp.js'), '--http', '5797', '--oauth']);
  await new Promise((res) => mcp.stdout.on('data', (d) => { if (/listening/.test(String(d))) res(); }));
  const MCP_URL = 'http://127.0.0.1:5797/mcp';

  const D = path.join(W, 'p28');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  const filler = Array.from({ length: 25 }, (_, i) => `// note ${i + 1}`);
  fs.writeFileSync(path.join(D, 'geo.js'), ['function area(w, h) {', '  return w * h;', '}', '', ...filler, 'const small = area(2, 3);', 'const big = area(40, 50);', 'console.log(small, big);', ''].join('\n'));
  const ud = path.join(W, 'ud28-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false, aiBaseUrl: 'http://127.0.0.1:5796', aiMcpServers: { shop: { type: 'http', url: MCP_URL } } }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1', ANTHROPIC_API_KEY: 'sk-test' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  await page.evaluate((p) => openFolder(p), D);
  await wait(1500);

  // ================= editing rows: PostgreSQL =================
  await page.evaluate(() => commands.showDatabase());
  await page.evaluate(async () => { const r = await api.db.connect({ kind: 'postgres', host: '127.0.0.1', port: 5497, database: 'shop', user: 'nova', ssl: 'disable' }, 'secret', 'session'); await dbxRemember(r.url); });
  await page.waitForFunction(() => DBX.schema && DBX.schema.objects && DBX.schema.objects.some((o) => o.name === 'customers'), null, { timeout: 20000 }).catch(() => {});
  const top = (name) => page.evaluate((n) => dbxSelectTop(DBX.schema.objects.find((o) => o.name === n)), name);
  await top('customers');
  const bar = () => page.evaluate(() => ({ visible: !$('#dbxEditBar').classList.contains('hidden'), msg: $('#dbxEditMsg').textContent, save: $('#dbxSaveEdits').textContent, saveOn: !$('#dbxSaveEdits').disabled }));
  let b = await bar();
  ok('Select Top 200 Rows of a table with a key: editable (🔑 column, edit bar)', b.visible && /Double-click a cell to edit/.test(b.msg) && !b.saveOn && await page.evaluate(() => $('#dbxGrid th:nth-child(2)').textContent === '🔑 id'), JSON.stringify(b));
  const cell = (row, col) => `#dbxGrid tr[data-row="${row}"] td[data-col="${col}"]`;
  // edit Linus's name: double-click, type, Enter
  await page.dblclick(cell(1, 1));
  await page.waitForSelector(`${cell(1, 1)} input`, { timeout: 3000 }).catch(() => {});
  await page.fill(`${cell(1, 1)} input`, 'Linus T.');
  await page.press(`${cell(1, 1)} input`, 'Enter');
  ok('double-click edits a cell; the change stays pending (marked)', await page.evaluate((s) => $(s).classList.contains('dbx-dirty') && $(s).textContent === 'Linus T.', cell(1, 1)) && (await bar()).save === '💾 Save (1)');
  // Ada's email -> NULL (context menu)
  await page.click(cell(0, 2), { button: 'right' });
  await page.click('#ctxMenu div:text-is("Set to NULL")');
  ok('Set to NULL', await page.evaluate((s) => $(s).textContent === 'NULL' && $(s).classList.contains('dbx-dirty'), cell(0, 2)));
  // delete Grace
  await page.click(cell(2, 1), { button: 'right' });
  await page.click('#ctxMenu div:text-is("Delete Row")');
  ok('Delete Row: struck through until saved', await page.evaluate(() => $('#dbxGrid tr[data-row="2"]').classList.contains('dbx-del')));
  // a new row: the key has a default (serial), so editing starts at name; Tab moves on
  await page.click('#dbxAddRow');
  await page.waitForSelector(`${cell('n0', 1)} input`, { timeout: 3000 }).catch(() => {});
  await page.keyboard.type('Barbara');
  await page.keyboard.press('Tab');
  await page.keyboard.type('barbara@x.io');
  await page.keyboard.press('Enter');
  const newRow = await page.$$eval('#dbxGrid tr[data-row="n0"] td', (t) => t.map((x) => x.textContent).join('|'));
  ok('＋ Row: starts after the generated key, Tab to the next cell, unset cells keep their default', newRow === '＋|(default)|Barbara|barbara@x.io|(default)', newRow);
  b = await bar();
  ok('4 unsaved changes', b.save === '💾 Save (4)' && /4 unsaved change/.test(b.msg), JSON.stringify(b));
  await page.click('#dbxSaveEdits');
  await page.waitForFunction(() => /Saved|Error/.test($('#dbxEditMsg').textContent), null, { timeout: 20000 }).catch(() => {});
  ok('Save: one transaction — 2 updated, 1 inserted, 1 deleted', /^Saved: 2 updated, 1 inserted, 1 deleted$/.test(await page.textContent('#dbxEditMsg')), await page.textContent('#dbxEditMsg'));
  ok('…in the database', await pgRows() === '1:Ada:null 2:Linus T.:linus@x.io 4:Barbara:barbara@x.io', await pgRows());
  const g = await page.$$eval('#dbxGrid tbody tr', (r) => r.map((x) => [...x.children].slice(1, 4).map((c) => c.textContent).join(',')));
  ok('…and the grid is read again (no pending marks)', g.join(' ') === '1,Ada,NULL 2,Linus T.,linus@x.io 4,Barbara,barbara@x.io' && !(await page.$('#dbxGrid .dbx-dirty')), g.join(' '));
  // someone else deletes a row we're editing: nothing is saved
  await page.dblclick(cell(0, 1));
  await page.fill(`${cell(0, 1)} input`, 'Ada L.');
  await page.press(`${cell(0, 1)} input`, 'Enter');
  await page.dblclick(cell(2, 1));
  await page.fill(`${cell(2, 1)} input`, 'Barbara L.');
  await page.press(`${cell(2, 1)} input`, 'Enter');
  await pg.query('DELETE FROM customers WHERE id = 4');
  await page.click('#dbxSaveEdits');
  await page.waitForFunction(() => /Error/.test($('#dbxEditMsg').textContent), null, { timeout: 20000 }).catch(() => {});
  ok('a row deleted meanwhile: error, nothing saved, edits kept', /^Error: Change 2 \(update\): 0 rows matched instead of 1 .* nothing was saved$/.test(await page.textContent('#dbxEditMsg')) && await pgRows() === '1:Ada:null 2:Linus T.:linus@x.io' && await page.evaluate(() => dbxPending() === 2), await page.textContent('#dbxEditMsg'));
  // pending edits: another query asks first
  await page.evaluate(() => { window.confirm = () => false; });
  await page.fill('#dbxSql', 'SELECT 1;');
  await page.click('#dbxExec');
  await wait(300);
  ok('running another query with unsaved edits asks first (No keeps them)', await page.evaluate(() => dbxPending() === 2 && !!$('#dbxGrid tr[data-row="0"] .dbx-dirty')));
  await page.evaluate(() => { window.confirm = () => true; });
  await page.click('#dbxDiscard');
  ok('Discard drops them', await page.evaluate(() => dbxPending() === 0 && !$('#dbxGrid .dbx-dirty')));
  await top('events');
  b = await bar();
  ok('a table without a primary key: read-only, says why', b.visible && b.msg === 'events has no primary key: rows are read-only' && await page.evaluate(() => $('#dbxAddRow').disabled));
  await page.dblclick('#dbxGrid tr[data-row="0"] td[data-col="1"]');
  ok('…double-click does nothing there', !(await page.$('#dbxGrid input')));
  await page.fill('#dbxSql', 'SELECT name FROM customers ORDER BY 1;');
  await page.click('#dbxExec');
  await wait(800);
  ok('other queries: plain results, no edit bar', (await bar()).visible === false);

  // ================= editing rows: SQLite =================
  const dbFile = path.join(D, 'app.db');
  await page.evaluate(async (f) => { await api.db.create(f); await api.db.query(f, "CREATE TABLE todo (id INTEGER PRIMARY KEY, title TEXT NOT NULL, done INTEGER DEFAULT 0); INSERT INTO todo (title) VALUES ('write tests'), ('ship');"); await dbxAddFile(f); }, dbFile);
  await page.waitForFunction(() => DBX.schema && DBX.schema.objects.some((o) => o.name === 'todo'), null, { timeout: 10000 }).catch(() => {});
  await top('todo');
  await page.dblclick(cell(0, 2));
  await page.fill(`${cell(0, 2)} input`, '1');
  await page.press(`${cell(0, 2)} input`, 'Enter');
  await page.click('#dbxSaveEdits');
  await page.waitForFunction(() => /Saved|Error/.test($('#dbxEditMsg').textContent), null, { timeout: 10000 }).catch(() => {});
  const sq = await page.evaluate((f) => api.db.query(f, 'SELECT id, title, done FROM todo ORDER BY id'), dbFile);
  ok('SQLite file: the edit is written (numbers stay numbers)', /^Saved: 1 updated$/.test(await page.textContent('#dbxEditMsg')) && JSON.stringify(sq.results[0].rows) === '[[1,"write tests",1],[2,"ship",0]]', JSON.stringify(sq.results && sq.results[0].rows));

  // ================= AI next-edit suggestions =================
  await page.evaluate(() => updateSetting({ aiNextEdit: true }));
  await page.evaluate((p) => openFile(p), path.join(D, 'geo.js'));
  await wait(600);
  // the developer adds a parameter
  await page.evaluate(() => { editor.setPosition({ lineNumber: 1, column: 19 }); editor.focus(); });
  await page.keyboard.type(', d');
  await page.waitForFunction(() => NE.sug, null, { timeout: 15000 }).catch(() => {});
  const req = neCalls[0] ? neCalls[0].messages[0].content : '';
  ok('after a pause the model gets the recent edit and the numbered file', /line 1:\n- function area\(w, h\) \{\n\+ function area\(w, h, d\) \{/.test(req) && /\s30\| const small = area\(2, 3\);/.test(req) && /cursor on line 1/.test(req), req.slice(0, 300));
  const shown = await page.evaluate(() => ({ hint: (document.querySelector('.ne-hint') || {}).textContent, old: (document.querySelector('.ne-old') || {}).textContent, neu: (document.querySelector('.ne-new') || {}).textContent, foot: (document.querySelector('.ne-foot') || {}).textContent, marked: document.querySelectorAll('.ne-target').length }));
  ok('the suggestion: target lines marked, old → new shown, a Tab hint at the cursor', shown.hint === '⇥ Tab: next edit at line 30' && shown.old === 'const small = area(2, 3);\nconst big = area(40, 50);' && shown.neu === 'const small = area(2, 3, 1);\nconst big = area(40, 50, 1);' && /pass the new depth argument — Tab to go there/.test(shown.foot) && shown.marked > 0, JSON.stringify(shown));
  await page.keyboard.press('Tab');
  await wait(200);
  ok('Tab jumps to it (nothing changed yet)', await page.evaluate(() => editor.getPosition().lineNumber === 30 && editor.getModel().getLineContent(30) === 'const small = area(2, 3);' && /Tab to accept/.test(document.querySelector('.ne-foot').textContent)));
  await page.keyboard.press('Tab');
  await wait(300);
  ok('Tab again applies it', await page.evaluate(() => editor.getModel().getLineContent(30) === 'const small = area(2, 3, 1);' && editor.getModel().getLineContent(31) === 'const big = area(40, 50, 1);' && !NE.sug && !document.querySelector('.ne-box')));
  ok('one Undo takes the whole suggestion back', await page.evaluate(() => { editor.trigger('t', 'undo'); const v = editor.getModel().getLineContent(31) === 'const big = area(40, 50);' && editor.getModel().getLineContent(30) === 'const small = area(2, 3);'; editor.trigger('t', 'redo'); return v; }));
  await page.waitForFunction(() => true, null, { timeout: 100 });
  await wait(1500);
  ok('accepting asks again (chain); "none" shows nothing', neCalls.length === 2 && await page.evaluate(() => !NE.sug), `${neCalls.length}`);
  // Esc dismisses; typing clears
  await page.evaluate(() => { editor.setPosition({ lineNumber: 2, column: 15 }); editor.focus(); });
  await page.keyboard.type(' * d');
  await page.waitForFunction(() => NE.sug, null, { timeout: 15000 }).catch(() => {});
  ok('near the cursor: no jump hint, Tab accepts at once', await page.evaluate(() => !document.querySelector('.ne-hint') && /Tab to accept/.test(document.querySelector('.ne-foot').textContent)));
  await page.keyboard.press('Escape');
  ok('Esc dismisses it', await page.evaluate(() => !NE.sug && !document.querySelector('.ne-box') && editor.getModel().getLineContent(2) === '  return w * h * d;'));
  await page.evaluate(() => updateSetting({ aiNextEdit: false }));
  await page.evaluate(() => { editor.setPosition({ lineNumber: 4, column: 1 }); editor.focus(); });
  await page.keyboard.press('Tab');
  await wait(1200);
  ok('with no suggestion Tab indents as usual; off = no requests', await page.evaluate(() => /^\s+$/.test(editor.getModel().getLineContent(4))) && neCalls.length === 3);
  await page.evaluate(() => saveTab());

  // ================= MCP OAuth =================
  // the "browser": follow the authorization server's redirect back to Nova's loopback address
  await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (url) => { global.__opened.push(url); const r = await fetch(url, { redirect: 'manual' }); const back = await fetch(r.headers.get('location')); global.__callbackPage = await back.text(); }; });
  await page.evaluate(() => commands.aiMcpServers());
  await page.waitForSelector('.mcpc-list li[data-server="shop"]', { timeout: 15000 }).catch(() => {});
  let li = await page.evaluate(() => { const l = [...$$('.mcpc-list li[data-server="shop"]')].pop(); return l ? l.innerText.replace(/\s+/g, ' ') : ''; });
  ok('a server that answers 401: "sign-in needed" with 🔑 Sign in', /shop \(yours\) ✗ sign-in needed \(127\.0\.0\.1:5797\)/.test(li) && /🔑 Sign in/.test(li), li);
  await page.click('.mcpc-list li[data-server="shop"] .mcpc-auth');
  await page.waitForFunction(() => { const l = [...$$('.mcpc-list li[data-server="shop"]')].pop(); return l && /✓ 2 tools/.test(l.innerText); }, null, { timeout: 30000 }).catch(() => {});
  li = await page.evaluate(() => { const l = [...$$('.mcpc-list li[data-server="shop"]')].pop(); return l ? l.innerText.replace(/\s+/g, ' ') : ''; });
  const opened = await app.evaluate(() => ({ urls: global.__opened, page: global.__callbackPage }));
  const authUrl = opened.urls[0] ? new URL(opened.urls[0]) : null;
  ok('Sign in opens the browser at the authorization server (PKCE S256, resource, scopes)', authUrl && authUrl.pathname === '/auth/authorize' && authUrl.searchParams.get('code_challenge_method') === 'S256' && authUrl.searchParams.get('resource') === MCP_URL && authUrl.searchParams.get('scope') === 'orders:read orders:write' && /^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(authUrl.searchParams.get('redirect_uri')), opened.urls[0]);
  ok('the browser lands on Nova\'s "Signed in" page', /Signed in.*Nova IDE is connected to 127\.0\.0\.1:5797/s.test(opened.page || ''));
  ok('connected: its tools, and Sign out', /✓ 2 tools/.test(li) && /lookup_order \(read-only\), refund_order/.test(li) && /Sign out/.test(li), li);
  const tok = fs.existsSync(path.join(ud, 'mcp-tokens.json')) ? fs.readFileSync(path.join(ud, 'mcp-tokens.json'), 'utf8') : '';
  ok('tokens stored per server URL, not in plain text', tok.includes(MCP_URL) && !/at-\d|rt-\d/.test(tok), tok.slice(0, 100));
  ok('tools work with the token (and after the server revokes it: refreshed)', await page.evaluate(async () => (await api.mcpc.call({ server: 'shop', tool: 'lookup_order', args: { id: 1001 } })).content.includes('Ada')) && await (async () => { await fetch('http://127.0.0.1:5797/test/expire', { method: 'POST' }); return page.evaluate(async () => (await api.mcpc.call({ server: 'shop', tool: 'lookup_order', args: { id: 1002 } })).content.includes('Linus')); })());
  await page.click('.mcpc-list li[data-server="shop"]:last-of-type .mcpc-auth');
  await page.waitForFunction(() => { const l = [...$$('.mcpc-list li[data-server="shop"]')].pop(); return l && /sign-in needed/.test(l.innerText); }, null, { timeout: 15000 }).catch(() => {});
  ok('Sign out: back to sign-in needed, token gone', await page.evaluate(() => /🔑 Sign in/.test([...$$('.mcpc-list li[data-server="shop"]')].pop().innerText)) && !fs.readFileSync(path.join(ud, 'mcp-tokens.json'), 'utf8').includes(MCP_URL));

  ok('palette: next-edit commands', await page.evaluate(() => ['toggleAiNextEdit', 'aiNextEditNow'].every((c) => typeof commands[c] === 'function' && COMMAND_LIST.some((p) => p[0] === c))));
  await page.screenshot({ path: path.join(W, 'p28.png') });
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  server.close();
  mcp.kill();
  await app.close();
  await pg.end();
  await pgs.stop();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
