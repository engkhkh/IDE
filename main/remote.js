// Nova IDE - Remote development over SSH (Visual Studio: "Connect to a remote system"; VS Code: Remote - SSH).
// A remote folder is an ordinary path in the renderer, spelled ssh://user@host:port/absolute/path. The main
// process routes those paths here:
// - files: SFTP (read, write, list, create, rename, delete)
// - build / run: `exec` on the remote machine (in its own process group, so Stop ends the program), with
//   ssh:// paths in the command turned into remote paths and remote paths in the output turned back
// - terminal: a remote login shell in a pty
// - Find in Files: grep on the remote machine; project detection: find
// Host keys are checked: an unknown host's SHA256 fingerprint must be confirmed once (kept in
// userData/ssh-known-hosts.json), a changed key is refused. Authentication: ssh-agent, a private key
// (~/.ssh/id_ed25519, id_ecdsa, id_rsa or the one given; passphrase), a password (kept encrypted if asked).
// Uses the ssh2 package (pure JavaScript).
'use strict';

const path = require('path');
const os = require('os');
const fsp = require('fs/promises');
const crypto = require('crypto');

let ssh2 = null;
try { ssh2 = require('ssh2'); } catch { /* reported on connect */ }

const URI_RE = /^ssh:\/\/(?:([^@/\s]+)@)?(\[[^\]]+\]|[^:/\s]+)(?::(\d+))?(\/.*)?$/;
function isRemote(p) { return typeof p === 'string' && p.startsWith('ssh://'); }
// ssh://kh@box:2222/home/kh/app -> { user: 'kh', host: 'box', port: 2222, path: '/home/kh/app', key: 'kh@box:2222', prefix: 'ssh://kh@box:2222' }
function parseUri(uri) {
  const m = URI_RE.exec(String(uri || ''));
  if (!m) return null;
  const user = m[1] ? decodeURIComponent(m[1]) : '';
  const host = m[2].replace(/^\[|\]$/g, '');
  const port = +(m[3] || 22);
  const p = m[4] ? m[4].replace(/\/+$/, '') || '/' : '/';
  const hostPart = host.includes(':') ? `[${host}]` : host;
  const key = `${user}@${hostPart}:${port}`;
  return { user, host, port, path: p, key, prefix: `ssh://${encodeURIComponent(user)}@${hostPart}:${port}` };
}
function makeUri({ user, host, port = 22 }, p = '/') {
  const hostPart = String(host).includes(':') ? `[${host}]` : host;
  return `ssh://${encodeURIComponent(user)}@${hostPart}:${port}${p.startsWith('/') ? p : `/${p}`}`.replace(/(.)\/+$/, '$1');
}
const rjoin = (dir, name) => (dir.endsWith('/') ? dir + name : `${dir}/${name}`);
const rdir = (p) => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
// a single-quoted shell word
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// ~/.ssh/config: Host entries (no wildcards) with HostName, User, Port, IdentityFile
function parseSshConfig(text) {
  const hosts = [];
  let cur = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = /^([^\s=]+)\s*(?:=\s*|\s+)(.+)$/.exec(line);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim().replace(/^"|"$/g, '');
    if (k === 'host') { cur = null; for (const name of v.split(/\s+/)) if (!/[*?!]/.test(name)) { cur = cur || { names: [] }; cur.names.push(name); } if (cur) { cur.alias = cur.names[0]; hosts.push(cur); } continue; }
    if (k === 'match') { cur = null; continue; }
    if (!cur) continue;
    if (k === 'hostname') cur.host = v;
    else if (k === 'user') cur.user = v;
    else if (k === 'port') cur.port = +v;
    else if (k === 'identityfile' && !cur.identityFile) cur.identityFile = v.replace(/^~(?=$|[\\/])/, os.homedir());
  }
  return hosts.map((h) => ({ alias: h.alias, host: h.host || h.alias, user: h.user || '', port: h.port || 22, identityFile: h.identityFile || '' }));
}
function fingerprint(keyBuf) { return `SHA256:${crypto.createHash('sha256').update(keyBuf).digest('base64').replace(/=+$/, '')}`; }

// ---------------- state ----------------
let dataDir = null, safe = null;
const conns = new Map(); // key -> { client, sftp, cfg, home, closed }
let onClosed = () => {};
const knownFile = () => path.join(dataDir || os.tmpdir(), 'ssh-known-hosts.json');
const hostsFile = () => path.join(dataDir || os.tmpdir(), 'ssh-hosts.json');
const secretsFile = () => path.join(dataDir || os.tmpdir(), 'ssh-secrets.json');
async function readJson(f, d) { try { return JSON.parse(await fsp.readFile(f, 'utf8')); } catch { return d; } }
async function writeJson(f, v) { await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f, JSON.stringify(v, null, 2)); }
const hostId = (host, port) => `${String(host).includes(':') ? `[${host}]` : host}:${port}`;
async function trustHost(host, port, fp) { const k = await readJson(knownFile(), {}); k[hostId(host, port)] = fp; await writeJson(knownFile(), k); return true; }
async function knownKey(host, port) { return (await readJson(knownFile(), {}))[hostId(host, port)] || null; }
async function savePassword(key, pw) {
  const s = await readJson(secretsFile(), {});
  if (pw == null || pw === '') delete s[key];
  else s[key] = safe && safe.isEncryptionAvailable() ? { enc: safe.encryptString(pw).toString('base64') } : { b64: Buffer.from(pw).toString('base64') };
  await writeJson(secretsFile(), s);
}
async function savedPassword(key) {
  const v = (await readJson(secretsFile(), {}))[key];
  if (!v) return null;
  try { return v.enc ? safe.decryptString(Buffer.from(v.enc, 'base64')) : Buffer.from(v.b64, 'base64').toString('utf8'); } catch { return null; }
}
const sessionPasswords = new Map();

async function defaultKeys() {
  const out = [];
  for (const n of ['id_ed25519', 'id_ecdsa', 'id_rsa']) { const f = path.join(os.homedir(), '.ssh', n); try { await fsp.access(f); out.push(f); } catch {} }
  return out;
}
function agentPath() {
  if (process.env.SSH_AUTH_SOCK) return process.env.SSH_AUTH_SOCK;
  if (process.platform === 'win32') return '\\\\.\\pipe\\openssh-ssh-agent';
  return null;
}

