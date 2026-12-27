// Phase 55: Dev Containers — devcontainer.json (comments, variables, image / Dockerfile / Compose), the docker run
// arguments (VS Code's labels, the workspace mount, ports, env, overrideCommand), lifecycle commands, docker exec,
// quoting for the host shell, path mapping both ways, the CLI's JSON, and — when Docker runs — up / reconnect /
// rebuild / down for an image, a Dockerfile and a Compose service.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync, execFileSync } = require('child_process');
const D = require('../main/devcontainer');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova55-'));
const w = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const dockerOk = (() => { try { return /\d/.test(execSync('docker version --format "{{.Server.Version}}"', { stdio: 'pipe' }).toString()) && /nova-test\/aspnet/.test(execSync('docker images nova-test/aspnet:8.0', { stdio: 'pipe' }).toString()); } catch { return false; } })();

test('devcontainer.json: comments, variables, the three modes', async () => {
  const root = path.join(tmp, 'shop');
  const f = w('shop/.devcontainer/devcontainer.json', `{
    // a comment
    "name": "Shop dev",
    "image": "mcr.microsoft.com/devcontainers/dotnet:1-8.0",
    "forwardPorts": [5000, "8080:80", "db:5432"],
    "containerEnv": { "FOLDER": "\${localWorkspaceFolderBasename}", "HOME_X": "\${localEnv:NOVA55_X:fallback}" },
    "remoteEnv": { "WF": "\${containerWorkspaceFolder}" },
    "remoteUser": "vscode",
    "mounts": ["source=nuget,target=/home/vscode/.nuget,type=volume", { "source": "/tmp", "target": "/host-tmp", "type": "bind" }],
    "runArgs": ["--cap-add=SYS_PTRACE"],
    "postCreateCommand": "dotnet restore",
    "postStartCommand": ["echo", "hi"],
    "postAttachCommand": { "a": "echo a", "b": ["echo", "b"] },
    "features": { "ghcr.io/devcontainers/features/node:1": {} },
  }`);
  w('shop/.devcontainer/py/devcontainer.json', '{ "name": "Python", "image": "python:3.12" }');
  const list = await D.findConfigs(root);
  assert.deepStrictEqual(list.map((c) => [path.relative(root, c.file), c.name]), [[path.join('.devcontainer', 'devcontainer.json'), 'Shop dev'], [path.join('.devcontainer', 'py', 'devcontainer.json'), 'Python']]);
  const p = D.plan(D.parseJsonc(fs.readFileSync(f, 'utf8')), root, f);
  assert.strictEqual(p.mode, 'image');
  assert.strictEqual(p.workspaceFolder, '/workspaces/shop');
  assert.deepStrictEqual(p.containerEnv, { FOLDER: 'shop', HOME_X: 'fallback' });
  assert.deepStrictEqual(p.remoteEnv, { WF: '/workspaces/shop' });
  assert.deepStrictEqual(p.ports, [{ host: 5000, container: 5000 }, { host: 8080, container: 80 }]);
  assert.deepStrictEqual(p.mounts, ['source=nuget,target=/home/vscode/.nuget,type=volume', 'type=bind,source=/tmp,target=/host-tmp']);
  assert.ok(p.features);
  assert.deepStrictEqual(p.labels, { 'devcontainer.local_folder': root, 'devcontainer.config_file': f });
  const a = D.runArgs(p, 'img');
  assert.deepStrictEqual(a.slice(0, 6), ['run', '-d', '--label', `devcontainer.local_folder=${root}`, '--label', `devcontainer.config_file=${f}`]);
  assert.ok(a.includes(`type=bind,source=${root},target=/workspaces/shop,consistency=cached`) || a.includes(`type=bind,source=${root},target=/workspaces/shop`));
  for (const x of ['127.0.0.1:5000:5000', '127.0.0.1:8080:80', 'FOLDER=shop', '--cap-add=SYS_PTRACE', '/workspaces/shop']) assert.ok(a.includes(x), x);
  assert.deepStrictEqual(a.slice(-5), ['--entrypoint', '/bin/sh', 'img', '-c', a[a.length - 1]]);
  assert.match(a[a.length - 1], /while sleep 1000/);
  assert.deepStrictEqual(D.lifecycleCommands(p.lifecycle.postCreateCommand), [{ name: '', argv: ['/bin/sh', '-c', 'dotnet restore'] }]);
  assert.deepStrictEqual(D.lifecycleCommands(p.lifecycle.postStartCommand), [{ name: '', argv: ['echo', 'hi'] }]);
  assert.deepStrictEqual(D.lifecycleCommands(p.lifecycle.postAttachCommand).map((c) => [c.name, c.argv.join(' ')]), [['a', '/bin/sh -c echo a'], ['b', 'echo b']]);
  // Dockerfile and Compose
  const fd = w('shop/.devcontainer/d2/devcontainer.json', '{ "build": { "dockerfile": "Dockerfile", "context": "..", "args": { "V": "1" }, "target": "dev" }, "workspaceFolder": "/src", "overrideCommand": false }');
  const pd = D.plan(D.parseJsonc(fs.readFileSync(fd, 'utf8')), root, fd);
  assert.deepStrictEqual([pd.mode, pd.build.dockerfile, pd.build.context, pd.build.args, pd.build.target, pd.workspaceFolder], ['dockerfile', path.join(root, '.devcontainer', 'd2', 'Dockerfile'), path.join(root, '.devcontainer'), { V: '1' }, 'dev', '/src']);
  assert.strictEqual(D.runArgs(pd, 'x').slice(-1)[0], 'x', 'overrideCommand false: the image\'s own command');
  const fc = w('shop/.devcontainer/c/devcontainer.json', '{ "dockerComposeFile": ["../../docker-compose.yml", "extra.yml"], "service": "app", "runServices": ["db"], "workspaceFolder": "/workspace" }');
  const pc = D.plan(D.parseJsonc(fs.readFileSync(fc, 'utf8')), root, fc);
  assert.deepStrictEqual([pc.mode, pc.compose.files, pc.compose.service, pc.compose.runServices, pc.shutdownAction], ['compose', [path.join(root, 'docker-compose.yml'), path.join(root, '.devcontainer', 'c', 'extra.yml')], 'app', ['db'], 'stopCompose']);
});

