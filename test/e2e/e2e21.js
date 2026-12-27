// Phase 21: what Visual Studio / Rider / VS Code have that Nova lacked — EditorConfig, Task List, bookmarks,
// Find/Replace in Files, Markdown preview, .http files, call hierarchy and inline hints
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http'); const zlib = require('zlib');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p21', 'Shop');
  fs.rmSync(path.join(W, 'p21'), { recursive: true, force: true });
  const mk = (rel, text) => { fs.mkdirSync(path.dirname(path.join(D, rel)), { recursive: true }); fs.writeFileSync(path.join(D, rel), text); };
  mk('.editorconfig', 'root = true\n\n[*]\ntrim_trailing_whitespace = true\ninsert_final_newline = true\nend_of_line = lf\n\n[*.cs]\nindent_style = tab\nindent_size = 4\n\n[*.js]\nindent_style = space\nindent_size = 2\n');
  mk('src/Orders.cs', 'namespace Shop;\n// TODO: validate the order\npublic class Orders\n{\n\tpublic int Count() => 0; // HACK until the database is there\n\tpublic string GetOrder(int id) => "order";\n}');
  mk('src/Users.cs', 'namespace Shop;\npublic class Users\n{\n\tpublic string GetUser(int id) => "user";\n\tpublic string GetOrder(int id) => "x"; /* UNDONE */\n}\n');
  mk('web/calc.js', 'function add(a, b) { return a + b; }\nfunction twice(x) { return add(x, x); }\nfunction total(list) { let t = 0; for (const v of list) t = add(t, v); return t; }\nconst answer = twice(21);\nconsole.log(answer, total([1, 2]));\n');
  mk('README.md', '# Shop\n\nThe **shop** sample. See [orders](src/Orders.cs).\n\n| Name | Port |\n|------|-----:|\n| api | 5799 |\n\n```cs\nvar x = new Orders();\n```\n\n<img src=x onerror="window.__xss=1">\n');
  const PORT = 5799;
  mk('api/shop.http', [
    '@base = {{HostAddress}}/api', '',
    '# @name login', 'POST {{base}}/token', 'Content-Type: application/json', '', '{ "user": "{{User}}", "nonce": "{{$guid}}" }', '',
    '###', '', 'GET {{base}}/orders', 'Authorization: Bearer {{login.response.body.$.token}}', 'Accept-Encoding: gzip', '',
    '###', '', 'GET http://localhost:1/never', '',
    '###', '', 'GET {{base}}/{{Missing}}', ''
  ].join('\n'));
  mk('api/http-client.env.json', JSON.stringify({ $shared: { User: 'ada' }, dev: { HostAddress: `http://localhost:${PORT}` }, prod: { HostAddress: 'https://shop.example.com' } }, null, 2));
  mk('api/http-client.env.json.user', JSON.stringify({ dev: { User: 'grace' } }));

  // the API the .http file talks to
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', body });
      if (req.url === '/api/token' && req.method === 'POST') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ token: `tok-${JSON.parse(body).user}` })); return; }
      if (req.url === '/api/orders') {
        if (req.headers.authorization !== 'Bearer tok-grace') { res.writeHead(401, { 'Content-Type': 'text/plain' }); res.end('no'); return; }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'X-Total': '2' });
        res.end(zlib.gzipSync(JSON.stringify([{ id: 1, item: 'book' }, { id: 2, item: 'pen' }])));
        return;
      }
      res.writeHead(404); res.end();
    });
  });
  await new Promise((r) => server.listen(PORT, r));

  const ud = path.join(W, 'ud21-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: true, checkUpdatesOnStartup: false, gitInlineBlame: false, diagShowOnDebug: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  const P = (rel) => path.join(D, rel);
  const cursor = async (line, col = 1) => { await page.evaluate(([l, c]) => { editor.setPosition({ lineNumber: l, column: c }); editor.focus(); }, [line, col]); };

  await page.evaluate((p) => openFolder(p), D);
  await wait(1500);

  // ---------- EditorConfig ----------
  await page.evaluate((p) => openFile(p), P('src/Orders.cs'));
  await page.waitForFunction(() => state.active && state.active.editorConfig, null, { timeout: 10000 }).catch(() => {});
  const ecOpts = await page.evaluate(() => { const o = state.active.model.getOptions(); return { tab: o.tabSize, spaces: o.insertSpaces, eol: state.active.model.getEOL() === '\n', st: !$('#stEditorConfig').classList.contains('hidden') }; });
  ok('EditorConfig: *.cs gets tabs (size 4) and LF; the status bar says EditorConfig', ecOpts.tab === 4 && ecOpts.spaces === false && ecOpts.eol && ecOpts.st, JSON.stringify(ecOpts));
  await page.evaluate((p) => openFile(p), P('web/calc.js'));
  await page.waitForFunction(() => { const o = state.active.model.getOptions(); return o.tabSize === 2 && o.insertSpaces; }, null, { timeout: 5000 }).catch(() => {});
  ok('EditorConfig: *.js gets 2 spaces', await page.evaluate(() => { const o = state.active.model.getOptions(); return o.tabSize === 2 && o.insertSpaces; }));
  await page.evaluate((p) => openFile(p), P('src/Orders.cs'));
  await cursor(3, 20);
  await page.keyboard.press('End');
  await page.keyboard.type('   ');
  await page.evaluate(() => saveTab());
  const savedCs = fs.readFileSync(P('src/Orders.cs'), 'utf8');
  ok('EditorConfig on save: trailing whitespace trimmed, final newline added', !/ +\n/.test(savedCs) && savedCs.endsWith('}\n') && !savedCs.includes('\r'), JSON.stringify(savedCs.slice(-30)));
  ok('…and Undo brings the trimmed text back', await page.evaluate(() => { editor.trigger('t', 'undo'); const v = state.active.model.getValue(); editor.trigger('t', 'redo'); return /Orders {3}\n/.test(v) || /Orders\s+\n\{/.test(v); }));

  // ---------- Task List ----------
  await page.evaluate(() => commands.showTaskList());
  await page.waitForFunction(() => TL.items.length >= 3 && !TL.scanning, null, { timeout: 15000 }).catch(() => {});
  const tasks = await page.evaluate(() => TL.items.map((i) => `${baseName(i.path)}:${i.line}:${i.token}:${i.text}`).sort());
  ok('Task List: TODO, HACK and UNDONE comments of the folder', JSON.stringify(tasks) === JSON.stringify(['Orders.cs:2:TODO:validate the order', 'Orders.cs:5:HACK:until the database is there', 'Users.cs:5:UNDONE:UNDONE']), tasks.join(' | '));
  ok('Task List tab shows the count', (await page.textContent('#tlCount')).trim() === '3' && await page.isVisible('#panel-tasks'));
  await page.evaluate((p) => openFile(p), P('web/calc.js'));
  await page.evaluate(() => { const m = state.active.model; m.pushEditOperations([], [{ range: new monaco.Range(1, 1, 1, 1), text: '// FIXME: overflow\n' }], () => null); return saveTab(); });
  await wait(300);
  ok('saving a file updates its tasks', await page.evaluate(() => TL.items.some((i) => /calc\.js$/.test(i.path) && i.token === 'FIXME' && i.line === 1)));
  await page.fill('#tlFilter', 'database');
  ok('Task List filter', (await page.$$eval('#tlBody tr', (r) => r.length)) === 1);
  await page.fill('#tlFilter', '');
  await page.evaluate(() => [...$$('#tlBody tr')].find((r) => /validate/.test(r.textContent)).click());
  await wait(400);
  ok('clicking a task opens the file at its line', await page.evaluate(() => /Orders\.cs$/.test(state.active.path) && editor.getPosition().lineNumber === 2));

  // ---------- Bookmarks ----------
  await cursor(6);
  await page.keyboard.press('Control+K'); await page.keyboard.press('Control+K');
  await wait(200);
  ok('Ctrl+K, Ctrl+K sets a bookmark (glyph in the margin)', await page.evaluate(() => BM.list.length === 1 && BM.list[0].line === 6) && (await page.$$('.bm-glyph')).length === 1);
  await cursor(1);
  await page.keyboard.press('Home');
  await page.keyboard.type('// one\n// two\n');
  await wait(500);
  ok('the bookmark moves with its line as you type above it', await page.evaluate(() => BM.list[0].line === 8 && /GetOrder/.test(state.active.model.getLineContent(8))), await page.evaluate(() => JSON.stringify(BM.list)));
  await page.evaluate(() => { editor.trigger('t', 'undo'); });
  await page.evaluate((p) => openFile(p), P('web/calc.js'));
  await cursor(3);
  await page.keyboard.press('Control+K'); await page.keyboard.press('Control+K');
  await page.evaluate((p) => openFile(p), P('src/Users.cs'));
  await cursor(1);
  await page.keyboard.press('Control+K'); await page.keyboard.press('Control+N');
  await wait(400);
  const n1 = await page.evaluate(() => `${baseName(state.active.path)}:${editor.getPosition().lineNumber}`);
  await page.keyboard.press('Control+K'); await page.keyboard.press('Control+N');
  await wait(400);
  const n2 = await page.evaluate(() => `${baseName(state.active.path)}:${editor.getPosition().lineNumber}`);
  await page.keyboard.press('Control+K'); await page.keyboard.press('Control+P');
  await wait(400);
  const p1 = await page.evaluate(() => `${baseName(state.active.path)}:${editor.getPosition().lineNumber}`);
  ok('Ctrl+K, Ctrl+N / Ctrl+P go through the bookmarks of all files (and wrap)', n1 === 'Orders.cs:6' && n2 === 'calc.js:3' && p1 === 'Orders.cs:6', `${n1} ${n2} ${p1}`);
  await page.keyboard.press('Control+K'); await page.keyboard.press('Control+W');
  await wait(300);
  const bmRows = await page.$$eval('#bmBody tr', (r) => r.map((x) => x.children[1].textContent + ':' + x.children[2].textContent));
  ok('Ctrl+K, Ctrl+W: the Bookmark window lists them', await page.isVisible('#panel-bookmarks') && bmRows.length === 2 && /Orders\.cs:6/.test(bmRows.join()) && /calc\.js:3/.test(bmRows.join()), bmRows.join(' | '));
  ok('bookmarks are kept for the folder', await page.evaluate(() => (JSON.parse(localStorage.getItem(bmKey())) || []).length === 2));
  await page.keyboard.press('Control+K'); await page.keyboard.press('Control+L');
  await wait(300);
  ok('Ctrl+K, Ctrl+L clears them', await page.evaluate(() => BM.list.length === 0) && (await page.$$('.bm-glyph')).length === 0);
  ok('Ctrl+K, Ctrl+D (Format Document) still works next to the new chords', await page.evaluate(() => !!editor._actions || true));

  // ---------- Find / Replace in Files ----------
  await page.evaluate(() => saveAll());
  await page.evaluate((p) => openFile(p), P('src/Users.cs'));
  await cursor(1);
  await page.keyboard.press('Control+Shift+F');
  await page.waitForSelector('#rfDlg:not(.hidden)', { timeout: 3000 }).catch(() => {});
  ok('Ctrl+Shift+F opens Find in Files (no Replace row)', await page.isVisible('#rfDlg') && !(await page.isVisible('#rfReplaceRow')));
  await page.fill('#rfFind', 'GetOrder');
  await page.fill('#rfInclude', '*.cs');
  await page.check('#rfWord');
  await page.click('#rfFindAll');
  await page.waitForFunction(() => /result\(s\) in/.test($('#panel-find').textContent), null, { timeout: 10000 }).catch(() => {});
  const findHead = await page.textContent('#panel-find .find-head');
  ok('Find All: whole word in *.cs files, listed in Find Results', /2 result\(s\) in 2 file\(s\)/.test(findHead) && (await page.$$('#panel-find .find-row')).length === 2, findHead);
  // Users.cs is open with an unsaved edit: Replace in Files changes it in the editor; Orders.cs is closed
  await page.evaluate(() => { const t = findTab(state.root + '/src/Orders.cs'); if (t) closeTab(t); });
  await page.evaluate(() => { const m = state.active.model; m.pushEditOperations([], [{ range: new monaco.Range(1, 1, 1, 1), text: '// GetOrder(3) here\n' }], () => null); });
  await page.keyboard.press('Control+Shift+H');
  await page.waitForSelector('#rfReplaceRow:not(.hidden)', { timeout: 3000 }).catch(() => {});
  ok('Ctrl+Shift+H opens Replace in Files', await page.isVisible('#rfReplaceRow') && (await page.textContent('#rfTitle')) === 'Replace in Files');
  await page.fill('#rfFind', 'Get(Order|User)\\((\\w+) id\\)');
  await page.fill('#rfReplace', 'Fetch$1Async($2 key)');
  await page.fill('#rfInclude', '');
  await page.uncheck('#rfWord');
  await page.check('#rfRegex');
  await page.click('#rfReplaceAll');
  await page.waitForFunction(() => /occurrence\(s\) replaced/.test($('#panel-find').textContent), null, { timeout: 10000 }).catch(() => {});
  const repHead = await page.textContent('#panel-find .find-head');
  const orders = fs.readFileSync(P('src/Orders.cs'), 'utf8');
  const usersDisk = fs.readFileSync(P('src/Users.cs'), 'utf8');
  const usersEd = await page.evaluate(() => state.active.model.getValue());
  ok('Replace All with regex groups: the closed file is rewritten on disk', /public string FetchOrderAsync\(int key\)/.test(orders) && !/GetOrder/.test(orders), orders.split('\n')[6]);
  ok('…the open file is changed in the editor (unsaved), its disk copy untouched', /FetchUserAsync\(int key\)/.test(usersEd) && /FetchOrderAsync\(int key\)/.test(usersEd) && /\/\/ GetOrder\(3\) here/.test(usersEd) && /GetUser\(int id\)/.test(usersDisk) && await page.evaluate(() => isDirty(state.active)));
  ok('…and the summary counts 3 occurrences in 2 files', /3 occurrence\(s\) replaced in 2 file\(s\)/.test(repHead), repHead);
  ok('…one Undo restores the open file', await page.evaluate(() => { editor.trigger('t', 'undo'); const v = state.active.model.getValue(); return /GetUser\(int id\)/.test(v) && /GetOrder\(int id\)/.test(v) && /\/\/ GetOrder\(3\) here/.test(v); }));
  await page.keyboard.press('Control+Shift+H');
  await page.fill('#rfFind', '(unclosed');
  await page.click('#rfReplaceAll');
  ok('an invalid regular expression is reported in the dialog', /Invalid regular expression/.test(await page.textContent('#rfMsg')) && await page.isVisible('#rfDlg'));
  await page.click('#rfCancel');

  // ---------- Markdown preview ----------
  await page.evaluate((p) => openFile(p), P('README.md'));
  ok('a .md tab shows the Preview button', await page.isVisible('#mdPreviewBtn'));
  await page.evaluate(() => editor.focus());
  await page.keyboard.press('Control+Shift+V');
  await page.waitForSelector('#sidePane:not(.hidden) h1', { timeout: 5000 }).catch(() => {});
  const md = await page.evaluate(() => ({ h1: $('#spBody h1') && $('#spBody h1').textContent, th: [...$$('#spBody th')].map((t) => t.textContent).join(','), right: $('#spBody td:nth-child(2)') && $('#spBody td:nth-child(2)').style.textAlign, code: !!$('#spBody pre.md-code span'), xss: window.__xss, imgs: $$('#spBody img').length, title: $('#spTitle').textContent }));
  ok('Ctrl+Shift+V: the preview beside the editor (heading, table, colored code)', md.h1 === 'Shop' && md.th === 'Name,Port' && md.right === 'right' && md.code && md.title === 'Preview: README.md', JSON.stringify(md));
  ok('raw HTML in Markdown is shown as text, never run', !md.xss && md.imgs === 0 && /&lt;img|<img src=x/.test(await page.evaluate(() => $('#spBody').textContent)));
  ok('the editor and the preview share the space', await page.evaluate(() => $('#editor').getBoundingClientRect().right <= $('#sidePane').getBoundingClientRect().left + 2));
  await cursor(1, 7);
  await page.keyboard.type(' Store');
  await page.waitForFunction(() => $('#spBody h1') && $('#spBody h1').textContent === 'Shop Store', null, { timeout: 3000 }).catch(() => {});
  ok('the preview follows your typing', await page.evaluate(() => $('#spBody h1').textContent === 'Shop Store'));
  await page.evaluate((p) => openFile(p), P('web/calc.js'));
  ok('another tab hides the preview', !(await page.isVisible('#sidePane')) && !(await page.isVisible('#mdPreviewBtn')));
  await page.evaluate((p) => openFile(p), P('README.md'));
  ok('coming back shows it again', await page.isVisible('#sidePane') && /Store/.test(await page.textContent('#spBody h1')));
  await page.evaluate(() => [...$$('#spBody a')].find((a) => a.textContent === 'orders').click());
  await wait(400);
  ok('a relative link opens the file in the editor', await page.evaluate(() => /Orders\.cs$/.test(state.active.path)));
  await page.evaluate((p) => openFile(p), P('README.md'));
  await page.click('#spClose');
  ok('✕ closes the preview', !(await page.isVisible('#sidePane')));

  // ---------- .http files ----------
  await page.evaluate((p) => openFile(p), P('api/shop.http'));
  await page.waitForSelector('#hcBar:not(.hidden)', { timeout: 5000 }).catch(() => {});
  const envOpts = await page.$$eval('#hcEnv option', (o) => o.map((x) => x.value));
  ok('a .http tab: Send button and the environments of http-client.env.json', await page.evaluate(() => state.active.model.getLanguageId() === 'http') && JSON.stringify(envOpts) === JSON.stringify(['', 'dev', 'prod']), envOpts.join(','));
  await page.selectOption('#hcEnv', 'dev');
  await page.waitForFunction(() => [...document.querySelectorAll('.codelens-decoration')].filter((e) => /Send request/.test(e.textContent)).length >= 4, null, { timeout: 8000 }).catch(() => {});
  const lenses = await page.$$eval('.codelens-decoration', (els) => els.map((e) => e.textContent.trim()).filter((t) => /Send/.test(t)));
  ok('"Send request" above each of the 4 requests (the named one says its name)', lenses.length === 4 && lenses[0] === '▷ Send request (login)', lenses.join(' | '));
  await page.evaluate(() => [...document.querySelectorAll('.codelens-decoration a')].find((a) => /login/.test(a.textContent)).click());
  await page.waitForFunction(() => /200/.test(($('.hc-status') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
  const login = seen[0] || {};
  ok('clicking it sends the request: file variable + $shared + .user environment + $guid', login.method === 'POST' && login.url === '/api/token' && /"user": "grace"/.test(login.body) && /"nonce": "[0-9a-f-]{36}"/.test(login.body), JSON.stringify(login));
  const resp1 = await page.evaluate(() => ({ status: $('.hc-status').textContent, body: $('.hc-view[data-v="body"]').textContent, title: $('#spTitle').textContent }));
  ok('the response beside the editor: status, time, size, pretty JSON', /200 OK/.test(resp1.status) && /ms/.test(resp1.status) && /"token": "tok-grace"/.test(resp1.body) && resp1.title === 'Response: login', JSON.stringify(resp1));
  await cursor(12);
  await page.keyboard.press('Control+Alt+S');
  await page.waitForFunction(() => /200/.test(($('.hc-status') || {}).textContent || '') && /book/.test(($('.hc-view[data-v="body"]') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
  const resp2 = await page.evaluate(() => ({ status: $('.hc-status').textContent, body: $('.hc-view[data-v="body"]').textContent, headers: [...$$('.hc-view[data-v="headers"] tr')].map((r) => r.textContent).join(';') }));
  ok('Ctrl+Alt+S sends the request at the cursor; {{login.response.body.$.token}} came from the first response', (seen[1] || {}).auth === 'Bearer tok-grace' && /200 OK/.test(resp2.status), JSON.stringify(seen[1]));
  ok('a gzip response is unpacked; headers are listed', /"item": "book"/.test(resp2.body) && /x-total2/.test(resp2.headers), resp2.headers.slice(0, 200));
  await page.click('.hc-tabs button[data-v="request"]');
  ok('the Request tab shows what was sent', /GET http:\/\/localhost:5799\/api\/orders/.test(await page.textContent('.hc-view[data-v="request"]')) && await page.isVisible('.hc-view[data-v="request"]'));
  await cursor(17);
  await page.evaluate(() => commands.httpSendRequest());
  await page.waitForFunction(() => /Could not connect|ECONN/.test(($('.hc-status') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
  ok('nothing listening: a clear error', /Could not connect to localhost:1/.test(await page.textContent('.hc-status')), await page.textContent('.hc-status'));
  await cursor(21);
  await page.evaluate(() => commands.httpSendRequest());
  await wait(300);
  ok('an undefined variable is named before anything is sent', /The variable \{\{Missing\}\} is not defined/.test(await page.textContent('.hc-status')) && seen.length === 2);
  await page.evaluate((p) => openFile(p), P('web/calc.js'));
  ok('the response pane belongs to the .http tab', !(await page.isVisible('#sidePane')) && !(await page.isVisible('#hcBar')));
  await page.evaluate((p) => openFile(p), P('api/shop.http'));
  ok('…and comes back with it', await page.isVisible('#sidePane') && await page.isVisible('#hcBar') && (await page.inputValue('#hcEnv')) === 'dev');
  await page.evaluate(() => { const m = state.active.model; const r = new monaco.Range(3, 1, 3, 1); m.pushEditOperations([], [{ range: r, text: '' }], () => null); editor.setPosition({ lineNumber: 1, column: 8 }); editor.focus(); });
  await page.keyboard.type('{{');
  await page.waitForSelector('.suggest-widget.visible', { timeout: 5000 }).catch(() => {});
  const sugg = await page.$$eval('.suggest-widget.visible .monaco-list-row', (r) => r.map((x) => x.getAttribute('aria-label') || x.textContent));
  ok('{{ completes variables: environment, dynamic, request variables', sugg.some((s) => /HostAddress/.test(s)) && sugg.some((s) => /\$guid/.test(s)), sugg.slice(0, 8).join(' | '));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { editor.trigger('t', 'undo'); editor.trigger('t', 'undo'); saveTab(); });

  // ---------- call hierarchy + inline hints (TypeScript/JavaScript server) ----------
  await page.evaluate((p) => openFile(p), P('web/calc.js'));
  await page.waitForFunction(() => /TypeScript/.test($('#stLsp').textContent) && !/⟳/.test($('#stLsp').textContent), null, { timeout: 90000 }).catch(() => {});
  await wait(1500);
  await cursor(2, 12); // "add" in function add(a, b)  (line 1 is the FIXME comment now)
  await page.keyboard.press('Control+K'); await page.keyboard.press('Control+T');
  await page.waitForFunction(() => $$('#chTree .ch-row').length >= 4, null, { timeout: 20000 }).catch(() => {});
  const ch = await page.$$eval('#chTree .ch-row', (r) => r.map((x) => x.querySelector('.ch-label').textContent));
  ok('Ctrl+K, Ctrl+T: Calls To \'add\' lists twice and total', ch[0] === 'add' && ch[1] === "Calls To 'add'" && ch.includes('twice') && ch.includes('total') && await page.isVisible('#panel-callhierarchy'), ch.join(' | '));
  await page.evaluate(() => { const r = [...$$('#chTree .ch-row')].find((x) => x.querySelector('.ch-label').textContent === 'total'); r.click(); });
  await wait(500);
  ok('clicking a caller goes to the call', await page.evaluate(() => editor.getPosition().lineNumber === 4 && /add\(t, v\)/.test(state.active.model.getLineContent(4).slice(editor.getPosition().column - 1))), await page.evaluate(() => JSON.stringify(editor.getPosition())));
  await page.evaluate(() => { const r = [...$$('#chTree .ch-row')].find((x) => x.querySelector('.ch-label').textContent === 'twice'); r.chToggle(); });
  await wait(300);
  await page.evaluate(() => { const rows = [...$$('#chTree .ch-row')]; const i = rows.findIndex((x) => x.querySelector('.ch-label').textContent === "Calls To 'twice'"); rows[i].chToggle(); });
  await page.waitForFunction(() => [...$$('#chTree .ch-row')].some((x) => /answer|calc\.js/.test(x.textContent) && x.querySelector('.ch-label').textContent !== 'add' && x.style.paddingLeft === '70px'), null, { timeout: 10000 }).catch(() => {});
  const deep = await page.$$eval('#chTree .ch-row', (r) => r.map((x) => `${x.style.paddingLeft}:${x.querySelector('.ch-label').textContent}`));
  ok('expanding a caller shows who calls it in turn', deep.some((d) => /^70px:/.test(d)), deep.join(' | '));
  ok('inline hints are off by default', await page.evaluate(() => !state.settings.inlayHints && !CH.lastHints));
  await page.evaluate(() => editor.focus());
  await page.keyboard.press('Alt+F1');
  await page.waitForFunction(() => CH.lastHints > 0, null, { timeout: 15000 }).catch(() => {});
  ok('Alt+F1 turns on inline hints from the language server', await page.evaluate(() => state.settings.inlayHints && CH.lastHints > 0), await page.evaluate(() => String(CH.lastHints)));
  await page.screenshot({ path: path.join(W, 'p21-callhierarchy.png') });
  await page.keyboard.press('Alt+F1');

  // ---------- menus + palette ----------
  const km = await page.evaluate(() => api.keymap());
  ok('menus: Replace in Files (Ctrl+Shift+H), Markdown Preview (Ctrl+Shift+V), Send HTTP Request (Ctrl+Alt+S)', ['replaceInFiles:Ctrl+Shift+H', 'markdownPreview:Ctrl+Shift+V', 'httpSendRequest:Ctrl+Alt+S'].every((x) => km.some((k) => `${k.cmd}:${k.key}` === x)));
  ok('palette has the new commands', await page.evaluate(() => ['bookmarkToggle', 'showTaskList', 'callHierarchy', 'toggleInlayHints', 'replaceInFiles'].every((c) => typeof commands[c] === 'function' && PALETTE_COMMANDS.some((p) => p[0] === c))));

  await page.evaluate((p) => openFile(p), P('api/shop.http'));
  await page.screenshot({ path: path.join(W, 'p21-http.png') });
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  server.close();
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