// connect: { host, port, user, password, savePassword, identityFile, passphrase, useAgent }
// -> { ok, key, home } | { needsHostKey: { fingerprint } } | { hostKeyChanged: { expected, got } } | { authFailed } | { error }
async function connect(cfg) {
  if (!ssh2) return { error: 'The ssh2 package is missing (npm install)' };
  const host = String(cfg.host || '').trim(), port = +(cfg.port || 22), user = String(cfg.user || '').trim() || os.userInfo().username;
  if (!host) return { error: 'Give a host name' };
  const key = `${user}@${host.includes(':') ? `[${host}]` : host}:${port}`;
  const live = conns.get(key);
  if (live && !live.closed) return { ok: true, key, home: live.home, prefix: makeUri({ user, host, port }, '/').replace(/\/$/, '') };
  const expected = await knownKey(host, port);
  let password = cfg.password || sessionPasswords.get(key) || await savedPassword(key);
  const keys = [];
  for (const f of cfg.identityFile ? [cfg.identityFile.replace(/^~(?=$|[\\/])/, os.homedir())] : await defaultKeys()) {
    let data;
    try { data = await fsp.readFile(f); } catch (e) { if (cfg.identityFile) return { error: `Can't read the key ${f}: ${e.message}` }; continue; }
    // check the key (and its passphrase) before connecting: ssh2 would only fail the sign-in quietly
    const parsed = ssh2.utils.parseKey(data, cfg.passphrase || undefined);
    if (parsed instanceof Error) {
      if (!cfg.identityFile) continue; // a default key we can't use: try the others
      if (/encrypted|passphrase/i.test(parsed.message)) return { needsPassphrase: true, error: `The key ${path.basename(f)} needs its passphrase${cfg.passphrase ? ' (the one given is wrong)' : ''}` };
      return { error: `${path.basename(f)} is not a private key Nova can use: ${parsed.message}` };
    }
    keys.push({ file: f, data });
  }
  const agent = cfg.useAgent === false ? null : agentPath();
  let hostProblem = null;
  const client = new ssh2.Client();
  const result = await new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    // methods to try in order: agent, each key, password, keyboard-interactive (the same password)
    const methods = [...(agent ? ['agent'] : []), ...keys.map((k, i) => `key:${i}`), ...(password ? ['password', 'keyboard-interactive'] : [])];
    client.on('ready', () => finish({ ok: true }));
    client.on('error', (e) => {
      if (hostProblem) return finish(hostProblem);
      if (/All configured authentication methods failed/i.test(e.message)) return finish({ authFailed: true, error: password ? 'The server refused the password / key' : 'The server needs a password or a key it knows' });
      finish({ error: e.code === 'ECONNREFUSED' ? `Nothing listens on ${host}:${port} (is the SSH server running?)` : e.code === 'ENOTFOUND' ? `Unknown host ${host}` : e.level === 'client-timeout' || e.code === 'ETIMEDOUT' ? `${host}:${port} did not answer` : e.message });
    });
    client.on('close', () => finish(hostProblem || { error: 'The connection closed' }));
    client.on('keyboard-interactive', (_n, _i, _l, prompts, reply) => reply(prompts.map(() => password || '')));
    try {
      client.connect({
        host, port, username: user, readyTimeout: 20000, keepaliveInterval: 15000,
        hostVerifier: (keyBuf) => {
          const fp = fingerprint(keyBuf);
          if (!expected) { hostProblem = { needsHostKey: { fingerprint: fp, host, port } }; return false; }
          if (expected !== fp) { hostProblem = { hostKeyChanged: { expected, got: fp, host, port } }; return false; }
          return true;
        },
        authHandler: (left, partial, next) => {
          const m = methods.shift();
          if (!m) return next(false);
          if (m === 'agent') return next({ type: 'agent', username: user, agent });
          if (m.startsWith('key:')) { const k = keys[+m.slice(4)]; return next({ type: 'publickey', username: user, key: k.data, passphrase: cfg.passphrase || undefined }); }
          if (m === 'password') return next({ type: 'password', username: user, password });
          return next({ type: 'keyboard-interactive', username: user, prompt: (_n, _i, _l, prompts, reply) => reply(prompts.map(() => password || '')) });
        }
      });
    } catch (e) { finish({ error: /passphrase|Encrypted private/i.test(e.message) ? `The key needs its passphrase${cfg.passphrase ? ' (the one given is wrong)' : ''}` : e.message }); }
  });
  if (!result.ok) { try { client.end(); } catch {} return result; }
  const sftp = await new Promise((resolve) => client.sftp((e, s) => resolve(e ? null : s)));
  if (!sftp) { client.end(); return { error: 'The server has no SFTP subsystem (Subsystem sftp in sshd_config)' }; }
  const home = await new Promise((resolve) => sftp.realpath('.', (e, p) => resolve(e ? '/' : p)));
  const c = { client, sftp, cfg: { host, port, user }, home, closed: false };
  conns.set(key, c);
  client.on('close', () => { c.closed = true; if (conns.get(key) === c) conns.delete(key); onClosed(key); });
  if (password) { sessionPasswords.set(key, password); if (cfg.savePassword) await savePassword(key, password); }
  if (cfg.savePassword === false) await savePassword(key, null);
  // remember how to reach it (no secrets) for reopening the folder later
  const hosts = await readJson(hostsFile(), {});
  hosts[key] = { host, port, user, identityFile: cfg.identityFile || '', last: Date.now() };
  await writeJson(hostsFile(), hosts);
  return { ok: true, key, home, prefix: makeUri({ user, host, port }, '/').replace(/\/$/, '') };
}
// reconnect with what was used last time (reopening a recent remote folder, restoring a session)
async function ensure(uri) {
  const u = parseUri(uri);
  if (!u) return { error: `Not a remote path: ${uri}` };
  const live = conns.get(u.key);
  if (live && !live.closed) return { ok: true, key: u.key, home: live.home };
  const saved = (await readJson(hostsFile(), {}))[u.key] || {};
  return connect({ host: u.host, port: u.port, user: u.user, identityFile: saved.identityFile || '' });
}
function disconnect(key) { const c = conns.get(key); if (c) { try { c.client.end(); } catch {} conns.delete(key); } return true; }
async function hosts() {
  const cfg = parseSshConfig(await fsp.readFile(path.join(os.homedir(), '.ssh', 'config'), 'utf8').catch(() => ''));
  const saved = Object.values(await readJson(hostsFile(), {})).sort((a, b) => (b.last || 0) - (a.last || 0));
  return { config: cfg, recent: saved, connected: [...conns.keys()] };
}

