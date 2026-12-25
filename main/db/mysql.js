// Nova IDE - MySQL / MariaDB for the Database Explorer (mysql2, pure JavaScript): tables and views with columns, keys,
// indexes, row counts; stored procedures, functions and triggers with their definitions; queries with several result
// sets (multipleStatements); grid edits in one transaction.
'use strict';

const q = (n) => `\`${String(n).replace(/`/g, '``')}\``;

async function client(c, password, database) {
  const mysql = require('mysql2/promise');
  return mysql.createConnection({
    host: c.host || 'localhost', port: c.port || 3306, user: c.user || undefined, password, database: database !== undefined ? database : (c.database || undefined),
    multipleStatements: true, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, connectTimeout: 15000,
    ssl: c.ssl === 'require' ? { rejectUnauthorized: true } : c.ssl === 'no-verify' ? { rejectUnauthorized: false } : undefined
  });
}

async function version(c, pw) {
  const db = await client(c, pw);
  try { const [rows] = await db.query('SELECT VERSION() AS v'); return /mariadb/i.test(rows[0].v) ? `MariaDB ${rows[0].v.replace(/-MariaDB.*$/i, '')}` : `MySQL ${rows[0].v}`; } finally { db.end().catch(() => {}); }
}

async function schema(c, pw, cellValue) {
  const db = await client(c, pw);
  try {
    const [[{ d }]] = await db.query('SELECT DATABASE() AS d');
    if (!d) {
      // no database chosen: the server's databases, to pick one
      const [dbs] = await db.query("SELECT schema_name AS n FROM information_schema.schemata WHERE schema_name NOT IN ('mysql','information_schema','performance_schema','sys') ORDER BY 1");
      return { objects: [], routines: [], databases: dbs.map((r) => r.n), dialect: 'mysql', server: await version(c, pw), note: 'Choose a database (Database field of the connection) to see its tables.' };
    }
    const [dbList] = await db.query("SELECT schema_name AS n FROM information_schema.schemata WHERE schema_name NOT IN ('mysql','information_schema','performance_schema','sys') ORDER BY 1").catch(() => [[]]);
    const [objs] = await db.query("SELECT table_name AS name, table_type AS type, table_rows AS est FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY (table_type = 'VIEW'), table_name");
    const [cols] = await db.query('SELECT table_name AS t, column_name AS name, column_type AS type, is_nullable AS nullable, column_default AS dflt, extra, column_key AS ckey FROM information_schema.columns WHERE table_schema = DATABASE() ORDER BY table_name, ordinal_position');
    const [fks] = await db.query('SELECT table_name AS t, column_name AS c, referenced_table_name AS rt, referenced_column_name AS rc FROM information_schema.key_column_usage WHERE table_schema = DATABASE() AND referenced_table_name IS NOT NULL');
    const [idx] = await db.query('SELECT DISTINCT table_name AS t, index_name AS name, non_unique AS nu FROM information_schema.statistics WHERE table_schema = DATABASE() ORDER BY index_name');
    const [routines] = await db.query("SELECT routine_name AS name, routine_type AS type FROM information_schema.routines WHERE routine_schema = DATABASE() ORDER BY routine_type, routine_name");
    const [triggers] = await db.query('SELECT trigger_name AS name, event_object_table AS t FROM information_schema.triggers WHERE trigger_schema = DATABASE() ORDER BY 1');
    const objects = [];
    for (const o of objs) {
      const name = o.name || o.NAME || o.TABLE_NAME;
      const type = /VIEW/i.test(o.type || o.TABLE_TYPE) ? 'view' : 'table';
      const my = cols.filter((x) => (x.t || x.TABLE_NAME) === name);
      const columns = my.map((x) => ({ name: x.name || x.COLUMN_NAME, type: x.type || x.COLUMN_TYPE, notNull: (x.nullable || x.IS_NULLABLE) === 'NO', default: /auto_increment/i.test(x.extra || x.EXTRA || '') ? 'identity' : (x.dflt != null ? x.dflt : x.COLUMN_DEFAULT) || null, pk: (x.ckey || x.COLUMN_KEY) === 'PRI' }));
      let rows = type === 'table' ? Number(o.est || o.TABLE_ROWS || 0) : null;
      if (type === 'table' && rows < 100000) { try { const [[r]] = await db.query(`SELECT COUNT(*) AS n FROM ${q(name)}`); rows = Number(r.n); } catch {} }
      let sql = '';
      try { const [[r]] = await db.query(`SHOW CREATE ${type === 'view' ? 'VIEW' : 'TABLE'} ${q(name)}`); sql = r['Create Table'] || r['Create View'] || ''; } catch {}
      objects.push({
        name, schema: null, type, rows, sql,
        selectTop: `SELECT * FROM ${q(name)} LIMIT 200;`,
        columns,
        foreignKeys: fks.filter((f) => (f.t || f.TABLE_NAME) === name).map((f) => ({ from: f.c || f.COLUMN_NAME, table: f.rt || f.REFERENCED_TABLE_NAME, to: f.rc || f.REFERENCED_COLUMN_NAME })),
        indexes: idx.filter((x) => (x.t || x.TABLE_NAME) === name && (x.name || x.INDEX_NAME) !== 'PRIMARY').map((x) => ({ name: x.name || x.INDEX_NAME, unique: Number(x.nu != null ? x.nu : x.NON_UNIQUE) === 0 }))
      });
    }
    const progs = [];
    for (const r of routines) {
      const name = r.name || r.ROUTINE_NAME;
      const type = (r.type || r.ROUTINE_TYPE) === 'FUNCTION' ? 'function' : 'procedure';
      let def = '';
      try { const [[x]] = await db.query(`SHOW CREATE ${type === 'function' ? 'FUNCTION' : 'PROCEDURE'} ${q(name)}`); def = x['Create Function'] || x['Create Procedure'] || ''; } catch {}
      progs.push({ name, type, sql: def, exec: type === 'function' ? `SELECT ${q(name)}();` : `CALL ${q(name)}();` });
    }
    for (const t of triggers) {
      const name = t.name || t.TRIGGER_NAME;
      let def = '';
      try { const [[x]] = await db.query(`SHOW CREATE TRIGGER ${q(name)}`); def = x['SQL Original Statement'] || ''; } catch {}
      progs.push({ name, type: 'trigger', table: t.t || t.EVENT_OBJECT_TABLE, sql: def });
    }
    return { objects, routines: progs, database: d, databases: dbList.map((r) => r.n || r.N || r.SCHEMA_NAME), dialect: 'mysql', server: await version(c, pw) };
  } finally { db.end().catch(() => {}); }
}

