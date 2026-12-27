// Nova IDE - Debug Adapter Protocol transport + debugger installation (main process)
// The renderer implements the debugger logic; this file only starts adapters and moves messages.
//   .NET   -> netcoredbg (Samsung, MIT)            stdio      downloaded on first use
//   Node   -> js-debug (Microsoft, the VS Code one) TCP server downloaded on first use
//   Python -> debugpy (Microsoft)                  stdio      "pip install debugpy" on first use
'use strict';
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const net = require('net');
const os = require('os');
const { spawn, exec } = require('child_process');
const { findExecutable } = require('./lsp/servers');
const settings = require('./settings');

const isWin = process.platform === 'win32';
const JS_DEBUG_VERSION = '1.105.0';
let app, send;
const sessions = new Map(); // id -> { kind, proc, socket, server, buffer }
let nextId = 1;

const debuggersDir = () => path.join(app.getPath('userData'), 'debuggers');

// ---------------- adapter resolution ----------------
function netcoredbgAsset() {
  if (isWin) return 'netcoredbg-win64.zip';
  if (process.platform === 'darwin') return 'netcoredbg-osx-amd64.tar.gz';
  return process.arch === 'arm64' ? 'netcoredbg-linux-arm64.tar.gz' : 'netcoredbg-linux-amd64.tar.gz';
}

const ADAPTERS = {
  coreclr: {
    name: '.NET (netcoredbg)',
    find: (s) => {
      const custom = s.debuggers && s.debuggers.netcoredbg;
      if (custom && fs.existsSync(custom)) return custom;
      const local = path.join(debuggersDir(), 'netcoredbg', isWin ? 'netcoredbg.exe' : 'netcoredbg');
      if (fs.existsSync(local)) return local;
      return findExecutable('netcoredbg');
    },
    spec: (exe) => ({ kind: 'stdio', command: exe, args: ['--interpreter=vscode'] }),
    download: { url: `https://github.com/Samsung/netcoredbg/releases/latest/download/${netcoredbgAsset()}`, file: netcoredbgAsset(), dir: '' },
    missing: 'The .NET debugger (netcoredbg, ~10 MB) is not installed yet.'
  },
  'pwa-node': {
    name: 'Node.js (js-debug)',
    find: (s) => {
      const custom = s.debuggers && s.debuggers.jsDebug;
      if (custom && fs.existsSync(custom)) return custom;
      const local = path.join(debuggersDir(), 'js-debug', 'src', 'dapDebugServer.js');
      return fs.existsSync(local) ? local : null;
    },
    spec: (file) => ({ kind: 'server', command: process.execPath, args: [file, '0', '127.0.0.1'], env: { ELECTRON_RUN_AS_NODE: '1' } }),
    download: { url: `https://github.com/microsoft/vscode-js-debug/releases/download/v${JS_DEBUG_VERSION}/js-debug-dap-v${JS_DEBUG_VERSION}.tar.gz`, file: 'js-debug.tar.gz', dir: '' },
    missing: 'The Node.js debugger (js-debug, ~3 MB) is not installed yet.'
  },
  // C, C++ and assembly: GDB 14+ speaks the Debug Adapter Protocol itself (gdb -i dap; needs GDB built with Python)
  gdb: {
    name: 'C/C++ (GDB)',
    find: async (s) => {
      const custom = s.debuggers && s.debuggers.gdb;
      const exe = custom && fs.existsSync(custom) ? custom : findExecutable('gdb');
      if (!exe) return null;
      const v = await run(`${quoteCmd(exe)} --version`);
      const m = /GNU gdb[^\n]*?(\d+)\.\d+/.exec(v.stdout || '');
      return m && +m[1] >= 14 ? exe : null;
    },
    spec: (exe) => ({ kind: 'stdio', command: exe, args: ['-q', '-i', 'dap'] }),
    missing: isWin
      ? 'GDB 14 or newer was not found. Install it with MSYS2 (pacman -S mingw-w64-ucrt-x86_64-gdb) or WinLibs and put its bin folder on PATH, or set "debuggers": { "gdb": "C:\\...\\gdb.exe" } in settings.'
      : 'GDB 14 or newer was not found. Install it (sudo apt install gdb), or set "debuggers": { "gdb": "/path/to/gdb" } in settings.'
  },
  // Nova's own adapters (main/adapters, run with Electron as Node): PHP through Xdebug, Java through jdb, Ruby through rdbg
  php: {
    name: 'PHP (Xdebug)',
    find: async () => ownAdapter('php-xdebug.js'),
    spec: (file) => ({ kind: 'stdio', command: process.execPath, args: [file], env: { ELECTRON_RUN_AS_NODE: '1' } }),
    missing: 'The PHP debug adapter is missing from this Nova build.'
  },
  java: {
    name: 'Java (jdb)',
    find: async () => ownAdapter('java-jdb.js'),
    spec: (file) => ({ kind: 'stdio', command: process.execPath, args: [file], env: { ELECTRON_RUN_AS_NODE: '1' } }),
    missing: 'The Java debug adapter is missing from this Nova build.'
  },
  rdbg: {
    name: 'Ruby (rdbg)',
    find: async () => ownAdapter('ruby-rdbg.js'),
    spec: (file) => ({ kind: 'stdio', command: process.execPath, args: [file], env: { ELECTRON_RUN_AS_NODE: '1' } }),
    missing: 'The Ruby debug adapter is missing from this Nova build.'
  },
  // Go: Delve (dlv dap) when installed
  go: {
    name: 'Go (Delve)',
    find: async (s) => { const custom = s.debuggers && s.debuggers.dlv; return custom && fs.existsSync(custom) ? custom : findExecutable('dlv', [path.join(os.homedir(), 'go', 'bin')]); },
    spec: (exe) => ({ kind: 'server', command: exe, args: ['dap', '--listen=127.0.0.1:0'] }),
    missing: 'Delve was not found: go install github.com/go-delve/delve/cmd/dlv@latest (Nova uses GDB for Go until then).'
  },
  python: {
    name: 'Python (debugpy)',
    find: async (s) => {
      const py = findPython(s);
      if (!py) return null;
      const ok = await run(`${quoteCmd(py)} -c "import debugpy"`);
      return ok.ok ? py : null;
    },
    spec: (py) => ({ kind: 'stdio', command: py, args: ['-m', 'debugpy.adapter'] }),
    pip: true,
    missing: 'The Python debugger (debugpy) is not installed for this Python.'
  }
};

