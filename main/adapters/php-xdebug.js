// Nova IDE - PHP debugger: a Debug Adapter Protocol adapter for Xdebug (DBGp protocol over TCP).
// launch { program, args, cwd, env, php, port, server: { docRoot, port } }: Nova listens for Xdebug on `port`
// (default 9003), starts php with Xdebug's step-debug mode on, and turns DBGp into DAP: breakpoints (also
// conditional), stack, Locals / Superglobals / User constants, nested arrays and objects, evaluate, step in / over /
// out, continue. A web site (server) runs in php -S: every request is a new Xdebug connection, handled in turn.
'use strict';
const net = require('net');
const { spawn } = require('child_process');
const path = require('path');
const { pathToFileURL, fileURLToPath } = require('url');
const { createServer } = require('./dapserver');

let php = null; // the php process
let srv = null; // the TCP server Xdebug connects to
let conn = null; // the current DBGp connection
let txid = 1;
const pending = new Map(); // txid -> resolve
let bps = new Map(); // file -> [{ line, condition }]
let vars = new Map(); // variablesReference -> { kind: 'ctx', ctx, depth } | { kind: 'prop', fullname, depth }
let nextRef = 1;
let stopOnEntry = false;
let configured = false;
let launchArgs = null;
let exited = false;

// ---------------- DBGp ----------------
const attrs = (s) => { const o = {}; for (const m of s.matchAll(/([\w:]+)="([^"]*)"/g)) o[m[1]] = m[2].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'); return o; };
function send(cmd, args = '', data = null) {
  return new Promise((resolve) => {
    if (!conn) return resolve({ attrs: {}, body: '' });
    const id = txid++;
    pending.set(id, resolve);
    conn.write(`${cmd} -i ${id}${args ? ` ${args}` : ''}${data != null ? ` -- ${Buffer.from(String(data)).toString('base64')}` : ''}\0`);
  });
}
function onPacket(xml) {
  const head = /<(init|response|stream|notify)\b([^>]*)>/.exec(xml);
  if (!head) return;
  if (head[1] === 'init') return onInit(attrs(head[2]));
  if (head[1] === 'stream') {
    const m = /<stream\b[^>]*>([\s\S]*?)<\/stream>/.exec(xml);
    if (m) dap.output(Buffer.from(m[1].replace(/<!\[CDATA\[|\]\]>/g, ''), 'base64').toString(), 'stdout');
    return;
  }
  if (head[1] !== 'response') return;
  const a = attrs(head[2]);
  const r = pending.get(+a.transaction_id);
  pending.delete(+a.transaction_id);
  if (r) r({ attrs: a, body: xml });
}
// a property element (with its children) -> { name, fullname, type, value, children, numchildren }
function parseProps(xml) {
  const out = [];
  let i = 0;
  const re = /<property\b([^>]*?)(\/?)>/g;
  // walk top-level properties only, keeping nested ones inside
  for (;;) {
    re.lastIndex = i;
    const m = re.exec(xml);
    if (!m) break;
    const a = attrs(m[1]);
    let inner = '';
    let end = m.index + m[0].length;
    if (!m[2]) {
      let depth = 1;
      const tag = /<(\/?)property\b[^>]*?(\/?)>/g;
      tag.lastIndex = end;
      let t;
      while ((t = tag.exec(xml))) {
        if (t[2]) continue;
        depth += t[1] ? -1 : 1;
        if (!depth) { inner = xml.slice(end, t.index); end = t.index + t[0].length; break; }
      }
    }
    const kids = /<property\b/.test(inner) ? parseProps(inner) : [];
    const name = /<name\b[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/name>/.exec(inner);
    const full = /<fullname\b[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/fullname>/.exec(inner);
    const val = /<value\b[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/value>/.exec(inner);
    const raw = kids.length || !inner.trim() ? '' : (val ? val[1] : inner.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, '').trim());
    const dec = (s, enc) => (enc === 'base64' ? Buffer.from(s, 'base64').toString() : s);
    out.push({
      name: name ? Buffer.from(name[1], 'base64').toString() : a.name,
      fullname: full ? Buffer.from(full[1], 'base64').toString() : a.fullname,
      type: a.type, classname: a.classname, children: a.children === '1', numchildren: +(a.numchildren || 0),
      value: dec(raw, a.encoding), kids
    });
    i = end;
  }
  return out;
}
const fmt = (p) => {
  if (p.type === 'array') return `array(${p.numchildren})`;
  if (p.type === 'object') return `${p.classname || 'object'}`;
  if (p.type === 'string') return JSON.stringify(p.value);
  if (p.type === 'null') return 'null';
  if (p.type === 'bool') return p.value === '1' ? 'true' : 'false';
  if (p.type === 'uninitialized') return 'uninitialized';
  return p.value;
};
const toVar = (p) => {
  let ref = 0;
  if (p.children) { ref = nextRef++; vars.set(ref, { kind: 'prop', fullname: p.fullname }); }
  return { name: p.name, value: fmt(p), type: p.classname || p.type, variablesReference: ref, evaluateName: p.fullname };
};

async function setBreakpointsOn(file) {
  // remove the old ones for the file, set the new
  const list = await send('breakpoint_list');
  for (const m of list.body.matchAll(/<breakpoint\b([^>]*)>/g)) {
    const a = attrs(m[1]);
    if (a.filename && a.filename.toLowerCase() === pathToFileURL(file).href.toLowerCase()) await send('breakpoint_remove', `-d ${a.id}`);
  }
  const out = [];
  for (const b of bps.get(file) || []) {
    const type = b.condition ? 'conditional' : 'line';
    const r = await send('breakpoint_set', `-t ${type} -f ${pathToFileURL(file).href} -n ${b.line}`, b.condition || null);
    out.push({ verified: !/<error/.test(r.body), line: b.line });
  }
  return out;
}

async function onInit(a) {
  await send('feature_set', '-n max_depth -v 1');
  await send('feature_set', '-n max_children -v 200');
  await send('feature_set', '-n max_data -v 10000');
  await send('feature_set', '-n show_hidden -v 1');
  for (const f of bps.keys()) await setBreakpointsOn(f);
  if (!a.fileuri) return;
  if (stopOnEntry) { await send('step_into'); dap.event('stopped', { reason: 'entry', threadId: 1, allThreadsStopped: true }); return; }
  resume('run');
}
// run / step: the answer comes when PHP stops again (break) or ends (stopping)
async function resume(cmd) {
  vars = new Map(); nextRef = 1;
  const r = await send(cmd);
  const st = r.attrs.status;
  if (st === 'break') {
    const reason = cmd === 'run' ? 'breakpoint' : 'step';
    dap.event('stopped', { reason, threadId: 1, allThreadsStopped: true });
  } else if (st === 'stopping' || st === 'stopped') {
    await send('run').catch(() => {});
    if (conn) { conn.end(); conn = null; }
  }
}

function listen(port) {
  return new Promise((resolve, reject) => {
    srv = net.createServer((sock) => {
      if (conn) { sock.end(); return; } // one request at a time
      conn = sock;
      let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        for (;;) {
          const z = buf.indexOf(0);
          if (z < 0) return;
          const len = +buf.slice(0, z).toString();
          if (buf.length < z + 1 + len + 1) return;
          const xml = buf.slice(z + 1, z + 1 + len).toString('utf8');
          buf = buf.slice(z + 1 + len + 1);
          onPacket(xml);
        }
      });
      sock.on('close', () => { if (conn === sock) conn = null; for (const r of pending.values()) r({ attrs: {}, body: '' }); pending.clear(); if (launchArgs && launchArgs.server) dap.event('continued', { threadId: 1, allThreadsContinued: true }); });
      sock.on('error', () => {});
    });
    srv.on('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve(srv.address().port));
  });
}

const dap = createServer({
  initialize: () => {
    setTimeout(() => dap.event('initialized'), 0);
    return { supportsConfigurationDoneRequest: true, supportsConditionalBreakpoints: true, supportsEvaluateForHovers: true, supportsSetVariable: false, supportsTerminateRequest: true };
  },
  launch: async (a) => {
    launchArgs = a;
    stopOnEntry = !!a.stopOnEntry;
    const port = await listen(a.port || 0);
    const exe = a.php || 'php';
    const xd = ['-dxdebug.mode=debug', '-dxdebug.start_with_request=yes', `-dxdebug.client_port=${port}`, '-dxdebug.client_host=127.0.0.1'];
    const args = a.server ? [...xd, '-S', `localhost:${a.server.port || 8000}`, '-t', a.server.docRoot || '.'] : [...xd, a.program, ...(a.args || [])];
    // a .php file needs Xdebug: if php has no Xdebug, say how to install it
    const check = await new Promise((r) => { const p = spawn(exe, ['-m'], { windowsHide: true }); let o = ''; p.stdout.on('data', (d) => { o += d; }); p.on('close', () => r(o)); p.on('error', () => r('')); });
    if (!/^Xdebug$/mi.test(check)) {
      throw new Error(check ? 'PHP has no Xdebug extension. Install it: Windows — download php_xdebug.dll for your PHP from xdebug.org/download and add zend_extension=xdebug to php.ini; Linux — sudo apt install php-xdebug (or pecl install xdebug).' : `${exe} was not found: install PHP or set "phpPath" in settings.`);
    }
    const start = () => {
      php = spawn(exe, args, { cwd: a.cwd || path.dirname(a.program || '.'), env: { ...process.env, ...(a.env || {}) }, windowsHide: true });
      php.stdout.on('data', (d) => dap.output(d.toString(), 'stdout'));
      php.stderr.on('data', (d) => dap.output(d.toString(), a.server ? 'console' : 'stderr'));
      php.on('exit', (code) => { exited = true; dap.event('exited', { exitCode: code == null ? 0 : code }); dap.event('terminated'); if (srv) srv.close(); });
      php.on('error', (e) => { dap.output(`${e.message}\n`, 'stderr'); dap.event('terminated'); });
    };
    // wait for configurationDone (breakpoints known) before PHP starts
    if (configured) start(); else launchArgs.start = start;
    return {};
  },
  setBreakpoints: async (a) => {
    const file = a.source && a.source.path;
    bps.set(file, (a.breakpoints || []).map((b) => ({ line: b.line, condition: b.condition })));
    if (conn) return { breakpoints: await setBreakpointsOn(file) };
    return { breakpoints: (a.breakpoints || []).map((b) => ({ verified: true, line: b.line })) };
  },
  setExceptionBreakpoints: () => ({}),
  configurationDone: () => { configured = true; if (launchArgs && launchArgs.start) launchArgs.start(); return {}; },
  threads: () => ({ threads: [{ id: 1, name: conn ? 'PHP request' : 'PHP' }] }),
  stackTrace: async () => {
    const r = await send('stack_get');
    const frames = [...r.body.matchAll(/<stack\b([^>]*)\/?>/g)].map((m) => attrs(m[1]));
    return {
      stackFrames: frames.map((f) => {
        let p = f.filename;
        try { p = fileURLToPath(f.filename); } catch { /* dbgp: or eval */ }
        return { id: +f.level, name: f.where || '{main}', line: +f.lineno, column: 1, source: /^file:/.test(f.filename) ? { name: path.basename(p), path: p } : undefined };
      }),
      totalFrames: frames.length
    };
  },
  scopes: async (a) => {
    const r = await send('context_names', `-d ${a.frameId || 0}`);
    const ctxs = [...r.body.matchAll(/<context\b([^>]*)\/?>/g)].map((m) => attrs(m[1]));
    return {
      scopes: ctxs.map((c) => {
        const ref = nextRef++;
        vars.set(ref, { kind: 'ctx', ctx: +c.id, depth: a.frameId || 0 });
        return { name: c.name, variablesReference: ref, expensive: c.name !== 'Locals' };
      })
    };
  },
  variables: async (a) => {
    const v = vars.get(a.variablesReference);
    if (!v) return { variables: [] };
    if (v.kind === 'ctx') {
      const r = await send('context_get', `-d ${v.depth} -c ${v.ctx}`);
      return { variables: parseProps(r.body.replace(/^[\s\S]*?<response\b[^>]*>/, '')).map(toVar) };
    }
    const r = await send('property_get', `-n ${JSON.stringify(v.fullname)}`);
    const top = parseProps(r.body.replace(/^[\s\S]*?<response\b[^>]*>/, ''))[0];
    return { variables: top ? top.kids.map(toVar) : [] };
  },
  evaluate: async (a) => {
    const r = await send('eval', '', a.expression);
    if (/<error\b/.test(r.body)) { const m = /<message><!\[CDATA\[([\s\S]*?)\]\]><\/message>/.exec(r.body); throw new Error(m ? m[1] : 'cannot evaluate'); }
    const p = parseProps(r.body.replace(/^[\s\S]*?<response\b[^>]*>/, ''))[0];
    if (!p) return { result: 'null', variablesReference: 0 };
    let ref = 0;
    if (p.children) {
      // keep the evaluated value to expand: property_get on the expression
      ref = nextRef++;
      vars.set(ref, { kind: 'prop', fullname: a.expression });
    }
    return { result: fmt(p), type: p.classname || p.type, variablesReference: ref };
  },
  continue: () => { resume('run'); return { allThreadsContinued: true }; },
  next: () => { resume('step_over'); return {}; },
  stepIn: () => { resume('step_into'); return {}; },
  stepOut: () => { resume('step_out'); return {}; },
  pause: async () => { await send('break'); dap.event('stopped', { reason: 'pause', threadId: 1 }); return {}; },
  terminate: () => { if (php && !exited) php.kill(); return {}; },
  disconnect: () => {
    if (conn) { try { conn.write(`detach -i ${txid++}\0`); conn.end(); } catch { /* gone */ } }
    if (php && !exited) php.kill();
    if (srv) srv.close();
    setTimeout(() => process.exit(0), 100);
    return {};
  }
});
