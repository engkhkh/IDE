// Phase 35: debugging on the remote machine over SSH (netcoredbg uploaded there, DAP over an SSH channel, paths
// mapped), port forwarding for the browser, Diagnostic Tools for the remote program, Stage Selected Lines in a
// remote repository, forwarding a port by hand — against a real OpenSSH server (test/sshd-test.sh)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const net = require('net'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c, cwd) => { try { return execSync(c, { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `${e.stdout || ''}${e.stderr || ''}`; } };
const asUser = (c) => sh(`su - novatest -c ${JSON.stringify(c)}`);

(async () => {
  const SSHD = '/tmp/nova-sshd';
  const fp = sh(`bash ${APP}/test/sshd-test.sh ${SSHD} 2222`).trim().split('\n').pop();
  asUser('pkill -f "Pricing.dll|bin/Debug/net8.0/Pricing" ; rm -rf ~/pricing ~/.nova-ide && mkdir -p ~/pricing/Properties && cd ~/pricing && git init -q -b main && git config user.email n@example.com && git config user.name Nova');
  sh(`cp ${path.join(W, 'dbgrepo', 'nuget.config')} /home/novatest/pricing/nuget.config`);
  fs.writeFileSync('/home/novatest/pricing/Pricing.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
  fs.writeFileSync('/home/novatest/pricing/Program.cs', [
    'var app = WebApplication.CreateBuilder(args).Build();',
    'app.MapGet("/price/{id}", (int id) => Price(id));',
    'app.Run();',
    '',
    'static string Price(int id)',
    '{',
    '    var total = id * 10;',
    '    total += 3;',
    '    return $"{total} from {Environment.UserName}";',
    '}',
    ''].join('\n'));
  fs.writeFileSync('/home/novatest/pricing/Properties/launchSettings.json', JSON.stringify({ profiles: { Pricing: { commandName: 'Project', launchBrowser: true, launchUrl: 'price/1', applicationUrl: 'http://localhost:5735', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } } } }, null, 2));
  sh('chown -R novatest:novatest /home/novatest/pricing');
  asUser('cd ~/pricing && printf "bin/\\nobj/\\n" > .gitignore && git add -A && git commit -qm init');
  const ROOT = 'ssh://novatest@127.0.0.1:2222/home/novatest/pricing';
  const PROG = `${ROOT}/Program.cs`;

  const ud = path.join(W, 'ud35-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  // known host + how to sign in: the folder reopens without questions (as from Open Recent)
  fs.writeFileSync(path.join(ud, 'ssh-known-hosts.json'), JSON.stringify({ '127.0.0.1:2222': fp }));
  fs.writeFileSync(path.join(ud, 'ssh-hosts.json'), JSON.stringify({ 'novatest@127.0.0.1:2222': { host: '127.0.0.1', port: 2222, user: 'novatest', identityFile: `${SSHD}/id_ed25519`, last: Date.now() } }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1', SSH_AUTH_SOCK: '' } });
  await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); }; });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);

  await page.evaluate((r) => openFolder(r), ROOT);
  await page.waitForFunction((r) => state.root === r && state.project && state.project.startup, ROOT, { timeout: 30000 }).catch(() => {});
  ok('the remote folder reopens silently (known host, saved key)', await page.evaluate((r) => state.root === r && $('#rmDlg').classList.contains('hidden') && $('#rmKeyDlg').classList.contains('hidden'), ROOT), await page.evaluate(() => state.root));

  // ---------- F5 on the remote machine ----------
  await page.evaluate((p) => openFile(p), PROG);
  await page.evaluate((p) => toggleBreakpoint(p, 8), PROG);
  await page.evaluate(() => log('@@D1\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await page.waitForFunction(() => /Now listening on|Could not|failed|error/i.test($('#panel-output').textContent.split('@@D1').pop()), null, { timeout: 240000, polling: 500 }).catch(() => {});
  await wait(1500);
  let o = await out('@@D1');
  ok('F5 builds on the remote machine', /> dotnet build "ssh:\/\/novatest@127\.0\.0\.1:2222\/home\/novatest\/pricing\/Pricing\.csproj"/.test(o) && /Build succeeded/.test(o), (o.match(/> dotnet build[^\n]*/) || [o.slice(0, 200)])[0]);
  ok('the debugger is copied there the first time', /Copying the debugger \(netcoredbg, linux-amd64, \d+ files\) to \/home\/novatest\/\.nova-ide\/netcoredbg on 127\.0\.0\.1/.test(o) && /Debugger on 127\.0\.0\.1: \/home\/novatest\/\.nova-ide\/netcoredbg\/netcoredbg \(uploaded\)/.test(o) && fs.existsSync('/home/novatest/.nova-ide/netcoredbg/netcoredbg'), (o.match(/[^\n]*(Copying|Debugger on)[^\n]*/g) || []).join(' / '));
  ok('…and runs there: the program as the remote user, under netcoredbg', /netcoredbg --interpreter=vscode/.test(sh('pgrep -u novatest -af netcoredbg')) && /Pricing/.test(sh('pgrep -u novatest -af "Pricing.dll"')), sh('pgrep -u novatest -af "netcoredbg|Pricing"').trim().replace(/\n/g, ' | ').slice(0, 300));
  ok('the launch profile applies (http://localhost:5735 on the remote machine)', /Launch profile: Pricing \(http:\/\/localhost:5735\)/.test(o) && /Now listening on: http:\/\/localhost:5735/.test(o));
  await page.waitForFunction(() => /forwarded to localhost:\d+/.test($('#panel-output').textContent.split('@@D1').pop()), null, { timeout: 15000 }).catch(() => {});
  o = await out('@@D1');
  const lport = +((o.match(/Port 5735 on 127\.0\.0\.1 is forwarded to localhost:(\d+) \(SSH\)/) || [])[1] || 0);
  await wait(800);
  const opened = await app.evaluate(() => global.__opened);
  ok('its port is forwarded over SSH and the browser opens it here', lport > 0 && opened.includes(`http://localhost:${lport}/price/1`), `${lport} ${JSON.stringify(opened)}`);
  ok('status bar: 1 port forwarded', /🖧 SSH: novatest@127\.0\.0\.1 · 1 port/.test(await page.textContent('#stRemote')), await page.textContent('#stRemote'));

  // ---------- a breakpoint hit by a request through the forwarded port ----------
  const resp = fetch(`http://localhost:${lport}/price/7`).then((r) => r.text()).catch((e) => `ERR ${e.message}`);
  await page.waitForFunction(() => DBG.stopped && DBG.frames.length > 0, null, { timeout: 60000 }).catch(() => {});
  await wait(800);
  const fr = await page.evaluate(() => { const f = DBG.frames[DBG.frameIndex]; return f ? { line: f.line, path: f.source && f.source.path, name: f.name } : null; });
  ok('the breakpoint (set on the ssh:// file) stops the remote program', fr && fr.line === 8 && fr.path === PROG, JSON.stringify(fr));
  ok('the stopped file is the remote one in the editor', await page.evaluate((p) => state.active && state.active.path === p, PROG));
  await page.evaluate(() => commands.showImmediate());
  const imm = async (expr) => { await page.fill('#immediateInput', expr); await page.press('#immediateInput', 'Enter'); await wait(1200); return page.$eval('#immediateLog', (e) => e.innerText.trim().split('\n').slice(-1)[0]); };
  ok('locals: id = 7, total = 70', /\b7\b/.test(await imm('id')) && /\b70\b/.test(await imm('total')));
  await page.evaluate(() => commands.debugStepOver());
  await page.waitForFunction(() => DBG.stopped && DBG.frames[0] && DBG.frames[0].line === 9, null, { timeout: 20000 }).catch(() => {});
  ok('Step Over: line 9, total = 73', await page.evaluate(() => DBG.frames[0] && DBG.frames[0].line === 9) && /\b73\b/.test(await imm('total')));
  await page.evaluate(() => commands.debugStart());
  const body = await resp;
  ok('Continue: the response comes back through the tunnel', body === '73 from novatest', body);

  // ---------- Diagnostic Tools ----------
  await page.waitForFunction(() => DG.s && DG.s.samples.some((x) => x.remote && x.mem > 0), null, { timeout: 20000 }).catch(() => {});
  const dg = await page.evaluate(() => { const l = DG.s && DG.s.samples.filter((x) => x.remote); const x = l && l[l.length - 1]; return x ? { mem: x.mem, procs: x.procs, names: x.names, remote: DG.s.remote } : null; });
  ok('Diagnostic Tools: the remote program\'s memory (ps over SSH)', dg && dg.mem > 20 * 1024 * 1024 && dg.procs >= 1, JSON.stringify(dg));

  // ---------- Stop ----------
  await page.evaluate(() => log('@@D2\n'));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000 }).catch(() => {});
  await wait(1500);
  ok('Shift+F5 ends the remote program and its debugger', await page.evaluate(() => !DBG.root) && !/Pricing\.dll|netcoredbg/.test(sh('pgrep -u novatest -af "Pricing.dll|netcoredbg"')), sh('pgrep -u novatest -af "Pricing.dll|netcoredbg"'));

  // ---------- second F5: the debugger is already there ----------
  await page.evaluate(() => log('@@D3\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await page.waitForFunction(() => /Now listening on|Could not/.test($('#panel-output').textContent.split('@@D3').pop()), null, { timeout: 180000, polling: 500 }).catch(() => {});
  o = await out('@@D3');
  ok('second F5: no copying, the uploaded debugger is used', /Debugger on 127\.0\.0\.1: \/home\/novatest\/\.nova-ide\/netcoredbg\/netcoredbg \(uploaded before\)/.test(o) && !/Copying the debugger/.test(o), (o.match(/Debugger on[^\n]*/) || [''])[0]);
  ok('…the existing forward is reused', !/Port 5735 on 127\.0\.0\.1 is forwarded/.test(o) && (await fetch(`http://localhost:${lport}/price/2`).then((r) => r.text()).catch(() => '')) === '');
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000 }).catch(() => {});

  // ---------- Stage Selected Lines in the remote repository ----------
  await page.evaluate(() => log('@@G1\n'));
  const src = fs.readFileSync('/home/novatest/pricing/Program.cs', 'utf8');
  fs.writeFileSync('/home/novatest/pricing/Program.cs', src.replace('var app = ', '// first change\nvar app = ').replace('    return $"', '    // second change\n    return $"'));
  await page.evaluate(() => refreshGit());
  await page.waitForFunction(() => gitState.status && gitState.status.changes.some((f) => f.file === 'Program.cs'), null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => openDiff(gitState.status.changes.find((f) => f.file === 'Program.cs'), false));
  await page.waitForFunction(() => gitState.diff && (gitState.diff.diffEditor.getLineChanges() || []).length === 2, null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => gitState.diff.diffEditor.getModifiedEditor().setSelection(new monaco.Selection(1, 1, 1, 3)));
  await page.click('#diffStageLines');
  await page.waitForFunction(() => gitState.status && gitState.status.staged.some((f) => f.file === 'Program.cs'), null, { timeout: 15000 }).catch(() => {});
  const cached = asUser('cd ~/pricing && git diff --cached -U0');
  const unstaged = asUser('cd ~/pricing && git diff -U0');
  ok('Stage Selected Lines on the remote repository: only the selected change', /\+\/\/ first change/.test(cached) && !/second change/.test(cached) && /second change/.test(unstaged), cached.split('\n').filter((l) => /^[+-][^+-]/.test(l)).join(' | '));
  await page.evaluate(() => closeDiff());

  // ---------- forward a port by hand ----------
  await page.click('#stRemote');
  await wait(200);
  await page.evaluate(() => { const it = [...document.querySelectorAll('#ctxMenu div')].find((x) => /Forward a port/.test(x.textContent)); if (it) it.click(); });
  await page.waitForSelector('#rmAskInput', { timeout: 5000 }).catch(() => {});
  await page.fill('#rmAskInput', '2222');
  await page.press('#rmAskInput', 'Enter');
  await page.waitForFunction(() => /2 ports/.test($('#stRemote').textContent), null, { timeout: 10000 }).catch(() => {});
  const fw = await page.evaluate(() => RM.forwards);
  const f22 = fw.find((f) => f.remotePort === 2222);
  const banner = f22 ? await new Promise((resolve) => { const s = net.connect(f22.localPort, '127.0.0.1'); let d = ''; s.on('data', (x) => { d += x; if (d.includes('\n')) { s.end(); resolve(d.trim()); } }); s.on('error', (e) => resolve(`ERR ${e.message}`)); setTimeout(() => resolve(d || 'timeout'), 5000); }) : 'no forward';
  ok('Forward a port...: remote port 2222 reachable here (another port, 2222 is taken)', f22 && f22.localPort !== 2222 && /^SSH-2\.0-OpenSSH/.test(banner), `${JSON.stringify(fw)} ${banner}`);
  await page.click('#stRemote');
  await wait(200);
  const items = await page.$$eval('#ctxMenu div', (d) => d.map((x) => x.textContent));
  ok('the menu lists the forwards with Stop forwarding', items.some((t) => /Stop forwarding localhost:\d+ → 127\.0\.0\.1:2222/.test(t)) && items.some((t) => /→ 127\.0\.0\.1:5735/.test(t)), items.join(' | '));
  await page.evaluate(() => { const it = [...document.querySelectorAll('#ctxMenu div')].find((x) => /Stop forwarding .*:2222/.test(x.textContent)); if (it) it.click(); });
  await wait(600);
  const after = await page.evaluate(async () => (await api.remote.forwards('novatest@127.0.0.1:2222')).map((f) => f.remotePort));
  const refused = await new Promise((resolve) => { const s = net.connect(f22 ? f22.localPort : 1, '127.0.0.1'); s.on('connect', () => { s.end(); resolve(false); }); s.on('error', () => resolve(true)); });
  ok('Stop forwarding closes it', JSON.stringify(after) === '[5735]' && refused && /· 1 port/.test(await page.textContent('#stRemote')), JSON.stringify(after));

  await page.screenshot({ path: path.join(W, 'p35.png') });
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
  asUser('pkill -f "Pricing.dll|netcoredbg"');
  process.exit(0);
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
