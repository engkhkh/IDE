// Nova IDE - Connected Services (Phase 54), like Visual Studio's: a project's service dependencies (SQL Server,
// PostgreSQL, MySQL, SQLite, MongoDB, Redis, Azure Storage, RabbitMQ) — the NuGet package added to the project, the
// connection string kept in the project's user secrets (secrets.json, UserSecretsId added to the project file) or in
// appsettings.json, the dependency recorded in Properties/serviceDependencies.json (+ .local.json, as Visual Studio
// does), a connection test, and a local Docker container for it when you want one.
'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const net = require('net');
const crypto = require('crypto');

// the catalog: package (a known good version; NuGet Package Manager updates it), the default connection name and a
// local connection string, the container that provides it, and how the code reads it
const SERVICES = {
  mssql: { label: 'SQL Server Database', pkg: ['Microsoft.Data.SqlClient', '5.2.2'], name: 'DefaultConnection', local: 'Server=localhost,1433;Database={db};User Id=sa;Password={password};TrustServerCertificate=True', image: 'mcr.microsoft.com/mssql/server:2022-latest', port: 1433, env: { ACCEPT_EULA: 'Y', MSSQL_SA_PASSWORD: '{password}' }, use: 'new SqlConnection(builder.Configuration.GetConnectionString("{name}"))' },
  postgresql: { label: 'PostgreSQL', pkg: ['Npgsql', '8.0.5'], name: 'DefaultConnection', local: 'Host=localhost;Port=5432;Database={db};Username=postgres;Password={password}', image: 'postgres:16', port: 5432, env: { POSTGRES_PASSWORD: '{password}', POSTGRES_DB: '{db}' }, use: 'new NpgsqlConnection(builder.Configuration.GetConnectionString("{name}"))' },
  mysql: { label: 'MySQL / MariaDB', pkg: ['MySqlConnector', '2.4.0'], name: 'DefaultConnection', local: 'Server=localhost;Port=3306;Database={db};User=root;Password={password}', image: 'mysql:8.4', port: 3306, env: { MYSQL_ROOT_PASSWORD: '{password}', MYSQL_DATABASE: '{db}' }, use: 'new MySqlConnection(builder.Configuration.GetConnectionString("{name}"))' },
  sqlite: { label: 'SQLite', pkg: ['Microsoft.Data.Sqlite', '8.0.10'], name: 'DefaultConnection', local: 'Data Source={db}.db', use: 'new SqliteConnection(builder.Configuration.GetConnectionString("{name}"))' },
  mongodb: { label: 'MongoDB', pkg: ['MongoDB.Driver', '3.0.0'], name: 'MongoDB', local: 'mongodb://localhost:27017/{db}', image: 'mongo:7', port: 27017, env: {}, use: 'new MongoClient(builder.Configuration.GetConnectionString("{name}"))' },
  redis: { label: 'Redis Cache', pkg: ['StackExchange.Redis', '2.8.16'], name: 'Redis', local: 'localhost:6379', image: 'redis:7', port: 6379, env: {}, use: 'ConnectionMultiplexer.Connect(builder.Configuration.GetConnectionString("{name}")!)' },
  storage: { label: 'Azure Storage (Azurite)', pkg: ['Azure.Storage.Blobs', '12.22.2'], name: 'Storage', local: 'UseDevelopmentStorage=true', image: 'mcr.microsoft.com/azure-storage/azurite', port: 10000, ports: [10000, 10001, 10002], env: {}, use: 'new BlobServiceClient(builder.Configuration.GetConnectionString("{name}"))' },
  rabbitmq: { label: 'RabbitMQ', pkg: ['RabbitMQ.Client', '6.8.1'], name: 'RabbitMQ', local: 'amqp://guest:guest@localhost:5672', image: 'rabbitmq:3-management', port: 5672, ports: [5672, 15672], env: {}, use: 'new ConnectionFactory { Uri = new Uri(builder.Configuration.GetConnectionString("{name}")!) }' }
};

const readText = (f) => fsp.readFile(f, 'utf8').catch(() => null);
const stripJsonComments = (t) => String(t).replace(/^\uFEFF/, '').replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str || '').replace(/,(\s*[}\]])/g, '$1');
async function readJson(f) { const t = await readText(f); if (t == null) return null; try { return JSON.parse(stripJsonComments(t)); } catch { return null; } }
const writeJson = async (f, o) => { await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f, `${JSON.stringify(o, null, 2)}\n`); };
const depsFile = (proj, local) => path.join(path.dirname(proj), 'Properties', local ? 'serviceDependencies.local.json' : 'serviceDependencies.json');

