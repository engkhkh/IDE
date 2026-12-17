// Phase 31: Docker Compose debugging — two ASP.NET services (one calls the other by service name), a non-.NET
// service, docker-compose.override.yml, Visual Studio's compose launch profile; real Docker + Compose
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c, cwd) => { try { return execSync(c, { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `${e.stdout || ''}${e.stderr || ''}`; } };

(async () => {
  if (!/CONTAINER ID/.test(sh('docker ps'))) { execSync('setsid nohup dockerd > /tmp/dockerd.log 2>&1 < /dev/null &', { shell: '/bin/bash' }); for (let i = 0; i < 30 && !/CONTAINER ID/.test(sh('docker ps')); i++) await new Promise((r) => setTimeout(r, 1000)); }
  if (!/nova-test\/aspnet/.test(sh('docker images nova-test/aspnet:8.0'))) sh(`bash ${APP}/test/container-test-image.sh ${fs.existsSync(`${W}/dbgtools/netcoredbg/netcoredbg`) ? `${W}/dbgtools/netcoredbg/netcoredbg` : '/tmp/dbgtools/netcoredbg/netcoredbg'}`);
  sh('docker compose -p p31-nova down --remove-orphans');

  const D = path.join(W, 'p31');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  fs.copyFileSync(path.join(W, 'dbgrepo', 'nuget.config'), path.join(D, 'nuget.config'));
  const web = (name, program) => {
    fs.mkdirSync(path.join(D, name), { recursive: true });
    fs.writeFileSync(path.join(D, name, `${name}.csproj`), '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n');
    fs.writeFileSync(path.join(D, name, 'Program.cs'), program.join('\n'));
    fs.writeFileSync(path.join(D, name, 'Dockerfile'), `FROM nova-test/aspnet:8.0 AS base\nWORKDIR /app\nEXPOSE 8080\n\nFROM mcr.microsoft.com/dotnet/sdk:8.0 AS build\nWORKDIR /src\nCOPY ["${name}/${name}.csproj", "${name}/"]\nRUN dotnet restore "./${name}/${name}.csproj"\n\nFROM base AS final\nENTRYPOINT ["dotnet", "${name}.dll"]\n`);
  };
  web('ShopApi', [
    'var builder = WebApplication.CreateBuilder(args);',
    'builder.Services.AddHttpClient();',
    'var app = builder.Build();',
    'app.MapGet("/orders/{id}", async (int id, IHttpClientFactory f) =>',
    '{',
    '    var price = int.Parse(await f.CreateClient().GetStringAsync($"{Environment.GetEnvironmentVariable("PRICING_URL")}/price/{id}"));',
    '    var region = Environment.GetEnvironmentVariable("ORDERS_REGION");',
    '    return Results.Ok(new { id, price, region });',
    '});',
    'app.Run();', '']);
  web('Pricing', [
    'var app = WebApplication.CreateBuilder(args).Build();',
    'app.MapGet("/price/{id}", (int id) => (id * 10 + int.Parse(Environment.GetEnvironmentVariable("PRICE_BONUS") ?? "0")).ToString());',
    'app.Run();', '']);
  sh('dotnet new sln -n Shop --format sln && dotnet sln Shop.sln add ShopApi/ShopApi.csproj Pricing/Pricing.csproj', D);
  fs.writeFileSync(path.join(D, 'docker-compose.yml'), [
    'services:',
    '  shopapi:',
    '    image: ${DOCKER_REGISTRY-}shopapi',
    '    build:',
    '      context: .',
    '      dockerfile: ShopApi/Dockerfile',
    '    depends_on:',
    '      - pricing',
    '  pricing:',
    '    image: ${DOCKER_REGISTRY-}pricing',
    '    build:',
    '      context: .',
    '      dockerfile: Pricing/Dockerfile',
    '  cache:',
    '    image: nova-test/aspnet:8.0',
    '    entrypoint: ["sh", "-c", "echo cache warmed up; sleep 3600"]', '']);
  fs.writeFileSync(path.join(D, 'docker-compose.override.yml'), [
    'services:',
    '  shopapi:',
    '    environment:',
    '      - PRICING_URL=http://pricing:8080',
    '      - ORDERS_REGION=${REGION:-eu-north}',
    '    ports:',
    '      - "8080"',
    '  pricing:',
    '    environment:',
    '      - PRICE_BONUS=5', '']);
  fs.mkdirSync(path.join(D, 'Properties'));
  fs.writeFileSync(path.join(D, 'Properties', 'launchSettings.json'), JSON.stringify({ profiles: { 'Docker Compose': { commandName: 'DockerCompose', commandVersion: '1.0', serviceName: 'shopapi', launchBrowser: true, launchUrl: '{Scheme}://localhost:{ServicePort}/orders/1', serviceActions: { shopapi: 'StartDebugging', pricing: 'StartWithoutDebugging', cache: 'StartWithoutDebugging' } } } }, null, 2));

  const ud = path.join(W, 'ud31-' + Date.now());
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
  await page.waitForFunction(() => SOL.model && CMP.file, null, { timeout: 30000 }).catch(() => {});

  const opts = await page.$$eval('#startupSelect option', (o) => o.map((x) => x.textContent));
  ok('the startup box offers 🐳 Docker Compose next to the projects', opts.includes('🐳 Docker Compose (docker-compose.yml)') && opts.includes('ShopApi') && opts.includes('Pricing'), opts.join(' | '));
  await page.selectOption('#startupSelect', 'cmp:');
  await wait(300);
  ok('choosing it: the Start button says Docker Compose', (await page.textContent('#runLabel')) === 'Docker Compose' && await page.evaluate(() => CMP.active));

  // ---------- F5 ----------
  const SHOP = path.join(D, 'ShopApi', 'Program.cs');
  await page.evaluate((p) => openFile(p), SHOP);
  await page.evaluate(([f, l]) => toggleBreakpoint(f, l), [SHOP, 8]);
  await page.evaluate(() => log('@@K1\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await page.waitForFunction(() => /Now listening on[^\n]*\n[\s\S]*Now listening on|compose up failed|failed/.test($('#panel-output').textContent.split('@@K1').pop()), null, { timeout: 300000, polling: 500 }).catch(() => {});
  await wait(1500);
  let o = await out('@@K1');
  ok('F5: both .NET services built here', /dotnet build ".*ShopApi\.csproj" -c Debug/.test(o) && /dotnet build ".*Pricing\.csproj" -c Debug/.test(o), o.slice(0, 300));
  ok('docker compose up with the override files and Nova\'s generated one', /> docker compose -p p31-nova -f .*docker-compose\.yml -f .*docker-compose\.override\.yml -f .*obj[\\/]Docker[\\/]docker-compose\.nova\.json up -d --build --remove-orphans/.test(o), (o.match(/> docker compose[^\n]*/) || [''])[0]);
  const gen = JSON.parse(fs.readFileSync(path.join(D, 'obj', 'Docker', 'docker-compose.nova.json'), 'utf8'));
  ok('the generated override: both .NET services on their base stage, build output + debugger mounted, idle', ['shopapi', 'pricing'].every((s) => gen.services[s].build.target === 'base' && gen.services[s].entrypoint.join(' ') === 'tail -f /dev/null' && /ShopApi|Pricing/.test(gen.services[s].volumes[0]) && /:\/app$/.test(gen.services[s].volumes[0]) && /:\/remote_debugger:ro$/.test(gen.services[s].volumes[1])) && !gen.services.cache, JSON.stringify(gen).slice(0, 200));
  const port = +((o.match(/shopapi: p31-nova-shopapi-1 \(localhost:(\d+) → 8080\)/) || [])[1] || 0);
  ok('the containers are listed with their ports', port > 0 && /pricing: p31-nova-pricing-1/.test(o) && /cache: p31-nova-cache-1/.test(o), o.match(/^ {2}\w+: p31-nova[^\n]*/gm));
  ok('a non-.NET service runs as written; its logs come to the Output window', /cache-1\s+\| cache warmed up/.test(o), (o.match(/cache-1[^\n]*/) || [''])[0]);
  ok('the other .NET service runs without the debugger ([pricing] output)', /\[pricing\] .*Now listening on: http:\/\/(\[::\]|0\.0\.0\.0):8080/.test(o));
  ok('shopapi is debugged in its container', /Debugging shopapi \(compose\) \(coreclr, in container p31-nova-shopapi-1\)/.test(o));
  await wait(500);
  ok('the compose profile\'s launchUrl opens on shopapi\'s mapped port', (await app.evaluate(() => global.__opened)).includes(`http://localhost:${port}/orders/1`), JSON.stringify(await app.evaluate(() => global.__opened)));
  const resp = fetch(`http://localhost:${port}/orders/7`).then((r) => r.json()).catch((e) => ({ error: e.message }));
  await page.waitForFunction(() => DBG.stopped && DBG.frames.length > 0, null, { timeout: 60000 }).catch(() => {});
  await wait(700);
  const fr = await page.evaluate(() => { const f = DBG.frames[DBG.frameIndex]; return f ? { line: f.line, file: f.source && f.source.path } : null; });
  ok('a request stops at the breakpoint in shopapi', fr && fr.line === 8 && fr.file === SHOP, JSON.stringify(fr));
  await page.evaluate(() => commands.showImmediate());
  const imm = async (expr) => { await page.fill('#immediateInput', expr); await page.press('#immediateInput', 'Enter'); await wait(1200); return page.$eval('#immediateLog', (e) => e.innerText.trim().split('\n').slice(-1)[0]); };
  const price = await imm('price');
  ok('price came from the pricing service by its compose name (7×10 + PRICE_BONUS 5 from the override)', /\b75\b/.test(price), price);
  const region = await imm('region');
  ok('the override\'s ${REGION:-eu-north} reached shopapi', /eu-north/.test(region), region);
  await page.evaluate(() => commands.debugStart());
  const body = await resp;
  ok('continue: the response', body.id === 7 && body.price === 75 && body.region === 'eu-north', JSON.stringify(body));
  await page.evaluate(() => log('@@K2\n'));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => /Docker Compose stopped/.test($('#panel-output').textContent.split('@@K2').pop()), null, { timeout: 120000 }).catch(() => {});
  o = await out('@@K2');
  ok('Shift+F5: docker compose down — containers and network gone', /Docker Compose stopped \(debugging ended\)/.test(o) && /docker compose -p p31-nova .* down --remove-orphans/.test(o) && !/p31-nova/.test(sh('docker ps -a --format "{{.Names}}"')) && !/p31-nova/.test(sh('docker network ls --format "{{.Name}}"')), o.slice(-300));

  // ---------- Ctrl+F5 ----------
  await page.evaluate(([f, l]) => toggleBreakpoint(f, l), [SHOP, 8]);
  await page.evaluate(() => log('@@K3\n'));
  await page.evaluate(() => { commands.runNoDebug(); });
  await page.waitForFunction(() => { const t = $('#panel-output').textContent.split('@@K3').pop(); return (t.match(/Now listening on/g) || []).length >= 2 || /failed/.test(t); }, null, { timeout: 300000, polling: 500 }).catch(() => {});
  await wait(800);
  o = await out('@@K3');
  const p3 = +((o.match(/shopapi: p31-nova-shopapi-1 \(localhost:(\d+) → 8080\)/) || [])[1] || 0);
  ok('Ctrl+F5: everything runs, shopapi as the run (docker exec)', /> docker exec -i [0-9a-f]{12} dotnet \/app\/ShopApi\.dll/.test(o) && await page.evaluate(() => !!state.runId && !DBG.root), o.slice(-300));
  const b3 = p3 ? await fetch(`http://localhost:${p3}/orders/2`).then((r) => r.json()).catch((e) => ({ error: e.message })) : {};
  ok('…and answers through pricing', b3.price === 25 && b3.region === 'eu-north', JSON.stringify(b3));
  await page.evaluate(() => log('@@K4\n'));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => /Docker Compose stopped/.test($('#panel-output').textContent.split('@@K4').pop()), null, { timeout: 120000 }).catch(() => {});
  ok('Stop: compose down', !/p31-nova/.test(sh('docker ps -a --format "{{.Names}}"')) && /Docker Compose stopped/.test(await out('@@K4')));

  // ---------- a broken compose file ----------
  const good = fs.readFileSync(path.join(D, 'docker-compose.yml'), 'utf8');
  fs.writeFileSync(path.join(D, 'docker-compose.yml'), 'services:\n  shopapi: [oops\n');
  await page.evaluate(() => log('@@K5\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await page.waitForFunction(() => /config failed/.test($('#panel-output').textContent.split('@@K5').pop()), null, { timeout: 60000 }).catch(() => {});
  ok('a broken compose file: docker compose\'s own message, nothing started', /docker compose config failed: /.test(await out('@@K5')) && await page.evaluate(() => !DBG.root && !CMP.up));
  fs.writeFileSync(path.join(D, 'docker-compose.yml'), good);
  // back to a project
  await page.selectOption('#startupSelect', { label: 'ShopApi' });
  await wait(300);
  ok('choosing a project again leaves Compose', await page.evaluate(() => !CMP.active && $('#runLabel').textContent === 'ShopApi'));
  ok('palette: Docker Compose: Stop', await page.evaluate(() => COMMAND_LIST.some((p) => p[0] === 'composeDown')));
  await page.screenshot({ path: path.join(W, 'p31.png') });
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
  sh('docker compose -p p31-nova down --remove-orphans', D);
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