async function query(c, pw, sql, limit, cellValue) {
  const db = await client(c, pw);
  const started = Date.now();
  const messages = [];
  try {
    const [res, fields] = await db.query({ sql, rowsAsArray: true });
    // one statement: rows (with fields) or a result header; several: arrays of those
    const many = Array.isArray(fields) && fields.some((f) => f === undefined || Array.isArray(f));
    const sets = many ? res.map((r, i) => [r, fields[i]]) : [[res, fields]];
    const results = [];
    let changes = 0;
    for (const [r, f] of sets) {
      if (Array.isArray(r) && f) results.push({ columns: f.map((x) => x.name), rows: r.slice(0, limit).map((row) => row.map(cellValue)), more: r.length > limit });
      else if (r && typeof r.affectedRows === 'number') { changes += r.affectedRows; messages.push(`(${r.affectedRows} row${r.affectedRows === 1 ? '' : 's'} affected)${r.warningStatus ? ` — ${r.warningStatus} warning(s)` : ''}`); }
    }
    return { results, changes, messages, saved: false, ddl: /^\s*(create|drop|alter|rename)\b/im.test(sql), ms: Date.now() - started };
  } catch (e) {
    return { error: `${e.code ? `${e.code}: ` : ''}${e.sqlMessage || e.message}` };
  } finally { db.end().catch(() => {}); }
}

async function apply(c, pw, built, editError) {
  const db = await client(c, pw);
  try {
    await db.beginTransaction();
    for (let i = 0; i < built.length; i++) {
      let r;
      try { [r] = await db.query(built[i].sql, built[i].params); } catch (e) { await db.rollback().catch(() => {}); return editError(i, built[i], e.sqlMessage || e.message); }
      if (built[i].expect != null && r.affectedRows !== built[i].expect) { await db.rollback(); return editError(i, built[i], `${r.affectedRows} rows matched instead of 1 (changed or deleted meanwhile?)`); }
    }
    await db.commit();
    return { ok: true, count: built.length };
  } finally { db.end().catch(() => {}); }
}

module.exports = { schema, query, apply, version, quote: q };
