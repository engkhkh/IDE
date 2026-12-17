// Phase 37: debugging Node.js and Python programs in remote (SSH) folders — js-debug copied to the remote machine
// once and reached through an SSH stream, debugpy run there (the folder's .venv first, installed there on request);
// against a real OpenSSH server (test/sshd-test.sh): breakpoints, locals as the remote user, Step Into another remote
// file, output, end of the program, Stop ends everything there, no second copy, Diagnostic Tools
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c, cwd) => { try { return execSync(c, { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `${e.stdout || ''}${e.stderr || ''}`; } };
const asUser = (c) => sh(`su - novatest -c ${JSON.stringify(c)}`);
const remoteProcs = () => sh('pgrep -u novatest -af "[d]apDebugServer|[d]ebugpy|[a]pp\\.js|[s]erver\\.js|[m]ain\\.py"').trim();

(async () => {
  const SSHD = '/tmp/nova-sshd';
  const fp = sh(`bash ${APP}/test/sshd-test.sh ${SSHD} 2222`).trim().split('\n').pop();
  asUser('pkill -f "[d]apDebugServer|[d]ebugpy" ; rm -rf ~/rdbg ~/nodbg ~/.nova-ide/js-debug-* ~/wheels ~/.config/pip && mkdir -p ~/rdbg ~/nodbg ~/wheels ~/.config/pip');
  const R = '/home/novatest/rdbg', N = '/home/novatest/nodbg';
  fs.writeFileSync(`${R}/app.js`, "const { square } = require('./lib');\nconst person = { name: 'Ada', host: require('os').userInfo().username };\nlet total = 0;\nfor (let i = 1; i <= 4; i++) {\n  total += i;\n}\nconst sq = square(total);\nconsole.log(`Total: ${total} squared ${sq} by ${person.host}`);\n");
  fs.writeFileSync(`${R}/lib.js`, 'function square(x) {\n  return x * x;\n}\nmodule.exports = { square };\n');
  fs.writeFileSync(`${R}/server.js`, "let n = 0;\nsetInterval(() => console.log(`tick ${++n}`), 400);\n");
  fs.writeFileSync(`${R}/main.py`, 'import getpass\nfrom helper import square\n\ntotal = 0\nfor i in range(1, 5):\n    total += i\nsq = square(total)\nprint(f"Total: {total} squared {sq} by {getpass.getuser()}")\n');
  fs.writeFileSync(`${R}/helper.py`, 'def square(x):\n    return x * x\n');
  fs.writeFileSync(`${N}/main.py`, 'import sys\nvalue = 21 * 2\nprint(f"answer {value} from {sys.prefix}")\n');
  // the remote user has no network here: pip installs debugpy from a wheel folder (as a company mirror would)
  for (const f of fs.readdirSync('/tmp/nova-wheels')) fs.copyFileSync(`/tmp/nova-wheels/${f}`, `/home/novatest/wheels/${f}`);
  fs.writeFileSync('/home/novatest/.config/pip/pip.conf', '[global]\nno-index = true\nfind-links = /home/novatest/wheels\n');
  sh('chown -R novatest:novatest /home/novatest/rdbg /home/novatest/nodbg /home/novatest/wheels /home/novatest/.config');
  asUser('cd ~/nodbg && python3 -m venv .venv');
  const ROOT = 'ssh://novatest@127.0.0.1:2222/home/novatest/rdbg';
  const NROOT = 'ssh://novatest@127.0.0.1:2222/home/novatest/nodbg';
  const P = (rel) => `${ROOT}/${rel}`;

  const ud = path.join(W, 'ud37-' + Date.now());
  fs.mkdirSync(path.join(ud, 'debuggers'), { recursive: true });
  // Nova's own js-debug (downloaded once on a PC): the one copied to the remote machine
  sh(`cp -r ${fs.existsSync(path.join(W, 'dbgtools', 'js-debug')) ? path.join(W, 'dbgtools', 'js-debug') : '/tmp/dbgtools/js-debug'} ${path.join(ud, 'debuggers')}/`);
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  fs.writeFileSync(path.join(ud, 'ssh-known-hosts.json'), JSON.stringify({ '127.0.0.1:2222': fp }));
  fs.writeFileSync(path.join(ud, 'ssh-hosts.json'), JSON.stringify({ 'novatest@127.0.0.1:2222': { host: '127.0.0.1', port: 2222, user: 'novatest', identityFile: `${SSHD}/id_ed25519`, last: Date.now() } }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1', SSH_AUTH_SOCK: '' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.__confirms = []; window.__confirmAnswer = true; window.confirm = (m) => { window.__confirms.push(m); return window.__confirmAnswer; }; });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);
  const imm = async (expr) => { await page.fill('#immediateInput', expr); await page.press('#immediateInput', 'Enter'); await wait(1200); return page.$eval('#immediateLog', (e) => e.innerText.trim().split('\n').slice(-1)[0]); };
  const frame = () => page.evaluate(() => { const f = DBG.frames[DBG.frameIndex]; return f ? { line: f.line, path: f.source && f.source.path, name: f.name } : null; });
  const stoppedAt = (line) => page.waitForFunction((l) => DBG.stopped && DBG.frames[0] && DBG.frames[0].line === l, line, { timeout: 90000 }).catch(() => {});

  await page.evaluate((r) => openFolder(r), ROOT);
  await page.waitForFunction((r) => state.root === r, ROOT, { timeout: 30000 }).catch(() => {});

  // ---------- Node.js ----------
  await page.evaluate((p) => openFile(p), P('app.js'));
  await page.evaluate((p) => toggleBreakpoint(p, 7), P('app.js'));
  await page.evaluate(() => log('@@N1\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await stoppedAt(7);
  await wait(800);
  let o = await out('@@N1');
  ok('Node: js-debug is copied to the remote machine the first time', /Debugging on 127\.0\.0\.1: the Node\.js \(js-debug\) debugger runs there/.test(o) && /Copying the Node\.js debugger \(js-debug [\d.]+\) to \/home\/novatest\/\.nova-ide\/js-debug-[\d.]+ on 127\.0\.0\.1/.test(o) && /Debugger copied \([\d.]+ MB/.test(o) && fs.readdirSync('/home/novatest/.nova-ide').some((d) => /^js-debug-/.test(d)), (o.match(/[^\n]*(Debugging on|Copying|copied)[^\n]*/g) || [o.slice(0, 300)]).join(' / '));
  ok('…and runs there, with the program, as the remote user', /dapDebugServer\.js/.test(sh('pgrep -u novatest -af "[d]apDebugServer"')) && /app\.js/.test(sh('pgrep -u novatest -af "[a]pp\\.js"')), remoteProcs().replace(/\n/g, ' | ').slice(0, 300));
  let fr = await frame();
  ok('the breakpoint set on the ssh:// file stops the remote program (line 7)', fr && fr.line === 7 && fr.path === P('app.js'), JSON.stringify(fr));
  await page.evaluate(() => commands.showImmediate());
  ok('locals there: total = 10, person.host = novatest', /\b10\b/.test(await imm('total')) && /novatest/.test(await imm('person.host')));
  await page.evaluate(() => commands.debugStepInto());
  await page.waitForFunction((p) => DBG.stopped && DBG.frames[0] && DBG.frames[0].source && DBG.frames[0].source.path === p, P('lib.js'), { timeout: 20000 }).catch(() => {});
  await page.waitForFunction((p) => state.active && state.active.path === p, P('lib.js'), { timeout: 10000 }).catch(() => {});
  fr = await frame();
  ok('Step Into opens the other remote file (lib.js, line 2)', fr && fr.path === P('lib.js') && fr.line === 2 && await page.evaluate((p) => state.active && state.active.path === p, P('lib.js')), JSON.stringify(fr));
  ok('call stack: square <- the main script', await page.evaluate(() => DBG.frames.length >= 2 && /square/.test(DBG.frames[0].name)), await page.evaluate(() => DBG.frames.slice(0, 3).map((f) => f.name).join(' < ')));
  await page.evaluate(() => commands.debugStart());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000 }).catch(() => {});
  await wait(1500);
  o = await out('@@N1');
  ok('Continue: the program prints and ends; the debug session ends', /Total: 10 squared 100 by novatest/.test(o) && await page.evaluate(() => !DBG.root), (o.match(/Total:[^\n]*/) || ['(no output)'])[0]);
  ok('nothing is left running there', !/dapDebugServer|app\.js/.test(remoteProcs()), remoteProcs());
  await page.evaluate((p) => toggleBreakpoint(p, 7), P('app.js'));

  // ---------- Stop (Shift+F5) ends the program and the debugger there ----------
  await page.evaluate((p) => openFile(p), P('server.js'));
  await page.evaluate(() => log('@@N2\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await page.waitForFunction(() => /tick 2/.test($('#panel-output').textContent.split('@@N2').pop()), null, { timeout: 60000 }).catch(() => {});
  o = await out('@@N2');
  ok('second Node run: no copy, the program runs there', /tick 2/.test(o) && !/Copying the Node\.js debugger/.test(o), (o.match(/tick \d+/g) || []).slice(-1)[0]);
  await page.waitForFunction(() => DG.s && DG.s.samples.some((x) => x.remote && x.mem > 0), null, { timeout: 20000 }).catch(() => {});
  const dg = await page.evaluate(() => { const l = DG.s && DG.s.samples.filter((x) => x.remote); const x = l && l[l.length - 1]; return x ? { mem: x.mem, procs: x.procs, node: DG.s.extra && DG.s.extra.node } : null; });
  ok('Diagnostic Tools: the remote Node program\'s memory (ps over SSH)', dg && dg.mem > 5 * 1024 * 1024, JSON.stringify(dg));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000 }).catch(() => {});
  await wait(3500);
  ok('Shift+F5 ends the remote program and js-debug there', await page.evaluate(() => !DBG.root) && !/dapDebugServer|server\.js/.test(remoteProcs()), remoteProcs());

  // ---------- Python ----------
  await page.evaluate((p) => openFile(p), P('main.py'));
  await page.evaluate((p) => toggleBreakpoint(p, 7), P('main.py'));
  await page.evaluate(() => log('@@P1\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await stoppedAt(7);
  await wait(800);
  o = await out('@@P1');
  fr = await frame();
  ok('Python: debugpy runs there; the breakpoint stops the remote program (line 7)', /Python \(debugpy\) debugger runs there/.test(o) && fr && fr.line === 7 && fr.path === P('main.py') && /debugpy/.test(sh('pgrep -u novatest -af "[d]ebugpy"')), `${JSON.stringify(fr)} ${sh('pgrep -u novatest -af "[d]ebugpy"').split('\n')[0].slice(0, 120)}`);
  ok('locals there: total = 10, getpass.getuser() = novatest', /\b10\b/.test(await imm('total')) && /novatest/.test(await imm('getpass.getuser()')));
  await page.evaluate(() => commands.debugStepInto());
  await page.waitForFunction((p) => DBG.stopped && DBG.frames[0] && DBG.frames[0].source && DBG.frames[0].source.path === p, P('helper.py'), { timeout: 20000 }).catch(() => {});
  await page.waitForFunction((p) => state.active && state.active.path === p, P('helper.py'), { timeout: 10000 }).catch(() => {});
  fr = await frame();
  ok('Step Into opens the other remote file (helper.py, line 2)', fr && fr.path === P('helper.py') && fr.line === 2 && await page.evaluate((p) => state.active && state.active.path === p, P('helper.py')), JSON.stringify(fr));
  await page.evaluate(() => commands.debugStart());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000 }).catch(() => {});
  await wait(1500);
  o = await out('@@P1');
  ok('Continue: the Python program prints and ends', /Total: 10 squared 100 by novatest/.test(o) && await page.evaluate(() => !DBG.root), (o.match(/Total:[^\n]*/) || ['(no output)'])[0]);
  ok('nothing is left running there', !/debugpy|main\.py/.test(remoteProcs()), remoteProcs());

  // ---------- a folder with a .venv that has no debugpy: Nova offers to install it there ----------
  await page.evaluate((r) => openFolder(r), NROOT);
  await page.waitForFunction((r) => state.root === r, NROOT, { timeout: 30000 }).catch(() => {});
  await page.evaluate((p) => openFile(p), `${NROOT}/main.py`);
  await page.evaluate(() => { window.__confirms = []; window.__confirmAnswer = false; log('@@P2\n'); });
  await page.evaluate(() => { commands.debugStart(); });
  await page.waitForFunction(() => window.__confirms.length > 0, null, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => !DBG.starting, null, { timeout: 10000 }).catch(() => {});
  const ask = await page.evaluate(() => window.__confirms[0] || '');
  ok('the folder\'s .venv is used; debugpy missing there -> asked, with the pip command for that venv', /not installed for \/home\/novatest\/nodbg\/\.venv\/bin\/python on 127\.0\.0\.1/.test(ask) && /\/home\/novatest\/nodbg\/\.venv\/bin\/python' -m pip install --upgrade debugpy/.test(ask) && /Install it there now\?/.test(ask) && await page.evaluate(() => !DBG.root), ask.replace(/\s+/g, ' ').slice(0, 220));
  await page.evaluate(() => { window.__confirms = []; window.__confirmAnswer = true; log('@@P3\n'); });
  await page.evaluate(() => { commands.debugStart(); });
  await page.waitForFunction(() => /answer 42/.test($('#panel-output').textContent.split('@@P3').pop()), null, { timeout: 180000 }).catch(() => {});
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000 }).catch(() => {});
  o = await out('@@P3');
  ok('Install: pip runs there (into the venv), then the program is debugged with it', /debugpy[^\n]*installed/.test(o) && /answer 42 from \/home\/novatest\/nodbg\/\.venv/.test(o) && /debugpy/.test(asUser('~/nodbg/.venv/bin/python -m pip list 2>/dev/null')), `${(o.match(/[^\n]*(Successfully installed|installed)[^\n]*/) || [''])[0]} / ${(o.match(/answer[^\n]*/) || ['(no output)'])[0]}`);

  await page.screenshot({ path: path.join(W, 'p37.png') });
  await app.close();
  await new Promise((r) => setTimeout(r, 1500));
  ok('closing Nova leaves nothing running there', !remoteProcs(), remoteProcs());
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  process.exit(0);
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
