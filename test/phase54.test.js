// Phase 54: Visual Studio gaps — WSL launch profiles (wsl.exe list parsing with UTF-16, paths inside WSL, the
// distribution / dotnet found through a stand-in wsl), Class View (the C# declaration parser, partial types, project
// files without bin / obj / nested projects) and Connected Services (package, user secrets, serviceDependencies,
// connection tests against real servers, the local container command).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const W = require('../main/wsl');
const CV = require('../main/classview');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova54-'));
process.env.NOVA_USERSECRETS_DIR = path.join(tmp, 'usersecrets');
const CS = require('../main/connsvc');
const w = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const port = (p) => new Promise((r) => { const s = net.connect(p, '127.0.0.1'); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });

test('WSL: the list in UTF-16, paths inside WSL, distributions and dotnet through wsl', async () => {
  const u16 = Buffer.from('  NAME            STATE           VERSION\r\n* Ubuntu-24.04    Running         2\r\n  Debian          Stopped         2\r\n  docker-desktop  Running         2\r\n', 'utf16le');
  const list = W.parseList(W.decode(u16));
  assert.deepStrictEqual(list.map((d) => [d.name, d.default, d.state]), [['Ubuntu-24.04', true, 'Running'], ['Debian', false, 'Stopped'], ['docker-desktop', false, 'Running']]);
  assert.strictEqual(W.decode(Buffer.from('plain')), 'plain');
  assert.strictEqual(W.toWsl('C:\\src\\Shop\\bin\\Debug\\net8.0\\Shop.dll'), '/mnt/c/src/Shop/bin/Debug/net8.0/Shop.dll');
  assert.strictEqual(W.toWsl('E:\\'), '/mnt/e');
  assert.strictEqual(W.toWsl('\\\\wsl.localhost\\Ubuntu\\home\\me\\app'), '/home/me/app');
  assert.strictEqual(W.toWsl('/home/me'), '/home/me');
  process.env.NOVA_WSL = path.join(__dirname, 'wsl-shim.js');
  try {
    assert.deepStrictEqual((await W.distros({})).distros.map((d) => d.name), ['Ubuntu-24.04', 'Debian']);
    assert.deepStrictEqual(await W.pickDistro({}, ''), { distro: 'Ubuntu-24.04' });
    assert.deepStrictEqual(await W.pickDistro({}, 'debian'), { distro: 'Debian' });
    assert.match((await W.pickDistro({}, 'Arch')).error, /no WSL distribution named Arch \(installed: Ubuntu-24.04, Debian\)/);
    const dn = await W.dotnetIn({}, 'Debian');
    assert.match(dn.dotnet || '', /\/dotnet$/);
    assert.match(dn.path, /\/usr\/bin/);
    process.env.NOVA_WSL_DISTROS = '';
    assert.match((await W.distros({})).error, /no installed distributions/);
  } finally { delete process.env.NOVA_WSL; delete process.env.NOVA_WSL_DISTROS; }
  assert.match((await W.distros({ wslPath: path.join(tmp, 'no-such-wsl') })).error, /not found: WSL is not installed/);
});

