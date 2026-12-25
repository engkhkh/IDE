// Nova IDE - Ruby debugger: the debug gem (rdbg, bundled with Ruby 3.1+) speaks the Debug Adapter Protocol on a TCP
// port. This adapter starts `rdbg --open --port N -- script.rb` at launch, connects, and passes the messages through.
// launch { program, args, cwd, env, rdbg, ruby, stopOnEntry }
'use strict';
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { createServer } = require('./dapserver');

let proc = null;
let sock = null;
let seq = 1;
const fromClient = new Map(); // our seq to rdbg -> client request
let launchReq = null;
let initArgs = {};
let buf = Buffer.alloc(0);
let ended = false;
let stopOnEntry = false;
let firstStop = true;
let configured = false;
let pendingGo = null;

function toRdbg(msg) {
  const json = JSON.stringify(msg);
  sock.write(`Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}`);
}
function forward(req) {
  const s = seq++;
  fromClient.set(s, req);
  toRdbg({ ...req, seq: s });
}
function onRdbg(msg) {
  if (msg.type === 'response') {
    const req = fromClient.get(msg.request_seq);
    fromClient.delete(msg.request_seq);
    if (req === 'init') return;
    if (req === 'attach') { if (launchReq) dap.respond(launchReq, {}, msg.success ? null : new Error(msg.message || 'rdbg refused')); return; }
    if (req) dap.respond(req, msg.body, msg.success ? null : new Error(msg.message || 'failed'));
    return;
  }
  if (msg.type === 'event') {
    // rdbg --open stops where the script starts: go on (once the breakpoints are set) unless stopOnEntry
    if (msg.event === 'stopped' && firstStop) {
      firstStop = false;
      if (!stopOnEntry) { const go = () => toRdbg({ seq: seq++, type: 'request', command: 'continue', arguments: { threadId: msg.body.threadId } }); if (configured) go(); else pendingGo = go; return; }
      msg.body.reason = 'entry';
    }
    if (msg.event === 'output' && /Ruby REPL: You can run|Note that output to the STDOUT|^\[experimental\]|`,COMMAND`|`,help` to list/m.test((msg.body && msg.body.output) || '')) return;
    if (msg.event === 'terminated' || msg.event === 'exited') ended = true;
    dap.event(msg.event, msg.body);
  }
}
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const connect = (port) => new Promise((resolve, reject) => {
  let tries = 0;
  const attempt = () => {
    const c = net.connect(port, '127.0.0.1');
    c.once('connect', () => resolve(c));
    c.once('error', () => { if (++tries > 100) reject(new Error('rdbg did not open its port')); else setTimeout(attempt, 100); });
  };
  attempt();
});

const pass = (args, req) => { if (!sock) throw new Error('not started'); forward(req); return undefined; };
const handlers = {
  initialize: (a) => {
    initArgs = a;
    return { supportsConfigurationDoneRequest: true, supportsConditionalBreakpoints: true, supportsEvaluateForHovers: true, supportsTerminateRequest: true, supportsHitConditionalBreakpoints: true };
  },
  launch: async (a, req) => {
    launchReq = req;
    const port = await freePort();
    const rdbg = a.rdbg || 'rdbg';
    const args = ['--open', '--host', '127.0.0.1', '--port', String(port), '--', a.program, ...(a.args || [])];
    // the script's output unbuffered (a pipe is not a terminal): it shows as it happens, and none is lost at the end
    const env = { ...process.env, ...(a.env || {}), RUBY_DEBUG_NO_COLOR: '1' };
    try {
      const sync = path.join(require('os').tmpdir(), 'nova-ruby-sync.rb');
      require('fs').writeFileSync(sync, '$stdout.sync = true\n$stderr.sync = true\n');
      if (!/\s/.test(sync)) env.RUBYOPT = `${env.RUBYOPT ? `${env.RUBYOPT} ` : ''}-r${sync}`;
    } catch { /* buffered then */ }
    proc = spawn(rdbg, args, { cwd: a.cwd || path.dirname(a.program), env, windowsHide: true, shell: process.platform === 'win32' });
    proc.stdout.on('data', (d) => dap.output(d.toString(), 'stdout'));
    proc.stderr.on('data', (d) => { const t = d.toString().split('\n').filter((l) => l && !/^DEBUGGER:/.test(l)).join('\n'); if (t) dap.output(`${t}\n`, 'stderr'); });
    proc.on('error', (e) => { dap.output(`${e.message}: install Ruby 3.1+ (rdbg comes with it) or gem install debug\n`, 'stderr'); if (!ended) { ended = true; dap.event('terminated'); } });
    proc.on('exit', (code) => { if (!ended) { ended = true; dap.event('exited', { exitCode: code || 0 }); dap.event('terminated'); } });
    sock = await connect(port);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const i = buf.indexOf('\r\n\r\n');
        if (i < 0) return;
        const m = /Content-Length:\s*(\d+)/i.exec(buf.slice(0, i).toString());
        const n = m ? +m[1] : 0;
        if (buf.length < i + 4 + n) return;
        const msg = JSON.parse(buf.slice(i + 4, i + 4 + n).toString('utf8'));
        buf = buf.slice(i + 4 + n);
        onRdbg(msg);
      }
    });
    sock.on('close', () => { if (!ended) { ended = true; dap.event('terminated'); } });
    const s1 = seq++;
    fromClient.set(s1, 'init');
    toRdbg({ seq: s1, type: 'request', command: 'initialize', arguments: { ...initArgs, adapterID: 'rdbg' } });
    const s2 = seq++;
    fromClient.set(s2, 'attach');
    toRdbg({ seq: s2, type: 'request', command: 'attach', arguments: { ...a, type: 'rdbg', localfs: true } });
    stopOnEntry = !!a.stopOnEntry;
    return undefined; // answered when rdbg answers attach
  },
  disconnect: (a, req) => {
    if (sock && !ended) forward(req); else dap.respond(req, {});
    // the script may still be writing its (buffered) output: let it end on its own, then stop it
    const bye = () => process.exit(0);
    if (!proc || proc.exitCode != null) { setTimeout(bye, 100); return undefined; }
    proc.once('exit', () => setTimeout(bye, 100));
    setTimeout(() => { if (proc.exitCode == null) proc.kill(); setTimeout(bye, 300); }, ended ? 3000 : 500);
    return undefined;
  }
};
handlers.configurationDone = (a, req) => { configured = true; forward(req); if (pendingGo) { const g = pendingGo; pendingGo = null; setTimeout(g, 50); } return undefined; };
// rdbg needs a context for evaluate: watch unless said
handlers.evaluate = (a, req) => { forward({ ...req, arguments: { ...a, context: a.context || 'watch' } }); return undefined; };
for (const c of ['setBreakpoints', 'setExceptionBreakpoints', 'setFunctionBreakpoints', 'threads', 'stackTrace', 'scopes', 'variables', 'continue', 'next', 'stepIn', 'stepOut', 'pause', 'terminate', 'source', 'completions', 'setVariable']) handlers[c] = pass;
const dap = createServer(handlers);
