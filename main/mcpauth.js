// Nova IDE - OAuth sign-in for remote MCP servers (MCP authorization, 2025-06-18):
// a 401 names the server's protected-resource metadata (RFC 9728) -> its authorization server's metadata
// (RFC 8414 / OpenID discovery) -> dynamic client registration (RFC 7591) -> authorization code + PKCE (S256)
// in the browser, back to a loopback redirect on 127.0.0.1 (RFC 8252) -> tokens bound to the MCP server with
// the resource parameter (RFC 8707). Tokens are kept per MCP URL, encrypted with safeStorage, and refreshed.
'use strict';

const http = require('http');
const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');

let tokensFile = null, safe = null;
let opener = async (url) => { const { shell } = require('electron'); await shell.openExternal(url); };
const store = new Map(); // mcp url -> { access_token, refresh_token, expires_at, client_id, client_secret, token_endpoint, issuer }
let loaded = false;

async function load() {
  if (loaded) return;
  loaded = true;
  if (!tokensFile) return;
  try {
    const j = JSON.parse(await fsp.readFile(tokensFile, 'utf8'));
    for (const [k, v] of Object.entries(j)) {
      try { store.set(k, JSON.parse(v.enc && safe ? safe.decryptString(Buffer.from(v.enc, 'base64')) : Buffer.from(v.b64, 'base64').toString())); } catch {}
    }
  } catch {}
}
async function save() {
  if (!tokensFile) return;
  const out = {};
  for (const [k, v] of store) {
    const s = JSON.stringify(v);
    out[k] = safe && safe.isEncryptionAvailable() ? { enc: safe.encryptString(s).toString('base64') } : { b64: Buffer.from(s).toString('base64') };
  }
  await fsp.writeFile(tokensFile, JSON.stringify(out));
}
async function get(url) { await load(); return store.get(url) || null; }
async function forget(url) { await load(); const had = store.delete(url); await save(); return had; }

// WWW-Authenticate: Bearer resource_metadata="...", scope="..."
function parseChallenge(h) {
  const out = {};
  if (!h || !/^\s*Bearer\b/i.test(h)) return out;
  for (const m of h.matchAll(/(\w+)="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}
// RFC 9728 / 8414: the well-known part goes between the host and the path
function wellKnown(base, name) {
  const u = new URL(base);
  const p = u.pathname.replace(/\/$/, '');
  return `${u.origin}/.well-known/${name}${p === '' || p === '/' ? '' : p}`;
}
async function getJson(url) {
  const r = await fetch(url, { headers: { Accept: 'application/json', 'MCP-Protocol-Version': '2025-06-18' } });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
async function discover(mcpUrl, challenge) {
  let prm = null;
  for (const u of [challenge && challenge.resource_metadata, wellKnown(mcpUrl, 'oauth-protected-resource'), `${new URL(mcpUrl).origin}/.well-known/oauth-protected-resource`].filter(Boolean)) {
    try { prm = await getJson(u); break; } catch {}
  }
  const issuer = (prm && prm.authorization_servers && prm.authorization_servers[0]) || new URL(mcpUrl).origin; // older servers: the MCP host is the authorization server
  let as = null;
  for (const u of [wellKnown(issuer, 'oauth-authorization-server'), wellKnown(issuer, 'openid-configuration'), `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`]) {
    try { as = await getJson(u); break; } catch {}
  }
  if (!as) {
    // the 2025-03-26 fallback: default endpoints on the host
    const o = new URL(issuer).origin;
    as = { issuer, authorization_endpoint: `${o}/authorize`, token_endpoint: `${o}/token`, registration_endpoint: `${o}/register` };
  }
  if (as.code_challenge_methods_supported && !as.code_challenge_methods_supported.includes('S256')) throw new Error('the authorization server does not support PKCE (S256)');
  const scope = (challenge && challenge.scope) || (prm && prm.scopes_supported ? prm.scopes_supported.join(' ') : '');
  return { prm, as, issuer, resource: (prm && prm.resource) || mcpUrl, scope };
}
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function pkce() {
  const verifier = b64url(crypto.randomBytes(48));
  return { verifier, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) };
}
async function tokenRequest(endpoint, form) {
  const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams(Object.entries(form).filter(([, v]) => v != null && v !== '')).toString() });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = null; }
  if (!r.ok || !j || !j.access_token) throw new Error(`token request failed: ${(j && (j.error_description || j.error)) || `HTTP ${r.status}`}`);
  return j;
}
const withExpiry = (t) => ({ ...t, expires_at: t.expires_in ? Date.now() + t.expires_in * 1000 : null });