function findPython(s) {
  if (s.pythonPath && fs.existsSync(s.pythonPath)) return s.pythonPath;
  const extra = isWin
    ? fs.readdirSync('C:\\', { withFileTypes: true }).filter((d) => d.isDirectory() && /^Python3\d+$/i.test(d.name)).map((d) => `C:\\${d.name}`)
      .concat(fs.existsSync(path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python'))
        ? fs.readdirSync(path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python')).map((d) => path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python', d)) : [])
    : [];
  // skip the Microsoft Store "python.exe" stub in WindowsApps
  for (const name of isWin ? ['python'] : ['python3', 'python']) {
    const found = findExecutable(name, extra);
    if (found && !/WindowsApps/i.test(found)) return found;
  }
  for (const d of extra) { const f = path.join(d, 'python.exe'); if (fs.existsSync(f)) return f; }
  return null;
}

const quoteCmd = (p) => (/\s/.test(p) ? `"${p}"` : p);
function run(cmd, opts = {}) {
  return new Promise((resolve) => exec(cmd, { windowsHide: true, timeout: 600000, maxBuffer: 16 * 1024 * 1024, ...opts },
    (err, stdout, stderr) => resolve({ ok: !err, code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: stdout || '', stderr: stderr || (err && !stdout ? err.message : '') })));
}

// Nova's own adapters live in main/adapters (unpacked from app.asar: Node runs them as plain files)
function ownAdapter(file) {
  const p = path.join(__dirname, 'adapters', file).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  return fs.existsSync(p) ? p : null;
}
async function resolveAdapter(type) {
  const a = ADAPTERS[type];
  if (!a) return { ok: false, message: `No debugger for "${type}"` };
  const s = await settings.read();
  const found = await a.find(s);
  if (found) return { ok: true, name: a.name, spec: a.spec(found) };
  return { ok: false, missing: true, name: a.name, message: a.missing, installable: !!(a.download || a.pip) };
}

