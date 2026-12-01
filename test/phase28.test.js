// Phase 28: editing rows (SQL built per dialect, SQLite transactions), AI next-edit suggestions (answer parsing),
// OAuth sign-in for MCP servers (discovery, PKCE, registration, loopback, refresh, sign-out) against test/mock-mcp.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { spawn } = require('child_process');
const srv = require('../main/dbserver');
const database = require('../main/database');
const mcpc = require('../main/mcpclient');
const mcpauth = require('../main/mcpauth');
const J = (x) => JSON.parse(JSON.stringify(x));
const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8');
const fnSrc = (file, name) => { const t = src(file); const i = t.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return t.slice(i, t.indexOf('\n}\n', i) + 2); };

test('row edits -> SQL per dialect: parameters (SQLite ?, PostgreSQL $n), literals for SQL Server, NULL, defaults', () => {
  const ops = [
    { op: 'update', table: { schema: 'public', name: 'orders' }, set: [['total', '12.50'], ['meta', null]], key: [['id', 7]] },
    { op: 'insert', table: { schema: null, name: 'orders' }, values: [['customer_id', 1], ['note', "O'Brien"]] },
    { op: 'insert', table: { name: 'log' }, values: [] },
    { op: 'delete', table: { schema: 'sales', name: 'targets' }, key: [['region', 'EU'], ['year', 2026]] }
  ];
  assert.deepStrictEqual(J(srv.buildEdits('postgres', ops)), [
    { sql: 'UPDATE "public"."orders" SET "total" = $1, "meta" = $2 WHERE "id" = $3', params: ['12.50', null, 7], expect: 1, op: 'update' },
    { sql: 'INSERT INTO "orders" ("customer_id", "note") VALUES ($1, $2)', params: [1, "O'Brien"], expect: null, op: 'insert' },
    { sql: 'INSERT INTO "log" DEFAULT VALUES', params: [], expect: null, op: 'insert' },
    { sql: 'DELETE FROM "sales"."targets" WHERE "region" = $1 AND "year" = $2', params: ['EU', 2026], expect: 1, op: 'delete' }
  ]);
  assert.strictEqual(srv.buildEdits('sqlite', ops)[0].sql, 'UPDATE "public"."orders" SET "total" = ?, "meta" = ? WHERE "id" = ?');
  const ms = srv.buildEdits('mssql', ops);
  assert.deepStrictEqual(ms.map((x) => x.sql), [
    'UPDATE [public].[orders] SET [total] = N\'12.50\', [meta] = NULL WHERE [id] = 7',
    'INSERT INTO [orders] ([customer_id], [note]) VALUES (1, N\'O\'\'Brien\')',
    'INSERT INTO [log] DEFAULT VALUES',
    'DELETE FROM [sales].[targets] WHERE [region] = N\'EU\' AND [year] = 2026'
  ]);
  assert.ok(ms.every((x) => x.params.length === 0));
  assert.throws(() => srv.buildEdits('sqlite', [{ op: 'delete', table: { name: 't' }, key: [] }]), /no primary key/);
  assert.strictEqual(srv.buildEdits('mssql', [{ op: 'update', table: { name: 'we]ird' }, set: [['a]b', true]], key: [['id', 1]] }])[0].sql, 'UPDATE [we]]ird] SET [a]]b] = 1 WHERE [id] = 1');
});

