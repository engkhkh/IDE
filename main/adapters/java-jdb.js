// Nova IDE - Java debugger: a Debug Adapter Protocol adapter on top of jdb (in every JDK). The program runs in its
// own JVM with JDWP (java -agentlib:jdwp=...,suspend=y): its output stays apart from jdb's, which attaches to it.
// launch { mainClass, classPaths, sourcePaths, args, cwd, env, vmArgs, javaHome, stopOnEntry }
// Breakpoints (line, conditional by evaluation), stack, locals and arguments with objects / arrays to expand,
// evaluate (jdb print), step in / over / out, continue, pause.
'use strict';
const net = require('net');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createServer } = require('./dapserver');

let vm = null; // the debuggee JVM
let jdb = null;
let out = ''; // jdb output not yet taken
const queue = []; // { cmd, resolve }
let busy = null;
let launchArgs = null;
let configured = false;
let started = false;
let ended = false;
let stopped = false;
let vars = new Map();
let nextRef = 1;
let frames = [];
let currentFrame = 1; // jdb's frame (1 = top)
const bps = new Map(); // file -> [{ line, cls, condition }]
const conditional = new Map(); // "cls:line" -> condition

const PROMPT = /(?:^|\n)(?:> |[\w$.\-<> ]+\[\d+\] )$/;
const isNoise = (l) => /^Picked up (JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS)/.test(l);
const bin = (name) => {
  const home = (launchArgs && launchArgs.javaHome) || process.env.JAVA_HOME;
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  return home && fs.existsSync(path.join(home, 'bin', exe)) ? path.join(home, 'bin', exe) : name;
};

// the class of a source file: its package + the file name (a top-level class)
function classOf(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* unsaved */ }
  const pkg = (/^\s*package\s+([\w.]+)\s*;/m.exec(text) || [])[1];
  if (/\.kt$/i.test(file)) {
    // Kotlin: the class declared with the file's name, else the file facade class (FileKt)
    const base = path.basename(file).replace(/\.kt$/i, '');
    const declared = new RegExp(`\\b(class|object)\\s+${base}\\b`).test(text);
    return `${pkg ? `${pkg}.` : ''}${declared ? base : `${base}Kt`}`;
  }
  return `${pkg ? `${pkg}.` : ''}${path.basename(file).replace(/\.java$/i, '')}`;
}
// and back: the source of a frame "app.Main.twice (Main.java:5)"
function sourceOf(cls, fileName) {
  const pkgPath = cls.split('.').slice(0, -1).join(path.sep);
  for (const sp of (launchArgs && launchArgs.sourcePaths) || []) {
    const f = path.join(sp, pkgPath, fileName);
    if (fs.existsSync(f)) return f;
    const k = path.join(sp, pkgPath, fileName.replace(/\.java$/, '.kt'));
    if (fs.existsSync(k)) return k;
  }
  for (const [f] of bps) if (path.basename(f) === fileName) return f;
  return null;
}

// ---------------- jdb ----------------
function onJdb(text) {
  out += text.replace(/\r/g, '');
  if (!PROMPT.test(out)) return;
  const chunk = out;
  out = '';
  scanEvents(chunk);
  if (busy) { const b = busy; busy = null; b.resolve(chunk.replace(PROMPT, '').replace(/^(?:> |[\w$.\-<>]+\[\d+\] )+/, '')); pump(); }
}
function pump() {
  if (busy || !queue.length || !jdb) return;
  busy = queue.shift();
  jdb.stdin.write(`${busy.cmd}\n`);
}
const cmd = (c) => new Promise((resolve) => { queue.push({ cmd: c, resolve }); pump(); });
// commands that let the program run: no answer to wait for, the stop comes as an event
function go(c) { stopped = false; vars = new Map(); nextRef = 1; currentFrame = 1; if (jdb) jdb.stdin.write(`${c}\n`); }