test('Class View: namespaces, types, members with their lines', () => {
  const types = CV.parseCSharp(fs.readFileSync(path.join(__dirname, 'fixtures', 'classview-sample.cs'), 'utf8'), 'a.cs');
  const by = Object.fromEntries(types.map((t) => [t.fullName, t]));
  assert.deepStrictEqual(Object.keys(by), ['Shop.Core.Order', 'Shop.Core.Order.Status', 'Shop.Core.Order.Nested', 'Shop.Core.IRepo`1', 'Shop.Core.Person', 'Shop.Core.Point', 'Shop.Core.OrderHandler', 'Shop.Core.Money']);
  const o = by['Shop.Core.Order'];
  assert.deepStrictEqual([o.kind, o.access, o.line, o.bases], ['class', 'public', 7, ['EntityBase', 'IComparable<Order>', 'IDisposable']]);
  const sig = o.members.map((m) => `${m.kind}:${m.signature}@${m.line}`);
  for (const x of ['const:MaxLines : int@9', 'field:_lines : List<OrderLine>@10', 'field:s_count : int@11', 'field:s_other : int@11', 'event:Changed : EventHandler?@12', 'property:Name : string@13', 'property:Total : decimal@14', 'indexer:this[int] : int@15', 'ctor:Order()@16', 'ctor:Order(string)@17', 'method:Add(OrderLine, int) : void@18', 'method:SaveAsync<T>(T, CancellationToken) : Task<bool>@19', 'method:OnChanged() : void@20', 'operator:operator +(Order, Order)@22', 'field:_square : Func<int, int>@24', 'destructor:~Order()@25'])
    assert.ok(sig.includes(x), `${x} in ${sig.join(' | ')}`);
  assert.ok(!sig.some((x) => /Fake|not a brace|s_count\+\+/.test(x)), 'comments, strings and bodies are skipped');
  assert.strictEqual(o.members.find((m) => m.name === '_lines').access, 'private');
  assert.strictEqual(o.members.find((m) => m.name === 'MaxLines').static, true);
  assert.deepStrictEqual(by['Shop.Core.Order.Status'].members.map((m) => m.name), ['New', 'Paid', 'Shipped']);
  assert.strictEqual(by['Shop.Core.Order.Nested'].parent, 'Shop.Core.Order');
  assert.strictEqual(by['Shop.Core.Order.Nested'].access, 'private');
  assert.deepStrictEqual(by['Shop.Core.IRepo`1'].members.map((m) => `${m.kind}:${m.signature}:${m.access}`), ['method:Find(int) : T?:public', 'property:All : IEnumerable<T>:public']);
  assert.deepStrictEqual(by['Shop.Core.Person'].members.map((m) => m.signature), ['First : string', 'Last : string']);
  assert.deepStrictEqual(by['Shop.Core.Point'].members.map((m) => m.name), ['X', 'Y', 'Len']);
  assert.strictEqual(by['Shop.Core.Point'].kind, 'record struct');
  assert.strictEqual(by['Shop.Core.OrderHandler'].signature, 'OrderHandler(Order, string) : void');
  assert.deepStrictEqual(by['Shop.Core.Money'].members.map((m) => m.signature), ['Amount : decimal', 'Currency : string']);
  // block namespaces, a type without a namespace, raw and verbatim strings
  const t2 = CV.parseCSharp('class Top { string s = """\n  { class Inside { } }\n  """; string v = @"a ""{"" b"; }\nnamespace A.B { namespace C { internal sealed class D<T, U> : Base<T> where T : new() { private D() { } } } }', 'b.cs');
  assert.deepStrictEqual(t2.map((t) => `${t.fullName}:${t.access}:${t.members.map((m) => m.name).join(',')}`), ['Top:internal:s,v', 'A.B.C.D`2:internal:D']);
});

test('Class View: project files (no bin / obj / nested projects), partial types merged', async () => {
  w('App/App.csproj', '<Project Sdk="Microsoft.NET.Sdk"></Project>');
  w('App/Models/Order.cs', 'namespace App.Models;\npublic partial class Order : IEntity { public int Id { get; set; } }\n');
  w('App/Models/Order.Logic.cs', 'namespace App.Models;\npublic partial class Order : IComparable { public void Ship() { } }\n');
  w('App/obj/Debug/Generated.cs', 'class GeneratedJunk { }');
  w('App/bin/x.cs', 'class BinJunk { }');
  w('App/Tests/Tests.csproj', '<Project Sdk="Microsoft.NET.Sdk"></Project>');
  w('App/Tests/T.cs', 'class TestOnly { }');
  const r = await CV.projectClasses(path.join(tmp, 'App/App.csproj'));
  assert.strictEqual(r.files, 2);
  assert.deepStrictEqual(r.types.map((t) => t.fullName), ['App.Models.Order']);
  const o = r.types[0];
  assert.deepStrictEqual([...o.bases].sort(), ['IComparable', 'IEntity']);
  assert.deepStrictEqual(o.locations.map((l) => path.basename(l.file)).sort(), ['Order.Logic.cs', 'Order.cs']);
  assert.deepStrictEqual(o.members.map((m) => `${m.name}@${path.basename(m.file)}:${m.line}`).sort(), ['Id@Order.cs:2', 'Ship@Order.Logic.cs:2']);
});

