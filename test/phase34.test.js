// Phase 34: remote folders over SSH — ssh:// paths, ~/.ssh/config, path mapping in commands and output, the
// remote command wrapper, solutions on a remote machine; against a real OpenSSH server when one runs on
// 127.0.0.1:2222 (test/sshd-test.sh), else those parts are skipped
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const rm = require('../main/remote');
const sln = require('../main/solution');

test('ssh:// paths', () => {
  assert.deepStrictEqual(rm.parseUri('ssh://kh@box:2222/home/kh/app/'), { user: 'kh', host: 'box', port: 2222, path: '/home/kh/app', key: 'kh@box:2222', prefix: 'ssh://kh@box:2222' });
  assert.deepStrictEqual(rm.parseUri('ssh://kh@box'), { user: 'kh', host: 'box', port: 22, path: '/', key: 'kh@box:22', prefix: 'ssh://kh@box:22' });
  const v6 = rm.parseUri('ssh://a@[fe80::1]:22/srv');
  assert.strictEqual(v6.host, 'fe80::1'); assert.strictEqual(v6.key, 'a@[fe80::1]:22'); assert.strictEqual(v6.path, '/srv');
  assert.strictEqual(rm.makeUri({ user: 'k h', host: 'box', port: 22 }, '/x/'), 'ssh://k%20h@box:22/x');
  assert.strictEqual(rm.parseUri(rm.makeUri({ user: 'k h', host: 'box', port: 22 }, '/x')).user, 'k h');
  assert.strictEqual(rm.isRemote('ssh://x@y:1/'), true); assert.strictEqual(rm.isRemote('C:\\ssh'), false);
  assert.strictEqual(rm.parseUri('/local/path'), null);
});

test('~/.ssh/config hosts', () => {
  const hosts = rm.parseSshConfig(`
# comment
Host build-box bb
    HostName 10.0.0.5
    User deploy
    Port 2200
    IdentityFile ~/.ssh/deploy_key
Host *.internal
    User nobody
Host plain
  HostName=plain.example.com
Match host x
  User ignored
`);
  assert.deepStrictEqual(hosts.map((h) => h.alias), ['build-box', 'plain']);
  assert.strictEqual(hosts[0].host, '10.0.0.5'); assert.strictEqual(hosts[0].user, 'deploy'); assert.strictEqual(hosts[0].port, 2200);
  assert.strictEqual(hosts[0].identityFile, path.join(os.homedir(), '.ssh/deploy_key').replace(/\\/g, '/').replace(os.homedir().replace(/\\/g, '/'), os.homedir()));
  assert.deepStrictEqual({ ...hosts[1], identityFile: hosts[1].identityFile }, { alias: 'plain', host: 'plain.example.com', user: '', port: 22, identityFile: '' });
});