function conn(uri) {
  const u = parseUri(uri);
  if (!u) throw new Error(`Not a remote path: ${uri}`);
  const c = conns.get(u.key);
  if (!c || c.closed) { const e = new Error(`Not connected to ${u.host} (reopen the folder to reconnect)`); e.code = 'ENOTCONN'; throw e; }
  return { c, u };
}
const sftpCall = (sftp, fn, ...args) => new Promise((resolve, reject) => sftp[fn](...args, (e, r) => (e ? reject(Object.assign(new Error(`${e.message}: ${args[0]}`), { code: e.code === 2 ? 'ENOENT' : e.code === 3 ? 'EACCES' : e.code })) : resolve(r))));

// ---------------- files ----------------
const S_IFMT = 0o170000, S_IFDIR = 0o040000, S_IFLNK = 0o120000;
async function readDir(uri) {
  const { c, u } = conn(uri);
  const list = await sftpCall(c.sftp, 'readdir', u.path);
  const out = [];
  for (const e of list) {
    if (e.filename === '.' || e.filename === '..' || e.filename === '.git') continue;
    let isDir = (e.attrs.mode & S_IFMT) === S_IFDIR;
    if ((e.attrs.mode & S_IFMT) === S_IFLNK) { try { isDir = ((await sftpCall(c.sftp, 'stat', rjoin(u.path, e.filename))).mode & S_IFMT) === S_IFDIR; } catch {} }
    out.push({ name: e.filename, path: `${u.prefix}${rjoin(u.path, e.filename)}`, isDir });
  }
  return out.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
}
async function readFile(uri) { const { c, u } = conn(uri); return (await sftpCall(c.sftp, 'readFile', u.path)).toString('utf8'); }
async function mkdirp(sftp, p) {
  if (p === '/' || !p) return;
  try { const st = await sftpCall(sftp, 'stat', p); if ((st.mode & S_IFMT) === S_IFDIR) return; } catch {}
  await mkdirp(sftp, rdir(p));
  try { await sftpCall(sftp, 'mkdir', p); } catch (e) { try { await sftpCall(sftp, 'stat', p); } catch { throw e; } }
}
async function writeFile(uri, content) { const { c, u } = conn(uri); await mkdirp(c.sftp, rdir(u.path)); await sftpCall(c.sftp, 'writeFile', u.path, Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8')); }
async function createFile(uri) {
  const { c, u } = conn(uri);
  const h = await sftpCall(c.sftp, 'open', u.path, 'wx');
  await sftpCall(c.sftp, 'close', h);
  return uri;
}
async function createDir(uri) { const { c, u } = conn(uri); await mkdirp(c.sftp, u.path); return uri; }
async function rename(from, to) {
  const { c, u } = conn(from);
  const t = parseUri(to);
  if (!t || t.key !== u.key) throw new Error('Moving between machines is not supported');
  await sftpCall(c.sftp, 'rename', u.path, t.path);
}
function homeOf(uri) { return conn(uri).c.home; }
async function stat(uri) { const { c, u } = conn(uri); const st = await sftpCall(c.sftp, 'stat', u.path); return { size: st.size, mtimeMs: st.mtime * 1000, isDir: (st.mode & S_IFMT) === S_IFDIR }; }
function execOnce(c, command, timeoutMs = 120000, input = null) {
  return new Promise((resolve) => {
    c.client.exec(command, (e, ch) => {
      if (e) return resolve({ code: -1, out: '', err: e.message });
      if (input != null) ch.end(input);
      let out = '', err = '';
      const t = setTimeout(() => { try { ch.close(); } catch {} }, timeoutMs);
      ch.on('data', (d) => { out += d; });
      ch.stderr.on('data', (d) => { err += d; });
      ch.on('close', (code) => { clearTimeout(t); resolve({ code: code == null ? -1 : code, out, err }); });
    });
  });
}
// delete (no recycle bin on the remote machine: the renderer asks first)
async function remove(uri) {
  const { c, u } = conn(uri);
  if (u.path === '/' || u.path === c.home) throw new Error(`Refusing to delete ${u.path}`);
  const r = await execOnce(c, `rm -rf -- ${shq(u.path)}`);
  if (r.code !== 0) throw new Error(r.err.trim() || `rm failed (${r.code})`);
}

// ---------------- commands ----------------
// remote paths in command lines: ssh://user@host:port/x -> /x (any connection)
function toRemotePaths(text) { return String(text).replace(/ssh:\/\/[^@/\s"']*@(?:\[[^\]]+\]|[^:/\s"']+)(?::\d+)?(?=\/)/g, ''); }
// remote paths in output under the opened folder -> ssh:// paths (so build errors are clickable)
function toUriPaths(text, u, root) {
  if (!root || root === '/') return text;
  const re = new RegExp(`(^|[\\s'"(=:\\[])(${root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=[/\\s'":(]|$)`, 'gm');
  return String(text).replace(re, (m, pre, p) => `${pre}${u.prefix}${p}`);
}
// run: the command runs in a login shell in its own process group; "@@NOVAPID <pid>" comes first on stdout
function wrapCommand(cwdPath, command) {
  const inner = `echo "@@NOVAPID $$"; cd ${shq(cwdPath)} && exec "\${SHELL:-/bin/sh}" -lc ${shq(command)}`;
  // setsid -w: a new process group (Stop ends the whole program) and the program's own exit code (plain setsid forks
  // when it already leads a group and its parent returns 0 at once); without util-linux's -w, no group of its own
  return `if setsid -w true >/dev/null 2>&1; then exec setsid -w sh -c ${shq(inner)}; else exec sh -c ${shq(inner)}; fi`;
}
const runs = new Map(); // id -> { c, pid, ch }
function run(id, { command, cwd, env }, onData, onExit, root) {
  let c, u;
  try { ({ c, u } = conn(cwd)); } catch (e) { setImmediate(() => { onData(`\n${e.message}\n`, 'stderr'); onExit(-1); }); return; }
  const envPrefix = Object.entries(env || {}).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k)).map(([k, v]) => `export ${k}=${shq(v)}; `).join('');
  const rootPath = root && parseUri(root) && parseUri(root).key === u.key ? parseUri(root).path : u.path;
  const cmd = wrapCommand(u.path, `${envPrefix}${toRemotePaths(command)}`);
  c.client.exec(cmd, (e, ch) => {
    if (e) { onData(`\n${e.message}\n`, 'stderr'); onExit(-1); return; }
    const r = { c, pid: null, ch };
    runs.set(id, r);
    let first = '';
    ch.on('data', (d) => {
      let s = String(d);
      if (r.pid == null) {
        first += s;
        const m = /^@@NOVAPID (\d+)\r?\n/.exec(first);
        if (!m) { if (first.length < 200 && !first.includes('\n')) return; s = first; r.pid = 0; }
        else { r.pid = +m[1]; s = first.slice(m[0].length); }
        if (!s) return;
      }
      onData(toUriPaths(s, u, rootPath), 'stdout');
    });
    ch.stderr.on('data', (d) => onData(toUriPaths(String(d), u, rootPath), 'stderr'));
    // exit status, or 128 + the signal's number when the program was ended by one (Stop: SIGTERM -> 143)
    let status = null;
    const SIG = { HUP: 1, INT: 2, QUIT: 3, KILL: 9, TERM: 15 };
    ch.on('exit', (code, signal) => { status = code != null ? code : 128 + (SIG[String(signal || '').replace(/^SIG/, '')] || 15); });
    ch.on('close', () => { runs.delete(id); onExit(status == null ? -1 : status); });
  });
}
function killRun(id) {
  const r = runs.get(id);
  if (!r) return false;
  if (r.pid) execOnce(r.c, `kill -TERM -- -${r.pid} 2>/dev/null || kill -TERM ${r.pid}`, 10000);
  else try { r.ch.close(); } catch {}
  return true;
}

// run a command to the end and collect its output (dotnet sln add, dotnet add package, ...)
async function runCapture(cwdUri, command, env = {}, input = null) {
  const { c, u } = conn(cwdUri);
  const envPrefix = Object.entries(env).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k)).map(([k, v]) => `export ${k}=${shq(v)}; `).join('');
  const r = await execOnce(c, `cd ${shq(u.path)} && exec "\${SHELL:-/bin/sh}" -lc ${shq(envPrefix + toRemotePaths(command))}`, 600000, input);
  return { ok: r.code === 0, code: r.code, stdout: toUriPaths(r.out, u, u.path), stderr: toUriPaths(r.err, u, u.path) };
}

// ---------------- debugging on the remote machine ----------------
// netcoredbg there: the one on its PATH, else ~/.nova-ide/netcoredbg (uploaded once from Nova's Linux copy, the one
// container debugging uses: this machine's on Linux x64, else downloaded from Samsung/netcoredbg's releases)
async function ensureDebugger(uri, { localDir, onLog = () => {} }) {
  const { c } = conn(uri);
  const onPath = await execOnce(c, `exec "\${SHELL:-/bin/sh}" -lc 'command -v netcoredbg'`, 30000);
  if (onPath.code === 0 && onPath.out.trim()) return { path: onPath.out.trim().split('\n').pop(), source: 'PATH' };
  const dir = `${c.home}/.nova-ide/netcoredbg`;
  try { const st = await sftpCall(c.sftp, 'stat', `${dir}/netcoredbg`); if (st.mode & 0o111) return { path: `${dir}/netcoredbg`, source: 'uploaded before' }; } catch {}
  const m = (await execOnce(c, 'uname -m', 20000)).out.trim();
  const arch = /aarch64|arm64/.test(m) ? 'arm64' : /x86_64|amd64/.test(m) ? 'amd64' : null;
  if (!arch) return { error: `No netcoredbg build for this machine's processor (${m || 'unknown'}). Install netcoredbg there and put it on the PATH.` };
  const local = await localDir(arch);
  const files = [];
  const walk = async (d, rel) => { for (const e of await fsp.readdir(d, { withFileTypes: true })) { if (e.isDirectory()) await walk(path.join(d, e.name), `${rel}${e.name}/`); else files.push({ from: path.join(d, e.name), to: `${rel}${e.name}` }); } };
  await walk(local, '');
  const tmp = `${dir}.uploading`;
  await execOnce(c, `rm -rf ${shq(tmp)}`, 30000);
  onLog(`Copying the debugger (netcoredbg, linux-${arch}, ${files.length} files) to ${dir} on ${c.cfg.host}...\n`);
  for (const f of files) {
    await mkdirp(c.sftp, rdir(`${tmp}/${f.to}`));
    await new Promise((resolve, reject) => c.sftp.fastPut(f.from, `${tmp}/${f.to}`, (e) => (e ? reject(e) : resolve())));
  }
  const r = await execOnce(c, `chmod 755 ${shq(`${tmp}/netcoredbg`)} && rm -rf ${shq(dir)} && mv ${shq(tmp)} ${shq(dir)}`, 30000);
  if (r.code !== 0) return { error: `Could not install the debugger: ${r.err.trim()}` };
  return { path: `${dir}/netcoredbg`, source: 'uploaded' };
}
// a command's stdin / stdout as one stream (the debug adapter's DAP channel)
function execChannel(uri, command) {
  const { c, u } = conn(uri);
  return new Promise((resolve, reject) => c.client.exec(`cd ${shq(u.path)} 2>/dev/null; ${command}`, (e, ch) => (e ? reject(e) : resolve({ ch, prefix: u.prefix }))));
}
// the debugger in its own process group (the program it starts is in it too); "@@NOVAPID <pid>" on stderr first.
// Closing the SSH channel doesn't end a program without a pty, so Stop kills the group (killGroup).
function debuggerCommand(debuggerPath) {
  const inner = `echo "@@NOVAPID $$" >&2; exec ${shq(debuggerPath)} --interpreter=vscode`;
  return `if setsid -w true >/dev/null 2>&1; then exec setsid -w sh -c ${shq(inner)}; else exec sh -c ${shq(inner)}; fi`;
}
// any long-running program (a language server): a login shell (PATH with ~/.dotnet/tools etc.) in its own
// process group, "@@NOVAPID <pid>" on stderr first
function groupCommand(command) {
  const inner = `echo "@@NOVAPID $$" >&2; exec "\${SHELL:-/bin/sh}" -lc ${shq(`exec ${command}`)}`;
  return `if setsid -w true >/dev/null 2>&1; then exec setsid -w sh -c ${shq(inner)}; else exec sh -c ${shq(inner)}; fi`;
}
// a program on the remote machine that looks like a child process to its user (stdin / stdout / stderr streams,
// 'exit' and 'error' events, kill()); usable at once — what is written before the channel opens is queued
function spawnProcess(uri, command) {
  const { EventEmitter } = require('events');
  const { PassThrough } = require('stream');
  const proc = new EventEmitter();
  proc.remote = true; proc.pid = null;
  proc.stdout = new PassThrough(); proc.stderr = new PassThrough();
  let ch = null, queue = [], ended = false;
  proc.stdin = { writable: true, write: (d) => { if (ch) ch.write(d); else queue.push(d); return true; }, on() {}, end: () => { if (ch) ch.end(); } };
  const finish = (code) => { if (ended) return; ended = true; proc.stdin.writable = false; proc.emit('exit', code, null); };
  proc.kill = () => {
    if (proc.pid) killGroup(uri, proc.pid).catch(() => {});
    setTimeout(() => { try { if (ch) ch.close(); } catch {} }, 300);
  };
  execChannel(uri, groupCommand(command)).then(({ ch: c }) => {
    ch = c;
    for (const d of queue) ch.write(d);
    queue = [];
    ch.on('data', (d) => proc.stdout.write(d));
    let pending = '';
    ch.stderr.on('data', (d) => {
      let t = String(d);
      if (proc.pid == null) {
        pending += t;
        const m = /@@NOVAPID (\d+)\r?\n/.exec(pending);
        if (!m) { if (pending.length < 200) return; proc.pid = 0; t = pending; }
        else { proc.pid = +m[1]; t = pending.replace(m[0], ''); }
        pending = '';
        if (!t) return;
      }
      proc.stderr.write(t);
    });
    let status = null;
    ch.on('exit', (code, signal) => { status = code != null ? code : signal ? 128 + 15 : 0; });
    ch.on('close', () => finish(status == null ? 0 : status));
  }, (e) => { proc.emit('error', e); finish(-1); });
  return proc;
}

// ---------------- language servers on the remote machine ----------------
// a program on the remote PATH (login shell) or in one of the extra folders (~ = home there)
async function whichRemote(uri, name, extraDirs = []) {
  const { c } = conn(uri);
  const dirs = extraDirs.map((d) => d.replace(/^~(?=\/|$)/, c.home));
  const script = `command -v ${shq(name)} 2>/dev/null || for d in ${dirs.map(shq).join(' ') || "''"}; do [ -x "$d/${name}" ] && { echo "$d/${name}"; break; }; done`;
  const r = await execOnce(c, `exec "\${SHELL:-/bin/sh}" -lc ${shq(script)}`, 30000);
  const p = r.out.trim().split('\n').pop();
  return p && p.startsWith('/') ? p : null;
}
async function nodeVersion(uri) {
  const { c } = conn(uri);
  const r = await execOnce(c, `exec "\${SHELL:-/bin/sh}" -lc 'node --version' 2>/dev/null`, 30000);
  const m = /^v(\d+)\.(\d+)/.exec(r.out.trim());
  return m ? { major: +m[1], minor: +m[2], text: r.out.trim() } : null;
}
// a .tar.gz of folders (ustar; GNU long-name records for paths over 100 bytes), built in memory
function tarGz(entries) {
  const zlib = require('zlib');
  const fs = require('fs');
  const blocks = [];
  const header = (name, size, type) => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 100), 0, 'utf8');
    h.write(type === '5' ? '0000755\0' : '0000644\0', 100);
    h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
    h.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136);
    h.write('        ', 148); h.write(type, 156); h.write('ustar\0', 257); h.write('00', 263);
    let sum = 0; for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    return h;
  };
  const pad = (n) => (n % 512 ? Buffer.alloc(512 - (n % 512)) : Buffer.alloc(0));
  const add = (name, data, type) => {
    if (Buffer.byteLength(name) > 100) {
      const nb = Buffer.from(`${name}\0`);
      blocks.push(header('././@LongLink', nb.length, 'L'), nb, pad(nb.length));
    }
    blocks.push(header(name, data ? data.length : 0, type));
    if (data && data.length) blocks.push(data, pad(data.length));
  };
  const walk = (dir, rel) => {
    add(`${rel}/`, null, '5');
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, `${rel}/${e.name}`);
      else if (e.isFile()) add(`${rel}/${e.name}`, fs.readFileSync(full), '0');
    }
  };
  for (const { dir, as } of entries) walk(dir, as);
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks), { level: 6 });
}
// folders of this machine copied to ~/.nova-ide/<rel> once (rel names their versions), unpacked there
async function ensureUpload(uri, entries, rel, { onStart = () => {}, onDone = () => {} } = {}) {
  const { c } = conn(uri);
  const dir = `${c.home}/.nova-ide/${rel}`;
  try { await sftpCall(c.sftp, 'stat', `${dir}/.complete`); return dir; } catch {}
  onStart(dir, c.cfg.host);
  const t0 = Date.now();
  const gz = tarGz(entries);
  const parent = rdir(dir);
  const tmp = `${parent}/upload-${process.pid}-${Date.now()}.tar.gz`;
  await mkdirp(c.sftp, parent);
  await sftpCall(c.sftp, 'writeFile', tmp, gz);
  const r = await execOnce(c, `rm -rf ${shq(dir)} && mkdir -p ${shq(dir)} && tar xzf ${shq(tmp)} -C ${shq(dir)} && touch ${shq(`${dir}/.complete`)}; s=$?; rm -f ${shq(tmp)}; exit $s`, 300000);
  if (r.code !== 0) throw new Error(`could not unpack the files there: ${(r.err || r.out).trim().slice(0, 300)}`);
  onDone((gz.length / 1048576).toFixed(1), ((Date.now() - t0) / 1000).toFixed(1));
  return dir;
}
// Nova's bundled servers copied to ~/.nova-ide/lsp/<key> once (key = their versions), unpacked there
function ensureLspBundle(uri, packages, key, onLog = () => {}) {
  return ensureUpload(uri, packages, `lsp/${key}`, {
    onStart: (dir, host) => onLog(`Copying the language servers (${packages.map((p) => p.as.split('/').pop()).join(', ')}) to ${dir} on ${host}...\n`),
    onDone: (mb, s) => onLog(`Language servers copied (${mb} MB, ${s} s)\n`)
  });
}