test('Connected Services: package, user secrets, serviceDependencies, remove', async () => {
  const proj = w('Web/Web.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
  w('Web/appsettings.json', '{\n  // comment\n  "Logging": { "LogLevel": { "Default": "Information" } },\n}\n');
  let r = await CS.add(proj, { type: 'postgresql', name: 'DefaultConnection', connection: 'Host=localhost;Port=5433;Database=postgres;Username=postgres;Password=novapass', store: 'secrets', addPackage: true });
  assert.ok(r.ok, r.error);
  const text = fs.readFileSync(proj, 'utf8');
  assert.match(text, /<UserSecretsId>[0-9a-f-]{36}<\/UserSecretsId>/);
  assert.match(text, /<PackageReference Include="Npgsql" Version="8\.0\.5" \/>/);
  const id = CS.secretsIdOf(text);
  const secrets = JSON.parse(fs.readFileSync(path.join(tmp, 'usersecrets', id, 'secrets.json'), 'utf8'));
  assert.strictEqual(secrets['ConnectionStrings:DefaultConnection'], 'Host=localhost;Port=5433;Database=postgres;Username=postgres;Password=novapass');
  const deps = JSON.parse(fs.readFileSync(path.join(tmp, 'Web/Properties/serviceDependencies.json'), 'utf8'));
  assert.deepStrictEqual(deps, { dependencies: { postgresql1: { type: 'postgresql', connectionId: 'ConnectionStrings:DefaultConnection' } } });
  const local = JSON.parse(fs.readFileSync(path.join(tmp, 'Web/Properties/serviceDependencies.local.json'), 'utf8'));
  assert.deepStrictEqual(local.dependencies.postgresql1, { type: 'postgresql.local', connectionId: 'ConnectionStrings:DefaultConnection', secretStore: 'LocalSecretsFile' });
  assert.match(r.usage, /new NpgsqlConnection\(builder\.Configuration\.GetConnectionString\("DefaultConnection"\)\)/);
  assert.match((await CS.add(proj, { type: 'mssql', name: 'DefaultConnection', connection: 'x' })).error, /already a connected service/);
  r = await CS.add(proj, { type: 'redis', name: 'Cache', connection: 'localhost:6379,password=novapass', store: 'appsettings', container: true, containerName: 'web-redis' });
  assert.ok(r.ok, r.error);
  const app = JSON.parse(fs.readFileSync(path.join(tmp, 'Web/appsettings.json'), 'utf8'));
  assert.deepStrictEqual(app, { Logging: { LogLevel: { Default: 'Information' } }, ConnectionStrings: { Cache: 'localhost:6379,password=novapass' } });
  assert.match(fs.readFileSync(proj, 'utf8'), /Include="StackExchange\.Redis"/);
  let list = await CS.list(proj);
  assert.deepStrictEqual(list.map((d) => [d.id, d.type, d.connectionId, d.store, d.local, d.container]), [
    ['postgresql1', 'postgresql', 'ConnectionStrings:DefaultConnection', 'secrets', 'postgresql.local', null],
    ['redis1', 'redis', 'ConnectionStrings:Cache', 'appsettings', 'redis.container', 'web-redis']]);
  assert.ok((await CS.remove(proj, 'redis1')).ok);
  list = await CS.list(proj);
  assert.deepStrictEqual(list.map((d) => d.id), ['postgresql1']);
  assert.ok(!('Cache' in (JSON.parse(fs.readFileSync(path.join(tmp, 'Web/appsettings.json'), 'utf8')).ConnectionStrings || {})));
  assert.deepStrictEqual(CS.containerArgs('postgresql', 'web-pg', { password: 'P@ss1', db: 'Web' }), ['run', '-d', '--name', 'web-pg', '-p', '5432:5432', '-e', 'POSTGRES_PASSWORD=P@ss1', '-e', 'POSTGRES_DB=Web', 'postgres:16']);
  assert.deepStrictEqual(CS.containerArgs('storage', 'az', {}).slice(4, 10), ['-p', '10000:10000', '-p', '10001:10001', '-p', '10002:10002']);
  assert.strictEqual(CS.containerArgs('sqlite', 'x', {}), null);
  assert.deepStrictEqual(CS.redisUrl('cache.local:6380,password=a b,ssl=true'), { url: 'rediss://cache.local:6380/0', password: 'a b' });
});

test('Connected Services: Test Connection against real servers', async () => {
  const proj = path.join(tmp, 'Web/Web.csproj');
  const r = {};
  if (await port(5433)) r.pg = await CS.test(proj, 'postgresql', 'Host=127.0.0.1;Port=5433;Database=postgres;Username=postgres;Password=novapass');
  if (await port(3306)) r.my = await CS.test(proj, 'mysql', 'Server=127.0.0.1;Port=3306;Database=mysql;User=nova;Password=novapass');
  if (await port(6379)) r.redis = await CS.test(proj, 'redis', '127.0.0.1:6379,password=novapass');
  if (await port(27017)) r.mongo = await CS.test(proj, 'mongodb', 'mongodb://127.0.0.1:27017/test');
  for (const [k, v] of Object.entries(r)) assert.ok(v.ok, `${k}: ${v.error}`);
  if (r.pg) assert.match(r.pg.server, /PostgreSQL 16/);
  if (await port(5433)) assert.ok(!(await CS.test(proj, 'postgresql', 'Host=127.0.0.1;Port=5433;Database=postgres;Username=postgres;Password=wrong')).ok);
  assert.match((await CS.test(proj, 'rabbitmq', 'amqp://guest:guest@127.0.0.1:1')).error, /127\.0\.0\.1:1: ECONNREFUSED/);
  assert.match((await CS.test(proj, 'sqlite', 'Data Source=app.db')).server, /will be created/);
  console.log('tested:', Object.keys(r).join(', ') || 'no servers running');
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
