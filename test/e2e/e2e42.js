// Phase 42: New Solution Explorer View (floating views rooted at a project or folder) and code analysis
// (Properties > Code Analysis page, Build > Run Code Analysis on Solution / Alt+F11, .editorconfig rule severities)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c, cwd) => { try { return execSync(c, { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `EXIT ${e.status}\n${e.stdout || ''}${e.stderr || ''}`; } };

(async () => {
  const D = path.join(W, 'p42');
  fs.rmSync(D, { recursive: true, force: true });
  const mk = (rel, text) => { fs.mkdirSync(path.dirname(path.join(D, rel)), { recursive: true }); fs.writeFileSync(path.join(D, rel), text); };
  mk('nuget.config', '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>');
  mk('App/App.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n</Project>\n');
  mk('App/Program.cs', 'System.Console.WriteLine(new App.Models.Calc().Twice(21));\n');
  // CA1822 (mark members as static) is only reported with AnalysisMode All (or a severity in .editorconfig)
  mk('App/Models/Calc.cs', 'namespace App.Models;\n\npublic class Calc\n{\n    public int Twice(int x) => x * 2;\n}\n');
  mk('Lib/Lib.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n');
  mk('Lib/Util.cs', 'namespace Lib;\npublic static class Util { public static int One() => 1; }\n');
  sh('dotnet new sln -n Shop --format sln 2>/dev/null || dotnet new sln -n Shop; dotnet sln Shop.sln add App/App.csproj Lib/Lib.csproj', D);
  const CSP = path.join(D, 'App/App.csproj');
  const csproj = () => fs.readFileSync(CSP, 'utf8');

  const ud = path.join(W, 'ud42-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [D] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  await page.waitForFunction(() => window.SOL && SOL.model && SOL.model.items.filter((i) => i.type === 'project').length === 2, null, { timeout: 60000 }).catch(() => {});
  await page.evaluate(() => { window.confirm = () => true; });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);
  const rowOf = (p) => `#tree .sol-row[data-key="proj:${p}"]`;
  const clickMenu = async (label) => { await page.locator('#ctxMenu div', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).first().click(); await wait(800); };
  const viewLabels = (id) => page.$$eval(`#sv${id} .sev-tree .tree-row .label`, (l) => l.map((x) => x.textContent)).catch(() => []);
  await page.evaluate((p) => setStartup(p, true), CSP);
  await page.waitForSelector(rowOf(CSP), { timeout: 30000 }).catch(() => {});

  // ---------- New Solution Explorer View on a project ----------
  await page.click(rowOf(CSP), { button: 'right' });
  await wait(300);
  await clickMenu('New Solution Explorer View');
  await page.waitForSelector('#sv1 .sev-tree .tree-row', { timeout: 15000 }).catch(() => {});
  let labels = await viewLabels(1);
  ok('Project menu ▸ New Solution Explorer View: a floating window "Solution Explorer (1) - App" rooted at the project', await page.textContent('#sv1 .sev-title').catch(() => '') === 'Solution Explorer (1) - App'
    && labels[0] === 'App' && labels.includes('Dependencies') && labels.includes('Models') && labels.includes('Program.cs') && !labels.includes('Lib') && !labels.some((l) => /^Solution/.test(l)), JSON.stringify(labels));
  const mainRoot = await page.$eval('#tree .tree-row .label', (l) => l.textContent);
  ok('…the main Solution Explorer still shows the whole solution', /^Solution 'Shop' \(2 of 2 projects\)/.test(mainRoot) && !(await page.$('#sxScopeBar:not(.hidden)')), mainRoot);
  await page.locator('#sv1 .sev-tree .tree-row', { hasText: 'Program.cs' }).first().click();
  await page.waitForFunction(() => state.active && /Program\.cs$/.test(state.active.path), null, { timeout: 10000 }).catch(() => {});
  ok('…clicking a file in the view opens it', await page.evaluate(() => !!state.active && /App[\\/]Program\.cs$/.test(state.active.path)));
  await page.locator('#sv1 .sev-tree .tree-row', { hasText: 'Models' }).first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('#sv1 .sev-tree .tree-row .label')].some((l) => l.textContent === 'Calc.cs'), null, { timeout: 10000 }).catch(() => {});
  ok('…expanding a folder in the view shows its files', (await viewLabels(1)).includes('Calc.cs'));
  // a change to the project (new file) shows up in the view
  fs.writeFileSync(path.join(D, 'App/Models/Shape.cs'), 'namespace App.Models;\npublic record Shape(int Sides);\n');
  await page.evaluate((p) => refreshProject(p), CSP);
  await page.waitForFunction(() => [...document.querySelectorAll('#sv1 .sev-tree .tree-row .label')].some((l) => l.textContent === 'Shape.cs'), null, { timeout: 15000 }).catch(() => {});
  ok('…follows changes to the project (a new file appears)', (await viewLabels(1)).includes('Shape.cs'));
  // the view's rows have the same context menus
  await page.locator('#sv1 .sev-tree .tree-row', { hasText: 'App' }).first().click({ button: 'right' });
  await wait(300);
  const items = await page.$$eval('#ctxMenu div', (d) => d.map((x) => x.textContent)).catch(() => []);
  ok('…right-click on the project in the view: the project menu (Build, Properties, ...)', items.includes('Build') && items.includes('Properties') && items.includes('New Solution Explorer View'), items.slice(0, 8).join(' | '));
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 900);
  await wait(200);

  // ---------- a view rooted at a folder ----------
  const MODELS = path.join(D, 'App/Models');
  await page.locator(`#tree .tree-row[data-path="${MODELS}"]`).first().click({ button: 'right' });
  await wait(300);
  await clickMenu('New Solution Explorer View');
  await page.waitForSelector('#sv2 .sev-tree .tree-row', { timeout: 15000 }).catch(() => {});
  labels = await viewLabels(2);
  ok('Folder menu ▸ New Solution Explorer View: "Solution Explorer (2) - Models" with the folder\'s files', await page.textContent('#sv2 .sev-title').catch(() => '') === 'Solution Explorer (2) - Models' && labels[0] === 'Models' && labels.includes('Calc.cs') && labels.includes('Shape.cs') && !labels.includes('Program.cs'), JSON.stringify(labels));
  // move it by the title bar; the one used last is in front
  const before = await page.$eval('#sv2', (p) => [p.offsetLeft, p.offsetTop]);
  const hb = await page.$eval('#sv2 .sev-title', (t) => { const r = t.getBoundingClientRect(); return [r.x + 20, r.y + 5]; });
  await page.mouse.move(hb[0], hb[1]); await page.mouse.down(); await page.mouse.move(hb[0] - 300, hb[1] + 120, { steps: 5 }); await page.mouse.up();
  const after = await page.$eval('#sv2', (p) => [p.offsetLeft, p.offsetTop]);
  ok('…the window moves by its title bar and is in front', after[0] === before[0] - 300 && after[1] === before[1] + 120 && await page.evaluate(() => +$('#sv2').style.zIndex > +$('#sv1').style.zIndex), `${before} → ${after}`);
  // the file deleted on disk: gone from both
  fs.unlinkSync(path.join(D, 'App/Models/Shape.cs'));
  await page.evaluate((p) => refreshProject(p), CSP);
  await page.waitForFunction(() => ![...document.querySelectorAll('.sev-tree .tree-row .label')].some((l) => l.textContent === 'Shape.cs'), null, { timeout: 15000 }).catch(() => {});
  ok('…a deleted file disappears from the views', !(await viewLabels(1)).includes('Shape.cs') && !(await viewLabels(2)).includes('Shape.cs'));
  await page.click('#sv2 .sev-close');
  ok('✕ closes a view (the other stays)', !(await page.$('#sv2')) && !!(await page.$('#sv1')));
  // View menu command on the selection (Lib selected)
  await page.click(rowOf(path.join(D, 'Lib/Lib.csproj')));
  await page.evaluate(() => commands.newSolutionExplorerView());
  await page.waitForSelector('#sv3 .sev-tree .tree-row', { timeout: 15000 }).catch(() => {});
  ok('View ▸ New Solution Explorer View: a view of the selected project (Lib)', await page.textContent('#sv3 .sev-title').catch(() => '') === 'Solution Explorer (3) - Lib' && (await viewLabels(3)).includes('Util.cs'));
  await page.click('#sv3 .sev-close');
  await page.click('#sv1 .sev-close');

  // ---------- Code Analysis page ----------
  await page.click(rowOf(CSP));
  await page.keyboard.press('Alt+Enter');
  await page.waitForSelector('.pp-dlg', { timeout: 10000 }).catch(() => {});
  await page.click('.pp-tabs button:has-text("Code Analysis")');
  await wait(200);
  const opts = await page.$$eval('.pp-page[data-page="Code Analysis"] [data-prop="AnalysisMode"] option', (o) => o.map((x) => x.value));
  ok('Properties ▸ Code Analysis: analysis mode / level, run on build (default / true / false), enforce code style, Run Code Analysis, .editorconfig', JSON.stringify(opts) === JSON.stringify(['', 'Default', 'None', 'Minimum', 'Recommended', 'All'])
    && await page.$eval('.pp-page[data-page="Code Analysis"] [data-prop="RunAnalyzersDuringBuild"]', (s) => s.tagName === 'SELECT' && s.options[0].textContent === '(default)')
    && !!(await page.$('.pp-ca-run')) && !!(await page.$('.pp-ca-editorconfig')), JSON.stringify(opts));
  await page.selectOption('.pp-page[data-page="Code Analysis"] [data-prop="AnalysisMode"]', 'All');
  await page.selectOption('.pp-page[data-page="Code Analysis"] [data-prop="RunAnalyzersDuringBuild"]', 'false');
  await page.click('#ppSave');
  await wait(1500);
  let t = csproj();
  ok('…saved: AnalysisMode All, RunAnalyzersDuringBuild false', /<AnalysisMode>All<\/AnalysisMode>/.test(t) && /<RunAnalyzersDuringBuild>false<\/RunAnalyzersDuringBuild>/.test(t));
  // an ordinary build: analyzers off during build -> no CA1822
  await page.evaluate(() => { log('@@B1\n'); });
  await page.evaluate(() => exec('build'));
  let o = await out('@@B1');
  ok('Build Solution with "Run on build" off: no CA warnings', /Build succeeded|0 Error/.test(o) && !/CA1822/.test(o), (o.match(/warning [A-Z]+\d+|Build succeeded|error[^\n]*/g) || [o.slice(-200)]).slice(0, 4).join(' / '));
  // Run Code Analysis on Solution (Alt+F11): analyzers on anyway
  await page.evaluate(() => { log('@@A1\n'); });
  const r1 = await page.evaluate(() => commands.runCodeAnalysis());
  o = await out('@@A1');
  const errs = await page.evaluate(() => state.errors.map((e) => `${baseName(e.file)}:${e.line}:${e.code}`));
  ok('Build ▸ Run Code Analysis on Solution: CA1822 for Calc.Twice (AnalysisMode All), in the Error List', r1 && r1.code === 0 && r1.rules.includes('CA1822') && /Code analysis finished: \d+ warnings? \(.*CA1822/.test(o) && errs.includes('Calc.cs:5:CA1822'), `${JSON.stringify(r1)} | ${errs.slice(0, 6).join(',')}`);
  ok('…Alt+F11 is the Build menu shortcut', await app.evaluate(({ Menu }) => { const find = (m) => { for (const i of m.items) { if (i.label === 'Run Code Analysis on Solution') return i.accelerator; if (i.submenu) { const r = find(i.submenu); if (r) return r; } } return null; }; return find(Menu.getApplicationMenu()); }) === 'Alt+F11');
  // .editorconfig: Configure rules creates one next to the solution; a severity there turns CA1822 off
  await page.click(rowOf(CSP));
  await page.keyboard.press('Alt+Enter');
  await page.waitForSelector('.pp-dlg', { timeout: 10000 }).catch(() => {});
  await page.click('.pp-tabs button:has-text("Code Analysis")');
  await page.click('.pp-ca-editorconfig');
  const EC = path.join(D, '.editorconfig');
  await page.waitForFunction((f) => state.active && samePath(state.active.path, f), EC, { timeout: 10000 }).catch(() => {});
  ok('"Configure rules (.editorconfig)": creates .editorconfig next to the solution (root = true) and opens it', fs.existsSync(EC) && /^root = true/.test(fs.readFileSync(EC, 'utf8')) && await page.evaluate((f) => !!state.active && samePath(state.active.path, f), EC));
  await page.click('.pp-dlg .dlg-x').catch(() => {});
  fs.appendFileSync(EC, 'dotnet_diagnostic.CA1822.severity = none\n');
  await page.evaluate(() => { log('@@A2\n'); });
  const r2 = await page.evaluate(() => commands.runCodeAnalysis());
  ok('…with CA1822 = none there, Run Code Analysis no longer reports it', r2 && r2.code === 0 && !r2.rules.includes('CA1822') && !(await page.evaluate(() => state.errors.some((e) => e.code === 'CA1822'))), JSON.stringify(r2));
  // project menu: Analyze and Code Cleanup > Run Code Analysis (just this project)
  fs.writeFileSync(EC, 'root = true\n\n[*.cs]\ndotnet_diagnostic.CA1822.severity = warning\n');
  await page.click(rowOf(CSP), { button: 'right' });
  await wait(300);
  await page.evaluate(() => { log('@@A3\n'); });
  await clickMenu('Analyze and Code Cleanup > Run Code Analysis');
  await page.waitForFunction(() => /Code analysis (finished|: the build failed)/.test($('#panel-output').textContent.split('@@A3').pop()), null, { timeout: 240000 }).catch(() => {});
  o = await out('@@A3');
  ok('Project menu ▸ Run Code Analysis: builds App only, CA1822 back as a warning (from .editorconfig)', /Running code analysis on App\.csproj/.test(o) && /dotnet build "?[^\n]*App\.csproj"?/.test(o) && /Code analysis finished: \d+ warnings? \(.*CA1822/.test(o) && !/Lib\.csproj/.test(o.replace(/[^\n]*App\.csproj[^\n]*/g, '')), (o.match(/Running[^\n]*|> dotnet[^\n]*|Code analysis[^\n]*/g) || [o.slice(-300)]).join(' / '));

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
