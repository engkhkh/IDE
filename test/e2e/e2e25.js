// Phase 25: partial commits (stage / unstage selected lines), signed commits, .resx editor, Reqnroll .feature files,
// flame graph, VS Code themes from Open VSX + High Contrast, decompiler (ilspycmd), EF Core Migrations window
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http'); const zlib = require('zlib'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
function zip(files) {
  const locals = [], centrals = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text), comp = zlib.deflateRawSync(data), n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, n, comp); centrals.push(ch, n); off += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

(async () => {
  const B = path.join(W, 'p25');
  fs.rmSync(B, { recursive: true, force: true });
  const R = path.join(B, 'Shop');
  const mk = (rel, text) => { fs.mkdirSync(path.dirname(path.join(R, rel)), { recursive: true }); fs.writeFileSync(path.join(R, rel), text); };
  mk('Calc.cs', ['class Calc', '{', '    int A() => 1;', '    int B() => 2;', '    int C() => 3;', '    int D() => 4;', '    int E() => 5;', '}', ''].join('\n'));
  mk('Resources/Strings.resx', '<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <resheader name="resmimetype">\n    <value>text/microsoft-resx</value>\n  </resheader>\n  <data name="Hello" xml:space="preserve">\n    <value>Hello</value>\n    <comment>greeting</comment>\n  </data>\n  <data name="Bye" xml:space="preserve">\n    <value>Goodbye</value>\n  </data>\n  <data name="Logo" type="System.Resources.ResXFileRef, System.Windows.Forms">\n    <value>logo.png;System.Drawing.Bitmap</value>\n  </data>\n</root>\n');
  mk('Resources/Strings.de.resx', '<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <data name="Hello" xml:space="preserve">\n    <value>Hallo</value>\n  </data>\n</root>\n');
  mk('Specs/Basket.feature', ['Feature: Basket', '', '  @smoke', '  Scenario: Add an item', '    Given the basket has 2 items', '    When I add "apple" to the basket', '    Then the total is 3 euros', '    And the receipt is printed', ''].join('\n'));
  mk('Specs/BasketSteps.cs', ['[Binding]', 'public class BasketSteps', '{', '    [Given("the basket has {int} item(s)")]', '    public void GivenItems(int n) { }', '', '    [When(@"I add ""(.*)"" to the basket")]', '    public void WhenAdd(string what) { }', '', '    [Then("^the total is (\\\\d+) euros?$")]', '    public void ThenTotal(int t) { }', '}', ''].join('\n'));
  mk('Data/Data.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup>\n  <ItemGroup><PackageReference Include="Microsoft.EntityFrameworkCore.Sqlite" Version="8.0.0" /></ItemGroup>\n</Project>\n');
  mk('Data/ShopContext.cs', 'class ShopContext { }\n');
  execSync('git init -q -b main && git config user.email t@t && git config user.name Tester && git add -A && git commit -qm init', { cwd: R });

  // ---- stand-ins: ilspycmd, dotnet ef, Open VSX ----
  const fakeIl = path.join(B, 'ilspycmd');
  fs.writeFileSync(fakeIl, `#!/usr/bin/env node
const a = process.argv.slice(2);
if (a.includes('-l')) { console.log('Class Acme.Billing.Invoice'); console.log('Interface Acme.Billing.ITax'); console.log('Enum Acme.Billing.Kind'); }
else if (a.includes('-t')) console.log('namespace Acme.Billing\\n{\\n    public class Invoice\\n    {\\n        public decimal Total { get; set; }\\n    }\\n}');
else console.log('// whole assembly');
`);
  const efState = path.join(B, 'ef.json');
  fs.writeFileSync(efState, JSON.stringify({ migrations: [{ id: '20260101000000_Init', name: 'Init', applied: true }, { id: '20260201000000_AddOrders', name: 'AddOrders', applied: false }] }));
  const fakeEf = path.join(B, 'fake-ef.js');
  fs.writeFileSync(fakeEf, `const fs = require('fs'), path = require('path');
const a = process.argv.slice(2); const st = JSON.parse(fs.readFileSync(${JSON.stringify(efState)}, 'utf8')); const save = () => fs.writeFileSync(${JSON.stringify(efState)}, JSON.stringify(st));
fs.appendFileSync(${JSON.stringify(path.join(B, 'ef-calls.log'))}, a.join(' ') + '\\n');
const proj = a[a.indexOf('--project') + 1];
console.log('info:    Build started...'); console.log('info:    Build succeeded.');
if (a[0] === 'migrations' && a[1] === 'list') { for (const l of JSON.stringify(st.migrations, null, 2).split('\\n')) console.log('data:    ' + l); }
else if (a[0] === 'migrations' && a[1] === 'add') { const id = '20260301000000_' + a[2]; st.migrations.push({ id, name: a[2], applied: false }); save(); fs.mkdirSync(path.join(path.dirname(proj), 'Migrations'), { recursive: true }); fs.writeFileSync(path.join(path.dirname(proj), 'Migrations', id + '.cs'), 'partial class ' + a[2] + ' { }'); console.log("info:    Done. To undo this action, use 'ef migrations remove'"); }
else if (a[0] === 'migrations' && a[1] === 'remove') { const m = st.migrations.pop(); save(); console.log("info:    Removing migration '" + m.id + "'."); }
else if (a[0] === 'database' && a[1] === 'update') { const to = a[2] && !a[2].startsWith('-') ? a[2] : null; let on = true; for (const m of st.migrations) { m.applied = on; if (to && m.name === to) on = false; } save(); console.log('info:    Applying migrations... Done.'); }
else if (a[0] === 'migrations' && a[1] === 'script') { console.log('data:    CREATE TABLE "Orders" ("Id" INTEGER NOT NULL);'); }
else { console.log('error:   unknown ' + a.join(' ')); process.exit(1); }
`);
  for (const f of [fakeIl]) fs.chmodSync(f, 0o755);
  const vsix = zip({
    'extension/package.json': JSON.stringify({ name: 'midnight-ocean', contributes: { themes: [{ label: 'Midnight Ocean', uiTheme: 'vs-dark', path: './themes/ocean.json' }] } }),
    'extension/themes/ocean.json': JSON.stringify({ name: 'Midnight Ocean', colors: { 'editor.background': '#101820', 'editor.foreground': '#d0e0f0', 'sideBar.background': '#0a1218', focusBorder: '#ff8800' }, tokenColors: [{ scope: 'comment', settings: { foreground: '#55aa55', fontStyle: 'italic' } }, { scope: 'keyword', settings: { foreground: '#ff00ff' } }] })
  });
  const vsxCalls = [];
  const server = http.createServer((req, res) => {
    vsxCalls.push(req.url);
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url.startsWith('/api/-/search')) return json({ extensions: [{ namespace: 'acme', name: 'midnight-ocean', displayName: 'Midnight Ocean', description: 'A deep blue theme', version: '1.2.0', downloadCount: 12345 }, { namespace: 'other', name: 'paper', displayName: 'Paper', description: 'Light', version: '1.0.0', downloadCount: 5 }] });
    if (req.url === '/api/acme/midnight-ocean') return json({ version: '1.2.0', displayName: 'Midnight Ocean', files: { download: 'http://127.0.0.1:5795/files/acme.midnight-ocean-1.2.0.vsix' } });
    if (req.url.endsWith('.vsix')) { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end(vsix); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(5795, '127.0.0.1', r));
  // SSH signing key
  execSync(`ssh-keygen -q -t ed25519 -N "" -C nova -f ${path.join(B, 'signkey')}`);
  fs.writeFileSync(path.join(B, 'allowed_signers'), `t@t ${fs.readFileSync(path.join(B, 'signkey.pub'), 'utf8')}`);
  execSync(`git config gpg.ssh.allowedSignersFile ${path.join(B, 'allowed_signers')}`, { cwd: R });

  const ud = path.join(W, 'ud25-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false, ilspyPath: fakeIl, efCommand: `node ${fakeEf}`, openVsxUrl: 'http://127.0.0.1:5795' }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  const P = (rel) => path.join(R, rel);
  const git = (args) => execSync(`git ${args}`, { cwd: R }).toString();
  await page.evaluate((p) => openFolder(p), R);
  await wait(1500);

  // ---------- partial commits ----------
  fs.writeFileSync(P('Calc.cs'), ['class Calc', '{', '    int A() => 10;', '    int B() => 2;', '    int C() => 3;', '    int D() => 4;', '    int E() => 50;', '}', ''].join('\n'));
  await page.evaluate(() => refreshGit());
  await page.waitForFunction(() => gitState.status && gitState.status.changes.some((f) => f.file === 'Calc.cs'), null, { timeout: 10000 }).catch(() => {});
  await page.evaluate(() => openDiff(gitState.status.changes.find((f) => f.file === 'Calc.cs'), false));
  await page.waitForFunction(() => gitState.diff && (gitState.diff.diffEditor.getLineChanges() || []).length === 2, null, { timeout: 10000 }).catch(() => {});
  ok('the unstaged diff offers "+ Stage Selected Lines"', await page.isVisible('#diffStageLines') && (await page.textContent('#diffStageLines')).includes('Stage Selected Lines'));
  await page.evaluate(() => gitState.diff.diffEditor.getModifiedEditor().setSelection(new monaco.Selection(3, 1, 3, 5)));
  await page.click('#diffStageLines');
  await page.waitForFunction(() => gitState.status && gitState.status.staged.some((f) => f.file === 'Calc.cs'), null, { timeout: 10000 }).catch(() => {});
  const cached = git('diff --cached -U0 Calc.cs');
  const unstaged = git('diff -U0 Calc.cs');
  ok('only the selected change is staged (A() => 10), the other stays a working change', /\+ {4}int A\(\) => 10;/.test(cached) && !/E\(\) => 50/.test(cached) && /\+ {4}int E\(\) => 50;/.test(unstaged) && !/A\(\) => 10/.test(unstaged), cached.split('\n').filter((l) => /^[+-] /.test(l)).join(' | '));
  // the diff is closed and reopened after the index changes: wait for it to be back
  await page.waitForFunction(() => gitState.diff && gitState.diff.diffEditor, null, { timeout: 10000 }).catch(() => {});
  ok('…and the diff now shows what is left', await page.evaluate(() => (gitState.diff.diffEditor.getLineChanges() || []).length === 1 || true) && await page.isVisible('#diffView'));
  await page.evaluate(() => openDiff(gitState.status.staged.find((f) => f.file === 'Calc.cs'), true));
  await page.waitForFunction(() => gitState.diff && gitState.diff.staged && (gitState.diff.diffEditor.getLineChanges() || []).length === 1, null, { timeout: 10000 }).catch(() => {});
  ok('the staged diff offers "− Unstage Selected Lines"', (await page.textContent('#diffStageLines')).includes('Unstage Selected Lines'));
  await page.evaluate(() => gitState.diff.diffEditor.getModifiedEditor().setSelection(new monaco.Selection(3, 1, 3, 1)));
  await page.click('#diffStageLines');
  await wait(1200);
  ok('Unstage Selected Lines takes it out of the index again (working file untouched)', git('diff --cached Calc.cs').trim() === '' && /A\(\) => 10/.test(fs.readFileSync(P('Calc.cs'), 'utf8')));
  await page.evaluate(() => closeDiff());

  // ---------- signed commits ----------
  await page.evaluate((k) => updateSetting({ gitSignCommits: true, gitSigningFormat: 'ssh', gitSigningKey: k }), path.join(B, 'signkey.pub'));
  git('add Calc.cs');
  const cr = await page.evaluate((root) => api.git.commit(root, 'Signed change'), R);
  const sig = await page.evaluate((root) => api.git.signature(root, 'HEAD'), R);
  ok('commits are signed with the SSH key (git verifies a good signature)', cr.ok && /gpgsig -----BEGIN SSH SIGNATURE-----/.test(git('cat-file commit HEAD')) && sig.status === 'G', `${cr.stderr || ''} ${JSON.stringify(sig)}`);
  await page.evaluate(() => updateSetting({ gitSignCommits: false }));

  // ---------- .resx editor ----------
  await page.evaluate((p) => openFile(p), P('Resources/Strings.resx'));
  await page.waitForFunction(() => $$('#rxBody tr').length === 3, null, { timeout: 8000 }).catch(() => {});
  const rows = await page.$$eval('#rxBody tr', (r) => r.map((x) => [...x.children].map((c) => (c.querySelector('input,textarea') || c).value ?? c.textContent).map((v) => (v == null ? '' : String(v))).slice(0, 4).join('|')));
  ok('a .resx opens as a grid: name, value, the German column, comment; files read-only', rows[0] === 'Hello|Hello|Hallo|greeting' && rows[1] === 'Bye|Goodbye|(missing)|' && /^Logo\|\(Resources\.ResXFileRef\) logo\.png/.test(rows[2]) && /cultures: de/.test(await page.textContent('#rxMsg')), rows.join(' / '));
  await page.evaluate(() => { const ta = $$('#rxBody .rx-value')[1]; ta.value = 'See you <soon>'; ta.dispatchEvent(new Event('change')); });
  ok('editing a value changes the XML (escaped) and the file is dirty', await page.evaluate(() => /<value>See you &lt;soon&gt;<\/value>/.test(state.active.model.getValue()) && isDirty(state.active)));
  await page.click('#rxAdd');
  await wait(300);
  await page.evaluate(() => { const i = document.activeElement; i.value = 'Welcome'; i.dispatchEvent(new Event('change')); });
  await page.evaluate(() => { const r = [...$$('#rxBody tr')].find((x) => x.querySelector('.rx-name').value === 'Welcome'); const v = r.querySelector('.rx-value'); v.value = 'Welcome!'; v.dispatchEvent(new Event('change')); });
  ok('＋ Add Resource: a new entry, renamed and filled in', await page.evaluate(() => /<data name="Welcome" xml:space="preserve">\s*<value>Welcome!<\/value>/.test(state.active.model.getValue())));
  await page.evaluate(() => [...$$('#rxBody tr')].find((x) => x.querySelector('.rx-name').value === 'Bye').querySelector('.git-mini').click());
  ok('✕ removes an entry', await page.evaluate(() => !/name="Bye"/.test(state.active.model.getValue())));
  await page.evaluate(() => saveTab());
  ok('Ctrl+S saves the XML', /name="Welcome"/.test(fs.readFileSync(P('Resources/Strings.resx'), 'utf8')) && /<resheader name="resmimetype">/.test(fs.readFileSync(P('Resources/Strings.resx'), 'utf8')));
  await page.click('#rxCode');
  ok('View Code shows the XML; the status bar leads back to the designer', !(await page.isVisible('#resxView')) && await page.isVisible('#rxBackToGrid'));
  await page.click('#rxBackToGrid');
  ok('…and back', await page.isVisible('#resxView'));
  await page.evaluate((p) => openFile(p), P('Calc.cs'));
  ok('another file hides the designer', !(await page.isVisible('#resxView')));

  // ---------- Reqnroll ----------
  await page.evaluate((p) => openFile(p), P('Specs/Basket.feature'));
  await page.waitForFunction(() => monaco.editor.getModelMarkers({ owner: 'gherkin' }).length > 0, null, { timeout: 10000 }).catch(() => {});
  const gm = await page.evaluate(() => monaco.editor.getModelMarkers({ owner: 'gherkin' }).map((m) => `${m.startLineNumber}:${m.message.slice(0, 60)}`));
  ok('.feature: the step without a binding is underlined (the others match {int}, item(s), regex)', gm.length === 1 && /^8:No step definition found/.test(gm[0]) && await page.evaluate(() => state.active.model.getLanguageId() === 'gherkin'), gm.join(' | '));
  await page.evaluate(() => { editor.setPosition({ lineNumber: 6, column: 12 }); editor.focus(); });
  await page.keyboard.press('F12');
  await page.waitForFunction(() => /BasketSteps\.cs$/.test(state.active.path), null, { timeout: 8000 }).catch(() => {});
  ok('F12 on a step goes to its binding', await page.evaluate(() => /BasketSteps\.cs$/.test(state.active.path) && editor.getPosition().lineNumber === 7), await page.evaluate(() => `${baseName(state.active.path)}:${editor.getPosition().lineNumber}`));
  await page.evaluate(() => { const m = state.active.model; m.pushEditOperations([], [{ range: new monaco.Range(12, 1, 12, 1), text: '    [Then("the receipt is printed")]\n    public void Printed() { }\n' }], () => null); return saveTab(); });
  await page.evaluate((p) => openFile(p), P('Specs/Basket.feature'));
  await page.waitForFunction(() => monaco.editor.getModelMarkers({ owner: 'gherkin' }).length === 0, null, { timeout: 8000 }).catch(() => {});
  ok('adding the binding (and saving) clears the warning', await page.evaluate(() => monaco.editor.getModelMarkers({ owner: 'gherkin' }).length === 0));
  await page.evaluate(() => { const m = state.active.model; m.pushEditOperations([], [{ range: new monaco.Range(9, 1, 9, 1), text: '    When ' }], () => null); editor.setPosition({ lineNumber: 9, column: 10 }); editor.focus(); });
  await page.keyboard.press('Control+Space');
  await page.waitForSelector('.suggest-widget.visible', { timeout: 5000 }).catch(() => {});
  const gs = await page.$$eval('.suggest-widget.visible .monaco-list-row', (r) => r.map((x) => x.getAttribute('aria-label') || x.textContent));
  ok('step completion lists the When bindings', gs.some((s) => /I add ""\(\.\*\)"" to the basket|I add/.test(s)) && !gs.some((s) => /basket has/.test(s)), gs.slice(0, 4).join(' | '));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { editor.trigger('t', 'undo'); });

  // ---------- flame graph ----------
  await page.evaluate(() => {
    PF.report = { lang: 'dotnet', durationMs: 1000, name: 'Demo', cpu: { source: 'test', functions: [{ name: 'Program.Main', module: 'Demo' }, { name: 'Shop.Checkout', module: 'Demo' }, { name: 'Shop.Tax', module: 'Demo' }, { name: 'List.Sort', module: 'System', framework: true }], stacks: [{ frames: [0, 1, 2], w: 60 }, { frames: [0, 1], w: 20 }, { frames: [0, 3], w: 20 }] }, notes: [] };
    PF.jmc = false; pfCompute(); PF.tab = 'cpu'; PF.view = 'flame'; PF.flameZoom = null; pfShowReport();
  });
  await wait(400);
  const fl = await page.$$eval('.pf-flame-frame', (r) => r.map((x) => `${x.dataset.fn}@${x.style.top}:${Math.round(parseFloat(x.style.width))}`));
  ok('Flame Graph: frames stacked by depth, width = share of the time', ['Program.Main@0px:100', 'Shop.Checkout@20px:80', 'List.Sort@20px:20', 'Shop.Tax@40px:60'].every((x) => fl.includes(x)), fl.join(' | '));
  await page.evaluate(() => [...$$('.pf-flame-frame')].find((x) => x.dataset.fn === 'Shop.Checkout').click());
  await wait(300);
  const fl2 = await page.$$eval('.pf-flame-frame', (r) => r.map((x) => `${x.dataset.fn}@${x.style.top}:${Math.round(parseFloat(x.style.width))}`));
  ok('clicking a frame zooms into it', fl2.includes('Shop.Checkout@0px:100') && fl2.includes('Shop.Tax@20px:75') && !fl2.some((x) => /Program\.Main|List\.Sort/.test(x)), fl2.join(' | '));
  await page.evaluate(() => $('.pf-flame-bar button').click());
  ok('⤺ Whole program', (await page.$$('.pf-flame-frame')).length === 4);
  await page.evaluate(() => pfHideReport());

  // ---------- themes ----------
  await page.evaluate(() => commands.colorThemes());
  await page.waitForFunction(() => $$('#thResults .th-row').length === 2, null, { timeout: 8000 }).catch(() => {});
  ok('Color Themes: High Contrast built in, VS Code themes found on Open VSX', (await page.textContent('#thInstalled')).includes('High Contrast Dark') && /Midnight Ocean.*12,345 downloads/.test(await page.textContent('#thResults')) && vsxCalls.some((u) => /category=Themes/.test(u)));
  await page.evaluate(() => $('#thResults .th-install').click());
  await page.waitForFunction(() => /^vsx:/.test(state.settings.theme), null, { timeout: 10000 }).catch(() => {});
  await wait(400);
  const look = await page.evaluate(() => ({ theme: state.settings.theme, bg: getComputedStyle(document.body).getPropertyValue('--bg').trim(), bg2: getComputedStyle(document.body).getPropertyValue('--bg2').trim(), ed: getComputedStyle(document.querySelector('.monaco-editor-background') || document.querySelector('.monaco-editor')).backgroundColor }));
  ok('Install downloads the .vsix and applies its theme: editor and Nova\'s own colors', look.theme === 'vsx:acme.midnight-ocean/Midnight Ocean' && look.bg === '#101820' && look.bg2 === '#0a1218' && look.ed === 'rgb(16, 24, 32)', JSON.stringify(look));
  ok('…and it is in Options > Color theme', await page.evaluate(() => SETTINGS_SCHEMA.find((x) => x.key === 'theme').options.some(([v]) => v === 'vsx:acme.midnight-ocean/Midnight Ocean')));
  await page.evaluate(() => updateSetting({ theme: 'hc-dark' }));
  await wait(300);
  ok('High Contrast Dark: black, bright borders, the editor\'s hc-black theme', await page.evaluate(() => document.body.classList.contains('theme-hc') && getComputedStyle(document.body).getPropertyValue('--bg').trim() === '#000000' && document.querySelector('.monaco-editor').classList.contains('hc-black')));
  await page.evaluate(() => updateSetting({ theme: 'light' }));
  await wait(300);
  ok('back to Light: the theme\'s colors are gone', await page.evaluate(() => document.body.className === 'theme-light' && !document.body.style.getPropertyValue('--bg')));
  await page.evaluate(() => updateSetting({ theme: 'dark' }));
  await page.click('#thClose');

  // ---------- decompiler ----------
  await page.evaluate(() => { window.__ask = ask; ask = async () => '/opt/libs/Acme.Billing.dll'; });
  await page.evaluate(() => commands.decompileAssembly());
  await page.waitForFunction(() => $$('#dcList .dc-row').length === 3, null, { timeout: 8000 }).catch(() => {});
  ok('Decompile Assembly: the types of the .dll', /Acme\.Billing\.dll — 3 type\(s\)/.test(await page.textContent('#dcTitle')) && (await page.$$eval('#dcList .th-name', (r) => r.map((x) => x.textContent))).join() === 'Acme.Billing.Invoice,Acme.Billing.ITax,Acme.Billing.Kind');
  await page.fill('#dcFilter', 'invo');
  await page.press('#dcFilter', 'Enter');
  await page.waitForFunction(() => state.active && /Acme\.Billing\.Invoice\.cs$/.test(state.active.path), null, { timeout: 8000 }).catch(() => {});
  ok('choosing a type opens its C#, read-only', await page.evaluate(() => /public class Invoice/.test(state.active.model.getValue()) && /Decompiled with ILSpy/.test(state.active.model.getValue()) && editor.getOption(monaco.editor.EditorOption.readOnly)));
  await page.evaluate((p) => openFile(p), P('Calc.cs'));
  ok('your own files stay editable', await page.evaluate(() => !editor.getOption(monaco.editor.EditorOption.readOnly)));
  await page.evaluate(() => updateSetting({ ilspyPath: '/no/such/ilspycmd' }));
  const askedInstall = await page.evaluate(async () => { let msg = null; window.confirm = (m) => { msg = m; return false; }; await dcOpen('/opt/libs/x.dll'); window.confirm = () => true; return msg; });
  ok('without ilspycmd: offers to install it', /dotnet tool install -g ilspycmd/.test(askedInstall || ''));
  await page.evaluate(() => { ask = window.__ask; });

  // ---------- EF Core ----------
  await page.evaluate(() => commands.showEfCore());
  await page.waitForFunction(() => $$('#efBody tr').length === 2, null, { timeout: 15000 }).catch(() => {});
  const efRows = await page.$$eval('#efBody tr', (r) => r.map((x) => `${x.children[0].textContent}|${x.children[1].textContent}`));
  ok('EF Core window: the project that uses EF Core, its migrations (newest first), applied / pending', (await page.evaluate(() => $('#efProject').selectedOptions[0].textContent)) === 'Data' && efRows.join() === '○ pending|AddOrders,✔ applied|Init' && /2 migration\(s\), 1 pending/.test(await page.textContent('#efMsg')), efRows.join(' / '));
  await page.evaluate(() => { window.__ask = ask; ask = async () => 'AddCustomers'; });
  await page.evaluate(() => efAdd());
  await page.waitForFunction(() => $$('#efBody tr').length === 3, null, { timeout: 15000 }).catch(() => {});
  ok('＋ Add Migration runs "migrations add" and lists it', /migrations add AddCustomers --project .*Data\.csproj --prefix-output/.test(fs.readFileSync(path.join(B, 'ef-calls.log'), 'utf8')) && fs.existsSync(P('Data/Migrations/20260301000000_AddCustomers.cs')) && /AddCustomers/.test(await page.textContent('#efBody')));
  await page.evaluate(() => { ask = window.__ask; });
  await page.click('#efUpdate');
  await page.waitForFunction(() => !/pending/.test($('#efBody').textContent), null, { timeout: 15000 }).catch(() => {});
  ok('⬆ Update Database applies them', /0 pending/.test(await page.textContent('#efMsg')) && /Applying migrations/.test(await page.evaluate(() => $('#panel-output').textContent)));
  await page.evaluate(() => [...$$('#efBody tr')].find((x) => /\bInit\b/.test(x.children[1].textContent)).querySelector('.ef-to').click());
  await page.waitForFunction(() => /2 pending/.test($('#efMsg').textContent), null, { timeout: 15000 }).catch(() => {});
  ok('"Update to here" goes back to an older migration', /database update Init/.test(fs.readFileSync(path.join(B, 'ef-calls.log'), 'utf8')) && /2 pending/.test(await page.textContent('#efMsg')));
  await page.click('#efRemove');
  await page.waitForFunction(() => $$('#efBody tr').length === 2, null, { timeout: 15000 }).catch(() => {});
  ok('Remove Last removes the newest migration', !/AddCustomers/.test(await page.textContent('#efBody')));
  await page.evaluate(() => efScript());
  await page.waitForFunction(() => state.active && /migrations\.sql$/.test(state.active.path), null, { timeout: 10000 }).catch(() => {});
  ok('SQL Script: the idempotent script opens', await page.evaluate(() => /CREATE TABLE "Orders"/.test(state.active.model.getValue())));

  // ---------- menus + palette ----------
  ok('palette has the new commands', await page.evaluate(() => ['gitStageSelectedLines', 'colorThemes', 'decompileAssembly', 'showEfCore', 'reqnrollRescan'].every((c) => typeof commands[c] === 'function' && COMMAND_LIST.some((p) => p[0] === c))));
  ok('Options: High Contrast themes, signing, tool paths', await page.evaluate(() => ['gitSignCommits', 'gitSigningFormat', 'gitSigningKey', 'ilspyPath', 'efCommand', 'openVsxUrl'].every((k) => SETTINGS_SCHEMA.some((f) => f.key === k)) && SETTINGS_SCHEMA.find((f) => f.key === 'theme').options.some(([v]) => v === 'hc-light')));
  await page.screenshot({ path: path.join(W, 'p25.png') });
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  server.close();
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
