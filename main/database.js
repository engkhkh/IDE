// Nova IDE - Database Explorer for SQLite files (the database most .NET / Node / Python samples start with;
// Visual Studio has SQL Server Object Explorer, Rider a full database tool). Uses sql.js (SQLite compiled to
// WebAssembly): no native module, the same on every OS. Each query reads the file; a statement that changes
// data writes the file back, unless someone else changed it meanwhile.
'use strict';

const fsp = require('fs/promises');
const path = require('path');
const srv = require('./dbserver');

let SQL = null;
async function sqlite() {
  if (SQL) return SQL;
  const init = require('sql.js');
  const dir = path.dirname(require.resolve('sql.js'));
  SQL = await init({ locateFile: (f) => path.join(dir, f) });
  return SQL;
}
async function open(file) {
  const S = await sqlite();
  const st = await fsp.stat(file);
  const buf = await fsp.readFile(file);
  if (buf.length && buf.slice(0, 16).toString('latin1') !== 'SQLite format 3\u0000') throw new Error(`${path.basename(file)} is not a SQLite database`);
  return { db: new S.Database(buf), mtimeMs: st.mtimeMs };
}
const cell = (v) => (v instanceof Uint8Array ? { blob: v.length } : v);

async function schema(file) {
  if (srv.isServer(file)) return srv.schema(file);
  const { db } = await open(file);
  try {
    const objects = db.exec("SELECT name, type, sql FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name");
    const out = [];
    for (const [name, type, sql] of objects.length ? objects[0].values : []) {
      const q = name.replace(/"/g, '""');
      const cols = db.exec(`PRAGMA table_info("${q}")`);
      const fks = type === 'table' ? db.exec(`PRAGMA foreign_key_list("${q}")`) : [];
      const idx = type === 'table' ? db.exec(`PRAGMA index_list("${q}")`) : [];
      let rows = null;
      try { rows = db.exec(`SELECT COUNT(*) FROM "${q}"`)[0].values[0][0]; } catch {}
      out.push({
        name, type, sql, rows, selectTop: `SELECT * FROM "${q}" LIMIT 200;`,
        columns: cols.length ? cols[0].values.map(([, n, t, notnull, dflt, pk]) => ({ name: n, type: t, notNull: !!notnull, default: dflt, pk: pk > 0 })) : [],
        foreignKeys: fks.length ? fks[0].values.map((f) => ({ from: f[3], table: f[2], to: f[4] })) : [],
        indexes: idx.length ? idx[0].values.map((i) => ({ name: i[1], unique: !!i[2] })) : []
      });
    }
    return { objects: out, dialect: 'sqlite', server: 'SQLite' };
  } finally { db.close(); }
}

async function query(file, sql, limit = 1000) {
  if (srv.isServer(file)) return srv.query(file, sql, limit);
  const { db, mtimeMs } = await open(file);
  try {
    const started = Date.now();
    const results = [];
    let changes = 0;
    // statement by statement: the grid shows the last result set, the message counts every change
    for (const stmt of db.iterateStatements(sql)) {
      const columns = stmt.getColumnNames();
      const rows = [];
      let more = false;
      while (stmt.step()) { if (rows.length < limit) rows.push(stmt.get().map(cell)); else { more = true; break; } }
      const ch = db.getRowsModified();
      if (columns.length) results.push({ columns, rows, more });
      else changes += ch;
      stmt.free();
    }
    let saved = false;
    if (changes > 0 || /^\s*(create|drop|alter)\b/im.test(sql)) {
      const st = await fsp.stat(file);
      if (st.mtimeMs !== mtimeMs) return { error: `${path.basename(file)} changed on disk while the query ran: nothing was written. Run it again.` };
      await fsp.writeFile(file, Buffer.from(db.export()));
      saved = true;
    }
    return { results, changes, saved, ms: Date.now() - started };
  } catch (e) {
    return { error: e.message };
  } finally { db.close(); }
}
// grid edits (see dbserver.buildEdits): one transaction; each UPDATE / DELETE must hit exactly one row
async function apply(file, ops) {
  if (srv.isServer(file)) return srv.apply(file, ops);
  let built;
  try { built = srv.buildEdits('sqlite', ops); } catch (e) { return { error: e.message }; }
  const { db, mtimeMs } = await open(file);
  try {
    db.run('BEGIN');
    for (let i = 0; i < built.length; i++) {
      try { db.run(built[i].sql, built[i].params); } catch (e) { db.run('ROLLBACK'); return srv.editError(i, built[i], e.message); }
      const n = db.getRowsModified();
      if (built[i].expect != null && n !== built[i].expect) { db.run('ROLLBACK'); return srv.editError(i, built[i], `${n} rows matched instead of 1 (changed or deleted meanwhile?)`); }
    }
    db.run('COMMIT');
    const st = await fsp.stat(file);
    if (st.mtimeMs !== mtimeMs) return { error: `${path.basename(file)} changed on disk meanwhile: nothing was written` };
    await fsp.writeFile(file, Buffer.from(db.export()));
    return { ok: true, count: built.length };
  } catch (e) { return { error: e.message }; } finally { db.close(); }
}
function sqlLiteral(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return `'${String(v).replace(/'/g, "''")}'`;
}
function previewEdits(file, ops) {
  const kind = srv.isServer(file) ? srv.kindOf(file) : 'sqlite';
  if (kind === 'mongo' || kind === 'redis') throw new Error('No SQL for this database');
  const built = srv.buildEdits(kind === 'sqlite' ? 'sqlite' : kind, ops);
  return built.map((b) => {
    let i = 0;
    const sql = b.sql.replace(/\$(\d+)|:(\d+)|\?/g, (m, a, c) => sqlLiteral(b.params[a ? +a - 1 : c ? +c - 1 : i++]));
    return `${sql};`;
  }).join('\n');
}
async function create(file) {
  const S = await sqlite();
  const db = new S.Database();
  await fsp.writeFile(file, Buffer.from(db.export()));
  db.close();
  return true;
}

module.exports = {
  schema, query, create, apply, previewEdits,
  register({ ipcMain, app, send }) {
    try { srv.init({ app, safeStorage: require('electron').safeStorage }); } catch { /* unit tests */ }
    ipcMain.handle('db:connect', (_e, c, password, mode) => srv.connect(typeof c === 'string' ? c : srv.makeUrl(c), password, mode).then((r) => ({ ...r, url: typeof c === 'string' ? c : srv.makeUrl(c) })));
    // the same server, another database: its URL, with the password carried over (saved or for this session)
    ipcMain.handle('db:withDatabase', async (_e, url, database) => {
      try {
        const c = srv.parseUrl(url);
        const next = srv.makeUrl({ ...c, database });
        const pw = await srv.getPassword(url);
        if (pw !== undefined && (await srv.getPassword(next)) === undefined) await srv.copyPassword(url, next);
        return { url: next };
      } catch (e) { return { error: e.message }; }
    });
    ipcMain.handle('db:pg', async (_e, url, action, args) => srv.pgTools(url, action, args, await require('./settings').read().catch(() => ({})), (line) => send('db:pgLog', { action, line })));
    ipcMain.handle('db:forget', async (_e, url) => { await srv.setPassword(url, null); return true; });
    ipcMain.handle('db:parse', (_e, s) => { try { return srv.parseConnectionString(s); } catch (e) { return { error: e.message }; } });
    ipcMain.handle('db:schema', async (_e, file) => { try { return await schema(file); } catch (e) { return { error: e.message }; } });
    ipcMain.handle('db:query', (_e, file, sql, limit) => query(file, sql, limit));
    ipcMain.handle('db:apply', (_e, file, ops) => apply(file, ops));
    // the statements Save would run, with the values written in (Show SQL in the table data editor)
    ipcMain.handle('db:preview', (_e, file, ops) => { try { return { sql: previewEdits(file, ops) }; } catch (e) { return { error: e.message }; } });
    ipcMain.handle('db:create', async (_e, file) => { try { return await create(file); } catch (e) { return { error: e.message }; } });
  }
};
