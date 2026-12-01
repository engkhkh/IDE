// Phase 27: database servers (connection strings, URLs, SQL Server batches and catalog shape), MCP client
// (config, stdio + Streamable HTTP against test/mock-mcp.js), Node heap snapshots (agent + .heapsnapshot graph)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const srv = require('../main/dbserver');
const mcpc = require('../main/mcpclient');
const nodeheap = require('../main/nodeheap');
const heapgraph = require('../main/heapgraph');
const MOCK = path.join(__dirname, 'mock-mcp.js');
const J = (x) => JSON.parse(JSON.stringify(x));

test('connection strings: Npgsql, SQL Server (instance, port, tcp:, LocalDB, Windows auth), Sqlite, postgres:// URIs', () => {
  assert.deepStrictEqual(J(srv.parseConnectionString('Host=db.local;Port=5433;Database=shop;Username=nova;Password=s3cr;et;SSL Mode=Require')),
    { kind: 'postgres', host: 'db.local', port: 5433, database: 'shop', user: 'nova', password: 's3cr', ssl: 'require' });
  const ms = srv.parseConnectionString('Server=tcp:sql.contoso.com,14330;Initial Catalog=Orders;User ID=app;Password="p;w";TrustServerCertificate=True;Encrypt=False');
  assert.strictEqual(ms.kind, 'mssql'); assert.strictEqual(ms.host, 'sql.contoso.com'); assert.strictEqual(ms.port, 14330);
  assert.strictEqual(ms.database, 'Orders'); assert.strictEqual(ms.user, 'app'); assert.strictEqual(ms.trust, true); assert.strictEqual(ms.encrypt, false);
  const inst = srv.parseConnectionString('Data Source=.\\SQLEXPRESS;Database=Blog;Trusted_Connection=True;MultipleActiveResultSets=true');
  assert.strictEqual(inst.host, 'localhost'); assert.strictEqual(inst.instance, 'SQLEXPRESS'); assert.strictEqual(inst.integrated, true); assert.strictEqual(inst.user, '');
  assert.strictEqual(srv.parseConnectionString('Server=(localdb)\\mssqllocaldb;Database=aspnet-1;Trusted_Connection=True').localdb, true);
  assert.deepStrictEqual(srv.parseConnectionString('Data Source=app.db'), { kind: 'sqlite', file: 'app.db' });
  const uri = srv.parseConnectionString('postgresql://bob:pa%40ss@pg.example.com:6543/inventory?sslmode=require');
  assert.deepStrictEqual([uri.kind, uri.host, uri.port, uri.database, uri.user, uri.password, uri.ssl], ['postgres', 'pg.example.com', 6543, 'inventory', 'bob', 'pa@ss', 'require']);
});

test('connection URLs: no password in them, round trip', () => {
  const u = srv.makeUrl({ kind: 'mssql', host: 'sql1', port: null, database: 'Orders DB', user: 'app user', encrypt: true, trust: true, instance: 'SQLEXPRESS' });
  assert.strictEqual(u, 'mssql://app%20user@sql1/Orders%20DB?trust=true&instance=SQLEXPRESS');
  const back = srv.parseUrl(u);
  assert.deepStrictEqual([back.kind, back.host, back.database, back.user, back.trust, back.encrypt, back.instance, back.password], ['mssql', 'sql1', 'Orders DB', 'app user', true, true, 'SQLEXPRESS', undefined]);
  const p = srv.makeUrl({ kind: 'postgres', host: '127.0.0.1', port: 5499, database: 'shop', user: 'nova', ssl: 'disable' });
  assert.strictEqual(p, 'postgres://nova@127.0.0.1:5499/shop?ssl=disable');
  assert.ok(srv.isServer(p) && !srv.isServer('/tmp/app.db') && !srv.isServer('C:\\db\\app.db'));
});

