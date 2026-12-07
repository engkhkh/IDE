// Phase 36: IntelliSense for remote folders — language servers on the remote machine: LSP URI mapping both ways,
// the .tar.gz the bundled servers travel in, the remote process wrapper; against a real OpenSSH server when one
// runs on 127.0.0.1:2222 (test/sshd-test.sh), else those parts are skipped
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { execFileSync } = require('child_process');
const rm = require('../main/remote');

const ROOT = 'ssh://kh@box:2222/home/kh/web';
const CP = 'file:///ssh%3A//kh%40box%3A2222'; // Monaco's Uri.file('ssh://kh@box:2222/').toString() without the last /

test('LSP messages out: client URIs and ssh:// paths become the remote machine\'s; keys too', () => {
  const { mapOut } = rm.lspMappers(ROOT, CP);
  const init = mapOut({ rootPath: ROOT, rootUri: `${CP}/home/kh/web`, workspaceFolders: [{ uri: `${CP}/home/kh/web`, name: 'web' }], processId: null });
  assert.deepStrictEqual(init, { rootPath: '/home/kh/web', rootUri: 'file:///home/kh/web', workspaceFolders: [{ uri: 'file:///home/kh/web', name: 'web' }], processId: null });
  const edit = mapOut({ changes: { [`${CP}/home/kh/web/a.ts`]: [{ newText: 'x' }] }, text: 'const s = "ssh://not/a/path"' });
  assert.deepStrictEqual(Object.keys(edit.changes), ['file:///home/kh/web/a.ts']);
  assert.strictEqual(edit.text, 'const s = "ssh://not/a/path"');
});

test('LSP messages in: every file:/// URI gets the client prefix (definitions into libraries too)', () => {
  const { mapIn } = rm.lspMappers(ROOT, CP);
  const r = mapIn({ result: [{ uri: 'file:///home/kh/web/b.ts', range: {} }, { uri: 'file:///home/kh/.nova-ide/lsp/x/node_modules/typescript/lib/lib.es5.d.ts' }], params: { changes: { 'file:///home/kh/web/a.ts': [] } }, untouched: 'https://example.com', n: 3, nil: null });
  assert.strictEqual(r.result[0].uri, `${CP}/home/kh/web/b.ts`);
  assert.strictEqual(r.result[1].uri, `${CP}/home/kh/.nova-ide/lsp/x/node_modules/typescript/lib/lib.es5.d.ts`);
  assert.deepStrictEqual(Object.keys(r.params.changes), [`${CP}/home/kh/web/a.ts`]);
  assert.strictEqual(r.untouched, 'https://example.com'); assert.strictEqual(r.n, 3); assert.strictEqual(r.nil, null);
});

test('the language servers\' .tar.gz unpacks with tar, long paths included', () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'tg36-'));
  const deep = path.join(src, 'pkg', 'a'.repeat(60), 'b'.repeat(60));
  fs.mkdirSync(deep, { recursive: true });
  fs.writeFileSync(path.join(deep, 'long-file-name.d.ts'), 'export {};\n');
  fs.writeFileSync(path.join(src, 'pkg', 'index.js'), Buffer.alloc(70000, 'x'));
  fs.writeFileSync(path.join(src, 'pkg', 'empty.txt'), '');
  const gz = rm.tarGz([{ dir: path.join(src, 'pkg'), as: 'node_modules/pkg' }]);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'tg36x-'));
  fs.writeFileSync(path.join(out, 'x.tar.gz'), gz);
  execFileSync('tar', ['xzf', 'x.tar.gz'], { cwd: out });
  assert.strictEqual(fs.readFileSync(path.join(out, 'node_modules/pkg', 'a'.repeat(60), 'b'.repeat(60), 'long-file-name.d.ts'), 'utf8'), 'export {};\n');
  assert.strictEqual(fs.statSync(path.join(out, 'node_modules/pkg/index.js')).size, 70000);
  assert.strictEqual(fs.statSync(path.join(out, 'node_modules/pkg/empty.txt')).size, 0);
});

test('a remote program runs in a login shell in its own process group', () => {
  const c = rm.groupCommand("node '/x/cli.mjs' --stdio");
  assert.match(c, /^if setsid -w true/);
  assert.ok(c.includes('@@NOVAPID') && c.includes('-lc'));
});

const sshUp = () => new Promise((resolve) => { const s = net.connect(2222, '127.0.0.1'); s.on('connect', () => { s.end(); resolve(true); }); s.on('error', () => resolve(false)); });
test('against a real OpenSSH server: a remote process with stdin / stdout, kill, which, node', async (t) => {
  if (!(await sshUp()) || !fs.existsSync('/tmp/nova-sshd/id_ed25519')) { t.skip('no test sshd'); return; }
  rm.init({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'rm36-')) });
  const fp = execFileSync('ssh-keygen', ['-lf', '/tmp/nova-sshd/host_ed25519.pub']).toString().split(' ')[1];
  await rm.trustHost('127.0.0.1', 2222, fp);
  const ok = await rm.connect({ host: '127.0.0.1', port: 2222, user: 'novatest', identityFile: '/tmp/nova-sshd/id_ed25519', useAgent: false });
  assert.ok(ok.ok, JSON.stringify(ok));
  const root = `ssh://novatest@127.0.0.1:2222${ok.home}`;
  try {
    const p = rm.spawnProcess(root, 'cat');
    p.stdin.write('hello\n'); // queued before the channel opens
    const got = await new Promise((resolve) => { let d = ''; p.stdout.on('data', (x) => { d += x; if (d.includes('hello')) resolve(d); }); setTimeout(() => resolve(d), 8000); });
    assert.strictEqual(got, 'hello\n');
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(p.pid > 0);
    const exited = new Promise((resolve) => p.on('exit', resolve));
    p.kill();
    await exited;
    assert.strictEqual(await rm.whichRemote(root, 'definitely-not-a-program-nova'), null);
    assert.match(await rm.whichRemote(root, 'sh'), /\/sh$/);
    const v = await rm.nodeVersion(root);
    assert.ok(v && v.major >= 18, JSON.stringify(v));
  } finally { rm.dispose(); }
});