// user secrets: <UserSecretsId> in the project file; %APPDATA%\Microsoft\UserSecrets\<id>\secrets.json
// (~/.microsoft/usersecrets/<id>/secrets.json elsewhere) — what `dotnet user-secrets` uses
function secretsDir() {
  if (process.env.NOVA_USERSECRETS_DIR) return process.env.NOVA_USERSECRETS_DIR;
  return process.platform === 'win32' ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'UserSecrets') : path.join(os.homedir(), '.microsoft', 'usersecrets');
}
const secretsIdOf = (projText) => (/<UserSecretsId>\s*([^<\s]+)\s*<\/UserSecretsId>/i.exec(projText || '') || [])[1] || null;
function addProperty(text, name, value) {
  const m = /<PropertyGroup\b[^>]*>/i.exec(text);
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  if (m) { const at = m.index + m[0].length; return `${text.slice(0, at)}${eol}    <${name}>${value}</${name}>${text.slice(at)}`; }
  return text.replace(/<Project\b[^>]*>/i, (p) => `${p}${eol}  <PropertyGroup>${eol}    <${name}>${value}</${name}>${eol}  </PropertyGroup>`);
}
async function ensureSecretsId(proj) {
  let text = await fsp.readFile(proj, 'utf8');
  let id = secretsIdOf(text);
  if (id) return { id, added: false };
  id = crypto.randomUUID();
  text = addProperty(text, 'UserSecretsId', id);
  await fsp.writeFile(proj, text);
  return { id, added: true };
}
const secretsFile = (id) => path.join(secretsDir(), id, 'secrets.json');
// "ConnectionStrings:Name" in a flat secrets.json (dotnet user-secrets writes flat keys) / nested appsettings.json
async function setSecret(id, key, value) {
  const f = secretsFile(id);
  const o = (await readJson(f)) || {};
  if (value == null) delete o[key]; else o[key] = value;
  await writeJson(f, o);
  return f;
}
async function setAppSetting(proj, key, value) {
  const f = path.join(path.dirname(proj), 'appsettings.json');
  const o = (await readJson(f)) || {};
  const parts = key.split(':');
  let cur = o;
  for (const p of parts.slice(0, -1)) cur = cur[p] = cur[p] && typeof cur[p] === 'object' ? cur[p] : {};
  if (value == null) delete cur[parts[parts.length - 1]]; else cur[parts[parts.length - 1]] = value;
  await writeJson(f, o);
  return f;
}
async function getConnection(proj, key) {
  const text = await readText(proj);
  const id = secretsIdOf(text);
  if (id) { const s = await readJson(secretsFile(id)); if (s && s[key] != null) return { value: s[key], store: 'secrets' }; }
  const a = await readJson(path.join(path.dirname(proj), 'appsettings.json'));
  let cur = a;
  for (const p of key.split(':')) cur = cur && typeof cur === 'object' ? cur[p] : undefined;
  return cur != null ? { value: cur, store: 'appsettings' } : { value: null, store: null };
}

// <PackageReference Include="X" Version="Y" /> into the project's package ItemGroup (unless it is there)
function addPackageText(text, id, version) {
  if (new RegExp(`<PackageReference\\s+Include="${id.replace(/\./g, '\\.')}"`, 'i').test(text)) return { text, added: false };
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const line = `    <PackageReference Include="${id}" Version="${version}" />`;
  const m = /<ItemGroup>(?:(?!<\/ItemGroup>)[\s\S])*?<PackageReference\b[\s\S]*?<\/ItemGroup>/i.exec(text);
  if (m) { const end = m.index + m[0].lastIndexOf('</ItemGroup>'); return { text: `${text.slice(0, end).replace(/[ \t]*$/, '')}${line.trimStart().replace(/^/, '    ')}${eol}  ${text.slice(end)}`, added: true }; }
  const close = text.lastIndexOf('</Project>');
  return { text: `${text.slice(0, close)}  <ItemGroup>${eol}${line}${eol}  </ItemGroup>${eol}${text.slice(close)}`, added: true };
}

