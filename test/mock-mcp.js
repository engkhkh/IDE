// A tiny MCP server for tests (not packaged): stdio by default, Streamable HTTP with `--http <port>`
// (answers as text/event-stream, hands out an Mcp-Session-Id). Tools: lookup_order (read-only), refund_order.
'use strict';

const ORDERS = { 1001: { id: 1001, customer: 'Ada', total: 42.5, status: 'shipped' }, 1002: { id: 1002, customer: 'Linus', total: 9.99, status: 'paid' } };
const calls = [];
const TOOLS = [
  { name: 'lookup_order', description: 'Look up an order by id in the shop database', inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] }, annotations: { readOnlyHint: true } },
  { name: 'refund_order', description: 'Refund an order', inputSchema: { type: 'object', properties: { id: { type: 'integer' }, reason: { type: 'string' } }, required: ['id'] } }
];
function handle(m) {
  if (m.method === 'initialize') return { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mock-shop', version: '1.2.3' } };
  if (m.method === 'tools/list') return { tools: TOOLS };
  if (m.method === 'tools/call') {
    const { name, arguments: a = {} } = m.params || {};
    calls.push({ name, args: a });
    if (name === 'lookup_order') {
      const o = ORDERS[a.id];
      return o ? { content: [{ type: 'text', text: JSON.stringify(o) }], structuredContent: o } : { content: [{ type: 'text', text: `No order ${a.id}` }], isError: true };
    }
    if (name === 'refund_order') { if (ORDERS[a.id]) ORDERS[a.id].status = 'refunded'; return { content: [{ type: 'text', text: `Refunded order ${a.id}${a.reason ? ` (${a.reason})` : ''}` }] }; }
    if (name === '_calls') return { content: [{ type: 'text', text: JSON.stringify(calls) }] };
    throw Object.assign(new Error(`Unknown tool ${name}`), { code: -32602 });
  }
  if (m.method === 'ping') return {};
  throw Object.assign(new Error(`Method not found: ${m.method}`), { code: -32601 });
}
function reply(m) {
  if (m.id == null) return null; // notification
  try { return { jsonrpc: '2.0', id: m.id, result: handle(m) }; } catch (e) { return { jsonrpc: '2.0', id: m.id, error: { code: e.code || -32603, message: e.message } }; }
}

const httpAt = process.argv.indexOf('--http');
if (httpAt >= 0) {
  const http = require('http');
  const sessions = new Set();
  const server = http.createServer((req, res) => {
    if (req.url !== '/mcp') { res.writeHead(404); res.end(); return; }
    if (req.method === 'DELETE') { sessions.delete(req.headers['mcp-session-id']); res.writeHead(200); res.end(); return; }
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (process.env.MOCK_MCP_TOKEN && req.headers.authorization !== `Bearer ${process.env.MOCK_MCP_TOKEN}`) { res.writeHead(401); res.end('unauthorized'); return; }
      const m = JSON.parse(body);
      let sid = req.headers['mcp-session-id'];
      if (m.method === 'initialize') { sid = `s${Date.now()}`; sessions.add(sid); }
      else if (!sessions.has(sid)) { res.writeHead(404); res.end('no session'); return; }
      const r = reply(m);
      if (!r) { res.writeHead(202, { 'Mcp-Session-Id': sid }); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': sid });
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'working' } })}\n\n`);
      res.end(`event: message\ndata: ${JSON.stringify(r)}\n\n`);
    });
  });
  server.listen(+process.argv[httpAt + 1] || 0, '127.0.0.1', () => { process.stdout.write(`listening ${server.address().port}\n`); });
} else {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const r = reply(JSON.parse(line));
      if (r) process.stdout.write(`${JSON.stringify(r)}\n`);
    }
  });
  process.stdin.on('end', () => process.exit(0));
  process.stderr.write(`mock-shop MCP server ready (cwd ${process.cwd()}, SHOP=${process.env.SHOP || ''})\n`);
}