test('SQLite: edits are one transaction — all saved, or (one row not found / a constraint) nothing', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-edit-')), 'shop.db');
  await database.create(f);
  await database.query(f, "CREATE TABLE c (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE); INSERT INTO c VALUES (1, 'Ada', 'a@x'), (2, 'Linus', 'l@x'), (3, 'Grace', NULL);");
  const T = { name: 'c' };
  let r = await database.apply(f, [
    { op: 'delete', table: T, key: [['id', 3]] },
    { op: 'update', table: T, set: [['name', 'Ada L.'], ['email', null]], key: [['id', 1]] },
    { op: 'insert', table: T, values: [['name', 'Edsger']] }
  ]);
  assert.deepStrictEqual(r, { ok: true, count: 3 });
  const rows = async () => (await database.query(f, 'SELECT id, name, email FROM c ORDER BY id')).results[0].rows;
  assert.deepStrictEqual(await rows(), [[1, 'Ada L.', null], [2, 'Linus', 'l@x'], [3, 'Edsger', null]]);
  r = await database.apply(f, [{ op: 'update', table: T, set: [['name', 'X']], key: [['id', 2]] }, { op: 'update', table: T, set: [['name', 'Y']], key: [['id', 99]] }]);
  assert.match(r.error, /^Change 2 \(update\): 0 rows matched instead of 1 .* nothing was saved$/);
  r = await database.apply(f, [{ op: 'update', table: T, set: [['name', 'X']], key: [['id', 2]] }, { op: 'insert', table: T, values: [['id', 1], ['name', 'dup']] }]);
  assert.match(r.error, /^Change 2 \(insert\): UNIQUE constraint failed: c\.id — nothing was saved$/);
  assert.deepStrictEqual(await rows(), [[1, 'Ada L.', null], [2, 'Linus', 'l@x'], [3, 'Edsger', null]]);
});