test('docker exec, host quoting, path mapping, the CLI output', () => {
  assert.deepStrictEqual(D.execArgs('c1', { cwd: '/workspaces/x', user: 'vscode', env: { A: '1 2' } }), ['exec', '-i', '-w', '/workspaces/x', '-u', 'vscode', '-e', 'A=1 2', 'c1']);
  assert.deepStrictEqual(D.execArgs('c1', { tty: true }), ['exec', '-i', '-t', 'c1']);
  if (process.platform !== 'win32') {
    assert.strictEqual(D.hostQuote('dotnet build "a b.csproj" && echo it\'s'), `'dotnet build "a b.csproj" && echo it'\\''s'`);
    assert.strictEqual(D.hostQuote('/workspaces/x'), '/workspaces/x');
  }
  const m = D.makeMapper('/home/me/shop', '/workspaces/shop');
  assert.strictEqual(m.toContainer('dotnet build "/home/me/shop/src/App.csproj" -o /home/me/shopping'), 'dotnet build "/workspaces/shop/src/App.csproj" -o /home/me/shopping');
  assert.strictEqual(m.toLocal('/workspaces/shop/src/Program.cs(4,5): error CS1002: ; expected [/workspaces/shop/src/App.csproj]'), '/home/me/shop/src/Program.cs(4,5): error CS1002: ; expected [/home/me/shop/src/App.csproj]');
  const mw = D.makeMapper('E:\\projects\\Shop', '/workspaces/Shop');
  assert.strictEqual(mw.toContainer('dotnet build "E:\\projects\\Shop\\src\\App.csproj" -c Debug'), 'dotnet build "/workspaces/Shop/src/App.csproj" -c Debug');
  assert.strictEqual(mw.toLocal('/workspaces/Shop/src/Program.cs:4:5: error'), 'E:\\projects\\Shop\\src\\Program.cs:4:5: error');
  assert.deepStrictEqual(D.parseCliOutput('[1 ms] log line\n{"outcome":"success","containerId":"abc","remoteUser":"vscode","remoteWorkspaceFolder":"/workspaces/x"}\n'), { outcome: 'success', containerId: 'abc', remoteUser: 'vscode', remoteWorkspaceFolder: '/workspaces/x' });
  assert.strictEqual(D.parseCliOutput('no json'), null);
});

