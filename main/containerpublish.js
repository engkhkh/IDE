// Nova IDE - Publish to a container registry, like Visual Studio's Publish > Docker Container Registry
// (Docker Hub, Azure Container Registry, GitHub, any registry) or to the local Docker only:
// - .NET SDK container build (no Dockerfile): `dotnet publish -t:PublishContainer` with ContainerRepository,
//   ContainerImageTags, ContainerRegistry, ContainerBaseImage; registry credentials through the SDK's
//   SDK_CONTAINER_REGISTRY_UNAME / _PWORD environment variables (nothing written to the Docker config)
// - Dockerfile: `docker login --password-stdin` (when there is a user), `docker build -t <ref>…`, `docker push`
// The password is kept like the Azure ones (encrypted, per .pubxml), never in the profile.
'use strict';

const { spawn } = require('child_process');
const path = require('path');
const fsp = require('fs/promises');
const ctd = require('./containerdebug');

// "https://index.docker.io/v1/" -> "docker.io"; "https://myacr.azurecr.io/" -> "myacr.azurecr.io"; "" -> "" (local Docker)
function normRegistry(s) {
  let r = String(s || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  if (/^(index\.|registry-1\.)?docker\.io$/.test(r) || r === 'hub.docker.com') r = 'docker.io';
  return r;
}
const TAG_RE = /^[\w][\w.-]{0,127}$/;
const REPO_RE = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*$/;
function splitTags(s) { return [...new Set(String(s || '').split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean))]; }
// a default image name from the project: "My.Web Api" -> "my.web-api"
function repoFromProject(csproj) { return path.basename(String(csproj)).replace(/\.\w+proj$/i, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '') || 'app'; }
function validate({ registry, repository, tags, user }) {
  const reg = normRegistry(registry);
  if (!REPO_RE.test(repository || '')) return `The repository "${repository}" isn't a valid image name: lowercase letters, digits, . _ - and / only`;
  const t = splitTags(tags);
  if (!t.length) return 'Give at least one tag (for example latest)';
  const bad = t.find((x) => !TAG_RE.test(x));
  if (bad) return `The tag "${bad}" isn't valid: letters, digits, _ . - (up to 128)`;
  if (reg === 'docker.io' && !repository.includes('/')) return `Docker Hub images are named <user>/<name>: try ${user ? `${user.toLowerCase()}/` : '<user>/'}${repository}`;
  return null;
}
function refs({ registry, repository, tags }) {
  const reg = normRegistry(registry);
  return splitTags(tags).map((t) => `${reg ? `${reg}/` : ''}${repository}:${t}`);
}
// one tag: ContainerImageTag; several: ContainerImageTags with the list in literal quotes (as the SDK docs say:
// MSBuild would split an unquoted -p value at ";", and %3B reaches the SDK still joined but is rejected)
function tagArg(tags) { const t = splitTags(tags); return t.length === 1 ? `-p:ContainerImageTag=${t[0]}` : `-p:ContainerImageTags="${t.join(';')}"`; }
function sdkArgs({ csproj, configuration = 'Release', framework, runtime, registry, repository, tags, baseImage }) {
  const reg = normRegistry(registry);
  return ['publish', csproj, '-t:PublishContainer', '-c', configuration,
    ...(framework ? ['-f', framework] : []), ...(runtime ? ['-r', runtime] : []),
    `-p:ContainerRepository=${repository}`, tagArg(tags),
    ...(reg ? [`-p:ContainerRegistry=${reg}`] : []), ...(baseImage ? [`-p:ContainerBaseImage=${baseImage}`] : [])];
}
// where the project's Dockerfile is (<DockerfileFile>, default next to the project) and the build context
async function dockerfileFor(csproj) {
  const dir = path.dirname(csproj);
  const props = ctd.dockerProps(await fsp.readFile(csproj, 'utf8').catch(() => ''));
  const file = path.resolve(dir, props.file || 'Dockerfile');
  try { await fsp.access(file); } catch { return null; }
  return { file, context: path.resolve(dir, props.context || '.') };
}

