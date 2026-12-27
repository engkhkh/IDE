// Nova IDE - Database Explorer for database servers: PostgreSQL (node-postgres) and SQL Server (tedious, the
// driver behind mssql). A connection is a URL without its password — postgres://user@host:5432/db?ssl=require,
// mssql://user@host:1433/db?encrypt=true&trust=true&instance=SQLEXPRESS — so the renderer can keep and show it;
// passwords are stored apart, encrypted with the OS key store (Electron safeStorage).
'use strict';

const path = require('path');
const fsp = require('fs/promises');

const isServer = (t) => /^(postgres|postgresql|mssql|mysql|mariadb|oracle|mongodb|mongodb\+srv|redis|rediss):\/\//i.test(String(t || ''));
// postgres, mssql, mysql (MySQL / MariaDB), oracle, mongo (MongoDB), redis
function kindOf(t) {
  const m = /^([\w+]+):/.exec(String(t || '').toLowerCase());
  const s = m ? m[1] : '';
  return { mssql: 'mssql', mysql: 'mysql', mariadb: 'mysql', oracle: 'oracle', mongodb: 'mongo', 'mongodb+srv': 'mongo', redis: 'redis', rediss: 'redis' }[s] || 'postgres';
}
const DEFAULT_PORT = { postgres: 5432, mssql: 1433, mysql: 3306, oracle: 1521, mongo: 27017, redis: 6379 };
const SCHEME = { postgres: 'postgres', mssql: 'mssql', mysql: 'mysql', oracle: 'oracle', mongo: 'mongodb', redis: 'redis' };
const engine = (kind) => ({ mysql: () => require('./db/mysql'), oracle: () => require('./db/oracle'), mongo: () => require('./db/mongo'), redis: () => require('./db/redis') }[kind] || (() => null))();