// ---------------- installing ----------------
async function install(type, pipe) {
  const a = ADAPTERS[type];
  const progress = (text) => send('dap:installProgress', { type, text });
  if (!a) return { ok: false, output: 'unknown debugger' };
  // debugpy for a Python on the remote machine: pip there (js-debug is downloaded here, then copied there)
  if (pipe && pipe.ssh && type === 'python') {
    const remote = require('./remote');
    const d = await remote.debugAdapter(pipe.ssh, 'python', { python: pipe.python }).catch((e) => ({ error: e.message }));
    if (d.error) return { ok: false, output: d.error };
    if (!d.missing) return { ok: true, output: 'debugpy is already installed there' };
    progress(d.install.command);
    const r = await remote.runCapture(pipe.ssh, d.install.command).catch((e) => ({ ok: false, stdout: '', stderr: e.message }));
    const again = r.ok ? await remote.debugAdapter(pipe.ssh, 'python', { python: pipe.python }).catch(() => ({})) : {};
    return { ok: r.ok && again.kind === 'stdio', output: `${r.stdout}${r.stderr}`.trim() + (r.ok && again.kind === 'stdio' ? `\n${again.name} installed` : '') };
  }
  if (a.pip) {
    const s = await settings.read();
    const py = findPython(s);
    if (!py) return { ok: false, output: 'Python was not found. Install it from python.org (tick "Add to PATH") or set "pythonPath" in settings.json.' };
    progress(`${py} -m pip install --user debugpy`);
    const r = await run(`${quoteCmd(py)} -m pip install --user --upgrade debugpy`);
    return { ok: r.ok, output: r.stdout + r.stderr };
  }
  const { net: enet } = require('electron');
  const dest = debuggersDir();
  await fsp.mkdir(dest, { recursive: true });
  const archive = path.join(dest, a.download.file);
  progress(`Downloading ${a.download.url}`);
  try {
    const res = await enet.fetch(a.download.url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length')) || 0;
    const reader = res.body.getReader();
    const chunks = []; let got = 0; let lastPct = -1;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value)); got += value.length;
      const pct = total ? Math.floor((got / total) * 100) : -1;
      if (pct >= 0 && pct !== lastPct && pct % 10 === 0) { lastPct = pct; progress(`Downloading... ${pct}%`); }
    }
    await fsp.writeFile(archive, Buffer.concat(chunks));
  } catch (e) {
    return { ok: false, output: `Could not download the debugger: ${e.message}\nYou can download it yourself from ${a.download.url} and extract it into ${dest}` };
  }
  progress('Extracting...');
  // tar ships with Windows 10+ and also extracts .zip files
  const r = await run(`tar -xf "${archive}" -C "${dest}"`);
  try { await fsp.unlink(archive); } catch {}
  if (!r.ok) return { ok: false, output: `Extracting failed: ${r.stderr}` };
  if (!isWin && type === 'coreclr') { try { await fsp.chmod(path.join(dest, 'netcoredbg', 'netcoredbg'), 0o755); } catch {} }
  const check = await resolveAdapter(type);
  return { ok: check.ok, output: check.ok ? `${a.name} installed in ${dest}` : 'Installed files not found after extracting.' };
}

// ---------------- transport ----------------
function attachFraming(id, readable) {
  const rec = sessions.get(id);
  readable.on('data', (chunk) => {
    rec.buffer = Buffer.concat([rec.buffer, chunk]);
    for (;;) {
      const h = rec.buffer.indexOf('\r\n\r\n');
      if (h < 0) return;
      const m = /Content-Length:\s*(\d+)/i.exec(rec.buffer.slice(0, h).toString('ascii'));
      if (!m) { rec.buffer = rec.buffer.slice(h + 4); continue; }
      const len = +m[1];
      if (rec.buffer.length < h + 4 + len) return;
      const body = rec.buffer.slice(h + 4, h + 4 + len).toString('utf8');
      rec.buffer = rec.buffer.slice(h + 4 + len);
      try { const msg = JSON.parse(body); send('dap:message', { id, msg: rec.mapIn ? rec.mapIn(msg) : msg }); } catch {}
    }
  });
}

function closed(id, info) {
  const rec = sessions.get(id);
  if (!rec || rec.closed) return;
  rec.closed = true;
  send('dap:closed', { id, ...info, stderr: (rec.stderr || '').slice(-3000) });
}

function connect(id, port) {
  return new Promise((resolve, reject) => {
    const rec = sessions.get(id);
    const sock = net.connect({ host: '127.0.0.1', port }, () => resolve());
    sock.once('error', reject);
    rec.socket = sock;
    attachFraming(id, sock);
    sock.on('close', () => closed(id, { code: 0 }));
  });
}