test('paths in commands and output', () => {
  assert.strictEqual(rm.toRemotePaths('dotnet build "ssh://kh@box:22/home/kh/app/App.sln" -c Debug'), 'dotnet build "/home/kh/app/App.sln" -c Debug');
  const u = rm.parseUri('ssh://kh@box:22/home/kh/app');
  const out = '/home/kh/app/Program.cs(3,5): error CS1002: ; expected [/home/kh/app/App.csproj]\n  App -> /home/kh/app/bin/Debug/net8.0/App.dll\n/home/kh/application/x unrelated\n';
  assert.strictEqual(rm.toUriPaths(out, u, '/home/kh/app'), 'ssh://kh@box:22/home/kh/app/Program.cs(3,5): error CS1002: ; expected [ssh://kh@box:22/home/kh/app/App.csproj]\n  App -> ssh://kh@box:22/home/kh/app/bin/Debug/net8.0/App.dll\n/home/kh/application/x unrelated\n');
  assert.strictEqual(rm.shq("it's"), `'it'\\''s'`);
  const w = rm.wrapCommand("/home/kh/my app", "echo 'x'");
  assert.match(w, /^if setsid -w true >\/dev\/null 2>&1; then exec setsid -w sh -c '/);
  assert.ok(w.includes('@@NOVAPID'));
});

test('solutions and projects on a remote machine keep ssh:// paths', () => {
  const text = 'Microsoft Visual Studio Solution File, Format Version 12.00\nProject("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Api", "src\\Api\\Api.csproj", "{11111111-1111-1111-1111-111111111111}"\nEndProject\n';
  const m = sln.parseSln(text, 'ssh://kh@box:22/home/kh/shop/Shop.sln');
  assert.strictEqual(m.items[0].path, 'ssh://kh@box:22/home/kh/shop/src/Api/Api.csproj');
  const p = sln.parseProject('<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><ProjectReference Include="..\\Core\\Core.csproj" /></ItemGroup></Project>', 'ssh://kh@box:22/home/kh/shop/src/Api/Api.csproj');
  assert.deepStrictEqual(p.references, ['ssh://kh@box:22/home/kh/shop/src/Core/Core.csproj']);
});

const sshUp = () => new Promise((resolve) => { const s = net.connect(2222, '127.0.0.1'); s.on('connect', () => { s.end(); resolve(true); }); s.on('error', () => resolve(false)); });
test('against a real OpenSSH server (test/sshd-test.sh /tmp/nova-sshd 2222)', async (t) => {
  if (!(await sshUp()) || !fs.existsSync('/tmp/nova-sshd/id_ed25519')) { t.skip('no test sshd on 127.0.0.1:2222'); return; }
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'rm34-'));
  rm.init({ dir: data });
  const cfg = { host: '127.0.0.1', port: 2222, user: 'novatest', identityFile: '/tmp/nova-sshd/id_ed25519', useAgent: false };
  try {
    const first = await rm.connect(cfg);
    assert.ok(first.needsHostKey && /^SHA256:/.test(first.needsHostKey.fingerprint), JSON.stringify(first));
    await rm.trustHost('127.0.0.1', 2222, 'SHA256:not-the-key');
    const changed = await rm.connect(cfg);
    assert.ok(changed.hostKeyChanged && changed.hostKeyChanged.got === first.needsHostKey.fingerprint, JSON.stringify(changed));
    await rm.trustHost('127.0.0.1', 2222, first.needsHostKey.fingerprint);
    const ok = await rm.connect(cfg);
    assert.ok(ok.ok, JSON.stringify(ok));
    const root = `ssh://novatest@127.0.0.1:2222${ok.home}/t34-${process.pid}`;
    await rm.writeFile(`${root}/a/b.txt`, 'one\nTwo two\n');
    assert.strictEqual(await rm.readFile(`${root}/a/b.txt`), 'one\nTwo two\n');
    await assert.rejects(rm.createFile(`${root}/a/b.txt`));
    await rm.createFile(`${root}/c.txt`);
    await rm.rename(`${root}/c.txt`, `${root}/d.txt`);
    assert.deepStrictEqual((await rm.readDir(root)).map((e) => `${e.name}${e.isDir ? '/' : ''}`), ['a/', 'd.txt']);
    const hits = await rm.search(root, 'two', { wholeWord: true }, (q, o) => new RegExp(`\\b${q}\\b`, o.caseSensitive ? 'g' : 'gi'));
    assert.deepStrictEqual(hits.map((x) => [x.file.slice(root.length), x.line, x.col]), [['/a/b.txt', 2, 1]]);
    assert.deepStrictEqual(await rm.listAll(root), [`${root}/a/b.txt`, `${root}/d.txt`].sort());
    const run = (id, command) => new Promise((resolve) => { let out = ''; rm.run(id, { command, cwd: root }, (d) => { out += d; }, (code) => resolve({ code, out }), root); });
    const r1 = await run(101, `cat ${root}/a/b.txt; pwd; exit 4`);
    assert.strictEqual(r1.code, 4); assert.ok(r1.out.includes('Two two') && r1.out.includes(`${root}\n`), r1.out);
    const p = run(102, 'sleep 30');
    await new Promise((r) => setTimeout(r, 800));
    assert.ok(rm.killRun(102));
    const killed = await p;
    assert.notStrictEqual(killed.code, 0);
    const g = await require('../main/git').git(root, ['init', '-q']);
    assert.ok(g.ok, g.stderr);
    assert.strictEqual(await require('../main/git').repoRoot(`${root}/a`), root);
    await rm.remove(`${root}/a`);
    await assert.rejects(rm.stat(`${root}/a`));
    await rm.remove(root);
  } finally { rm.dispose(); }
  // passwords: wrong, then right and saved encrypted (base64 here: no OS key store in tests)
  const bad = await rm.connect({ host: '127.0.0.1', port: 2222, user: 'novatest', password: 'nope', useAgent: false });
  assert.ok(bad.authFailed, JSON.stringify(bad));
  const good = await rm.connect({ host: '127.0.0.1', port: 2222, user: 'novatest', password: 'n0va-pass', savePassword: true, useAgent: false });
  assert.ok(good.ok, JSON.stringify(good));
  rm.dispose();
  const again = await rm.ensure('ssh://novatest@127.0.0.1:2222/home/novatest');
  assert.ok(again.ok, 'reconnects with the saved password');
  assert.ok(!fs.readFileSync(path.join(data, 'ssh-secrets.json'), 'utf8').includes('n0va-pass'));
  rm.dispose();
  const pp = await rm.connect({ host: '127.0.0.1', port: 2222, user: 'novatest', identityFile: '/tmp/nova-sshd/id_ed25519_pp', useAgent: false });
  assert.ok(pp.needsPassphrase, JSON.stringify(pp));
  rm.dispose();
});
