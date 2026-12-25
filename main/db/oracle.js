// Nova IDE - Oracle Database for the Database Explorer (node-oracledb in Thin mode: pure JavaScript, no Oracle
// Instant Client needed). oracle://user@host:1521/SERVICE (or ?sid=XE): the schema's tables and views (columns, keys,
// indexes, row counts, DDL), procedures / functions / packages / triggers / sequences with their source; SQL*Plus-style
// scripts (statements end with ; and PL/SQL blocks with a / line), DBMS_OUTPUT in the messages; grid edits.
'use strict';

const q = (n) => `"${String(n).replace(/"/g, '""')}"`;
// Oracle keeps unquoted names in upper case: show them as written, quote when needed
const nameOut = (n) => (/^[A-Z][A-Z0-9_$#]*$/.test(n) ? n : q(n));

function connectString(c) {
  const host = c.host || 'localhost';
  const port = c.port || 1521;
  if (c.sid) return `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${c.sid})))`;
  return `${host}:${port}/${c.database || 'FREEPDB1'}`;
}
async function client(c, password) {
  const oracledb = require('oracledb');
  oracledb.fetchAsString = [oracledb.CLOB];
  oracledb.fetchAsBuffer = [oracledb.BLOB];
  return oracledb.getConnection({ user: c.user, password, connectString: connectString(c), connectTimeout: 15, ...(c.privilege === 'sysdba' ? { privilege: oracledb.SYSDBA } : {}) });
}
async function version(c, pw) {
  const db = await client(c, pw);
  try { return `Oracle ${db.oracleServerVersionString}`; } finally { db.close().catch(() => {}); }
}

// ---------------- scripts: statements and PL/SQL blocks ----------------
// "SELECT 1 FROM dual;" — ";" ends a SQL statement (outside quotes and comments);
// "BEGIN ... END;" / "CREATE OR REPLACE PROCEDURE ..." — a PL/SQL block ends with a line holding only "/"
const PLSQL = /^\s*(DECLARE|BEGIN|CREATE\s+(OR\s+REPLACE\s+)?(EDITIONABLE\s+|NONEDITIONABLE\s+)?(PROCEDURE|FUNCTION|PACKAGE|TRIGGER|TYPE|LIBRARY|JAVA)\b)/i;
function splitScript(text) {
  const out = [];
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  let cur = '';
  let block = false;
  const flush = () => { const t = cur.trim(); if (t) out.push(block ? t : t.replace(/;\s*$/, '')); cur = ''; block = false; };
  const empty = () => !cur.replace(/--[^\n]*(\n|$)/g, '').trim();
  for (const line of lines) {
    if (empty() && PLSQL.test(line)) { cur = ''; block = true; }
    if (block) {
      if (/^\s*\/\s*$/.test(line)) { flush(); continue; }
      cur += `${line}\n`;
      continue;
    }
    // SQL: split on ; outside '...', "..." and -- comments
    let inS = false, inD = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      // a comment: kept with its statement (dropped after one that just ended on this line)
      if (!inS && !inD && ch === '-' && line[i + 1] === '-') { if (cur.trim() || i === 0) cur += line.slice(i); break; }
      if (ch === "'" && !inD) inS = !inS;
      else if (ch === '"' && !inS) inD = !inD;
      if (ch === ';' && !inS && !inD) { flush(); if (PLSQL.test(line.slice(i + 1))) block = true; continue; }
      cur += ch;
    }
    cur += '\n';
    if (/^\s*\/\s*$/.test(line)) { cur = cur.replace(/\/\s*\n$/, ''); flush(); }
  }
  flush();
  return out.filter((s) => !/^\s*(--[^\n]*\n?\s*)*$/.test(s));
}

// ---------------- the schema ----------------
// rows of the catalog queries -> the Database Explorer's shape (unit-tested without a server)
function shape({ owner, user, objs, cols, cons, consCols, idx, progs, version: ver }) {
  const own = owner === user ? null : owner;
  const full = (t) => (own ? `${q(owner)}.${q(t)}` : q(t));
  const objects = objs.map(([name, type, numRows, ddl]) => {
    const columns = cols.filter((x) => x[0] === name).map(([, col, dtype, len, prec, scale, nullable, dflt, ident]) => {
      let t = dtype;
      if (/^(N?VARCHAR2|N?CHAR|RAW)$/.test(dtype)) t = `${dtype}(${len})`;
      else if (dtype === 'NUMBER' && prec != null) t = `NUMBER(${prec}${scale ? `,${scale}` : ''})`;
      return { name: col, type: t, notNull: nullable === 'N', default: ident === 'YES' ? 'identity' : dflt ? String(dflt).trim() : null, pk: false };
    });
    const pk = cons.find((x) => x[0] === name && x[2] === 'P');
    if (pk) for (const [, cname, col] of consCols.filter((x) => x[1] === pk[1])) { const cc = columns.find((x) => x.name === col); if (cc && cname) cc.pk = true; }
    const foreignKeys = [];
    for (const f of cons.filter((x) => x[0] === name && x[2] === 'R')) {
      const from = consCols.filter((x) => x[1] === f[1]).map((x) => x[2]);
      const ref = cons.find((x) => x[1] === f[3]);
      const to = ref ? consCols.filter((x) => x[1] === ref[1]).map((x) => x[2]) : [];
      from.forEach((col, i) => foreignKeys.push({ from: col, table: ref ? ref[0] : '?', to: to[i] || '?' }));
    }
    const pkCols = columns.filter((x) => x.pk);
    const isView = type === 'VIEW';
    return {
      name: nameOut(name), schema: own, type: isView ? 'view' : 'table', rows: numRows == null ? null : Number(numRows),
      sql: ddl ? String(ddl).trim() : isView ? `CREATE VIEW ${full(name)} AS ...` : `CREATE TABLE ${full(name)} (\n${columns.map((x) => `  ${q(x.name)} ${x.type}${x.default === 'identity' ? ' GENERATED BY DEFAULT AS IDENTITY' : x.default ? ` DEFAULT ${x.default}` : ''}${x.notNull ? ' NOT NULL' : ''}`).join(',\n')}${pkCols.length ? `,\n  PRIMARY KEY (${pkCols.map((x) => q(x.name)).join(', ')})` : ''}\n)`,
      selectTop: `SELECT * FROM ${full(name)} FETCH FIRST 200 ROWS ONLY;`,
      columns, foreignKeys,
      indexes: idx.filter((x) => x[0] === name && !(pk && x[1] === pk[1])).map(([, n, u]) => ({ name: n, unique: u === 'UNIQUE' })),
      table: { schema: own || owner, name }
    };
  });
  const routines = progs.map(([name, type, source]) => {
    const kind = type.toLowerCase().replace(' body', '_body');
    return { name: nameOut(name), type: kind, sql: source ? `CREATE OR REPLACE ${String(source).trim()}${/END[^;]*;\s*$/i.test(String(source).trim()) ? '\n/' : ''}` : '',
      exec: kind === 'procedure' ? `BEGIN\n  ${own ? `${q(owner)}.` : ''}${nameOut(name)};\nEND;\n/` : kind === 'function' ? `SELECT ${own ? `${q(owner)}.` : ''}${nameOut(name)}() FROM dual;` : kind === 'sequence' ? `SELECT ${nameOut(name)}.NEXTVAL FROM dual;` : undefined };
  });
  return { objects, routines, dialect: 'oracle', server: ver ? `Oracle ${ver}` : 'Oracle', database: owner };
}
async function schema(c, pw) {
  const oracledb = require('oracledb');
  const db = await client(c, pw);
  const rows = async (sql, binds = {}) => (await db.execute(sql, binds, { outFormat: oracledb.OUT_FORMAT_ARRAY, maxRows: 0 })).rows;
  try {
    const user = (await rows('SELECT USER FROM dual'))[0][0];
    const owner = (c.schema || user).toUpperCase();
    const objs = await rows(`SELECT o.object_name, o.object_type, t.num_rows, NULL FROM all_objects o LEFT JOIN all_tables t ON t.owner = o.owner AND t.table_name = o.object_name
      WHERE o.owner = :o AND o.object_type IN ('TABLE', 'VIEW') AND o.object_name NOT LIKE 'BIN$%' AND o.object_name NOT LIKE 'DR$%' AND o.generated = 'N' ORDER BY o.object_type, o.object_name`, { o: owner });
    // DDL from DBMS_METADATA when allowed, exact counts for small tables
    for (const o of objs) {
      try { o[3] = (await rows(`SELECT DBMS_METADATA.GET_DDL(:t, :n, :o) FROM dual`, { t: o[1], n: o[0], o: owner }))[0][0]; } catch { o[3] = null; }
      if (o[1] === 'TABLE' && (o[2] == null || o[2] < 100000)) { try { o[2] = (await rows(`SELECT COUNT(*) FROM ${q(owner)}.${q(o[0])}`))[0][0]; } catch {} }
    }
    const cols = await rows(`SELECT table_name, column_name, data_type, char_length, data_precision, data_scale, nullable, data_default, identity_column
      FROM all_tab_columns WHERE owner = :o ORDER BY table_name, column_id`, { o: owner }).catch(() => rows(`SELECT table_name, column_name, data_type, char_length, data_precision, data_scale, nullable, data_default, 'NO'
      FROM all_tab_columns WHERE owner = :o ORDER BY table_name, column_id`, { o: owner }));
    const cons = await rows("SELECT table_name, constraint_name, constraint_type, r_constraint_name FROM all_constraints WHERE owner = :o AND constraint_type IN ('P', 'R', 'U')", { o: owner });
    const consCols = await rows('SELECT table_name, constraint_name, column_name FROM all_cons_columns WHERE owner = :o ORDER BY constraint_name, position', { o: owner });
    const idx = await rows('SELECT table_name, index_name, uniqueness FROM all_indexes WHERE owner = :o ORDER BY index_name', { o: owner });
    const progList = await rows("SELECT object_name, object_type FROM all_objects WHERE owner = :o AND object_type IN ('PROCEDURE', 'FUNCTION', 'PACKAGE', 'PACKAGE BODY', 'TRIGGER', 'SEQUENCE', 'TYPE') ORDER BY object_type, object_name", { o: owner });
    const src = await rows("SELECT name, type, text FROM all_source WHERE owner = :o AND type IN ('PROCEDURE', 'FUNCTION', 'PACKAGE', 'PACKAGE BODY', 'TRIGGER', 'TYPE') ORDER BY name, type, line", { o: owner });
    const progs = progList.map(([n, t]) => [n, t, t === 'SEQUENCE' ? `-- sequence ${n}` : src.filter((x) => x[0] === n && x[1] === t).map((x) => x[2]).join('')]);
    return shape({ owner, user, objs, cols, cons, consCols, idx, progs, version: db.oracleServerVersionString });
  } finally { db.close().catch(() => {}); }
}

async function dbmsOutput(db) {
  const oracledb = require('oracledb');
  const lines = [];
  for (let i = 0; i < 50; i++) {
    const r = await db.execute('BEGIN DBMS_OUTPUT.GET_LINES(:lines, :n); END;', { lines: { type: oracledb.STRING, maxArraySize: 1000, maxSize: 32767, dir: oracledb.BIND_OUT }, n: { type: oracledb.NUMBER, dir: oracledb.BIND_INOUT, val: 1000 } });
    lines.push(...r.outBinds.lines);
    if (r.outBinds.n < 1000) break;
  }
  return lines;
}
async function query(c, pw, sql, limit, cellValue) {
  const oracledb = require('oracledb');
  const db = await client(c, pw);
  const started = Date.now();
  const results = [];
  const messages = [];
  let changes = 0, ddl = false;
  const statements = splitScript(sql);
  try {
    await db.execute('BEGIN DBMS_OUTPUT.ENABLE(NULL); END;').catch(() => {});
    for (const [i, st] of statements.entries()) {
      let r;
      try { r = await db.execute(st, [], { outFormat: oracledb.OUT_FORMAT_ARRAY, maxRows: limit + 1, autoCommit: true }); } catch (e) {
        return { error: `${statements.length > 1 ? `Statement ${i + 1}: ` : ''}${e.message}`, results, messages, changes, ms: Date.now() - started };
      }
      if (r.metaData) { results.push({ columns: r.metaData.map((m) => m.name), rows: r.rows.slice(0, limit).map((row) => row.map(cellValue)), more: r.rows.length > limit }); }
      else if (typeof r.rowsAffected === 'number') { changes += r.rowsAffected; messages.push(`${r.rowsAffected} row${r.rowsAffected === 1 ? '' : 's'} affected`); }
      else if (/^\s*(CREATE|ALTER|DROP|TRUNCATE|RENAME|GRANT|REVOKE|COMMENT)\b/i.test(st)) { ddl = true; messages.push(`${st.trim().split(/\s+/).slice(0, 3).join(' ')}... done`); }
      else if (PLSQL.test(st)) messages.push('PL/SQL procedure successfully completed.');
      // a compiled unit with errors: say so (Oracle only warns)
      if (/^\s*CREATE\b/i.test(st) && PLSQL.test(st)) {
        const errs = await db.execute("SELECT name, type, line, position, text FROM user_errors WHERE attribute = 'ERROR' ORDER BY sequence", [], { outFormat: oracledb.OUT_FORMAT_ARRAY }).then((x) => x.rows).catch(() => []);
        for (const [n, t, l, p, tx] of errs) messages.push(`${t} ${n} line ${l}:${p}: ${tx}`);
      }
      for (const line of await dbmsOutput(db).catch(() => [])) messages.push(line);
    }
    return { results, changes, messages, saved: false, ddl, ms: Date.now() - started };
  } catch (e) {
    return { error: e.message };
  } finally { db.close().catch(() => {}); }
}

async function apply(c, pw, built, editError) {
  const db = await client(c, pw);
  try {
    for (let i = 0; i < built.length; i++) {
      let r;
      try { r = await db.execute(built[i].sql, built[i].params, { autoCommit: false }); } catch (e) { await db.rollback().catch(() => {}); return editError(i, built[i], e.message); }
      if (built[i].expect != null && r.rowsAffected !== built[i].expect) { await db.rollback(); return editError(i, built[i], `${r.rowsAffected} rows matched instead of 1 (changed or deleted meanwhile?)`); }
    }
    await db.commit();
    return { ok: true, count: built.length };
  } finally { db.close().catch(() => {}); }
}

module.exports = { schema, query, apply, version, splitScript, shape, connectString, quote: q };