async function start({ type, parentId, cwd, pipe, adapterArgs }, owner = 0) {
  const id = nextId++;
  const rec = { id, owner, buffer: Buffer.alloc(0), stderr: '' };
  sessions.set(id, rec);

  // js-debug child sessions connect to the parent's debug server
  if (parentId) {
    const parent = sessions.get(parentId);
    if (!parent || !parent.port) throw new Error('parent debug session is gone');
    rec.port = parent.port;
    rec.parentId = parentId;
    if (parent.ssh) {
      // the parent's js-debug server runs on the remote machine: another stream to it through the SSH connection
      const stream = await require('./remote').openStream(parent.ssh, parent.port);
      Object.assign(rec, { ssh: parent.ssh, mapOut: parent.mapOut, mapIn: parent.mapIn, socket: stream });
      attachFraming(id, stream);
      stream.on('close', () => closed(id, { code: 0 }));
      return { id };
    }
    await connect(id, parent.port);
    return { id };
  }

  // Node.js / Python programs in a remote folder: js-debug / debugpy run on that machine
  if (pipe && pipe.ssh && pipe.adapter) return startRemoteAdapter(id, rec, type, pipe);
  // the debugger runs on a remote machine (ssh://...): its stdin / stdout over an SSH channel, paths mapped both ways
  if (pipe && pipe.ssh) {
    const remote = require('./remote');
    let ch, prefix;
    try { ({ ch, prefix } = await remote.execChannel(pipe.ssh, remote.debuggerCommand(pipe.debugger))); } catch (e) { sessions.delete(id); return { error: `Could not start the debugger on the remote machine: ${e.message}` }; }
    rec.channel = ch; rec.pipe = true; rec.ssh = pipe.ssh;
    rec.mapOut = (json) => remote.toRemotePaths(json);
    rec.mapIn = (msg) => remote.mapPathsIn(msg, prefix);
    ch.stderr.on('data', (d) => {
      let t = d.toString();
      const m = rec.remotePid == null && /@@NOVAPID (\d+)\r?\n/.exec(t);
      if (m) { rec.remotePid = +m[1]; t = t.replace(m[0], ''); }
      if (!t) return;
      rec.stderr = (rec.stderr + t).slice(-8000); send('dap:log', { id, text: t });
    });
    ch.on('close', (code) => closed(id, { code: code == null ? 0 : code }));
    attachFraming(id, ch);
    return { id, name: 'netcoredbg (remote)' };
  }
  const r = await resolveAdapter(type);
  if (!r.ok) { sessions.delete(id); return { error: r.message, missing: r.missing, installable: r.installable, name: r.name }; }
  const spec = r.spec;
  // extra arguments for the adapter process itself (GDB: -iex commands that load Rust's pretty printers)
  if (Array.isArray(adapterArgs) && adapterArgs.length && type === 'gdb') spec.args = [...adapterArgs.map(String), ...spec.args];
  // the debugger runs elsewhere (a container): `docker exec -i <name> /remote_debugger/netcoredbg --interpreter=vscode`
  if (pipe && pipe.program) { spec.command = pipe.program; spec.args = [...(pipe.args || []), pipe.debugger, ...spec.args]; spec.kind = 'stdio'; rec.pipe = true; }
  // a dev container: the folder's local paths ↔ its path in the container, in every message (breakpoints out, frames in)
  if (pipe && pipe.map && pipe.map.local && pipe.map.remote) {
    const { local, remote } = pipe.map;
    const lsep = local.includes('\\') ? '\\' : '/';
    const under = (v, root, ci) => typeof v === 'string' && (ci ? v.toLowerCase() : v).startsWith(ci ? root.toLowerCase() : root) && (v.length === root.length || /[\\/]/.test(v[root.length]));
    const walk = (o, from, to, conv, ci) => {
      if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) { if (under(o[i], from, ci)) o[i] = to + conv(o[i].slice(from.length)); else if (o[i] && typeof o[i] === 'object') walk(o[i], from, to, conv, ci); } return o; }
      if (!o || typeof o !== 'object') return o;
      for (const k of Object.keys(o)) { if (under(o[k], from, ci)) o[k] = to + conv(o[k].slice(from.length)); else if (o[k] && typeof o[k] === 'object') walk(o[k], from, to, conv, ci); }
      return o;
    };
    rec.mapOut = (json) => { try { return JSON.stringify(walk(JSON.parse(json), local, remote, (r) => r.replace(/\\/g, '/'), process.platform === 'win32')); } catch { return json; } };
    rec.mapIn = (msg) => walk(msg, remote, local, (r) => r.replace(/\//g, lsep), false);
  }
  const proc = spawn(spec.command, spec.args, { cwd: cwd || os.homedir(), env: { ...process.env, ...(spec.env || {}) }, windowsHide: true });
  rec.proc = proc;
  proc.stderr.on('data', (d) => { rec.stderr = (rec.stderr + d.toString()).slice(-8000); send('dap:log', { id, text: d.toString() }); });
  proc.on('error', (e) => closed(id, { code: -1, error: e.message }));
  proc.on('exit', (code) => closed(id, { code }));

  if (spec.kind === 'stdio') {
    proc.stdin.on('error', () => {});
    attachFraming(id, proc.stdout);
  } else {
    // server mode: wait for "listening at host:port", then connect
    rec.port = await new Promise((resolve, reject) => {
      let out = '';
      const t = setTimeout(() => reject(new Error(`debug server did not start: ${out || rec.stderr}`)), 20000);
      proc.stdout.on('data', (d) => {
        out += d.toString();
        const m = /listening at [^:\s]+:(\d+)/i.exec(out);
        if (m) { clearTimeout(t); resolve(+m[1]); }
      });
      proc.on('exit', () => { clearTimeout(t); reject(new Error(`debug server exited: ${rec.stderr || out}`)); });
    }).catch((e) => { closed(id, { code: -1, error: e.message }); throw e; });
    await connect(id, rec.port);
  }
  return { id, name: r.name };
}

