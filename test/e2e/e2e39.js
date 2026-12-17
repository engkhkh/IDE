// Phase 39: Configuration Manager and Project Dependencies (Visual Studio) — per-project configuration / platform / Build
// per solution configuration, new / renamed / removed solution configurations and platforms, the active platform box,
// build dependencies without references; written to .sln and .slnx and checked by building with the real .NET SDK
// (SDK 10: it also builds .slnx)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c, cwd) => { try { return execSync(c, { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `EXIT ${e.status}\n${e.stdout || ''}${e.stderr || ''}`; } };

(async () => {
  const D = path.join(W, 'p39');
  fs.rmSync(D, { recursive: true, force: true });
  const mk = (rel, text) => { fs.mkdirSync(path.dirname(path.join(D, rel)), { recursive: true }); fs.writeFileSync(path.join(D, rel), text); };
  mk('global.json', '{ "sdk": { "version": "10.0.100", "rollForward": "latestFeature" } }\n');
  mk('nuget.config', '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>');
  const lib = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n';
  mk('src/Core/Core.csproj', lib);
  mk('src/Core/Calc.cs', 'namespace Core;\npublic static class Calc { public static int Twice(int x) => x * 2; }\n');
  mk('src/Api/Api.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <ProjectReference Include="..\\Core\\Core.csproj" />\n  </ItemGroup>\n</Project>\n');
  mk('src/Api/Program.cs', 'System.Console.WriteLine(Core.Calc.Twice(21));\n');
  mk('src/Legacy/Legacy.csproj', lib);
  mk('src/Legacy/Old.cs', 'class Old { void M() { this is broken } }\n');
  mk('tools/Tools/Tools.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
  mk('tools/Tools/Program.cs', 'System.Console.WriteLine("tools");\n');
  console.log(sh('dotnet --version', D).trim(), sh('dotnet new sln -n Shop --format sln && dotnet sln Shop.sln add src/Core/Core.csproj src/Api/Api.csproj src/Legacy/Legacy.csproj tools/Tools/Tools.csproj', D).split('\n').slice(-2).join(' '));
  const SLN = path.join(D, 'Shop.sln');
  const P = { core: path.join(D, 'src/Core/Core.csproj'), api: path.join(D, 'src/Api/Api.csproj'), legacy: path.join(D, 'src/Legacy/Legacy.csproj'), tools: path.join(D, 'tools/Tools/Tools.csproj') };
  const clean = () => { for (const d of ['src/Core', 'src/Api', 'src/Legacy', 'tools/Tools']) { fs.rmSync(path.join(D, d, 'bin'), { recursive: true, force: true }); fs.rmSync(path.join(D, d, 'obj'), { recursive: true, force: true }); } };
  const bin = (rel) => fs.existsSync(path.join(D, rel));

  const ud = path.join(W, 'ud39-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [D] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  let page = await app.firstWindow();
  const errors = [];
  const watch = (pg) => { pg.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`)); pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); }); };
  watch(page);
  const ready = async (n = 4) => {
    await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
    await page.waitForFunction((k) => window.SOL && SOL.model && SOL.model.items.filter((i) => i.type === 'project').length === k, n, { timeout: 60000 }).catch(() => {});
    await page.evaluate(() => { window.confirm = () => true; });
  };
  await ready();
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);
  const build = async (mark) => { await page.evaluate((m) => log(`${m}\n`), mark); return page.evaluate(() => exec('build')); };
  const row = (p) => `.cm-grid tr[data-project="${p}"]`;
  const openCM = async () => {
    await page.selectOption('#config', '__cm');
    await page.waitForSelector('.cm-dlg', { timeout: 10000 }).catch(() => {});
    await wait(300);
  };
  const saveCM = async () => { await page.click('#cmSave'); await page.waitForSelector('.cm-dlg', { state: 'detached', timeout: 10000 }).catch(() => {}); await wait(1200); };
  const slnText = () => fs.readFileSync(SLN, 'utf8');
  const crlf0 = /\r\n/.test(slnText());
  const eolKept = (t) => crlf0 ? !/[^\r]\n/.test(t) : !/\r\n/.test(t);
  const plats0 = await page.evaluate(() => SOL.model.solutionConfigs.filter((s) => /^Debug\|/.test(s)).map((s) => s.split('|')[1]));

  const tb = await page.evaluate(() => ({ cfg: [...$('#config').options].map((o) => o.textContent), plat: [...$('#platform').options].map((o) => o.textContent), platVisible: !$('#platform').classList.contains('hidden') }));
  ok('toolbar: Debug / Release + Configuration Manager..., the platform box with the solution\'s platforms', JSON.stringify(tb.cfg) === JSON.stringify(['Debug', 'Release', 'Configuration Manager...']) && JSON.stringify(tb.plat) === JSON.stringify([...plats0, 'Configuration Manager...']) && tb.plat[0] === 'Any CPU' && tb.platVisible, JSON.stringify(tb));

  // ---------- Configuration Manager: Build checkbox, project configuration ----------
  await openCM();
  const rows = await page.$$eval('.cm-grid tbody tr', (r) => r.map((x) => x.cells[0].textContent));
  ok('Configuration Manager opens from the configuration box: every project, Debug | Any CPU', rows.length === 4 && rows.includes('Legacy') && await page.$eval('#cmCfg', (s) => s.value) === 'Debug' && await page.$eval('#cmPlat', (s) => s.value) === 'Any CPU', rows.join(', '));
  await page.uncheck(`${row(P.legacy)} .cm-pbuild`);
  await page.selectOption('#cmCfg', 'Release');
  await wait(200);
  await page.uncheck(`${row(P.legacy)} .cm-pbuild`);
  await page.selectOption(`${row(P.core)} .cm-pcfg`, 'Debug');
  await saveCM();
  let t = slnText();
  const g = (p) => (new RegExp(`"[^"]*${path.basename(p).replace('.', '\\.')}", "\\{([0-9A-F-]+)\\}"`).exec(t) || [])[1];
  ok('Save writes the .sln: no Build.0 for Legacy, Core\'s Release maps to Debug (CRLF kept)', !t.includes(`{${g(P.legacy)}}.Debug|Any CPU.Build.0`) && t.includes(`{${g(P.legacy)}}.Debug|Any CPU.ActiveCfg = Debug|Any CPU`) && t.includes(`{${g(P.core)}}.Release|Any CPU.ActiveCfg = Debug|Any CPU`) && t.includes(`{${g(P.core)}}.Release|Any CPU.Build.0 = Debug|Any CPU`) && eolKept(t), `line endings ${crlf0 ? 'CRLF' : 'LF'} kept: ${eolKept(t)}`);
  ok('choosing Release | Any CPU in the dialog makes it the active configuration (as in Visual Studio)', await page.evaluate(() => $('#config').value === 'Release' && $('#platform').value === 'Any CPU'));
  await page.selectOption('#config', 'Debug');
  clean();
  let code = await build('@@B1');
  const o1 = await out('@@B1');
  ok('Build Solution (Debug): Legacy\'s broken code is skipped, the rest builds', code === 0 && !bin('src/Legacy/bin') && bin('src/Api/bin/Debug') && bin('tools/Tools/bin/Debug'), `code ${code} legacy:${bin('src/Legacy/bin')} api:${bin('src/Api/bin/Debug')} tools:${bin('tools/Tools/bin/Debug')} ${(o1.match(/>[^\n]*dotnet build[^\n]*/) || [''])[0]}`);
  await page.selectOption('#config', 'Release');
  clean();
  code = await build('@@B2');
  ok('Release: Core builds as Debug (the mapping), Api as Release', code === 0 && bin('src/Core/bin/Debug') && !bin('src/Core/bin/Release') && bin('src/Api/bin/Release'), `code ${code}`);
  ok('F5 would build the startup project with its mapped configuration', JSON.stringify(await page.evaluate((p) => cmProjectBuild(p), P.core)) === JSON.stringify({ cfg: 'Debug', plat: null, build: true }) && (await page.evaluate((p) => cmProjectBuild(p, 'Debug|Any CPU').build, P.legacy)) === false);

  // ---------- new platform ARM64, new configuration Staging, rename, remove ----------
  await openCM();
  await page.selectOption('#cmPlat', '__new');
  await page.fill('.cm-new-name', 'ARM64');
  await page.click('.cm-new-ok');
  await wait(300);
  await page.selectOption('#cmCfg', '__new');
  await page.fill('.cm-new-name', 'Staging');
  await page.selectOption('.cm-new-from', 'Release');
  await page.click('.cm-new-ok');
  await wait(300);
  const inDlg = await page.evaluate(() => ({ cfg: $('#cmCfg').value, plat: $('#cmPlat').value, scs: CM.work.solutionConfigs }));
  const allPlats = [...plats0, 'ARM64'];
  const expScs = [...plats0.map((x) => `Debug|${x}`), ...plats0.map((x) => `Release|${x}`), 'Debug|ARM64', 'Release|ARM64', ...allPlats.map((x) => `Staging|${x}`)];
  ok('New solution platform (ARM64) and configuration (Staging, from Release) in the dialog', inDlg.cfg === 'Staging' && inDlg.plat === 'ARM64' && JSON.stringify(inDlg.scs.slice().sort()) === JSON.stringify(expScs.slice().sort()), JSON.stringify(inDlg));
  const staging = await page.evaluate((p) => ({ core: $(`.cm-grid tr[data-project="${p.core}"] .cm-pcfg`).value, api: $(`.cm-grid tr[data-project="${p.api}"] .cm-pcfg`).value, apiPlat: $(`.cm-grid tr[data-project="${p.api}"] .cm-pplat`).value, legacy: $(`.cm-grid tr[data-project="${p.legacy}"] .cm-pbuild`).checked }), P);
  ok('…copied from Release: new project configurations, Legacy still not built, project platform ARM64', staging.api === 'Staging' && staging.core === 'Staging' && staging.apiPlat === 'ARM64' && staging.legacy === false, JSON.stringify(staging));
  await page.selectOption('#cmCfg', '__edit');
  await page.click('.cm-edit-row[data-name="Staging"] .cm-ren');
  await page.fill('.cm-ren-input', 'QA');
  await page.click('.cm-ren-ok');
  await wait(200);
  const afterRen = await page.evaluate(() => CM.work.solutionConfigs.filter((s) => /^(QA|Staging)/.test(s)));
  await page.click('.cm-edit-row[data-name="QA"] .cm-rem');
  await wait(200);
  ok('Edit: rename Staging -> QA, then remove it', JSON.stringify(afterRen) === JSON.stringify(allPlats.map((x) => `QA|${x}`)) && await page.evaluate(() => !CM.work.solutionConfigs.some((s) => /^QA/.test(s))), JSON.stringify(afterRen));
  // Api builds for x64 in Release | x64 (this machine can build x64, not ARM64)
  await page.selectOption('#cmCfg', 'Release');
  await page.selectOption('#cmPlat', 'x64');
  await page.selectOption(`${row(P.api)} .cm-pplat`, 'x64');
  await page.uncheck(`${row(P.legacy)} .cm-pbuild`);
  await saveCM();
  t = slnText();
  ok('the .sln gets Debug|ARM64 / Release|ARM64 (ARM64 project platforms) and Api\'s Release|x64 -> x64', /\t\tRelease\|ARM64 = Release\|ARM64\r?\n/.test(t) && t.includes(`{${g(P.api)}}.Release|ARM64.ActiveCfg = Release|ARM64`) && t.includes(`{${g(P.api)}}.Release|x64.ActiveCfg = Release|x64`) && !/QA|Staging/.test(t) && eolKept(t));
  const plat = await page.evaluate(() => [...$('#platform').options].map((o) => o.value));
  await page.selectOption('#platform', 'x64');
  clean();
  code = await build('@@B3');
  const o3 = await out('@@B3');
  ok('Release | x64: Build passes -p:Platform="x64"; Api builds for x64, Core stays Any CPU', plat.includes('x64') && code === 0 && /-p:Platform="x64"/.test(o3) && bin('src/Api/bin/x64/Release') && bin('src/Core/bin/Release') && !bin('src/Core/bin/x64'), `code ${code} ${JSON.stringify(plat)} ${(o3.match(/error[^\n]*/) || [''])[0].slice(0, 200)}`);

  // ---------- Project Dependencies ----------
  await page.evaluate((p) => commands.projectDependencies(p), P.api);
  await page.waitForSelector('.pd-dlg', { timeout: 10000 }).catch(() => {});
  const coreRef = await page.evaluate((p) => { const r = document.querySelector(`.pd-row[data-project="${p}"]`); return r && { checked: r.querySelector('input').checked, disabled: r.querySelector('input').disabled, text: r.textContent }; }, P.core);
  ok('Project Dependencies: Core is a project reference of Api (checked, fixed)', coreRef && coreRef.checked && coreRef.disabled && /project reference/.test(coreRef.text), JSON.stringify(coreRef));
  await page.check(`.pd-row[data-project="${P.tools}"] input`);
  await page.selectOption('#pdProject', P.tools);
  await page.check(`.pd-row[data-project="${P.api}"] input`).catch(() => {});
  const cyc = await page.evaluate((p) => ({ checked: document.querySelector(`.pd-row[data-project="${p}"] input`).checked, msg: $('.pd-dlg .cm-msg').textContent }), P.api);
  ok('…a circular dependency is refused', !cyc.checked && /circular/.test(cyc.msg), JSON.stringify(cyc));
  await page.click('#pdSave');
  await page.waitForSelector('.pd-dlg', { state: 'detached', timeout: 10000 }).catch(() => {});
  await wait(1200);
  t = slnText();
  ok('the .sln gets ProjectSection(ProjectDependencies) under Api', new RegExp(`"src\\\\Api\\\\Api\\.csproj", "\\{${g(P.api)}\\}"\\r?\\n\\tProjectSection\\(ProjectDependencies\\) = postProject\\r?\\n\\t\\t\\{${g(P.tools)}\\} = \\{${g(P.tools)}\\}\\r?\\n\\tEndProjectSection\\r?\\nEndProject`).test(t) && eolKept(t));
  await page.evaluate(() => commands.projectBuildOrder());
  await page.waitForSelector('.pp-order', { timeout: 5000 }).catch(() => {});
  const order = await page.$$eval('.pp-order li b', (l) => l.map((x) => x.textContent)).catch(() => []);
  const apiLine = await page.$$eval('.pp-order li', (l) => l.map((x) => x.textContent).find((x) => /^Api/.test(x)) || '').catch(() => '');
  ok('Project Build Order follows the dependency (Tools before Api)', order.indexOf('Tools') < order.indexOf('Api') && order.indexOf('Core') < order.indexOf('Api') && /Core/.test(apiLine) && /Tools/.test(apiLine), `${order.join(', ')} / ${apiLine}`);
  await page.keyboard.press('Escape');
  const msb = sh('dotnet build Shop.sln -c Debug -nologo -v n -m:1', D);
  const iTools = msb.search(/Tools -> /); const iApi = msb.search(/Api -> /);
  ok('…and MSBuild builds Tools before Api', iTools > 0 && iApi > iTools, `${iTools} ${iApi}`);

  // ---------- the active configuration / platform are remembered ----------
  await page.reload();
  watch(page);
  await ready();
  ok('the active Release | x64 is remembered for the solution', await page.evaluate(() => $('#config').value === 'Release' && $('#platform').value === 'x64'));

  // ---------- .slnx (Visual Studio 2026's format) ----------
  sh('dotnet sln Shop.sln migrate', D);
  const SLNX = path.join(D, 'Shop.slnx');
  await page.evaluate((f) => { SOL.model = null; return openPathSmart(f); }, SLNX);
  await page.waitForFunction(() => SOL.model && SOL.model.format === 'slnx', null, { timeout: 20000 }).catch(() => {});
  await wait(500);
  await openCM();
  await page.selectOption('#cmCfg', 'Debug');
  await page.selectOption('#cmPlat', 'Any CPU');
  const sx = await page.evaluate((p) => ({ legacy: $(`.cm-grid tr[data-project="${p.legacy}"] .cm-pbuild`).checked, api: $(`.cm-grid tr[data-project="${p.api}"] .cm-pbuild`).checked }), P);
  ok('.slnx: Configuration Manager reads the migrated rules (Legacy not built in Debug)', sx.legacy === false && sx.api === true, JSON.stringify(sx));
  for (const pl of allPlats) { await page.selectOption('#cmPlat', pl); await page.uncheck(`${row(P.tools)} .cm-pbuild`); }
  await saveCM();
  const x = fs.readFileSync(SLNX, 'utf8');
  const toolsBlock = (/<Project Path="tools\/Tools\/Tools\.csproj">[\s\S]*?<\/Project>/.exec(x) || [''])[0];
  const apiBlock = (/<Project Path="src\/Api\/Api\.csproj">[\s\S]*?<\/Project>/.exec(x) || [''])[0];
  ok('.slnx: <Build Solution="Debug|*" Project="false" /> for Tools, Api keeps its <BuildDependency>', /<Build Solution="Debug\|\*" Project="false" \/>/.test(toolsBlock) && /<BuildDependency Project="tools\/Tools\/Tools\.csproj" \/>/.test(apiBlock), `${toolsBlock.replace(/\s+/g, ' ')} | ${apiBlock.replace(/\s+/g, ' ')}`);
  await page.selectOption('#config', 'Debug');
  await page.selectOption('#platform', 'Any CPU');
  clean();
  code = await build('@@B4');
  ok('.slnx: Build Solution (SDK 10) skips Tools and Legacy in Debug', code === 0 && !bin('tools/Tools/bin') && !bin('src/Legacy/bin') && bin('src/Api/bin/Debug'), `code ${code}`);

  await page.screenshot({ path: path.join(W, 'p39.png') });
  await app.close();
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  process.exit(0);
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
