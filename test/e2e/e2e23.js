// Phase 23: AI Chat (Anthropic + OpenAI-compatible, streamed), Containers (docker CLI), Database Explorer (SQLite),
// Settings Sync (GitHub Gist + file)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p23', 'Shop');
  fs.rmSync(path.join(W, 'p23'), { recursive: true, force: true });
  const mk = (rel, text) => { fs.mkdirSync(path.dirname(path.join(D, rel)), { recursive: true }); fs.writeFileSync(path.join(D, rel), text); };
  mk('Calc.cs', 'public static class Calc\n{\n    public static int Add(int a, int b) => a - b;\n}\n');
  mk('Api/Dockerfile', 'FROM mcr.microsoft.com/dotnet/aspnet:8.0\nCOPY . /app\n');
  mk('compose.yaml', 'services:\n  api:\n    build: ./Api\n');
  mk('report.sql', "SELECT name FROM customers WHERE name LIKE 'G%';\n");
  // a SQLite database made with the same engine Nova uses
  const initSql = require(path.join(APP, 'node_modules', 'sql.js'));
  const SQL = await initSql();
  const sdb = new SQL.Database();
  sdb.run("CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL); INSERT INTO customers(name) VALUES ('Ada'), ('Grace'), ('Linus'); CREATE VIEW g AS SELECT * FROM customers WHERE name LIKE 'G%';");
  fs.mkdirSync(path.join(D, 'data'), { recursive: true });
  fs.writeFileSync(path.join(D, 'data', 'shop.db'), Buffer.from(sdb.export()));

  // ---- a stand-in for the docker CLI: state in a JSON file, every call logged ----
  const fake = path.join(W, 'p23', 'fakedocker');
  const stateFile = path.join(W, 'p23', 'docker-state.json');
  const callLog = path.join(W, 'p23', 'docker-calls.log');
  fs.writeFileSync(stateFile, JSON.stringify({ containers: [
    { ID: 'aaa111aaa111bbb', Names: 'shop-api-1', Image: 'shop-api', State: 'running', Status: 'Up 5 minutes', Ports: '0.0.0.0:5797->8080/tcp, :::5797->8080/tcp', Labels: 'com.docker.compose.project=shop,x=y' },
    { ID: 'ccc222ccc222ddd', Names: 'redis', Image: 'redis:7', State: 'exited', Status: 'Exited (0) 2 hours ago', Ports: '', Labels: '' }
  ], images: [{ ID: 'img1', Repository: 'shop-api', Tag: 'latest', Size: '210MB', CreatedSince: '2 hours ago' }, { ID: 'img2', Repository: 'redis', Tag: '7', Size: '117MB', CreatedSince: '3 weeks ago' }] }));
  fs.writeFileSync(fake, `#!/usr/bin/env node
const fs = require('fs'); const f = ${JSON.stringify(stateFile)}; const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callLog)}, a.join(' ') + '\\n');
const s = JSON.parse(fs.readFileSync(f, 'utf8')); const save = () => fs.writeFileSync(f, JSON.stringify(s));
const c = (id) => s.containers.find((x) => x.ID.startsWith(id));
switch (a[0]) {
  case 'ps': for (const x of s.containers) console.log(JSON.stringify(x)); break;
  case 'images': for (const x of s.images) console.log(JSON.stringify(x)); break;
  case 'start': c(a[1]).State = 'running'; c(a[1]).Status = 'Up 1 second'; save(); console.log(a[1]); break;
  case 'stop': c(a[1]).State = 'exited'; c(a[1]).Status = 'Exited (0) 1 second ago'; save(); console.log(a[1]); break;
  case 'rm': s.containers = s.containers.filter((x) => !x.ID.startsWith(a[2])); save(); break;
  case 'logs': console.log('2026-11-26T10:00:00Z info: Now listening on: http://[::]:8080'); console.error('2026-11-26T10:00:01Z warn: slow request'); break;
  case 'inspect': console.log(JSON.stringify([{ Config: { Image: 'shop-api', Env: ['ASPNETCORE_URLS=http://+:8080', 'DOTNET_VERSION=8.0'] }, NetworkSettings: { Ports: { '8080/tcp': [{ HostIp: '0.0.0.0', HostPort: '5797' }] } }, Mounts: [{ Source: '/home/u/data', Destination: '/data', RW: false }] }])); break;
  case 'build': console.log('#1 building ' + a[a.indexOf('-t') + 1]); s.images.unshift({ ID: 'img9', Repository: a[a.indexOf('-t') + 1].split(':')[0], Tag: 'dev', Size: '1MB', CreatedSince: 'now' }); save(); console.log('#9 DONE'); break;
  case 'compose': console.log('compose ' + a.slice(1).join(' ')); break;
  case 'exec': console.log('INSIDE-CONTAINER ' + a[2]); break;
  default: console.error('unknown ' + a[0]); process.exit(1);
}
`);
  fs.chmodSync(fake, 0o755);

  // ---- AI providers + GitHub Gists stand-in ----
  const aiCalls = [];
  const gists = new Map();
  let gistSeq = 0;
  const sse = (res, events, delay = 15) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    let i = 0;
    const t = setInterval(() => { if (i >= events.length || res.destroyed) { clearInterval(t); res.end(); return; } res.write(events[i++]); }, delay);
    res.on('close', () => clearInterval(t));
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const j = body ? JSON.parse(body) : null;
      if (req.url === '/v1/messages') {
        aiCalls.push({ url: req.url, headers: req.headers, body: j });
        if (req.headers['x-api-key'] !== 'sk-ant-test') { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })); return; }
        const last = j.messages[j.messages.length - 1].content;
        const slow = /slowly/.test(last);
        const text = slow ? Array.from({ length: 200 }, (_, k) => `word${k} `) : ['The bug: `Add` ', 'subtracts.\n\n', '```csharp\npublic static int Add(int a, int b) => a + b;\n```\n', 'Done.'];
        sse(res, [
          'event: message_start\ndata: {"type":"message_start","message":{"id":"m1"}}\n\n',
          ...text.map((t) => `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })}\n\n`),
          'event: message_stop\ndata: {"type":"message_stop"}\n\n'
        ], slow ? 60 : 15);
        return;
      }
      if (req.url === '/v1/chat/completions') {
        aiCalls.push({ url: req.url, headers: req.headers, body: j });
        sse(res, ['Hello ', 'from ', 'Ollama'].map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t }, finish_reason: null }] })}\n\n`).concat(['data: [DONE]\n\n']));
        return;
      }
      // GitHub Gists
      if (req.headers.authorization !== 'Bearer gh-test') { res.writeHead(401); res.end('{"message":"Bad credentials"}'); return; }
      const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      const view = (g) => ({ id: g.id, html_url: `http://gist/${g.id}`, updated_at: g.updated, public: g.public, files: Object.fromEntries(Object.entries(g.files).map(([k, v]) => [k, { filename: k, content: v.content, truncated: false }])) });
      if (req.method === 'POST' && req.url === '/gists') { const g = { id: `g${++gistSeq}`, files: j.files, public: j.public, updated: new Date().toISOString() }; gists.set(g.id, g); send(201, view(g)); return; }
      const m = req.url.match(/^\/gists\/(\w+)$/);
      if (m && gists.has(m[1])) {
        const g = gists.get(m[1]);
        if (req.method === 'PATCH') { Object.assign(g.files, j.files); g.updated = new Date().toISOString(); }
        send(200, view(g));
        return;
      }
      send(404, { message: 'Not Found' });
    });
  });
  await new Promise((r) => server.listen(5796, r));
  const BASE = 'http://localhost:5796';

  const ud = path.join(W, 'ud23-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, aiBaseUrl: BASE, dockerPath: fake, githubApiUrl: BASE, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, GITHUB_TOKEN: 'gh-test', ANTHROPIC_API_KEY: '' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  const P = (rel) => path.join(D, rel);
  await page.evaluate((p) => openFolder(p), D);
  await wait(1200);

  // ---------- AI Chat ----------
  await page.evaluate((p) => openFile(p), P('Calc.cs'));
  await page.evaluate(() => commands.aiChat());
  await page.waitForSelector('#side-ai.active .ai-welcome', { timeout: 5000 }).catch(() => {});
  ok('AI Chat window: provider, model, and that a key is missing', /Claude \(Anthropic\) · claude-sonnet-5-5 · no API key yet/.test(await page.textContent('#side-ai .ai-welcome')), await page.textContent('#side-ai .ai-welcome'));
  await page.fill('#aiInput', 'hello?');
  await page.press('#aiInput', 'Enter');
  await page.waitForSelector('.ai-error', { timeout: 8000 }).catch(() => {});
  ok('without a key: a clear message, nothing sent', /No Anthropic API key/.test(await page.textContent('.ai-error')) && aiCalls.length === 0);
  await page.click('#aiGear');
  await page.waitForSelector('#aiDlg:not(.hidden)', { timeout: 3000 }).catch(() => {});
  ok('⚙ opens the provider dialog (Anthropic, its address)', (await page.inputValue('#aiProvider')) === 'anthropic' && (await page.inputValue('#aiUrl')) === BASE);
  await page.fill('#aiKey', 'sk-ant-bad');
  await page.click('#aiDlgSave');
  await page.fill('#aiInput', 'hello?');
  await page.press('#aiInput', 'Enter');
  await page.waitForSelector('.ai-error', { timeout: 8000 }).catch(() => {});
  ok('a wrong key: the API\'s own error is shown', /401 Unauthorized: invalid x-api-key/.test(await page.textContent('.ai-error')), await page.textContent('.ai-error'));
  await page.evaluate(() => api.ai.setKey('anthropic', 'sk-ant-test'));
  ok('the key is not in settings.json', !/sk-ant/.test(fs.readFileSync(path.join(ud, 'settings.json'), 'utf8')) && fs.existsSync(path.join(ud, 'ai-keys.json')) && !/sk-ant-test/.test(fs.readFileSync(path.join(ud, 'ai-keys.json'), 'utf8')));
  await page.evaluate(() => { editor.setSelection(new monaco.Range(3, 1, 3, 100)); });
  const n0 = aiCalls.length;
  await page.evaluate(() => { commands.aiFix(); });
  await page.waitForFunction(() => /Done\./.test(($$('.ai-assistant').pop() || {}).textContent || '') && !AI.busy, null, { timeout: 10000 }).catch(() => {});
  const call = aiCalls[n0] || { body: { messages: [] }, headers: {} };
  const lastMsg = call.body.messages[call.body.messages.length - 1] || {};
  ok('AI: Fix sends the selection with the Anthropic Messages API (streamed)', call.body.stream === true && call.headers['anthropic-version'] === '2023-06-01' && /Find bugs/.test(lastMsg.content) && /Selected code from Calc\.cs \(lines 3-3\)/.test(lastMsg.content) && /a - b/.test(lastMsg.content) && /Nova IDE/.test(call.body.system), JSON.stringify(lastMsg).slice(0, 200));
  const reply = await page.evaluate(() => { const m = $$('.ai-assistant').pop(); return { text: m.textContent, code: !!m.querySelector('pre.md-code'), inline: !!m.querySelector('code'), user: $$('.ai-user').pop().textContent }; });
  ok('the answer streams in as Markdown (code block, inline code); the question shows short', reply.code && reply.inline && /The bug: Add subtracts/.test(reply.text) && reply.user === 'Fix: the selection', JSON.stringify(reply).slice(0, 200));
  await page.evaluate(() => $$('.ai-assistant').pop().querySelector('.ai-insert').click());
  ok('⤵ Insert replaces the selection with the code', await page.evaluate(() => state.active.model.getLineContent(3) === '    public static int Add(int a, int b) => a + b;'.trim() || /=> a \+ b;/.test(state.active.model.getLineContent(3))), await page.evaluate(() => state.active.model.getLineContent(3)));
  await page.evaluate(() => editor.trigger('t', 'undo'));
  ok('…and one Undo takes it back', await page.evaluate(() => /a - b/.test(state.active.model.getLineContent(3))));
  await page.fill('#aiInput', 'And why?');
  await page.press('#aiInput', 'Enter');
  await page.waitForFunction(() => !AI.busy, null, { timeout: 10000 }).catch(() => {});
  const follow = aiCalls[aiCalls.length - 1].body.messages;
  ok('a follow-up carries the conversation', follow.length === 3 && follow[1].role === 'assistant' && /subtracts/.test(follow[1].content) && /^And why\?/.test(follow[2].content), follow.map((m) => m.role).join(','));
  await page.fill('#aiInput', 'answer slowly please');
  await page.press('#aiInput', 'Enter');
  await page.waitForFunction(() => /word5/.test(($$('.ai-assistant').pop() || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
  ok('while it answers, Stop replaces Send', await page.isVisible('#aiStop') && !(await page.isVisible('#aiSend')));
  await page.click('#aiStop');
  await page.waitForFunction(() => !AI.busy, null, { timeout: 5000 }).catch(() => {});
  ok('■ Stop ends the answer where it was', await page.evaluate(() => { const m = $$('.ai-assistant').pop(); return /\(stopped\)/.test(m.textContent) && !/word199/.test(m.textContent); }) && await page.isVisible('#aiSend'));
  // OpenAI-compatible (Ollama) through the dialog
  await page.click('#aiGear');
  await page.selectOption('#aiProvider', 'ollama');
  ok('choosing Ollama fills its local address and hides the key', (await page.inputValue('#aiUrl')) === 'http://localhost:11434/v1' && !(await page.isVisible('#aiKeyRow')));
  await page.fill('#aiUrl', `${BASE}/v1`);
  await page.fill('#aiModelIn', 'qwen2.5-coder:7b');
  await page.click('#aiDlgSave');
  await wait(300);
  await page.fill('#aiInput', 'hi');
  await page.press('#aiInput', 'Enter');
  await page.waitForFunction(() => /Hello from Ollama/.test(($$('.ai-assistant').pop() || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
  const oc = aiCalls[aiCalls.length - 1];
  ok('Ollama / OpenAI-compatible: chat/completions, streamed, new chat after the switch', oc.url === '/v1/chat/completions' && oc.body.model === 'qwen2.5-coder:7b' && oc.body.messages[0].role === 'system' && oc.body.messages.length === 2 && /Hello from Ollama/.test(await page.evaluate(() => $$('.ai-assistant').pop().textContent)));
  ok('editor context menu has the AI actions', await page.evaluate(() => ['nova.aiExplain', 'nova.aiFix', 'nova.aiTests', 'nova.aiDocument'].every((id) => editor.getAction(id))));

  // ---------- Containers ----------
  await page.evaluate(() => commands.showContainers());
  await page.waitForFunction(() => $$('#ctBody tr').length === 2, null, { timeout: 10000 }).catch(() => {});
  const ctRows = await page.$$eval('#ctBody tr', (r) => r.map((x) => [...x.children].slice(1).map((c) => c.textContent).join('|')));
  ok('Containers: name, image, status, published ports, compose project', ctRows[0] === 'shop-api-1|shop-api|Up 5 minutes|5797→8080|shop' && ctRows[1] === 'redis|redis:7|Exited (0) 2 hours ago||' && /2 container\(s\), 1 running · 2 image\(s\)/.test(await page.textContent('#ctMsg')), ctRows.join(' / '));
  await page.click('#ctBody tr:nth-child(2)');
  ok('a stopped container: Start on, Stop / Terminal / Browser off', await page.evaluate(() => !$('#ctStart').disabled && $('#ctStop').disabled && $('#ctShell').disabled && $('#ctBrowse').disabled));
  await page.click('#ctStart');
  await page.waitForFunction(() => /Up 1 second/.test($('#ctBody').textContent), null, { timeout: 8000 }).catch(() => {});
  ok('▶ Start runs docker start and refreshes', /^start ccc222ccc222ddd$/m.test(fs.readFileSync(callLog, 'utf8')) && /2 running/.test(await page.textContent('#ctMsg')));
  await page.click('#ctBody tr:nth-child(1)');
  await page.evaluate(() => log('@@CTLOGS\n'));
  await page.click('#ctLogs');
  await wait(500);
  const out1 = await page.evaluate(() => $('#output').textContent.split('@@CTLOGS').pop());
  ok('📄 Logs: the container\'s output (stdout and stderr) in the Output window', /Logs of shop-api-1/.test(out1) && /Now listening on/.test(out1) && /slow request/.test(out1));
  await page.evaluate(() => ctInspect(ctSelected()));
  await wait(300);
  const out2 = await page.evaluate(() => $('#output').textContent);
  ok('Environment, Ports, Mounts from docker inspect', /ASPNETCORE_URLS=http:\/\/\+:8080/.test(out2) && /8080\/tcp -> 0\.0\.0\.0:5797/.test(out2) && /\/home\/u\/data -> \/data \(read-only\)/.test(out2));
  await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); }; });
  await page.click('#ctBrowse');
  await wait(300);
  ok('🌐 opens the published port', JSON.stringify(await app.evaluate(() => global.__opened)) === '["http://localhost:5797"]');
  const tBefore = await page.evaluate(() => terminals.length);
  await page.click('#ctShell');
  await page.waitForFunction((n) => terminals.length > n && (() => { const b = activeTerm.term.buffer.active; let s = ''; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(); return /INSIDE-CONTAINER/.test(s); })(), tBefore, { timeout: 15000 }).catch(() => {});
  ok('⌨ Terminal: a terminal running docker exec in the container', await page.evaluate(() => /shop-api-1 \(container\)/.test(activeTerm.title) && (() => { const b = activeTerm.term.buffer.active; let s = ''; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(); return /INSIDE-CONTAINER aaa111aaa111/.test(s); })()));
  await page.evaluate(() => showPanel('containers'));
  await page.click('#ctBody tr:nth-child(2)');
  await page.click('#ctRemove');
  await page.waitForFunction(() => $$('#ctBody tr').length === 1, null, { timeout: 8000 }).catch(() => {});
  ok('🗑 Remove (after confirming) runs docker rm -f', /^rm -f ccc222ccc222ddd$/m.test(fs.readFileSync(callLog, 'utf8')) && (await page.$$('#ctBody tr')).length === 1);
  ok('Build Image and Compose Up know the Dockerfile and compose.yaml', await page.evaluate(() => !$('#ctBuild').disabled && !$('#ctUp').disabled && /Api[\\/]Dockerfile/.test($('#ctBuild').title) && /compose\.yaml/.test($('#ctUp').title)));
  await page.evaluate(() => log('@@CTBUILD\n'));
  await page.evaluate(() => { ctBuild(); });
  await page.waitForFunction(() => /Build Image finished with exit code 0/.test($('#output').textContent.split('@@CTBUILD').pop()), null, { timeout: 15000 }).catch(() => {});
  const out3 = await page.evaluate(() => $('#output').textContent.split('@@CTBUILD').pop());
  ok('🔨 Build Image: docker build -f Api/Dockerfile -t api:dev <folder>, output in the Output window', /#1 building api:dev/.test(out3) && /Build Image finished with exit code 0/.test(out3), out3.slice(0, 300));
  await page.click('#ctTabs button[data-v="images"]');
  await page.waitForFunction(() => /api\s*dev/.test($('#ctBody').textContent.replace(/\s+/g, ' ')) || $$('#ctBody tr').length === 3, null, { timeout: 5000 }).catch(() => {});
  ok('Images tab lists the new image', (await page.$$eval('#ctBody tr', (r) => r.map((x) => `${x.children[0].textContent}:${x.children[1].textContent}`))).includes('api:dev'));
  await page.evaluate(() => log('@@CTUP\n'));
  await page.evaluate(() => { ctCompose(true); });
  await page.waitForFunction(() => /Compose Up finished/.test($('#output').textContent.split('@@CTUP').pop()), null, { timeout: 15000 }).catch(() => {});
  ok('⬆ Compose Up: docker compose -f compose.yaml up -d --build', /compose -f .*compose\.yaml up -d --build/.test(await page.evaluate(() => $('#output').textContent.split('@@CTUP').pop())));
  await page.evaluate((p) => updateSetting({ dockerPath: p }), path.join(W, 'p23', 'no-such-docker'));
  await page.evaluate(() => ctRefresh());
  ok('no docker: says how to get it', /Docker was not found/.test(await page.textContent('#ctMsg')));
  await page.evaluate((p) => updateSetting({ dockerPath: p }), fake);

  // ---------- Database Explorer ----------
  await page.evaluate(() => commands.showDatabase());
  await page.waitForFunction(() => $$('#dbxTree .dbx-obj').length === 2, null, { timeout: 10000 }).catch(() => {});
  const objs = await page.$$eval('#dbxTree .dbx-obj', (r) => r.map((x) => x.textContent));
  ok('Database Explorer finds data/shop.db: table and view with row counts', (await page.evaluate(() => $('#dbxConn').selectedOptions[0].textContent)).replace(/\\/g, '/') === 'data/shop.db' && /customers3 row\(s\)/.test(objs[0].replace(/[▸▦]/g, '')) && /g/.test(objs[1]), objs.join(' | '));
  await page.click('#dbxTree .dbx-obj');
  ok('a table opens to its columns (🔑 primary key)', (await page.$$eval('#dbxTree .dbx-col', (r) => r.map((x) => x.textContent))).join('|') === '🔑 id  INTEGER|name  TEXT NOT NULL');
  await page.evaluate(() => $('#dbxTree .dbx-obj').dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true })));
  await page.waitForFunction(() => $$('#dbxGrid tbody tr').length === 3, null, { timeout: 5000 }).catch(() => {});
  ok('double-click: Select Top 200 Rows into the grid', (await page.inputValue('#dbxSql')) === 'SELECT * FROM "customers" LIMIT 200;' && (await page.$$eval('#dbxGrid th', (r) => r.map((x) => x.textContent).join(','))) === 'id,name' && /3 row\(s\)/.test(await page.textContent('#dbxResultMsg')));
  await page.fill('#dbxSql', "INSERT INTO customers(name) VALUES ('Grete'); UPDATE customers SET name = 'Linus T' WHERE id = 3;");
  await page.press('#dbxSql', 'Control+Enter');
  await page.waitForFunction(() => /affected/.test($('#dbxResultMsg').textContent), null, { timeout: 5000 }).catch(() => {});
  ok('Ctrl+Enter runs changes and writes them to the file', /2 row\(s\) affected · saved to shop\.db/.test(await page.textContent('#dbxResultMsg')) && (() => { const d = new SQL.Database(fs.readFileSync(P('data/shop.db'))); const v = d.exec('SELECT COUNT(*), MAX(name) FROM customers')[0].values[0]; return v[0] === 4 && v[1] === 'Linus T'; })());
  await page.waitForFunction(() => /customers4 row/.test($('#dbxTree').textContent.replace(/[▸▾▦]/g, '')), null, { timeout: 5000 }).catch(() => {});
  ok('…and the tree shows the new row count', /customers4 row/.test((await page.textContent('#dbxTree')).replace(/[▸▾▦]/g, '')));
  await page.fill('#dbxSql', 'SELECT nope FROM customers');
  await page.click('#dbxExec');
  await wait(400);
  ok('a SQL error is shown, the grid is empty', /Error: no such column: nope/.test(await page.textContent('#dbxResultMsg')) && (await page.$$('#dbxGrid tr')).length === 0);
  await page.evaluate((p) => openFile(p), P('report.sql'));
  await page.evaluate(() => editor.focus());
  await page.keyboard.press('Control+Shift+E');
  await page.waitForFunction(() => $$('#dbxGrid tbody tr').length === 2, null, { timeout: 5000 }).catch(() => {});
  ok('Ctrl+Shift+E in a .sql file runs it on the chosen database', (await page.$$eval('#dbxGrid tbody td', (r) => r.map((x) => x.textContent).join(','))) === 'Grace,Grete');

  // ---------- Settings Sync ----------
  await page.evaluate(() => updateSetting({ fontSize: 17, theme: 'light' }));
  await page.evaluate(() => api.spell.add('Nexus'));
  await page.evaluate(() => api.ext.installSample('word-count'));
  await page.evaluate(() => commands.syncUpload());
  await page.waitForFunction(() => state.settings.syncGistId, null, { timeout: 8000 }).catch(() => {});
  const g = [...gists.values()][0];
  const up = g ? JSON.parse(g.files['nova-settings.json'].content) : {};
  ok('Upload: a secret gist with the settings, dictionary words and extensions', g && g.public === false && up.settings.fontSize === 17 && up.settings.theme === 'light' && up.dictionary.includes('Nexus') && up.extensions.some((e) => e.id === 'word-count') && !('syncGistId' in up.settings) && await page.evaluate(() => state.settings.syncGistId === 'g1'), JSON.stringify(up).slice(0, 200));
  await page.evaluate(() => updateSetting({ fontSize: 13, theme: 'dark' }));
  await page.evaluate(() => api.ext.uninstall('word-count'));
  await page.evaluate(() => log('@@SYNC\n'));
  await page.evaluate(() => commands.syncDownload());
  await page.waitForFunction(() => /Settings Sync: downloaded/.test($('#output').textContent.split('@@SYNC').pop()), null, { timeout: 8000 }).catch(() => {});
  const out4 = await page.evaluate(() => $('#output').textContent.split('@@SYNC').pop());
  ok('Download: settings back, missing extension installed, a report', await page.evaluate(() => state.settings.fontSize === 17 && state.settings.theme === 'light') && /2 setting\(s\) changed/.test(out4) && /Extensions installed: /.test(out4) && (await page.evaluate(() => api.ext.list())).some((e) => e.id === 'word-count'), out4.slice(0, 300));
  await page.evaluate(() => commands.syncUpload());
  await wait(500);
  ok('the next Upload updates the same gist', gists.size === 1 && JSON.parse(gists.get('g1').files['nova-settings.json'].content).settings.fontSize === 17);
  const exportFile = path.join(W, 'p23', 'nova-settings.json');
  await page.evaluate((f) => { window.__ask = ask; ask = async () => f; }, exportFile);
  await page.evaluate(() => commands.syncExport());
  await wait(300);
  ok('Export to a file', fs.existsSync(exportFile) && JSON.parse(fs.readFileSync(exportFile, 'utf8')).app === 'Nova IDE');
  await page.evaluate(() => updateSetting({ fontSize: 15 }));
  await page.evaluate(() => commands.syncImport());
  await wait(500);
  ok('Import from the file', await page.evaluate(() => state.settings.fontSize === 17));
  await page.evaluate(() => { ask = window.__ask; });
  await page.evaluate(() => updateSetting({ fontSize: 13, theme: 'dark' }));

  // ---------- menus + palette ----------
  const km = await page.evaluate(() => api.keymap());
  ok('menus: AI Chat (Ctrl+Alt+Shift+I), Execute SQL (Ctrl+Shift+E)', ['aiChat:Ctrl+Alt+Shift+I', 'executeSql:Ctrl+Shift+E', 'showImmediate:Ctrl+Alt+I'].every((x) => km.some((k) => `${k.cmd}:${k.key}` === x)));
  ok('palette has the new commands', await page.evaluate(() => ['aiChat', 'aiExplain', 'showContainers', 'showDatabase', 'executeSql', 'syncUpload', 'syncDownload', 'syncExport', 'syncImport'].every((c) => typeof commands[c] === 'function' && COMMAND_LIST.some((p) => p[0] === c))));
  await page.evaluate(() => { commands.aiChat(); commands.showDatabase(); });
  await wait(600);
  await page.screenshot({ path: path.join(W, 'p23.png') });

  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  server.close();
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