// ---------------- Node.js / Python debuggers on the remote machine ----------------
// a TCP port on the remote machine as a stream (js-debug's server: one connection per debug session)
function openStream(uri, port, host = '127.0.0.1') {
  const { c } = conn(uri);
  return new Promise((resolve, reject) => c.client.forwardOut('127.0.0.1', 0, host, +port, (e, ch) => (e ? reject(e) : resolve(ch))));
}
// the Python a remote folder uses: the launch configuration's, else the folder's .venv / venv, else python3 / python
async function remotePython(root, wanted) {
  const { c, u } = conn(root);
  if (wanted) return toRemotePaths(wanted).replace(/^~(?=\/|$)/, c.home);
  for (const v of ['.venv', 'venv', 'env']) {
    const p = `${u.path}/${v}/bin/python`;
    try { await sftpCall(c.sftp, 'stat', p); return p; } catch {}
  }
  return (await whichRemote(root, 'python3')) || (await whichRemote(root, 'python'));
}
// { kind: 'stdio' | 'server', command, name } to run there, or { missing, message, install } / { error }
async function debugAdapter(root, type, { jsDebugDir, jsDebugVersion, python, onLog = () => {} } = {}) {
  const { c } = conn(root);
  const host = c.cfg.host;
  if (type === 'python') {
    const py = await remotePython(root, python);
    if (!py) return { error: `Python was not found on ${host}. Install python3 there, or set "python" in .nova/launch.json.` };
    const r = await execOnce(c, `exec "\${SHELL:-/bin/sh}" -lc ${shq(`${shq(py)} -c 'import debugpy, sys; print(debugpy.__version__, sys.prefix != sys.base_prefix)'`)}`, 60000);
    const m = /^(\S+) (True|False)\s*$/m.exec(r.out);
    if (r.code !== 0 || !m) {
      const venv = /\/(?:\.venv|venv|env)\/bin\/python3?$/.test(py) || (await execOnce(c, `${shq(py)} -c 'import sys; print(sys.prefix != sys.base_prefix)'`, 30000)).out.trim() === 'True';
      const command = `${shq(py)} -m pip install ${venv ? '' : '--user '}--upgrade debugpy`;
      return { missing: true, name: 'Python (debugpy)', python: py, message: `The Python debugger (debugpy) is not installed for ${py} on ${host}.\n\nNova can install it there:\n${command}`, install: { command } };
    }
    return { kind: 'stdio', command: `${shq(py)} -m debugpy.adapter`, name: `debugpy ${m[1]} (${host})`, python: py };
  }
  if (type === 'pwa-node') {
    const v = await nodeVersion(root);
    if (!v) return { error: `Node.js was not found on ${host}: install Node.js 18 or later there to debug JavaScript.` };
    if (v.major < 18) return { error: `The Node.js debugger needs Node.js 18 or later on ${host} (it has ${v.text}).` };
    const dir = await ensureUpload(root, [{ dir: jsDebugDir, as: 'js-debug' }], `js-debug-${jsDebugVersion}`, {
      onStart: (d, h) => onLog(`Copying the Node.js debugger (js-debug ${jsDebugVersion}) to ${d} on ${h}...\n`),
      onDone: (mb, s) => onLog(`Debugger copied (${mb} MB, ${s} s)\n`)
    });
    return { kind: 'server', command: `node ${shq(`${dir}/js-debug/src/dapDebugServer.js`)} 0 127.0.0.1`, name: `js-debug ${jsDebugVersion} (${host}, Node ${v.text})` };
  }
  return { error: `No remote debugger for "${type}"` };
}
// LSP messages: client URIs (file:///ssh%3A//user%40host%3A22/path, as Monaco spells a ssh:// path) <-> file:///path
// on the remote machine; plain ssh:// paths (rootPath) -> remote paths. Keys too (WorkspaceEdit.changes).
function lspMappers(root, clientPrefix) {
  const sshPrefix = parseUri(root).prefix;
  const out = (s) => (s.startsWith(`${clientPrefix}/`) ? `file://${s.slice(clientPrefix.length)}` : s.startsWith(`${sshPrefix}/`) || s === sshPrefix ? s.slice(sshPrefix.length) || '/' : s);
  const inn = (s) => (s.startsWith('file:///') ? `${clientPrefix}${s.slice(7)}` : s);
  const walk = (f) => function m(o) {
    if (typeof o === 'string') return f(o);
    if (Array.isArray(o)) return o.map(m);
    if (!o || typeof o !== 'object') return o;
    const r = {};
    for (const [k, v] of Object.entries(o)) r[f(k)] = m(v);
    return r;
  };
  return { mapOut: walk(out), mapIn: walk(inn) };
}
function killGroup(uri, pid) {
  let c;
  try { ({ c } = conn(uri)); } catch { return Promise.resolve(false); }
  return execOnce(c, `kill -TERM -- -${+pid} 2>/dev/null || kill -TERM ${+pid}; sleep 2; kill -KILL -- -${+pid} 2>/dev/null; true`, 15000).then(() => true);
}
// DAP messages: ssh:// paths out, remote paths back in (every "path" field that is an absolute remote path)
function mapPathsIn(msg, prefix) {
  const walk = (o) => {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (!o || typeof o !== 'object') return;
    for (const k of Object.keys(o)) {
      if (k === 'path' && typeof o[k] === 'string' && o[k].startsWith('/')) o[k] = prefix + o[k];
      else if (typeof o[k] === 'object') walk(o[k]);
    }
  };
  walk(msg);
  return msg;
}

