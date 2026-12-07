// Nova IDE - debug a .NET project in a container, like Visual Studio's "Container (Dockerfile)" launch profile in
// fast mode: the project is built on this machine; the Dockerfile's `base` stage (the runtime image) is built and
// started as a development container that only idles (`tail -f /dev/null`) with the build output mounted at /app
// and the Linux netcoredbg mounted at /remote_debugger; the debugger then runs inside it through
// `docker exec -i <container> /remote_debugger/netcoredbg --interpreter=vscode` (DAP over the exec's stdio).
// The PDBs carry this machine's source paths, so breakpoints need no path mapping.
'use strict';

const { spawn, execFile } = require('child_process');
const path = require('path');
const fsp = require('fs/promises');

function dockerRun(dockerPath, args, { onData, timeoutMs = 600000 } = {}) {
  return new Promise((resolve) => {
    const p = spawn(dockerPath || 'docker', args, { windowsHide: true });
    let out = '', err = '';
    const t = setTimeout(() => { try { p.kill(); } catch {} }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; if (onData) onData(String(d)); });
    p.stderr.on('data', (d) => { err += d; if (onData) onData(String(d)); });
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: e.code === 'ENOENT' ? `${dockerPath || 'docker'} was not found: install Docker Desktop (or set dockerPath)` : e.message }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

// Dockerfile: stages (FROM image [AS name]) and EXPOSEd ports
function parseDockerfile(text) {
  const stages = [], expose = [];
  const lines = String(text).replace(/\\\r?\n/g, ' ').split(/\r?\n/);
  for (const l of lines) {
    const f = l.match(/^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i);
    if (f) { stages.push({ image: f[1], name: f[2] ? f[2].toLowerCase() : null }); continue; }
    const e = l.match(/^\s*EXPOSE\s+(.+)$/i);
    if (e && stages.length && (stages.length === 1 || stages[stages.length - 1].name === 'base')) for (const p of e[1].trim().split(/\s+/)) { const n = parseInt(p, 10); if (n && !expose.includes(n)) expose.push(n); }
  }
  return { stages, expose };
}
// csproj: <DockerfileFile>, <DockerfileContext>, <DockerfileTag>, <ContainerDevelopmentMode> (Fast / Regular)
function dockerProps(csprojText) {
  const get = (n) => { const m = String(csprojText).match(new RegExp(`<${n}>([^<]*)</${n}>`, 'i')); return m ? m[1].trim() : ''; };
  return { file: get('DockerfileFile'), context: get('DockerfileContext'), tag: get('DockerfileTag'), mode: get('ContainerDevelopmentMode') };
}
const containerName = (proj) => `${proj.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^[^a-z0-9]+/, '')}-nova-dev`;
// "8080/tcp -> 0.0.0.0:32768" (docker port) -> [{ container: 8080, host: 32768 }]
function parsePorts(text) {
  const out = [];
  for (const m of String(text).matchAll(/^(\d+)\/tcp -> (?:0\.0\.0\.0|\[::\]|[\d.]+):(\d+)$/gm)) if (!out.some((x) => x.container === +m[1])) out.push({ container: +m[1], host: +m[2] });
  return out;
}

// The netcoredbg to mount: on Linux x64 the one Nova already uses; elsewhere a Linux build of it (downloaded once)
async function linuxDebuggerDir({ localDebugger, debuggersDir, arch = 'amd64', onLog }) {
  if (process.platform === 'linux' && localDebugger && ((arch === 'amd64' && process.arch === 'x64') || (arch === 'arm64' && process.arch === 'arm64'))) return path.dirname(localDebugger);
  const dir = path.join(debuggersDir, `netcoredbg-linux-${arch}`);
  try { await fsp.access(path.join(dir, 'netcoredbg', 'netcoredbg')); return path.join(dir, 'netcoredbg'); } catch {}
  const url = `https://github.com/Samsung/netcoredbg/releases/latest/download/netcoredbg-linux-${arch}.tar.gz`;
  if (onLog) onLog(`Downloading the Linux debugger for containers (${url})...\n`);
  // a time limit: a blocked or very slow network would otherwise leave F5 waiting forever
  const res = await fetch(url, { signal: AbortSignal.timeout(180000) }).catch((e) => { throw new Error(`could not download the Linux debugger from GitHub (${e.name === 'TimeoutError' ? 'no answer in 3 minutes' : e.message}). Download netcoredbg-linux-${arch}.tar.gz yourself and unpack it into ${dir}`); });
  if (!res.ok) throw new Error(`could not download the Linux debugger: HTTP ${res.status}`);
  await fsp.mkdir(dir, { recursive: true });
  const tgz = path.join(dir, 'netcoredbg.tar.gz');
  await fsp.writeFile(tgz, Buffer.from(await res.arrayBuffer()));
  await new Promise((resolve, reject) => execFile('tar', ['-xzf', tgz, '-C', dir], (e) => (e ? reject(new Error(`tar: ${e.message}`)) : resolve())));
  await fsp.unlink(tgz).catch(() => {});
  return path.join(dir, 'netcoredbg');
}

// build the base image, start the development container; returns what the debugger needs
async function prepare({ csproj, targetPath, profile = {}, dockerPath = 'docker', localDebugger, debuggersDir, onLog = () => {} }) {
  const projDir = path.dirname(csproj);
  const projName = path.basename(csproj).replace(/\.\w+proj$/i, '');
  const props = dockerProps(await fsp.readFile(csproj, 'utf8').catch(() => ''));
  const dockerfile = path.resolve(projDir, props.file || 'Dockerfile');
  let text;
  try { text = await fsp.readFile(dockerfile, 'utf8'); } catch { return { error: `No Dockerfile at ${dockerfile} (Add > Docker Support in Visual Studio makes one; or set <DockerfileFile> in the project)` }; }
  const df = parseDockerfile(text);
  if (!df.stages.length) return { error: `${path.basename(dockerfile)} has no FROM line` };
  const info = await dockerRun(dockerPath, ['info', '--format', '{{.OSType}} {{.Architecture}}'], { timeoutMs: 30000 });
  if (info.code !== 0) return { error: `Docker isn't running: ${(info.err || info.out).trim().split('\n').pop()}` };
  const [osType, archRaw] = info.out.trim().split(/\s+/);
  if (osType && osType !== 'linux') return { error: `Docker runs ${osType} containers: switch Docker Desktop to Linux containers` };
  const arch = /aarch64|arm64/.test(archRaw || '') ? 'arm64' : 'amd64';
  let image;
  const base = df.stages.find((s) => s.name === 'base');
  if (base) {
    image = props.tag || `${projName.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-')}:dev`;
    const context = path.resolve(projDir, props.context || '.');
    onLog(`> ${dockerPath} build -f "${dockerfile}" --target base -t ${image} "${context}"\n`);
    const b = await dockerRun(dockerPath, ['build', '-f', dockerfile, '--target', 'base', '-t', image, context], { onData: onLog });
    if (b.code !== 0) return { error: `docker build failed (exit code ${b.code})` };
  } else {
    image = df.stages[0].image;
    onLog(`${path.basename(dockerfile)} has no "base" stage: using ${image} as it is\n`);
  }
  let dbgDir;
  try { dbgDir = await linuxDebuggerDir({ localDebugger, debuggersDir, arch, onLog }); } catch (e) { return { error: e.message }; }
  const name = containerName(projName);
  await dockerRun(dockerPath, ['rm', '-f', name], { timeoutMs: 60000 });
  const env = { ASPNETCORE_ENVIRONMENT: 'Development', DOTNET_ENVIRONMENT: 'Development', ...(profile.environmentVariables || {}) };
  if (profile.useSSL === false || !profile.useSSL) delete env.ASPNETCORE_HTTPS_PORTS;
  const outDir = path.dirname(targetPath);
  const ports = [];
  // fixed host ports from the profile (httpPort / sslPort), the rest published at random
  const httpIn = +(env.ASPNETCORE_HTTP_PORTS || '').split(/[;,]/)[0] || df.expose[0] || 8080;
  if (profile.httpPort) ports.push('-p', `${profile.httpPort}:${httpIn}`);
  if (profile.publishAllPorts !== false) ports.push('-P');
  const args = ['run', '-d', '--name', name, '--label', 'com.novaide.dev=1', '--label', `com.novaide.project=${csproj}`,
    '-v', `${outDir}:/app`, '-v', `${dbgDir}:/remote_debugger:ro`, '-w', '/app', ...ports,
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    ...(profile.containerRunArguments ? String(profile.containerRunArguments).match(/"[^"]*"|\S+/g).map((x) => x.replace(/^"|"$/g, '')) : []),
    '--entrypoint', 'tail', image, '-f', '/dev/null'];
  onLog(`> ${dockerPath} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}\n`);
  const r = await dockerRun(dockerPath, args, { timeoutMs: 120000 });
  if (r.code !== 0) return { error: `docker run failed: ${(r.err || r.out).trim().split('\n').pop()}` };
  const p = await dockerRun(dockerPath, ['port', name], { timeoutMs: 30000 });
  const mapped = parsePorts(p.out);
  const http = mapped.find((m) => m.container === httpIn) || mapped[0] || null;
  return { ok: true, container: name, image, containerId: r.out.trim().slice(0, 12), ports: mapped, httpPort: http ? http.host : null, program: `/app/${path.basename(targetPath)}`, debugger: '/remote_debugger/netcoredbg', arch };
}
// "{Scheme}://{ServiceHost}:{ServicePort}/swagger" -> http://localhost:32768/swagger
function browserUrl(profile, hostPort) {
  if (!profile.launchBrowser || !hostPort) return null;
  const lu = profile.launchUrl || '{Scheme}://{ServiceHost}:{ServicePort}';
  const u = /\{Scheme\}|\{ServiceHost\}|\{ServicePort\}/.test(lu) ? lu : `{Scheme}://{ServiceHost}:{ServicePort}/${lu.replace(/^\//, '')}`;
  return u.replace(/\{Scheme\}/g, 'http').replace(/\{ServiceHost\}/g, 'localhost').replace(/\{ServicePort\}/g, String(hostPort));
}
async function stop(name, dockerPath = 'docker') { const r = await dockerRun(dockerPath, ['rm', '-f', name], { timeoutMs: 60000 }); return { ok: r.code === 0 }; }

module.exports = {
  parseDockerfile, dockerProps, containerName, parsePorts, browserUrl, prepare, stop, linuxDebuggerDir,
  register({ ipcMain, send, app }) {
    const started = new Set();
    ipcMain.handle('ctdbg:prepare', async (_e, o) => {
      const r = await prepare({ ...o, debuggersDir: path.join(app.getPath('userData'), 'debuggers'), onLog: (text) => send('ctdbg:log', { text }) }).catch((e) => ({ error: e.message }));
      if (r.ok) started.add(`${o.dockerPath || 'docker'}\n${r.container}`);
      return r;
    });
    ipcMain.handle('ctdbg:stop', (_e, name, dockerPath) => { started.delete(`${dockerPath || 'docker'}\n${name}`); return stop(name, dockerPath); });
    ipcMain.handle('ctdbg:browserUrl', (_e, profile, port) => browserUrl(profile || {}, port));
    app.on('will-quit', () => { for (const k of started) { const [d, n] = k.split('\n'); try { spawn(d, ['rm', '-f', n], { detached: true, stdio: 'ignore' }).unref(); } catch {} } });
  }
};
