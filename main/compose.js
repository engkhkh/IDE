// Nova IDE - Docker Compose debugging, like Visual Studio's docker-compose project in fast mode:
// `docker compose config --format json` gives the merged configuration (docker-compose.yml + .override.yml, .env,
// variables); every service built from a Dockerfile that sits in a .NET project folder gets a generated override
// (obj/Docker/docker-compose.nova.json: build target base, idle entrypoint, the host build output at /app, the
// Linux netcoredbg at /remote_debugger); `docker compose up -d --build` starts everything; .NET programs are then
// started with `docker exec` (one of them under the debugger, through the renderer's DAP pipe); `down` cleans up.
// Visual Studio's compose launch profiles (Properties/launchSettings.json next to the compose file,
// commandName "DockerCompose": serviceName, serviceActions, launchBrowser, launchUrl) are read too.
'use strict';

const { spawn } = require('child_process');
const path = require('path');
const fsp = require('fs/promises');
const ctd = require('./containerdebug');

const COMPOSE_FILES = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yaml', 'compose.yml'];
const running = new Map(); // project -> { dockerPath, files, cwd, procs: Set }

function run(dockerPath, args, { cwd, onData, timeoutMs = 900000 } = {}) {
  return new Promise((resolve) => {
    const p = spawn(dockerPath || 'docker', args, { cwd, windowsHide: true });
    let out = '', err = '';
    const t = setTimeout(() => { try { p.kill(); } catch {} }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; if (onData) onData(String(d)); });
    p.stderr.on('data', (d) => { err += d; if (onData) onData(String(d)); });
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: e.code === 'ENOENT' ? `${dockerPath || 'docker'} was not found: install Docker Desktop (or set dockerPath)` : e.message }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

async function find(dir) {
  for (const n of COMPOSE_FILES) { const f = path.join(dir, n); try { await fsp.access(f); return f; } catch {} }
  return null;
}
// the compose file and the override Visual Studio keeps next to it
async function filesFor(file) {
  const dir = path.dirname(file);
  const base = path.basename(file).replace(/\.ya?ml$/i, '');
  const out = [file];
  for (const ext of ['yml', 'yaml']) { const o = path.join(dir, `${base}.override.${ext}`); try { await fsp.access(o); out.push(o); break; } catch {} }
  return out;
}
const fArgs = (files) => files.flatMap((f) => ['-f', f]);
const projectName = (dir) => `${path.basename(dir).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+/, '') || 'app'}-nova`;

// launchSettings.json next to the compose file: DockerCompose profiles
async function composeProfiles(dir) {
  try {
    const text = await fsp.readFile(path.join(dir, 'Properties', 'launchSettings.json'), 'utf8');
    const j = JSON.parse(text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s || '').replace(/,(\s*[}\]])/g, '$1'));
    return Object.entries(j.profiles || {}).filter(([, p]) => p.commandName === 'DockerCompose').map(([name, p]) => ({ name, ...p }));
  } catch { return []; }
}
// "Docker Compose Launch Settings": save one DockerCompose profile, keeping the file's other profiles
// (oldName: the profile's name before a rename). The file is rewritten as plain JSON.
const ACTIONS = ['StartDebugging', 'StartWithoutDebugging', 'DoNotStart'];
function profileJson(p) {
  const out = { commandName: 'DockerCompose', commandVersion: '1.0' };
  if (p.serviceName) out.serviceName = p.serviceName;
  if (p.launchBrowser) { out.launchBrowser = true; if (p.launchUrl) out.launchUrl = p.launchUrl; }
  const sa = {};
  for (const [k, v] of Object.entries(p.serviceActions || {})) if (ACTIONS.includes(v)) sa[k] = v;
  out.serviceActions = sa;
  return out;
}
async function saveProfile(dir, profile, oldName = null) {
  if (!profile || !String(profile.name || '').trim()) return { error: 'The profile needs a name' };
  const file = path.join(dir, 'Properties', 'launchSettings.json');
  let j = {};
  try { j = JSON.parse((await fsp.readFile(file, 'utf8')).replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, q) => q || '').replace(/,(\s*[}\]])/g, '$1')); } catch (e) { if (e.code !== 'ENOENT') return { error: `launchSettings.json: ${e.message}` }; }
  const profiles = {};
  const name = String(profile.name).trim();
  let placed = false;
  for (const [k, v] of Object.entries(j.profiles || {})) {
    if (k === oldName || k === name) { if (!placed) { profiles[name] = { ...(k === (oldName || name) ? v : {}), ...profileJson(profile) }; placed = true; } continue; }
    profiles[k] = v;
  }
  if (!placed) profiles[name] = profileJson(profile);
  // keep keys we don't edit (e.g. dockerComposeProfiles), but drop launchUrl when the browser is off
  if (!profile.launchBrowser) { delete profiles[name].launchUrl; delete profiles[name].launchBrowser; }
  if (!profile.serviceName) delete profiles[name].serviceName;
  j.profiles = profiles;
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, `${JSON.stringify(j, null, 2)}\n`);
  return { ok: true, file };
}
async function deleteProfile(dir, name) {
  const file = path.join(dir, 'Properties', 'launchSettings.json');
  let j;
  try { j = JSON.parse((await fsp.readFile(file, 'utf8')).replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, q) => q || '').replace(/,(\s*[}\]])/g, '$1')); } catch (e) { return { error: e.message }; }
  if (!j.profiles || !j.profiles[name]) return { ok: false };
  delete j.profiles[name];
  await fsp.writeFile(file, `${JSON.stringify(j, null, 2)}\n`);
  return { ok: true };
}