// ---------------- port forwarding ----------------
// a port on the remote machine opened on this one (127.0.0.1, the same number when free): web apps started there
const forwards = new Map(); // `${key}|${remotePort}` -> { server, localPort }
function forward(uri, remotePort, remoteHost = '127.0.0.1') {
  const { c, u } = conn(uri);
  const id = `${u.key}|${remoteHost}:${remotePort}`;
  const have = forwards.get(id);
  if (have) return Promise.resolve({ localPort: have.localPort, remotePort, existing: true });
  const net = require('net');
  const server = net.createServer((sock) => {
    c.client.forwardOut('127.0.0.1', sock.localPort || 0, remoteHost, remotePort, (e, ch) => {
      if (e) { sock.destroy(); return; }
      sock.pipe(ch).pipe(sock);
      sock.on('error', () => ch.close()); ch.on('error', () => sock.destroy());
    });
  });
  const listen = (port) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(server.address().port); }); });
  return listen(remotePort).catch(() => listen(0)).then((localPort) => {
    forwards.set(id, { server, localPort, remotePort, remoteHost, key: u.key });
    c.client.once('close', () => { try { server.close(); } catch {} forwards.delete(id); });
    return { localPort, remotePort };
  });
}
function unforward(key, remotePort) { for (const [id, f] of forwards) if (f.key === key && (remotePort == null || f.remotePort === remotePort)) { try { f.server.close(); } catch {} forwards.delete(id); } return true; }
function listForwards(key) { return [...forwards.values()].filter((f) => !key || f.key === key).map((f) => ({ remotePort: f.remotePort, localPort: f.localPort, remoteHost: f.remoteHost })); }

