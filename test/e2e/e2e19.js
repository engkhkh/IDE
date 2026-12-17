// Launch profiles (Properties/launchSettings.json) for F5 / Ctrl+F5, like Visual Studio:
// a web app that connects to itself on the profile's URL at startup (the NexusMQ Sample.WebApp situation)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const get = (url) => new Promise((res) => { http.get(url, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => res(b)); }).on('error', (e) => res(`ERR ${e.code}`)); });

(async () => {
  const D = path.join(W, 'p19', 'WebLp');
  fs.rmSync(path.join(W, 'p19'), { recursive: true, force: true });
  fs.mkdirSync(path.join(D, 'Properties'), { recursive: true });
  fs.writeFileSync(path.join(D, 'nuget.config'), '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>');
  fs.writeFileSync(path.join(D, 'WebLp.csproj'), '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
  fs.writeFileSync(path.join(D, 'Program.cs'), [
    'using System.Net;',
    'using System.Net.Sockets;',
    'var builder = WebApplication.CreateBuilder(args);',
    'var selfUrl = builder.Configuration["SelfUrl"] ?? "http://localhost:5690";',
    'var app = builder.Build();',
    'app.MapGet("/health", () => $"{Environment.GetEnvironmentVariable("MY_FLAG")} {string.Join(",", args)} {Directory.GetCurrentDirectory().EndsWith("WebLp")}");',
    '// like NexusMQ: once started, the app connects to itself (all addresses of localhost at once)',
    'app.Lifetime.ApplicationStarted.Register(() => _ = Task.Run(async () =>',
    '{',
    '    var uri = new Uri(selfUrl);',
    '    try { using var s = await Self.ConnectAnyAsync(await Dns.GetHostAddressesAsync(uri.Host), uri.Port); Console.WriteLine($"self-check ok {uri.Port}"); }',
    '    catch (Exception e) { Console.WriteLine($"self-check FAILED {uri.Port}: {e.Message}"); }',
    '}));',
    'app.Run();',
    '',
    'static class Self',
    '{',
    '    public static async Task<Socket> ConnectAnyAsync(IPAddress[] addresses, int port)',
    '    {',
    '        var attempts = addresses.Select(a => AttemptAsync(a, port)).ToList();',
    '        Exception? last = null;',
    '        while (attempts.Count > 0)',
    '        {',
    '            var done = await Task.WhenAny(attempts);',
    '            attempts.Remove(done);',
    '            if (done.IsCompletedSuccessfully) return done.Result;',
    '            last = done.Exception?.InnerException ?? last;',
    '        }',
    '        throw last ?? new SocketException((int)SocketError.ConnectionRefused);',
    '    }',
    '    static async Task<Socket> AttemptAsync(IPAddress address, int port)',
    '    {',
    '        var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp);',
    '        try { await socket.ConnectAsync(new IPEndPoint(address, port)); return socket; }',
    '        catch { socket.Dispose(); throw; }',
    '    }',
    '}',
    ''
  ].join('\n'));
  fs.writeFileSync(path.join(D, 'appsettings.json'), '{ "SelfUrl": "http://localhost:5690", "Logging": { "LogLevel": { "Default": "Information", "Microsoft.AspNetCore": "Warning" } } }\n');
  fs.writeFileSync(path.join(D, 'Properties', 'launchSettings.json'), `{
  // Visual Studio writes comments and allows trailing commas
  "$schema": "https://json.schemastore.org/launchsettings.json",
  "profiles": {
    "WebLp": {
      "commandName": "Project",
      "launchBrowser": true,
      "launchUrl": "health",
      "applicationUrl": "http://localhost:5690",
      "commandLineArgs": "--mode test",
      "environmentVariables": { "ASPNETCORE_ENVIRONMENT": "Development", "MY_FLAG": "from-profile" },
    },
    "Alt": {
      "commandName": "Project",
      "applicationUrl": "http://localhost:5691",
      "environmentVariables": { "MY_FLAG": "alt", "SelfUrl": "http://localhost:5691" }
    },
    "IIS Express": { "commandName": "IISExpress", "launchBrowser": true }
  }
}
`);
  execSync('dotnet build -nologo -v q', { cwd: D, stdio: 'ignore' });

  const ud = path.join(W, 'ud19-' + Date.now());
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
  // record the browser instead of opening one
  await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); }; });
  const opened = () => app.evaluate(() => global.__opened.slice());
  const wait = (ms) => page.waitForTimeout(ms);
  const out = () => page.evaluate(() => $('#panel-output').innerText);
  const since = async (marker) => (await out()).split(marker).pop();
  const waitOut = (re, marker, ms = 120000) => page.waitForFunction(([src, m]) => new RegExp(src).test($('#panel-output').innerText.split(m).pop()), [re.source, marker], { timeout: ms, polling: 300 }).then(() => true, () => false);

  await page.evaluate((p) => openFolder(p), D);
  await page.waitForFunction(() => state.project && state.project.type === 'dotnet' && state.project.startup, null, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => !$('#lpProfile').classList.contains('hidden'), null, { timeout: 10000 }).catch(() => {});
  ok('the launch profile shows next to the startup project', /^WebLp ▾$/.test((await page.textContent('#lpProfile')).trim()), await page.textContent('#lpProfile'));

  // ---------- F5 with the WebLp profile ----------
  await page.evaluate(() => commands.debugStart());
  const ready = await waitOut(/self-check (ok|FAILED)/, 'Debugging WebLp');
  const run1 = await since('Debugging WebLp');
  ok('F5 uses the profile: "Launch profile: WebLp (http://localhost:5690)"', /Launch profile: WebLp \(http:\/\/localhost:5690\)/.test(await out()));
  ok('the app listens on the profile URL (5690, not 5000)', /Now listening on: http:\/\/localhost:5690/.test(run1), run1.split('\n').filter((l) => /listening/.test(l)).join(' '));
  ok('it reaches itself on that URL (the NexusMQ failure)', ready && /self-check ok 5690/.test(run1), (run1.match(/self-check[^\n]*/) || [''])[0]);
  ok('the debugger did not stop', await page.evaluate(() => !DBG.stopped && !!DBG.root));
  ok('environment + arguments + working folder from the profile', /^from-profile --mode,test True$/.test(await get('http://localhost:5690/health')), await get('http://localhost:5690/health'));
  await page.waitForFunction(() => true, null, { timeout: 100 });
  ok('launchBrowser: the browser opens at launchUrl once listening', JSON.stringify(await opened()) === JSON.stringify(['http://localhost:5690/health']), JSON.stringify(await opened()));
  await page.evaluate(() => stopDebugging());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000, polling: 300 }).catch(() => {});
  await wait(800);

  // ---------- pick another profile ----------
  await page.click('#lpProfile');
  const items = await page.$$eval('#ctxMenu > div', (d) => d.map((x) => x.textContent.trim()));
  ok('profile menu: the project profiles (not IIS Express), current marked', items.some((x) => /^● WebLp\s+\(http:\/\/localhost:5690\)$/.test(x)) && items.some((x) => /^Alt\s+\(http:\/\/localhost:5691\)$/.test(x)) && !items.some((x) => /IIS/.test(x)), items.join(' | '));
  await page.click('#ctxMenu > div:has-text("Alt")');
  await wait(300);
  ok('Alt chosen', /^Alt ▾$/.test((await page.textContent('#lpProfile')).trim()));
  await page.evaluate(() => commands.debugStart());
  await waitOut(/self-check (ok|FAILED)/, 'Launch profile: Alt');
  const run2 = await since('Launch profile: Alt');
  ok('F5 with Alt: port 5691, its environment', /Now listening on: http:\/\/localhost:5691/.test(run2) && /self-check ok 5691/.test(run2) && /^alt  True$/.test(await get('http://localhost:5691/health')), await get('http://localhost:5691/health'));
  ok('no browser for a profile without launchBrowser', (await opened()).length === 1);
  await page.evaluate(() => stopDebugging());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000, polling: 300 }).catch(() => {});
  await wait(800);

  // ---------- Ctrl+F5 passes the chosen profile to dotnet run ----------
  await page.evaluate(() => commands.runNoDebug());
  const run3ok = await waitOut(/self-check (ok|FAILED)/, 'Run started', 180000);
  const run3 = await since('Run started');
  ok('Ctrl+F5: dotnet run --launch-profile "Alt"', run3ok && /dotnet run --project ".*WebLp\.csproj" -c Debug --launch-profile "Alt"/.test(run3) && /self-check ok 5691/.test(run3), run3.split('\n').slice(0, 3).join(' '));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => !state.runId, null, { timeout: 30000, polling: 300 }).catch(() => {});
  // back to the default profile: Ctrl+F5 opens the browser too
  await page.evaluate(() => localStorage.removeItem(`nova.launchProfile:${normPathKey(state.project.startup)}`));
  await page.evaluate(() => commands.runNoDebug());
  await waitOut(/self-check (ok|FAILED)/, 'Run started', 180000);
  await wait(500);
  ok('Ctrl+F5 with WebLp: browser opened at its launchUrl', (await opened()).filter((u) => u === 'http://localhost:5690/health').length === 2, JSON.stringify(await opened()));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => !state.runId, null, { timeout: 30000, polling: 300 }).catch(() => {});
  await page.screenshot({ path: path.join(W, 'p19-profiles.png') });

  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