test('SQL Server: GO splits batches (GO n repeats), catalog rows -> explorer objects', () => {
  assert.deepStrictEqual(srv.splitGo('CREATE TABLE t (id int)\nGO\nINSERT t VALUES (1)\n  go 2  \nSELECT * FROM t\n-- GOOD comment\n'), ['CREATE TABLE t (id int)', 'INSERT t VALUES (1)', 'INSERT t VALUES (1)', 'SELECT * FROM t\n-- GOOD comment\n']);
  const s = srv.msShape(
    [[1, 'dbo', 'Orders', 'table', '12', null], [2, 'sales', 'Customers', 'table', '3', null], [3, 'dbo', 'BigOrders', 'view', null, 'CREATE VIEW BigOrders AS SELECT * FROM Orders WHERE Total > 100']],
    [[1, 'Id', 'int', false, true, null, 1], [1, 'CustomerId', 'int', false, false, null, 0], [1, 'Total', 'decimal(10,2)', true, false, '((0))', 0], [2, 'Id', 'int', false, false, null, 1]],
    [[1, 'CustomerId', 'sales', 'Customers', 'Id']], [[1, 'PK_Orders', true], [1, 'IX_Orders_CustomerId', false]], ['16.0.4135.4', 'Developer Edition (64-bit)']);
  assert.strictEqual(s.dialect, 'mssql');
  assert.strictEqual(s.server, 'SQL Server 16.0.4135.4 (Developer Edition (64-bit))');
  const o = s.objects[0];
  assert.deepStrictEqual([o.name, o.rows, o.selectTop], ['Orders', 12, 'SELECT TOP (200) * FROM [dbo].[Orders];']);
  assert.deepStrictEqual(o.foreignKeys, [{ from: 'CustomerId', table: 'sales.Customers', to: 'Id' }]);
  assert.match(o.sql, /\[Id\] int IDENTITY\(1,1\) NOT NULL,\n {2}\[CustomerId\] int NOT NULL,\n {2}\[Total\] decimal\(10,2\) NULL DEFAULT \(\(0\)\),\n {2}PRIMARY KEY \(\[Id\]\)/);
  assert.strictEqual(s.objects[1].name, 'sales.Customers');
  assert.strictEqual(s.objects[2].sql, 'CREATE VIEW BigOrders AS SELECT * FROM Orders WHERE Total > 100');
  assert.deepStrictEqual([srv.cellValue(new Date('2026-01-02T03:04:05Z')), srv.cellValue(Buffer.from('abc')), srv.cellValue(10n), srv.cellValue({ a: 1 })], ['2026-01-02T03:04:05.000Z', { blob: 3 }, '10', '{"a":1}']);
});

test('MCP config: .mcp.json + user servers, ${VAR} expansion, Nova\'s own server skipped, untrusted folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-mcpc-'));
  fs.writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: {
    nova: { type: 'http', url: 'http://127.0.0.1:7811/mcp' },
    shop: { command: 'node', args: ['${MOCK_DIR}/mock-mcp.js'], env: { SHOP: '${SHOP_NAME:-demo}' } },
    remote: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer ${NO_SUCH_TOKEN}' } },
    old: { type: 'sse', url: 'https://x/sse' }, bad: { type: 'ws' }
  } }));
  process.env.MOCK_DIR = __dirname;
  const list = await mcpc.configured(dir, { mine: { command: 'my-server' }, shop: { command: 'node', args: [MOCK] } }, 7811);
  assert.deepStrictEqual(list.map((s) => `${s.name}:${s.source}:${s.kind || s.error}`), ['shop:user:stdio', 'remote:project:http', 'old:project:http', 'bad:project:unknown type ws', 'mine:user:stdio']);
  const p = (await mcpc.configured(dir, {}, 7811)).find((s) => s.name === 'shop');
  assert.deepStrictEqual([p.args[0], p.env.SHOP], [`${__dirname}/mock-mcp.js`, 'demo']);
  assert.strictEqual(list[1].headers.Authorization, 'Bearer ');
  const untrusted = await mcpc.configured(dir, { mine: { command: 'x' } }, 7811, false);
  assert.deepStrictEqual([untrusted.map((s) => s.name), untrusted.projectSkipped], [['mine'], 4]);
});

test('MCP over stdio: initialize, tools (read-only hint), call, errors, stop', async () => {
  const owner = 'w-stdio';
  const r = await mcpc.list(owner, { servers: { shop: { command: process.execPath, args: [MOCK], env: { SHOP: 'unit' } } } });
  assert.strictEqual(r.servers.length, 1);
  const s = r.servers[0];
  assert.ok(!s.error, s.error);
  assert.deepStrictEqual(J(s.server), { name: 'mock-shop', version: '1.2.3' });
  assert.deepStrictEqual(s.tools.map((t) => [t.name, t.readOnly]), [['lookup_order', true], ['refund_order', false]]);
  assert.deepStrictEqual(await mcpc.call(owner, 'shop', 'lookup_order', { id: 1001 }), { content: '{"id":1001,"customer":"Ada","total":42.5,"status":"shipped"}', isError: false });
  assert.deepStrictEqual(await mcpc.call(owner, 'shop', 'lookup_order', { id: 7 }), { content: 'No order 7', isError: true });
  assert.match((await mcpc.call(owner, 'shop', 'nope', {})).error, /Unknown tool nope/);
  // the same config reuses the running server
  const first = mcpc._clients.get(owner).get('shop').client;
  await mcpc.list(owner, { servers: { shop: { command: process.execPath, args: [MOCK], env: { SHOP: 'unit' } } } });
  assert.strictEqual(mcpc._clients.get(owner).get('shop').client, first);
  mcpc.stop(owner);
  assert.ok(!mcpc._clients.has(owner));
  const bad = await mcpc.list('w-bad', { servers: { gone: { command: process.execPath, args: ['-e', 'console.error("boom: missing API key"); process.exit(3)'] } } });
  assert.match(bad.servers[0].error, /exited \(code 3\).*boom: missing API key/);
  mcpc.stop('w-bad');
});