// ---------------- terminal ----------------
function shell(uri, { cols = 80, rows = 24 }, onData, onExit) {
  const { c, u } = conn(uri);
  return new Promise((resolve, reject) => {
    c.client.exec(`cd ${shq(u.path)} 2>/dev/null; exec "\${SHELL:-/bin/sh}" -l`, { pty: { term: 'xterm-256color', cols, rows } }, (e, ch) => {
      if (e) return reject(e);
      ch.on('data', (d) => onData(String(d)));
      ch.stderr.on('data', (d) => onData(String(d)));
      ch.on('close', (code) => onExit(code == null ? 0 : code));
      resolve({ write: (d) => ch.write(d), resize: (cl, rw) => { try { ch.setWindow(rw, cl, 0, 0); } catch {} }, kill: () => { try { ch.close(); } catch {} }, host: c.cfg.host });
    });
  });
}

// ---------------- search / project detection ----------------
const SKIP = ['node_modules', '.git', 'bin', 'obj', 'dist', 'out', '.vs', '.idea', '__pycache__', '.venv', 'venv', 'build', '.dart_tool'];
const TEXT_GLOBS = ['*.cs', '*.csproj', '*.fs', '*.vb', '*.sln', '*.js', '*.mjs', '*.cjs', '*.ts', '*.tsx', '*.jsx', '*.json', '*.md', '*.txt', '*.py', '*.html', '*.css', '*.scss', '*.xml', '*.yml', '*.yaml', '*.sh', '*.go', '*.rs', '*.java', '*.kt', '*.c', '*.h', '*.cpp', '*.hpp', '*.razor', '*.cshtml', '*.props', '*.targets', '*.config', '*.http', '*.sql', '*.toml', '*.ini', '*.dart', '*.php', '*.rb', 'Dockerfile', '*.resx', '*.xaml'];
async function search(rootUri, query, opts = {}, makeRegex) {
  const { c, u } = conn(rootUri);
  const limit = opts.limit || 1000;
  const masks = String(opts.include || '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  // regular expressions are JavaScript's: grep -P (Perl syntax: (?:...), lazy *?, \d) is the closest; -E where grep has no -P
  const cmd = (mode) => ['grep', '-rnI', '--color=never', opts.caseSensitive ? '' : '-i', opts.wholeWord ? '-w' : '', mode,
    ...SKIP.map((d) => `--exclude-dir=${shq(d)}`), ...(masks.length ? masks : TEXT_GLOBS).map((g) => `--include=${shq(g)}`), '-e', shq(query), '--', shq(u.path)].filter(Boolean).join(' ');
  let r = await execOnce(c, `${cmd(opts.regex ? '-P' : '-F')} | head -n ${limit * 2}`, 120000);
  if (opts.regex && !r.out && /-P|perl|PCRE|invalid option|unrecognized option/i.test(r.err)) r = await execOnce(c, `${cmd('-E')} 2>/dev/null | head -n ${limit * 2}`, 120000);
  let re = null;
  try { re = makeRegex(query, opts); } catch {}
  const out = [];
  for (const line of r.out.split('\n')) {
    const m = /^(.*?):(\d+):(.*)$/.exec(line);
    if (!m || out.length >= limit) continue;
    let col = 1, len = query.length, groups;
    if (re) { re.lastIndex = 0; const mm = re.exec(m[3]); if (!mm) continue; col = mm.index + 1; len = mm[0].length; if (opts.groups) groups = [...mm]; }
    out.push({ file: `${u.prefix}${m[1]}`, line: +m[2], col, len, text: m[3].trim().slice(0, 200), groups });
  }
  return out;
}
async function findFiles(rootUri, patterns, depth) {
  const { c, u } = conn(rootUri);
  const prune = SKIP.map((d) => `-name ${shq(d)}`).join(' -o ');
  const names = patterns.map((p) => `-name ${shq(p)}`).join(' -o ');
  const r = await execOnce(c, `find ${shq(u.path)} -maxdepth ${depth + 1} \\( ${prune} \\) -prune -o -type f \\( ${names} \\) -print 2>/dev/null | head -n 500`, 60000);
  return r.out.split('\n').filter(Boolean).sort().map((p) => `${u.prefix}${p}`);
}
// modification times of every file and folder (the polling watcher): GNU find's -printf, else stat (BSD / macOS)
async function snapshot(rootUri, limit = 30000) {
  const { c, u } = conn(rootUri);
  const prune = SKIP.filter((d) => d !== '.git').map((d) => `-name ${shq(d)}`).join(' -o ');
  const base = `find ${shq(u.path)} -name .git -prune -o \\( ${prune} \\) -prune -o`;
  let r = await execOnce(c, `${base} -printf '%T@ %y %p\\n' 2>/dev/null | head -n ${limit}`, 60000);
  if (r.code !== 0 && !r.out) r = await execOnce(c, `${base} -exec stat -f '%m %HT %N' {} + 2>/dev/null | head -n ${limit}`, 60000);
  const map = new Map();
  for (const line of r.out.split('\n')) {
    const m = /^([\d.]+) (\S+(?: File| Directory| file| directory)?) (.+)$/.exec(line);
    if (m && m[3] !== u.path) map.set(`${u.prefix}${m[3]}`, m[1]);
  }
  return map;
}
// a polling watcher for a remote folder: what fs.watch does for local ones (send 'fs:changed' with the paths)
function watchPoll(rootUri, onChange, intervalMs = 3000) {
  let last = null, busy = false, stopped = false;
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const now = await snapshot(rootUri);
      if (last) {
        const changed = [];
        for (const [p, t] of now) if (last.get(p) !== t) changed.push(p);
        for (const p of last.keys()) if (!now.has(p)) changed.push(p);
        if (changed.length && !stopped) onChange(changed);
      }
      last = now;
    } catch { /* not connected right now: try again next time */ }
    busy = false;
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  return () => { stopped = true; clearInterval(timer); };
}
// every file (Quick Open, Ctrl+P)
async function listAll(rootUri, limit = 20000) {
  const { c, u } = conn(rootUri);
  const prune = SKIP.map((d) => `-name ${shq(d)}`).join(' -o ');
  const r = await execOnce(c, `find ${shq(u.path)} \\( ${prune} \\) -prune -o -type f -print 2>/dev/null | head -n ${limit}`, 120000);
  return r.out.split('\n').filter(Boolean).sort().map((p) => `${u.prefix}${p}`);
}
async function detect(rootUri) {
  const slns = await findFiles(rootUri, ['*.sln'], 0);
  const projs = await findFiles(rootUri, ['*.csproj', '*.fsproj', '*.vbproj'], 3);
  if (slns.length || projs.length) {
    let startup = projs[0] || null;
    for (const p of projs) { try { if (/<OutputType>\s*(Exe|WinExe)\s*<\/OutputType>/i.test(await readFile(p))) { startup = p; break; } } catch {} }
    return { type: 'dotnet', label: '.NET', solution: slns[0] || null, projects: projs, startup, remote: true };
  }
  const has = async (n) => { try { await stat(`${rootUri.replace(/\/$/, '')}/${n}`); return true; } catch { return false; } };
  if (await has('package.json')) {
    let scripts = {};
    try { scripts = JSON.parse(await readFile(`${rootUri.replace(/\/$/, '')}/package.json`)).scripts || {}; } catch {}
    return { type: 'node', label: 'Node.js', scripts, remote: true };
  }
  if ((await findFiles(rootUri, ['*.py'], 0)).length) return { type: 'python', label: 'Python', remote: true };
  return { type: 'folder', label: 'Folder', remote: true };
}