// the merged configuration, with the .NET project behind each service
async function config(file, dockerPath = 'docker') {
  const files = await filesFor(file);
  const dir = path.dirname(file);
  const r = await run(dockerPath, ['compose', ...fArgs(files), 'config', '--format', 'json'], { cwd: dir, timeoutMs: 60000 });
  if (r.code !== 0) return { error: `docker compose config failed: ${(r.err || r.out).trim().split('\n').slice(-2).join(' ')}` };
  let j;
  try { j = JSON.parse(r.out); } catch (e) { return { error: `docker compose config: ${e.message}` }; }
  const services = [];
  for (const [name, s] of Object.entries(j.services || {})) {
    let project = null, dockerfile = null;
    if (s.build) {
      const context = path.resolve(dir, s.build.context || '.');
      dockerfile = path.resolve(context, s.build.dockerfile || 'Dockerfile');
      try { const p = (await fsp.readdir(path.dirname(dockerfile))).find((n) => /\.(cs|fs|vb)proj$/i.test(n)); if (p) project = path.join(path.dirname(dockerfile), p); } catch {}
    }
    services.push({ name, image: s.image || null, dockerfile, project, ports: (s.ports || []).map((p) => ({ target: +p.target, published: p.published ? +p.published : null })), dependsOn: Object.keys(s.depends_on || {}) });
  }
  return { file, files, dir, name: projectName(dir), services, profiles: await composeProfiles(dir) };
}
// the override for the .NET services (JSON is valid YAML for compose)
function override(services, dbgDir) {
  const out = { services: {} };
  for (const s of services) {
    out.services[s.name] = {
      build: { target: 'base' },
      entrypoint: ['tail', '-f', '/dev/null'],
      working_dir: '/app',
      volumes: [`${path.dirname(s.targetPath)}:/app`, `${dbgDir}:/remote_debugger:ro`],
      environment: { ASPNETCORE_ENVIRONMENT: 'Development', DOTNET_ENVIRONMENT: 'Development' },
      labels: { 'com.novaide.dev': '1', 'com.novaide.project': s.project || '' }
    };
  }
  return out;
}
// `docker compose ps --format json`: one JSON object per line (or an array, in some versions)
function parsePs(text) {
  const t = String(text).trim();
  if (!t) return [];
  const list = t.startsWith('[') ? JSON.parse(t) : t.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  return list.map((c) => ({ service: c.Service, id: (c.ID || '').slice(0, 12), name: c.Name, state: c.State, ports: (c.Publishers || []).filter((p) => p.PublishedPort).map((p) => ({ container: p.TargetPort, host: p.PublishedPort })).filter((p, i, a) => a.findIndex((x) => x.container === p.container) === i) }));
}