let vmStarted = null;
let attachMode = false;
async function scanEvents(chunk) {
  // launch: the program is suspended at its start ("VM Started"); attach (Android, a remote JVM): the first prompt
  if (vmStarted && (/VM Started/.test(chunk) || (attachMode && PROMPT.test(chunk)))) { const r = vmStarted; vmStarted = null; r(); return; }
  let m = /(Breakpoint hit|Step completed): "thread=([^"]+)", ([\w$.<>]+)\(\), line=(\d+)/.exec(chunk);
  if (m) {
    const where = m[3].split('.');
    const cls = where.slice(0, -1).join('.');
    const key = `${cls}:${m[4]}`;
    // a conditional breakpoint: evaluate, go on when false
    if (m[1] === 'Breakpoint hit' && conditional.has(key)) {
      stopped = true;
      const r = await cmd(`print ${conditional.get(key)}`);
      if (!/=\s*true\s*$/m.test(r)) { go('cont'); return; }
    }
    stopped = true;
    dap.event('stopped', { reason: m[1] === 'Breakpoint hit' ? 'breakpoint' : 'step', threadId: 1, allThreadsStopped: true });
    return;
  }
  if ((m = /Exception occurred: ([\w$.]+) \((uncaught|caught)\)/.exec(chunk))) {
    stopped = true;
    dap.event('stopped', { reason: 'exception', description: m[1], text: m[1], threadId: 1, allThreadsStopped: true });
    return;
  }
  if (/The application exited|The application has been disconnected/.test(chunk)) end();
}
function end(code) {
  if (ended) return;
  ended = true;
  setTimeout(() => { dap.event('exited', { exitCode: code == null ? (vm && vm.exitCode) || 0 : code }); dap.event('terminated'); }, 150);
}

// ---------------- values ----------------
// "x = 21", "p = instance of app.Point(id=466)", "s = \"nova\"", "arr = instance of int[3] (id=465)"
function parseAssignments(text) {
  const res = [];
  for (const line of text.split('\n')) {
    const m = /^\s*([\w$]+)\s*=\s*(.*)$/.exec(line);
    if (m) res.push({ name: m[1], value: m[2].trim() });
  }
  return res;
}
const expandable = (v) => /^instance of /.test(v) && !/^instance of java\.lang\.(String|Integer|Long|Double|Float|Short|Byte|Character|Boolean)\b/.test(v);
const pretty = (v) => {
  let m = /^instance of ([\w$.]+)\[(\d+)\] \(id=\d+\)$/.exec(v);
  if (m) return `${m[1]}[${m[2]}]`;
  m = /^instance of ([\w$.]+)\(id=(\d+)\)$/.exec(v);
  if (m) return `${m[1].split('.').pop()} (id=${m[2]})`;
  return v;
};
function mkVar(name, value, evalName) {
  let ref = 0;
  if (expandable(value)) { ref = nextRef++; vars.set(ref, { kind: 'dump', expr: evalName, frame: currentFrameFor }); }
  return { name, value: pretty(value), variablesReference: ref, evaluateName: evalName, type: (/^instance of ([\w$.\[\]0-9]+)/.exec(value) || [])[1] };
}
let currentFrameFor = 1;
// run commands in a frame other than the top: up n … down n
async function inFrame(frame, fn) {
  if (frame > 1) await cmd(`up ${frame - 1}`);
  try { return await fn(); } finally { if (frame > 1) await cmd(`down ${frame - 1}`); }
}
// dump of an object: "{\n    x: 3\n    y: 4\n}", of an array: "{\n1, 2, 3\n}"
function parseDump(text, expr) {
  const body = (/=\s*\{([\s\S]*)\}\s*$/.exec(text.trim()) || [])[1];
  if (body == null) return [];
  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean);
  const fields = lines.map((l) => /^([\w$.]+):\s*(.*)$/.exec(l)).filter(Boolean);
  if (fields.length) return fields.map((f) => { const n = f[1].split('.').pop(); return mkVar(n, f[2], `${expr}.${n}`); });
  // an array: comma-separated values (strings quoted)
  const items = (lines.join(' ').match(/"(?:[^"\\]|\\.)*"|instance of [^,]+?\(id=\d+\)|[^,]+/g) || []).map((x) => x.trim()).filter(Boolean);
  return items.slice(0, 500).map((x, i) => mkVar(`[${i}]`, x, `${expr}[${i}]`));
}

