// Phase 33: Publish to a container registry — the .NET SDK (no Dockerfile) to the local Docker, a Dockerfile build
// pushed to a registry that needs a password (wrong one first), the SDK pushing with the saved password,
// Visual Studio's .pubxml; real Docker + .NET SDK and a registry stand-in (test/mock-registry.js)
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
  // two registries: one with the base image (no sign-in, stands in for mcr.microsoft.com), one that needs a password
  const reg = require(path.join(APP, 'test', 'mock-registry.js'));
  const baseReg = await reg.start({ port: 0 });
  const teamReg = await reg.start({ port: 0, auth: 'nova:s3cret' });
  const BASE = `localhost:${baseReg.port}/nova-test/aspnet:8.0`;
  sh(`docker tag nova-test/aspnet:8.0 ${BASE} && docker push ${BASE}`);
  sh('docker rm -f p33-run p33-run2; docker rmi -f shopweb:dev');

  const D = path.join(W, 'p33');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(path.join(D, 'ShopWeb'), { recursive: true });
  fs.copyFileSync(path.join(W, 'dbgrepo', 'nuget.config'), path.join(D, 'nuget.config'));
  fs.writeFileSync(path.join(D, 'ShopWeb', 'ShopWeb.csproj'), '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
  fs.writeFileSync(path.join(D, 'ShopWeb', 'Program.cs'), 'var app = WebApplication.CreateBuilder(args).Build();\napp.MapGet("/", () => $"shop {Environment.GetEnvironmentVariable("HOSTNAME")?.Length > 0}");\napp.Run();\n');
  // the Dockerfile copies a published app (the sandbox has no SDK image for a build stage)
  fs.writeFileSync(path.join(D, 'ShopWeb', 'Dockerfile'), 'FROM nova-test/aspnet:8.0 AS base\nWORKDIR /app\nEXPOSE 8080\n\nFROM base AS final\nWORKDIR /app\nCOPY bin/Release/net8.0/publish/ .\nENTRYPOINT ["dotnet", "ShopWeb.dll"]\n');
  sh('dotnet new sln -n Shop --format sln && dotnet sln Shop.sln add ShopWeb/ShopWeb.csproj', D);

  const ud = path.join(W, 'ud33-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);
  const done = (mark) => page.waitForFunction((m) => /====== (Pushed|Image built|Publish failed)/.test($('#panel-output').textContent.split(m).pop()), mark, { timeout: 300000, polling: 500 }).catch(() => {});
  await page.evaluate((p) => openFolder(p), D);
  await page.waitForFunction(() => SOL.model, null, { timeout: 30000 }).catch(() => {});
  const PROJ = path.join(D, 'ShopWeb', 'ShopWeb.csproj');
  const PX = (n) => path.join(D, 'ShopWeb', 'Properties', 'PublishProfiles', `${n}.pubxml`);
  const visible = (id) => page.evaluate((i) => !$(i).closest('.rf-row, .rf-opts').classList.contains('hidden'), id);

  // ---------- the target ----------
  await page.evaluate((p) => pubOpen(p), PROJ);
  await page.waitForSelector('#pubDlg:not(.hidden)', { timeout: 8000 }).catch(() => {});
  const targets = await page.$$eval('#pubTarget option', (o) => o.map((x) => x.textContent));
  ok('Target: Container registry / Docker', targets.includes('Container registry / Docker'), targets.join(' | '));
  await page.selectOption('#pubTarget', 'container');
  await wait(200);
  const d0 = await page.evaluate(() => ({ name: $('#pubName').value, mode: $('#pubCtrMode').value, repo: $('#pubRepo').value, tags: $('#pubTags').value, hint: $('#pubHint').textContent }));
  ok('defaults: ContainerProfile, the project\'s Dockerfile, image named after the project, tag latest', d0.name === 'ContainerProfile' && d0.mode === 'dockerfile' && d0.repo === 'shopweb' && d0.tags === 'latest' && /docker build with Dockerfile, then keeps it in the local Docker/.test(d0.hint), JSON.stringify(d0));
  ok('container fields shown; folder / single file / user + password (no registry yet) hidden', await visible('#pubReg') && await visible('#pubRepo') && !(await visible('#pubFolder')) && !(await visible('#pubSingle')) && !(await visible('#pubRegUser')) && !(await visible('#pubBase')));
  await page.selectOption('#pubCtrMode', 'sdk');
  ok('.NET SDK: the base image field; the hint says no Dockerfile is needed', await visible('#pubBase') && /PublishContainer builds the image \(no Dockerfile needed\)/.test(await page.textContent('#pubHint')));

  // ---------- 1. .NET SDK, local Docker ----------
  await page.fill('#pubName', 'LocalDocker');
  await page.fill('#pubTags', 'dev');
  await page.fill('#pubBase', BASE);
  await page.evaluate(() => log('@@C1\n'));
  await page.click('#pubGo');
  await done('@@C1');
  let o = await out('@@C1');
  ok('Publish: dotnet publish -t:PublishContainer with the repository, tag and base image', /> dotnet publish .*ShopWeb\.csproj -t:PublishContainer -c Release -f net8\.0 -p:ContainerRepository=shopweb -p:ContainerImageTag=dev -p:ContainerBaseImage=localhost:\d+\/nova-test\/aspnet:8\.0/.test(o), (o.match(/> dotnet[^\n]*/) || [''])[0]);
  ok('…the image is in the local Docker, with how to run it', /====== Image built in the local Docker: shopweb:dev/.test(o) && /Run it: docker run --rm -p 8080:8080 shopweb:dev/.test(o) && /shopweb\s+dev/.test(sh('docker images shopweb')), o.slice(-300));
  sh('docker run -d --name p33-run -p 18733:8080 shopweb:dev');
  let body = '';
  for (let i = 0; i < 20 && !/shop/.test(body); i++) { await wait(500); body = await fetch('http://localhost:18733/').then((r) => r.text()).catch(() => ''); }
  ok('…and it runs', body === 'shop True', body);
  const x1 = fs.existsSync(PX('LocalDocker')) ? fs.readFileSync(PX('LocalDocker'), 'utf8') : '';
  ok('saved as Visual Studio\'s container profile', /<PublishProvider>ContainerRegistry<\/PublishProvider>/.test(x1) && /<ContainerPublishMethod>NetSdk<\/ContainerPublishMethod>/.test(x1) && /<PublishImageTag>dev<\/PublishImageTag>/.test(x1) && /<RegistryUrl><\/RegistryUrl>/.test(x1), x1.slice(0, 300));

  // ---------- 2. Dockerfile, pushed to a registry that needs a password ----------
  sh('dotnet publish ShopWeb/ShopWeb.csproj -c Release', D);
  await page.evaluate((p) => pubOpen(p), PROJ);
  await page.waitForSelector('#pubDlg:not(.hidden)');
  ok('the profile list: (Docker) for the local one', (await page.$$eval('#pubProfile option', (x) => x.map((y) => y.textContent))).includes('LocalDocker (Docker)'));
  await page.selectOption('#pubProfile', '');
  await page.selectOption('#pubTarget', 'container');
  await page.selectOption('#pubCtrMode', 'dockerfile');
  await page.fill('#pubName', 'TeamRegistry');
  await page.fill('#pubReg', 'docker.io');
  await page.fill('#pubRepo', 'shopweb');
  await page.click('#pubGo');
  await wait(300);
  ok('Docker Hub without user/: refused in the dialog with the fix', await page.evaluate(() => !$('#pubDlg').classList.contains('hidden')) && /✗ Docker Hub images are named <user>\/<name>/.test(await page.textContent('#pubHint')), await page.textContent('#pubHint'));
  await page.fill('#pubReg', `http://localhost:${teamReg.port}`);
  ok('a registry: user name and password fields', await visible('#pubRegUser') && await visible('#pubRegPass'));
  await page.fill('#pubRepo', 'team/shopweb');
  await page.fill('#pubTags', '1.0; latest');
  await page.fill('#pubRegUser', 'nova');
  await page.fill('#pubRegPass', 'wrong');
  await page.evaluate(() => log('@@C2\n'));
  await page.click('#pubGo');
  await done('@@C2');
  o = await out('@@C2');
  ok('a wrong password: docker login fails, nothing pushed', /docker login localhost:\d+ -u nova --password-stdin/.test(o) && /====== Publish failed: docker login to localhost:\d+ failed: .*401/.test(o) && !teamReg.store.tags.size, o.slice(-300));
  await page.evaluate((p) => pubOpen(p), PROJ);
  await page.waitForSelector('#pubDlg:not(.hidden)');
  await page.selectOption('#pubProfile', 'TeamRegistry');
  await wait(300);
  const d2 = await page.evaluate(() => ({ t: $('#pubTarget').value, mode: $('#pubCtrMode').value, reg: $('#pubReg').value, repo: $('#pubRepo').value, tags: $('#pubTags').value, user: $('#pubRegUser').value, pass: $('#pubRegPass').value, ph: $('#pubRegPass').placeholder }));
  ok('reopened: the profile as saved, the password not shown', d2.t === 'container' && d2.mode === 'dockerfile' && d2.reg === `https://localhost:${teamReg.port}` && d2.repo === 'team/shopweb' && d2.tags === '1.0; latest' && d2.user === 'nova' && d2.pass === '' && /saved — type to change/.test(d2.ph), JSON.stringify(d2));
  await page.fill('#pubRegPass', 's3cret');
  await page.evaluate(() => log('@@C3\n'));
  await page.click('#pubGo');
  await done('@@C3');
  o = await out('@@C3');
  ok('the right password: docker build with both tags, then docker push each', /> docker build -f .*ShopWeb[\\/]Dockerfile -t localhost:\d+\/team\/shopweb:1\.0 -t localhost:\d+\/team\/shopweb:latest /.test(o) && /> docker push localhost:\d+\/team\/shopweb:1\.0/.test(o) && /> docker push localhost:\d+\/team\/shopweb:latest/.test(o), (o.match(/> docker (build|push)[^\n]*/g) || []).join(' / '));
  ok('…Pushed, with the digest', /====== Pushed: localhost:\d+\/team\/shopweb:1\.0, localhost:\d+\/team\/shopweb:latest \(sha256:[0-9a-f]{12}…\)/.test(o), (o.match(/====== [^\n]*/) || [''])[0]);
  ok('the registry has both tags', JSON.stringify([...teamReg.store.tags.keys()].sort()) === JSON.stringify(['team/shopweb:1.0', 'team/shopweb:latest']), JSON.stringify([...teamReg.store.tags.keys()]));
  const x2 = fs.readFileSync(PX('TeamRegistry'), 'utf8');
  const sec = fs.existsSync(path.join(ud, 'publish-secrets.json')) ? fs.readFileSync(path.join(ud, 'publish-secrets.json'), 'utf8') : '';
  ok('no password in the .pubxml; kept by Nova', !/s3cret|wrong/.test(x2) && /<ContainerPublishMethod>DockerDesktop<\/ContainerPublishMethod>/.test(x2) && sec.includes('TeamRegistry.pubxml') && !sec.includes('s3cret'));
  // pull it back and run it
  sh(`docker rmi -f localhost:${teamReg.port}/team/shopweb:1.0`);
  sh(`docker pull localhost:${teamReg.port}/team/shopweb:1.0`);
  sh(`docker run -d --name p33-run2 -p 18734:8080 localhost:${teamReg.port}/team/shopweb:1.0`);
  body = '';
  for (let i = 0; i < 20 && !/shop/.test(body); i++) { await wait(500); body = await fetch('http://localhost:18734/').then((r) => r.text()).catch(() => ''); }
  ok('pulled back from the registry, it runs', body === 'shop True', body);

  // ---------- 3. the same profile with the .NET SDK, the saved password ----------
  await page.evaluate((p) => pubOpen(p), PROJ);
  await page.waitForSelector('#pubDlg:not(.hidden)');
  await page.selectOption('#pubProfile', 'TeamRegistry');
  await wait(300);
  await page.selectOption('#pubCtrMode', 'sdk');
  await page.fill('#pubBase', BASE);
  await page.fill('#pubTags', '2.0');
  await page.evaluate(() => log('@@C4\n'));
  await page.click('#pubGo');
  await done('@@C4');
  o = await out('@@C4');
  ok('.NET SDK push with the saved password (through the SDK\'s variables, no docker login)', /-p:ContainerRegistry=localhost:\d+/.test(o) && !/docker login/.test(o) && /====== Pushed: localhost:\d+\/team\/shopweb:2\.0/.test(o) && teamReg.store.tags.has('team/shopweb:2.0'), o.slice(-300));
  const prof = await page.evaluate(async (p) => { await pubOpen(p); const r = [...$('#pubProfile').options].map((x) => x.textContent); $('#pubDlg').classList.add('hidden'); return r; }, PROJ);
  ok('the profile list: (Container registry)', prof.includes('TeamRegistry (Container registry)'), prof.join(' | '));

  await page.screenshot({ path: path.join(W, 'p33.png') });
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
  sh('docker rm -f p33-run p33-run2');
  baseReg.server.close(); teamReg.server.close();
  process.exit(0);
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