// the IPC handlers with a stand-in ipcMain (and the real Docker)
function handlers() {
  const h = {}; const logs = [];
  const fakeApp = { getPath: () => path.join(tmp, 'userData') };
  D.register({ ipcMain: { handle: (ch, fn) => { h[ch] = (...a) => fn({}, ...a); } }, send: (ch, d) => logs.push(d.text), app: fakeApp });
  return { h, logs };
}
const sh = (c) => execSync(c, { stdio: 'pipe' }).toString().trim();

test('Docker: image mode — up, lifecycle, exec, reconnect, rebuild, down', { skip: !dockerOk && 'needs Docker and the nova-test/aspnet:8.0 image (test/container-test-image.sh)' }, async () => {
  const root = path.join(tmp, 'app1');
  const f = w('app1/.devcontainer/devcontainer.json', JSON.stringify({ name: 'App One', image: 'nova-test/aspnet:8.0', runArgs: ['-v', '/usr:/usr:ro'], containerEnv: { GREETING: 'hello' }, remoteEnv: { MODE: 'dev' }, postCreateCommand: 'echo created >> created.txt', postStartCommand: ['/bin/sh', '-c', 'echo started >> started.txt'] }));
  const { h, logs } = handlers();
  let r = await h['devc:up']({ root, file: f });
  try {
    assert.ok(r.ok, `${r.error}\n${logs.join('')}`);
    assert.strictEqual(r.workspaceFolder, '/workspaces/app1');
    const labels = sh(`docker inspect -f '{{index .Config.Labels "devcontainer.local_folder"}}|{{index .Config.Labels "devcontainer.config_file"}}' ${r.container}`);
    assert.strictEqual(labels, `${root}|${f}`);
    assert.strictEqual(fs.readFileSync(path.join(root, 'created.txt'), 'utf8'), 'created\n', 'postCreateCommand ran in the workspace');
    const e = await h['devc:exec']({ container: r.container, cwd: '/workspaces/app1', env: { MODE: 'dev' }, argv: ['/bin/sh', '-c', 'echo $GREETING $MODE $(pwd); ls'] });
    assert.match(e.stdout, /^hello dev \/workspaces\/app1\n/);
    assert.match(e.stdout, /created\.txt/);
    const cmd = await h['devc:command']({ container: r.container, cwd: '/workspaces/app1', env: {}, command: 'echo "in $(pwd)" && dotnet --list-sdks | head -1' });
    assert.match(sh(cmd), /^in \/workspaces\/app1\n8\.0\./);
    // again: the same container, postCreate not again, postStart again
    const id = r.container;
    r = await h['devc:up']({ root, file: f });
    assert.strictEqual(r.container, id);
    assert.strictEqual(fs.readFileSync(path.join(root, 'created.txt'), 'utf8'), 'created\n');
    assert.strictEqual(fs.readFileSync(path.join(root, 'started.txt'), 'utf8'), 'started\nstarted\n');
    assert.deepStrictEqual((await h['devc:find'](root, f)).container, { id, running: true });
    // down, then up starts the stopped one
    assert.ok((await h['devc:down']({ root, file: f })).ok);
    assert.strictEqual((await h['devc:find'](root, f)).container.running, false);
    r = await h['devc:up']({ root, file: f });
    assert.strictEqual(r.container, id);
    // rebuild: a new container, postCreate again
    r = await h['devc:up']({ root, file: f, rebuild: true });
    assert.notStrictEqual(r.container, id);
    assert.strictEqual(fs.readFileSync(path.join(root, 'created.txt'), 'utf8'), 'created\ncreated\n');
    // the debugger copied in once
    const dbgDir = path.join(path.dirname(require.resolve('../package.json')), '..', 'dbgtools', 'netcoredbg', 'netcoredbg');
    if (fs.existsSync(dbgDir)) {
      const d1 = await h['devc:debugger']({ container: r.container, localDebugger: dbgDir });
      assert.deepStrictEqual(d1, { debugger: '/tmp/nova-debugger/netcoredbg', copied: true });
      assert.deepStrictEqual(await h['devc:debugger']({ container: r.container, localDebugger: dbgDir }), { debugger: '/tmp/nova-debugger/netcoredbg' });
    }
  } finally { try { sh(`docker rm -f $(docker ps -aq --filter label=devcontainer.local_folder=${root}) 2>/dev/null || true`); } catch { /* */ } }
});

