// Phase 37: debugging Node.js and Python programs in remote folders (js-debug copied there, debugpy run there)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { execFileSync, execSync } = require('child_process');
const rm = require('../main/remote');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('DAP paths: ssh:// out, remote paths back in (js-debug / debugpy messages)', () => {
  const out = rm.toRemotePaths(JSON.stringify({ program: 'ssh://kh@box:22/home/kh/app/app.js', cwd: 'ssh://kh@box:22/home/kh/app', skipFiles: ['<node_internals>/**'] }));
  assert.deepStrictEqual(JSON.parse(out), { program: '/home/kh/app/app.js', cwd: '/home/kh/app', skipFiles: ['<node_internals>/**'] });
  const msg = rm.mapPathsIn({ body: { stackFrames: [{ source: { path: '/home/kh/app/lib.js', name: 'lib.js' } }, { source: { path: 'node:internal/x', name: 'x' } }] } }, 'ssh://kh@box:22');
  assert.strictEqual(msg.body.stackFrames[0].source.path, 'ssh://kh@box:22/home/kh/app/lib.js');
  assert.strictEqual(msg.body.stackFrames[1].source.path, 'node:internal/x');
});

test('main: remote Node / Python sessions start the adapter there; js-debug child sessions reuse the parent\'s SSH stream', () => {
  const dap = src('main/dap.js');
  assert.match(dap, /if \(pipe && pipe\.ssh && pipe\.adapter\) return startRemoteAdapter\(id, rec, type, pipe\);/);
  assert.match(dap, /if \(parent\.ssh\) \{[\s\S]*?openStream\(parent\.ssh, parent\.port\)/);
  assert.match(dap, /if \(pipe && pipe\.ssh && type === 'python'\) \{[\s\S]*?remote\.runCapture\(pipe\.ssh, d\.install\.command\)/);
});

test('renderer: a remote .js / .py launch gets the remote pipe and no local heap agent; the open .js file wins over a Python project', () => {
  const d = src('renderer/debug.js');
  assert.match(d, /pipe: \{ ssh: rmRoot, adapter: true, python \}/);
  assert.match(d, /state\.settings\.nodeHeapAgent !== false && !rmRoot/);
  assert.match(d, /p\.type === 'python' && !\['js', 'mjs', 'cjs'\]\.includes\(e\)/);
  assert.match(d, /api\.dap\.install\(type, res\.remote \? pipe : undefined\)/);
  assert.match(src('renderer/diagnostics.js'), /node: type === 'pwa-node' && !remote/);
});

const sshUp = () => new Promise((resolve) => { const s = net.connect(2222, '127.0.0.1'); s.on('connect', () => { s.end(); resolve(true); }); s.on('error', () => resolve(false)); });
test('against a real OpenSSH server: Python (system / .venv / missing debugpy), js-debug copied once, a remote port as a stream', async (t) => {
  if (!(await sshUp()) || !fs.existsSync('/tmp/nova-sshd/id_ed25519')) { t.skip('no test sshd'); return; }
  rm.init({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'rm37-')) });
  const fp = execFileSync('ssh-keygen', ['-lf', '/tmp/nova-sshd/host_ed25519.pub']).toString().split(' ')[1];
  await rm.trustHost('127.0.0.1', 2222, fp);
  const ok = await rm.connect({ host: '127.0.0.1', port: 2222, user: 'novatest', identityFile: '/tmp/nova-sshd/id_ed25519', useAgent: false });
  assert.ok(ok.ok, JSON.stringify(ok));
  const home = ok.home;
  const as = (c) => execSync(`su - novatest -c ${JSON.stringify(c)}`, { encoding: 'utf8' });
  as('rm -rf ~/u37 ~/.nova-ide/test37 && mkdir -p ~/u37/plain ~/u37/withvenv && cd ~/u37/withvenv && python3 -m venv .venv');
  const plain = `ssh://novatest@127.0.0.1:2222${home}/u37/plain`;
  const venv = `ssh://novatest@127.0.0.1:2222${home}/u37/withvenv`;
  try {
    // system Python with debugpy
    assert.match(await rm.remotePython(plain), /\/python3?$/);
    const sys = await rm.debugAdapter(plain, 'python');
    assert.strictEqual(sys.kind, 'stdio');
    assert.match(sys.command, /-m debugpy\.adapter$/);
    // the folder's .venv first; no debugpy there -> the pip command for that venv (no --user)
    assert.strictEqual(await rm.remotePython(venv), `${home}/u37/withvenv/.venv/bin/python`);
    const miss = await rm.debugAdapter(venv, 'python');
    assert.ok(miss.missing, JSON.stringify(miss));
    assert.strictEqual(miss.install.command, `'${home}/u37/withvenv/.venv/bin/python' -m pip install --upgrade debugpy`);
    assert.match(miss.message, /not installed for .*\.venv\/bin\/python on 127\.0\.0\.1/);
    // a Python named in launch.json (ssh:// or ~) wins
    assert.strictEqual(await rm.remotePython(venv, `ssh://novatest@127.0.0.1:2222${home}/x/bin/python`), `${home}/x/bin/python`);
    assert.strictEqual(await rm.remotePython(venv, '~/y/python'), `${home}/y/python`);
    // a folder copied once (js-debug), then reused
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd37-'));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'dapDebugServer.js'), "console.log('Debug server listening at 127.0.0.1:1')\n");
    const logs = [];
    const a = await rm.debugAdapter(plain, 'pwa-node', { jsDebugDir: dir, jsDebugVersion: 'test37', onLog: (x) => logs.push(x) });
    assert.strictEqual(a.kind, 'server');
    assert.match(a.command, /^node '.*\/\.nova-ide\/js-debug-test37\/js-debug\/src\/dapDebugServer\.js' 0 127\.0\.0\.1$/);
    assert.ok(fs.existsSync(`${home}/.nova-ide/js-debug-test37/.complete`));
    assert.match(logs.join(''), /Copying the Node\.js debugger \(js-debug test37\)[\s\S]*Debugger copied/);
    logs.length = 0;
    await rm.debugAdapter(plain, 'pwa-node', { jsDebugDir: dir, jsDebugVersion: 'test37', onLog: (x) => logs.push(x) });
    assert.deepStrictEqual(logs, []);
    // a TCP port on the remote machine as a stream (how DAP reaches js-debug's server there)
    const srv = rm.spawnProcess(plain, `node -e "require('net').createServer((s) => s.end('hi from ' + require('os').userInfo().username)).listen(0, '127.0.0.1', function () { console.log('port ' + this.address().port) })"`);
    const port = await new Promise((resolve) => { let d = ''; srv.stdout.on('data', (x) => { d += x; const m = /port (\d+)/.exec(d); if (m) resolve(+m[1]); }); });
    const stream = await rm.openStream(plain, port);
    const got = await new Promise((resolve) => { let d = ''; stream.on('data', (x) => { d += x; }); stream.on('close', () => resolve(d)); stream.on('end', () => resolve(d)); });
    assert.strictEqual(got, 'hi from novatest');
    srv.kill();
  } finally {
    as('rm -rf ~/u37 ~/.nova-ide/js-debug-test37');
    rm.dispose();
  }
});
