// A tiny MCP server for tests (not packaged): stdio by default, Streamable HTTP with `--http <port>`
// (answers as text/event-stream, hands out an Mcp-Session-Id). Tools: lookup_order (read-only), refund_order.
// `--oauth`: the MCP endpoint needs a Bearer token from the built-in authorization server (protected-resource
// metadata, AS metadata, dynamic client registration, /authorize that approves at once (a 302 back), PKCE S256,
// refresh tokens, the resource parameter checked); POST /test/expire revokes the access tokens.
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
  const crypto = require('crypto');
  const sessions = new Set();
  const OAUTH = process.argv.includes('--oauth');
  const oa = { clients: new Map(), codes: new Map(), access: new Set(), refresh: new Map(), n: 0, log: [] };
  let base = '';
  const json = (res, code, o, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
  const s256 = (v) => crypto.createHash('sha256').update(v).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  function oauthRoute(req, res, body) {
    const u = new URL(req.url, base);
    oa.log.push(`${req.method} ${u.pathname}`);
    if (u.pathname === '/.well-known/oauth-protected-resource/mcp') return json(res, 200, { resource: `${base}/mcp`, authorization_servers: [`${base}/auth`], scopes_supported: ['orders:read', 'orders:write'] }), true;
    if (u.pathname === '/.well-known/oauth-authorization-server/auth') return json(res, 200, { issuer: `${base}/auth`, authorization_endpoint: `${base}/auth/authorize`, token_endpoint: `${base}/auth/token`, registration_endpoint: `${base}/auth/register`, code_challenge_methods_supported: ['S256'], grant_types_supported: ['authorization_code', 'refresh_token'] }), true;
    if (u.pathname === '/auth/register' && req.method === 'POST') { const j = JSON.parse(body); const id = `client-${++oa.n}`; oa.clients.set(id, j); return json(res, 201, { client_id: id, ...j }), true; }
    if (u.pathname === '/auth/authorize') {
      const q = Object.fromEntries(u.searchParams);
      const c = oa.clients.get(q.client_id);
      if (!c || !c.redirect_uris.includes(q.redirect_uri) || q.code_challenge_method !== 'S256' || q.resource !== `${base}/mcp`) { res.writeHead(400); res.end(`bad authorize request ${JSON.stringify(q)}`); return true; }
      const code = `code-${++oa.n}`;
      oa.codes.set(code, { ...q });
      res.writeHead(302, { Location: `${q.redirect_uri}?code=${code}&state=${encodeURIComponent(q.state)}` }); res.end(); return true;
    }
    if (u.pathname === '/auth/token' && req.method === 'POST') {
      const f = Object.fromEntries(new URLSearchParams(body));
      const issue = (scope) => { const at = `at-${++oa.n}`, rt = `rt-${oa.n}`; oa.access.add(at); oa.refresh.set(rt, scope); return { access_token: at, token_type: 'Bearer', expires_in: +(process.env.MOCK_TOKEN_TTL || 3600), refresh_token: rt, scope }; };
      if (f.grant_type === 'authorization_code') {
        const c = oa.codes.get(f.code);
        oa.codes.delete(f.code);
        if (!c || c.client_id !== f.client_id || c.redirect_uri !== f.redirect_uri || s256(f.code_verifier || '') !== c.code_challenge || f.resource !== `${base}/mcp`) return json(res, 400, { error: 'invalid_grant', error_description: 'code, client, redirect, verifier or resource mismatch' }), true;
        return json(res, 200, issue(c.scope)), true;
      }
      if (f.grant_type === 'refresh_token' && oa.refresh.has(f.refresh_token)) { const sc = oa.refresh.get(f.refresh_token); oa.refresh.delete(f.refresh_token); return json(res, 200, issue(sc)), true; }
      return json(res, 400, { error: 'invalid_grant' }), true;
    }
    if (u.pathname === '/test/expire') { oa.access.clear(); return json(res, 200, { ok: true }), true; }
    if (u.pathname === '/test/log') return json(res, 200, oa.log), true;
    return false;
  }
  const server = http.createServer((req, res) => {
    if (OAUTH && req.url !== '/mcp') { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { if (!oauthRoute(req, res, b)) { res.writeHead(404); res.end(); } }); return; }
    if (req.url !== '/mcp') { res.writeHead(404); res.end(); return; }
    if (OAUTH) {
      const tok = (req.headers.authorization || '').replace(/^Bearer /, '');
      oa.log.push(`${req.method} /mcp ${tok || '-'}`);
      if (!oa.access.has(tok)) { req.resume(); res.writeHead(401, { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="orders:read orders:write"` }); res.end('{"error":"invalid_token"}'); return; }
    }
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
  server.listen(+process.argv[httpAt + 1] || 0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; process.stdout.write(`listening ${server.address().port}\n`); });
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
