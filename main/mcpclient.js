// Nova IDE - MCP client: lets the AI agent (agent mode in AI Chat) use the tools of other MCP servers —
// the ones the team lists in the folder's .mcp.json (the same file Claude Code, VS Code and Visual Studio read)
// and the user's own (setting aiMcpServers). Transports: stdio (newline-delimited JSON-RPC) and Streamable
// HTTP (JSON or text/event-stream answers, Mcp-Session-Id). Nova's own MCP server (agents.js writes it into
// .mcp.json as "nova") is skipped: the agent already has those tools.
'use strict';

const { spawn } = require('child_process');
const path = require('path');
const fsp = require('fs/promises');

const mcpauth = require('./mcpauth');
const PROTOCOL = '2025-06-18';
const CLIENT = { name: 'Nova IDE', version: require('../package.json').version };
const clients = new Map(); // owner -> Map(name -> client)

// ${VAR} and ${VAR:-default} in command, args, env, url and headers (as Claude Code does)
function expand(v, env = process.env) {
  if (typeof v === 'string') return v.replace(/\$\{(\w+)(?::-([^}]*))?\}/g, (_m, k, d) => (env[k] != null && env[k] !== '' ? env[k] : d != null ? d : ''));
  if (Array.isArray(v)) return v.map((x) => expand(x, env));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expand(x, env)]));
  return v;
}
// one server entry -> { name, kind: 'stdio' | 'http', ... } or { name, error }
function normalize(name, c, source) {
  if (!c || typeof c !== 'object') return { name, source, error: 'not an object' };
  const type = c.type || (c.url ? 'http' : 'stdio');
  if (type === 'stdio') {
    if (!c.command) return { name, source, error: 'no command' };
    return { name, source, kind: 'stdio', command: expand(c.command), args: expand(c.args || []), env: expand(c.env || {}), cwd: c.cwd ? expand(c.cwd) : null };
  }
  if (type === 'http' || type === 'streamable-http' || type === 'sse') {
    if (!c.url) return { name, source, error: 'no url' };
    return { name, source, kind: 'http', url: expand(c.url), headers: expand(c.headers || {}), legacySse: type === 'sse', oauth: c.oauth || null };
  }
  return { name, source, error: `unknown type ${type}` };
}
// the servers for a folder: .mcp.json (team, "project") then settings.aiMcpServers ("user"); user wins on a name clash
async function configured(root, userServers, novaPort, project = true) {
  const out = new Map();
  if (root) {
    try {
      const j = JSON.parse(await fsp.readFile(path.join(root, '.mcp.json'), 'utf8'));
      for (const [n, c] of Object.entries(j.mcpServers || {})) out.set(n, normalize(n, c, 'project'));
    } catch (e) { if (e.code !== 'ENOENT') out.set('.mcp.json', { name: '.mcp.json', source: 'project', error: `can't read .mcp.json: ${e.message}` }); }
  }
  for (const [n, s] of out) {
    const own = s.kind === 'http' && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/mcp\b/.test(s.url) && (!novaPort || new RegExp(`:${novaPort}\\b`).test(s.url));
    if (n === 'nova' || own) out.delete(n);
  }
  // an untrusted folder: its servers are listed but not started
  let skipped = 0;
  if (!project) { skipped = out.size; out.clear(); }
  for (const [n, c] of Object.entries(userServers || {})) out.set(n, normalize(n, c, 'user'));
  const list = [...out.values()];
  list.projectSkipped = skipped;
  return list;
}

// ---------------- transports ----------------
class StdioClient {
  constructor(cfg, root) {
    this.cfg = cfg; this.seq = 0; this.pending = new Map(); this.stderr = ''; this.exited = null;
    const win = process.platform === 'win32';
    this.proc = spawn(cfg.command, cfg.args, { cwd: cfg.cwd || root || undefined, env: { ...process.env, ...cfg.env }, stdio: ['pipe', 'pipe', 'pipe'], shell: win, windowsHide: true });
    let buf = '';
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let m; try { m = JSON.parse(line); } catch { continue; }
        this.onMessage(m);
      }
    });
    this.proc.stderr.on('data', (d) => { this.stderr = (this.stderr + d).slice(-4000); });
    this.proc.on('error', (e) => this.fail(e.message));
    this.proc.on('exit', (code) => this.fail(`the server exited (code ${code})${this.stderr ? `: ${this.stderr.trim().split('\n').slice(-3).join(' ')}` : ''}`));
    this.proc.stdin.on('error', () => {});
  }
  fail(msg) { this.exited = msg; for (const p of this.pending.values()) p.reject(new Error(msg)); this.pending.clear(); }
  onMessage(m) {
    if (m.id != null && (m.result !== undefined || m.error)) {
      const p = this.pending.get(m.id);
      if (p) { this.pending.delete(m.id); if (m.error) p.reject(new Error(m.error.message || 'error')); else p.resolve(m.result); }
    } else if (m.id != null && m.method) {
      // server -> client requests (ping, roots/list...): answer the simple ones
      const result = m.method === 'ping' ? {} : m.method === 'roots/list' ? { roots: this.roots || [] } : null;
      this.send(result ? { jsonrpc: '2.0', id: m.id, result } : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
    }
  }
  send(o) { if (!this.exited) this.proc.stdin.write(`${JSON.stringify(o)}\n`); }
  request(method, params, timeoutMs) {
    if (this.exited) return Promise.reject(new Error(this.exited));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }
  notify(method, params) { this.send({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }); }
  close() { try { this.proc.stdin.end(); } catch {} setTimeout(() => { try { this.proc.kill(); } catch {} }, 500); }
}

