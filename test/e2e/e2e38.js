// Phase 38: Solution Explorer features from Visual Studio — Unload / Reload Project (+ dependencies, persisted, builds
// skip unloaded projects), solution filters (.slnf: save, open, dotnet builds them), Exclude From / Include In Project,
// Show All Files, project Properties (Alt+Enter), Rename project (solution + references), Manage User Secrets,
// Project Build Order, Sync with Active Document (Ctrl+[, S)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const os = require('os'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c, cwd) => { try { return execSync(c, { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `EXIT ${e.status}\n${e.stdout || ''}${e.stderr || ''}`; } };

(async () => {
  const D = path.join(W, 'p38');
  fs.rmSync(D, { recursive: true, force: true });
  const mk = (rel, text) => { fs.mkdirSync(path.dirname(path.join(D, rel)), { recursive: true }); fs.writeFileSync(path.join(D, rel), text); };
  mk('nuget.config', '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>');
  const CORE_PROJ = '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n</Project>\n';
  mk('src/Core/Core.csproj', CORE_PROJ);
  mk('src/Core/Models/Item.cs', 'namespace Core.Models;\n\npublic record Item(string Name, decimal Price);\n');
  mk('src/Data/Data.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n  <ItemGroup>\n    <ProjectReference Include="..\\Core\\Core.csproj" />\n  </ItemGroup>\n\n</Project>\n');
  mk('src/Data/Repo.cs', 'using Core.Models;\n\nnamespace Data;\n\npublic static class Repo\n{\n    public static Item[] All() => [new("Pen", 2m), new("Book", 12m)];\n}\n');
  mk('src/Api/Api.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n  <ItemGroup>\n    <ProjectReference Include="..\\Data\\Data.csproj" />\n  </ItemGroup>\n\n</Project>\n');
  mk('src/Api/Program.cs', 'Console.WriteLine($"Items: {Data.Repo.All().Length}");\n');
  const TOOLS_PROJ = '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n\n</Project>\n';
  mk('tools/Tools/Tools.csproj', TOOLS_PROJ);
  mk('tools/Tools/Program.cs', 'Console.WriteLine("tools");\n');
  mk('tools/Tools/Broken.cs', 'class Broken { void M() { this does not compile } }\n');
  mk('tools/Tools/Drafts/Idea.cs', 'class Idea { int x = "no"; }\n');
  sh('dotnet new sln -n Shop && dotnet sln Shop.sln add src/Core/Core.csproj src/Data/Data.csproj src/Api/Api.csproj --solution-folder src && dotnet sln Shop.sln add tools/Tools/Tools.csproj', D);
  const SLN = path.join(D, 'Shop.sln');
  const P = { core: path.join(D, 'src/Core/Core.csproj'), data: path.join(D, 'src/Data/Data.csproj'), api: path.join(D, 'src/Api/Api.csproj'), tools: path.join(D, 'tools/Tools/Tools.csproj') };

  const ud = path.join(W, 'ud38-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [D] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  let page = await app.firstWindow();
  const errors = [];
  const watch = (pg) => { pg.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`)); pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); }); };
  watch(page);
  const ready = async () => {
    await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
    await page.waitForFunction(() => window.SOL && SOL.model && SOL.model.items.length === 5, null, { timeout: 60000 }).catch(() => {});
    await page.evaluate(() => { window.confirm = () => true; });
  };
  await ready();
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);
  const rootLabel = () => page.evaluate(() => { const r = document.querySelector('#tree .sol-row'); return r ? r.textContent : ''; });
  const rowOf = (projPath) => `#tree .sol-row[data-key="proj:${projPath}"]`;
  const menu = async (selector, item) => {
    await page.click(selector, { button: 'right' });
    await page.locator('#ctxMenu div', { hasText: new RegExp(`^${item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).first().click();
    await wait(600);
  };
  const build = async (mark) => { await page.evaluate((m) => log(`${m}\n`), mark); return page.evaluate(() => exec('build')); };

  ok('the solution loads: 4 of 4 projects', /Solution 'Shop' \(4 of 4 projects\)/.test(await rootLabel()), await rootLabel());

  // ---------- Unload Project ----------
  await page.evaluate((p) => openFile(p), path.join(D, 'tools/Tools/Program.cs'));
  await menu(rowOf(P.tools), 'Unload Project');
  const un = await page.evaluate((p) => ({ row: (document.querySelector(`#tree .sol-row[data-key="proj:${p}"]`) || {}).textContent, startup: [...document.querySelectorAll('#startupSelect option')].map((o) => o.textContent), tabs: state.tabs.map((t) => baseName(t.path)) }), P.tools);
  ok('Unload Project: "Tools (unloaded)", 3 of 4, not a startup choice, its open file closed', /Tools \(unloaded\)/.test(un.row) && /\(3 of 4 projects\)/.test(await rootLabel()) && !un.startup.includes('Tools') && un.startup.includes('Api') && !un.tabs.includes('Program.cs'), JSON.stringify(un));
  let code = await build('@@B1');
  let o = await out('@@B1');
  ok('Build Solution skips the unloaded project (its compile error doesn\'t matter): a solution filter of the loaded ones', code === 0 && /1 unloaded project is skipped: Tools/.test(o) && /loaded\.slnf/.test(o) && !fs.existsSync(path.join(D, 'tools/Tools/bin')) && fs.existsSync(path.join(D, 'src/Api/bin')), `code ${code}; ${(o.match(/[^\n]*(skipped|slnf)[^\n]*/g) || []).join(' / ').slice(0, 250)}`);
  const slnf = JSON.parse(fs.readFileSync(path.join(D, '.vs/Shop/nova/loaded.slnf'), 'utf8'));
  ok('…the filter is Visual Studio\'s .slnf format', slnf.solution.path === '..\\..\\..\\Shop.sln' && JSON.stringify(slnf.solution.projects.sort()) === JSON.stringify(['src\\Api\\Api.csproj', 'src\\Core\\Core.csproj', 'src\\Data\\Data.csproj']), JSON.stringify(slnf));

  // persisted (like the .suo): a reload of the window keeps it unloaded
  await page.reload();
  watch(page);
  await ready();
  ok('the unloaded state is remembered', /Tools \(unloaded\)/.test(await page.evaluate((p) => (document.querySelector(`#tree .sol-row[data-key="proj:${p}"]`) || {}).textContent || '', P.tools)) && /\(3 of 4 projects\)/.test(await rootLabel()), await rootLabel());

  // ---------- Reload, Exclude From Project ----------
  await menu(rowOf(P.tools), 'Reload Project');
  ok('Reload Project', /\(4 of 4 projects\)/.test(await rootLabel()) && await page.evaluate(() => [...document.querySelectorAll('#startupSelect option')].some((o) => o.textContent === 'Tools')));
  code = await build('@@B2');
  ok('…now Tools is built again (and its broken files fail the build)', code !== 0 && /Broken\.cs/.test(await out('@@B2')), `code ${code}`);
  await page.evaluate((p) => { state.expanded.add(`proj:${p}`); return renderTree(); }, P.tools);
  await wait(500);
  const fileRow = (f) => `#tree .tree-row[data-path="${f}"]`;
  await menu(fileRow(path.join(D, 'tools/Tools/Broken.cs')), 'Exclude From Project');
  await menu(fileRow(path.join(D, 'tools/Tools/Drafts')), 'Exclude From Project');
  let toolsText = fs.readFileSync(P.tools, 'utf8');
  ok('Exclude From Project: <Compile Remove="Broken.cs" /> and Drafts\\** written like Visual Studio', /<Compile Remove="Broken\.cs" \/>/.test(toolsText) && /<Compile Remove="Drafts\\\*\*" \/>/.test(toolsText) && /<None Remove="Drafts\\\*\*" \/>/.test(toolsText), toolsText.replace(/\n/g, '⏎').slice(200, 600));
  ok('…the excluded items disappear from Solution Explorer', !(await page.$(fileRow(path.join(D, 'tools/Tools/Broken.cs')))) && !(await page.$(fileRow(path.join(D, 'tools/Tools/Drafts')))) && !!(await page.$(fileRow(path.join(D, 'tools/Tools/Program.cs')))));
  code = await build('@@B3');
  ok('…and from the build: the solution builds', code === 0, `code ${code}`);
  await page.click('#btnShowAll');
  await page.waitForSelector(fileRow(path.join(D, 'tools/Tools/Broken.cs')), { timeout: 10000 }).catch(() => {});
  await wait(400);
  const shown = await page.evaluate((d) => ({ broken: (document.querySelector(`#tree .tree-row[data-path="${d}/tools/Tools/Broken.cs"]`) || {}).className, drafts: (document.querySelector(`#tree .tree-row[data-path="${d}/tools/Tools/Drafts"]`) || {}).className, bin: !!document.querySelector(`#tree .tree-row[data-path="${d}/tools/Tools/bin"]`), program: (document.querySelector(`#tree .tree-row[data-path="${d}/tools/Tools/Program.cs"]`) || {}).className }), D);
  ok('Show All Files: excluded items greyed, bin / obj listed', /excluded/.test(shown.broken || '') && /excluded/.test(shown.drafts || '') && shown.bin && !/excluded/.test(shown.program || ''), JSON.stringify(shown));
  await menu(fileRow(path.join(D, 'tools/Tools/Broken.cs')), 'Include In Project');
  await menu(fileRow(path.join(D, 'tools/Tools/Drafts')), 'Include In Project');
  ok('Include In Project: the project file is back to the original text', fs.readFileSync(P.tools, 'utf8') === TOOLS_PROJ, JSON.stringify(fs.readFileSync(P.tools, 'utf8')).slice(0, 300));
  await page.click('#btnShowAll');

  // ---------- dependencies ----------
  await menu(rowOf(P.api), 'Unload All Projects Except This');
  ok('Unload All Projects Except This', /\(1 of 4 projects\)/.test(await rootLabel()), await rootLabel());
  await page.click(rowOf(P.api), { button: 'right' });
  const items = await page.$$eval('#ctxMenu div', (d) => d.map((x) => x.textContent));
  await page.locator('#ctxMenu div', { hasText: /^Load Entire Dependency Tree$/ }).click();
  await wait(600);
  const loadedNow = await page.evaluate(() => SOL.model.items.filter((i) => i.type === 'project' && !i.unloaded).map((i) => i.name).sort());
  ok('Load Entire Dependency Tree loads Data and Core (not Tools)', items.includes('Load Direct Dependencies') && JSON.stringify(loadedNow) === JSON.stringify(['Api', 'Core', 'Data']), `${JSON.stringify(loadedNow)} menu: ${items.filter((x) => /Load/.test(x)).join(', ')}`);

  // ---------- solution filter ----------
  await page.evaluate(() => { window.__ask = window.ask; window.ask = async () => 'ApiOnly'; });
  await page.evaluate(() => commands.saveSolutionFilter());
  await wait(600);
  const f1 = JSON.parse(fs.readFileSync(path.join(D, 'ApiOnly.slnf'), 'utf8'));
  ok('Save As Solution Filter: ApiOnly.slnf with the loaded projects', f1.solution.path === 'Shop.sln' && f1.solution.projects.length === 3 && /filter: ApiOnly/.test(await page.textContent('#projectBadge')), JSON.stringify(f1));
  ok('…dotnet builds the .slnf itself (as Visual Studio\'s are)', !/^EXIT/.test(sh('dotnet build ApiOnly.slnf -nologo -v q', D)));
  await page.evaluate(() => seSetUnloaded(SOL.model.items.filter((i) => i.type === 'project'), false));
  await page.evaluate(() => { localStorage.removeItem(`unloaded:${SOL.model.filterPath}`); });
  await page.evaluate((f) => { SOL.model = null; return openPathSmart(f); }, path.join(D, 'ApiOnly.slnf'));
  await page.waitForFunction(() => SOL.model && SOL.model.filterName === 'ApiOnly', null, { timeout: 20000 }).catch(() => {});
  await wait(500);
  ok('opening a .slnf: only its projects loaded, the rest shown unloaded', /\(3 of 4 projects\)/.test(await rootLabel()) && await page.evaluate(() => SOL.model.items.find((i) => i.name === 'Tools').unloaded), await rootLabel());
  await page.evaluate((s) => { SOL.model = null; return openPathSmart(s); }, SLN);
  await page.waitForFunction(() => SOL.model && !SOL.model.filterName, null, { timeout: 20000 }).catch(() => {});
  await page.evaluate(() => seSetUnloaded(SOL.model.items.filter((i) => i.type === 'project'), false));
  await wait(400);
  ok('back to the .sln: 4 of 4', /\(4 of 4 projects\)/.test(await rootLabel()), await rootLabel());

  // ---------- Properties ----------
  await page.click(rowOf(P.core));
  await page.keyboard.press('Alt+Enter');
  await page.waitForSelector('.pp-dlg', { timeout: 10000 }).catch(() => {});
  const ppTitle = await page.$eval('.pp-dlg .dlg-head b', (e) => e.textContent).catch(() => '');
  const before = await page.evaluate(() => ({ nullable: $('.pp-dlg [data-prop="Nullable"]').value, tf: $('.pp-dlg [data-prop="TargetFramework"]').value }));
  ok('Alt+Enter on a project: its Properties (values from the project file)', ppTitle === 'Core - Properties' && before.nullable === 'enable' && before.tf === 'net8.0', `${ppTitle} ${JSON.stringify(before)}`);
  await page.click('.pp-tabs button:has-text("Build")');
  await page.selectOption('.pp-dlg [data-prop="Nullable"]', 'disable');
  await page.selectOption('.pp-dlg [data-prop="LangVersion"]', 'latest');
  await page.click('.pp-tabs button:has-text("Package")');
  await page.fill('.pp-dlg [data-prop="Version"]', '2.1.0');
  await page.fill('.pp-dlg [data-prop="Authors"]', 'Nova & Co');
  await page.click('.pp-tabs button:has-text("Build")');
  await page.check('.pp-dlg [data-prop="AllowUnsafeBlocks"]');
  await page.click('#ppSave');
  await wait(800);
  const coreText = fs.readFileSync(P.core, 'utf8');
  ok('Save writes the properties into the project file, keeping its layout', coreText === '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>disable</Nullable>\n    <LangVersion>latest</LangVersion>\n    <AllowUnsafeBlocks>true</AllowUnsafeBlocks>\n    <Version>2.1.0</Version>\n    <Authors>Nova &amp; Co</Authors>\n  </PropertyGroup>\n\n</Project>\n', JSON.stringify(coreText));
  await page.evaluate((p) => seProperties(SOL.model.items.find((i) => i.path === p)), P.core);
  await page.waitForSelector('.pp-dlg', { timeout: 10000 }).catch(() => {});
  await page.click('.pp-tabs button:has-text("Build")');
  await page.selectOption('.pp-dlg [data-prop="Nullable"]', '');
  await page.selectOption('.pp-dlg [data-prop="LangVersion"]', '');
  await page.uncheck('.pp-dlg [data-prop="AllowUnsafeBlocks"]');
  await page.click('.pp-tabs button:has-text("Package")');
  await page.fill('.pp-dlg [data-prop="Version"]', '');
  await page.fill('.pp-dlg [data-prop="Authors"]', '');
  await page.click('#ppSave');
  await wait(800);
  ok('…setting them back to (default) removes them', fs.readFileSync(P.core, 'utf8') === CORE_PROJ.replace('    <Nullable>enable</Nullable>\n', ''), JSON.stringify(fs.readFileSync(P.core, 'utf8')));

  // ---------- Rename ----------
  await page.evaluate(() => { window.ask = async () => 'Storage'; });
  await menu(rowOf(P.data), 'Rename');
  await page.evaluate(() => { window.ask = window.__ask; });
  await page.waitForFunction(() => SOL.model && SOL.model.items.some((i) => i.name === 'Storage'), null, { timeout: 15000 }).catch(() => {});
  const slnText = fs.readFileSync(SLN, 'utf8');
  const apiText = fs.readFileSync(P.api, 'utf8');
  ok('Rename project: Storage.csproj, the .sln entry and Api\'s reference updated', fs.existsSync(path.join(D, 'src/Data/Storage.csproj')) && !fs.existsSync(P.data) && /"Storage", "src\\Data\\Storage\.csproj"/.test(slnText) && /Include="\.\.\\Data\\Storage\.csproj"/.test(apiText) && !/Data\.csproj/.test(slnText), (slnText.match(/Project\([^\n]*Storage[^\n]*/) || [''])[0]);
  ok('…dotnet still builds Api through the renamed reference', !/^EXIT/.test(sh('dotnet build src/Api/Api.csproj -nologo -v q', D)));

  // ---------- User Secrets ----------
  await menu(rowOf(P.api), 'Manage User Secrets');
  await page.waitForFunction(() => state.active && /secrets\.json$/.test(state.active.path), null, { timeout: 10000 }).catch(() => {});
  const id = (/<UserSecretsId>([^<]+)<\/UserSecretsId>/.exec(fs.readFileSync(P.api, 'utf8')) || [])[1];
  const secretsFile = id && path.join(os.homedir(), '.microsoft/usersecrets', id, 'secrets.json');
  ok('Manage User Secrets: <UserSecretsId> added, secrets.json created and opened', id && fs.existsSync(secretsFile) && await page.evaluate((f) => state.active && state.active.path === f, secretsFile), `${id} ${await page.evaluate(() => state.active && state.active.path)}`);
  if (id) fs.rmSync(path.dirname(secretsFile), { recursive: true, force: true });

  // ---------- Build Order ----------
  await page.evaluate(() => commands.projectBuildOrder());
  await page.waitForSelector('.pp-order', { timeout: 5000 }).catch(() => {});
  const order = await page.$$eval('.pp-order li b', (l) => l.map((x) => x.textContent)).catch(() => []);
  const dep = await page.$$eval('.pp-order li', (l) => l.map((x) => x.textContent)).catch(() => []);
  ok('Project Build Order: Core, Storage, Api, Tools (with what each depends on)', JSON.stringify(order) === JSON.stringify(['Core', 'Storage', 'Api', 'Tools']) && /Api — depends on Storage/.test(dep.join('|')), dep.join(' | '));
  await page.keyboard.press('Escape');

  // ---------- Sync with Active Document ----------
  await page.evaluate(() => commands.collapseAll());
  await page.evaluate((f) => openFile(f), path.join(D, 'src/Core/Models/Item.cs'));
  await wait(300);
  await page.evaluate(() => editor.focus());
  await page.keyboard.press('Control+BracketLeft'); await page.keyboard.press('s');
  await page.waitForFunction((f) => { const r = document.querySelector(`#tree .tree-row.selected[data-path="${f}"]`); return !!r; }, path.join(D, 'src/Core/Models/Item.cs'), { timeout: 10000 }).catch(() => {});
  const sel = await page.evaluate((f) => { const r = document.querySelector(`#tree .tree-row.selected[data-path="${f}"]`); if (!r) return null; const b = r.getBoundingClientRect(); const t = document.querySelector('#tree').getBoundingClientRect(); return { visible: b.top >= t.top && b.bottom <= t.bottom }; }, path.join(D, 'src/Core/Models/Item.cs'));
  ok('Ctrl+[, S: Sync with Active Document expands src > Core > Models and selects Item.cs', sel && sel.visible, JSON.stringify(sel));

  await page.screenshot({ path: path.join(W, 'p38.png') });
  await app.close();
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  process.exit(0);
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