function runProc(cmd, args, { cwd, env, input, onData, timeoutMs = 1800000 } = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, env: env ? { ...process.env, ...env } : process.env, windowsHide: true });
    let out = '', err = '';
    const t = setTimeout(() => { try { p.kill(); } catch {} }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; if (onData) onData(String(d)); });
    p.stderr.on('data', (d) => { err += d; if (onData) onData(String(d)); });
    p.stdin.on('error', () => {});
    if (input != null) p.stdin.end(input); else p.stdin.end();
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: e.code === 'ENOENT' ? `${cmd} was not found${/docker/i.test(cmd) ? ': install Docker Desktop (or set dockerPath)' : ''}` : e.message }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}
const show = (cmd, args) => `> ${cmd} ${args.map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(' ')}\n`;

// o: { csproj, mode: 'sdk' | 'dockerfile', registry, repository, tags, user, password, configuration, framework, runtime, baseImage, dockerPath, dotnetPath }
async function publish(o, onLog = () => {}) {
  const problem = validate(o);
  if (problem) return { error: problem };
  const reg = normRegistry(o.registry);
  const list = refs(o);
  const docker = o.dockerPath || 'docker';
  const started = Date.now();
  if (o.mode === 'sdk') {
    const args = sdkArgs(o);
    onLog(show(o.dotnetPath || 'dotnet', args));
    const env = reg && o.user ? { SDK_CONTAINER_REGISTRY_UNAME: o.user, SDK_CONTAINER_REGISTRY_PWORD: o.password || '', DOTNET_CONTAINER_REGISTRY_UNAME: o.user, DOTNET_CONTAINER_REGISTRY_PWORD: o.password || '' } : null;
    const r = await runProc(o.dotnetPath || 'dotnet', args, { cwd: path.dirname(o.csproj), env, onData: onLog });
    if (r.code !== 0) return { error: r.code === -1 ? r.err : `dotnet publish failed (exit code ${r.code})${/CONTAINER101[36]|401|unauthorized|Unable to access the repository/i.test(r.out + r.err) ? ': the registry refused the user name or password' : ''}`, code: r.code };
    return { ok: true, refs: list, pushed: !!reg, ms: Date.now() - started };
  }
  const df = await dockerfileFor(o.csproj);
  if (!df) return { error: `No Dockerfile next to ${path.basename(o.csproj)} (Add > Docker Support makes one), or build with the .NET SDK instead` };
  const info = await runProc(docker, ['info', '--format', '{{.OSType}}'], { timeoutMs: 30000 });
  if (info.code !== 0) return { error: `Docker isn't running: ${(info.err || info.out).trim().split('\n').pop()}` };
  if (reg && o.user) {
    onLog(`> ${docker} login ${reg} -u ${o.user} --password-stdin\n`);
    const l = await runProc(docker, ['login', reg, '-u', o.user, '--password-stdin'], { input: o.password || '', onData: onLog, timeoutMs: 60000 });
    if (l.code !== 0) return { error: `docker login to ${reg} failed: ${(l.err || l.out).trim().split('\n').pop()}` };
  }
  const bargs = ['build', '-f', df.file, ...list.flatMap((x) => ['-t', x]), df.context];
  onLog(show(docker, bargs));
  const b = await runProc(docker, bargs, { cwd: df.context, onData: onLog });
  if (b.code !== 0) return { error: `docker build failed (exit code ${b.code})` };
  let digest = null;
  if (reg) {
    for (const ref of list) {
      onLog(show(docker, ['push', ref]));
      const p = await runProc(docker, ['push', ref], { onData: onLog });
      if (p.code !== 0) return { error: `docker push ${ref} failed${/denied|unauthorized|authentication required/i.test(p.out + p.err) ? ': access denied (check the user name and password)' : ''}` };
      digest = digest || ((p.out.match(/digest: (sha256:[0-9a-f]{64})/) || [])[1] || null);
    }
  }
  return { ok: true, refs: list, pushed: !!reg, digest, ms: Date.now() - started };
}

module.exports = {
  normRegistry, splitTags, tagArg, repoFromProject, validate, refs, sdkArgs, dockerfileFor, publish,
  register({ ipcMain, send }) {
    const az = require('./azuredeploy');
    ipcMain.handle('cpub:dockerfile', (_e, csproj) => dockerfileFor(csproj));
    ipcMain.handle('cpub:validate', (_e, o) => validate(o || {}));
    ipcMain.handle('cpub:publish', async (_e, o) => {
      const password = o.password != null && o.password !== '' ? o.password : (o.key ? await az.getPassword(o.key) : '');
      return publish({ ...o, password }, (text) => send('cpub:log', { key: o.key, text })).catch((e) => ({ error: e.message }));
    });
  }
};
