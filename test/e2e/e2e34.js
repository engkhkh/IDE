// Phase 34: remote development over SSH against a real OpenSSH server (test/sshd-test.sh: user novatest on
// 127.0.0.1:2222). The "remote machine" has a .NET solution in a git repository. Connect dialog (host key,
// browse, key sign-in), Explorer, Solution Explorer, edit + save, Find in Files / Task List, build errors with
// remote paths, run + Stop on the remote machine, remote terminal, Git, Quick Open, a dropped connection and
// reconnect, password sign-in, a changed host key refused.
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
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
  // the remote project
  asUser('rm -rf ~/shop && mkdir -p ~/shop/src/Shop && cd ~/shop && git init -q -b main && git config user.email n@example.com && git config user.name Nova');
  fs.writeFileSync('/tmp/p34-nuget.config', fs.readFileSync(path.join(W, 'dbgrepo', 'nuget.config')));
  sh('cp /tmp/p34-nuget.config /home/novatest/shop/nuget.config');
  fs.writeFileSync('/home/novatest/shop/src/Shop/Shop.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
  fs.writeFileSync('/home/novatest/shop/src/Shop/Program.cs', '// TODO: real prices\nConsole.WriteLine($"user={Environment.UserName} dir={Environment.CurrentDirectory}");\nif (args.Length > 0) Thread.Sleep(60000);\n');
  sh('chown -R novatest:novatest /home/novatest/shop');
  asUser('cd ~/shop && dotnet new sln -n Shop --format sln >/dev/null && dotnet sln Shop.sln add src/Shop/Shop.csproj >/dev/null && printf "bin/\\nobj/\\n" > .gitignore && git add -A && git commit -qm init');
  const ROOT = 'ssh://novatest@127.0.0.1:2222/home/novatest/shop';

  const ud = path.join(W, 'ud34-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1', SSH_AUTH_SOCK: '' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);

  // ---------- the dialog: host key, browse, key sign-in ----------
  ok('File menu / palette: Open Remote Folder (SSH)', await page.evaluate(() => COMMAND_LIST.some((c) => c[0] === 'openRemote') && typeof commands.openRemote === 'function'));
  page.evaluate(() => { commands.openRemote(); });
  await page.waitForSelector('#rmDlg:not(.hidden)', { timeout: 8000 }).catch(() => {});
  await page.fill('#rmHost', 'novatest@127.0.0.1:2222');
  await page.dispatchEvent('#rmHost', 'change');
  ok('user@host:port fills the fields', (await page.inputValue('#rmHost')) === '127.0.0.1' && (await page.inputValue('#rmUser')) === 'novatest' && (await page.inputValue('#rmPort')) === '2222');
  await page.fill('#rmKey', `${SSHD}/id_ed25519`);
  await page.click('#rmBrowseBtn');
  await page.waitForSelector('#rmKeyDlg:not(.hidden)', { timeout: 15000 }).catch(() => {});
  const keyText = await page.textContent('#rmKeyText');
  ok('an unknown host: its SHA256 fingerprint to confirm (the same as ssh-keygen -l)', keyText.includes(fp) && /can't be established/.test(keyText), `${fp} / ${keyText.slice(0, 120)}`);
  await page.click('#rmKeyTrust');
  await page.waitForFunction(() => !$('#rmBrowse').classList.contains('hidden') && $('#rmList').options.length > 0, null, { timeout: 15000 }).catch(() => {});
  const dirs = await page.$$eval('#rmList option', (o) => o.map((x) => x.value));
  ok('Browse: the remote home folder', dirs.includes('shop') && (await page.textContent('#rmBrowsePath')) === 'novatest@127.0.0.1:/home/novatest', dirs.join(','));
  await page.selectOption('#rmList', 'shop');
  await page.click('#rmList option[value="shop"]', { clickCount: 2 });
  await page.waitForFunction(() => $('#rmFolder').value === '/home/novatest/shop', null, { timeout: 8000 }).catch(() => {});
  ok('double-click enters a folder', (await page.inputValue('#rmFolder')) === '/home/novatest/shop');
  await page.click('#rmConnect');
  await page.waitForFunction((r) => state.root === r && SOL.model, ROOT, { timeout: 30000 }).catch(() => {});
  ok('Open: the remote folder is the workspace', await page.evaluate((r) => state.root === r && $('#rmDlg').classList.contains('hidden'), ROOT), await page.evaluate(() => state.root));
  const known = JSON.parse(fs.readFileSync(path.join(ud, 'ssh-known-hosts.json'), 'utf8'));
  ok('…the host key is remembered', known['127.0.0.1:2222'] === fp, JSON.stringify(known));
  ok('status bar: SSH: novatest@127.0.0.1', /🖧 SSH: novatest@127\.0\.0\.1/.test(await page.textContent('#stRemote')) && await page.evaluate(() => !$('#stRemote').classList.contains('hidden')));
  const tree = await page.$$eval('#tree .tree-row .label', (l) => l.map((x) => x.textContent));
  ok('Explorer: the remote files', ['shop', 'src', '.gitignore', 'nuget.config', 'Shop.sln'].every((n) => tree.includes(n)), tree.join(','));
  const sol = await page.evaluate(() => ({ name: SOL.model && SOL.model.name, projs: SOL.model ? SOL.model.items.filter((i) => i.type === 'project').map((i) => i.path) : [], badge: $('#projectBadge').textContent }));
  ok('Solution Explorer: the remote solution and project', sol.name === 'Shop' && sol.projs[0] === `${ROOT}/src/Shop/Shop.csproj` && /\.NET · shop/.test(sol.badge), JSON.stringify(sol));

  // ---------- edit + save ----------
  const PROG = `${ROOT}/src/Shop/Program.cs`;
  await page.evaluate((p) => openFile(p), PROG);
  await page.waitForFunction(() => state.active && /Program\.cs$/.test(state.active.path), null, { timeout: 10000 }).catch(() => {});
  ok('a remote file in the editor', /user=\{Environment\.UserName\}/.test(await page.evaluate(() => editor.getValue())));
  await page.evaluate(() => { editor.executeEdits('t', [{ range: new monaco.Range(1, 1, 1, 1), text: '// edited in Nova\n' }]); });
  await page.evaluate(() => commands.save());
  await wait(800);
  ok('Save writes it on the remote machine', fs.readFileSync('/home/novatest/shop/src/Shop/Program.cs', 'utf8').startsWith('// edited in Nova\n// TODO') && /novatest/.test(sh('stat -c %U /home/novatest/shop/src/Shop/Program.cs')));

  // ---------- Task List / Quick Open ----------
  await page.evaluate(() => tlScan());
  await page.waitForFunction(() => TL.items.length > 0, null, { timeout: 15000 }).catch(() => {});
  const tl = await page.evaluate(() => TL.items.map((i) => `${i.file}:${i.line}`));
  ok('Task List: TODO found by grep on the remote machine', tl.includes(`${PROG}:2`), tl.join(','));
  const files = await page.evaluate(async () => (await api.ws.listFiles(state.root)).map((f) => f.slice(state.root.length)));
  ok('Quick Open lists the remote files (bin/obj/.git skipped)', files.includes('/src/Shop/Program.cs') && files.includes('/Shop.sln') && !files.some((f) => /\/\.git\//.test(f)), files.join(','));

  // ---------- build: an error, then success ----------
  fs.appendFileSync('/home/novatest/shop/src/Shop/Program.cs', 'int x = "text";\n');
  await page.evaluate(() => log('@@B1\n'));
  await page.evaluate(() => { commands.build(); });
  await page.waitForFunction(() => /Build (succeeded|FAILED|failed)|error CS/.test($('#panel-output').textContent.split('@@B1').pop()) && !state.runId, null, { timeout: 180000, polling: 500 }).catch(() => {});
  let o = await out('@@B1');
  ok('Build runs dotnet build on the remote machine with remote paths', /> dotnet build "ssh:\/\/novatest@127\.0\.0\.1:2222\/home\/novatest\/shop\/Shop\.sln"/.test(o) && /error CS0029/.test(o), (o.match(/[^\n]*error CS\d+[^\n]*/) || [o.slice(-300)])[0]);
  const errs = await page.evaluate(() => state.errors.map((e) => `${e.file}:${e.line}:${e.code}`));
  ok('…the Error List points at the remote file', errs.includes(`${PROG}:5:CS0029`), errs.join(','));
  fs.writeFileSync('/home/novatest/shop/src/Shop/Program.cs', fs.readFileSync('/home/novatest/shop/src/Shop/Program.cs', 'utf8').replace('int x = "text";\n', ''));
  await page.evaluate(() => log('@@B2\n'));
  await page.evaluate(() => { commands.build(); });
  await page.waitForFunction(() => /Build succeeded|FAILED|exited with code/.test($('#panel-output').textContent.split('@@B2').pop()) && !state.runId, null, { timeout: 180000, polling: 500 }).catch(() => {});
  o = await out('@@B2');
  ok('…fixed: Build succeeded, output paths shown as remote paths', /Build succeeded/.test(o) && /Shop -> ssh:\/\/novatest@127\.0\.0\.1:2222\/home\/novatest\/shop\/src\/Shop\/bin\/Debug\/net8\.0\/Shop\.dll/.test(o), (o.match(/Shop -> [^\n]*/) || [''])[0]);

  // ---------- run + Stop ----------
  await page.evaluate(() => log('@@R1\n'));
  page.evaluate(() => { exec('run', `dotnet run --project "${state.root}/src/Shop/Shop.csproj" -- wait`); });
  await page.waitForFunction(() => /user=/.test($('#panel-output').textContent.split('@@R1').pop()), null, { timeout: 120000, polling: 300 }).catch(() => {});
  o = await out('@@R1');
  ok('Run: the program runs on the remote machine, as the remote user', /user=novatest dir=ssh:\/\/novatest@127\.0\.0\.1:2222\/home\/novatest\/shop/.test(o), (o.match(/user=[^\n]*/) || [o.slice(-200)])[0]);
  ok('…it is still running (waits 60 s)', /Shop/.test(sh('pgrep -u novatest -af "Shop.dll|Shop wait|bin/Debug/net8.0/Shop"')) && await page.evaluate(() => !!state.runId));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => !state.runId, null, { timeout: 20000 }).catch(() => {});
  await wait(1000);
  ok('Stop ends the remote program (its whole process group)', await page.evaluate(() => !state.runId) && !/Shop/.test(sh('pgrep -u novatest -af "bin/Debug/net8.0/Shop|dotnet run"')), sh('pgrep -u novatest -af dotnet'));

  // ---------- terminal ----------
  await page.evaluate(() => { showPanel('terminal'); return newTerminal(); });
  await wait(1500);
  const tTitle = await page.evaluate(() => terminals.length ? terminals[terminals.length - 1].title : '');
  await page.evaluate(() => api.term.write(terminals[terminals.length - 1].id, 'echo "who=$(whoami) at=$(pwd)"\r'));
  await page.waitForFunction(() => { const t = terminals[terminals.length - 1].term; const b = t.buffer.active; let s = ''; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(true) + '\n'; return /who=novatest at=\/home\/novatest\/shop/.test(s); }, null, { timeout: 15000 }).catch(() => {});
  const termText = await page.evaluate(() => { const b = terminals[terminals.length - 1].term.buffer.active; let s = ''; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(true) + '\n'; return s; });
  ok('Terminal: a shell on the remote machine, in the folder', /who=novatest at=\/home\/novatest\/shop/.test(termText) && /^ssh 127\.0\.0\.1/.test(tTitle), `${tTitle} / ${termText.trim().split('\n').slice(-2).join(' | ')}`);

  // ---------- git ----------
  await page.evaluate(() => refreshGit());
  await page.waitForFunction(() => gitState.status && gitState.status.repo, null, { timeout: 20000 }).catch(() => {});
  const gs = await page.evaluate(() => gitState.status && { repo: gitState.status.repo, root: gitState.status.root, branch: gitState.status.branch, changes: gitState.status.changes.map((c) => `${c.status} ${c.file}`) });
  ok('Git: the remote repository, branch and the edited file', gs && gs.repo && gs.root === ROOT && gs.branch === 'main' && gs.changes.includes('M src/Shop/Program.cs'), JSON.stringify(gs));
  await page.evaluate(() => { showSide('git'); });
  await wait(300);
  await page.fill('#gitMsg', 'Edited over SSH');
  await page.evaluate(() => commit());
  await wait(1500);
  ok('Commit: a commit in the remote repository', /Edited over SSH/.test(asUser('cd ~/shop && git log -1 --format=%s')) && await page.evaluate(() => gitState.status && gitState.status.changes.length === 0));

  // ---------- the connection drops; reconnect ----------
  await page.evaluate(() => log('@@D1\n'));
  sh('pkill -TERM -u novatest -f "sshd: novatest"');
  await page.waitForFunction(() => /disconnected/.test($('#stRemote').textContent), null, { timeout: 30000 }).catch(() => {});
  ok('a dropped connection shows in the status bar and Output', /⚠ SSH: novatest@127\.0\.0\.1 \(disconnected\)/.test(await page.textContent('#stRemote')) && /The connection to 127\.0\.0\.1 closed/.test(await out('@@D1')), await page.textContent('#stRemote'));
  await page.click('#stRemote');
  await wait(200);
  await page.evaluate(() => { const it = [...document.querySelectorAll('.popup-item, .ctx-item, .menu-item')].find((x) => /Reconnect/.test(x.textContent)); if (it) it.click(); });
  await page.waitForFunction(() => /🖧 SSH/.test($('#stRemote').textContent), null, { timeout: 30000 }).catch(() => {});
  ok('Reconnect (the same key, no questions)', /🖧 SSH: novatest@127\.0\.0\.1$/.test(await page.textContent('#stRemote')) && await page.evaluate(async () => (await api.fs.readDir(state.root)).length > 0));

  // ---------- password sign-in ----------
  await page.evaluate(() => api.remote.disconnect('novatest@127.0.0.1:2222'));
  page.evaluate(() => { commands.openRemote(); });
  await page.waitForSelector('#rmDlg:not(.hidden)');
  await page.fill('#rmHost', 'novatest@127.0.0.1:2222');
  await page.dispatchEvent('#rmHost', 'change');
  await page.selectOption('#rmAuth', 'password');
  await page.fill('#rmPassword', 'wrong');
  await page.fill('#rmFolder', '~/shop/src');
  await page.click('#rmConnect');
  await page.waitForFunction(() => /✗/.test($('#rmMsg').textContent), null, { timeout: 20000 }).catch(() => {});
  ok('a wrong password: refused, the dialog stays', /✗ The server refused the password/.test(await page.textContent('#rmMsg')) && await page.evaluate(() => !$('#rmDlg').classList.contains('hidden')), await page.textContent('#rmMsg'));
  await page.fill('#rmPassword', 'n0va-pass');
  await page.check('#rmSavePw');
  await page.click('#rmConnect');
  await page.waitForFunction((r) => state.root === `${r}/src`, ROOT, { timeout: 30000 }).catch(() => {});
  ok('the right password (~ = home): opens ~/shop/src', await page.evaluate((r) => state.root === `${r}/src`, ROOT), await page.evaluate(() => state.root));
  const sec = fs.readFileSync(path.join(ud, 'ssh-secrets.json'), 'utf8');
  ok('…the password is saved encrypted, not as text', sec.includes('novatest@127.0.0.1:2222') && !sec.includes('n0va-pass'));
  const recent = await page.evaluate(() => load('recent', []));
  ok('remote folders are in Open Recent', recent[0] === `${ROOT}/src` && recent.includes(ROOT), recent.slice(0, 3).join(' | '));

  // ---------- a changed host key is refused ----------
  await page.evaluate(() => api.remote.disconnect('novatest@127.0.0.1:2222'));
  fs.writeFileSync(path.join(ud, 'ssh-known-hosts.json'), JSON.stringify({ '127.0.0.1:2222': 'SHA256:AAAAthis-is-not-the-key' }));
  page.evaluate((r) => { openFolder(r); }, ROOT);
  await page.waitForSelector('#rmKeyDlg:not(.hidden)', { timeout: 15000 }).catch(() => {});
  const warn = await page.evaluate(() => ({ title: $('#rmKeyTitle').textContent, text: $('#rmKeyText').textContent, trust: !$('#rmKeyTrust').classList.contains('hidden') }));
  ok('a changed host key: a warning, no way to just accept it', warn.title === 'Host key changed' && warn.text.includes(fp) && /has CHANGED/.test(warn.text) && !warn.trust, JSON.stringify(warn).slice(0, 200));
  await page.click('#rmKeyCancel');
  await wait(800);
  ok('…and not connected', await page.evaluate((r) => state.root === `${r}/src`, ROOT) && !(await page.evaluate(async () => (await api.remote.hosts()).connected.length)));

  await page.screenshot({ path: path.join(W, 'p34.png') });
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
  process.exit(0);
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
