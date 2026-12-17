// Phase 36: IntelliSense for remote folders — the language servers run on the remote machine (TypeScript and
// Python copied there once, C# when installed there), URIs mapped both ways; against a real OpenSSH server
// (test/sshd-test.sh): diagnostics, hover, completion, signature help, Go to Definition into another remote file,
// references, rename across files, Python diagnostics + completion, C# missing there, no second copy after a restart
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c, cwd) => { try { return execSync(c, { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `${e.stdout || ''}${e.stderr || ''}`; } };
const asUser = (c) => sh(`su - novatest -c ${JSON.stringify(c)}`);

(async () => {
  const SSHD = '/tmp/nova-sshd';
  const fp = sh(`bash ${APP}/test/sshd-test.sh ${SSHD} 2222`).trim().split('\n').pop();
  asUser('pkill -f "[l]angserver|[c]li.mjs|[t]sserver" ; rm -rf ~/web ~/.nova-ide/lsp && mkdir -p ~/web/src ~/web/tools ~/web/Prog');
  const R = '/home/novatest/web';
  fs.writeFileSync(`${R}/tsconfig.json`, JSON.stringify({ compilerOptions: { strict: true, target: 'es2020', module: 'commonjs' }, include: ['src'] }));
  fs.writeFileSync(`${R}/src/math.ts`, '/** Adds two numbers */\nexport function add(a: number, b: number) { return a + b; }\nexport function subtract(a: number, b: number) { return a - b; }\n');
  fs.writeFileSync(`${R}/src/app.ts`, "import { add } from './math';\nconst total: number = add(1, 2);\nconst bad: number = \"text\";\nconsole.log(total, bad);\n");
  fs.writeFileSync(`${R}/tools/calc.py`, 'def double(x: int) -> int:\n    return x * 2\n\ny: int = "no"\nprint(double(2))\n');
  fs.writeFileSync(`${R}/Prog/Prog.csproj`, '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>\n');
  fs.writeFileSync(`${R}/Prog/Program.cs`, 'System.Console.WriteLine("hi");\n');
  sh(`chown -R novatest:novatest ${R}`);
  const ROOT = 'ssh://novatest@127.0.0.1:2222/home/novatest/web';
  const P = (rel) => `${ROOT}/${rel}`;

  const ud = path.join(W, 'ud36-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: true, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  fs.writeFileSync(path.join(ud, 'ssh-known-hosts.json'), JSON.stringify({ '127.0.0.1:2222': fp }));
  fs.writeFileSync(path.join(ud, 'ssh-hosts.json'), JSON.stringify({ 'novatest@127.0.0.1:2222': { host: '127.0.0.1', port: 2222, user: 'novatest', identityFile: `${SSHD}/id_ed25519`, last: Date.now() } }));
  const errors = [];
  const launch = async () => {
    const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1', SSH_AUTH_SOCK: '' } });
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
    await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
    const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
    await page.evaluate(() => { window.confirm = () => false; });
    return { app, page };
  };
  let { app, page } = await launch();
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);
  const setCursor = (l, c) => page.evaluate(([l2, c2]) => { editor.setPosition({ lineNumber: l2, column: c2 }); editor.focus(); }, [l, c]);
  const lspReady = (name) => page.waitForFunction((n) => { const t = document.querySelector('#stLsp').textContent; return new RegExp(n).test(t) && !/⟳/.test(t); }, name, { timeout: 180000 }).catch(() => {});

  await page.evaluate((r) => openFolder(r), ROOT);
  await page.waitForFunction((r) => state.root === r, ROOT, { timeout: 30000 }).catch(() => {});
  await page.evaluate(() => log('@@L1\n'));

  // ---------- TypeScript: the server is copied there once and runs there ----------
  await page.evaluate((p) => openFile(p), P('src/app.ts'));
  await lspReady('TypeScript');
  let o = await out('@@L1');
  ok('the TypeScript server is copied to the remote machine once', /IntelliSense: Copying the language servers \(typescript-language-server, typescript\) to \/home\/novatest\/\.nova-ide\/lsp\/typescript-language-server-[\d.]+_typescript-[\d.]+ on 127\.0\.0\.1/.test(o) && /IntelliSense: Language servers copied \([\d.]+ MB/.test(o), (o.match(/IntelliSense:[^\n]*/g) || []).join(' / '));
  ok('…and runs there, as the remote user, with Node there', /cli\.mjs --stdio/.test(sh('pgrep -u novatest -af "[c]li.mjs"')) && /tsserver/.test(sh('pgrep -u novatest -af "[t]sserver"')), sh('pgrep -u novatest -af "[c]li.mjs|[t]sserver"').trim().slice(0, 200));
  ok('status bar: TypeScript ready', /TypeScript/.test(await page.textContent('#stLsp')) && !/⚠|✕/.test(await page.textContent('#stLsp')), await page.textContent('#stLsp'));
  await page.waitForFunction(() => intellisenseProblems().length >= 1, null, { timeout: 60000 }).catch(() => {});
  const probs = await page.evaluate(() => intellisenseProblems().map((p) => `${p.file}:${p.line}:${p.code}`));
  ok('diagnostics for the remote file (Error List, ssh:// path)', probs.includes(`${P('src/app.ts')}:3:2322`), probs.join(', '));
  ok('squiggles in the editor', await page.evaluate(() => monaco.editor.getModelMarkers({ owner: 'lsp' }).some((m) => m.startLineNumber === 3)));

  await setCursor(2, 24);
  await page.evaluate(() => editor.trigger('t', 'editor.action.showHover'));
  await page.waitForSelector('.monaco-hover-content', { timeout: 15000 }).catch(() => {});
  await wait(600);
  const hover = await page.$$eval('.monaco-hover-content', (e) => e.map((x) => x.innerText).join(' | ')).catch(() => '');
  ok('hover: the signature and doc comment from the other remote file', /add\(a: number, b: number\)/.test(hover) && /Adds two numbers/.test(hover), hover.replace(/\s+/g, ' ').slice(0, 120));
  await page.keyboard.press('Escape');

  await page.evaluate(() => { const m = editor.getModel(); const ln = m.getLineCount(); m.pushEditOperations([], [{ range: new monaco.Range(ln, 1, ln, 1), text: 'console.' }], () => null); editor.setPosition({ lineNumber: ln, column: 9 }); editor.focus(); });
  await page.evaluate(() => editor.trigger('t', 'editor.action.triggerSuggest'));
  await page.waitForSelector('.suggest-widget.visible .monaco-list-row', { timeout: 20000 }).catch(() => {});
  await wait(800);
  const sugg = await page.$$eval('.suggest-widget.visible .monaco-list-row .label-name', (r) => r.map((x) => x.textContent)).catch(() => []);
  ok('completion (console.)', ['assert', 'clear', 'count', 'error'].some((m) => sugg.includes(m)), sugg.slice(0, 6).join(', '));
  await page.keyboard.type('lo'); await wait(300); await page.keyboard.press('Enter'); await wait(300);
  await page.keyboard.type('(');
  await page.waitForSelector('.parameter-hints-widget.visible', { timeout: 10000 }).catch(() => {});
  const sig = await page.$eval('.parameter-hints-widget', (e) => e.innerText).catch(() => '');
  ok('signature help', /log\(/.test(sig), sig.replace(/\s+/g, ' ').slice(0, 80));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const m = editor.getModel(); const ln = m.getLineCount(); m.pushEditOperations([], [{ range: new monaco.Range(ln, 1, ln, m.getLineMaxColumn(ln)), text: '' }], () => null); });

  await setCursor(2, 24);
  await page.evaluate(() => editor.trigger('t', 'editor.action.revealDefinition'));
  await page.waitForFunction((p) => state.active && state.active.path === p, P('src/math.ts'), { timeout: 15000 }).catch(() => {});
  const defPos = await page.evaluate(() => ({ path: state.active.path, line: editor.getPosition().lineNumber }));
  ok('Go to Definition opens the other remote file (ssh:// path, line 2)', defPos.path === P('src/math.ts') && defPos.line === 2, JSON.stringify(defPos));

  await setCursor(2, 18);
  const refs = await page.evaluate(async () => { const key = LSP.byLang.get('typescript'); let r = await api.lsp.request(key, 'textDocument/references', { textDocument: { uri: editor.getModel().uri.toString() }, position: { line: 1, character: 17 }, context: { includeDeclaration: true } }); r = r && r.result; return (r || []).map((x) => `${lspPathOf(monaco.Uri.parse(x.uri)).split('/').pop()}:${x.range.start.line + 1}`).sort(); });
  ok('Find All References: both remote files', JSON.stringify(refs) === JSON.stringify(['app.ts:1', 'app.ts:2', 'math.ts:2']), JSON.stringify(refs));

  await setCursor(2, 18);
  await page.evaluate(() => editor.trigger('t', 'editor.action.rename'));
  await page.waitForSelector('.rename-box input', { timeout: 10000 }).catch(() => {});
  await wait(400);
  await page.keyboard.press('Control+a'); await page.keyboard.type('sum'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => state.tabs.filter((t) => /\bsum\b/.test(t.model.getValue())).length === 2, null, { timeout: 15000 }).catch(() => {});
  const renamed = await page.evaluate(() => state.tabs.filter((t) => /\.ts$/.test(t.path)).map((t) => `${baseName(t.path)}:${/\bsum\(/.test(t.model.getValue())}:${isDirty(t)}`).sort());
  ok('Rename across the remote files (WorkspaceEdit keys mapped back)', JSON.stringify(renamed) === JSON.stringify(['app.ts:true:true', 'math.ts:true:true']), renamed.join(', '));
  await page.evaluate(() => commands.saveAll());
  await wait(1200);
  ok('…saved there', /export function sum\(/.test(fs.readFileSync(`${R}/src/math.ts`, 'utf8')) && /import \{ sum \} from/.test(fs.readFileSync(`${R}/src/app.ts`, 'utf8')));

  // ---------- Python ----------
  await page.evaluate(() => log('@@L2\n'));
  await page.evaluate((p) => openFile(p), P('tools/calc.py'));
  await lspReady('Python');
  await page.waitForFunction((f) => intellisenseProblems().some((p) => p.file === f), P('tools/calc.py'), { timeout: 90000 }).catch(() => {});
  o = await out('@@L2');
  const pyProbs = await page.evaluate((f) => intellisenseProblems().filter((p) => p.file === f).map((p) => `${p.line}:${p.msg.slice(0, 60)}`), P('tools/calc.py'));
  ok('Python: Pyright copied there, its diagnostics for the remote file', /Copying the language servers \(pyright\)/.test(o) && pyProbs.some((p) => /^4:/.test(p)), `${pyProbs.join(' | ')} / ${(o.match(/IntelliSense:[^\n]*/g) || []).join(' / ')}`);
  const pyComp = await page.evaluate(async () => { const key = LSP.byLang.get('python'); let r = await api.lsp.request(key, 'textDocument/completion', { textDocument: { uri: editor.getModel().uri.toString() }, position: { line: 4, character: 9 } }); r = r && r.result; const items = Array.isArray(r) ? r : (r && r.items) || []; return items.map((i) => i.label); });
  ok('Python completion ("dou" -> double)', pyComp.includes('double'), pyComp.slice(0, 8).join(', '));

  // ---------- C#: csharp-ls is not on the remote machine ----------
  await page.evaluate(() => log('@@L3\n'));
  await page.evaluate((p) => openFile(p), P('Prog/Program.cs'));
  await page.waitForFunction(() => /needs csharp-ls installed there/.test($('#panel-output').textContent.split('@@L3').pop()), null, { timeout: 30000 }).catch(() => {});
  o = await out('@@L3');
  const cs = await page.evaluate(() => { const s = LSP.status.get('csharp'); return s && { state: s.state, install: s.install && s.install.label }; });
  ok('C#: csharp-ls missing there — said so, with an install offer for that machine', /C# \(csharp-ls\) IntelliSense on 127\.0\.0\.1 needs csharp-ls installed there/.test(o) && cs && cs.state === 'missing' && cs.install === 'Install C# language server on 127.0.0.1', JSON.stringify(cs));

  // ---------- restart: no second copy ----------
  await page.screenshot({ path: path.join(W, 'p36.png') });
  await app.close();
  ({ app, page } = await launch());
  await page.evaluate((r) => openFolder(r), ROOT);
  await page.waitForFunction((r) => state.root === r, ROOT, { timeout: 30000 }).catch(() => {});
  await page.evaluate(() => log('@@L4\n'));
  await page.evaluate((p) => openFile(p), P('src/app.ts'));
  await lspReady('TypeScript');
  await page.waitForFunction(() => intellisenseProblems().length >= 1, null, { timeout: 60000 }).catch(() => {});
  o = await out('@@L4');
  ok('after a restart: ready again without copying anything', !/Copying the language servers/.test(o) && await page.evaluate(() => intellisenseProblems().some((p) => p.line === 3)), (o.match(/IntelliSense:[^\n]*/g) || ['(no copy messages)']).join(' / '));
  await app.close();
  await new Promise((r) => setTimeout(r, 1500));
  ok('closing Nova ends the servers on the remote machine', !/cli\.mjs|tsserver|langserver/.test(sh('pgrep -u novatest -af "[c]li.mjs|[t]sserver|[l]angserver"')), sh('pgrep -u novatest -af "[c]li.mjs|[t]sserver|[l]angserver"').slice(0, 200));

  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  process.exit(0);
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