// a 401 the user can fix by signing in (AI > MCP Servers > Sign in)
class AuthNeeded extends Error {
  constructor(challenge) { super('sign-in needed'); this.needsAuth = true; this.challenge = challenge; }
}
const hasAuthHeader = (h) => Object.keys(h || {}).some((k) => k.toLowerCase() === 'authorization');
class HttpClient {
  constructor(cfg) { this.cfg = cfg; this.seq = 0; this.session = null; }
  async post(body, timeoutMs, retried) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      // OAuth: the stored token for this server (refreshed when expired), unless the entry sets its own header
      const token = hasAuthHeader(this.cfg.headers) ? null : await mcpauth.accessToken(this.cfg.url);
      const res = await fetch(this.cfg.url, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': PROTOCOL, ...(this.session ? { 'Mcp-Session-Id': this.session } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...this.cfg.headers },
        body: JSON.stringify(body)
      });
      const sid = res.headers.get('mcp-session-id');
      if (sid) this.session = sid;
      if (res.status === 401 && !hasAuthHeader(this.cfg.headers)) {
        await res.text().catch(() => {});
        // an expired / revoked token: refresh once, else ask the user to sign in
        if (token && !retried && await mcpauth.accessToken(this.cfg.url, { forceRefresh: true })) { clearTimeout(t); return this.post(body, timeoutMs, true); }
        throw new AuthNeeded(mcpauth.parseChallenge(res.headers.get('www-authenticate')));
      }
      if (res.status === 202 || body.id == null) return null;
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}${res.status === 401 ? ' (the Authorization header of the server entry was refused)' : ''}: ${text.slice(0, 200)}`);
      const type = res.headers.get('content-type') || '';
      const msgs = [];
      if (/text\/event-stream/.test(type)) {
        for (const ev of text.split(/\r?\n\r?\n/)) {
          const data = ev.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
          if (data) { try { msgs.push(JSON.parse(data)); } catch {} }
        }
      } else if (text.trim()) { const j = JSON.parse(text); msgs.push(...(Array.isArray(j) ? j : [j])); }
      const m = msgs.find((x) => x.id === body.id && (x.result !== undefined || x.error));
      if (!m) throw new Error('no answer from the server');
      if (m.error) throw new Error(m.error.message || 'error');
      return m.result;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error(`${body.method} timed out`);
      throw e;
    } finally { clearTimeout(t); }
  }
  request(method, params, timeoutMs) { return this.post({ jsonrpc: '2.0', id: ++this.seq, method, params }, timeoutMs); }
  notify(method, params) { return this.post({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }, 15000).catch(() => {}); }
  close() {
    if (this.session) fetch(this.cfg.url, { method: 'DELETE', headers: { 'Mcp-Session-Id': this.session, ...this.cfg.headers } }).catch(() => {});
  }
}

// ---------------- connect / list / call ----------------
const key = (s) => JSON.stringify([s.kind, s.command, s.args, s.env, s.cwd, s.url, s.headers]);
async function connect(s, root) {
  if (s.legacySse) throw new Error('the old HTTP+SSE transport is not supported: use the server\'s Streamable HTTP endpoint (type "http")');
  const c = s.kind === 'stdio' ? new StdioClient(s, root) : new HttpClient(s);
  if (root) c.roots = [{ uri: require('url').pathToFileURL(root).href, name: path.basename(root) }];
  try {
    const init = await c.request('initialize', { protocolVersion: PROTOCOL, capabilities: { roots: { listChanged: false } }, clientInfo: CLIENT }, 60000);
    c.info = init && init.serverInfo;
    await c.notify('notifications/initialized');
    const tools = [];
    let cursor;
    for (let page = 0; page < 20; page++) {
      const r = await c.request('tools/list', cursor ? { cursor } : {}, 30000);
      tools.push(...((r && r.tools) || []));
      cursor = r && r.nextCursor;
      if (!cursor) break;
    }
    c.tools = tools;
    return c;
  } catch (e) { c.close(); throw e; }
}
// connects (or reuses) every configured server; returns what each offers
async function list(owner, { root, servers: userServers, novaPort, only, project = true } = {}) {
  const cfgs = await configured(root, userServers, novaPort, project);
  let mine = clients.get(owner);
  if (!mine) { mine = new Map(); clients.set(owner, mine); }
  // stop servers that are gone or changed
  for (const [n, c] of mine) { const s = cfgs.find((x) => x.name === n); if (!s || key(s) !== c.key || c.client.exited) { c.client.close(); mine.delete(n); } }
  const out = [];
  await Promise.all(cfgs.map(async (s) => {
    if (only && !only.includes(s.name)) return;
    if (s.error) { out.push({ name: s.name, source: s.source, error: s.error, tools: [] }); return; }
    let entry = mine.get(s.name);
    if (!entry) {
      try { entry = { key: key(s), client: await connect(s, root) }; mine.set(s.name, entry); } catch (e) {
        out.push({ name: s.name, source: s.source, kind: s.kind, error: e.needsAuth ? `sign-in needed (${new URL(s.url).host})` : e.message, needsAuth: !!e.needsAuth, tools: [] });
        return;
      }
    }
    const signedIn = s.kind === 'http' && !!(await mcpauth.get(s.url));
    out.push({ name: s.name, source: s.source, kind: s.kind, signedIn, server: entry.client.info || null, tools: entry.client.tools.map((t) => ({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || { type: 'object', properties: {} }, readOnly: !!(t.annotations && t.annotations.readOnlyHint) })) });
  }));
  out.sort((a, b) => cfgs.findIndex((x) => x.name === a.name) - cfgs.findIndex((x) => x.name === b.name));
  return { servers: out, projectSkipped: cfgs.projectSkipped || 0 };
}
// MCP tool result -> text for the model
function resultText(r) {
  if (!r) return '';
  const parts = [];
  for (const c of r.content || []) {
    if (c.type === 'text') parts.push(c.text);
    else if (c.type === 'resource' && c.resource) parts.push(c.resource.text != null ? c.resource.text : `[resource ${c.resource.uri}]`);
    else if (c.type === 'resource_link') parts.push(`[resource ${c.uri}]`);
    else parts.push(`[${c.type}${c.mimeType ? ` ${c.mimeType}` : ''}]`);
  }
  if (!parts.length && r.structuredContent) parts.push(JSON.stringify(r.structuredContent, null, 2));
  return parts.join('\n');
}
async function call(owner, server, tool, args) {
  const entry = clients.get(owner) && clients.get(owner).get(server);
  if (!entry) return { error: `MCP server ${server} is not connected` };
  try {
    const r = await entry.client.request('tools/call', { name: tool, arguments: args || {} }, 300000);
    return { content: resultText(r), isError: !!(r && r.isError) };
  } catch (e) { return { error: e.message }; }
}
// OAuth sign-in for one HTTP server (browser + loopback), then it reconnects on the next list
async function signIn(owner, name, o = {}) {
  const s = (await configured(o.root, o.servers, o.novaPort, o.project !== false)).find((x) => x.name === name);
  if (!s || s.kind !== 'http') return { error: `${name} is not an HTTP MCP server` };
  try {
    // the 401's WWW-Authenticate names the resource metadata
    let challenge = {};
    try {
      const r = await fetch(s.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': PROTOCOL }, body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT } }) });
      challenge = mcpauth.parseChallenge(r.headers.get('www-authenticate'));
      await r.text().catch(() => {});
    } catch {}
    const t = await mcpauth.signIn(s.url, { challenge, clientId: s.oauth && s.oauth.clientId, clientSecret: s.oauth && s.oauth.clientSecret, callbackPort: s.oauth && s.oauth.callbackPort });
    const mine = clients.get(owner);
    if (mine && mine.get(name)) { mine.get(name).client.close(); mine.delete(name); }
    return { ok: true, issuer: t.issuer, scope: t.scope || null };
  } catch (e) { return { error: e.message }; }
}
async function signOut(owner, name, o = {}) {
  const s = (await configured(o.root, o.servers, o.novaPort, o.project !== false)).find((x) => x.name === name);
  if (!s || s.kind !== 'http') return { error: `${name} is not an HTTP MCP server` };
  const mine = clients.get(owner);
  if (mine && mine.get(name)) { mine.get(name).client.close(); mine.delete(name); }
  return { ok: await mcpauth.forget(s.url) };
}
function stop(owner) {
  const mine = clients.get(owner);
  if (!mine) return;
  for (const c of mine.values()) c.client.close();
  clients.delete(owner);
}

module.exports = {
  expand, normalize, configured, list, call, stop, signIn, signOut, AuthNeeded, resultText, StdioClient, HttpClient, _clients: clients,
  register({ ipcMain, ownerId, app }) {
    try { mcpauth.init({ app, safeStorage: require('electron').safeStorage }); } catch { /* unit tests */ }
    ipcMain.handle('mcpc:list', async (_e, o) => { try { return await list(ownerId(), o || {}); } catch (e) { return { error: e.message, servers: [] }; } });
    ipcMain.handle('mcpc:call', (_e, { server, tool, args }) => call(ownerId(), server, tool, args));
    ipcMain.handle('mcpc:stop', () => { stop(ownerId()); return true; });
    ipcMain.handle('mcpc:signIn', (_e, name, o) => signIn(ownerId(), name, o || {}));
    ipcMain.handle('mcpc:signOut', (_e, name, o) => signOut(ownerId(), name, o || {}));
  },
  windowClosed(id) { stop(id); },
  stopAll() { for (const o of [...clients.keys()]) stop(o); }
};