// ---------------- connection URLs and connection strings ----------------
function parseUrl(u) {
  const kind = kindOf(u);
  // URL only knows the authority of "special" schemes: parse the rest as http://
  const m = new URL(String(u).replace(/^[\w+]+:/, 'http:'));
  const o = Object.fromEntries(m.searchParams);
  const dflt = { mssql: 'master', postgres: 'postgres', mysql: '', oracle: 'FREEPDB1', mongo: '', redis: '0' }[kind];
  return {
    kind,
    host: decodeURIComponent(m.hostname).replace(/^\[|\]$/g, '') || 'localhost',
    port: m.port ? +m.port : null,
    database: decodeURIComponent(m.pathname.replace(/^\//, '')) || dflt,
    srv: /^mongodb\+srv:/i.test(u),
    tls: /^rediss:/i.test(u) || o.tls === 'true',
    sid: o.sid || '', schema: o.schema || '', privilege: o.privilege || '', authSource: o.authSource || '', replicaSet: o.replicaSet || '',
    user: decodeURIComponent(m.username || ''),
    ssl: o.ssl || 'prefer',
    encrypt: o.encrypt !== 'false',
    trust: o.trust === 'true' || o.tlsAllowInvalidCertificates === 'true',
    instance: o.instance || '',
    password: m.password ? decodeURIComponent(m.password) : undefined
  };
}
function makeUrl(c) {
  const enc = encodeURIComponent;
  const q = new URLSearchParams();
  const kind = c.kind || 'postgres';
  if (kind === 'mssql') { if (c.encrypt === false) q.set('encrypt', 'false'); if (c.trust) q.set('trust', 'true'); if (c.instance) q.set('instance', c.instance); }
  else if (kind === 'postgres' || kind === 'mysql') { if (c.ssl && c.ssl !== 'prefer') q.set('ssl', c.ssl); }
  else if (kind === 'oracle') { if (c.sid) q.set('sid', c.sid); if (c.schema) q.set('schema', c.schema); if (c.privilege) q.set('privilege', c.privilege); }
  else if (kind === 'mongo') { if (c.authSource) q.set('authSource', c.authSource); if (c.tls) q.set('tls', 'true'); if (c.trust) q.set('trust', 'true'); if (c.replicaSet) q.set('replicaSet', c.replicaSet); }
  else if (kind === 'redis') { if (c.trust) q.set('trust', 'true'); }
  const host = /:/.test(c.host) ? `[${c.host}]` : (c.host || 'localhost');
  const scheme = kind === 'mongo' && c.srv ? 'mongodb+srv' : kind === 'redis' && c.tls ? 'rediss' : SCHEME[kind];
  return `${scheme}://${c.user ? `${enc(c.user)}@` : ''}${host}${c.port && !(kind === 'mongo' && c.srv) ? `:${c.port}` : ''}/${enc(c.database || '')}${[...q].length ? `?${q}` : ''}`;
}
// ADO.NET / Npgsql connection strings (appsettings.json ConnectionStrings) and postgres:// URIs
function parseConnectionString(s) {
  s = String(s || '').trim();
  // MongoDB / Redis / MySQL / Oracle URIs (a password in them is taken apart)
  if (/^(mongodb(\+srv)?|redis|rediss|mysql|mariadb|oracle):\/\//i.test(s)) {
    const c = parseUrl(s);
    const m = new URL(s.replace(/^[\w+]+:/, 'http:'));
    if (c.kind === 'mongo') { c.authSource = m.searchParams.get('authSource') || ''; c.tls = m.searchParams.get('tls') === 'true' || m.searchParams.get('ssl') === 'true'; }
    if (m.password) c.password = decodeURIComponent(m.password);
    return c;
  }
  if (/^postgres(ql)?:\/\//i.test(s)) { const c = parseUrl(s); const q = new URL(s).searchParams; if (q.get('sslmode')) c.ssl = q.get('sslmode'); return c; }
  const kv = {};
  for (const part of s.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    kv[part.slice(0, i).trim().toLowerCase().replace(/\s+/g, ' ')] = part.slice(i + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  const get = (...k) => { for (const x of k) if (kv[x] != null) return kv[x]; return undefined; };
  // Microsoft.Data.Sqlite: "Data Source=app.db"
  const ds = get('data source', 'datasource', 'filename');
  if (ds && /\.(db|sqlite3?|db3)$/i.test(ds) && !get('initial catalog', 'database', 'user id', 'host')) return { kind: 'sqlite', file: ds };
  // Oracle (ODP.NET): Data Source=host:1521/SERVICE or a (DESCRIPTION=...) descriptor
  if (ds && (/^[\w.-]+(:\d+)?\/[\w.$#-]+$/.test(ds) || /^\(DESCRIPTION/i.test(ds) || /^\/\/[\w.-]/.test(ds))) {
    let host = 'localhost', port = 1521, database = '', sid = '';
    const ez = /^(?:\/\/)?([\w.-]+)(?::(\d+))?\/([\w.$#-]+)$/.exec(ds);
    if (ez) { host = ez[1]; port = ez[2] ? +ez[2] : 1521; database = ez[3]; }
    else { host = (/HOST\s*=\s*([^)\s]+)/i.exec(ds) || [])[1] || host; port = +((/PORT\s*=\s*(\d+)/i.exec(ds) || [])[1] || 1521); database = (/SERVICE_NAME\s*=\s*([^)\s]+)/i.exec(ds) || [])[1] || ''; sid = (/\bSID\s*=\s*([^)\s]+)/i.exec(ds) || [])[1] || ''; }
    return { kind: 'oracle', host, port, database, sid, user: get('user id', 'uid', 'user') || '', password: get('password', 'pwd') };
  }
  // MySQL Connector/NET, MySqlConnector: Server=...;Port=3306;Uid / User=...;SslMode=...
  if ((get('port') === '3306' || get('sslmode') != null || get('allowuservariables') != null || get('allowpublickeyretrieval') != null) && get('initial catalog') == null) {
    const sm = (get('sslmode', 'ssl mode') || '').toLowerCase();
    return { kind: 'mysql', host: (get('server', 'host', 'data source') || 'localhost').split(',')[0], port: +(get('port') || 3306), database: get('database') || '', user: get('uid', 'user id', 'user', 'username') || '', password: get('pwd', 'password'), ssl: sm === 'none' || sm === 'disabled' ? 'disable' : /verify/.test(sm) ? 'require' : sm === 'required' ? 'no-verify' : 'prefer' };
  }
  const npgsql = get('host') != null || get('username') != null || /^\s*(server|host)\s*=.*;\s*port\s*=\s*5432/i.test(s);
  if (npgsql) {
    const ssl = (get('ssl mode', 'sslmode') || 'prefer').toLowerCase();
    const host = get('host', 'server') || 'localhost';
    return { kind: 'postgres', host: host.split(',')[0], port: +(get('port') || 5432), database: get('database', 'db') || 'postgres', user: get('username', 'user id', 'userid', 'user', 'uid') || '', password: get('password', 'pwd'), ssl: { disable: 'disable', require: 'require', 'verify-ca': 'require', 'verify-full': 'require' }[ssl] || 'prefer' };
  }
  let server = get('server', 'data source', 'address', 'addr', 'network address') || 'localhost';
  server = server.replace(/^tcp:/i, '');
  let port = null, instance = '';
  const pm = server.match(/^(.*),(\d+)$/);
  if (pm) { server = pm[1]; port = +pm[2]; }
  const im = server.match(/^([^\\]+)\\(.+)$/);
  if (im) { server = im[1]; instance = im[2]; }
  if (server === '.' || /^\(local\)$/i.test(server)) server = 'localhost';
  const integrated = /^(true|yes|sspi)$/i.test(get('integrated security', 'trusted_connection') || '');
  return {
    kind: 'mssql', host: server, port, instance, localdb: /^\(localdb\)$/i.test(server),
    database: get('initial catalog', 'database') || 'master',
    user: integrated ? '' : get('user id', 'uid', 'user', 'userid') || '', password: get('password', 'pwd'),
    integrated,
    encrypt: !/^(false|no|optional)$/i.test(get('encrypt') || 'true'),
    trust: /^(true|yes)$/i.test(get('trustservercertificate', 'trust server certificate') || '')
  };
}

// ---------------- passwords (safeStorage) ----------------
let secretsFile = null, safe = null;
const secrets = new Map();
async function loadSecrets() {
  if (!secretsFile || secrets.loaded) return;
  secrets.loaded = true;
  try { const j = JSON.parse(await fsp.readFile(secretsFile, 'utf8')); for (const [k, v] of Object.entries(j)) secrets.set(k, v); } catch {}
}
async function saveSecrets() { if (secretsFile) await fsp.writeFile(secretsFile, JSON.stringify(Object.fromEntries([...secrets].filter(([k]) => k !== 'loaded')))); }
async function setPassword(url, pw) {
  await loadSecrets();
  if (pw == null) sessionPasswords.delete(url);
  if (pw == null || pw === '') secrets.delete(url);
  else if (safe && safe.isEncryptionAvailable()) secrets.set(url, { enc: safe.encryptString(pw).toString('base64') });
  else secrets.set(url, { plain: Buffer.from(pw).toString('base64') });
  await saveSecrets();
}
const sessionPasswords = new Map(); // "don't save the password": kept until Nova closes
// another database of the same server gets the same password, saved the same way
async function copyPassword(from, to) {
  if (sessionPasswords.has(from)) { sessionPasswords.set(to, sessionPasswords.get(from)); return; }
  await loadSecrets();
  if (secrets.has(from)) { secrets.set(to, secrets.get(from)); await saveSecrets(); }
}
async function getPassword(url) {
  if (sessionPasswords.has(url)) return sessionPasswords.get(url);
  await loadSecrets();
  const v = secrets.get(url);
  if (!v) return undefined;
  try { return v.enc ? safe.decryptString(Buffer.from(v.enc, 'base64')) : Buffer.from(v.plain, 'base64').toString(); } catch { return undefined; }
}

// ---------------- PostgreSQL ----------------
async function pgClient(c, password) {
  const { Client } = require('pg');
  const ssl = c.ssl === 'disable' ? false : c.ssl === 'require' ? { rejectUnauthorized: true } : c.ssl === 'no-verify' ? { rejectUnauthorized: false } : undefined;
  const opts = { host: c.host, port: c.port || 5432, database: c.database, user: c.user || undefined, password, connectionTimeoutMillis: 15000, application_name: 'Nova IDE' };
  if (ssl !== undefined) opts.ssl = ssl;
  let client = new Client(opts);
  try { await client.connect(); } catch (e) {
    // "prefer": try SSL first only when the server asks for it
    if (c.ssl === 'prefer' && /pg_hba\.conf.*no encryption|SSL/i.test(e.message)) { client = new Client({ ...opts, ssl: { rejectUnauthorized: false } }); await client.connect(); } else throw e;
  }
  return client;
}
const pgQuote = (n) => `"${String(n).replace(/"/g, '""')}"`;
async function pgSchema(c, pw) {
  const db = await pgClient(c, pw);
  try {
    const objs = (await db.query(`
      SELECT c.oid, n.nspname AS schema, c.relname AS name, CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END AS type,
             c.reltuples::bigint AS estimate, pg_get_viewdef(c.oid, true) AS viewdef
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r','p','v','m') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%'
      ORDER BY 4, 2, 3`)).rows;
    const cols = (await db.query(`
      SELECT a.attrelid AS oid, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS notnull,
             pg_get_expr(d.adbin, d.adrelid) AS dflt, a.attidentity AS ident
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attnum > 0 AND NOT a.attisdropped AND a.attrelid = ANY($1::oid[]) ORDER BY a.attrelid, a.attnum`, [objs.map((o) => o.oid)])).rows;
    const cons = (await db.query(`
      SELECT con.conrelid AS oid, con.contype AS type, con.conname AS name,
             ARRAY(SELECT attname FROM unnest(con.conkey) WITH ORDINALITY k(n, i) JOIN pg_attribute ON attrelid = con.conrelid AND attnum = k.n ORDER BY k.i)::text[] AS cols,
             fn.nspname AS fschema, fc.relname AS ftable,
             ARRAY(SELECT attname FROM unnest(con.confkey) WITH ORDINALITY k(n, i) JOIN pg_attribute ON attrelid = con.confrelid AND attnum = k.n ORDER BY k.i)::text[] AS fcols
      FROM pg_constraint con LEFT JOIN pg_class fc ON fc.oid = con.confrelid LEFT JOIN pg_namespace fn ON fn.oid = fc.relnamespace
      WHERE con.conrelid = ANY($1::oid[]) AND con.contype IN ('p','f','u')`, [objs.map((o) => o.oid)])).rows;
    const idx = (await db.query(`
      SELECT i.indrelid AS oid, ic.relname AS name, i.indisunique AS uniq, i.indisprimary AS pk
      FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid WHERE i.indrelid = ANY($1::oid[]) ORDER BY ic.relname`, [objs.map((o) => o.oid)])).rows;
    // exact row counts for small tables (the estimate is -1 before the first ANALYZE)
    const out = [];
    for (const o of objs) {
      const full = `${pgQuote(o.schema)}.${pgQuote(o.name)}`;
      let rows = o.type === 'table' && o.estimate >= 0 ? Number(o.estimate) : null;
      if (o.type === 'table' && (rows == null || rows < 100000)) { try { rows = Number((await db.query(`SELECT COUNT(*)::bigint AS n FROM ${full}`)).rows[0].n); } catch {} }
      const myCols = cols.filter((x) => x.oid === o.oid);
      const pk = cons.find((x) => x.oid === o.oid && x.type === 'p');
      const columns = myCols.map((x) => ({ name: x.name, type: x.type, notNull: x.notnull, default: x.dflt || (x.ident ? 'identity' : null), pk: !!pk && pk.cols.includes(x.name) }));
      const foreignKeys = [];
      for (const f of cons.filter((x) => x.oid === o.oid && x.type === 'f')) f.cols.forEach((col, i) => foreignKeys.push({ from: col, table: f.fschema === 'public' ? f.ftable : `${f.fschema}.${f.ftable}`, to: f.fcols[i] }));
      const sqlDef = o.type === 'view' ? `CREATE VIEW ${full} AS\n${(o.viewdef || '').trim().replace(/;$/, '')}`
        : `CREATE TABLE ${full} (\n${columns.map((x) => `  ${pgQuote(x.name)} ${x.type}${x.notNull ? ' NOT NULL' : ''}${x.default && x.default !== 'identity' ? ` DEFAULT ${x.default}` : x.default === 'identity' ? ' GENERATED BY DEFAULT AS IDENTITY' : ''}`).join(',\n')}${pk ? `,\n  PRIMARY KEY (${pk.cols.map(pgQuote).join(', ')})` : ''}\n)`;
      out.push({
        name: o.schema === 'public' ? o.name : `${o.schema}.${o.name}`, schema: o.schema, type: o.type, rows, sql: sqlDef,
        selectTop: `SELECT * FROM ${full} LIMIT 200;`,
        columns, foreignKeys,
        indexes: idx.filter((x) => x.oid === o.oid).map((x) => ({ name: x.name, unique: x.uniq }))
      });
    }
    const ver = (await db.query('SHOW server_version')).rows[0].server_version;
    return { objects: out, dialect: 'postgres', server: `PostgreSQL ${ver}` };
  } finally { db.end().catch(() => {}); }
}
function cellValue(v) {
  if (v == null) return null;
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return { blob: v.length };
  if (v instanceof Date) return isNaN(v) ? String(v) : v.toISOString();
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}
async function pgQuery(c, pw, sql, limit) {
  const db = await pgClient(c, pw);
  const started = Date.now();
  try {
    // simple-query protocol: several statements in one call, one result each
    const raw = await db.query({ text: sql, rowMode: 'array' });
    const list = Array.isArray(raw) ? raw : [raw];
    const results = [];
    let changes = 0;
    for (const r of list) {
      if (r.fields && r.fields.length && (r.command === 'SELECT' || r.command === 'SHOW' || r.command === 'FETCH' || r.command === 'EXPLAIN' || r.rows.length || r.command == null || /RETURNING/i.test(sql))) {
        results.push({ columns: r.fields.map((f) => f.name), rows: r.rows.slice(0, limit).map((row) => row.map(cellValue)), more: r.rows.length > limit });
        if (/^(INSERT|UPDATE|DELETE|MERGE)$/.test(r.command)) changes += r.rowCount || 0;
      } else if (/^(INSERT|UPDATE|DELETE|MERGE|COPY)$/.test(r.command)) changes += r.rowCount || 0;
    }
    return { results, changes, saved: false, ddl: list.some((r) => /^(CREATE|DROP|ALTER)/.test(r.command || '')), ms: Date.now() - started };
  } catch (e) {
    return { error: `${e.message}${e.position ? ` (at character ${e.position})` : ''}` };
  } finally { db.end().catch(() => {}); }
}

// ---------------- SQL Server ----------------
// a batch file's "GO" lines separate batches (they are a tool command, not T-SQL)
function splitGo(sql) {
  const out = [];
  let cur = [];
  for (const line of String(sql).split(/\r?\n/)) {
    const m = line.match(/^\s*GO(?:\s+(\d+))?\s*(?:--.*)?$/i);
    if (m) { const t = cur.join('\n'); if (t.trim()) for (let i = 0; i < (+m[1] || 1); i++) out.push(t); cur = []; } else cur.push(line);
  }
  if (cur.join('\n').trim()) out.push(cur.join('\n'));
  return out;
}
function msConnect(c, password) {
  const { Connection } = require('tedious');
  if (c.integrated) return Promise.reject(new Error('Windows authentication (Integrated Security) isn\'t supported: use a SQL Server login (user + password)'));
  if (c.localdb) return Promise.reject(new Error('LocalDB isn\'t supported: connect to a SQL Server instance (Express, Developer, Docker) with a SQL login'));
  const conn = new Connection({
    server: c.host || 'localhost',
    authentication: { type: 'default', options: { userName: c.user, password: password || '' } },
    options: { database: c.database, encrypt: c.encrypt !== false, trustServerCertificate: !!c.trust, ...(c.instance ? { instanceName: c.instance } : { port: c.port || 1433 }), rowCollectionOnRequestCompletion: false, useColumnNames: false, connectTimeout: 15000, requestTimeout: 0, appName: 'Nova IDE' }
  });
  return new Promise((resolve, reject) => {
    conn.on('connect', (err) => (err ? reject(err) : resolve(conn)));
    conn.on('error', () => {});
    conn.connect();
  });
}
// runs one batch: every result set, every rows-affected count
function msBatch(conn, sql, limit) {
  const { Request } = require('tedious');
  return new Promise((resolve, reject) => {
    const sets = [];
    let cur = null, changes = 0;
    const req = new Request(sql, (err) => (err ? reject(err) : resolve({ sets, changes })));
    req.on('columnMetadata', (cols) => { cur = { columns: (Array.isArray(cols) ? cols : Object.values(cols)).map((x) => x.colName), rows: [], more: false }; sets.push(cur); });
    req.on('row', (cols) => { if (!cur) return; if (cur.rows.length >= limit) { cur.more = true; return; } cur.rows.push(cols.map((x) => cellValue(x.value))); });
    // DONE tokens end each statement: after a result set it closes the set, otherwise it carries the rows-affected count
    const done = (rowCount) => { if (cur) cur = null; else if (rowCount) changes += rowCount; };
    req.on('doneInProc', done);
    req.on('done', done);
    conn.execSqlBatch(req);
  });
}
async function msRun(c, pw, sql, limit) {
  // tests only: SQL Server can't run on Nova's test machines, so its tests use a stand-in of msdb / XE (test/mssql-standin.js)
  if (process.env.NOVA_TEST_MSSQL_STANDIN) return require(process.env.NOVA_TEST_MSSQL_STANDIN).run(c, pw, sql, limit);
  const conn = await msConnect(c, pw);
  try {
    const results = [];
    let changes = 0;
    for (const b of splitGo(sql)) { const r = await msBatch(conn, b, limit); results.push(...r.sets); changes += r.changes; }
    return { results, changes };
  } finally { conn.close(); }
}
const msQuote = (n) => `[${String(n).replace(/]/g, ']]')}]`;
async function msSchema(c, pw) {
  const q = (sql) => msRun(c, pw, sql, 100000).then((r) => r.results[0] ? r.results[0].rows : []);
  const objs = await q(`SELECT o.object_id, s.name, o.name, CASE o.type WHEN 'V' THEN 'view' ELSE 'table' END,
      (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = o.object_id AND p.index_id IN (0, 1)), OBJECT_DEFINITION(o.object_id)
    FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0 ORDER BY 4, 2, 3`);
  const cols = await q(`SELECT c.object_id, c.name, TYPE_NAME(c.user_type_id) + CASE WHEN TYPE_NAME(c.user_type_id) IN ('varchar','char','varbinary','binary') THEN '(' + CASE WHEN c.max_length = -1 THEN 'max' ELSE CAST(c.max_length AS varchar) END + ')'
      WHEN TYPE_NAME(c.user_type_id) IN ('nvarchar','nchar') THEN '(' + CASE WHEN c.max_length = -1 THEN 'max' ELSE CAST(c.max_length / 2 AS varchar) END + ')'
      WHEN TYPE_NAME(c.user_type_id) IN ('decimal','numeric') THEN '(' + CAST(c.precision AS varchar) + ',' + CAST(c.scale AS varchar) + ')' ELSE '' END,
      c.is_nullable, c.is_identity, OBJECT_DEFINITION(c.default_object_id),
      CASE WHEN EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.indexes i ON i.object_id = ic.object_id AND i.index_id = ic.index_id WHERE i.is_primary_key = 1 AND ic.object_id = c.object_id AND ic.column_id = c.column_id) THEN 1 ELSE 0 END
    FROM sys.columns c JOIN sys.objects o ON o.object_id = c.object_id WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0 ORDER BY c.object_id, c.column_id`);
  const fks = await q(`SELECT fkc.parent_object_id, pc.name, rs.name, rt.name, rc.name FROM sys.foreign_key_columns fkc
    JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
    JOIN sys.tables rt ON rt.object_id = fkc.referenced_object_id JOIN sys.schemas rs ON rs.schema_id = rt.schema_id
    JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id`);
  const idx = await q("SELECT i.object_id, i.name, i.is_unique FROM sys.indexes i JOIN sys.objects o ON o.object_id = i.object_id WHERE o.type = 'U' AND o.is_ms_shipped = 0 AND i.name IS NOT NULL ORDER BY i.name");
  const ver = await q("SELECT CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(64)), CAST(SERVERPROPERTY('Edition') AS nvarchar(128))");
  return msShape(objs, cols, fks, idx, ver[0]);
}
// rows of the catalog queries -> the Database Explorer's shape (unit-tested without a server)
function msShape(objs, cols, fks, idx, ver) {
  const objects = objs.map(([id, schema, name, type, rows, def]) => {
    const full = `${msQuote(schema)}.${msQuote(name)}`;
    const columns = cols.filter((x) => x[0] === id).map(([, n, t, nullable, identity, dflt, pk]) => ({ name: n, type: t, notNull: !nullable, default: identity ? 'identity' : dflt, pk: !!pk }));
    const pks = columns.filter((x) => x.pk);
    return {
      name: schema === 'dbo' ? name : `${schema}.${name}`, schema, type, rows: rows == null ? null : Number(rows),
      sql: type === 'view' && def ? def.trim() : `CREATE TABLE ${full} (\n${columns.map((x) => `  ${msQuote(x.name)} ${x.type}${x.default === 'identity' ? ' IDENTITY(1,1)' : ''}${x.notNull ? ' NOT NULL' : ' NULL'}${x.default && x.default !== 'identity' ? ` DEFAULT ${x.default}` : ''}`).join(',\n')}${pks.length ? `,\n  PRIMARY KEY (${pks.map((x) => msQuote(x.name)).join(', ')})` : ''}\n)`,
      selectTop: `SELECT TOP (200) * FROM ${full};`,
      columns,
      foreignKeys: fks.filter((x) => x[0] === id).map(([, from, rs, rt, to]) => ({ from, table: rs === 'dbo' ? rt : `${rs}.${rt}`, to })),
      indexes: idx.filter((x) => x[0] === id).map(([, n, u]) => ({ name: n, unique: !!u }))
    };
  });
  return { objects, dialect: 'mssql', server: ver ? `SQL Server ${ver[0]} (${ver[1]})` : 'SQL Server' };
}

// ---------------- programmability: procedures, functions, triggers (Object Explorer's Programmability folder) ----------------
async function pgRoutines(c, pw) {
  const db = await pgClient(c, pw);
  try {
    const r = (await db.query(`SELECT n.nspname AS schema, p.proname AS name, CASE p.prokind WHEN 'p' THEN 'procedure' ELSE 'function' END AS type, pg_get_functiondef(p.oid) AS def, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND p.prokind IN ('f', 'p')
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') ORDER BY 3, 1, 2`)).rows;
    const t = (await db.query(`SELECT t.tgname AS name, c.relname AS tbl, pg_get_triggerdef(t.oid, true) AS def FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE NOT t.tgisinternal AND n.nspname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`)).rows;
    const full = (x) => `${x.schema === 'public' ? '' : `${pgQuote(x.schema)}.`}${pgQuote(x.name)}`;
    return [...r.map((x) => ({ name: x.schema === 'public' ? x.name : `${x.schema}.${x.name}`, type: x.type, sql: x.def, exec: x.type === 'procedure' ? `CALL ${full(x)}(${x.args ? '/* ' + x.args + ' */' : ''});` : `SELECT ${full(x)}(${x.args ? '/* ' + x.args + ' */' : ''});` })),
      ...t.map((x) => ({ name: x.name, type: 'trigger', table: x.tbl, sql: `${x.def};` }))];
  } finally { db.end().catch(() => {}); }
}
async function msRoutines(c, pw) {
  const r = await msRun(c, pw, `SELECT s.name, o.name, o.type, OBJECT_DEFINITION(o.object_id), OBJECT_NAME(o.parent_object_id) FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
    WHERE o.type IN ('P', 'FN', 'IF', 'TF', 'TR') AND o.is_ms_shipped = 0 ORDER BY o.type, s.name, o.name`, 100000);
  return (r.results[0] ? r.results[0].rows : []).map(([schema, name, type, def, parent]) => {
    const kind = type.trim() === 'P' ? 'procedure' : type.trim() === 'TR' ? 'trigger' : 'function';
    const full = `${msQuote(schema)}.${msQuote(name)}`;
    return { name: schema === 'dbo' ? name : `${schema}.${name}`, type: kind, table: parent || undefined, sql: def || '', exec: kind === 'procedure' ? `EXEC ${full};` : kind === 'function' ? (type.trim() === 'FN' ? `SELECT ${full}();` : `SELECT * FROM ${full}();`) : undefined };
  });
}

// ---------------- grid edits: UPDATE / INSERT / DELETE by primary key, all or nothing ----------------
// ops: [{ op: 'update', table: { schema, name }, set: [[col, value]], key: [[col, value]] } | { op: 'insert', values } | { op: 'delete', key }]
// dialect: sqlite ("x", ?), postgres ("x", $n), mssql ([x], literals: tedious parameters need declared types)
function msLiteral(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `N'${String(v).replace(/'/g, "''")}'`;
}
const myQuote = (n) => `\`${String(n).replace(/`/g, '``')}\``;
function buildEdits(dialect, ops) {
  const q = dialect === 'mssql' ? msQuote : dialect === 'mysql' ? myQuote : pgQuote;
  return ops.map((o) => {
    if (!o || !o.table || !o.table.name) throw new Error('bad edit');
    const t = o.table.schema ? `${q(o.table.schema)}.${q(o.table.name)}` : q(o.table.name);
    const params = [];
    const ph = (v) => { if (dialect === 'mssql') return msLiteral(v); params.push(v === undefined ? null : v); return dialect === 'postgres' ? `$${params.length}` : dialect === 'oracle' ? `:${params.length}` : '?'; };
    const where = () => {
      if (!o.key || !o.key.length) throw new Error(`${o.table.name}: no primary key to find the row`);
      return o.key.map(([c, v]) => (v === null ? `${q(c)} IS NULL` : `${q(c)} = ${ph(v)}`)).join(' AND ');
    };
    let sql;
    if (o.op === 'update') { if (!o.set || !o.set.length) throw new Error('nothing to update'); sql = `UPDATE ${t} SET ${o.set.map(([c, v]) => `${q(c)} = ${ph(v)}`).join(', ')} WHERE ${where()}`; }
    else if (o.op === 'insert') sql = o.values && o.values.length ? `INSERT INTO ${t} (${o.values.map(([c]) => q(c)).join(', ')}) VALUES (${o.values.map(([, v]) => ph(v)).join(', ')})` : dialect === 'mysql' ? `INSERT INTO ${t} () VALUES ()` : `INSERT INTO ${t} DEFAULT VALUES`;
    else if (o.op === 'delete') sql = `DELETE FROM ${t} WHERE ${where()}`;
    else throw new Error(`unknown edit ${o.op}`);
    return { sql, params, expect: o.op === 'insert' ? null : 1, op: o.op };
  });
}
const editError = (i, s, msg) => ({ error: `Change ${i + 1} (${s.op}): ${msg} — nothing was saved`, index: i });
async function pgApply(c, pw, built) {
  const db = await pgClient(c, pw);
  try {
    await db.query('BEGIN');
    for (let i = 0; i < built.length; i++) {
      let r;
      try { r = await db.query(built[i].sql, built[i].params); } catch (e) { await db.query('ROLLBACK').catch(() => {}); return editError(i, built[i], e.message); }
      if (built[i].expect != null && r.rowCount !== built[i].expect) { await db.query('ROLLBACK'); return editError(i, built[i], `${r.rowCount} rows matched instead of 1 (changed or deleted meanwhile?)`); }
    }
    await db.query('COMMIT');
    return { ok: true, count: built.length };
  } finally { db.end().catch(() => {}); }
}
async function msApply(c, pw, built) {
  const conn = await msConnect(c, pw);
  try {
    await msBatch(conn, 'SET XACT_ABORT ON; BEGIN TRANSACTION', 1);
    for (let i = 0; i < built.length; i++) {
      let r;
      try { r = await msBatch(conn, built[i].sql, 1); } catch (e) { await msBatch(conn, 'IF @@TRANCOUNT > 0 ROLLBACK', 1).catch(() => {}); return editError(i, built[i], e.message); }
      if (built[i].expect != null && r.changes !== built[i].expect) { await msBatch(conn, 'ROLLBACK', 1); return editError(i, built[i], `${r.changes} rows matched instead of 1 (changed or deleted meanwhile?)`); }
    }
    await msBatch(conn, 'COMMIT', 1);
    return { ok: true, count: built.length };
  } finally { conn.close(); }
}
async function apply(url, ops) {
  try {
    const { c, pw } = await conn(url);
    const eng = engine(c.kind);
    if (c.kind === 'mongo') return await eng.apply(c, pw, ops, editError);
    if (c.kind === 'redis') return { error: 'Redis replies are read-only here: change keys with commands (SET, HSET...)' };
    if (eng) return await eng.apply(c, pw, buildEdits(c.kind, ops), editError);
    const built = buildEdits(c.kind === 'mssql' ? 'mssql' : 'postgres', ops);
    return c.kind === 'mssql' ? await msApply(c, pw, built) : await pgApply(c, pw, built);
  } catch (e) { return { error: e.message }; }
}

// ---------------- entry points ----------------
async function conn(url, password) {
  const c = parseUrl(url);
  const pw = password !== undefined ? password : c.password !== undefined ? c.password : await getPassword(url);
  return { c, pw };
}
async function schema(url) {
  const { c, pw } = await conn(url);
  const eng = engine(c.kind);
  if (eng) return eng.schema(c, pw, cellValue);
  const s = c.kind === 'mssql' ? await msSchema(c, pw) : await pgSchema(c, pw);
  s.routines = await (c.kind === 'mssql' ? msRoutines(c, pw) : pgRoutines(c, pw)).catch(() => []);
  return s;
}
async function query(url, sql, limit = 1000) {
  try {
    const { c, pw } = await conn(url);
    const eng = engine(c.kind);
    if (eng) return await eng.query(c, pw, sql, limit, cellValue);
    if (c.kind !== 'mssql') return await pgQuery(c, pw, sql, limit);
    const started = Date.now();
    const r = await msRun(c, pw, sql, limit);
    return { ...r, saved: false, ddl: /^\s*(create|drop|alter)\b/im.test(sql), ms: Date.now() - started };
  } catch (e) { return { error: e.message }; }
}
// test a connection; on success remember its password: mode 'save' (OS key store), 'session' (memory) or none (just a test)
async function connect(url, password, mode) {
  try {
    const { c, pw } = await conn(url, password);
    let server;
    const eng = engine(c.kind);
    if (eng) server = await eng.version(c, pw);
    else if (c.kind === 'mssql') { const r = await msRun(c, pw, "SELECT CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(64))", 1); server = `SQL Server ${r.results[0].rows[0][0]}`; }
    else { const db = await pgClient(c, pw); try { server = `PostgreSQL ${(await db.query('SHOW server_version')).rows[0].server_version}`; } finally { db.end().catch(() => {}); } }
    if (mode === 'save') { sessionPasswords.delete(url); await setPassword(url, password); }
    else if (mode === 'session') { await setPassword(url, null); sessionPasswords.set(url, password); } // (setPassword(null) also clears the session copy: forget the saved one first)
    return { ok: true, server };
  } catch (e) { return { error: e.message || String(e) }; }
}

// PostgreSQL tools (main/db/pgtools.js): plans, activity, dashboard, maintenance, backup / restore
async function pgTools(url, action, args = {}, settings = {}, onLine = () => {}) {
  try {
    const { c, pw } = await conn(url);
    if (c.kind !== 'postgres') return { error: 'This is for PostgreSQL connections' };
    const T = require('./db/pgtools');
    if (action === 'backup') return await T.backup(c, pw, args, settings, onLine);
    if (action === 'restore') return await T.restore(c, pw, args, settings, onLine);
    const db = await pgClient(c, pw);
    try {
      if (action === 'explain') return await T.explain(db, args.sql, args.analyze);
      if (action === 'activity') return await T.activity(db);
      if (action === 'cancel') return await T.cancel(db, args.pid, args.terminate);
      if (action === 'dashboard') return await T.dashboard(db);
      if (action === 'maintenance') return await T.maintenance(db, args.action, args.table);
      if (action === 'createDatabase') return await T.createDatabase(db, args);
      if (action === 'extension') return await T.installExtension(db, args.name, args.drop);
      return { error: `Unknown PostgreSQL action ${action}` };
    } finally { db.end().catch(() => {}); }
  } catch (e) { return { error: e.message || String(e) }; }
}

module.exports = {
  pgTools,
  DEFAULT_PORT, isServer, kindOf, parseUrl, makeUrl, buildEdits, msLiteral, editError, apply, parseConnectionString, splitGo, msShape, cellValue, schema, query, connect, setPassword, getPassword, copyPassword,
  init({ app, safeStorage }) { safe = safeStorage || null; secretsFile = path.join(app.getPath('userData'), 'db-secrets.json'); }
};