// js-debug here (downloaded once, like for local programs): its folder is what gets copied to the remote machine
async function localJsDebugDir() {
  const r = await resolveAdapter('pwa-node');
  return r.ok ? path.dirname(path.dirname(r.spec.args[0])) : null;
}
async function startRemoteAdapter(id, rec, type, pipe) {
  const remote = require('./remote');
  const fail = (o) => { sessions.delete(id); return o; };
  let a;
  try {
    const jsDebugDir = type === 'pwa-node' ? await localJsDebugDir() : null;
    if (type === 'pwa-node' && !jsDebugDir) return fail({ error: `${ADAPTERS['pwa-node'].missing} Nova copies it to the remote machine.`, message: `${ADAPTERS['pwa-node'].missing} Nova copies it to the remote machine.`, missing: true, installable: true, name: ADAPTERS['pwa-node'].name });
    a = await remote.debugAdapter(pipe.ssh, type, { jsDebugDir, jsDebugVersion: JS_DEBUG_VERSION, python: pipe.python, onLog: (text) => send('remote:log', { text }) });
  } catch (e) { return fail({ error: `Could not start the debugger on the remote machine: ${e.message}` }); }
  if (a.error) return fail({ error: a.error });
  if (a.missing) return fail({ error: a.message, message: a.message, missing: true, installable: true, remote: true, name: a.name });
  const prefix = remote.parseUri(pipe.ssh).prefix;
  Object.assign(rec, { ssh: pipe.ssh, mapOut: (json) => remote.toRemotePaths(json), mapIn: (msg) => remote.mapPathsIn(msg, prefix) });
  const proc = remote.spawnProcess(pipe.ssh, a.command);
  rec.rproc = proc;
  proc.stderr.on('data', (d) => { const t = String(d); rec.stderr = (rec.stderr + t).slice(-8000); send('dap:log', { id, text: t }); });
  proc.on('error', (e) => closed(id, { code: -1, error: e.message }));
  proc.on('exit', (code) => closed(id, { code }));
  if (a.kind === 'stdio') {
    rec.pipe = true;
    rec.channel = { write: (d) => proc.stdin.write(d), close: () => proc.kill() };
    attachFraming(id, proc.stdout);
    return { id, name: a.name };
  }
  // js-debug's server: it prints the port it listens on there; DAP goes through an SSH stream to that port
  try {
    rec.port = await new Promise((resolve, reject) => {
      let out = '';
      const t = setTimeout(() => reject(new Error(`the debug server did not start there: ${out || rec.stderr}`)), 30000);
      proc.stdout.on('data', (d) => { out += String(d); const m = /listening at [^:\s]+:(\d+)/i.exec(out); if (m) { clearTimeout(t); resolve(+m[1]); } });
      proc.on('exit', () => { clearTimeout(t); reject(new Error(`the debug server ended there: ${rec.stderr || out}`)); });
    });
    const stream = await remote.openStream(pipe.ssh, rec.port);
    rec.socket = stream;
    attachFraming(id, stream);
    stream.on('close', () => closed(id, { code: 0 }));
  } catch (e) { proc.kill(); return fail({ error: `Could not start the debugger on the remote machine: ${e.message}` }); }
  return { id, name: a.name };
}