async function list(proj) {
  const deps = ((await readJson(depsFile(proj))) || {}).dependencies || {};
  const local = ((await readJson(depsFile(proj, true))) || {}).dependencies || {};
  const out = [];
  for (const [id, d] of Object.entries(deps)) {
    const type = String(d.type || '').split('.')[0];
    const conn = d.connectionId ? await getConnection(proj, d.connectionId) : { value: null, store: null };
    const l = local[id] || {};
    out.push({ id, type, label: (SERVICES[type] || {}).label || d.type, connectionId: d.connectionId || '', connection: conn.value, store: conn.store, local: l.type || null, container: l.containerName || null });
  }
  return out;
}
const fill = (s, v) => String(s || '').replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? v[k] : m));
// add: { type, name, connection, store: 'secrets'|'appsettings', addPackage, container: bool }
async function add(proj, opts) {
  const svc = SERVICES[opts.type];
  if (!svc) return { error: `Unknown service ${opts.type}` };
  const name = (opts.name || svc.name).trim();
  if (!/^[\w.-]+$/.test(name)) return { error: `Not a valid connection name: ${name}` };
  const key = `ConnectionStrings:${name}`;
  const deps = (await readJson(depsFile(proj))) || {};
  deps.dependencies = deps.dependencies || {};
  if (Object.values(deps.dependencies).some((d) => d.connectionId === key)) return { error: `${key} is already a connected service of this project` };
  let n = 1;
  while (deps.dependencies[`${opts.type}${n}`]) n++;
  const id = `${opts.type}${n}`;
  const changed = [];
  // the package
  if (opts.addPackage !== false && svc.pkg) {
    const t = await fsp.readFile(proj, 'utf8');
    const r = addPackageText(t, svc.pkg[0], svc.pkg[1]);
    if (r.added) { await fsp.writeFile(proj, r.text); changed.push(proj); }
  }
  // the connection string
  let where;
  if ((opts.store || 'secrets') === 'secrets') {
    const s = await ensureSecretsId(proj);
    if (s.added && !changed.includes(proj)) changed.push(proj);
    where = await setSecret(s.id, key, opts.connection);
  } else where = await setAppSetting(proj, key, opts.connection);
  changed.push(where);
  deps.dependencies[id] = { type: opts.type, connectionId: key };
  await writeJson(depsFile(proj), deps);
  changed.push(depsFile(proj));
  const local = (await readJson(depsFile(proj, true))) || {};
  local.dependencies = local.dependencies || {};
  local.dependencies[id] = { type: `${opts.type}.${opts.container ? 'container' : 'local'}`, connectionId: key, ...(opts.store === 'appsettings' ? {} : { secretStore: 'LocalSecretsFile' }), ...(opts.container ? { containerName: opts.containerName || `${path.basename(proj).replace(/\.\w+proj$/i, '').toLowerCase()}-${opts.type}` } : {}) };
  await writeJson(depsFile(proj, true), local);
  changed.push(depsFile(proj, true));
  return { ok: true, id, key, files: [...new Set(changed)], usage: fill(svc.use, { name }), package: svc.pkg ? `${svc.pkg[0]} ${svc.pkg[1]}` : null };
}
async function remove(proj, id) {
  const deps = (await readJson(depsFile(proj))) || {};
  const d = deps.dependencies && deps.dependencies[id];
  if (!d) return { error: `No connected service ${id}` };
  delete deps.dependencies[id];
  await writeJson(depsFile(proj), deps);
  const local = (await readJson(depsFile(proj, true))) || {};
  if (local.dependencies) { delete local.dependencies[id]; await writeJson(depsFile(proj, true), local); }
  // the connection string goes too (the package stays: other code may use it)
  const sid = secretsIdOf(await readText(proj));
  if (sid && d.connectionId) await setSecret(sid, d.connectionId, null);
  if (d.connectionId) { const a = await readJson(path.join(path.dirname(proj), 'appsettings.json')); if (a) { let cur = a; const parts = d.connectionId.split(':'); for (const p of parts.slice(0, -1)) cur = cur && cur[p]; if (cur && cur[parts[parts.length - 1]] != null) await setAppSetting(proj, d.connectionId, null); } }
  return { ok: true };
}