// ---------------- launch ----------------
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
async function start() {
  const a = launchArgs;
  const port = await freePort();
  const cp = (a.classPaths || ['.']).join(path.delimiter);
  const vmArgs = [`-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:${port}`, ...(a.vmArgs || []), '-cp', cp, a.mainClass, ...(a.args || [])];
  vm = spawn(bin('java'), vmArgs, { cwd: a.cwd, env: { ...process.env, ...(a.env || {}) }, windowsHide: true });
  let listening = false;
  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the JVM did not start listening for the debugger')), 20000);
    const part = { stdout: '', stderr: '' };
    const watch = (d, cat) => {
      const text = part[cat] + d.toString();
      const cut = text.lastIndexOf('\n') + 1;
      part[cat] = text.slice(cut);
      for (const line of text.slice(0, cut).split(/(?<=\n)/)) {
        if (isNoise(line)) continue;
        if (!listening && /Listening for transport dt_socket at address/.test(line)) { listening = true; clearTimeout(t); resolve(); continue; }
        dap.output(line, cat);
      }
    };
    vm.stdout.on('data', (d) => watch(d, 'stdout'));
    vm.stderr.on('data', (d) => watch(d, 'stderr'));
    vm.on('error', (e) => { clearTimeout(t); reject(new Error(`${e.message} (is a JDK installed and on PATH?)`)); });
    vm.on('exit', (code) => { clearTimeout(t); if (!listening) reject(new Error(`the JVM exited (${code})`)); setTimeout(() => end(code), 300); });
  });
  await ready;
  const attached = new Promise((r) => { vmStarted = r; });
  jdb = spawn(bin('jdb'), ['-attach', `127.0.0.1:${port}`, ...((a.sourcePaths || []).length ? ['-sourcepath', a.sourcePaths.join(path.delimiter)] : [])], { cwd: a.cwd, env: process.env, windowsHide: true });
  jdb.stdout.on('data', (d) => onJdb(d.toString()));
  jdb.stderr.on('data', (d) => { const t = d.toString().split('\n').filter((l) => l && !isNoise(l)).join('\n'); if (t) dap.output(`${t}\n`, 'console'); });
  jdb.on('exit', () => end());
  jdb.on('error', (e) => { dap.output(`jdb: ${e.message}\n`, 'stderr'); end(); });
  // jdb attached ("VM Started", the program suspended), then the breakpoints, then run
  await attached;
  for (const [, list] of bps) for (const b of list) await cmd(`stop at ${b.cls}:${b.line}`);
  started = true;
  if (a.stopOnEntry) await cmd(`stop in ${a.mainClass}.main`);
  go('run');
}

// attach { host, port, sourcePaths }: a JVM / Android app already listening for a debugger (adb forward tcp:N jdwp:PID)
async function attachTo() {
  const a = launchArgs;
  attachMode = true;
  const attached = new Promise((r) => { vmStarted = r; });
  jdb = spawn(bin('jdb'), ['-attach', `${a.host || 'localhost'}:${a.port}`, ...((a.sourcePaths || []).length ? ['-sourcepath', a.sourcePaths.join(path.delimiter)] : [])], { cwd: a.cwd, env: process.env, windowsHide: true });
  jdb.stdout.on('data', (d) => onJdb(d.toString()));
  jdb.stderr.on('data', (d) => { const t = d.toString().split('\n').filter((l) => l && !isNoise(l)).join('\n'); if (t) dap.output(`${t}\n`, 'console'); });
  jdb.on('exit', () => end());
  jdb.on('error', (e) => { dap.output(`jdb: ${e.message}\n`, 'stderr'); end(); });
  const t = setTimeout(() => { if (vmStarted) { dap.output(`Could not attach to ${a.host || 'localhost'}:${a.port}\n`, 'stderr'); end(1); } }, 20000);
  await attached;
  clearTimeout(t);
  for (const [, list] of bps) for (const b of list) await cmd(`stop at ${b.cls}:${b.line}`);
  started = true;
  dap.output(`Attached to ${a.host || 'localhost'}:${a.port}\n`, 'console');
  go('cont');
}