test('Docker: Dockerfile mode (build args) and a Compose service', { skip: !dockerOk && 'needs Docker' }, async () => {
  const root = path.join(tmp, 'app2');
  w('app2/.devcontainer/Dockerfile', 'FROM nova-test/aspnet:8.0\nARG FLAVOR=plain\nRUN echo "$FLAVOR" > /flavor.txt\n');
  const f = w('app2/.devcontainer/devcontainer.json', JSON.stringify({ build: { dockerfile: 'Dockerfile', args: { FLAVOR: 'spicy' } }, forwardPorts: [18555] }));
  const { h, logs } = handlers();
  const r = await h['devc:up']({ root, file: f });
  const cleanup = [];
  try {
    assert.ok(r.ok, `${r.error}\n${logs.join('')}`);
    cleanup.push(`docker rm -f ${r.container}`);
    assert.match(logs.join(''), /> docker build -t vsc-app2-[0-9a-f]{12} /);
    assert.strictEqual(sh(`docker exec ${r.container} cat /flavor.txt`), 'spicy');
    assert.match(sh(`docker port ${r.container}`), /18555\/tcp -> 127\.0\.0\.1:18555/);
    // compose
    const root3 = path.join(tmp, 'app3');
    w('app3/docker-compose.yml', `services:\n  app:\n    image: nova-test/aspnet:8.0\n    command: ["/bin/sh", "-c", "while sleep 1000; do :; done"]\n    volumes:\n      - ..:/workspace:cached\n`.replace('..', root3));
    const fc = w('app3/.devcontainer/devcontainer.json', JSON.stringify({ name: 'Compose', dockerComposeFile: '../docker-compose.yml', service: 'app', workspaceFolder: '/workspace', postCreateCommand: 'echo composed > composed.txt' }));
    const rc = await h['devc:up']({ root: root3, file: fc });
    cleanup.push(`docker compose -f ${path.join(root3, 'docker-compose.yml')} -p app3_devcontainer down`);
    assert.ok(rc.ok, `${rc.error}\n${logs.join('')}`);
    assert.strictEqual(fs.readFileSync(path.join(root3, 'composed.txt'), 'utf8'), 'composed\n');
    assert.ok((await h['devc:down']({ root: root3, file: fc })).ok);
    assert.strictEqual((await h['devc:find'](root3, fc)).container.running, false);
  } finally { for (const c of cleanup) { try { sh(c); } catch { /* */ } } }
});

test('a broken file and no Docker: clear messages', async () => {
  const root = path.join(tmp, 'bad');
  const f = w('bad/.devcontainer/devcontainer.json', '{ "name": ');
  const { h } = handlers();
  assert.match((await h['devc:up']({ root, file: f })).error, /devcontainer\.json: /);
  const f2 = w('bad/.devcontainer/x/devcontainer.json', '{ "name": "nothing" }');
  assert.match((await h['devc:up']({ root, file: f2 })).error, /names no image, Dockerfile or Docker Compose file/);
});

test.after(() => { try { execFileSync('docker', ['rmi', '-f', ...execSync('docker images -q "vsc-app2-*"', { stdio: 'pipe' }).toString().trim().split(/\s+/).filter(Boolean)], { stdio: 'ignore' }); } catch { /* */ } fs.rmSync(tmp, { recursive: true, force: true }); });
