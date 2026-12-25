// Phase 49: IntelliSense for PHP (Intelephense), shell scripts (bash-language-server), YAML (yaml-language-server) and
// Dockerfiles (installed from the status bar with npm); SQL IntelliSense in a New Query window (tables, alias columns,
// hovers, unknown-table warnings) against PostgreSQL; ✨ AI commit message and AI review of the changes.
// Needs: npm global intelephense, bash-language-server, yaml-language-server (dockerfile-language-server-nodejs is
// uninstalled first and installed by the test, so the npm registry must be reachable); PostgreSQL on 127.0.0.1:5433
// (see e2e48); port 18555 free (stand-in AI server).
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http'); const { execSync } = require('child_process');
const W = process.argv[2], APP = process.env.NOVA_APP || path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c, cwd) => { try { return execSync(c, { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (e) { return `EXIT ${e.status} ${e.stderr || ''}`; } };
const psql = (sql, db = 'postgres') => sh(`PGPASSWORD=novapass psql -h 127.0.0.1 -p 5433 -U postgres -d ${db} -tAqc "${sql}"`);

(async () => {
  if (!/^1$/.test(psql('select 1'))) sh("su postgres -s /bin/bash -c \"/usr/lib/postgresql/16/bin/pg_ctl -D /tmp/pg48/data -o '-p 5433 -k /tmp/pg48' -l /tmp/pg48/log -w start\"");
  psql('DROP DATABASE IF EXISTS shop49'); psql('CREATE DATABASE shop49');
  psql('CREATE TABLE customers (id int primary key, name text not null, email text); CREATE TABLE orders (id serial primary key, customer_id int references customers(id), total numeric(10,2), created_at timestamptz default now());', 'shop49');
  sh('npm uninstall -g dockerfile-language-server-nodejs');

  // the stand-in AI server (OpenAI protocol)
  const calls = [];
  const ai = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'coder' }] }));
      const j = JSON.parse(body);
      calls.push(j);
      const sys = (j.messages[0] && j.messages[0].content) || '';
      const text = /commit messages/.test(sys) ? 'fix: count from two\n\n- start the counter at 2 so totals include the first item'
        : /code reviewer/.test(sys) ? '```json\n{"summary": "One risky change.", "findings": [{"file": "src/counter.js", "line": 2, "severity": "warning", "message": "count is never reset: reset it in reset()"}]}\n```' : 'ok';
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }] }));
    });
  });
  await new Promise((r) => ai.listen(18555, '127.0.0.1', r));

  const D = path.join(W, 'p49');
  fs.rmSync(D, { recursive: true, force: true });
  const P = path.join(D, 'proj');
  const w = (rel, t) => { const f = path.join(P, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); return f; };
  w('lib/greet.php', '<?php\n/**\n * Says hello.\n */\nfunction greetUser(string $name, int $times = 1): string {\n    return str_repeat("Hello $name ", $times);\n}\n');
  const IDX = w('index.php', '<?php\nrequire __DIR__ . "/lib/greet.php";\necho greetUser("Ann");\ngree\n');
  const SH = w('deploy.sh', '#!/bin/bash\nbuild_app() {\n  echo building\n}\n\nbuild_app\n');
  const YML = w('config.yml', 'server:\n  port: 8080\n  port: 9090\n');
  const DF = w('Dockerfile', 'FROM node:22-alpine\nWORKDIR /app\nCOPY . .\nCMD ["node", "index.js"]\n');
  w('src/counter.js', 'let count = 1;\nfunction inc() { count++; }\nmodule.exports = { inc };\n');
  sh('git init -q && git -c user.name=t -c user.email=t@t add . && git -c user.name=t -c user.email=t@t commit -qm "feat: counter"', P);
  fs.writeFileSync(path.join(P, 'src/counter.js'), 'let count = 2;\nfunction inc() { count++; }\nmodule.exports = { inc };\n');
  sh('git add src/counter.js', P);

  const ud = path.join(W, 'ud49-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false, aiProvider: 'localai', aiBaseUrl: 'http://127.0.0.1:18555/v1', aiModel: 'coder' }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [P] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  await page.evaluate(() => { window.confirm = () => true; });
  const bw = await app.browserWindow(page); await bw.evaluate((x) => { x.show(); x.focus(); x.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  await page.waitForFunction((p) => state.root === p, P, { timeout: 30000 }).catch(() => {});
  const open = async (f) => { await page.evaluate((x) => openFile(x), f); await page.waitForFunction((x) => state.active && state.active.path === x, f, { timeout: 10000 }); };
  const ready = (lang, ms = 60000) => page.waitForFunction((l) => { const k = LSP.byLang.get(l); return k && LSP.servers.get(k) && LSP.servers.get(k).capabilities; }, lang, { timeout: ms }).then(() => true).catch(() => false);
  const req = (lang, method, params) => page.evaluate(async ([l, m, p]) => { const r = await api.lsp.request(LSP.byLang.get(l), m, { textDocument: { uri: editor.getModel().uri.toString() }, ...p }); return r && r.result; }, [lang, method, params]);
  const markers = (owner) => page.evaluate((o) => monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).filter((m) => !o || m.owner === o).map((m) => m.message), owner);

  // ---------- PHP ----------
  await open(IDX);
  ok('PHP: Intelephense starts for .php files', await ready('php'), await page.evaluate(() => $('#stLsp').textContent));
  // Intelephense indexes the folder first: ask until it knows lib/greet.php
  let r;
  let phpItems = [];
  for (let i = 0; i < 30 && !phpItems.includes('greetUser'); i++) {
    r = await req('php', 'textDocument/completion', { position: { line: 3, character: 4 } });
    phpItems = (Array.isArray(r) ? r : (r && r.items) || []).map((x) => x.label);
    if (!phpItems.includes('greetUser')) await wait(1000);
  }
  ok('…completion offers greetUser() from lib/greet.php', phpItems.includes('greetUser'), phpItems.slice(0, 8).join(','));
  r = await req('php', 'textDocument/hover', { position: { line: 2, character: 7 } });
  const hv = JSON.stringify(r || {});
  ok('…hover: the signature and its doc comment', /greetUser\(string \$name, int \$times = 1\): string/.test(hv) && /Says hello/.test(hv), hv.slice(0, 160));
  r = await req('php', 'textDocument/definition', { position: { line: 2, character: 7 } });
  const def = JSON.stringify(r || '');
  ok('…Go to Definition: lib/greet.php line 5', /greet\.php/.test(def) && /"line":4/.test(def), def.slice(0, 160));
  await page.evaluate(() => { const m = editor.getModel(); m.setValue(m.getValue().replace('gree\n', 'echo greetUser("Bob";\n')); });
  await page.waitForFunction(() => monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).length > 0, null, { timeout: 20000 }).catch(() => {});
  const phpDiag = await markers();
  ok('…a syntax error is marked', phpDiag.some((m) => /expected|unexpected/i.test(m)), phpDiag.join(' | '));

  // ---------- shell, YAML ----------
  await open(SH);
  ok('Shell scripts: bash-language-server starts for .sh', await ready('shell'), await page.evaluate(() => $('#stLsp').textContent));
  r = await req('shell', 'textDocument/definition', { position: { line: 5, character: 3 } });
  ok('…Go to Definition of a function call: line 2', /"line":1/.test(JSON.stringify(r || '')), JSON.stringify(r).slice(0, 120));
  r = await req('shell', 'textDocument/completion', { position: { line: 5, character: 5 } });
  const shItems = (Array.isArray(r) ? r : (r && r.items) || []).map((i) => i.label);
  ok('…completion offers build_app', shItems.includes('build_app'), shItems.slice(0, 6).join(','));
  await open(YML);
  ok('YAML: yaml-language-server starts', await ready('yaml'));
  await page.waitForFunction(() => monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).length > 0, null, { timeout: 20000 }).catch(() => {});
  const ymlDiag = await markers();
  ok('…a duplicate key is marked', ymlDiag.some((m) => /unique|duplicate/i.test(m)), ymlDiag.join(' | '));

  // ---------- Dockerfile: install from the status bar ----------
  await open(DF);
  await page.waitForFunction(() => /Dockerfile \(not installed\)/.test($('#stLsp').textContent), null, { timeout: 20000 }).catch(() => {});
  ok('Dockerfile: the status bar says the server is not installed', await page.evaluate(() => /Dockerfile \(not installed\)/.test($('#stLsp').textContent)), await page.evaluate(() => $('#stLsp').textContent));
  await page.evaluate(() => log('@@INST\n'));
  await page.click('#stLsp');
  await page.waitForFunction(() => /Language server installed|install failed/.test($('#panel-output').textContent.split('@@INST').pop()), null, { timeout: 240000 }).catch(() => {});
  const inst = await page.evaluate(() => $('#panel-output').textContent.split('@@INST').pop());
  ok('…clicking it runs npm install -g dockerfile-language-server-nodejs', /> npm install -g dockerfile-language-server-nodejs/.test(inst) && /Language server installed/.test(inst), inst.slice(-200).replace(/\n/g, '⏎'));
  ok('…and IntelliSense starts', await ready('dockerfile', 60000), await page.evaluate(() => $('#stLsp').textContent));
  r = await req('dockerfile', 'textDocument/hover', { position: { line: 1, character: 2 } });
  ok('…hover on WORKDIR explains it', /working directory/i.test(JSON.stringify(r || '')), JSON.stringify(r).slice(0, 120));

  // ---------- SQL IntelliSense ----------
  const url = 'postgres://postgres@127.0.0.1:5433/shop49?ssl=disable';
  await page.evaluate(async (u) => { const x = await api.db.connect(u, 'novapass', 'session'); if (x.ok) await dbxRemember(u); }, url);
  await page.waitForFunction(() => DBX.schema && DBX.schema.objects && DBX.schema.objects.length >= 2, null, { timeout: 20000 }).catch(() => {});
  await page.evaluate(() => dbxNewQuery());
  await page.waitForFunction(() => state.active && /\.sql$/.test(state.active.path), null, { timeout: 10000 });
  await page.evaluate(() => { editor.getModel().setValue('SELECT o. FROM orders o JOIN customers c ON c.id = o.customer_id;\n'); editor.setPosition({ lineNumber: 1, column: 10 }); editor.focus(); editor.trigger('t', 'editor.action.triggerSuggest'); });
  await page.waitForSelector('.suggest-widget.visible .monaco-list-row', { timeout: 10000 }).catch(() => {});
  const sq = await page.$$eval('.suggest-widget.visible .monaco-list-row .label-name', (x) => x.map((y) => y.textContent)).catch(() => []);
  ok('SQL: "o." suggests the columns of orders (from the database)', ['id', 'customer_id', 'total', 'created_at'].every((c) => sq.includes(c)) && !sq.includes('email'), sq.join(','));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { editor.getModel().setValue('SELECT * FROM '); editor.setPosition({ lineNumber: 1, column: 15 }); editor.trigger('t', 'editor.action.triggerSuggest'); });
  await page.waitForSelector('.suggest-widget.visible .monaco-list-row', { timeout: 10000 }).catch(() => {});
  const sq2 = await page.$$eval('.suggest-widget.visible .monaco-list-row .label-name', (x) => x.map((y) => y.textContent)).catch(() => []);
  ok('…after FROM: the tables', sq2.includes('customers') && sq2.includes('orders'), sq2.join(','));
  await page.keyboard.press('Escape');
  await page.evaluate(() => editor.getModel().setValue('SELECT c.email FROM customers c JOIN invoices i ON true;\n'));
  const hov = await page.evaluate(async () => { const h = await sqsHover(editor.getModel(), { lineNumber: 1, column: 22 }); return h ? h.contents.map((c) => c.value).join('\n') : ''; });
  ok('…hover on a table: its columns, types, primary key', /\*\*customers\*\*/.test(hov) && /🔑 id \| `integer`/.test(hov) && /name \| `text` \| not null/.test(hov), hov.slice(0, 160));
  await page.waitForFunction(() => monaco.editor.getModelMarkers({ owner: 'sql-schema' }).length > 0, null, { timeout: 10000 }).catch(() => {});
  const sm = await page.evaluate(() => monaco.editor.getModelMarkers({ owner: 'sql-schema' }).map((m) => m.message));
  ok('…an unknown table is underlined: "invoices: no such table or view"', sm.some((m) => /^invoices: no such table or view/.test(m)), sm.join(' | '));

  // ---------- AI for Git ----------
  await page.evaluate(() => commands.showGit());
  await page.waitForSelector('#aigMsgBtn', { timeout: 15000 }).catch(() => {});
  ok('Git: ✨ next to Commit and 🔍 Review', await page.evaluate(() => !!$('#aigMsgBtn') && !!$('#aigReviewBtn')));
  await page.click('#aigMsgBtn');
  await page.waitForFunction(() => /^fix: count from two/.test($('#gitMsg').value), null, { timeout: 15000 }).catch(() => {});
  const msgCall = calls.find((c) => /commit messages/.test(c.messages[0].content));
  ok('✨ writes the commit message from the staged diff, in the style of the recent subjects', await page.evaluate(() => /^fix: count from two\n\n- start the counter/.test($('#gitMsg').value)) && msgCall && /-let count = 1;\n\+let count = 2;/.test(msgCall.messages[1].content) && /- feat: counter/.test(msgCall.messages[1].content), await page.evaluate(() => $('#gitMsg').value));
  await page.click('#aigReviewBtn');
  await page.waitForFunction(() => state.errors.some((e) => e.code === 'AI review'), null, { timeout: 15000 }).catch(() => {});
  const rev = await page.evaluate(() => state.errors.filter((e) => e.code === 'AI review').map((e) => `${baseName(e.file)}:${e.line}:${e.sev}:${e.msg}`));
  ok('🔍 Review: findings in the Error List (src/counter.js:2, warning)', rev.length === 1 && /^counter\.js:2:warning:count is never reset/.test(rev[0]), rev.join(' | '));
  ok('…the summary in Output', await page.evaluate(() => /One risky change\.[\s\S]*1 finding\(s\) in the Error List/.test($('#panel-output').textContent)));

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  ai.close();
  await Promise.race([app.close(), new Promise((res) => setTimeout(res, 15000))]);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