test('MCP over Streamable HTTP: SSE answers, session id, headers, 401', async () => {
  const p = spawn(process.execPath, [MOCK, '--http', '0'], { env: { ...process.env, MOCK_MCP_TOKEN: 'tok' } });
  const port = await new Promise((res) => p.stdout.on('data', (d) => { const m = String(d).match(/listening (\d+)/); if (m) res(+m[1]); }));
  try {
    const url = `http://127.0.0.1:${port}/mcp`;
    const r = await mcpc.list('w-http', { servers: { shop: { type: 'http', url, headers: { Authorization: 'Bearer tok' } } } });
    assert.ok(!r.servers[0].error, r.servers[0].error);
    assert.strictEqual(r.servers[0].tools.length, 2);
    assert.ok(mcpc._clients.get('w-http').get('shop').client.session);
    assert.deepStrictEqual(await mcpc.call('w-http', 'shop', 'refund_order', { id: 1002, reason: 'late' }), { content: 'Refunded order 1002 (late)', isError: false });
    const denied = await mcpc.list('w-401', { servers: { shop: { type: 'http', url } } });
    assert.deepStrictEqual([denied.servers[0].needsAuth, denied.servers[0].error], [true, `sign-in needed (127.0.0.1:${port})`]); // since 0.28: OAuth sign-in
  } finally { mcpc.stop('w-http'); mcpc.stop('w-401'); p.kill(); }
});

test('MCP tool results -> text', () => {
  assert.strictEqual(mcpc.resultText({ content: [{ type: 'text', text: 'a' }, { type: 'image', mimeType: 'image/png', data: 'x' }, { type: 'resource', resource: { uri: 'file:///x', text: 'body' } }, { type: 'resource_link', uri: 'file:///y' }] }), 'a\n[image image/png]\nbody\n[resource file:///y]');
  assert.strictEqual(mcpc.resultText({ content: [], structuredContent: { n: 1 } }), '{\n  "n": 1\n}');
});

test('Node heap snapshot: the agent writes a V8 snapshot on request; objects by constructor, paths to root', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-nh-'));
  const prog = path.join(dir, 'app.js');
  fs.writeFileSync(prog, 'class Invoice { constructor(i) { this.n = i; this.items = [i]; } }\nglobal.ledger = { invoices: [] };\nfor (let i = 0; i < 3000; i++) ledger.invoices.push(new Invoice(i));\nsetInterval(() => {}, 1000);\n');
  const env = await nodeheap.env('');
  assert.match(env.NODE_OPTIONS, /--require ".*nova-heap-agent\.js"/);
  const child = spawn(process.execPath, [prog], { env: { ...process.env, ...env } });
  try {
    for (let i = 0; i < 100 && !nodeheap._clients.has(child.pid); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(nodeheap._clients.has(child.pid), 'agent connected');
    assert.match((await nodeheap.snapshot([424242])).error, /not connected to Nova/);
    const r = await nodeheap.snapshot([child.pid]);
    assert.ok(!r.error, r.error);
    const inv = r.types.find((t) => t.name === 'Invoice');
    assert.strictEqual(inv.count, 3000);
    assert.ok(r.objects > 10000 && r.bytes > inv.bytes);
    const a = heapgraph.analyze(r.graph);
    const t = a.types.find((x) => x.name === 'Invoice');
    assert.ok(t.inclusive > t.bytes, 'retains its items arrays');
    const chain = []; for (let n = a.paths('Invoice'); n; n = n.children[0]) chain.push(n.name);
    assert.ok(chain.includes('global') && chain[chain.length - 1] === '[Global object]', chain.join(' <- '));
    assert.ok(a.refs('Invoice').children.some((c) => c.name === 'Array'));
  } finally { child.kill(); }
  assert.deepStrictEqual(['object', 'closure', 'concatenated string', 'array', 'code', 'hidden', 'number'].map((x) => nodeheap.groupName(x, 'Foo')), ['Foo', '(closure)', '(string)', '(array)', '(compiled code)', '(system)', '(number)']);
});

test('heap graph roots can carry their own label', () => {
  const g = heapgraph.build({ addr: [1, 2], size: [8, 8], type: [1, 1], edgeCount: [1, 0], edges: [2], roots: [{ addr: 1, label: 'Global object' }], typeNames: new Map([[1, 'X']]) });
  assert.deepStrictEqual(g.roots, [{ node: 0, label: 'Global object' }]);
});
