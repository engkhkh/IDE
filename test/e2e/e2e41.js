// Phase 41: project Properties per configuration (Build page: All configurations / Debug / Release), Signing (new strong
// name key), Resources (assembly resources with a generated Resources class) and "Executable" launch profiles (F5 / Ctrl+F5)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c, cwd) => { try { return execSync(c, { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `EXIT ${e.status}\n${e.stdout || ''}${e.stderr || ''}`; } };

(async () => {
  const D = path.join(W, 'p41');
  fs.rmSync(D, { recursive: true, force: true });
  const mk = (rel, text) => { fs.mkdirSync(path.dirname(path.join(D, rel)), { recursive: true }); fs.writeFileSync(path.join(D, rel), text); };
  mk('nuget.config', '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>');
  const CSPROJ0 = '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n</Project>\n';
  mk('App/App.csproj', CSPROJ0);
  const PROG = [
    'var tok = typeof(Program).Assembly.GetName().GetPublicKeyToken();', // 1
    'System.Console.WriteLine("TOKEN=" + (tok == null || tok.Length == 0 ? "none" : System.Convert.ToHexString(tok)));', // 2
    '#if NOVA_DEBUG', // 3
    'System.Console.WriteLine("CFG=debug-only");', // 4
    '#endif', // 5
    'System.Console.WriteLine("ARGS=" + string.Join("|", args) + " GREETING=" + System.Environment.GetEnvironmentVariable("GREETING"));', // 6
    'System.Console.WriteLine("CWD=" + System.IO.Path.GetFileName(System.Environment.CurrentDirectory));', // 7
    '#if HAS_RES', // 8
    'System.Console.WriteLine("RES=" + App.Properties.Resources.Greeting);', // 9
    '#endif', // 10
    'System.Console.WriteLine("END");', // 11
    ''
  ].join('\n');
  mk('App/Program.cs', PROG);
  mk('App/data/readme.txt', 'x\n');
  sh('dotnet new sln -n Shop --format sln 2>/dev/null || dotnet new sln -n Shop; dotnet sln Shop.sln add App/App.csproj', D);
  const CSP = path.join(D, 'App/App.csproj');
  const csproj = () => fs.readFileSync(CSP, 'utf8');

  const ud = path.join(W, 'ud41-' + Date.now());
  fs.mkdirSync(path.join(ud, 'debuggers'), { recursive: true });
  execSync(`cp -r ${W}/dbgtools/netcoredbg ${ud}/debuggers/`);
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [D] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  await page.waitForFunction(() => window.SOL && SOL.model && SOL.model.items.some((i) => i.type === 'project'), null, { timeout: 60000 }).catch(() => {});
  await page.evaluate(() => { window.confirm = () => true; });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);
  const rowOf = (p) => `#tree .sol-row[data-key="proj:${p}"]`;
  const openProps = async (tab) => {
    await page.click(rowOf(CSP));
    await page.keyboard.press('Alt+Enter');
    await page.waitForSelector('.pp-dlg', { timeout: 10000 }).catch(() => {});
    if (tab) await page.click(`.pp-tabs button:has-text("${tab}")`);
    await wait(200);
  };
  const save = async () => { await page.click('#ppSave'); await wait(1500); };
  const runCtrlF5 = async (mark) => {
    await page.evaluate((m) => { log(`${m}\n`); commands.runNoDebug(); }, mark);
    await page.waitForFunction((m) => { const t = $('#panel-output').textContent.split(m).pop(); return !state.runId && (/END/.test(t) || /finished with exit code [1-9]|Build failed/i.test(t)); }, mark, { timeout: 240000 }).catch(() => {});
    return out(mark);
  };
  await page.evaluate((p) => setStartup(p, true), CSP);

  // ---------- Build page per configuration ----------
  await openProps('Build');
  const cfgOpts = await page.$$eval('.pp-config option', (o) => o.map((x) => x.textContent));
  ok('Properties ▸ Build has a Configuration box: All configurations, Debug | Any CPU, Release | Any CPU', JSON.stringify(cfgOpts) === JSON.stringify(['All configurations', 'Debug | Any CPU', 'Release | Any CPU']), JSON.stringify(cfgOpts));
  await page.selectOption('.pp-config', 'Debug|AnyCPU');
  await wait(200);
  ok('…Debug: empty fields say they come from "All configurations" (Nullable: enable shown as the inherited value)', await page.evaluate(() => /same as all configurations: enable/.test([...$('.pp-page[data-page="Build"] [data-prop="Nullable"]').options].map((o) => o.textContent).join('|')) && $('.pp-page[data-page="Build"] [data-prop="DefineConstants"]').value === ''));
  await page.fill('.pp-page[data-page="Build"] [data-prop="DefineConstants"]', '$(DefineConstants);NOVA_DEBUG');
  await page.selectOption('.pp-config', 'Release|AnyCPU');
  await wait(200);
  await page.selectOption('.pp-page[data-page="Build"] [data-prop="Optimize"]', 'true');
  await page.selectOption('.pp-page[data-page="Build"] [data-prop="DebugType"]', 'embedded');
  await page.selectOption('.pp-config', 'Debug|AnyCPU');
  await wait(200);
  ok('…switching back to Debug keeps the value typed there', await page.evaluate(() => $('.pp-page[data-page="Build"] [data-prop="DefineConstants"]').value === '$(DefineConstants);NOVA_DEBUG'));
  await page.selectOption('.pp-config', '');
  await wait(200);
  const note = await page.$eval('.pp-page[data-page="Build"] [data-prop="DefineConstants"]', (i) => (i.closest('.pp-row').querySelector('.pp-percfg') || {}).textContent || '');
  ok('…"All configurations" shows which configurations set their own value', /Debug: \$\(DefineConstants\);NOVA_DEBUG/.test(note), note);
  await page.check('.pp-page[data-page="Build"] [data-prop="TreatWarningsAsErrors"]');
  await save();
  let t = csproj();
  ok('Save: shared values in the plain PropertyGroup, the others in Visual Studio\'s conditional groups', /<Nullable>enable<\/Nullable>\s*<TreatWarningsAsErrors>true<\/TreatWarningsAsErrors>\s*<\/PropertyGroup>/.test(t)
    && /<PropertyGroup Condition="'\$\(Configuration\)\|\$\(Platform\)'=='Debug\|AnyCPU'">\s*<DefineConstants>\$\(DefineConstants\);NOVA_DEBUG<\/DefineConstants>\s*<\/PropertyGroup>/.test(t)
    && /<PropertyGroup Condition="'\$\(Configuration\)\|\$\(Platform\)'=='Release\|AnyCPU'">\s*<Optimize>true<\/Optimize>\s*<DebugType>embedded<\/DebugType>\s*<\/PropertyGroup>/.test(t)
    && t.indexOf("Debug|AnyCPU") < t.indexOf("Release|AnyCPU"), t.replace(/\n/g, '⏎').slice(0, 900));
  ok('…MSBuild reads them per configuration', /NOVA_DEBUG/.test(sh(`dotnet msbuild "${CSP}" -getProperty:DefineConstants -p:Configuration=Debug`)) && !/NOVA_DEBUG/.test(sh(`dotnet msbuild "${CSP}" -getProperty:DefineConstants -p:Configuration=Release`)) && /embedded/.test(sh(`dotnet msbuild "${CSP}" -getProperty:DebugType -p:Configuration=Release`)));
  // reopen: the values come back; removing the only Debug value removes its group
  await openProps('Build');
  await page.selectOption('.pp-config', 'Release|AnyCPU');
  await wait(200);
  ok('Reopened: Release shows its own values', await page.evaluate(() => $('.pp-page[data-page="Build"] [data-prop="Optimize"]').value === 'true' && $('.pp-page[data-page="Build"] [data-prop="DebugType"]').value === 'embedded'));
  await page.selectOption('.pp-page[data-page="Build"] [data-prop="DebugType"]', '');
  await save();
  t = csproj();
  ok('…emptying a value removes it (back to "All configurations"), the rest of the group stays', !/DebugType/.test(t) && /'Release\|AnyCPU'">\s*<Optimize>true<\/Optimize>\s*<\/PropertyGroup>/.test(t));

  // ---------- Signing: New... strong name key ----------
  await openProps('Signing');
  await page.evaluate(() => { window.__ask = ask; ask = async () => 'App.snk'; }); // eslint-disable-line no-global-assign
  await page.click('.pp-key-new');
  await page.waitForFunction(() => $('.pp-page[data-page="Signing"] [data-prop="AssemblyOriginatorKeyFile"]').value === 'App.snk', null, { timeout: 15000 }).catch(() => {});
  const snk = path.join(D, 'App/App.snk');
  ok('Signing ▸ New...: App.snk created in the project folder (596-byte RSA PRIVATEKEYBLOB) and "Sign the assembly" checked', fs.existsSync(snk) && fs.statSync(snk).size === 596 && fs.readFileSync(snk).slice(8, 12).toString() === 'RSA2' && await page.isChecked('.pp-page[data-page="Signing"] [data-prop="SignAssembly"]'), fs.existsSync(snk) ? String(fs.statSync(snk).size) : 'missing');
  await page.evaluate(() => { ask = window.__ask; }); // eslint-disable-line no-global-assign
  await save();
  t = csproj();
  ok('…saved as SignAssembly + AssemblyOriginatorKeyFile', /<SignAssembly>true<\/SignAssembly>/.test(t) && /<AssemblyOriginatorKeyFile>App\.snk<\/AssemblyOriginatorKeyFile>/.test(t));

  // ---------- Ctrl+F5 (Debug): signed, Debug-only symbol ----------
  let o = await runCtrlF5('@@R1');
  const tok = (o.match(/TOKEN=(\w+)/) || [])[1];
  ok('Ctrl+F5 (Debug): the assembly is strong-name signed with the new key, NOVA_DEBUG is defined', tok && tok !== 'none' && /^[0-9A-F]{16}$/.test(tok) && /CFG=debug-only/.test(o), (o.match(/TOKEN=\w+|CFG=\S+|error[^\n]*/g) || [o.slice(-300)]).join(' '));
  await page.selectOption('#config', 'Release');
  o = await runCtrlF5('@@R2');
  ok('Ctrl+F5 (Release): same key, no NOVA_DEBUG', (o.match(/TOKEN=(\w+)/) || [])[1] === tok && !/CFG=debug-only/.test(o), (o.match(/TOKEN=\w+|CFG=\S+|error[^\n]*/g) || [o.slice(-300)]).join(' '));
  await page.selectOption('#config', 'Debug');

  // ---------- Resources ----------
  await openProps('Resources');
  ok('Resources page: "Create assembly resources" when the project has none', /Create assembly resources/.test(await page.textContent('.pp-resx-open')) && /no assembly resources/.test(await page.textContent('.pp-resx-state')));
  await page.fill('.pp-page[data-page="Resources"] [data-prop="NeutralLanguage"]', 'en-US');
  await page.click('.pp-resx-open');
  const resx = path.join(D, 'App/Properties/Resources.resx');
  await page.waitForFunction((f) => state.active && samePath(state.active.path, f), resx, { timeout: 15000 }).catch(() => {});
  t = csproj();
  ok('…creates Properties/Resources.resx, opens it, and adds the strongly typed class item (generated at build)', fs.existsSync(resx) && /<data|<root>/.test(fs.readFileSync(resx, 'utf8')) && await page.evaluate((f) => !!state.active && samePath(state.active.path, f), resx)
    && /<EmbeddedResource Update="Properties\\Resources\.resx">\s*<Generator>MSBuild:Compile<\/Generator>/.test(t) && /<StronglyTypedNamespace>App\.Properties<\/StronglyTypedNamespace>/.test(t) && /<StronglyTypedClassName>Resources<\/StronglyTypedClassName>/.test(t), t.slice(t.indexOf('<ItemGroup>')).replace(/\n/g, '⏎').slice(0, 400));
  // the Properties dialog is still open: saving NeutralLanguage keeps the resources item
  if (await page.$('#ppSave')) await save();
  t = csproj();
  ok('…NeutralLanguage saved alongside', /<NeutralLanguage>en-US<\/NeutralLanguage>/.test(t) && /EmbeddedResource Update/.test(t));
  // add a string (as the .resx editor would) and use it from code
  fs.writeFileSync(resx, fs.readFileSync(resx, 'utf8').replace('</root>', '  <data name="Greeting" xml:space="preserve">\n    <value>Hello from Resources.resx</value>\n  </data>\n</root>'));
  await page.evaluate(async (p) => { await api.sln.setProps(p, { DefineConstants: '$(DefineConstants);HAS_RES' }); }, CSP);
  o = await runCtrlF5('@@R3');
  ok('Ctrl+F5: code uses App.Properties.Resources.Greeting (class generated by MSBuild)', /RES=Hello from Resources\.resx/.test(o), (o.match(/RES=[^\n]*|error[^\n]*/g) || [o.slice(-300)]).join(' '));

  // ---------- Executable launch profile ----------
  await page.evaluate(() => commands.launchProfilesEditor());
  await page.waitForSelector('.le-dlg', { timeout: 10000 }).catch(() => {});
  await page.click('.le-new');
  await wait(200);
  await page.selectOption('.le-command', 'Executable');
  await wait(200);
  ok('Launch profiles: "Executable" shows the Executable field with Browse...', !!(await page.$('.le-exe')) && !!(await page.$('.le-exe-browse')) && !(await page.$('.le-form [data-key="applicationUrl"]')));
  await page.fill('.le-exe', 'dotnet');
  await page.fill('.le-form [data-key="commandLineArgs"]', '$(TargetPath) --from host "two words"');
  await page.fill('.le-form [data-key="workingDirectory"]', '$(ProjectDir)data');
  await page.click('.le-env-add');
  await page.fill('.le-env-row:last-of-type .le-env-name', 'GREETING');
  await page.fill('.le-env-row:last-of-type .le-env-value', 'from-exe-profile');
  await page.click('.le-use');
  await page.click('#leSave');
  await wait(800);
  const LSF = path.join(D, 'App/Properties/launchSettings.json');
  const ls = fs.existsSync(LSF) ? JSON.parse(fs.readFileSync(LSF, 'utf8')) : {};
  const prof = Object.values(ls.profiles || {}).find((x) => x.commandName === 'Executable') || {};
  ok('…saved: commandName Executable, executablePath, arguments, working directory, environment', prof.commandName === 'Executable' && prof.executablePath === 'dotnet' && prof.commandLineArgs === '$(TargetPath) --from host "two words"' && prof.workingDirectory === '$(ProjectDir)data' && prof.environmentVariables && prof.environmentVariables.GREETING === 'from-exe-profile', JSON.stringify(prof));
  ok('…the profile box shows it (⚙)', /⚙/.test(await page.textContent('#lpProfile')));
  o = await runCtrlF5('@@R4');
  ok('Ctrl+F5 with the Executable profile: builds, then starts "dotnet <TargetPath>" with the arguments, folder and environment', /> "?dotnet"? .*App\.dll"? --from host "two words"/.test(o) && /ARGS=--from\|host\|two words GREETING=from-exe-profile/.test(o) && /CWD=data/.test(o), (o.match(/> [^\n]*dotnet[^\n]*|ARGS=[^\n]*|CWD=\S+|error[^\n]*/g) || [o.slice(-300)]).join(' / '));
  // F5: netcoredbg starts the host (dotnet) and stops at a breakpoint in the project's code
  await page.evaluate((p) => openFile(p), path.join(D, 'App/Program.cs'));
  await page.evaluate((p) => toggleBreakpoint(p, 6), path.join(D, 'App/Program.cs'));
  await page.evaluate(() => { log('@@D1\n'); commands.debugStart(); });
  await page.waitForFunction(() => DBG.stopped && DBG.frames[0] && DBG.frames[0].line === 6, null, { timeout: 180000 }).catch(() => {});
  o = await out('@@D1');
  ok('F5 with the Executable profile: the debugger starts dotnet with the built dll and stops at the breakpoint', await page.evaluate(() => !!(DBG.stopped && DBG.frames[0] && DBG.frames[0].line === 6)) && /Launch profile: [^\n]*\(Executable: dotnet\)/.test(o), (o.match(/Launch profile[^\n]*|error[^\n]*|Could not[^\n]*/gi) || [o.slice(-300)]).join(' / '));
  const argsVal = await page.evaluate(async () => { try { const r = await evaluate('args[2]'); return r && (r.result || r.value); } catch (e) { return String(e.message); } });
  ok('…args in the debugged program are the profile\'s', /two words/.test(String(argsVal)), String(argsVal));
  await page.evaluate(() => commands.debugStart());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 60000 }).catch(() => {});
  o = await out('@@D1');
  ok('…continue: the program finishes (GREETING from the profile)', /GREETING=from-exe-profile/.test(o) && /END/.test(o) && await page.evaluate(() => !DBG.root));

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