module.exports = {
  isRemote, parseUri, makeUri, parseSshConfig, fingerprint, toRemotePaths, toUriPaths, wrapCommand, shq,
  connect, ensure, disconnect, hosts, trustHost, knownKey,
  readDir, readFile, writeFile, createFile, createDir, rename, stat, homeOf, remove, run, killRun, runCapture, ensureDebugger, execChannel, debuggerCommand, groupCommand, spawnProcess, whichRemote, nodeVersion, tarGz, ensureUpload, ensureLspBundle, openStream, remotePython, debugAdapter, lspMappers, killGroup, mapPathsIn, forward, unforward, listForwards, shell, search, detect, findFiles, listAll, snapshot, watchPoll,
  init({ dir, safeStorage } = {}) { dataDir = dir || null; safe = safeStorage || null; },
  register({ ipcMain, broadcast, app }) {
    try { module.exports.init({ dir: app.getPath('userData'), safeStorage: require('electron').safeStorage }); } catch { /* unit tests */ }
    onClosed = (key) => broadcast('remote:closed', { key });
    ipcMain.handle('remote:connect', (_e, cfg) => connect(cfg || {}).catch((e) => ({ error: e.message })));
    ipcMain.handle('remote:ensure', (_e, uri) => ensure(uri).catch((e) => ({ error: e.message })));
    ipcMain.handle('remote:trustHost', (_e, host, port, fp) => trustHost(host, port, fp));
    ipcMain.handle('remote:disconnect', (_e, key) => disconnect(key));
    ipcMain.handle('remote:hosts', () => hosts());
    ipcMain.handle('remote:forward', (_e, uri, port) => forward(uri, +port).catch((e) => ({ error: e.message })));
    ipcMain.handle('remote:unforward', (_e, key, port) => unforward(key, port == null ? null : +port));
    ipcMain.handle('remote:forwards', (_e, key) => listForwards(key));
    ipcMain.handle('remote:debugger', async (_e, uri) => {
      try {
        const dap = require('./dap');
        const local = await dap.resolveAdapter('coreclr').catch(() => null);
        const ctd = require('./containerdebug');
        const debuggersDir = path.join(app.getPath('userData'), 'debuggers');
        return await ensureDebugger(uri, { localDir: (arch) => ctd.linuxDebuggerDir({ localDebugger: local && local.ok ? local.spec.command : null, debuggersDir, arch, onLog: (text) => broadcast('remote:log', { text }) }), onLog: (text) => broadcast('remote:log', { text }) });
      } catch (e) { return { error: e.message }; }
    });
    ipcMain.handle('remote:forgetPassword', (_e, key) => { sessionPasswords.delete(key); return savePassword(key, null).then(() => true); });
  },
  dispose() { for (const k of [...forwards.keys()]) { try { forwards.get(k).server.close(); } catch {} } forwards.clear(); for (const k of [...conns.keys()]) disconnect(k); }
};
