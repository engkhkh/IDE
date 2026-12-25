// Nova IDE - a minimal Debug Adapter Protocol server over stdio, for Nova's own adapters (PHP / Xdebug, Java / jdb,
// Ruby / rdbg). Run with Electron as Node (ELECTRON_RUN_AS_NODE=1). handlers[command](args, request) returns the
// response body (or throws); events go out with dap.event(name, body).
'use strict';

function createServer(handlers, input = process.stdin, output = process.stdout) {
  let seq = 1;
  let buf = Buffer.alloc(0);
  const write = (msg) => {
    const json = JSON.stringify({ seq: seq++, ...msg });
    output.write(`Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}`);
  };
  const dap = {
    event: (event, body) => write({ type: 'event', event, body: body || {} }),
    output: (text, category = 'stdout') => write({ type: 'event', event: 'output', body: { category, output: text } }),
    respond: (req, body, error) => write({ type: 'response', request_seq: req.seq, command: req.command, success: !error, ...(error ? { message: String(error.message || error), body: { error: { id: 1, format: String(error.message || error) } } } : { body: body || {} }) })
  };
  input.on('data', async (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const i = buf.indexOf('\r\n\r\n');
      if (i < 0) return;
      const m = /Content-Length:\s*(\d+)/i.exec(buf.slice(0, i).toString());
      if (!m) { buf = buf.slice(i + 4); continue; }
      const n = +m[1];
      if (buf.length < i + 4 + n) return;
      const req = JSON.parse(buf.slice(i + 4, i + 4 + n).toString('utf8'));
      buf = buf.slice(i + 4 + n);
      if (req.type !== 'request') continue;
      const h = handlers[req.command];
      if (!h) { dap.respond(req, {}); continue; }
      Promise.resolve().then(() => h(req.arguments || {}, req)).then((body) => { if (body !== undefined) dap.respond(req, body); }, (e) => dap.respond(req, null, e));
    }
  });
  input.on('end', () => process.exit(0));
  return dap;
}

module.exports = { createServer };