// StackExchange.Redis "host:port,password=x,ssl=true" → redis:// for the Database Explorer's client
function redisUrl(cs) {
  if (/^rediss?:\/\//i.test(cs)) return { url: cs };
  const parts = String(cs).split(',').map((x) => x.trim()).filter(Boolean);
  const hostPort = parts.find((p) => !p.includes('=')) || 'localhost:6379';
  const kv = Object.fromEntries(parts.filter((p) => p.includes('=')).map((p) => { const i = p.indexOf('='); return [p.slice(0, i).toLowerCase(), p.slice(i + 1)]; }));
  const ssl = /^true$/i.test(kv.ssl || '');
  return { url: `${ssl ? 'rediss' : 'redis'}://${kv.user ? `${encodeURIComponent(kv.user)}@` : ''}${hostPort.includes(':') ? hostPort : `${hostPort}:6379`}/0`, password: kv.password };
}
function tcpCheck(host, port, timeout = 4000) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (r) => { try { s.destroy(); } catch { /* gone */ } resolve(r); };
    s.setTimeout(timeout, () => done({ ok: false, error: `No answer from ${host}:${port}` }));
    s.on('connect', () => done({ ok: true, server: `${host}:${port} accepts connections` }));
    s.on('error', (e) => done({ ok: false, error: `${host}:${port}: ${e.code || e.message}` }));
  });
}
async function test(proj, type, cs) {
  if (!cs) return { ok: false, error: 'No connection string' };
  if (type === 'sqlite') {
    const ds = (/(?:data source|filename)\s*=\s*([^;]+)/i.exec(cs) || [])[1];
    if (!ds) return { ok: false, error: 'No Data Source in the connection string' };
    const f = path.isAbsolute(ds.trim()) ? ds.trim() : path.join(path.dirname(proj), ds.trim());
    return fs.existsSync(f) ? { ok: true, server: `SQLite file ${f}` } : { ok: true, server: `SQLite: ${f} will be created when the app opens it` };
  }
  if (type === 'storage') {
    if (/UseDevelopmentStorage=true/i.test(cs)) return tcpCheck('127.0.0.1', 10000);
    const ep = (/BlobEndpoint=(https?:\/\/[^;]+)/i.exec(cs) || [])[1];
    if (ep) { const u = new URL(ep); return tcpCheck(u.hostname, +(u.port || (u.protocol === 'https:' ? 443 : 80))); }
    const acct = (/AccountName=([^;]+)/i.exec(cs) || [])[1];
    return acct ? tcpCheck(`${acct}.blob.core.windows.net`, 443) : { ok: false, error: 'No account or endpoint in the connection string' };
  }
  if (type === 'rabbitmq') { try { const u = new URL(cs); return tcpCheck(u.hostname, +(u.port || 5672)); } catch { return { ok: false, error: 'Not an amqp:// URI' }; } }
  const srv = require('./dbserver');
  let url, password;
  if (type === 'redis') ({ url, password } = redisUrl(cs));
  else {
    const c = srv.parseConnectionString(cs);
    if (!c || !c.kind || c.kind === 'sqlite') return { ok: false, error: 'The connection string could not be read' };
    password = c.password;
    url = srv.makeUrl(c);
  }
  const r = await srv.connect(url, password, 'once').catch((e) => ({ error: e.message }));
  return r && !r.error ? { ok: true, server: r.server || 'connected' } : { ok: false, error: (r && r.error) || 'could not connect' };
}
// `docker run -d` for a local container of the service (ports published on the same numbers)
function containerArgs(type, name, vars) {
  const svc = SERVICES[type];
  if (!svc || !svc.image) return null;
  const ports = svc.ports || [svc.port];
  return ['run', '-d', '--name', name, ...ports.flatMap((p) => ['-p', `${p}:${p}`]), ...Object.entries(svc.env || {}).flatMap(([k, v]) => ['-e', `${k}=${fill(v, vars)}`]), svc.image];
}

module.exports = {
  SERVICES, secretsDir, secretsIdOf, addPackageText, addProperty, list, add, remove, test, redisUrl, containerArgs, fill, getConnection,
  register({ ipcMain }) {
    ipcMain.handle('connsvc:catalog', () => Object.fromEntries(Object.entries(SERVICES).map(([k, v]) => [k, { label: v.label, name: v.name, local: v.local, package: v.pkg ? `${v.pkg[0]} ${v.pkg[1]}` : null, container: !!v.image, image: v.image || null }])));
    ipcMain.handle('connsvc:list', (_e, proj) => list(proj));
    ipcMain.handle('connsvc:add', (_e, proj, opts) => add(proj, opts).catch((e) => ({ error: e.message })));
    ipcMain.handle('connsvc:remove', (_e, proj, id) => remove(proj, id).catch((e) => ({ error: e.message })));
    ipcMain.handle('connsvc:test', (_e, proj, type, cs) => test(proj, type, cs).catch((e) => ({ ok: false, error: e.message })));
    ipcMain.handle('connsvc:containerArgs', (_e, type, name, vars) => containerArgs(type, name, vars));
  }
};
