// Phase 20: multiple startup projects (.slnLaunch, like Visual Studio): Server (debug) + Producer (debug) + Consumer (no debugger)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const get = (url) => new Promise((res) => { http.get(url, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => res(b)); }).on('error', (e) => res(`ERR ${e.code}`)); });

(async () => {
  const D = path.join(W, 'p20', 'Mesh');
  fs.rmSync(path.join(W, 'p20'), { recursive: true, force: true });
  const mk = (rel, text) => { fs.mkdirSync(path.dirname(path.join(D, rel)), { recursive: true }); fs.writeFileSync(path.join(D, rel), text); };
  mk('nuget.config', '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>');
  mk('Mesh.slnx', '<Solution>\n  <Folder Name="/samples/">\n    <Project Path="samples/Consumer/Consumer.csproj" />\n    <Project Path="samples/Producer/Producer.csproj" />\n  </Folder>\n  <Folder Name="/src/">\n    <Project Path="src/Server/Server.csproj" />\n  </Folder>\n</Solution>\n');
  mk('src/Server/Server.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
  mk('src/Server/Program.cs', 'var app = WebApplication.CreateBuilder(args).Build();\napp.MapGet("/ping", () => "pong");\napp.Run();\n');
  mk('src/Server/Properties/launchSettings.json', '{ "profiles": { "Server": { "commandName": "Project", "launchBrowser": true, "launchUrl": "ping", "applicationUrl": "http://localhost:5711", "environmentVariables": { "ASPNETCORE_ENVIRONMENT": "Development" } } } }\n');
  const console_ = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n';
  mk('samples/Producer/Producer.csproj', console_);
  const producer = path.join(D, 'samples/Producer/Program.cs');
  mk('samples/Producer/Program.cs', [
    'using var http = new HttpClient();',
    'string? reply = null;',
    'for (int i = 0; i < 150 && reply == null; i++) { try { reply = await http.GetStringAsync("http://localhost:5711/ping"); } catch { await Task.Delay(200); } }',
    'Console.WriteLine($"producer got {reply}");',
    'var after = "done";',
    'Console.WriteLine($"producer {after}");',
    ''
  ].join('\n'));
  mk('samples/Consumer/Consumer.csproj', console_);
  mk('samples/Consumer/Program.cs', 'for (int i = 0; ; i++) { Console.WriteLine($"consumer ran {i}"); Thread.Sleep(400); }\n');
  // the shared profile, written the way Visual Studio 17.11 did ("Name" holds the project path)
  mk('Mesh.slnLaunch', JSON.stringify([{ Name: 'All', Projects: [
    { Name: 'src\\Server\\Server.csproj', Action: 'Start', DebugTarget: 'Server' },
    { Name: 'samples\\Producer\\Producer.csproj', Action: 'Start' },
    { Name: 'samples\\Consumer\\Consumer.csproj', Action: 'StartWithoutDebugging' }
  ] }], null, 2));
  execSync('dotnet build Mesh.slnx -nologo -v q', { cwd: D, stdio: 'ignore' });

  const ud = path.join(W, 'ud20-' + Date.now());
  fs.mkdirSync(path.join(ud, 'debuggers'), { recursive: true });
  execSync(`cp -r ${W}/dbgtools/netcoredbg ${ud}/debuggers/`);
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, diagShowOnDebug: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); }; });
  const opened = () => app.evaluate(() => global.__opened.slice());
  const wait = (ms) => page.waitForTimeout(ms);
  const since = async (marker) => (await page.evaluate(() => $('#panel-output').innerText)).split(marker).pop();
  const waitOut = (re, marker, ms = 120000) => page.waitForFunction(([src, m]) => new RegExp(src).test($('#panel-output').innerText.split(m).pop()), [re.source, marker], { timeout: ms, polling: 300 }).then(() => true, () => false);
  const leftovers = () => { try { return execSync(`pgrep -af "${D}" || true`).toString().split('\n').filter((l) => l && !/pgrep/.test(l)); } catch { return []; } };

  await page.evaluate((p) => openFolder(p), D);
  await page.waitForFunction(() => SOL.model && SOL.model.path && /Mesh\.slnx$/.test(SOL.model.path) && !$('#startupSelect').classList.contains('hidden'), null, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => [...$('#startupSelect').options].some((o) => o.value === 'ms:All'), null, { timeout: 10000 }).catch(() => {});
  const opts = await page.$$eval('#startupSelect option', (o) => o.map((x) => x.textContent));
  ok('startup box: the projects, the "All" profile from Mesh.slnLaunch, Configure...', opts.includes('Server') && opts.includes('⧉ All') && opts.includes('Configure Startup Projects...'), opts.join(' | '));

  await page.selectOption('#startupSelect', 'ms:All');
  ok('choosing "All": the Start button says All', (await page.textContent('#runLabel')).trim() === 'All' && await page.evaluate(() => MS.active === 'All'));

  // breakpoint in the Producer (line 5) before starting
  await page.evaluate((p) => openFile(p), producer);
  await page.evaluate(([f, l]) => toggleBreakpoint(f, l), [producer, 5]);

  // ---------- F5: Server + Producer debugged, Consumer without the debugger ----------
  await page.evaluate(() => { commands.debugStart(); });
  const hit = await page.waitForFunction(() => DBG.stopped && DBG.focus && DBG.focus.name === 'Producer', null, { timeout: 180000, polling: 300 }).then(() => true, () => false);
  const run = await since('Starting 3 projects');
  ok('F5 builds once and starts the 3 projects in order', /Starting 3 projects \(All\)/.test(await page.evaluate(() => $('#panel-output').innerText)) && (run.match(/Build started/g) || []).length === 0, run.split('\n').slice(0, 4).join(' / '));
  ok('Server and Producer are debugged, Consumer runs without the debugger', await page.evaluate(() => DBG.sessions.size === 2 && DBG.root.name === 'Server' && [...DBG.sessions.values()].some((s) => s.peer && s.name === 'Producer') && MS.procs.length === 1 && MS.procs[0].name === 'Consumer'));
  ok('the Server uses its launch profile (port 5711)', /\[Server\] .*Now listening on: http:\/\/localhost:5711/.test(run));
  ok('output lines say which project wrote them', /\[Producer\] producer got pong/.test(run) && /\[Consumer\] consumer ran \d+/.test(run));
  ok('breakpoint in the Producer: stopped there, status names the project', hit && /^\[Producer\] Breakpoint hit/.test(await page.textContent('#stMsg')) && await page.evaluate(() => /Program\.cs$/.test(DBG.frames[0].source.path) && DBG.frames[0].line === 5));
  ok('while the Producer is stopped, the Server still answers', (await get('http://localhost:5711/ping')) === 'pong');
  ok('the Server\'s browser opened at its launchUrl', JSON.stringify(await opened()) === JSON.stringify(['http://localhost:5711/ping']), JSON.stringify(await opened()));
  await page.evaluate(() => commands.debugStart()); // continue
  const prodEnded = await waitOut(/------ Debugging Producer ended ------/, 'Starting 3 projects', 60000);
  ok('the Producer finishes; the others keep running', prodEnded && /\[Producer\] producer done/.test(await since('Starting 3 projects')) && await page.evaluate(() => DBG.root && DBG.root.name === 'Server' && DBG.sessions.size === 1 && MS.procs.length === 1));
  await page.screenshot({ path: path.join(W, 'p20-multistart.png') });
  // Shift+F5: everything stops
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => !DBG.root && !MS.procs.length, null, { timeout: 30000, polling: 300 }).catch(() => {});
  await wait(2000);
  ok('Shift+F5 stops the Server and the Consumer', await page.evaluate(() => !DBG.root && !MS.procs.length) && /\[Consumer\] exited with code/.test(await since('Starting 3 projects')));
  ok('no programs left running', !leftovers().some((l) => /Server|Consumer|Producer/.test(l)), leftovers().join(' | '));

  // ---------- Ctrl+F5: all three without the debugger ----------
  await page.evaluate(() => { commands.runNoDebug(); });
  const all3 = await waitOut(/\[Producer\] producer done/, 'Starting 3 projects', 180000);
  const run2 = await since('Starting 3 projects');
  ok('Ctrl+F5 runs the three with dotnet run --no-build (Server with its profile)', all3 && /\[Server\] > dotnet run --no-build --project ".*Server\.csproj" -c Debug --launch-profile "Server"/.test(run2) && await page.evaluate(() => !DBG.root) && /\[Consumer\] consumer ran/.test(run2));
  ok('Stop is enabled while they run', await page.evaluate(() => !$('#btnStop').disabled && MS.procs.length === 2));
  await page.evaluate(() => commands.stop());
  const allEnded = await waitOut(/====== All projects ended ======/, 'Starting 3 projects', 30000);
  await wait(1500);
  ok('Stop ends them all', allEnded && !leftovers().some((l) => /Server|Consumer/.test(l)), leftovers().join(' | '));

  // ---------- Configure Startup Projects ----------
  await page.selectOption('#startupSelect', 'ms::configure');
  await page.waitForSelector('#msDlg:not(.hidden)', { timeout: 5000 }).catch(() => {});
  const rows = await page.$$eval('#msTable tr', (r) => r.slice(1).map((x) => x.querySelector('td').textContent));
  ok('dialog: the profile\'s projects in its order', JSON.stringify(rows) === JSON.stringify(['Server', 'Producer', 'Consumer']), rows.join(','));
  await page.click('#msNew');
  await page.fill('#msName', 'Server only');
  await page.selectOption('#msTable select.ms-action[data-project="Server"]', 'Start');
  await page.selectOption('#msTable select.ms-target[data-project="Server"]', 'Server');
  await page.click('#msSave');
  await wait(500);
  const user = JSON.parse(fs.readFileSync(path.join(D, 'Mesh.slnLaunch.user'), 'utf8'));
  ok('saved to Mesh.slnLaunch.user in Visual Studio\'s format', JSON.stringify(user) === JSON.stringify([{ Name: 'Server only', Projects: [{ Path: 'src\\Server\\Server.csproj', Name: 'src\\Server\\Server.csproj', Action: 'Start', DebugTarget: 'Server' }] }]), JSON.stringify(user));
  ok('the new profile is the startup now', await page.evaluate(() => MS.active === 'Server only' && $('#runLabel').textContent.trim() === 'Server only'));
  ok('the shared Mesh.slnLaunch is unchanged', JSON.parse(fs.readFileSync(path.join(D, 'Mesh.slnLaunch'), 'utf8')).length === 1);
  await page.selectOption('#startupSelect', 'ms::configure');
  await page.waitForSelector('#msDlg:not(.hidden)');
  await page.selectOption('#msProfiles', 'Server only');
  await page.click('#msDelete');
  await wait(500);
  await page.click('#msCancel');
  ok('Delete removes it', JSON.parse(fs.readFileSync(path.join(D, 'Mesh.slnLaunch.user'), 'utf8')).length === 0 && await page.evaluate(() => !MS.profiles.some((p) => p.name === 'Server only') && MS.active === null));

  // back to one startup project
  await page.selectOption('#startupSelect', { label: 'Producer' });
  ok('choosing a single project leaves multi-start', await page.evaluate(() => MS.active === null && /Producer/.test(SOL.startup)) && (await page.textContent('#runLabel')).trim() === 'Producer');
  await page.evaluate(() => toggleBreakpoint(...[DBG.bps.values().next().value.path, 5]));
  await page.evaluate(() => { commands.runNoDebug(); });
  await waitOut(/producer done/, 'Run started', 120000);
  ok('Ctrl+F5 runs only the Producer again', /dotnet run --project ".*Producer\.csproj"/.test(await since('Run started')) && !/\[Producer\]/.test(await since('Run started')));

  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
