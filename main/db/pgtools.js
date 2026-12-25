// Nova IDE - PostgreSQL tools (like pgAdmin / SSMS): execution plans (EXPLAIN [ANALYZE], as a tree with the costly
// steps marked), Activity Monitor (pg_stat_activity, locks; cancel / terminate), server dashboard (sizes, schemas,
// extensions, roles, sequences, settings), Backup / Restore (pg_dump, pg_restore, psql), Create Database, VACUUM / ANALYZE.
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const isWin = process.platform === 'win32';
const q = (n) => `"${String(n).replace(/"/g, '""')}"`;

// ---------------- execution plans ----------------
// EXPLAIN (FORMAT JSON) -> a flat list of nodes with depth, for a tree view; ANALYZE runs the statement inside a
// transaction that is rolled back, so an UPDATE / DELETE being measured changes nothing
function flattenPlan(plan) {
  const nodes = [];
  const total = plan['Actual Total Time'] != null ? plan['Actual Total Time'] * (plan['Actual Loops'] || 1) : plan['Total Cost'];
  const walk = (p, depth, underLimit) => {
    const kids = p.Plans || [];
    const self = p['Actual Total Time'] != null
      ? Math.max(0, p['Actual Total Time'] * (p['Actual Loops'] || 1) - kids.reduce((s, k) => s + (k['Actual Total Time'] || 0) * (k['Actual Loops'] || 1), 0))
      : Math.max(0, p['Total Cost'] - kids.reduce((s, k) => s + (k['Total Cost'] || 0), 0));
    const detail = [p['Relation Name'] && `on ${p.Schema && p.Schema !== 'public' ? `${p.Schema}.` : ''}${p['Relation Name']}${p.Alias && p.Alias !== p['Relation Name'] ? ` ${p.Alias}` : ''}`, p['Index Name'] && `using ${p['Index Name']}`,
      p['Join Type'] && p['Node Type'] !== 'Hash' && `${p['Join Type']} join`, p['Sort Key'] && `by ${p['Sort Key'].join(', ')}`, p['Group Key'] && `group by ${p['Group Key'].join(', ')}`].filter(Boolean).join(' ');
    nodes.push({
      depth, type: p['Node Type'], detail,
      cost: p['Total Cost'], startupCost: p['Startup Cost'], rows: p['Plan Rows'], width: p['Plan Width'],
      actualRows: p['Actual Rows'], loops: p['Actual Loops'], time: p['Actual Total Time'],
      self, pct: total ? Math.round((self / total) * 1000) / 10 : 0,
      filter: p.Filter || p['Index Cond'] || p['Hash Cond'] || p['Join Filter'] || p['Recheck Cond'] || null,
      removed: p['Rows Removed by Filter'] || null,
      buffers: p['Shared Hit Blocks'] != null ? { hit: p['Shared Hit Blocks'], read: p['Shared Read Blocks'] } : null,
      // a big misestimate (actual vs planned rows) is the usual reason for a bad plan
      misestimate: p['Actual Rows'] != null && p['Plan Rows'] ? Math.max(p['Actual Rows'] / Math.max(1, p['Plan Rows']), p['Plan Rows'] / Math.max(1, p['Actual Rows'])) : null,
      underLimit: !!underLimit,
      seqScanBig: p['Node Type'] === 'Seq Scan' && (p['Actual Rows'] != null ? p['Actual Rows'] * (p['Actual Loops'] || 1) : p['Plan Rows']) >= 10000
    });
    for (const k of kids) walk(k, depth + 1, underLimit || p['Node Type'] === 'Limit');
  };
  walk(plan, 0, false);
  return nodes;
}
async function explain(db, sql, analyze) {
  const stmt = String(sql).trim().replace(/;\s*$/, '');
  if (!stmt) throw new Error('No statement to explain');
  if (/;\s*\S/.test(stmt.replace(/'[^']*'/g, ''))) throw new Error('Explain one statement at a time (select it)');
  const opts = analyze ? 'ANALYZE, BUFFERS, VERBOSE false, FORMAT JSON' : 'FORMAT JSON';
  if (analyze) await db.query('BEGIN');
  try {
    const r = await db.query(`EXPLAIN (${opts}) ${stmt}`);
    const j = r.rows[0]['QUERY PLAN'];
    const top = (typeof j === 'string' ? JSON.parse(j) : j)[0];
    const nodes = flattenPlan(top.Plan);
    const hints = [];
    for (const n of nodes) {
      if (n.seqScanBig) hints.push(`Seq Scan ${n.detail} reads ${n.actualRows != null ? n.actualRows * (n.loops || 1) : n.rows} rows${n.filter ? `, filter ${n.filter}: an index on the filtered column(s) may help` : ''}`);
      if (n.misestimate && n.misestimate >= 10 && !(n.underLimit && n.actualRows < n.rows)) hints.push(`${n.type} ${n.detail}: planned ${n.rows} rows, got ${n.actualRows} — run ANALYZE on the table so the statistics are current`);
    }
    const text = (await db.query(`EXPLAIN (${analyze ? 'ANALYZE, ' : ''}FORMAT TEXT) ${stmt}`).catch(() => ({ rows: [] }))).rows.map((x) => x['QUERY PLAN']).join('\n');
    return { nodes, planningTime: top['Planning Time'], executionTime: top['Execution Time'], totalCost: top.Plan['Total Cost'], analyze: !!analyze, hints, text };
  } finally { if (analyze) await db.query('ROLLBACK').catch(() => {}); }
}

// ---------------- Activity Monitor ----------------
async function activity(db) {
  const r = await db.query(`
    SELECT a.pid, a.usename AS "user", a.datname AS database, a.application_name AS application, a.client_addr::text AS client, a.state,
           a.wait_event_type AS wait_type, a.wait_event AS wait,
           EXTRACT(EPOCH FROM (now() - a.query_start))::float AS seconds, EXTRACT(EPOCH FROM (now() - a.backend_start))::float AS connected,
           a.backend_type AS kind, left(a.query, 2000) AS query, pg_blocking_pids(a.pid) AS blocked_by, a.pid = pg_backend_pid() AS me
    FROM pg_stat_activity a WHERE a.backend_type = 'client backend' OR a.state IS NOT NULL ORDER BY (a.state = 'active') DESC, a.query_start NULLS LAST`);
  const locks = (await db.query(`SELECT l.pid, l.locktype, l.mode, l.granted, c.relname AS relation FROM pg_locks l LEFT JOIN pg_class c ON c.oid = l.relation
    WHERE l.pid <> pg_backend_pid() AND (NOT l.granted OR l.locktype = 'relation') AND (c.relname IS NULL OR c.relname NOT LIKE 'pg\\_%') ORDER BY l.granted, l.pid`)).rows;
  return { sessions: r.rows.map((x) => ({ ...x, blocked_by: x.blocked_by || [] })), locks };
}
async function cancel(db, pid, terminate) {
  const r = await db.query(`SELECT ${terminate ? 'pg_terminate_backend' : 'pg_cancel_backend'}($1) AS ok`, [pid]);
  return { ok: !!r.rows[0].ok };
}

// ---------------- dashboard ----------------
async function dashboard(db) {
  const one = async (sql, p) => (await db.query(sql, p).catch(() => ({ rows: [] }))).rows;
  const [info] = await one(`SELECT version() AS version, current_database() AS database, pg_size_pretty(pg_database_size(current_database())) AS size,
    current_user AS "user", inet_server_addr()::text AS address, current_setting('data_directory', true) AS data_dir, pg_postmaster_start_time() AS started,
    (SELECT count(*) FROM pg_stat_activity)::int AS connections, current_setting('max_connections')::int AS max_connections`);
  const databases = await one(`SELECT datname AS name, pg_size_pretty(pg_database_size(datname)) AS size, pg_database_size(datname)::bigint AS bytes, pg_encoding_to_char(encoding) AS encoding, datcollate AS collation
    FROM pg_database WHERE NOT datistemplate ORDER BY datname`);
  const schemas = await one(`SELECT n.nspname AS name, pg_get_userbyid(n.nspowner) AS owner, count(c.oid)::int AS tables, pg_size_pretty(COALESCE(sum(pg_total_relation_size(c.oid)), 0)::bigint) AS size
    FROM pg_namespace n LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relkind IN ('r', 'p', 'm')
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') AND n.nspname NOT LIKE 'pg_temp%' AND n.nspname NOT LIKE 'pg_toast_temp%' GROUP BY 1, 2 ORDER BY 1`);
  const tables = await one(`SELECT n.nspname AS schema, c.relname AS name, pg_size_pretty(pg_total_relation_size(c.oid)) AS total, pg_size_pretty(pg_relation_size(c.oid)) AS data,
      pg_size_pretty(pg_indexes_size(c.oid)) AS indexes, s.n_live_tup::bigint AS live_rows, s.n_dead_tup::bigint AS dead_rows, s.seq_scan::bigint AS seq_scans, s.idx_scan::bigint AS index_scans,
      GREATEST(s.last_vacuum, s.last_autovacuum) AS vacuumed, GREATEST(s.last_analyze, s.last_autoanalyze) AS analyzed
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
    WHERE c.relkind IN ('r', 'p', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%' ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 100`);
  const extensions = await one(`SELECT a.name, a.default_version, e.extversion AS installed, a.comment FROM pg_available_extensions a LEFT JOIN pg_extension e ON e.extname = a.name ORDER BY (e.extversion IS NULL), a.name`);
  const roles = await one(`SELECT rolname AS name, rolsuper AS superuser, rolcreatedb AS createdb, rolcreaterole AS createrole, rolcanlogin AS login, rolreplication AS replication, rolconnlimit AS conn_limit,
      ARRAY(SELECT b.rolname FROM pg_auth_members m JOIN pg_roles b ON b.oid = m.roleid WHERE m.member = r.oid)::text[] AS member_of
    FROM pg_roles r WHERE rolname NOT LIKE 'pg\\_%' ORDER BY 1`);
  const sequences = await one(`SELECT schemaname AS schema, sequencename AS name, data_type::text AS type, last_value::text AS last_value, increment_by::text AS increment FROM pg_sequences
    WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2`);
  const settings = await one(`SELECT name, setting, unit, short_desc AS description FROM pg_settings WHERE name IN ('shared_buffers', 'work_mem', 'maintenance_work_mem', 'effective_cache_size', 'max_connections',
    'random_page_cost', 'max_wal_size', 'autovacuum', 'log_min_duration_statement', 'statement_timeout', 'timezone', 'server_encoding', 'max_parallel_workers_per_gather', 'jit') ORDER BY name`);
  const [cache] = await one(`SELECT round(100.0 * sum(blks_hit) / NULLIF(sum(blks_hit) + sum(blks_read), 0), 2)::float AS hit_ratio FROM pg_stat_database`);
  return { info: { ...info, cacheHitRatio: cache && cache.hit_ratio }, databases, schemas, tables, extensions, roles, sequences, settings };
}

// ---------------- maintenance and DDL helpers ----------------
async function maintenance(db, action, table) {
  const t = table ? ` ${table.split('.').map(q).join('.')}` : '';
  const sql = { vacuum: `VACUUM (VERBOSE, ANALYZE)${t}`, analyze: `ANALYZE VERBOSE${t}`, reindex: table ? `REINDEX TABLE${t}` : 'REINDEX DATABASE CURRENT_DATABASE', 'vacuum-full': `VACUUM (FULL, VERBOSE, ANALYZE)${t}` }[action];
  if (!sql) throw new Error(`Unknown action ${action}`);
  const notices = [];
  const onNotice = (n) => notices.push(n.message);
  db.on('notice', onNotice);
  try { await db.query(sql); } catch (e) { if (/REINDEX DATABASE CURRENT_DATABASE/.test(sql) && /syntax/.test(e.message)) await db.query(`REINDEX DATABASE ${q((await db.query('SELECT current_database() AS d')).rows[0].d)}`); else throw e; } finally { db.removeListener('notice', onNotice); }
  return { ok: true, sql, notices };
}
async function createDatabase(db, { name, owner, encoding, template }) {
  if (!/^[A-Za-z_][\w$-]{0,62}$/.test(name || '')) throw new Error('A database name: letters, digits, "_", "$", "-"');
  await db.query(`CREATE DATABASE ${q(name)}${owner ? ` OWNER ${q(owner)}` : ''}${encoding ? ` ENCODING '${encoding.replace(/'/g, '')}'` : ''}${template ? ` TEMPLATE ${q(template)}` : ''}`);
  return { ok: true };
}
async function installExtension(db, name, drop) {
  await db.query(drop ? `DROP EXTENSION IF EXISTS ${q(name)}` : `CREATE EXTENSION IF NOT EXISTS ${q(name)}`);
  return { ok: true };
}

// ---------------- Backup / Restore with the PostgreSQL client tools ----------------
// pg_dump / pg_restore / psql: settings.pgBinPath, PATH, or the usual install folders
function pgTool(name, settings = {}) {
  const exe = isWin ? `${name}.exe` : name;
  const dirs = [];
  if (settings.pgBinPath) dirs.push(settings.pgBinPath);
  dirs.push(...(process.env.PATH || '').split(path.delimiter));
  const versions = (base) => { try { return fs.readdirSync(base).filter((v) => /^\d+/.test(v)).sort((a, b) => parseFloat(b) - parseFloat(a)).map((v) => path.join(base, v, 'bin')); } catch { return []; } };
  if (isWin) dirs.push(...versions(path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PostgreSQL')));
  else if (process.platform === 'darwin') dirs.push('/Applications/Postgres.app/Contents/Versions/latest/bin', '/opt/homebrew/bin', '/usr/local/bin', ...versions('/Library/PostgreSQL'));
  else dirs.push(...versions('/usr/lib/postgresql'), '/usr/local/pgsql/bin');
  for (const d of dirs) { if (!d) continue; const f = path.join(d, exe); if (fs.existsSync(f)) return f; }
  return null;
}
// runs a client tool with the connection in the environment (PGPASSWORD is not on the command line)
function runTool(file, args, c, password, onLine) {
  return new Promise((resolve) => {
    const env = { ...process.env, PGHOST: c.host, PGPORT: String(c.port || 5432), PGUSER: c.user || '', PGDATABASE: c.database || 'postgres', PGAPPNAME: 'Nova IDE', ...(password ? { PGPASSWORD: password } : {}), ...(c.ssl && c.ssl !== 'prefer' ? { PGSSLMODE: c.ssl === 'no-verify' ? 'require' : c.ssl } : {}) };
    const p = spawn(file, args, { env, windowsHide: true });
    let tail = '';
    const take = (d) => { const t = d.toString(); tail = (tail + t).slice(-6000); for (const l of t.split(/\r?\n/)) if (l.trim()) onLine(l); };
    p.stdout.on('data', take);
    p.stderr.on('data', take);
    p.on('error', (e) => resolve({ error: e.message }));
    p.on('close', (code) => resolve(code === 0 ? { ok: true } : { error: tail.trim().split(/\r?\n/).slice(-4).join('\n') || `exit code ${code}` }));
  });
}
// format: custom (.backup / .dump, for pg_restore), plain (.sql), directory, tar; what: all / schema / data; tables: only these
async function backup(c, password, opts, settings, onLine) {
  const tool = pgTool('pg_dump', settings);
  if (!tool) return { error: 'pg_dump was not found: install the PostgreSQL client tools (they come with PostgreSQL), or set "pgBinPath" in settings' };
  const fmt = { custom: 'c', plain: 'p', directory: 'd', tar: 't' }[opts.format || 'custom'];
  const args = ['--verbose', `--format=${fmt}`, `--file=${opts.file}`, ...(opts.what === 'schema' ? ['--schema-only'] : opts.what === 'data' ? ['--data-only'] : []),
    ...(opts.noOwner ? ['--no-owner', '--no-privileges'] : []), ...(opts.clean && fmt === 'p' ? ['--clean', '--if-exists'] : []), ...(opts.inserts && fmt === 'p' ? ['--column-inserts'] : []),
    ...(opts.tables || []).map((t) => `--table=${t}`), ...(opts.schemas || []).map((s) => `--schema=${s}`), c.database];
  const r = await runTool(tool, args, c, password, onLine);
  if (r.ok) { let size = 0; try { const st = fs.statSync(opts.file); size = st.isDirectory() ? fs.readdirSync(opts.file).reduce((s, f) => s + fs.statSync(path.join(opts.file, f)).size, 0) : st.size; } catch { /* */ } return { ok: true, file: opts.file, size, tool }; }
  return r;
}
async function restore(c, password, opts, settings, onLine) {
  // a plain .sql file goes through psql; the other formats through pg_restore
  let plain = /\.sql$/i.test(opts.file);
  if (!plain && fs.existsSync(opts.file) && fs.statSync(opts.file).isFile()) { const head = Buffer.alloc(5); const fd = fs.openSync(opts.file, 'r'); fs.readSync(fd, head, 0, 5, 0); fs.closeSync(fd); plain = head.toString('latin1') !== 'PGDMP' && !/\.tar$/i.test(opts.file); }
  const tool = pgTool(plain ? 'psql' : 'pg_restore', settings);
  if (!tool) return { error: `${plain ? 'psql' : 'pg_restore'} was not found: install the PostgreSQL client tools, or set "pgBinPath" in settings` };
  const target = { ...c, database: opts.database || c.database };
  const args = plain
    ? ['--no-psqlrc', '--set', 'ON_ERROR_STOP=1', '--echo-errors', '--file', opts.file, target.database]
    : ['--verbose', `--dbname=${target.database}`, ...(opts.clean ? ['--clean', '--if-exists'] : []), ...(opts.noOwner ? ['--no-owner', '--no-privileges'] : []), ...(opts.what === 'schema' ? ['--schema-only'] : opts.what === 'data' ? ['--data-only'] : []), opts.file];
  const r = await runTool(tool, args, target, password, onLine);
  return r.ok ? { ok: true, tool, database: target.database } : r;
}

module.exports = { flattenPlan, explain, activity, cancel, dashboard, maintenance, createDatabase, installExtension, pgTool, backup, restore };
