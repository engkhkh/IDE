// Phase 30: debugging .NET in a container ("Container (Dockerfile)" launch profile, fast mode) with real Docker
// and an image built from this machine's runtime (test/container-test-image.sh); Ctrl+F5 in the container
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c) => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `${e.stdout || ''}${e.stderr || ''}`; } };

(async () => {
  // Docker daemon + the test image (no registry here)
  if (!/CONTAINER ID/.test(sh('docker ps'))) { execSync('setsid nohup dockerd > /tmp/dockerd.log 2>&1 < /dev/null &', { shell: '/bin/bash' }); for (let i = 0; i < 30 && !/CONTAINER ID/.test(sh('docker ps')); i++) await new Promise((r) => setTimeout(r, 1000)); }
  if (!/nova-test\/aspnet/.test(sh('docker images nova-test/aspnet:8.0'))) sh(`bash ${APP}/test/container-test-image.sh ${W}/dbgtools/netcoredbg/netcoredbg 2>&1 || bash ${APP}/test/container-test-image.sh /tmp/dbgtools/netcoredbg/netcoredbg`);
  sh('docker rm -f shopapi-nova-dev');

  const D = path.join(W, 'p30');
  fs.rmSync(D, { recursive: true, force: true });
  const P = path.join(D, 'ShopApi');
  fs.mkdirSync(path.join(P, 'Properties'), { recursive: true });
  fs.copyFileSync(path.join(W, 'dbgrepo', 'nuget.config'), path.join(D, 'nuget.config'));
  fs.writeFileSync(path.join(P, 'ShopApi.csproj'), '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <Nullable>enable</Nullable>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <DockerDefaultTargetOS>Linux</DockerDefaultTargetOS>\n  </PropertyGroup>\n</Project>\n');
  const PROG = path.join(P, 'Program.cs');
  fs.writeFileSync(PROG, [
    'var builder = WebApplication.CreateBuilder(args);',
    'var app = builder.Build();',
    'app.MapGet("/orders/{id}", (int id) =>',
    '{',
    '    var total = id * 10;',
    '    var region = Environment.GetEnvironmentVariable("ORDERS_REGION");',
    '    return Results.Ok(new { id, total, region, host = Environment.MachineName, env = app.Environment.EnvironmentName });',
    '});',
    'app.Run();',
    ''].join('\n'));
  // the Dockerfile Visual Studio writes (multi-stage); fast mode only builds "base"
  fs.writeFileSync(path.join(P, 'Dockerfile'), [
    '# See https://aka.ms/customizecontainer',
    'FROM nova-test/aspnet:8.0 AS base',
    'WORKDIR /app',
    'EXPOSE 8080',
    '',
    'FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build',
    'WORKDIR /src',
    'COPY ["ShopApi/ShopApi.csproj", "ShopApi/"]',
    'RUN dotnet restore "./ShopApi/ShopApi.csproj"',
    'COPY . .',
    'RUN dotnet build "./ShopApi/ShopApi.csproj" -c Release -o /app/build',
    '',
    'FROM base AS final',
    'WORKDIR /app',
    'COPY --from=build /app/build .',
    'ENTRYPOINT ["dotnet", "ShopApi.dll"]',
    ''].join('\n'));
  fs.writeFileSync(path.join(P, 'Properties', 'launchSettings.json'), JSON.stringify({ profiles: {
    http: { commandName: 'Project', applicationUrl: 'http://localhost:5240', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } },
    'Container (Dockerfile)': { commandName: 'Docker', launchBrowser: true, launchUrl: '{Scheme}://{ServiceHost}:{ServicePort}/orders/1', environmentVariables: { ORDERS_REGION: 'eu-west' }, publishAllPorts: true, useSSL: false }
  } }, null, 2));

  const ud = path.join(W, 'ud30-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  // the debugger Nova would download: the one already here
  fs.mkdirSync(path.join(ud, 'debuggers'), { recursive: true });
  sh(`cp -r ${fs.existsSync(path.join(W, 'dbgtools', 'netcoredbg')) ? path.join(W, 'dbgtools', 'netcoredbg') : '/tmp/dbgtools/netcoredbg'} ${path.join(ud, 'debuggers')}/`);
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false, diagShowOnDebug: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); }; });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);
  await page.evaluate((p) => openFolder(p), D);
  await page.waitForFunction(() => state.project && state.project.startup, null, { timeout: 30000 }).catch(() => {});

  // ---- the profile ----
  const list = await page.evaluate(async (p) => (await lpProfiles(p)).map((x) => `${x.name}:${x.container}`), path.join(P, 'ShopApi.csproj'));
  ok('launchSettings.json: the "Container (Dockerfile)" profile (commandName Docker) is offered', list.join() === 'http:false,Container (Dockerfile):true', list.join());
  await page.evaluate((p) => { localStorage.setItem(lpKey(p), 'Container (Dockerfile)'); return lpRender(); }, path.join(P, 'ShopApi.csproj'));
  await wait(300);
  ok('the profile button shows it (🐳)', (await page.textContent('#lpProfile')) === '🐳 Container (Dockerfile) ▾', await page.textContent('#lpProfile'));

  // ---- F5 in the container ----
  await page.evaluate((p) => openFile(p), PROG);
  await page.evaluate(([f, l]) => toggleBreakpoint(f, l), [PROG, 5]);
  await page.evaluate(() => log('@@C1\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await page.waitForFunction(() => /Now listening on|Could not|failed|isn't/.test($('#panel-output').textContent.split('@@C1').pop()), null, { timeout: 240000, polling: 500 }).catch(() => {});
  let o = await out('@@C1');
  ok('F5: built here, the Dockerfile\'s base stage built (the build stage needs no registry)', /dotnet build ".*ShopApi\.csproj" -c Debug/.test(o) && /> docker build -f ".*ShopApi[\\/]Dockerfile" --target base -t shopapi:dev/.test(o), o.slice(0, 400));
  ok('…the development container started: output and debugger mounted, idle entrypoint, ports published, the profile\'s environment', /> docker run -d --name shopapi-nova-dev .* -v .*bin[\\/]Debug[\\/]net8\.0:\/app -v .*netcoredbg:\/remote_debugger:ro -w \/app -P .*-e ORDERS_REGION=eu-west .*--entrypoint tail shopapi:dev -f \/dev\/null/.test(o), (o.match(/> docker run[^\n]*/) || [''])[0]);
  const m = o.match(/Container shopapi-nova-dev \(shopapi:dev\) is running: localhost:(\d+) → 8080/);
  const port = m ? +m[1] : 0;
  ok('…port 8080 mapped to a free port here', port > 0, (o.match(/Container shopapi[^\n]*/) || [''])[0]);
  ok('debugging inside the container (docker exec -i … netcoredbg), the app listens on 8080', /Debugging ShopApi \(coreclr, in container shopapi-nova-dev\)/.test(o) && /Now listening on: http:\/\/\[::\]:8080/.test(o), o.slice(-500));
  await wait(500);
  const opened = await app.evaluate(() => global.__opened);
  ok('the browser opens the launchUrl on the mapped port', opened.includes(`http://localhost:${port}/orders/1`), opened.join(' '));
  ok('docker ps: the container, labelled by Nova', /shopapi-nova-dev/.test(sh('docker ps --filter label=com.novaide.dev=1 --format "{{.Names}} {{.Image}}"')));
  // a request from here stops at the breakpoint in the container
  const resp = fetch(`http://localhost:${port}/orders/7`).then((r) => r.json()).catch((e) => ({ error: e.message }));
  await page.waitForFunction(() => DBG.stopped && DBG.frames.length > 0, null, { timeout: 60000 }).catch(() => {});
  await wait(700);
  const fr = await page.evaluate(() => { const f = DBG.frames[DBG.frameIndex]; return f ? { line: f.line, file: f.source && f.source.path } : null; });
  ok('a request to the mapped port stops at the breakpoint (host source path, no mapping)', fr && fr.line === 5 && fr.file === PROG, JSON.stringify(fr));
  await page.evaluate(() => commands.showImmediate());
  for (const [expr, expect] of [['id', '7'], ['Environment.GetEnvironmentVariable("ORDERS_REGION")', 'eu-west'], ['System.IO.Directory.GetCurrentDirectory()', '/app'], ['System.Runtime.InteropServices.RuntimeInformation.OSDescription', 'Linux']]) {
    await page.fill('#immediateInput', expr);
    await page.press('#immediateInput', 'Enter');
    await wait(1200);
    const imm = await page.$eval('#immediateLog', (e) => e.innerText.trim().split('\n').slice(-1)[0]);
    ok(`evaluate in the container: ${expr}`, imm.includes(expect), imm);
  }
  await page.evaluate(() => commands.debugStart()); // F5 = continue
  const body = await resp;
  ok('continue: the response comes back from the container', body.id === 7 && body.total === 70 && body.region === 'eu-west' && body.env === 'Development' && /^[0-9a-f]{12}$/.test(body.host || ''), JSON.stringify(body));
  await page.evaluate(() => log('@@C2\n'));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => !DBG.root && /Removed the container/.test($('#panel-output').textContent.split('@@C2').pop()), null, { timeout: 60000 }).catch(() => {});
  ok('Shift+F5: debugging ends and the container is removed', !/shopapi-nova-dev/.test(sh('docker ps -a --format "{{.Names}}"')) && /Removed the container shopapi-nova-dev \(debugging ended\)/.test(await out('@@C2')));

  // ---- Ctrl+F5 in the container ----
  await page.evaluate(() => { toggleBreakpoint(...arguments[0]); }, [PROG, 5]).catch(() => {});
  await page.evaluate(([f, l]) => toggleBreakpoint(f, l), [PROG, 5]);
  await page.evaluate(() => log('@@C3\n'));
  await page.evaluate(() => { commands.runNoDebug(); });
  await page.waitForFunction(() => /Now listening on|failed/.test($('#panel-output').textContent.split('@@C3').pop()), null, { timeout: 240000, polling: 500 }).catch(() => {});
  o = await out('@@C3');
  const m2 = o.match(/is running: localhost:(\d+) → 8080/);
  ok('Ctrl+F5: docker exec … dotnet /app/ShopApi.dll in a fresh container', /> docker exec -i shopapi-nova-dev dotnet \/app\/ShopApi\.dll/.test(o) && /Now listening on: http:\/\/\[::\]:8080/.test(o) && !!m2, o.slice(-300));
  const body2 = m2 ? await fetch(`http://localhost:${m2[1]}/orders/3`).then((r) => r.json()).catch((e) => ({ error: e.message })) : {};
  ok('…it answers on the mapped port', body2.total === 30 && body2.region === 'eu-west', JSON.stringify(body2));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => /Removed the container/.test($('#panel-output').textContent.split('@@C3').pop()), null, { timeout: 60000 }).catch(() => {});
  ok('Stop: the container is removed', !/shopapi-nova-dev/.test(sh('docker ps -a --format "{{.Names}}"')) && /Removed the container shopapi-nova-dev \(the program ended\)/.test(await out('@@C3')));

  // ---- errors that say what to do ----
  await page.evaluate(() => updateSetting({ dockerPath: 'no-such-docker' }));
  await page.evaluate(() => log('@@C4\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await page.waitForFunction(() => /was not found|isn't running/.test($('#panel-output').textContent.split('@@C4').pop()), null, { timeout: 120000 }).catch(() => {});
  ok('no Docker: "install Docker Desktop (or set dockerPath)"', /Docker isn't running: no-such-docker was not found: install Docker Desktop \(or set dockerPath\)/.test(await out('@@C4')) && await page.evaluate(() => !DBG.root), (await out('@@C4')).slice(-200));
  await page.evaluate(() => updateSetting({ dockerPath: '' }));
  fs.renameSync(path.join(P, 'Dockerfile'), path.join(P, 'Dockerfile.off'));
  await page.evaluate(() => log('@@C5\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await page.waitForFunction(() => /No Dockerfile/.test($('#panel-output').textContent.split('@@C5').pop()), null, { timeout: 120000 }).catch(() => {});
  ok('no Dockerfile: says where it looked and how to get one', /No Dockerfile at .*ShopApi[\\/]Dockerfile \(Add > Docker Support in Visual Studio makes one; or set <DockerfileFile> in the project\)/.test(await out('@@C5')));
  fs.renameSync(path.join(P, 'Dockerfile.off'), path.join(P, 'Dockerfile'));
  // back to the normal profile: debugging runs here again
  await page.evaluate((p) => { localStorage.setItem(lpKey(p), 'http'); return lpRender(); }, path.join(P, 'ShopApi.csproj'));
  ok('the http profile is unaffected (no container)', (await page.textContent('#lpProfile')) === 'http ▾' && await page.evaluate(async (p) => !(await lpForProject(p)).container, path.join(P, 'ShopApi.csproj')));
  ok('palette: Stop the Development Container', await page.evaluate(() => COMMAND_LIST.some((p) => p[0] === 'containerStopDev')));
  await page.screenshot({ path: path.join(W, 'p30.png') });
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
  sh('docker rm -f shopapi-nova-dev');
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