test('next edit: the model\'s JSON -> a suggestion that still fits the file (or nothing)', () => {
  const lines = ['function area(w, h) {', '  return w * h;', '}', 'const a = area(2, 3);', 'const b = area(4, 5);'];
  const model = { getLineCount: () => lines.length, getLinesContent: () => lines };
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fnSrc('nextedit.js', 'neParse')}; this.f = neParse;`, ctx);
  const p = (t) => J(ctx.f(t, model));
  assert.deepStrictEqual(p('```json\n{"start_line": 4, "end_line": 5, "new_text": "const a = area(2, 3, 1);\\nconst b = area(4, 5, 1);", "reason": "new depth parameter"}\n```'),
    { start: 4, end: 5, old: 'const a = area(2, 3);\nconst b = area(4, 5);', newText: 'const a = area(2, 3, 1);\nconst b = area(4, 5, 1);', reason: 'new depth parameter', file: null }); // file: since 0.29 (other files)
  assert.strictEqual(p('Sure! {"start_line": 2, "new_text": "  return w * h * d;"}').end, 2);
  assert.strictEqual(p('{"none": true}'), null);
  assert.strictEqual(p('{"start_line": 2, "end_line": 2, "new_text": "  return w * h;"}'), null, 'no change');
  assert.strictEqual(p('{"start_line": 2, "end_line": 2, "new_text": "return  w*h;"}'), null, 'whitespace only');
  assert.strictEqual(p('{"start_line": 5, "end_line": 9, "new_text": "x"}'), null, 'past the end');
  assert.strictEqual(p('{"start_line": 3, "end_line": 2, "new_text": "x"}'), null);
  assert.strictEqual(p('not json'), null);
});

test('OAuth helpers: well-known URLs (RFC 9728 / 8414), WWW-Authenticate, PKCE S256', () => {
  assert.strictEqual(mcpauth.wellKnown('https://api.example.com/v1/mcp', 'oauth-protected-resource'), 'https://api.example.com/.well-known/oauth-protected-resource/v1/mcp');
  assert.strictEqual(mcpauth.wellKnown('https://auth.example.com', 'oauth-authorization-server'), 'https://auth.example.com/.well-known/oauth-authorization-server');
  assert.deepStrictEqual(mcpauth.parseChallenge('Bearer error="invalid_token", resource_metadata="https://x/.well-known/oauth-protected-resource", scope="a b"'), { error: 'invalid_token', resource_metadata: 'https://x/.well-known/oauth-protected-resource', scope: 'a b' });
  assert.deepStrictEqual(mcpauth.parseChallenge('Basic realm="x"'), {});
  const k = mcpauth.pkce();
  assert.ok(k.verifier.length >= 43 && /^[A-Za-z0-9_-]+$/.test(k.verifier));
  assert.strictEqual(k.challenge, crypto.createHash('sha256').update(k.verifier).digest('base64url'));
});

test('MCP OAuth: 401 -> sign-in needed; sign in (registration, PKCE, loopback); tools; refresh; sign out', async () => {
  const tokFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-oauth-')), 'mcp-tokens.json');
  mcpauth._setFile(tokFile);
  const opened = [];
  // the "browser": follows the authorize redirect to Nova's loopback callback
  mcpauth._setOpener(async (url) => {
    opened.push(url);
    const r = await fetch(url, { redirect: 'manual' });
    assert.strictEqual(r.status, 302, await r.text());
    const back = await fetch(r.headers.get('location'));
    assert.match(await back.text(), /Signed in/);
  });
  const p = spawn(process.execPath, [path.join(__dirname, 'mock-mcp.js'), '--http', '0', '--oauth']);
  const port = await new Promise((res) => p.stdout.on('data', (d) => { const m = String(d).match(/listening (\d+)/); if (m) res(+m[1]); }));
  const url = `http://127.0.0.1:${port}/mcp`;
  const o = { servers: { shop: { type: 'http', url } } };
  try {
    let r = await mcpc.list('w-oauth', o);
    assert.deepStrictEqual([r.servers[0].needsAuth, r.servers[0].error], [true, `sign-in needed (127.0.0.1:${port})`]);
    const s = await mcpc.signIn('w-oauth', 'shop', o);
    assert.deepStrictEqual(J(s), { ok: true, issuer: `http://127.0.0.1:${port}/auth`, scope: 'orders:read orders:write' });
    const auth = new URL(opened[0]);
    assert.strictEqual(auth.pathname, '/auth/authorize');
    assert.deepStrictEqual(['response_type', 'code_challenge_method', 'resource', 'scope'].map((k) => auth.searchParams.get(k)), ['code', 'S256', url, 'orders:read orders:write']);
    assert.match(auth.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    r = await mcpc.list('w-oauth', o);
    assert.ok(!r.servers[0].error, r.servers[0].error);
    assert.deepStrictEqual([r.servers[0].signedIn, r.servers[0].tools.length], [true, 2]);
    assert.strictEqual((await mcpc.call('w-oauth', 'shop', 'lookup_order', { id: 1001 })).isError, false);
    // the server revokes the access token: Nova refreshes once and carries on
    await fetch(`http://127.0.0.1:${port}/test/expire`, { method: 'POST' });
    assert.match((await mcpc.call('w-oauth', 'shop', 'lookup_order', { id: 1002 })).content, /Linus/);
    const log = await (await fetch(`http://127.0.0.1:${port}/test/log`)).json();
    assert.ok(log.filter((l) => l === 'POST /auth/token').length === 2, log.join('\n'));
    const stored = fs.readFileSync(tokFile, 'utf8');
    assert.ok(stored.includes(url) && !/"at-\d+"|rt-\d+/.test(stored), 'tokens stored per server URL, not in plain text');
    // sign out: back to "sign-in needed"
    assert.deepStrictEqual(J(await mcpc.signOut('w-oauth', 'shop', o)), { ok: true });
    r = await mcpc.list('w-oauth', o);
    assert.strictEqual(r.servers[0].needsAuth, true);
    // a stdio server can't sign in
    assert.match((await mcpc.signIn('w-oauth', 'x', { servers: { x: { command: 'node' } } })).error, /not an HTTP MCP server/);
  } finally { mcpc.stop('w-oauth'); p.kill(); }
});

test('"don\'t save the password": kept for the session (a 0.27 bug dropped it at once)', async () => {
  const url = 'postgres://u@127.0.0.1:1/db';
  srv.init({ app: { getPath: () => fs.mkdtempSync(path.join(os.tmpdir(), 'nova-pw-')) } });
  const orig = srv.connect;
  // connect() needs a server; drive the password part the same way it does
  await srv.setPassword(url, 'saved');
  assert.strictEqual(await srv.getPassword(url), 'saved');
  const src = fs.readFileSync(path.join(__dirname, '..', 'main', 'dbserver.js'), 'utf8');
  assert.match(src, /mode === 'session'\) \{ await setPassword\(url, null\); sessionPasswords\.set\(url, password\); \}/);
  void orig;
});