// sign in: browser + loopback redirect; resolves with the stored tokens
async function signIn(mcpUrl, { challenge, clientId, clientSecret, callbackPort, timeoutMs = 300000, label = 'Nova IDE' } = {}) {
  const d = await discover(mcpUrl, challenge);
  const state = b64url(crypto.randomBytes(16));
  const { verifier, challenge: codeChallenge } = pkce();
  // loopback redirect (any free port unless a static client needs a fixed one)
  let done;
  const result = new Promise((res, rej) => { done = { res, rej }; });
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
    const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
    const err = u.searchParams.get('error');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>Nova IDE</title><body style="font:15px system-ui;padding:40px">${ok ? `<h2>Signed in</h2><p>Nova IDE is connected to ${new URL(mcpUrl).host}. You can close this tab.</p>` : `<h2>Sign-in failed</h2><p>${String(err || 'state mismatch').replace(/[<&]/g, '')}</p>`}</body>`);
    if (ok) done.res(u.searchParams.get('code')); else done.rej(new Error(`sign-in failed: ${err ? `${err}${u.searchParams.get('error_description') ? ` (${u.searchParams.get('error_description')})` : ''}` : 'state mismatch'}`));
  });
  await new Promise((r, j) => { server.once('error', j); server.listen(callbackPort || 0, '127.0.0.1', r); });
  const redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
  const timer = setTimeout(() => done.rej(new Error('sign-in timed out (no answer from the browser)')), timeoutMs);
  try {
    // client: a static one from the server entry, or dynamic registration
    let client = { client_id: clientId, client_secret: clientSecret };
    if (!client.client_id) {
      if (!d.as.registration_endpoint) throw new Error('the authorization server has no dynamic client registration: add "oauth": { "clientId": "..." } to the server entry');
      const r = await fetch(d.as.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ client_name: label, redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', ...(d.scope ? { scope: d.scope } : {}) }) });
      if (!r.ok) throw new Error(`client registration failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      client = await r.json();
    }
    const auth = new URL(d.as.authorization_endpoint);
    for (const [k, v] of Object.entries({ response_type: 'code', client_id: client.client_id, redirect_uri: redirectUri, code_challenge: codeChallenge, code_challenge_method: 'S256', state, resource: d.resource, scope: d.scope })) if (v) auth.searchParams.set(k, v);
    await opener(auth.toString());
    const code = await result;
    const t = await tokenRequest(d.as.token_endpoint, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: client.client_id, client_secret: client.client_secret, code_verifier: verifier, resource: d.resource });
    await load();
    const saved = { ...withExpiry(t), client_id: client.client_id, client_secret: client.client_secret || null, token_endpoint: d.as.token_endpoint, issuer: d.as.issuer || d.issuer, resource: d.resource };
    store.set(mcpUrl, saved);
    await save();
    return saved;
  } finally { clearTimeout(timer); server.close(); }
}
// a valid access token for the URL (refreshed when it has expired), or null
async function accessToken(mcpUrl, { forceRefresh = false } = {}) {
  const t = await get(mcpUrl);
  if (!t) return null;
  const expired = t.expires_at && Date.now() > t.expires_at - 30000;
  if (!expired && !forceRefresh) return t.access_token;
  if (!t.refresh_token) return expired ? null : t.access_token;
  try {
    const n = await tokenRequest(t.token_endpoint, { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.client_id, client_secret: t.client_secret, resource: t.resource });
    const saved = { ...t, ...withExpiry(n), refresh_token: n.refresh_token || t.refresh_token };
    store.set(mcpUrl, saved);
    await save();
    return saved.access_token;
  } catch { return null; }
}

module.exports = {
  parseChallenge, wellKnown, discover, pkce, signIn, accessToken, get, forget,
  init({ app, safeStorage }) { safe = safeStorage || null; tokensFile = path.join(app.getPath('userData'), 'mcp-tokens.json'); loaded = false; store.clear(); },
  _setOpener(fn) { opener = fn; }, _store: store, _setFile(f) { tokensFile = f; loaded = false; store.clear(); }
};