// only: the services to start (their depends_on come too); null = all of them (a profile's DoNotStart leaves some out)
async function up({ file, services, only = null, localDebugger, debuggersDir, dockerPath = 'docker', onLog = () => {} }) {
  const cfg = await config(file, dockerPath);
  if (cfg.error) return cfg;
  const info = await run(dockerPath, ['info', '--format', '{{.OSType}} {{.Architecture}}'], { timeoutMs: 30000 });
  if (info.code !== 0) return { error: `Docker isn't running: ${(info.err || info.out).trim().split('\n').pop()}` };
  const arch = /aarch64|arm64/.test(info.out) ? 'arm64' : 'amd64';
  let dbgDir;
  try { dbgDir = await ctd.linuxDebuggerDir({ localDebugger, debuggersDir, arch, onLog }); } catch (e) { return { error: e.message }; }
  const genDir = path.join(cfg.dir, 'obj', 'Docker');
  await fsp.mkdir(genDir, { recursive: true });
  const gen = path.join(genDir, 'docker-compose.nova.json');
  await fsp.writeFile(gen, JSON.stringify(override(services, dbgDir), null, 2));
  const files = [...cfg.files, gen];
  const project = cfg.name;
  const args = ['compose', '-p', project, ...fArgs(files), 'up', '-d', '--build', '--remove-orphans', ...(only && only.length ? only : [])];
  onLog(`> ${dockerPath} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}\n`);
  const r = await run(dockerPath, args, { cwd: cfg.dir, onData: onLog });
  if (r.code !== 0) { await run(dockerPath, ['compose', '-p', project, ...fArgs(files), 'down', '--remove-orphans'], { cwd: cfg.dir }); return { error: `docker compose up failed (exit code ${r.code})` }; }
  const ps = await run(dockerPath, ['compose', '-p', project, ...fArgs(files), 'ps', '--format', 'json'], { cwd: cfg.dir, timeoutMs: 60000 });
  let containers;
  try { containers = parsePs(ps.out); } catch (e) { return { error: `docker compose ps: ${e.message}` }; }
  const rec = { dockerPath, files, cwd: cfg.dir, procs: new Set() };
  running.set(project, rec);
  // the services' own output (the .NET ones only idle; their programs are started below / by the debugger)
  const nonDotnet = cfg.services.filter((s) => !services.some((x) => x.name === s.name) && containers.some((c) => c.service === s.name)).map((s) => s.name);
  if (nonDotnet.length) {
    const lp = spawn(dockerPath, ['compose', '-p', project, ...fArgs(files), 'logs', '-f', '--no-color', ...nonDotnet], { cwd: cfg.dir, windowsHide: true });
    lp.stdout.on('data', (d) => onLog(String(d)));
    lp.stderr.on('data', () => {});
    rec.procs.add(lp);
  }
  return { ok: true, project, generated: gen, containers, config: cfg };
}
// start a .NET program in its service's container (not under the debugger); its output goes to the Output window
function exec(project, container, args, onLog, prefix) {
  const rec = running.get(project);
  if (!rec) return { error: 'not running' };
  const p = spawn(rec.dockerPath, ['exec', '-i', container, ...args], { windowsHide: true });
  const fwd = (d) => onLog(String(d).replace(/^(?=.)/gm, prefix));
  p.stdout.on('data', fwd);
  p.stderr.on('data', fwd);
  rec.procs.add(p);
  p.on('close', () => rec.procs.delete(p));
  return { ok: true };
}
async function down(project, onLog = () => {}) {
  const rec = running.get(project);
  if (!rec) return { ok: false };
  running.delete(project);
  for (const p of rec.procs) { try { p.kill(); } catch {} }
  const args = ['compose', '-p', project, ...fArgs(rec.files), 'down', '--remove-orphans'];
  onLog(`> ${rec.dockerPath} ${args.join(' ')}\n`);
  const r = await run(rec.dockerPath, args, { cwd: rec.cwd, onData: onLog, timeoutMs: 120000 });
  return { ok: r.code === 0 };
}

module.exports = {
  find, filesFor, config, override, saveProfile, deleteProfile, profileJson, parsePs, projectName, composeProfiles, up, exec, down, _running: running,
  register({ ipcMain, send, app }) {
    const log = (text) => send('ctdbg:log', { text });
    ipcMain.handle('compose:find', (_e, dirs) => (async () => { for (const d of dirs || []) { const f = d && await find(d); if (f) return f; } return null; })());
    ipcMain.handle('compose:config', (_e, file, dockerPath) => config(file, dockerPath).catch((e) => ({ error: e.message })));
    ipcMain.handle('compose:up', (_e, o) => up({ ...o, debuggersDir: path.join(app.getPath('userData'), 'debuggers'), onLog: log }).catch((e) => ({ error: e.message })));
    ipcMain.handle('compose:exec', (_e, project, container, args, prefix) => exec(project, container, args, log, prefix || ''));
    ipcMain.handle('compose:saveProfile', (_e, dir, profile, oldName) => saveProfile(dir, profile, oldName).catch((e) => ({ error: e.message })));
    ipcMain.handle('compose:deleteProfile', (_e, dir, name) => deleteProfile(dir, name).catch((e) => ({ error: e.message })));
    ipcMain.handle('compose:down', (_e, project) => down(project, log));
    app.on('will-quit', () => { for (const [project, rec] of running) { for (const p of rec.procs) { try { p.kill(); } catch {} } try { spawn(rec.dockerPath, ['compose', '-p', project, ...fArgs(rec.files), 'down', '--remove-orphans'], { cwd: rec.cwd, detached: true, stdio: 'ignore' }).unref(); } catch {} } });
  }
};
