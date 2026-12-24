// Phase 43: shared projects (.shproj + .projitems: New Shared Project, items, Shared Project Reference, build) and
// Code Cleanup (profiles, Ctrl+K Ctrl+E on the document, project; dotnet format + Sort usings)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c, cwd) => { try { return execSync(c, { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `EXIT ${e.status}\n${e.stdout || ''}${e.stderr || ''}`; } };

(async () => {
  const D = path.join(W, 'p43');
  fs.rmSync(D, { recursive: true, force: true });
  const mk = (rel, text) => { fs.mkdirSync(path.dirname(path.join(D, rel)), { recursive: true }); fs.writeFileSync(path.join(D, rel), text); };
  mk('nuget.config', '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>');
  mk('App/App.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>disable</ImplicitUsings>\n  </PropertyGroup>\n\n</Project>\n');
  mk('App/Program.cs', '#if HAS_SHARED\nSystem.Console.WriteLine(SharedLib.Greeter.Hi());\n#endif\nSystem.Console.WriteLine("END");\n');
  const MESSY = 'using System.Text;\nusing System.Linq;\nusing System;\n\nnamespace App;\n\npublic class Messy\n{\n  public static string Run(){\n      int  x=1;\n    return  new StringBuilder().Append( Math.Abs(x) ).ToString();\n  }\n}\n';
  mk('App/Messy.cs', MESSY);
  mk('App/Other.cs', 'using System.Collections.Generic;\nusing System;\nnamespace App;\npublic class Other { public static int N()  =>  new List<int>{1}.Count; }\n');
  mk('.editorconfig', 'root = true\n\n[*.cs]\nindent_style = space\nindent_size = 4\ncsharp_style_var_for_built_in_types = true:suggestion\ncsharp_style_var_when_type_is_apparent = true:suggestion\ncsharp_style_var_elsewhere = true:suggestion\n');
  sh('dotnet new sln -n Shop --format sln 2>/dev/null || dotnet new sln -n Shop; dotnet sln Shop.sln add App/App.csproj', D);
  const SLN = path.join(D, 'Shop.sln');
  const CSP = path.join(D, 'App/App.csproj');
  const SH = path.join(D, 'SharedLib');
  const PI = path.join(SH, 'SharedLib.projitems');
  const projitems = () => fs.readFileSync(PI, 'utf8');

  const ud = path.join(W, 'ud43-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [D] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  await page.waitForFunction(() => window.SOL && SOL.model && SOL.model.items.some((i) => i.type === 'project'), null, { timeout: 60000 }).catch(() => {});
  await page.evaluate(() => { window.confirm = () => true; window.__ask = ask; });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);
  const answer = (v) => page.evaluate((x) => { ask = async () => x; }, v); // eslint-disable-line no-global-assign
  const rowOf = (p) => `#tree .sol-row[data-key="proj:${p}"]`;
  const labels = () => page.$$eval('#tree .tree-row .label', (l) => l.map((x) => x.textContent));
  const clickMenu = async (label) => { await page.locator('#ctxMenu div', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).first().click(); await wait(800); };
  await page.evaluate((p) => setStartup(p, true), CSP);

  // ---------- New Shared Project ----------
  await page.locator('#tree .sol-row').first().click({ button: 'right' });
  await wait(300);
  const solItems = await page.$$eval('#ctxMenu div', (d) => d.map((x) => x.textContent)).catch(() => []);
  await answer('SharedLib');
  await clickMenu('Add New Shared Project...');
  await page.waitForFunction(() => SOL.model.items.some((i) => i.type === 'project' && /\.shproj$/.test(i.path) && i.info && i.info.kind === 'shared'), null, { timeout: 20000 }).catch(() => {});
  const sln = fs.readFileSync(SLN, 'utf8');
  ok('Solution menu ▸ Add New Shared Project...: SharedLib.shproj + SharedLib.projitems, in the .sln with Visual Studio\'s shared project type', solItems.includes('Add New Shared Project...') && fs.existsSync(path.join(SH, 'SharedLib.shproj')) && fs.existsSync(PI)
    && /Project\("\{D954291E-2A0B-460D-934E-DC6B0785DB48\}"\) = "SharedLib", "SharedLib\\SharedLib\.shproj", "\{[0-9A-F-]{36}\}"/.test(sln) && /<Import Project="SharedLib\.projitems" Label="Shared" \/>/.test(fs.readFileSync(path.join(SH, 'SharedLib.shproj'), 'utf8')) && /<HasSharedItems>true<\/HasSharedItems>/.test(projitems()), solItems.join('|').slice(0, 200));
  await page.waitForSelector(rowOf(path.join(SH, 'SharedLib.shproj')), { timeout: 10000 }).catch(() => {});
  let row = await page.$eval(rowOf(path.join(SH, 'SharedLib.shproj')), (r) => r.textContent).catch(() => '');
  ok('…Solution Explorer: 🔗 SharedLib, without Dependencies, .shproj / .projitems hidden', /🔗/.test(row) && /SharedLib/.test(row) && await page.evaluate((p) => { const kids = document.querySelector(`#tree .sol-row[data-key="proj:${p}"]`).nextElementSibling; return !!kids && !kids.textContent.includes('Dependencies') && !/\.shproj|\.projitems/.test(kids.textContent); }, path.join(SH, 'SharedLib.shproj')), row);
  // ---------- items ----------
  await page.click(rowOf(path.join(SH, 'SharedLib.shproj')), { button: 'right' });
  await wait(300);
  const shItems = await page.$$eval('#ctxMenu div', (d) => d.map((x) => x.textContent)).catch(() => []);
  ok('…its menu: Add Class / New Item / Folder, views, .projitems, Remove — no Build / NuGet / Properties', shItems.includes('Add Class...') && shItems.includes('Edit Shared Items File (.projitems)') && shItems.includes('Remove from Solution') && !shItems.includes('Build') && !shItems.includes('Manage NuGet Packages...') && !shItems.includes('Properties'), shItems.join('|'));
  await answer('Greeter');
  await clickMenu('Add Class...');
  await page.waitForFunction((f) => state.active && samePath(state.active.path, f), path.join(SH, 'Greeter.cs'), { timeout: 10000 }).catch(() => {});
  ok('Add Class in the shared project: Greeter.cs (namespace SharedLib) listed in the .projitems', fs.existsSync(path.join(SH, 'Greeter.cs')) && /namespace SharedLib;/.test(fs.readFileSync(path.join(SH, 'Greeter.cs'), 'utf8')) && /<Compile Include="\$\(MSBuildThisFileDirectory\)Greeter\.cs" \/>/.test(projitems()));
  fs.writeFileSync(path.join(SH, 'Greeter.cs'), 'namespace SharedLib;\n\npublic class Greeter\n{\n    public static string Hi() => "hi from " + Helper.Name;\n}\n');
  fs.writeFileSync(path.join(SH, 'Helper.cs'), 'namespace SharedLib;\ninternal static class Helper { public const string Name = "shared"; }\n');
  await page.evaluate((p) => { state.expanded.add(`proj:${p}`); return refreshProject(p); }, path.join(SH, 'SharedLib.shproj'));
  await wait(800);
  let L = await labels();
  ok('…a file on disk that the .projitems does not list is not shown (Helper.cs)', L.includes('Greeter.cs') && !L.includes('Helper.cs'));
  await page.evaluate(() => { SOL.showAll = true; renderTree(); });
  await wait(800);
  const helperRow = `#tree .tree-row[data-path="${path.join(SH, 'Helper.cs')}"]`;
  ok('…Show All Files: Helper.cs greyed (not in the project)', await page.$eval(helperRow, (r) => r.classList.contains('excluded') || getComputedStyle(r).opacity < 1 || /excluded|dim/.test(r.className)).catch(() => false));
  await page.click(helperRow, { button: 'right' });
  await wait(300);
  await clickMenu('Include In Project');
  await page.waitForFunction(() => true);
  await wait(800);
  ok('…Include In Project adds it to the .projitems', /<Compile Include="\$\(MSBuildThisFileDirectory\)Helper\.cs" \/>/.test(projitems()));
  await page.evaluate(() => { SOL.showAll = false; renderTree(); });
  await wait(600);
  // ---------- Shared Project Reference ----------
  await page.click(rowOf(CSP), { button: 'right' });
  await wait(300);
  await clickMenu('Add Shared Project Reference...');
  await page.waitForSelector('.shp-refs input[type=checkbox]', { timeout: 10000 }).catch(() => {});
  await page.check('.shp-refs input[type=checkbox]');
  await page.click('#shpRefOk');
  await wait(1500);
  const csp = fs.readFileSync(CSP, 'utf8');
  ok('Project menu ▸ Add Shared Project Reference...: <Import Project="..\\SharedLib\\SharedLib.projitems" Label="Shared" />', /<Import Project="\.\.\\SharedLib\\SharedLib\.projitems" Label="Shared" \/>/.test(csp), csp.slice(-200).replace(/\n/g, '⏎'));
  await page.evaluate(() => { const g = [...document.querySelectorAll('#tree .tree-row')].find((r) => r.textContent.includes('Dependencies')); if (g) g.click(); });
  await wait(600);
  await page.evaluate(() => { const g = [...document.querySelectorAll('#tree .tree-row')].find((r) => r.textContent.includes('Shared Projects')); if (g) g.click(); });
  await wait(600);
  L = await labels();
  ok('…App ▸ Dependencies ▸ Shared Projects ▸ SharedLib', L.includes('Shared Projects') && L.filter((x) => x === 'SharedLib').length >= 2, JSON.stringify(L.slice(0, 20)));
  await page.evaluate(async (p) => { await api.sln.setProps(p, { DefineConstants: '$(DefineConstants);HAS_SHARED' }); await refreshProject(p); }, CSP);
  await page.evaluate(() => { log('@@R1\n'); commands.runNoDebug(); });
  await page.waitForFunction(() => /END/.test($('#panel-output').textContent.split('@@R1').pop()) && !state.runId || /error/.test($('#panel-output').textContent.split('@@R1').pop()) && !state.runId, null, { timeout: 240000 }).catch(() => {});
  let o = await out('@@R1');
  ok('Ctrl+F5: App compiles the shared files (internal Helper too) and prints "hi from shared"', /hi from shared/.test(o), (o.match(/hi from[^\n]*|error[^\n]*/g) || [o.slice(-300)]).join(' / '));
  ok('dotnet build of the solution skips the shared project (no CodeSharing targets needed)', /Build succeeded/.test(sh(`dotnet build "${SLN}"`)));
  ok('Configuration Manager has no row for the shared project', await page.evaluate(async () => { commands.configurationManager(); await new Promise((r) => setTimeout(r, 600)); const t = (document.querySelector('.cm-dlg, .dlg') || {}).textContent || ''; document.querySelectorAll('.dlg-x').forEach((x) => x.click()); return /App/.test(t) && !/SharedLib/.test(t); }));
  // rename / delete in the shared project keep the .projitems in step
  await page.evaluate(() => document.querySelectorAll('.dlg-backdrop, .dlg').forEach((d) => d.remove()));
  await page.click(helperRow, { button: 'right' });
  await wait(300);
  await answer('Helpers.cs');
  await clickMenu('Rename...');
  await wait(1200);
  ok('Rename in the shared project: the .projitems follows (Helpers.cs)', /Helpers\.cs/.test(projitems()) && !/Helper\.cs"/.test(projitems()));
  await page.click(`#tree .tree-row[data-path="${path.join(SH, 'Helpers.cs')}"]`, { button: 'right' });
  await wait(300);
  await clickMenu('Delete');
  await wait(1200);
  ok('Delete: removed from the .projitems', !/Helpers\.cs/.test(projitems()) && /Greeter\.cs/.test(projitems()));
  await page.evaluate(() => { ask = window.__ask; }); // eslint-disable-line no-global-assign
  fs.writeFileSync(path.join(SH, 'Greeter.cs'), 'namespace SharedLib;\n\npublic class Greeter\n{\n    public static string Hi() => "hi from shared";\n}\n');

  // ---------- Code Cleanup ----------
  const MESSYP = path.join(D, 'App/Messy.cs');
  await page.evaluate((p) => openFile(p), MESSYP);
  await page.waitForFunction((p) => state.active && samePath(state.active.path, p), MESSYP, { timeout: 10000 });
  await page.click('.monaco-editor .view-lines');
  await page.evaluate(() => log('@@C1\n'));
  await page.keyboard.press('Control+K'); await page.keyboard.press('Control+E');
  await page.waitForFunction(() => /Code Cleanup \(Profile 1[^)]*\) on Messy\.cs: (\d+ file|nothing)/.test($('#panel-output').textContent.split('@@C1').pop()) || /dotnet format failed/.test($('#statusText') ? $('#statusText').textContent : ''), null, { timeout: 180000 }).catch(() => {});
  o = await out('@@C1');
  let txt = fs.readFileSync(MESSYP, 'utf8');
  const ed = await page.evaluate(() => editor.getValue());
  ok('Ctrl+K, Ctrl+E (Profile 1): unused usings removed, the rest sorted (System first), document formatted', /^using System;\nusing System\.Text;\n\nnamespace App;/.test(txt) && !/System\.Linq/.test(txt) && /    public static string Run\(\)\n    \{\n        int x = 1;\n        return new StringBuilder\(\)\.Append\(Math\.Abs\(x\)\)\.ToString\(\);/.test(txt), txt.replace(/\n/g, '⏎').slice(0, 300) + ' | ' + (o.match(/Code Cleanup[^\n]*|> dotnet[^\n]*/g) || []).join(' / '));
  ok('…the editor shows it (saved: no unsaved changes), and Ctrl+Z undoes the cleanup', ed === txt && await page.evaluate(() => !isDirty(state.active)) && await page.evaluate(() => { editor.trigger('k', 'undo'); const v = editor.getValue(); editor.trigger('k', 'redo'); return /using System\.Linq;/.test(v); }));
  // Configure Code Cleanup: Profile 2 with 'var' preferences, run by Ctrl+K, Ctrl+E
  await page.evaluate(() => commands.configureCodeCleanup());
  await page.waitForSelector('.ccl-dlg', { timeout: 10000 });
  await page.click('.ccl-tabs button:nth-child(2)');
  await page.check('.ccl-fixers input[data-fixer="var"]');
  await page.check('.ccl-active input');
  await page.click('#cclOk');
  await wait(500);
  const cc = await page.evaluate(() => state.settings.codeCleanup);
  ok('Configure Code Cleanup: Profile 2 gets "Apply \'var\' preferences" and becomes the Ctrl+K, Ctrl+E profile (saved in settings)', cc && cc.active === 1 && cc.profiles[1].fixers.includes('var') && /default/.test(cc.profiles[1].name), JSON.stringify(cc));
  await page.click('.monaco-editor .view-lines');
  await page.evaluate(() => log('@@C2\n'));
  await page.keyboard.press('Control+K'); await page.keyboard.press('Control+E');
  await page.waitForFunction(() => /Code Cleanup \(Profile 2[^)]*\) on Messy\.cs/.test($('#panel-output').textContent.split('@@C2').pop()) && /changed|nothing/.test($('#panel-output').textContent.split('@@C2').pop()), null, { timeout: 180000 }).catch(() => {});
  txt = fs.readFileSync(MESSYP, 'utf8');
  ok('…Ctrl+K, Ctrl+E now applies the .editorconfig var preference: var x = 1', /var x = 1;/.test(txt) && await page.evaluate(() => /var x = 1;/.test(editor.getValue())), txt.replace(/\n/g, '⏎').slice(0, 260));
  // project: Analyze and Code Cleanup > Run Code Cleanup (Profile 1)
  await page.click(rowOf(CSP), { button: 'right' });
  await wait(300);
  await page.evaluate(() => log('@@C3\n'));
  await clickMenu('Analyze and Code Cleanup > Run Code Cleanup (Profile 1)');
  await page.waitForFunction(() => /Code Cleanup \(Profile 1\) on App: (\d+ files? changed|nothing)/.test($('#panel-output').textContent.split('@@C3').pop()), null, { timeout: 240000 }).catch(() => {});
  o = await out('@@C3');
  const other = fs.readFileSync(path.join(D, 'App/Other.cs'), 'utf8');
  ok('Project menu ▸ Run Code Cleanup (Profile 1): the project\'s other files too (Other.cs: unused using gone, formatted)', /^using System\.Collections\.Generic;\nnamespace App;/.test(other) && !/using System;/.test(other) && /public static int N\(\) => new List<int> \{ 1 \}\.Count;/.test(other) && /Code Cleanup \(Profile 1\) on App: \d+ files? changed[^\n]*Other\.cs/.test(o), other.replace(/\n/g, '⏎') + ' | ' + (o.match(/Code Cleanup[^\n]*/g) || []).join(' / '));
  ok('…the project still builds', /Build succeeded/.test(sh(`dotnet build "${CSP}"`)));

  // ---------- Remove the shared project ----------
  await page.click(rowOf(path.join(SH, 'SharedLib.shproj')), { button: 'right' });
  await wait(300);
  await clickMenu('Remove from Solution');
  await page.waitForFunction(() => !SOL.model.items.some((i) => /\.shproj$/.test(i.path || '')), null, { timeout: 30000 }).catch(() => {});
  ok('Remove from Solution: the shared project leaves the .sln (files stay)', !/SharedLib\.shproj/.test(fs.readFileSync(SLN, 'utf8')) && fs.existsSync(PI));

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
