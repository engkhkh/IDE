// Phase 55: Dev Containers with real Docker — a .NET folder with .devcontainer/devcontainer.json (the nova-test image
// with this machine's /usr mounted read-only, so the SDK and tools are there): the "Reopen in Container" bar, the
// container with VS Code's labels, postCreate / postStart, Build in the container with this folder's paths in the
// Output and the Error List, Ctrl+F5 in the container, a terminal in the container, a forwarded port, F5 stopping at
// a breakpoint with the debugger in the container, Reopen Folder Locally, reconnecting after a restart, Rebuild, and
// Add Dev Container Configuration Files.
// Needs: Docker running, the nova-test/aspnet:8.0 image (test/container-test-image.sh), dotnet 8, W/dbgtools/netcoredbg.
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs');
const http = require('http');
const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c) => { try { return execSync(c, { stdio: 'pipe' }).toString().trim(); } catch (e) { return `ERR ${e.message}`; } };
const get = (url) => new Promise((resolve) => { http.get(url, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => resolve(b)); }).on('error', (e) => resolve(`ERR ${e.code}`)); });

(async () => {
  if (!/CONTAINER ID/.test(sh('docker ps'))) { execSync('setsid nohup dockerd > /tmp/dockerd.log 2>&1 < /dev/null &', { shell: '/bin/bash' }); for (let i = 0; i < 30 && !/CONTAINER ID/.test(sh('docker ps')); i++) execSync('sleep 1'); }
  const D = path.join(W, 'p55');
  sh(`docker rm -f $(docker ps -aq --filter label=devcontainer.local_folder=${D}) 2>/dev/null`);
  fs.rmSync(D, { recursive: true, force: true });
  const mk = (rel, text) => { const f = path.join(D, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  mk('p55.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
  mk('global.json', fs.readFileSync('/global.json', 'utf8'));
  mk('nuget.config', '<?xml version="1.0" encoding="utf-8"?>\n<configuration><packageSources><clear /></packageSources></configuration>\n');
  const PROGRAM = mk('Program.cs', ['var inContainer = File.Exists("/.dockerenv");', 'var n = 21 * 2;', 'Console.WriteLine($"in-container={inContainer} n={n}");', ''].join('\n'));
  const CFG = mk('.devcontainer/devcontainer.json', `// a dev container for the test
{
  "name": "P55 Dev",
  "image": "nova-test/aspnet:8.0",
  "runArgs": ["-v", "/usr:/usr:ro", "-v", "/etc/alternatives:/etc/alternatives:ro"],
  "forwardPorts": [18556],
  "containerEnv": { "DOTNET_CLI_TELEMETRY_OPTOUT": "1", "DOTNET_NOLOGO": "1", "HOME": "/tmp" },
  "onCreateCommand": "mkdir -p /tmp/.local/share/NuGet/Migrations && touch /tmp/.local/share/NuGet/Migrations/1",
  "postCreateCommand": "echo created >> created.txt",
  "postStartCommand": "nohup python3 -m http.server 18556 > /dev/null 2>&1 &",
}
`);
  execSync('dotnet build -nologo -v q', { cwd: D, stdio: 'ignore' });
  fs.rmSync(path.join(D, 'bin'), { recursive: true, force: true });
  fs.rmSync(path.join(D, 'obj'), { recursive: true, force: true });
  const ud = path.join(W, 'ud55-' + Date.now());
  fs.mkdirSync(path.join(ud, 'debuggers'), { recursive: true });
  execSync(`cp -r ${W}/dbgtools/netcoredbg ${ud}/debuggers/`);
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, diagShowOnDebug: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [D] }));
  const launch = () => _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  let app = await launch();
  let page = await app.firstWindow();
  const errors = [];
  const watch = (pg) => { pg.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`)); pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); }); };
  watch(page);
  const ready = async () => { await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 }); const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); }); await page.evaluate(() => { window.confirm = () => true; }); };
  await ready();
  const wait = (ms) => page.waitForTimeout(ms);
  const out = () => page.evaluate(() => $('#panel-output').innerText);
  const idle = (ms = 300000) => page.waitForFunction(() => !state.runId, null, { timeout: ms, polling: 300 }).catch(() => {});
  const containers = () => sh(`docker ps -q --filter label=devcontainer.local_folder=${D}`).split(/\s+/).filter(Boolean);

  // ---------- the offer ----------
  await page.waitForSelector('#dcBar', { timeout: 20000 }).catch(() => {});
  ok('a folder with a dev container: the "Reopen in Container" bar and ⧉ Local', await page.evaluate(() => !!$('#dcBar') && /Local/.test($('#dcStatus').textContent) && !$('#dcStatus').classList.contains('hidden')));
  await page.click('#dcBarReopen');
  await page.waitForFunction(() => DEVC.active || /Dev Container: /.test($('#panel-output').innerText) && !DEVC.busy, null, { timeout: 300000, polling: 500 }).catch(() => {});
  await page.waitForFunction(() => !DEVC.busy, null, { timeout: 300000, polling: 500 }).catch(() => {});
  let st = await page.evaluate(() => ({ s: $('#dcStatus').textContent, a: DEVC.active && { c: DEVC.active.container, wf: DEVC.active.workspaceFolder }, bar: !!$('#dcBar') }));
  ok('Reopen in Container: connected (status bar), the bar is gone', st.a && /⧉ Dev Container: P55 Dev/.test(st.s) && !st.bar && st.a.wf === '/workspaces/p55', JSON.stringify(st));
  const cid = st.a && st.a.c;
  ok('…a container with VS Code\'s labels, running', containers().length === 1 && sh(`docker inspect -f '{{index .Config.Labels "devcontainer.config_file"}}' ${containers()[0]}`) === CFG);
  ok('…postCreateCommand ran in the workspace', fs.existsSync(path.join(D, 'created.txt')) && fs.readFileSync(path.join(D, 'created.txt'), 'utf8') === 'created\n');
  let o = await out();
  ok('…the log: docker run with the workspace mount, the port, the lifecycle commands', /--mount type=bind,source=.*p55,target=\/workspaces\/p55/.test(o) && /127\.0\.0\.1:18556:18556/.test(o) && /> postCreateCommand/.test(o) && /> postStartCommand/.test(o), o.split('\n').filter((l) => /docker run|Command/.test(l)).join(' ⏎ ').slice(0, 300));

  // ---------- build / errors / run ----------
  await page.evaluate(() => { $('#panel-output').innerHTML = ''; return commands.build(); });
  await idle();
  o = await out();
  ok('Build runs in the container (docker exec … /bin/sh -lc "dotnet build …")', /docker exec -i -w \/workspaces\/p55 .* \/bin\/sh -lc /.test(o) && /exit code 0/.test(o), o.split('\n').filter((l) => /docker|finished/.test(l)).join(' ⏎ ').slice(0, 300));
  ok('…its output shows this folder\'s paths (not /workspaces)', new RegExp(`p55 -> ${D.replace(/[/.]/g, '\\$&')}/bin/Debug/net8\\.0/p55\\.dll`).test(o) && !/\/workspaces\/p55\/bin/.test(o.split('\n').filter((l) => !/docker exec/.test(l)).join('\n')), o.split('\n').filter((l) => /->/.test(l)).join(' ⏎ '));
  fs.writeFileSync(PROGRAM, fs.readFileSync(PROGRAM, 'utf8').replace('var n = 21 * 2;', 'var n = 21 * 2'));
  await page.evaluate(() => { $('#panel-output').innerHTML = ''; return commands.build(); });
  await idle();
  const errs = await page.evaluate(() => state.errors.filter((e) => e.sev === 'error').map((e) => `${e.file}|${e.line}|${e.code}`));
  ok('a compile error: the Error List points at this folder\'s Program.cs', errs.some((e) => new RegExp(`^${PROGRAM.replace(/[./]/g, "\\$&")}\\|2\\|CS100[23]$`).test(e)), errs.join(' ; '));
  fs.writeFileSync(PROGRAM, fs.readFileSync(PROGRAM, 'utf8').replace('var n = 21 * 2\n', 'var n = 21 * 2;\n'));
  await page.evaluate(() => { $('#panel-output').innerHTML = ''; commands.runNoDebug(); });
  await page.waitForFunction(() => /in-container=/.test($('#panel-output').innerText), null, { timeout: 240000, polling: 400 }).catch(() => {});
  await idle();
  ok('Ctrl+F5 runs in the container', /in-container=True n=42/.test(await out()), (await out()).split('\n').filter((l) => /in-container|error/i.test(l)).join(' ⏎ ').slice(0, 200));

  // ---------- terminal, port ----------
  await page.evaluate(() => commands.newTerminal ? commands.newTerminal() : newTerminal());
  await wait(2500);
  await page.keyboard.type('echo "TERM-$(cat /.dockerenv >/dev/null 2>&1 && echo IN)-$(pwd)"\n');
  await wait(1500);
  const termText = await page.evaluate(() => { const t = terminals[terminals.length - 1]; if (!t) return ''; const b = t.term.buffer.active; let s = ''; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(true) + '\n'; return `${t.title}\n${s}`; });
  ok('a new terminal opens in the container (in the workspace folder)', /TERM-IN-\/workspaces\/p55/.test(termText) && /\(container\)/.test(termText), termText.split('\n').filter(Boolean).slice(-3).join(' | '));
  let body = '';
  for (let i = 0; i < 10 && !/created/.test(body); i++) { body = await get('http://127.0.0.1:18556/created.txt'); if (!/created/.test(body)) await wait(1000); }
  ok('forwardPorts: the app in the container answers on localhost:18556', /^created/.test(body), body.slice(0, 80));

  // ---------- F5 ----------
  await page.evaluate((f) => openFile(f), PROGRAM);
  await page.evaluate(([f, l]) => toggleBreakpoint(f, l), [PROGRAM, 3]);
  await page.evaluate(() => { $('#panel-output').innerHTML = ''; commands.debugStart(); });
  const hit = await page.waitForFunction(() => DBG.stopped && DBG.frames && DBG.frames.length, null, { timeout: 240000, polling: 300 }).then(() => true, () => false);
  const fr = await page.evaluate(() => DBG.frames && DBG.frames[0] && { path: DBG.frames[0].source && DBG.frames[0].source.path, line: DBG.frames[0].line });
  ok('F5: the debugger in the container stops at the breakpoint (this folder\'s Program.cs)', hit && fr && fr.path === PROGRAM && fr.line === 3, `${JSON.stringify(fr)} ${(await out()).split('\n').filter((l) => /Debugging|error/i.test(l)).join(' ⏎ ').slice(0, 200)}`);
  const vars = await page.evaluate(async () => { try { const s = DBG.focus || DBG.root; const sc = await s.request('scopes', { frameId: DBG.frames[0].id }); const v = await s.request('variables', { variablesReference: sc.scopes[0].variablesReference }); return v.variables.map((x) => `${x.name}=${x.value}`).join(','); } catch (e) { return `ERR ${e.message}`; } });
  ok('…its variables (n = 42)', /n=42/.test(vars), vars);
  await page.evaluate(() => commands.debugStart());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 60000, polling: 300 }).catch(() => {});
  ok('…continue: the program finishes in the container', /in-container=True n=42/.test(await out()) && await page.evaluate(() => !DBG.root));
  await page.evaluate(([f, l]) => toggleBreakpoint(f, l), [PROGRAM, 3]);

  // ---------- reconnect after a restart ----------
  await app.close();
  app = await launch();
  page = await app.firstWindow();
  watch(page);
  await ready();
  await page.waitForFunction(() => DEVC.active && !DEVC.busy, null, { timeout: 120000, polling: 500 }).catch(() => {});
  st = await page.evaluate(() => ({ a: DEVC.active && DEVC.active.container, s: $('#dcStatus').textContent }));
  ok('restarting Nova reconnects to the running container (no new one, postCreate not again)', st.a === cid && /Dev Container: P55 Dev/.test(st.s) && fs.readFileSync(path.join(D, 'created.txt'), 'utf8') === 'created\n', JSON.stringify(st));

  // ---------- rebuild, locally ----------
  await page.evaluate(() => commands.devcRebuild());
  await page.waitForFunction(() => !DEVC.busy && DEVC.active, null, { timeout: 300000, polling: 500 }).catch(() => {});
  const cid2 = await page.evaluate(() => DEVC.active && DEVC.active.container);
  ok('Rebuild Container: a new container, postCreateCommand again', cid2 && cid2 !== cid && containers().length === 1 && fs.readFileSync(path.join(D, 'created.txt'), 'utf8') === 'created\ncreated\n', `${cid} → ${cid2}`);
  await page.evaluate(() => commands.devcLocal());
  await wait(4000);
  ok('Reopen Folder Locally: the container is stopped, ⧉ Local', containers().length === 0 && await page.evaluate(() => !DEVC.active && /Local/.test($('#dcStatus').textContent)));
  await page.evaluate(() => { $('#panel-output').innerHTML = ''; return commands.build(); });
  await idle();
  o = await out();
  ok('…and Build runs here again', /> dotnet build/.test(o) && !/docker exec/.test(o));

  // ---------- add a configuration ----------
  const E = path.join(W, 'p55b');
  fs.rmSync(E, { recursive: true, force: true });
  fs.mkdirSync(E, { recursive: true });
  fs.writeFileSync(path.join(E, 'main.py'), 'print("hi")\n');
  await page.evaluate((p) => openFolder(p), E);
  await page.waitForFunction((p) => state.root === p, E, { timeout: 20000 }).catch(() => {});
  await page.evaluate(() => { window.__add = commands.devcAddConfig(); });
  await page.waitForSelector('#modal:not(.hidden)', { timeout: 5000 }).catch(() => {});
  await page.fill('#modalInput', 'python');
  await page.keyboard.press('Enter');
  await wait(1500);
  const added = fs.existsSync(path.join(E, '.devcontainer/devcontainer.json')) ? fs.readFileSync(path.join(E, '.devcontainer/devcontainer.json'), 'utf8') : '';
  ok('Add Dev Container Configuration Files: python → mcr.microsoft.com/devcontainers/python, opened, ⧉ shown', /"image": "mcr\.microsoft\.com\/devcontainers\/python:1-3\.12"/.test(added) && /"postCreateCommand": "pip3 install/.test(added) && await page.evaluate(() => /devcontainer\.json$/.test(state.active.path) && !$('#dcStatus').classList.contains('hidden')), added.slice(0, 160));

  const menu = await app.evaluate(({ Menu }) => { const outl = []; const walk = (items) => { for (const i of items) { if (i.label) outl.push(i.label); if (i.submenu) walk(i.submenu.items); } }; walk(Menu.getApplicationMenu().items); return outl; });
  ok('Tools ▸ Dev Containers menu', ['Dev Containers', 'Reopen in Container', 'Rebuild Container', 'Rebuild Container Without Cache', 'Reopen Folder Locally', 'New Terminal in Container', 'Add Dev Container Configuration Files...'].every((x) => menu.includes(x)));
  ok('PAGE ERRORS: none', errors.length === 0, errors.slice(0, 5).join(' | '));
  await app.close();
  sh(`docker rm -f $(docker ps -aq --filter label=devcontainer.local_folder=${D}) 2>/dev/null`);
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
