// Nova IDE - Dev Containers (Phase 55), like VS Code / Visual Studio: .devcontainer/devcontainer.json (also
// .devcontainer.json and .devcontainer/<name>/devcontainer.json) — an image, a Dockerfile (build args, target) or a
// Docker Compose service; the folder mounted at /workspaces/<name>; containerEnv / remoteEnv / remoteUser,
// forwardPorts published, mounts, runArgs; onCreate / updateContent / postCreate / postStart / postAttach commands
// (initializeCommand on this machine); the containers labelled like VS Code's (devcontainer.local_folder /
// devcontainer.config_file) so either tool finds the other's; features through the Dev Containers CLI when it is
// installed. Builds, runs, terminals and the .NET debugger then run inside the container (renderer/devcontainer.js).
'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const isWin = process.platform === 'win32';
const readText = (f) => fsp.readFile(f, 'utf8').catch(() => null);
// JSON with comments and trailing commas
function parseJsonc(text) {
  const s = String(text).replace(/^\uFEFF/, '').replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str || '').replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(s);
}
async function findConfigs(root) {
  const out = [];
  const add = async (f, name) => { if (fs.existsSync(f)) { let n = name; try { n = parseJsonc(await readText(f)).name || name; } catch { /* broken: still listed */ } out.push({ file: f, name: n }); } };
  await add(path.join(root, '.devcontainer', 'devcontainer.json'), path.basename(root));
  await add(path.join(root, '.devcontainer.json'), path.basename(root));
  for (const e of await fsp.readdir(path.join(root, '.devcontainer'), { withFileTypes: true }).catch(() => [])) if (e.isDirectory()) await add(path.join(root, '.devcontainer', e.name, 'devcontainer.json'), e.name);
  return out;
}
const idOf = (root, file) => crypto.createHash('sha256').update(`${root}\n${file}`).digest('hex').slice(0, 12);
// ${localWorkspaceFolder}, ${localWorkspaceFolderBasename}, ${containerWorkspaceFolder}, ${localEnv:X[:default]}, ${devcontainerId}
function substitute(v, vars) {
  if (typeof v === 'string') {
    return v.replace(/\$\{(localWorkspaceFolder|localWorkspaceFolderBasename|containerWorkspaceFolder|containerWorkspaceFolderBasename|devcontainerId)\}/g, (m, k) => (vars[k] != null ? vars[k] : m))
      .replace(/\$\{localEnv:([\w]+)(?::([^}]*))?\}/g, (m, k, d) => (process.env[k] != null ? process.env[k] : d != null ? d : ''));
  }
  if (Array.isArray(v)) return v.map((x) => substitute(x, vars));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, substitute(x, vars)]));
  return v;
}
const posix = (p) => String(p).replace(/\\/g, '/');
// everything a container needs, from the file and the folder
function plan(config, root, file) {
  const base = path.basename(root);
  const cfgDir = path.dirname(file);
  let wf = config.workspaceFolder || `/workspaces/${base}`;
  const vars = { localWorkspaceFolder: root, localWorkspaceFolderBasename: base, devcontainerId: idOf(root, file) };
  vars.containerWorkspaceFolder = substitute(wf, vars);
  vars.containerWorkspaceFolderBasename = path.posix.basename(vars.containerWorkspaceFolder);
  const c = substitute(config, vars);
  wf = vars.containerWorkspaceFolder;
  const build = c.build || {};
  const dockerfile = c.dockerFile || c.dockerfile || build.dockerfile || build.dockerFile;
  const compose = c.dockerComposeFile;
  const mode = compose ? 'compose' : dockerfile ? 'dockerfile' : c.image ? 'image' : null;
  const ports = [...(c.forwardPorts || []), ...[].concat(c.appPort || [])].map((p) => (typeof p === 'number' ? { host: p, container: p } : /^\d+$/.test(String(p)) ? { host: +p, container: +p } : /^(\d+):(\d+)$/.test(String(p)) ? { host: +String(p).split(':')[0], container: +String(p).split(':')[1] } : null)).filter(Boolean);
  return {
    name: c.name || base, mode, root, file, id: vars.devcontainerId, workspaceFolder: wf,
    image: c.image || null,
    build: dockerfile ? { dockerfile: path.resolve(cfgDir, dockerfile), context: path.resolve(cfgDir, build.context || '.'), args: build.args || {}, target: build.target || null, options: build.options || [] } : null,
    compose: compose ? { files: [].concat(compose).map((f) => path.resolve(cfgDir, f)), service: c.service, runServices: c.runServices || null } : null,
    workspaceMount: c.workspaceMount || `type=bind,source=${root},target=${wf}${isWin ? '' : ',consistency=cached'}`,
    mounts: (c.mounts || []).map((m) => (typeof m === 'string' ? m : `type=${m.type || 'bind'},source=${m.source},target=${m.target}`)),
    runArgs: c.runArgs || [], containerEnv: c.containerEnv || {}, remoteEnv: c.remoteEnv || {},
    remoteUser: c.remoteUser || c.containerUser || null, containerUser: c.containerUser || null,
    ports, overrideCommand: c.overrideCommand !== false, shutdownAction: c.shutdownAction || (compose ? 'stopCompose' : 'stopContainer'),
    features: c.features && Object.keys(c.features).length ? c.features : null,
    lifecycle: { initializeCommand: c.initializeCommand, onCreateCommand: c.onCreateCommand, updateContentCommand: c.updateContentCommand, postCreateCommand: c.postCreateCommand, postStartCommand: c.postStartCommand, postAttachCommand: c.postAttachCommand },
    labels: { 'devcontainer.local_folder': root, 'devcontainer.config_file': file }
  };
}
// `docker run` for an image / built Dockerfile
function runArgs(p, image) {
  const a = ['run', '-d'];
  for (const [k, v] of Object.entries(p.labels)) a.push('--label', `${k}=${v}`);
  a.push('--mount', p.workspaceMount);
  for (const m of p.mounts) a.push('--mount', m);
  for (const [k, v] of Object.entries(p.containerEnv)) a.push('-e', `${k}=${v}`);
  for (const port of p.ports) a.push('-p', `127.0.0.1:${port.host}:${port.container}`);
  if (p.containerUser) a.push('-u', p.containerUser);
  a.push('-w', p.workspaceFolder, ...p.runArgs.map(String));
  if (p.overrideCommand) a.push('--entrypoint', '/bin/sh', image, '-c', 'echo Container started; trap "exit 0" TERM; while sleep 1000 & wait $!; do :; done');
  else a.push(image);
  return a;
}
// a lifecycle command: "string" → sh -c; ["exe", "arg"] → as is; { name: cmd, ... } → each (in parallel)
function lifecycleCommands(v) {
  if (!v) return [];
  if (typeof v === 'string') return [{ name: '', argv: ['/bin/sh', '-c', v] }];
  if (Array.isArray(v)) return [{ name: '', argv: v.map(String) }];
  if (typeof v === 'object') return Object.entries(v).flatMap(([n, x]) => lifecycleCommands(x).map((c) => ({ ...c, name: n })));
  return [];
}
// `docker exec` arguments for a command in the container (folder, user, remoteEnv)
function execArgs(c, { cwd, user, env = {}, tty = false, interactive = true } = {}) {
  const a = ['exec'];
  if (interactive) a.push('-i');
  if (tty) a.push('-t');
  if (cwd) a.push('-w', cwd);
  if (user) a.push('-u', user);
  for (const [k, v] of Object.entries(env)) a.push('-e', `${k}=${v}`);
  a.push(c);
  return a;
}
// one argument for this machine's shell: cmd.exe (MSVCRT rules) or sh
function hostQuote(a) {
  a = String(a);
  if (isWin) return a === '' || /[\s"&|<>^()%!]/.test(a) ? `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"` : a;
  return a === '' || /[^\w@%+=:,./-]/.test(a) ? `'${a.replace(/'/g, "'\\''")}'` : a;
}
// local paths in a command line → container paths (the folder's own paths only), and back for output
function makeMapper(root, wf) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const variants = [...new Set([root, root.replace(/\\/g, '/'), root.replace(/\//g, '\\')])].sort((a, b) => b.length - a.length);
  const toC = new RegExp(`(${variants.map(esc).join('|')})(?=[\\\\/\\s"'<>|;&),:]|$)((?:[\\\\/][^\\s"'<>|;&]*)?)`, isWin ? 'gi' : 'g');
  const toL = new RegExp(`${esc(wf)}(?=/|\\b|$)((?:/[^\\s"'<>|;:(),\\]]*)?)`, 'g');
  const lsep = root.includes('\\') ? '\\' : '/';
  return {
    toContainer: (text) => String(text).replace(toC, (m, r, rest) => `${wf}${(rest || '').replace(/\\/g, '/')}`),
    toLocal: (text) => String(text).replace(toL, (m, rest) => `${root}${(rest || '').replace(/\//g, lsep)}`)
  };
}

function docker(dockerPath, args, { onData, cwd, input, timeout = 0 } = {}) {
  return new Promise((resolve) => {
    let p;
    try { p = spawn(dockerPath, args, { cwd, windowsHide: true }); } catch (e) { resolve({ ok: false, code: -1, out: '', err: e.message }); return; }
    let out = '', err = '';
    const t = timeout ? setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, timeout) : null;
    p.stdout.on('data', (d) => { out += d; if (onData) onData(String(d)); });
    p.stderr.on('data', (d) => { err += d; if (onData) onData(String(d)); });
    p.on('error', (e) => { if (t) clearTimeout(t); resolve({ ok: false, code: -1, out, err: e.code === 'ENOENT' ? `${dockerPath} was not found: install Docker Desktop (or set dockerPath)` : e.message }); });
    p.on('close', (code) => { if (t) clearTimeout(t); resolve({ ok: code === 0, code, out, err }); });
    if (input != null) { p.stdin.end(input); }
  });
}
function hostShell(cmd, { cwd, onData } = {}) {
  return new Promise((resolve) => {
    const p = spawn(isWin ? 'cmd.exe' : '/bin/sh', isWin ? ['/d', '/s', '/c', cmd] : ['-c', cmd], { cwd, windowsHide: true });
    p.stdout.on('data', (d) => onData && onData(String(d)));
    p.stderr.on('data', (d) => onData && onData(String(d)));
    p.on('error', (e) => resolve({ ok: false, err: e.message }));
    p.on('close', (code) => resolve({ ok: code === 0, code }));
  });
}
// the Dev Containers CLI (features): `devcontainer up` prints a JSON line { outcome, containerId, remoteUser, remoteWorkspaceFolder }
function parseCliOutput(text) {
  const lines = String(text).trim().split(/\r?\n/).reverse();
  for (const l of lines) { try { const o = JSON.parse(l); if (o && o.outcome) return o; } catch { /* a log line */ } }
  return null;
}

module.exports = {
  parseJsonc, findConfigs, substitute, plan, runArgs, lifecycleCommands, execArgs, hostQuote, makeMapper, parseCliOutput, idOf,
  register({ ipcMain, send, app }) {
    const settings = async () => { try { return await require('./settings').read(); } catch { return {}; } };
    const dockerPath = async () => (await settings()).dockerPath || 'docker';
    const stateFile = () => path.join(app.getPath('userData'), 'devcontainers.json');
    const readState = async () => { try { return JSON.parse(await fsp.readFile(stateFile(), 'utf8')); } catch { return {}; } };
    const writeState = async (s) => { await fsp.mkdir(path.dirname(stateFile()), { recursive: true }); await fsp.writeFile(stateFile(), JSON.stringify(s, null, 1)); };
    const say = (text) => send('devc:log', { text });

    ipcMain.handle('devc:configs', (_e, root) => findConfigs(root));
    ipcMain.handle('devc:read', async (_e, root, file) => { try { return { plan: plan(parseJsonc(await readText(file)), root, file) }; } catch (e) { return { error: `${path.basename(file)}: ${e.message}` }; } });
    // the container of this folder + configuration (running or not)
    const findContainer = async (dk, p) => {
      if (p.mode === 'compose') {
        const r = await docker(dk, ['compose', ...p.compose.files.flatMap((f) => ['-f', f]), '-p', composeProject(p), 'ps', '-a', '-q', p.compose.service], { cwd: path.dirname(p.compose.files[0]) });
        const id = r.out.trim().split(/\s+/).filter(Boolean)[0];
        if (!id) return null;
        const st = await docker(dk, ['inspect', '-f', '{{.State.Running}}', id]);
        return { id, running: st.out.trim() === 'true' };
      }
      const r = await docker(dk, ['ps', '-a', '--filter', `label=devcontainer.local_folder=${p.root}`, '--filter', `label=devcontainer.config_file=${p.file}`, '--format', '{{.ID}} {{.State}}']);
      const line = r.out.trim().split(/\r?\n/).filter(Boolean)[0];
      if (!line) return null;
      const [id, st] = line.split(' ');
      return { id, running: st === 'running' };
    };
    const composeProject = (p) => `${path.basename(p.root).toLowerCase().replace(/[^a-z0-9]/g, '')}_devcontainer`;
    const runLifecycle = async (dk, id, p, names) => {
      for (const n of names) {
        const cmds = lifecycleCommands(p.lifecycle[n]);
        if (!cmds.length) continue;
        say(`> ${n}\n`);
        const results = await Promise.all(cmds.map((c) => docker(dk, [...execArgs(id, { cwd: p.workspaceFolder, user: p.remoteUser, env: p.remoteEnv, interactive: false }), ...c.argv], { onData: (d) => say(c.name ? d.replace(/^/gm, `[${c.name}] `) : d) })));
        const bad = results.find((r) => !r.ok);
        if (bad) return { error: `${n} failed (exit code ${bad.code})` };
      }
      return { ok: true };
    };
    ipcMain.handle('devc:find', async (_e, root, file) => {
      try { const p = plan(parseJsonc(await readText(file)), root, file); const c = await findContainer(await dockerPath(), p); return { plan: p, container: c }; } catch (e) { return { error: e.message }; }
    });
    // Reopen in Container / Rebuild: { root, file, rebuild, noCache }
    ipcMain.handle('devc:up', async (_e, { root, file, rebuild, noCache }) => {
      const dk = await dockerPath();
      let p;
      try { p = plan(parseJsonc(await readText(file)), root, file); } catch (e) { return { error: `${path.basename(file)}: ${e.message}` }; }
      if (!p.mode) return { error: `${path.basename(file)} names no image, Dockerfile or Docker Compose file` };
      const v = await docker(dk, ['version', '--format', '{{.Server.Version}}'], { timeout: 20000 });
      if (!v.ok) return { error: /not found/.test(v.err) ? v.err : `Docker is not running: ${(v.err || v.out).trim().split('\n').pop()}` };
      say(`Dev Container "${p.name}" (${p.mode}) — Docker ${v.out.trim()}\n`);
      // features: only the Dev Containers CLI installs them
      if (p.features) {
        const cli = (await settings()).devcontainerCliPath || 'devcontainer';
        const probe = await docker(cli, ['--version'], { timeout: 20000 });
        if (probe.ok) {
          say(`Features (${Object.keys(p.features).join(', ')}): using the Dev Containers CLI ${probe.out.trim()}\n`);
          const r = await docker(cli, ['up', '--workspace-folder', root, '--config', file, ...(rebuild ? ['--remove-existing-container'] : []), ...(noCache ? ['--build-no-cache'] : [])], { onData: say });
          const o = parseCliOutput(r.out);
          if (!o || o.outcome !== 'success') return { error: `devcontainer up failed${o && o.message ? `: ${o.message}` : ''}` };
          const s = await readState(); s[o.containerId] = { created: Date.now(), root, file }; await writeState(s);
          return { ok: true, container: o.containerId, workspaceFolder: o.remoteWorkspaceFolder || p.workspaceFolder, remoteUser: o.remoteUser || p.remoteUser, remoteEnv: p.remoteEnv, name: p.name, ports: p.ports, cli: true };
        }
        say(`⚠ This configuration uses features (${Object.keys(p.features).join(', ')}); they are installed by the Dev Containers CLI, which is not installed (npm install -g @devcontainers/cli). Continuing without them.\n`);
      }
      // initializeCommand runs here, before anything else
      for (const c of lifecycleCommands(p.lifecycle.initializeCommand)) {
        say('> initializeCommand (on this machine)\n');
        const r = c.argv[0] === '/bin/sh' ? await hostShell(c.argv[2], { cwd: root, onData: say }) : await docker(c.argv[0], c.argv.slice(1), { cwd: root, onData: say });
        if (!r.ok) return { error: 'initializeCommand failed' };
      }
      let existing = await findContainer(dk, p);
      if (existing && rebuild) {
        say(`Removing the container ${existing.id}\n`);
        if (p.mode === 'compose') await docker(dk, ['compose', ...p.compose.files.flatMap((f) => ['-f', f]), '-p', composeProject(p), 'down'], { cwd: path.dirname(p.compose.files[0]), onData: say });
        else await docker(dk, ['rm', '-f', existing.id]);
        existing = null;
      }
      let id, created = false;
      if (p.mode === 'compose') {
        const args = ['compose', ...p.compose.files.flatMap((f) => ['-f', f]), '-p', composeProject(p), 'up', '-d', ...(rebuild ? ['--build'] : []), ...(p.compose.runServices ? [...new Set([p.compose.service, ...p.compose.runServices])] : [])];
        say(`> docker ${args.join(' ')}\n`);
        const r = await docker(dk, args, { cwd: path.dirname(p.compose.files[0]), onData: say });
        if (!r.ok) return { error: 'docker compose up failed' };
        const c = await findContainer(dk, p);
        if (!c) return { error: `No container for the service ${p.compose.service}` };
        id = c.id;
        created = !existing;
      } else if (existing) {
        id = existing.id;
        if (!existing.running) { say(`Starting the container ${id}\n`); const r = await docker(dk, ['start', id], { onData: say }); if (!r.ok) return { error: 'docker start failed' }; }
      } else {
        let image = p.image;
        if (p.mode === 'dockerfile') {
          image = `vsc-${path.basename(root).toLowerCase().replace(/[^a-z0-9._-]/g, '')}-${p.id}`;
          const args = ['build', '-t', image, '-f', p.build.dockerfile, ...Object.entries(p.build.args).flatMap(([k, val]) => ['--build-arg', `${k}=${val}`]), ...(p.build.target ? ['--target', p.build.target] : []), ...(noCache ? ['--no-cache'] : []), ...p.build.options.map(String), p.build.context];
          say(`> docker ${args.join(' ')}\n`);
          const r = await docker(dk, args, { onData: say });
          if (!r.ok) return { error: 'docker build failed' };
        } else {
          const have = await docker(dk, ['image', 'inspect', image]);
          if (!have.ok) { say(`> docker pull ${image}\n`); const r = await docker(dk, ['pull', image], { onData: say }); if (!r.ok) return { error: `docker pull ${image} failed` }; }
        }
        const args = runArgs(p, image);
        say(`> docker ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}\n`);
        const r = await docker(dk, args, { onData: () => {} });
        if (!r.ok) return { error: `docker run failed: ${r.err.trim().split('\n').pop()}` };
        id = r.out.trim().split(/\s+/).pop().slice(0, 12);
        created = true;
      }
      const s = await readState();
      const firstTime = created || !s[id];
      if (firstTime) { s[id] = { created: Date.now(), root, file }; await writeState(s); }
      const lc = await runLifecycle(dk, id, p, [...(firstTime ? ['onCreateCommand', 'updateContentCommand', 'postCreateCommand'] : []), 'postStartCommand', 'postAttachCommand']);
      if (lc.error) say(`⚠ ${lc.error}\n`);
      say(`Connected to the container ${id} — ${p.workspaceFolder}\n`);
      return { ok: true, container: id, workspaceFolder: p.workspaceFolder, remoteUser: p.remoteUser, remoteEnv: p.remoteEnv, name: p.name, ports: p.ports, mode: p.mode, lifecycleError: lc.error || null };
    });
    // Reopen Folder Locally: stop it (shutdownAction), or leave it running
    ipcMain.handle('devc:down', async (_e, { root, file }) => {
      const dk = await dockerPath();
      let p;
      try { p = plan(parseJsonc(await readText(file)), root, file); } catch (e) { return { error: e.message }; }
      if (p.shutdownAction === 'none') return { ok: true, left: true };
      if (p.mode === 'compose') { await docker(dk, ['compose', ...p.compose.files.flatMap((f) => ['-f', f]), '-p', composeProject(p), 'stop'], { cwd: path.dirname(p.compose.files[0]) }); return { ok: true }; }
      const c = await findContainer(dk, p);
      if (c && c.running) await docker(dk, ['stop', '-t', '2', c.id]);
      return { ok: true, stopped: c ? c.id : null };
    });
    // a command line for this machine's shell that runs `command` in the container (builds, runs)
    ipcMain.handle('devc:command', async (_e, { container, cwd, user, env, command }) => {
      const dk = await dockerPath();
      return [dk, ...execArgs(container, { cwd, user, env }), '/bin/sh', '-lc', command].map(hostQuote).join(' ');
    });
    ipcMain.handle('devc:exec', async (_e, { container, cwd, user, env, argv }) => {
      const r = await docker(await dockerPath(), [...execArgs(container, { cwd, user, env, interactive: false }), ...argv], { timeout: 600000 });
      return { ok: r.ok, code: r.code, stdout: r.out, stderr: r.err };
    });
    ipcMain.handle('devc:dockerPath', () => dockerPath());
    // the Linux netcoredbg copied into the container once (/tmp/nova-debugger)
    ipcMain.handle('devc:debugger', async (_e, { container, localDebugger }) => {
      const dk = await dockerPath();
      const target = '/tmp/nova-debugger/netcoredbg';
      const has = await docker(dk, ['exec', container, 'test', '-x', target]);
      if (has.ok) return { debugger: target };
      let dir;
      try { dir = await require('./containerdebug').linuxDebuggerDir({ localDebugger, debuggersDir: path.join(app.getPath('userData'), 'debuggers'), arch: 'amd64', onLog: say }); } catch (e) { return { error: e.message }; }
      await docker(dk, ['exec', container, 'mkdir', '-p', '/tmp/nova-debugger']);
      const cp = await docker(dk, ['cp', `${dir}${path.sep}.`, `${container}:/tmp/nova-debugger`]);
      if (!cp.ok) return { error: `docker cp: ${cp.err.trim()}` };
      return { debugger: target, copied: true };
    });
  }
};