const dap = createServer({
  initialize: () => {
    setTimeout(() => dap.event('initialized'), 0);
    return { supportsConfigurationDoneRequest: true, supportsConditionalBreakpoints: true, supportsEvaluateForHovers: true, supportsTerminateRequest: true };
  },
  launch: (a) => {
    launchArgs = a;
    if (!a.mainClass) throw new Error('No main class to debug');
    if (configured) start().catch((e) => { dap.output(`${e.message}\n`, 'stderr'); end(1); });
    return {};
  },
  attach: (a) => {
    launchArgs = { ...a, attach: true };
    if (!a.port) throw new Error('No port to attach to');
    if (configured) attachTo().catch((e) => { dap.output(`${e.message}\n`, 'stderr'); end(1); });
    return {};
  },
  setBreakpoints: async (a) => {
    const file = a.source && a.source.path;
    const cls = classOf(file);
    const old = bps.get(file) || [];
    const now = (a.breakpoints || []).map((b) => ({ line: b.line, cls, condition: b.condition }));
    bps.set(file, now);
    for (const b of old) conditional.delete(`${b.cls}:${b.line}`);
    for (const b of now) if (b.condition) conditional.set(`${b.cls}:${b.line}`, b.condition);
    if (started && !ended) {
      for (const b of old) if (!now.some((x) => x.line === b.line)) await cmd(`clear ${b.cls}:${b.line}`);
      for (const b of now) if (!old.some((x) => x.line === b.line)) await cmd(`stop at ${b.cls}:${b.line}`);
    }
    return { breakpoints: now.map((b) => ({ verified: true, line: b.line })) };
  },
  setExceptionBreakpoints: () => ({}),
  configurationDone: () => { configured = true; if (launchArgs && !started) (launchArgs.attach ? attachTo() : start()).catch((e) => { dap.output(`${e.message}\n`, 'stderr'); end(1); }); return {}; },
  threads: () => ({ threads: [{ id: 1, name: 'main' }] }),
  stackTrace: async () => {
    if (!stopped) return { stackFrames: [], totalFrames: 0 };
    const r = await cmd('where');
    frames = [];
    for (const m of r.matchAll(/\[(\d+)\] ([\w$.<>]+) \((?:([\w$]+\.java):(\d+)|([^)]*))\)/g)) {
      const parts = m[2].split('.');
      const cls = parts.slice(0, -1).join('.');
      const src = m[3] ? sourceOf(cls, m[3]) : null;
      frames.push({ id: +m[1], name: `${parts.slice(-2).join('.')}`, line: m[4] ? +m[4] : 0, column: 1, source: src ? { name: path.basename(src), path: src } : (m[3] ? { name: m[3] } : undefined), presentationHint: m[3] ? 'normal' : 'subtle' });
    }
    return { stackFrames: frames, totalFrames: frames.length };
  },
  scopes: (a) => {
    const ref = nextRef++;
    vars.set(ref, { kind: 'locals', frame: a.frameId || 1 });
    return { scopes: [{ name: 'Locals', variablesReference: ref, expensive: false }] };
  },
  variables: async (a) => {
    const v = vars.get(a.variablesReference);
    if (!v || !stopped) return { variables: [] };
    currentFrameFor = v.frame;
    if (v.kind === 'locals') {
      const text = await inFrame(v.frame, () => cmd('locals'));
      if (/Local variable information not available/.test(text)) return { variables: [{ name: '(no local variable information: compile with javac -g)', value: '', variablesReference: 0 }] };
      return { variables: parseAssignments(text).map((x) => mkVar(x.name, x.value, x.name)) };
    }
    const text = await inFrame(v.frame, () => cmd(`dump ${v.expr}`));
    return { variables: parseDump(text, v.expr) };
  },
  evaluate: async (a) => {
    if (!stopped) throw new Error('not stopped');
    const frame = a.frameId || 1;
    currentFrameFor = frame;
    const text = await inFrame(frame, () => cmd(`print ${a.expression}`));
    const m = /^\s*.*?\s=\s([\s\S]*?)\s*$/.exec(text.trim().split('\n').pop());
    if (!m || /ParseException|Name unknown|not a valid|Error/.test(text) && !m) throw new Error(text.trim() || 'cannot evaluate');
    if (/ParseException|Name unknown|Exception/.test(text)) throw new Error(text.trim().split('\n')[0].replace(/^com\.sun\.tools\.example\.debug\.expr\.ParseException: /, ''));
    const value = m[1];
    const r = mkVar(a.expression, value, a.expression);
    return { result: r.value, type: r.type, variablesReference: r.variablesReference };
  },
  continue: () => { go('cont'); return { allThreadsContinued: true }; },
  next: () => { go('next'); return {}; },
  stepIn: () => { go('step'); return {}; },
  stepOut: () => { go('step up'); return {}; },
  pause: () => { if (jdb) jdb.stdin.write('suspend\n'); stopped = true; setTimeout(() => dap.event('stopped', { reason: 'pause', threadId: 1, allThreadsStopped: true }), 200); return {}; },
  terminate: () => {
    if (vm && vm.exitCode == null) vm.kill();
    else if (attachMode && jdb) { try { jdb.stdin.write('exit\n'); } catch { /* gone */ } setTimeout(() => end(0), 500); }
    return {};
  },
  disconnect: () => {
    try { if (jdb) jdb.stdin.write('exit\n'); } catch { /* gone */ }
    if (vm && vm.exitCode == null) vm.kill();
    setTimeout(() => { if (jdb) jdb.kill(); process.exit(0); }, 300);
    return {};
  }
});