function write(id, msg) {
  const rec = sessions.get(id);
  if (!rec || rec.closed) return false;
  const json = rec.mapOut ? rec.mapOut(JSON.stringify(msg)) : JSON.stringify(msg);
  const data = `Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}`;
  if (rec.channel) rec.channel.write(data);
  else if (rec.socket) rec.socket.write(data);
  else if (rec.proc) rec.proc.stdin.write(data);
  return true;
}

function kill(id) {
  const rec = sessions.get(id);
  if (!rec) return;
  sessions.delete(id);
  try { if (rec.socket) rec.socket.destroy(); } catch {}
  // a remote debugger: ask it to end the program (terminateDebuggee), then close the channel
  // a remote debugger: ask it to end the program, then end its process group there and close the channel
  try {
    if (rec.channel) {
      const j = JSON.stringify({ seq: 999999, type: 'request', command: 'disconnect', arguments: { terminateDebuggee: true } });
      rec.channel.write(`Content-Length: ${Buffer.byteLength(j)}\r\n\r\n${j}`);
      setTimeout(() => {
        if (rec.remotePid && !rec.rproc) require('./remote').killGroup(rec.ssh, rec.remotePid).catch(() => {});
        try { rec.channel.close(); } catch {}
      }, 500);
    }
  } catch {}
  // js-debug's server on the remote machine (root session): end its process group there (the program is in it)
  if (rec.rproc && !rec.channel) setTimeout(() => rec.rproc.kill(), 300);
  if (rec.proc && rec.proc.exitCode === null) {
    try { if (isWin) spawn('taskkill', ['/pid', String(rec.proc.pid), '/T', '/F'], { windowsHide: true }); else rec.proc.kill(); } catch {}
  }
  closed(id, { code: 0 });
}

// the debug adapter's process (child sessions share their parent's): the program runs under it
function adapterPid(id) {
  const rec = sessions.get(id);
  if (!rec) return null;
  if (rec.proc) return rec.proc.pid;
  return rec.parentId ? adapterPid(rec.parentId) : null;
}

// the remote debugger's pid on its machine (ssh sessions; the program runs under it)
function remotePid(id) {
  const rec = sessions.get(id);
  if (!rec) return null;
  return rec.remotePid || (rec.rproc && rec.rproc.pid) || (rec.parentId ? remotePid(rec.parentId) : null);
}
module.exports = {
  adapterPid, resolveAdapter, remotePid,
  ADAPTERS,
  register({ ipcMain, send: s, app: a }) {
    send = s; app = a;
    ipcMain.handle('dap:start', async (ev, opts) => { try { return await start(opts, ev.sender.id); } catch (e) { return { error: e.message }; } });
    ipcMain.on('dap:send', (_e, id, msg) => write(id, msg));
    ipcMain.handle('dap:kill', (_e, id) => kill(id));
    ipcMain.handle('dap:resolve', (_e, type) => resolveAdapter(type));
    ipcMain.handle('dap:install', (_e, type, pipe) => install(type, pipe));
    // run a command and capture its output (used for "dotnet msbuild -getProperty:TargetPath")
    ipcMain.handle('proc:capture', (_e, command, cwd) => {
      const remote = require('./remote');
      if (remote.isRemote(cwd)) return remote.runCapture(cwd, command, { DOTNET_CLI_UI_LANGUAGE: 'en', DOTNET_NOLOGO: '1' }).catch((e) => ({ ok: false, code: -1, stdout: '', stderr: e.message }));
      return run(command, { cwd });
    });
  },
  windowClosed(owner) { for (const [id, s] of [...sessions]) if (s.owner === owner) kill(id); },
  dispose() { for (const id of [...sessions.keys()]) kill(id); }
};
