// Phase 54: Visual Studio gaps on a real .NET 8 solution — Class View (projects, namespaces, partial types, nested
// types, Base Types, members sorted / searched, go to the declaration, refresh on save), the Deploy column of the
// Configuration Manager (Build Solution then publishes; Deploy Solution; a publish profile; project ▸ Deploy), WSL
// launch profiles through a stand-in wsl.exe (Add WSL Launch Profile, the distributions in the profile editor,
// Ctrl+F5 in the chosen distribution with the profile's environment and arguments, F5 stopping at a breakpoint with
// the debugger started through wsl, an unknown distribution) and Connected Services (PostgreSQL in user secrets with
// Test Connection against a real server, Redis in appsettings.json, remove).
// Needs: dotnet 8, netcoredbg in W/dbgtools, PostgreSQL on 5433 (postgres / novapass) for the connection test.
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs');
const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p54');
  fs.rmSync(D, { recursive: true, force: true });
  const mk = (rel, text) => { const f = path.join(D, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  mk('src/Shop/Shop.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n  <ItemGroup>\n    <ProjectReference Include="..\\Shop.Core\\Shop.Core.csproj" />\n  </ItemGroup>\n</Project>\n');
  const PROGRAM = mk('src/Shop/Program.cs', [
    'using Shop.Core;',
    'var o = new Order("first");',
    'o.Add(3);',
    'var total = o.Total;',
    'Console.WriteLine($"total={total} var={Environment.GetEnvironmentVariable("MY_VAR")} distro={Environment.GetEnvironmentVariable("WSL_DISTRO_NAME")} args={string.Join("|", args)}");',
    ''].join('\n'));
  mk('src/Shop.Core/Shop.Core.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n');
  const ORDER = mk('src/Shop.Core/Order.cs', [
    'namespace Shop.Core;',
    '',
    '/// <summary>An order.</summary>',
    'public partial class Order : IComparable<Order>',
    '{',
    '    private readonly List<int> _lines = new();',
    '    public Order(string name) { Name = name; }',
    '    public string Name { get; }',
    '    public int Total => _lines.Sum();',
    '    public void Add(int qty) { _lines.Add(qty); }',
    '    public int CompareTo(Order? other) => Total.CompareTo(other?.Total ?? 0);',
    '    public enum Status { New, Paid }',
    '}',
    ''].join('\n'));
  mk('src/Shop.Core/Order.Events.cs', 'namespace Shop.Core;\n\npublic partial class Order\n{\n    public event EventHandler? Changed;\n}\n');
  mk('src/Shop.Core/IRepository.cs', 'namespace Shop.Core;\n\npublic interface IRepository<T> where T : class\n{\n    T? Find(int id);\n}\n');
  execSync('dotnet new sln -n Shop -o . --force && dotnet sln Shop.sln add src/Shop/Shop.csproj src/Shop.Core/Shop.Core.csproj && dotnet build Shop.sln -nologo -v q', { cwd: D, stdio: 'ignore' });
  const SLN = path.join(D, 'Shop.sln');

  const ud = path.join(W, 'ud54-' + Date.now());
  fs.mkdirSync(path.join(ud, 'debuggers'), { recursive: true });
  execSync(`cp -r ${W}/dbgtools/netcoredbg ${ud}/debuggers/`);
  const SHIM = path.join(APP, 'test', 'wsl-shim.js');
  const WSLLOG = path.join(D, 'wsl-calls.log');
  const SECRETS = path.join(D, 'usersecrets');
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, diagShowOnDebug: false, spellCheck: false, wslPath: SHIM }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [D] }));
  const env = { ...process.env, NOVA_TRUST_ALL: '1', NOVA_WSL_LOG: WSLLOG, NOVA_USERSECRETS_DIR: SECRETS, NOVA_WSL_DISTROS: 'Ubuntu-24.04*,Debian' };
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = () => page.evaluate(() => $('#panel-output').innerText);
  const idle = (ms = 240000) => page.waitForFunction(() => !state.runId, null, { timeout: ms, polling: 300 }).catch(() => {});
  const answer = async (text) => { await page.waitForSelector('#modal:not(.hidden)', { timeout: 5000 }).catch(() => {}); await page.fill('#modalInput', text); await page.keyboard.press('Enter'); await wait(400); };
  await page.waitForFunction(() => state.project && state.project.type === 'dotnet' && SOL.model && projects().length === 2, null, { timeout: 60000 }).catch(() => {});
  await page.evaluate(() => { const p = projects().find((x) => x.name === 'Shop'); if (p) setStartup(p.path); });

  // ---------- Class View ----------
  await page.waitForFunction(() => $('#cvTab') && !$('#cvTab').classList.contains('hidden'), null, { timeout: 15000 }).catch(() => {});
  ok('the Class View tab is shown for a C# solution', await page.evaluate(() => !!$('#cvTab') && !$('#cvTab').classList.contains('hidden')));
  await page.evaluate(() => commands.classView());
  await page.waitForSelector('#cvTree [data-type]', { timeout: 30000 }).catch(() => {});
  let cv = await page.evaluate(() => ({ projects: [...$$('#cvTree [data-project]')].map((x) => x.textContent), ns: [...$$('#cvTree [data-namespace]')].map((x) => x.dataset.namespace), types: [...$$('#cvTree [data-type]')].map((x) => x.dataset.type), msg: $('#cvMsg').textContent }));
  ok('projects → namespaces → types', cv.projects.length === 2 && cv.ns.includes('Shop.Core') && ['Shop.Core.Order', 'Shop.Core.IRepository`1'].every((t) => cv.types.includes(t)), `${cv.projects.join(',')} · ${cv.ns} · ${cv.types} · ${cv.msg}`);
  ok('…a partial class is one type (2 files)', await page.evaluate(() => /partial: 2 files/.test($('#cvTree [data-type="Shop.Core.Order"]').title)));
  await page.click('#cvTree [data-type="Shop.Core.Order"]');
  let ms = await page.evaluate(() => [...$$('#cvMembers [data-member]')].map((x) => `${x.dataset.kind}:${x.textContent}`));
  ok('select a type: its members (grouped by kind), from both files', ms.join(' | ') === 'ctor:MOrder(string) | method:MAdd(int) : void | method:MCompareTo(Order?) : int | property:PName : string | property:PTotal : int | event:⚡Changed : EventHandler? | field:F_lines : List<int>', ms.join(' | '));
  await page.selectOption('#cvSort', 'name');
  ms = await page.evaluate(() => [...$$('#cvMembers [data-member]')].map((x) => x.dataset.member));
  ok('…sorted alphabetically', ms.join(',') === '_lines,Add,Changed,CompareTo,Name,Order,Total', ms.join(','));
  await page.selectOption('#cvSort', 'kind');
  await page.click('#cvTree [data-type="Shop.Core.Order"] .cv-arrow');
  let sub = await page.evaluate(() => ({ bases: !!$('#cvTree [data-bases="Shop.Core.Order"]'), nested: !!$('#cvTree [data-type="Shop.Core.Order.Status"]') }));
  ok('expand: Base Types and the nested enum', sub.bases && sub.nested, JSON.stringify(sub));
  await page.click('#cvTree [data-bases="Shop.Core.Order"]');
  ok('…Base Types: IComparable<Order>', await page.evaluate(() => !!$('#cvTree [data-base="IComparable<Order>"]')));
  await page.fill('#cvSearch', 'Find');
  await wait(400);
  cv = await page.evaluate(() => [...$$('#cvTree [data-type]')].map((x) => x.dataset.type));
  ok('search: types with a matching member', cv.join(',') === 'Shop.Core.IRepository`1', cv.join(','));
  await page.fill('#cvSearch', '');
  await page.press('#cvSearch', 'Enter');
  await page.click('#cvTree [data-type="Shop.Core.Order"]');
  await page.dblclick('#cvMembers [data-member="Add"]');
  await wait(600);
  let pos = await page.evaluate(() => ({ f: state.active && state.active.path, line: editor.getPosition().lineNumber }));
  ok('double-click a member: its declaration', /Order\.cs$/.test(pos.f) && pos.line === 10, JSON.stringify(pos));
  await page.evaluate(() => { const m = editor.getModel(); m.pushEditOperations([], [{ range: { startLineNumber: 10, startColumn: 1, endLineNumber: 10, endColumn: 1 }, text: '    public bool Ship(DateTime when) => true;\n' }], () => null); });
  await page.evaluate(() => commands.save());
  await page.waitForFunction(() => !!$('#cvMembers [data-member="Ship"]'), null, { timeout: 10000 }).catch(() => {});
  ok('save a file: Class View shows the new member', await page.evaluate(() => /Ship\(DateTime\) : bool/.test(($('#cvMembers [data-member="Ship"]') || {}).textContent || '')));

  await page.evaluate(() => showSide('solution'));
  await wait(200);
  ok('another tool window: Class View is hidden (only the active side panel shows)', await page.evaluate(() => getComputedStyle($('#side-classview')).display === 'none' && getComputedStyle($('#side-gradle')).display === 'none'));
  await page.evaluate(() => showSide('classview'));
  // ---------- Deploy ----------
  await page.evaluate(() => commands.configurationManager());
  await page.waitForSelector('.cm-dlg .cm-pdeploy', { timeout: 10000 }).catch(() => {});
  const cmHead = await page.evaluate(() => [...$$('.cm-dlg thead th')].map((x) => x.textContent));
  ok('Configuration Manager: a Deploy column', cmHead.join('|') === 'Project|Configuration|Platform|Build|Deploy', cmHead.join('|'));
  await page.check('.cm-dlg tr[data-project$="Shop.csproj"] .cm-pdeploy');
  await page.click('#cmSave');
  await wait(800);
  ok('…ticked and saved: Deploy.0 in the .sln', /\.Debug\|Any CPU\.Deploy\.0 = Debug\|Any CPU/.test(fs.readFileSync(SLN, 'utf8')));
  await page.waitForFunction(() => projects().some((p) => p.cfgMap && Object.values(p.cfgMap).some((e) => e.deploy)), null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => { $('#panel-output').innerHTML = ''; window.__b = commands.build(); });
  await page.waitForFunction(() => /========== Deploy:/.test($('#panel-output').innerText), null, { timeout: 240000, polling: 500 }).catch(() => {});
  let o = await out();
  ok('Build Solution builds, then deploys the ticked project (dotnet publish)', /dotnet build/.test(o) && /dotnet publish ".*Shop\.csproj" -c Debug/.test(o) && /Deploy: 1 succeeded, 0 failed/.test(o) && fs.existsSync(path.join(D, 'src/Shop/bin/Debug/net8.0/publish/Shop.dll')), o.split('\n').filter((l) => /Deploy|publish/.test(l)).join(' ⏎ ').slice(0, 300));
  mk('src/Shop/Properties/PublishProfiles/FolderProfile.pubxml', '<Project>\n  <PropertyGroup>\n    <PublishProtocol>FileSystem</PublishProtocol>\n    <PublishDir>..\\..\\drop\\</PublishDir>\n    <Configuration>Release</Configuration>\n  </PropertyGroup>\n</Project>\n');
  await page.evaluate(() => { $('#panel-output').innerHTML = ''; return commands.deploySolution(); });
  o = await out();
  ok('Deploy Solution with a publish profile (-p:PublishProfile=FolderProfile)', /-p:PublishProfile="?FolderProfile"?/.test(o) && /Deploy: 1 succeeded/.test(o) && fs.existsSync(path.join(D, 'drop/Shop.dll')), o.slice(-300));
  await page.evaluate(() => { $('#panel-output').innerHTML = ''; return commands.deployProject(projects().find((p) => p.name === 'Shop.Core').path); });
  o = await out();
  ok('project ▸ Deploy (any project)', /dotnet publish ".*Shop\.Core\.csproj"/.test(o) && /Deploy: 1 succeeded/.test(o));

  // ---------- WSL ----------
  await page.evaluate(() => commands.wslAddProfile());
  await wait(600);
  const LS = path.join(D, 'src/Shop/Properties/launchSettings.json');
  let ls = fs.existsSync(LS) ? JSON.parse(fs.readFileSync(LS, 'utf8')) : {};
  ok('Add WSL Launch Profile: commandName WSL2, selected for F5 / Ctrl+F5', ls.profiles && ls.profiles.WSL && ls.profiles.WSL.commandName === 'WSL2' && await page.evaluate(() => lpChosenName(state.project.startup) === 'WSL'), JSON.stringify(ls));
  await page.evaluate(() => commands.launchProfilesEditor());
  await page.waitForSelector('.le-distro option[value="Debian"]', { timeout: 10000 }).catch(() => {});
  const distros = await page.evaluate(() => [...$$('.le-distro option')].map((x) => x.textContent));
  ok('…the profile editor: Launch WSL with the installed distributions', await page.evaluate(() => $('.le-command').value === 'WSL2') && distros.some((x) => /Ubuntu-24\.04 \(default\)/.test(x)) && distros.some((x) => /^Debian/.test(x)), distros.join(' | '));
  await page.keyboard.press('Escape');
  await wait(300);
  ls.profiles.WSL = { commandName: 'WSL2', distributionName: 'Debian', commandLineArgs: 'a "b c"', environmentVariables: { MY_VAR: 'hello' } };
  fs.writeFileSync(LS, JSON.stringify(ls, null, 2));
  fs.writeFileSync(WSLLOG, '');
  await page.evaluate(() => { $('#panel-output').innerHTML = ''; commands.runNoDebug(); });
  await page.waitForFunction(() => /total=3/.test($('#panel-output').innerText), null, { timeout: 180000, polling: 400 }).catch(() => {});
  await idle();
  o = await out();
  const calls = fs.readFileSync(WSLLOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const runCall = calls.find((c) => c.includes('--cd') && c.some((x) => /Shop\.dll$/.test(x)));
  ok('Ctrl+F5: runs in the chosen distribution with the profile\'s environment and arguments', /total=3 var=hello distro=Debian args=a\|b c/.test(o), o.split('\n').filter((l) => /total=|WSL|error/i.test(l)).join(' ⏎ ').slice(0, 300));
  ok('…wsl -d Debian --cd <project folder> -- env PATH=… dotnet <the dll>', runCall && runCall[1] === 'Debian' && runCall[3] === path.join(D, 'src/Shop') && runCall.includes('MY_VAR=hello') && runCall.some((x) => /^PATH=/.test(x)) && runCall.some((x) => /\/dotnet$/.test(x)), JSON.stringify(runCall));
  // F5 with a breakpoint
  await page.evaluate((f) => openFile(f), PROGRAM);
  await page.evaluate(([f, l]) => toggleBreakpoint(f, l), [PROGRAM, 4]);
  fs.writeFileSync(WSLLOG, '');
  await page.evaluate(() => { $('#panel-output').innerHTML = ''; commands.debugStart(); });
  const hit = await page.waitForFunction(() => DBG.stopped && DBG.frames && DBG.frames.length, null, { timeout: 180000, polling: 300 }).then(() => true, () => false);
  const fr = await page.evaluate(() => DBG.frames && DBG.frames[0] && { path: DBG.frames[0].source && DBG.frames[0].source.path, line: DBG.frames[0].line });
  ok('F5: stops at the breakpoint in Program.cs (debugged inside WSL)', hit && fr && /Program\.cs$/.test(fr.path) && fr.line === 4, JSON.stringify(fr));
  const dcalls = fs.readFileSync(WSLLOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const dbgCall = dcalls.find((c) => c.some((x) => /netcoredbg$/.test(x)));
  ok('…the debugger was started through wsl -d Debian (netcoredbg --interpreter=vscode)', dbgCall && dbgCall[1] === 'Debian' && dbgCall.includes('--interpreter=vscode'), JSON.stringify(dbgCall));
  await page.evaluate(() => commands.debugStart());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 60000, polling: 300 }).catch(() => {});
  o = await out();
  ok('…continue: the program finishes in WSL', /total=3 var=hello distro=Debian/.test(o) && await page.evaluate(() => !DBG.root));
  await page.evaluate(([f, l]) => toggleBreakpoint(f, l), [PROGRAM, 4]);
  ls.profiles.WSL.distributionName = 'Nope';
  fs.writeFileSync(LS, JSON.stringify(ls, null, 2));
  await page.evaluate(() => { $('#panel-output').innerHTML = ''; return commands.runNoDebug(); });
  await idle();
  ok('an unknown distribution: a clear message', /There is no WSL distribution named Nope \(installed: Ubuntu-24\.04, Debian\)/.test(await out()));
  delete ls.profiles.WSL;
  fs.writeFileSync(LS, JSON.stringify(ls, null, 2));

  // ---------- Connected Services ----------
  const SHOP = path.join(D, 'src/Shop/Shop.csproj');
  await page.evaluate((p) => commands.connectedServices(p), SHOP);
  await page.waitForSelector('#csvAdd', { timeout: 10000 }).catch(() => {});
  ok('Connected Services: no dependencies yet', await page.evaluate(() => /No service dependencies yet/.test($('#csvBody').textContent)));
  await page.click('#csvAdd');
  await page.selectOption('#csvType', 'postgresql');
  ok('…PostgreSQL: Npgsql and a local connection string are proposed', await page.evaluate(() => /Npgsql/.test($('#csvPkgLabel').textContent) && /^Host=localhost;Port=5432;Database=Shop;Username=postgres;Password=Nova_/.test($('#csvConn').value)));
  await page.fill('#csvConn', 'Host=127.0.0.1;Port=5433;Database=postgres;Username=postgres;Password=novapass');
  await page.click('#csvTest');
  await page.waitForFunction(() => /✓|✗/.test($('#csvMsg').textContent), null, { timeout: 20000 }).catch(() => {});
  let m = await page.evaluate(() => $('#csvMsg').textContent);
  ok('…Test Connection against the real server', /✓ PostgreSQL 16/.test(m), m);
  await page.click('#csvFinish');
  await page.waitForFunction(() => !!$('#csvBody tr[data-id="postgresql1"]'), null, { timeout: 15000 }).catch(() => {});
  const proj = fs.readFileSync(SHOP, 'utf8');
  const sid = (/<UserSecretsId>([^<]+)</.exec(proj) || [])[1];
  const secrets = sid && fs.existsSync(path.join(SECRETS, sid, 'secrets.json')) ? JSON.parse(fs.readFileSync(path.join(SECRETS, sid, 'secrets.json'), 'utf8')) : {};
  ok('Finish: Npgsql added, the connection string in user secrets, serviceDependencies.json', /PackageReference Include="Npgsql"/.test(proj) && secrets['ConnectionStrings:DefaultConnection'] === 'Host=127.0.0.1;Port=5433;Database=postgres;Username=postgres;Password=novapass' && /"type": "postgresql"/.test(fs.readFileSync(path.join(D, 'src/Shop/Properties/serviceDependencies.json'), 'utf8')), `${sid} ${JSON.stringify(secrets)}`);
  const row = await page.evaluate(() => $('#csvBody tr[data-id="postgresql1"]').textContent);
  ok('…listed, the password hidden', /PostgreSQL/.test(row) && /secrets\.json/.test(row) && /Password=••••/.test(row) && !/novapass/.test(row), row);
  await page.click('#csvBody tr[data-id="postgresql1"] .csv-test');
  await page.waitForFunction(() => /✓|✗/.test($('#csvMsg').textContent) && !/Testing/.test($('#csvMsg').textContent), null, { timeout: 20000 }).catch(() => {});
  ok('…Test from the list', /✓ ConnectionStrings:DefaultConnection: PostgreSQL 16/.test(await page.evaluate(() => $('#csvMsg').textContent)));
  await page.click('#csvAdd');
  await page.selectOption('#csvType', 'redis');
  await page.selectOption('#csvStore', 'appsettings');
  await page.click('#csvFinish');
  await page.waitForFunction(() => !!$('#csvBody tr[data-id="redis1"]'), null, { timeout: 15000 }).catch(() => {});
  const as = fs.existsSync(path.join(D, 'src/Shop/appsettings.json')) ? JSON.parse(fs.readFileSync(path.join(D, 'src/Shop/appsettings.json'), 'utf8')) : {};
  ok('Redis into appsettings.json', as.ConnectionStrings && as.ConnectionStrings.Redis === 'localhost:6379' && /StackExchange\.Redis/.test(fs.readFileSync(SHOP, 'utf8')), JSON.stringify(as));
  ok('…SQLite needs no container (the option is off)', await page.evaluate(async () => { $('#csvAdd').click(); $('#csvType').value = 'sqlite'; $('#csvType').onchange(); return $('#csvContainer').disabled; }));
  await page.click('#csvCancel');
  await page.click('#csvBody tr[data-id="redis1"] .csv-remove');
  await wait(800);
  ok('Remove: the dependency and its connection string go', await page.evaluate(() => !$('#csvBody tr[data-id="redis1"]')) && !JSON.stringify(JSON.parse(fs.readFileSync(path.join(D, 'src/Shop/appsettings.json'), 'utf8'))).includes('Redis'));
  await page.keyboard.press('Escape');

  // ---------- menus ----------
  const menu = await app.evaluate(({ Menu }) => { const outl = []; const walk = (items) => { for (const i of items) { if (i.label) outl.push(i.label); if (i.submenu) walk(i.submenu.items); } }; walk(Menu.getApplicationMenu().items); return outl; });
  ok('menus: Class View, Deploy Solution, Connected Services..., Add WSL Launch Profile', ['Class View', 'Deploy Solution', 'Connected Services...', 'Add WSL Launch Profile'].every((x) => menu.includes(x)));
  ok('PAGE ERRORS: none', errors.length === 0, errors.slice(0, 5).join(' | '));
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
