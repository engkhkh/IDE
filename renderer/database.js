// Nova IDE - Database Explorer (View > Database Explorer): the SQLite databases of the folder (*.db, *.sqlite,
// *.sqlite3, *.db3) or any you add; tables and views with columns, keys, indexes and row counts; double-click a
// table for its first rows; a query box (Ctrl+Enter) and Ctrl+Shift+E in a .sql file run SQL on the chosen database.
'use strict';

const DBX = { queryConns: new Map((() => { try { return JSON.parse(localStorage.getItem('nova.dbQueries') || '[]'); } catch { return []; } })()), last: null, messages: [], conns: [], current: null, schema: null, open: new Set(), res: null, changes: new Map(), deleted: new Set(), added: [], editTarget: null };
const dbxIsServer = (c) => /^(postgres|postgresql|mssql|mysql|mariadb|oracle|mongodb|mongodb\+srv|redis|rediss):\/\//i.test(c || '');
// the engine of a connection: postgres, mssql, mysql, oracle, mongo, redis (sqlite for files)
function dbxKind(c) {
  const m = /^([\w+]+):\/\//.exec(String(c || '').toLowerCase());
  if (!m) return 'sqlite';
  return { mssql: 'mssql', mysql: 'mysql', mariadb: 'mysql', oracle: 'oracle', mongodb: 'mongo', 'mongodb+srv': 'mongo', redis: 'redis', rediss: 'redis' }[m[1]] || 'postgres';
}
const DBX_KINDS = {
  postgres: { icon: '🐘', name: 'PostgreSQL', db: 'postgres' }, mssql: { icon: '🗄', name: 'SQL Server', db: 'master' }, mysql: { icon: '🐬', name: 'MySQL / MariaDB', db: '' },
  oracle: { icon: '🅾', name: 'Oracle', db: 'FREEPDB1' }, mongo: { icon: '🍃', name: 'MongoDB', db: 'test' }, redis: { icon: '🟥', name: 'Redis', db: '0' }, sqlite: { icon: '🪶', name: 'SQLite', db: '' }
};
// postgres://nova@127.0.0.1:5432/shop -> 🐘 shop on 127.0.0.1:5432 (nova)
function dbxLabel(c) {
  if (!dbxIsServer(c)) return state.root && c.startsWith(state.root) ? c.slice(state.root.length + 1) : c;
  try {
    const k = dbxKind(c);
    const u = new URL(c.replace(/^[\w+]+:/, 'http:'));
    const inst = u.searchParams.get('instance');
    const db = decodeURIComponent(u.pathname.slice(1)) || DBX_KINDS[k].db;
    return `${DBX_KINDS[k].icon} ${k === 'redis' ? `db ${db || 0}` : db || '(server)'} on ${u.hostname}${inst ? `\\${inst}` : u.port ? `:${u.port}` : ''}${u.username ? ` (${decodeURIComponent(u.username)})` : ''}`;
  } catch { return c; }
}
const dbxKey = () => `nova.db:${state.root ? normPathKey(state.root) : ''}`;
const dbxQuote = (n) => `"${String(n).replace(/"/g, '""')}"`;

async function dbxDiscover() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(dbxKey()) || '[]'); } catch {}
  const files = state.root ? await api.ws.listFiles(state.root).catch(() => []) : [];
  const found = (files || []).filter((f) => /\.(db|sqlite|sqlite3|db3)$/i.test(f) && !/[\\/](bin|obj|node_modules)[\\/]/.test(f));
  DBX.conns = [...new Set([...saved, ...found])];
  if (!DBX.conns.some((c) => samePath(c, DBX.current || ''))) DBX.current = DBX.conns[0] || null;
  dbxRenderConns();
  if (DBX.current) await dbxLoad();
  else { DBX.schema = null; dbxRenderTree(); }
}
function dbxRenderConns() {
  const sel = $('#dbxConn');
  sel.innerHTML = DBX.conns.length ? '' : '<option value="">No database yet: ＋ adds SQL Server, PostgreSQL, MySQL, Oracle, SQLite, MongoDB or Redis</option>';
  for (const c of DBX.conns) { const o = document.createElement('option'); o.value = c; o.textContent = dbxLabel(c); sel.appendChild(o); }
  $('#dbxRemove').disabled = !DBX.current || !dbxSaved().includes(DBX.current);
  if (DBX.current) sel.value = DBX.current;
}
async function dbxLoad() {
  if (!DBX.current) return;
  $('#dbxMsg').textContent = 'Reading...';
  DBX.schema = await api.db.schema(DBX.current);
  const k = dbxKind(DBX.current);
  $('#dbxSql').placeholder = k === 'mongo' ? 'db.collection.find({ field: value }).sort({ field: -1 }).limit(20)   (Ctrl+Enter runs)' : k === 'redis' ? 'Redis commands, one per line: GET key · HGETALL key · SCAN 0 MATCH user:*   (Ctrl+Enter runs)' : k === 'oracle' ? 'SQL or PL/SQL (end PL/SQL blocks with a / line)   (Ctrl+Enter runs)' : 'SQL (Ctrl+Enter runs; Ctrl+Shift+E in a .sql file)';
  dbxRenderTree();
  return DBX.schema;
}
// Object Explorer, as in SQL Server Management Studio: the server, its databases, then folders — Tables, Views,
// Programmability (stored procedures, functions, triggers, packages, sequences); Collections for MongoDB, Keys for Redis
function dbxFolder(host, key, label, count, depth, dflt) {
  const open = DBX.open.has(key) || (dflt && !DBX.open.has(`closed:${key}`));
  const row = document.createElement('div');
  row.className = 'dbx-fold';
  row.style.paddingLeft = `${4 + depth * 14}px`;
  row.dataset.folder = key;
  row.innerHTML = '<span class="ch-twist"></span><span>📁</span><span class="dbx-name"></span><span class="ch-detail"></span>';
  row.children[0].textContent = open ? '▾' : '▸';
  row.children[2].textContent = label;
  row.children[3].textContent = count != null ? String(count) : '';
  row.onclick = () => {
    if (open) { DBX.open.delete(key); if (dflt) DBX.open.add(`closed:${key}`); } else { DBX.open.add(key); DBX.open.delete(`closed:${key}`); }
    dbxRenderTree();
  };
  host.appendChild(row);
  return open;
}
const DBX_ICON = { table: '▦', view: '👁', collection: '🗂', key: '🔑', procedure: '⚙', function: 'ƒ', trigger: '⚡', package: '📦', package_body: '📦', sequence: '#', type: 'T' };
const DBX_KEY_ICON = { string: '🔤', hash: '#️⃣', list: '📃', set: '🔣', zset: '🏆', stream: '🌊' };
function dbxRenderTree() {
  const host = $('#dbxTree');
  host.innerHTML = '';
  const s = DBX.schema;
  if (!s) { $('#dbxMsg').textContent = DBX.conns.length ? '' : 'Add a connection with ＋'; return; }
  if (s.error) { $('#dbxMsg').textContent = s.error; return; }
  const kind = dbxKind(DBX.current);
  const tables = s.objects.filter((o) => o.type === 'table');
  const views = s.objects.filter((o) => o.type === 'view');
  const colls = s.objects.filter((o) => o.type === 'collection');
  const keys = s.objects.filter((o) => o.type === 'key');
  const routines = s.routines || [];
  $('#dbxMsg').textContent = s.note || `${s.server && s.server !== 'SQLite' ? `${s.server} · ` : ''}${kind === 'mongo' ? `${colls.length} collection(s)` : kind === 'redis' ? `${keys.length} key(s)` : `${tables.length} table(s), ${views.length} view(s)${routines.length ? `, ${routines.length} routine(s)` : ''}`}`;
  // the server and its other databases (pick one to switch: like the Databases folder of SSMS)
  if (s.databases && s.databases.length && dbxIsServer(DBX.current)) {
    if (dbxFolder(host, 'f:databases', 'Databases', s.databases.length, 0, false)) {
      for (const d of s.databases) {
        const r = document.createElement('div');
        r.className = `dbx-col dbx-dbname${d === s.database ? ' dbx-current' : ''}`;
        r.textContent = `🛢 ${d}${d === s.database ? '  (connected)' : ''}`;
        r.title = 'Click to connect to this database';
        r.onclick = () => dbxUseDatabase(d);
        host.appendChild(r);
      }
    }
  }
  const objRows = (list, depth) => { for (const o of list) dbxObjRow(host, o, depth); };
  if (kind === 'mongo') { if (dbxFolder(host, 'f:collections', 'Collections', colls.length, 0, true)) objRows(colls, 1); if (views.length && dbxFolder(host, 'f:views', 'Views', views.length, 0, false)) objRows(views, 1); return; }
  if (kind === 'redis') { if (dbxFolder(host, 'f:keys', 'Keys', keys.length, 0, true)) objRows(keys, 1); return; }
  if (dbxFolder(host, 'f:tables', 'Tables', tables.length, 0, true)) objRows(tables, 1);
  if (dbxFolder(host, 'f:views', 'Views', views.length, 0, views.length > 0 && views.length < 20)) objRows(views, 1);
  if (kind !== 'sqlite' && dbxFolder(host, 'f:prog', 'Programmability', routines.length, 0, false)) {
    const groups = [['procedure', 'Stored Procedures'], ['function', 'Functions'], ['trigger', 'Triggers'], ['package', 'Packages'], ['package_body', 'Package Bodies'], ['sequence', 'Sequences'], ['type', 'Types']];
    for (const [t, label] of groups) {
      const list = routines.filter((r) => r.type === t);
      if (!list.length && !['procedure', 'function'].includes(t)) continue;
      if (dbxFolder(host, `f:prog:${t}`, label, list.length, 1, false)) for (const r of list) dbxRoutineRow(host, r, 2);
    }
  }
}
function dbxRoutineRow(host, r, depth) {
  const row = document.createElement('div');
  row.className = 'dbx-rout';
  row.style.paddingLeft = `${4 + depth * 14}px`;
  row.innerHTML = '<span class="ch-twist"></span><span></span><span class="dbx-name"></span><span class="ch-detail"></span>';
  row.children[1].textContent = DBX_ICON[r.type] || '⚙';
  row.children[2].textContent = r.name;
  row.children[3].textContent = r.table ? `on ${r.table}` : '';
  const script = () => { dbxSetQuery(r.sql || `-- no definition available for ${r.name}`); };
  row.onclick = (e) => { if (e.detail === 2) script(); };
  row.oncontextmenu = (e) => { e.preventDefault(); popup(e.clientX, e.clientY, [
    { label: 'Script as CREATE / ALTER', run: script },
    ...(r.exec ? [{ label: r.type === 'procedure' ? 'Execute Stored Procedure...' : r.type === 'sequence' ? 'Next Value' : 'Script as SELECT', run: () => dbxSetQuery(r.exec) }] : []),
    { label: 'Open Definition in Editor', run: () => dbxNewQuery(r.sql || '', r.name) },
    { label: 'Copy Name', run: () => navigator.clipboard.writeText(r.name).catch(() => {}) }
  ]); };
  host.appendChild(row);
}
function dbxObjRow(host, o, depth) {
  const kind = dbxKind(DBX.current);
  const row = document.createElement('div');
  row.className = 'dbx-obj';
  row.style.paddingLeft = `${4 + depth * 14}px`;
  const open = DBX.open.has(o.name);
  row.innerHTML = '<span class="ch-twist"></span><span></span><span class="dbx-name"></span><span class="ch-detail"></span>';
  row.children[0].textContent = o.columns.length || o.indexes.length ? (open ? '▾' : '▸') : '';
  row.children[1].textContent = o.type === 'key' ? (DBX_KEY_ICON[o.keyType] || '🔑') : DBX_ICON[o.type] || '▦';
  row.children[2].textContent = o.name;
  row.children[3].textContent = o.type === 'key' ? `${o.keyType}${o.rows != null ? ` · ${o.rows}` : ''}${o.ttl ? ` · ⏱ ${o.ttl}s` : ''}` : o.rows != null ? `${o.rows} ${o.type === 'collection' ? 'doc(s)' : 'row(s)'}` : '';
  row.onclick = (e) => {
    if (e.detail === 2) { dbxSelectTop(o); return; }
    if (open) DBX.open.delete(o.name); else DBX.open.add(o.name);
    dbxRenderTree();
  };
  const scripts = kind === 'mongo' ? [
    { label: 'Find First 200 Documents', run: () => dbxSelectTop(o) },
    { label: 'Count Documents', run: () => dbxSetQuery(`db.${dbxMongoName(o.name)}.countDocuments({})`) },
    { label: 'Script Insert', run: () => dbxSetQuery(`db.${dbxMongoName(o.name)}.insertOne({ ${o.columns.filter((c) => c.name !== '_id').map((c) => `${c.name}: null`).join(', ')} })`) },
    { label: 'Script Aggregate', run: () => dbxSetQuery(`db.${dbxMongoName(o.name)}.aggregate([\n  { $match: {} },\n  { $group: { _id: null, count: { $sum: 1 } } }\n])`) },
    { label: 'Indexes', run: () => dbxSetQuery(`db.${dbxMongoName(o.name)}.getIndexes()`) },
    { label: 'Script as CREATE', run: () => dbxSetQuery(o.sql) }
  ] : kind === 'redis' ? [
    { label: 'View Value', run: () => dbxSelectTop(o) },
    { label: 'Time to Live', run: () => dbxSetQuery(`TTL ${dbxRedisArg(o.name)}`) },
    { label: 'Script Delete', run: () => dbxSetQuery(`DEL ${dbxRedisArg(o.name)}`) }
  ] : [
    { label: 'Select Top 200 Rows', run: () => dbxSelectTop(o) },
    { label: 'Script as CREATE', run: () => dbxSetQuery(`${o.sql};`) },
    ...(o.type === 'table' ? [
      { label: 'Script as SELECT', run: () => dbxSetQuery(`SELECT ${o.columns.map((c) => dbxQ(c.name)).join(', ')}\nFROM ${dbxFull(o)};`) },
      { label: 'Script as INSERT', run: () => { const cols = o.columns.filter((c) => c.default !== 'identity'); dbxSetQuery(`INSERT INTO ${dbxFull(o)} (${cols.map((c) => dbxQ(c.name)).join(', ')})\nVALUES (${cols.map((c) => `<${c.name}, ${c.type || 'value'}>`).join(', ')});`); } },
      { label: 'Script as UPDATE', run: () => { const pk = o.columns.filter((c) => c.pk); dbxSetQuery(`UPDATE ${dbxFull(o)}\nSET ${o.columns.filter((c) => !c.pk).map((c) => `${dbxQ(c.name)} = <${c.name}>`).join(',\n    ')}\nWHERE ${pk.length ? pk.map((c) => `${dbxQ(c.name)} = <${c.name}>`).join(' AND ') : '<condition>'};`); } },
      { label: 'Script as DELETE', run: () => { const pk = o.columns.filter((c) => c.pk); dbxSetQuery(`DELETE FROM ${dbxFull(o)}\nWHERE ${pk.length ? pk.map((c) => `${dbxQ(c.name)} = <${c.name}>`).join(' AND ') : '<condition>'};`); } }
    ] : [])
  ];
  row.oncontextmenu = (e) => { e.preventDefault(); popup(e.clientX, e.clientY, [...scripts, ...(typeof dbxObjMenuExtras === 'function' ? dbxObjMenuExtras(o) : []), '-', { label: 'New Query', run: () => dbxNewQuery('') }, { label: 'Copy Name', run: () => navigator.clipboard.writeText(o.name).catch(() => {}) }]); };
  host.appendChild(row);
  if (!open) return;
  for (const c of o.columns) {
    const fk = o.foreignKeys.find((f) => f.from === c.name);
    const r = document.createElement('div');
    r.className = 'dbx-col';
    r.style.paddingLeft = `${22 + depth * 14}px`;
    r.textContent = `${c.pk ? '🔑 ' : fk ? '🔗 ' : ''}${c.name}  ${c.type || 'ANY'}${c.notNull ? ' NOT NULL' : ''}${c.default === 'identity' ? ' IDENTITY' : ''}${fk ? ` → ${fk.table}(${fk.to})` : ''}`;
    host.appendChild(r);
  }
  for (const i of o.indexes) {
    const r = document.createElement('div');
    r.className = 'dbx-col dbx-idx';
    r.style.paddingLeft = `${22 + depth * 14}px`;
    r.textContent = `⚡ ${i.name}${i.unique ? ' (unique)' : ''}`;
    host.appendChild(r);
  }
}
const dbxMongoName = (n) => (/^[A-Za-z_$][\w$]*$/.test(n) ? n : `getCollection(${JSON.stringify(n)})`);
const dbxRedisArg = (k) => (/^[^\s"']+$/.test(k) ? k : JSON.stringify(k));
function dbxSetQuery(text) { $('#dbxSql').value = text; $('#dbxSql').focus(); showPanel('database'); }
// another database on the same server: the same connection with another database (password reused)
async function dbxUseDatabase(d) {
  if (!dbxConfirmDiscard()) return;
  const u = await api.db.withDatabase(DBX.current, d);
  if (!u || u.error) return status(u ? u.error : 'Could not switch database');
  await dbxRemember(u.url);
  status(`Connected to ${d}`);
}
// quoting by dialect: "name" (SQLite, PostgreSQL) or [name] (SQL Server)
const dbxDialect = () => (DBX.schema && DBX.schema.dialect) || 'sqlite';
const dbxQ = (n) => (dbxDialect() === 'mssql' ? `[${String(n).replace(/]/g, ']]')}]` : dbxDialect() === 'mysql' ? `\`${String(n).replace(/`/g, '``')}\`` : dbxQuote(n));
const dbxFull = (o) => (o.table ? (o.schema ? `${dbxQ(o.table.schema)}.${dbxQ(o.table.name)}` : dbxQ(o.table.name)) : o.schema ? `${dbxQ(o.schema)}.${dbxQ(o.name.split('.').pop())}` : dbxQ(o.name));
function dbxSelectTop(o) {
  $('#dbxSql').value = o.selectTop || `SELECT * FROM ${dbxQuote(o.name)} LIMIT 200;`;
  DBX.editTarget = o;
  return dbxRun();
}

async function dbxRun(sql = $('#dbxSql').value, conn = DBX.current) {
  if (!conn) return status('Choose a database first');
  if (!sql.trim()) return;
  // the rows of Select Top 200 Rows can be edited (the table and its primary key are known)
  const target = DBX.editTarget && sql === (DBX.editTarget.selectTop || '') ? DBX.editTarget : null;
  DBX.editTarget = null;
  if (!dbxConfirmDiscard()) return;
  showPanel('database');
  $('#dbxResultMsg').textContent = 'Running...';
  $('#dbxResultMsg').classList.remove('dbx-err');
  const r = await api.db.query(conn, sql);
  DBX.res = null;
  DBX.last = { r, sql, conn, set: 0 };
  dbxEditBar();
  const sets = (r.results || []);
  const parts = [];
  if (r.error) parts.push(`Error: ${r.error}`);
  const last = sets[sets.length - 1];
  if (last) parts.push(`${last.rows.length}${last.more ? '+' : ''} row(s)${sets.length > 1 ? ` in result ${sets.length} of ${sets.length}` : ''}`);
  if (r.changes) parts.push(`${r.changes} row(s) affected`);
  if (r.saved) parts.push(`saved to ${baseName(conn)}`);
  $('#dbxResultMsg').textContent = `${parts.join(' · ') || 'Done'}${r.ms != null ? ` · ${r.ms} ms` : ''}`;
  $('#dbxResultMsg').classList.toggle('dbx-err', !!r.error);
  // Messages: rows affected, PRINT / DBMS_OUTPUT, errors (as SSMS's Messages tab)
  DBX.messages = [...(r.messages || []), ...(r.error ? [`Error: ${r.error}`] : []), `${r.error ? 'Stopped' : 'Completed'}${r.ms != null ? ` in ${r.ms} ms` : ''}${r.changes ? ` — ${r.changes} row(s) affected` : ''}`];
  if (sets.length) {
    dbxShowSet(sets.length - 1);
    if (target && sets.length === 1) {
      const pk = target.columns.filter((c) => c.pk).map((c) => last.columns.indexOf(c.name));
      DBX.res.edit = pk.length && pk.every((i) => i >= 0) ? { o: target, pk } : { o: target, pk: null };
      dbxRenderGrid();
    }
  } else { $('#dbxGrid').innerHTML = ''; dbxResultTabs(r.error || (r.messages && r.messages.length) ? 'messages' : null); }
  if (!r.error && (r.saved || r.ddl || (dbxIsServer(conn) && r.changes))) dbxLoad();
  bus.emit('dbQuery', r);
  return r;
}
// result sets as tabs (Results 1..n | Messages), like SSMS's Results / Messages
function dbxShowSet(i) {
  const L = DBX.last;
  const set = L.r.results[i];
  L.set = i;
  DBX.res = { columns: set.columns, rows: set.rows, more: set.more, edit: null, sql: L.sql, connection: L.conn };
  dbxResetEdits();
  dbxRenderGrid();
  dbxResultTabs(i);
}
function dbxResultTabs(active) {
  const bar = $('#dbxResultTabs');
  bar.innerHTML = '';
  const L = DBX.last;
  if (!L) return;
  const sets = L.r.results || [];
  sets.forEach((set, i) => {
    const b = document.createElement('button');
    b.textContent = sets.length > 1 ? `Results ${i + 1} (${set.rows.length}${set.more ? '+' : ''})` : `Results (${set.rows.length}${set.more ? '+' : ''})`;
    b.className = active === i ? 'active' : '';
    b.onclick = () => { if (!dbxConfirmDiscard()) return; $('#dbxMessages').classList.add('hidden'); $('.dbx-grid-wrap').classList.remove('hidden'); dbxShowSet(i); };
    bar.appendChild(b);
  });
  const m = document.createElement('button');
  m.textContent = `Messages${DBX.messages && DBX.messages.length > 1 ? ` (${DBX.messages.length - 1})` : ''}`;
  m.className = active === 'messages' ? 'active' : '';
  m.dataset.tab = 'messages';
  m.onclick = () => dbxResultTabs('messages');
  bar.appendChild(m);
  const showMsgs = active === 'messages';
  $('#dbxMessages').classList.toggle('hidden', !showMsgs);
  $('.dbx-grid-wrap').classList.toggle('hidden', showMsgs);
  if (showMsgs) $('#dbxMessages').textContent = (DBX.messages || []).join('\n');
  const exp = document.createElement('span');
  exp.className = 'tb-spacer';
  bar.appendChild(exp);
  if (DBX.res) {
    const csv = document.createElement('button');
    csv.textContent = '⤓ CSV';
    csv.title = 'Save the results as CSV';
    csv.onclick = () => dbxExport('csv');
    const js = document.createElement('button');
    js.textContent = '⤓ JSON';
    js.title = 'Save the results as JSON';
    js.onclick = () => dbxExport('json');
    const cp = document.createElement('button');
    cp.textContent = '⧉ Copy';
    cp.title = 'Copy with headers (tab-separated, pastes into Excel)';
    cp.onclick = () => navigator.clipboard.writeText(dbxFormat('tsv')).then(() => status('Copied the results with headers')).catch(() => {});
    bar.append(cp, csv, js);
  }
}
// results -> CSV / TSV / JSON
function dbxFormat(fmt) {
  const res = DBX.res;
  if (!res) return '';
  const txt = (v) => (v == null ? '' : dbxIsBlob(v) ? `(blob ${v.blob} bytes)` : String(v));
  if (fmt === 'json') return `${JSON.stringify(res.rows.map((row) => Object.fromEntries(res.columns.map((c, i) => [c, dbxIsBlob(row[i]) ? null : row[i]]))), null, 2)}\n`;
  const sepc = fmt === 'tsv' ? '\t' : ',';
  const cell = (v) => { const t = txt(v); return fmt === 'csv' && /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : fmt === 'tsv' ? t.replace(/[\t\r\n]+/g, ' ') : t; };
  return [res.columns.map(cell).join(sepc), ...res.rows.map((row) => row.map(cell).join(sepc))].join('\r\n') + '\r\n';
}
async function dbxExport(fmt) {
  if (!DBX.res) return status('No results to save');
  const p = await api.saveAsDialog(`results.${fmt}`);
  if (!p) return null;
  await api.writeFile(p, dbxFormat(fmt));
  status(`Saved ${DBX.res.rows.length} row(s) to ${baseName(p)}`);
  return p;
}
// New Query: an editor tab tied to the connection (Ctrl+Shift+E / F5 runs it there), like SSMS's query windows
const DBX_EXT = { mongo: 'mongodb.js', redis: 'redis', sqlite: 'sql' };
async function dbxNewQuery(text, name) {
  if (!DBX.current) return status('Choose a database first');
  if (!state.root) return status('Open a folder first: queries are saved in its .nova/queries folder');
  const kind = dbxKind(DBX.current);
  const dir = `${state.root}${sep()}.nova${sep()}queries`;
  await api.createDir(dir).catch(() => {});
  const base = (name || `${kind === 'mongo' ? 'MongoQuery' : kind === 'redis' ? 'RedisCommands' : 'SQLQuery'}`).replace(/[^\w.-]/g, '_');
  let n = 1, file;
  do file = `${dir}${sep()}${base}${name ? '' : n}${n > 1 && name ? `-${n}` : ''}.${DBX_EXT[kind] || 'sql'}`; while (await api.exists(file) && ++n < 500);
  const header = kind === 'mongo' ? `// ${dbxLabel(DBX.current)}\n` : kind === 'redis' ? `# ${dbxLabel(DBX.current)}\n` : `-- ${dbxLabel(DBX.current)}\n`;
  await api.writeFile(file, `${header}${text || ''}\n`);
  DBX.queryConns.set(normPathKey(file), DBX.current);
  localStorage.setItem('nova.dbQueries', JSON.stringify([...DBX.queryConns]));
  await openFile(file);
  status(`New query on ${dbxLabel(DBX.current)}: Ctrl+Shift+E runs it (or the selection)`);
  return file;
}
// ---------------- editing rows (Select Top 200 Rows of a table with a primary key) ----------------
// changes stay pending (coloured) until Save, which runs them as one transaction; Discard drops them
function dbxResetEdits() { DBX.changes = new Map(); DBX.deleted = new Set(); DBX.added = []; }
const dbxPending = () => (DBX.res && DBX.res.edit ? [...DBX.changes.values()].filter((m) => m.size).length + DBX.deleted.size + DBX.added.length : 0);
function dbxConfirmDiscard() {
  const n = dbxPending();
  return !n || confirm(`Discard ${n} unsaved change(s) to the rows?`);
}
const dbxIsBlob = (v) => v && typeof v === 'object' && 'blob' in v;
function dbxCellText(td, v) {
  td.classList.remove('dbx-null');
  if (v === undefined) { td.textContent = '(default)'; td.classList.add('dbx-null'); }
  else if (v === null) { td.textContent = 'NULL'; td.classList.add('dbx-null'); }
  else if (dbxIsBlob(v)) { td.textContent = `(blob, ${v.blob} bytes)`; td.classList.add('dbx-null'); }
  else td.textContent = String(v);
}
function dbxRenderGrid() {
  const res = DBX.res;
  const grid = $('#dbxGrid');
  grid.innerHTML = '';
  if (!res) return;
  const head = document.createElement('tr');
  if (res.edit && res.edit.pk) head.appendChild(document.createElement('th'));
  res.columns.forEach((c, i) => { const th = document.createElement('th'); th.textContent = c; if (res.edit && res.edit.pk && res.edit.pk.includes(i)) th.textContent = `🔑 ${c}`; head.appendChild(th); });
  const thead = document.createElement('thead');
  thead.appendChild(head);
  const tbody = document.createElement('tbody');
  const editable = !!(res.edit && res.edit.pk);
  const addRow = (row, ri, isNew) => {
    const tr = document.createElement('tr');
    tr.dataset.row = isNew ? `n${ri}` : String(ri);
    const del = !isNew && DBX.deleted.has(ri);
    if (del) tr.className = 'dbx-del';
    if (isNew) tr.className = 'dbx-new';
    if (editable) { const m = document.createElement('td'); m.className = 'dbx-mark'; m.textContent = isNew ? '＋' : del ? '✕' : ''; tr.appendChild(m); }
    row.forEach((v0, ci) => {
      const td = document.createElement('td');
      const ch = !isNew && DBX.changes.get(ri);
      const v = ch && ch.has(ci) ? ch.get(ci) : v0;
      if (ch && ch.has(ci)) td.classList.add('dbx-dirty');
      dbxCellText(td, v);
      td.dataset.col = String(ci);
      if (editable) {
        td.onclick = (e) => { if (e.detail === 2 && !del) dbxEditCell(td, ri, ci, isNew); };
        td.oncontextmenu = (e) => { e.preventDefault(); popup(e.clientX, e.clientY, [
          { label: 'Edit Cell', run: () => dbxEditCell(td, ri, ci, isNew), disabled: del || dbxIsBlob(v) },
          { label: 'Set to NULL', run: () => dbxSetCell(ri, ci, isNew, null), disabled: del },
          ...(isNew ? [{ label: 'Set to Default', run: () => dbxSetCell(ri, ci, true, undefined) }, { label: 'Remove New Row', run: () => { DBX.added.splice(ri, 1); dbxRenderGrid(); dbxEditBar(); } }]
            : [{ label: del ? 'Undo Delete Row' : 'Delete Row', run: () => { if (del) DBX.deleted.delete(ri); else DBX.deleted.add(ri); dbxRenderGrid(); dbxEditBar(); } },
              ...(ch && ch.size ? [{ label: 'Undo Changes in Row', run: () => { DBX.changes.delete(ri); dbxRenderGrid(); dbxEditBar(); } }] : [])]),
          '-',
          { label: 'Copy Value', run: () => navigator.clipboard.writeText(v == null ? '' : String(v)).catch(() => {}) }
        ]); };
      } else td.oncontextmenu = (e) => { e.preventDefault(); popup(e.clientX, e.clientY, [{ label: 'Copy Value', run: () => navigator.clipboard.writeText(v == null ? '' : String(v)).catch(() => {}) }]); };
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  };
  res.rows.forEach((row, ri) => addRow(row, ri, false));
  DBX.added.forEach((row, ri) => addRow(row, ri, true));
  grid.append(thead, tbody);
  dbxEditBar();
}
function dbxSetCell(ri, ci, isNew, v) {
  if (isNew) DBX.added[ri][ci] = v;
  else {
    const orig = DBX.res.rows[ri][ci];
    const m = DBX.changes.get(ri) || new Map();
    // back to the original value: not a change any more (compare as text: the grid shows text)
    if ((v === null && orig === null) || (v != null && orig != null && String(v) === String(orig))) m.delete(ci); else m.set(ci, v);
    DBX.changes.set(ri, m);
  }
  dbxRenderGrid();
}
function dbxEditCell(td, ri, ci, isNew) {
  const cur = isNew ? DBX.added[ri][ci] : (DBX.changes.get(ri) && DBX.changes.get(ri).has(ci) ? DBX.changes.get(ri).get(ci) : DBX.res.rows[ri][ci]);
  if (dbxIsBlob(cur)) return status('Binary values can\'t be edited here');
  const input = document.createElement('input');
  input.className = 'dbx-cell-input';
  input.value = cur == null ? '' : String(cur);
  input.placeholder = cur === null ? 'NULL' : cur === undefined ? '(default)' : '';
  td.textContent = '';
  td.appendChild(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save, move) => {
    if (done) return;
    done = true;
    // an untouched NULL / default stays as it was
    if (save && !(input.value === '' && cur == null)) dbxSetCell(ri, ci, isNew, input.value); else dbxRenderGrid();
    if (move) {
      const next = ci + move;
      if (next >= 0 && next < DBX.res.columns.length) { const t = $(`#dbxGrid tr[data-row="${isNew ? `n${ri}` : ri}"] td[data-col="${next}"]`); if (t) dbxEditCell(t, ri, next, isNew); }
    }
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    else if (e.key === 'Tab') { e.preventDefault(); finish(true, e.shiftKey ? -1 : 1); }
  });
  input.addEventListener('blur', () => finish(true));
}
function dbxAddRow() {
  if (!DBX.res || !DBX.res.edit || !DBX.res.edit.pk) return;
  DBX.added.push(DBX.res.columns.map(() => undefined));
  dbxRenderGrid();
  const tr = $(`#dbxGrid tr[data-row="n${DBX.added.length - 1}"]`);
  if (tr) { tr.scrollIntoView({ block: 'nearest' }); const o = DBX.res.edit.o; const first = DBX.res.columns.findIndex((c) => { const col = o.columns.find((x) => x.name === c); return !(col && col.pk && col.default); }); dbxEditCell(tr.querySelector(`td[data-col="${Math.max(0, first)}"]`), DBX.added.length - 1, Math.max(0, first), true); }
}
// the pending changes as edits for the main process (rows found by their primary key's original values)
function dbxOps() {
  const { o, pk } = DBX.res.edit;
  const table = o.table ? { schema: o.schema ? o.table.schema : null, name: o.table.name } : { schema: o.schema || null, name: o.schema ? o.name.split('.').pop() : o.name };
  const key = (ri) => pk.map((ci) => [DBX.res.columns[ci], DBX.res.rows[ri][ci]]);
  const ops = [];
  for (const ri of [...DBX.deleted].sort((a, b) => a - b)) ops.push({ op: 'delete', table, key: key(ri) });
  for (const [ri, m] of DBX.changes) if (m.size && !DBX.deleted.has(ri)) ops.push({ op: 'update', table, set: [...m].map(([ci, v]) => [DBX.res.columns[ci], v]), key: key(ri) });
  for (const row of DBX.added) ops.push({ op: 'insert', table, values: row.map((v, ci) => [DBX.res.columns[ci], v]).filter(([, v]) => v !== undefined) });
  return ops;
}
async function dbxSaveEdits() {
  if (!dbxPending()) return null;
  const ops = dbxOps();
  const counts = { update: 0, insert: 0, delete: 0 };
  ops.forEach((x) => counts[x.op]++);
  $('#dbxEditMsg').textContent = 'Saving...';
  const r = await api.db.apply(DBX.res.connection, ops);
  if (r.error) { $('#dbxEditMsg').textContent = `Error: ${r.error}`; $('#dbxEditMsg').classList.add('dbx-err'); return r; }
  const what = [counts.update && `${counts.update} updated`, counts.insert && `${counts.insert} inserted`, counts.delete && `${counts.delete} deleted`].filter(Boolean).join(', ');
  const o = DBX.res.edit.o;
  dbxResetEdits();
  $('#dbxSql').value = DBX.res.sql;
  DBX.editTarget = o;
  await dbxRun(DBX.res.sql);
  $('#dbxEditMsg').textContent = `Saved: ${what}`;
  status(`Saved: ${what}`);
  dbxLoad();
  bus.emit('dbEditsSaved', { ops, counts });
  return { ...r, counts };
}
function dbxEditBar() {
  const bar = $('#dbxEditBar');
  const res = DBX.res;
  bar.classList.toggle('hidden', !(res && res.edit));
  if (!res || !res.edit) return;
  const n = dbxPending();
  $('#dbxEditMsg').classList.remove('dbx-err');
  $('#dbxEditMsg').textContent = !res.edit.pk ? `${res.edit.o.name} has no primary key: rows are read-only` : n ? `${n} unsaved change(s)` : 'Double-click a cell to edit; right-click for NULL / Delete Row';
  $('#dbxAddRow').disabled = !res.edit.pk;
  $('#dbxSaveEdits').disabled = !n;
  $('#dbxDiscard').disabled = !n;
  $('#dbxSaveEdits').textContent = n ? `💾 Save (${n})` : '💾 Save';
}

function dbxSaved() { try { return JSON.parse(localStorage.getItem(dbxKey()) || '[]'); } catch { return []; } }
async function dbxRemember(c) {
  const saved = dbxSaved();
  if (!saved.includes(c)) saved.push(c);
  localStorage.setItem(dbxKey(), JSON.stringify(saved));
  DBX.current = c;
  await dbxDiscover();
}
async function dbxAddFile(p) {
  p = p || await ask('SQLite database file (a new path creates an empty database)', state.root ? `${state.root}${sep()}app.db` : '');
  if (!p) return;
  const st = await api.ws.stat(p);
  if (!st.exists) { const r = await api.db.create(p); if (r && r.error) return status(r.error); }
  await dbxRemember(p);
}
function dbxAdd(e) {
  const r = (e && e.currentTarget ? e.currentTarget : $('#dbxAdd')).getBoundingClientRect();
  popup(r.left, r.bottom, [
    { label: 'SQL Server...', run: () => dbcOpen('mssql') },
    { label: 'PostgreSQL...', run: () => dbcOpen('postgres') },
    { label: 'MySQL / MariaDB...', run: () => dbcOpen('mysql') },
    { label: 'Oracle...', run: () => dbcOpen('oracle') },
    { label: 'SQLite database file...', run: () => dbxAddFile() },
    '-',
    { label: 'MongoDB...', run: () => dbcOpen('mongo') },
    { label: 'Redis...', run: () => dbcOpen('redis') }
  ]);
}
async function dbxRemove() {
  const c = DBX.current;
  if (!c) return;
  localStorage.setItem(dbxKey(), JSON.stringify(dbxSaved().filter((x) => x !== c)));
  if (dbxIsServer(c)) await api.db.forget(c);
  DBX.current = null;
  await dbxDiscover();
  status(`Removed ${dbxLabel(c)}`);
}

// ---------------- server connection dialog (PostgreSQL / SQL Server) ----------------
const DBC = { kind: 'postgres', strings: [] };
function dbcKind(kind) {
  DBC.kind = kind;
  $('#dbcKind').value = kind;
  $('#dbcTitle').textContent = `Connect to ${DBX_KINDS[kind].name}`;
  // a field shows for the kinds named in its classes (dbc-pg = PostgreSQL, dbc-my = MySQL, dbc-ms, dbc-ora, dbc-mongo, dbc-redis)
  const tag = { postgres: 'dbc-pg', mysql: 'dbc-my', mssql: 'dbc-ms', oracle: 'dbc-ora', mongo: 'dbc-mongo', redis: 'dbc-redis' }[kind];
  $$('#dbcDlg [class*="dbc-"]').forEach((x) => { const kinds = [...x.classList].filter((c) => /^dbc-(pg|my|ms|ora|mongo|redis)$/.test(c)); if (kinds.length) x.classList.toggle('hidden', !kinds.includes(tag)); });
  $('#dbcPort').placeholder = String({ postgres: 5432, mssql: 1433, mysql: 3306, oracle: 1521, mongo: 27017, redis: 6379 }[kind]);
  $('#dbcDbLabel').textContent = kind === 'oracle' ? 'Service name' : kind === 'redis' ? 'Database number' : 'Database';
  const known = Object.values(DBX_KINDS).map((k) => k.db);
  if (!$('#dbcDb').value || known.includes($('#dbcDb').value)) $('#dbcDb').value = DBX_KINDS[kind].db;
  $('#dbcUser').placeholder = kind === 'redis' ? '(none, or an ACL user)' : kind === 'mongo' ? '(none for no access control)' : '';
}
// connection strings from the folder's appsettings*.json (ConnectionStrings), like Visual Studio's "Connected Services"
async function dbcFindStrings() {
  const files = state.root ? (await api.ws.listFiles(state.root).catch(() => [])).filter((f) => /[\\/]appsettings(\.[\w-]+)?\.json$/i.test(f) && !/[\\/](bin|obj|node_modules)[\\/]/.test(f)) : [];
  const out = [];
  for (const f of files) {
    try {
      const j = JSON.parse((await api.readFile(f)).replace(/^\uFEFF/, '').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'));
      for (const [name, value] of Object.entries(j.ConnectionStrings || j.connectionStrings || {})) if (typeof value === 'string') out.push({ name, value, file: f });
    } catch {}
  }
  return out;
}
async function dbcOpen(kind = 'postgres') {
  for (const id of ['dbcConnStr', 'dbcHost', 'dbcPort', 'dbcDb', 'dbcUser', 'dbcPass', 'dbcInstance', 'dbcSid', 'dbcSchema', 'dbcAuthSource']) $(`#${id}`).value = '';
  $('#dbcRole').value = '';
  $('#dbcTls').checked = false;
  $('#dbcSrv').checked = false;
  $('#dbcHost').value = 'localhost';
  $('#dbcSsl').value = 'prefer';
  $('#dbcEncrypt').checked = true;
  $('#dbcTrust').checked = false;
  $('#dbcSave').checked = true;
  $('#dbcMsg').textContent = '';
  $('#dbcMsg').className = 'dlg-desc';
  dbcKind(kind);
  $('#dbcDlg').classList.remove('hidden');
  DBC.strings = await dbcFindStrings();
  const sel = $('#dbcFromApp');
  sel.innerHTML = '<option value="">(from appsettings.json...)</option>';
  DBC.strings.forEach((s, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = `${s.name} — ${baseName(s.file)}`; sel.appendChild(o); });
  sel.classList.toggle('hidden', !DBC.strings.length);
  focusIfIdle($('#dbcConnStr'));
}
async function dbcApplyString(s) {
  if (!s.trim()) return;
  const c = await api.db.parse(s);
  if (!c || c.error) { $('#dbcMsg').textContent = c ? c.error : 'Not a connection string'; return; }
  if (c.kind === 'sqlite') {
    const p = /^([A-Za-z]:[\\/]|\/)/.test(c.file) ? c.file : `${state.root}${sep()}${c.file.replace(/[\\/]/g, sep())}`;
    $('#dbcDlg').classList.add('hidden');
    await dbxAddFile(p);
    return;
  }
  dbcKind(c.kind);
  $('#dbcHost').value = c.host || 'localhost';
  const dport = { postgres: 5432, mssql: 1433, mysql: 3306, oracle: 1521, mongo: 27017, redis: 6379 }[c.kind];
  $('#dbcPort').value = c.port && c.port !== dport ? String(c.port) : '';
  if (c.kind === 'oracle') { $('#dbcSid').value = c.sid || ''; $('#dbcSchema').value = c.schema || ''; }
  if (c.kind === 'mongo') { $('#dbcAuthSource').value = c.authSource || ''; $('#dbcTls').checked = !!c.tls; $('#dbcSrv').checked = !!c.srv; }
  if (c.kind === 'redis') $('#dbcTls').checked = !!c.tls;
  $('#dbcDb').value = c.database || '';
  $('#dbcUser').value = c.user || '';
  if (c.password != null) $('#dbcPass').value = c.password;
  if (c.kind === 'postgres' || c.kind === 'mysql') $('#dbcSsl').value = c.ssl || 'prefer';
  else if (c.kind === 'mssql') { $('#dbcEncrypt').checked = c.encrypt !== false; $('#dbcTrust').checked = !!c.trust; $('#dbcInstance').value = c.instance || ''; }
  $('#dbcMsg').className = c.integrated || c.localdb ? 'dlg-desc dbx-err' : 'dlg-desc';
  $('#dbcMsg').textContent = c.integrated ? 'Windows authentication isn\'t supported: enter a SQL Server login.' : c.localdb ? 'LocalDB isn\'t supported: use a SQL Server instance with a SQL login.' : 'Read from the connection string.';
}
function dbcConfig() {
  const kind = $('#dbcKind').value;
  return { kind, host: $('#dbcHost').value.trim() || 'localhost', port: +$('#dbcPort').value || null, database: $('#dbcDb').value.trim(), user: $('#dbcUser').value.trim(), ssl: $('#dbcSsl').value, encrypt: $('#dbcEncrypt').checked, trust: $('#dbcTrust').checked, instance: kind === 'mssql' ? $('#dbcInstance').value.trim() : '',
    sid: kind === 'oracle' ? $('#dbcSid').value.trim() : '', schema: kind === 'oracle' ? $('#dbcSchema').value.trim() : '', privilege: kind === 'oracle' ? $('#dbcRole').value : '',
    authSource: kind === 'mongo' ? $('#dbcAuthSource').value.trim() : '', tls: (kind === 'mongo' || kind === 'redis') && $('#dbcTls').checked, srv: kind === 'mongo' && $('#dbcSrv').checked };
}
async function dbcTest(andSave) {
  const msg = $('#dbcMsg');
  msg.className = 'dlg-desc';
  msg.textContent = 'Connecting...';
  const pass = $('#dbcPass').value;
  const r = await api.db.connect(dbcConfig(), pass, andSave ? ($('#dbcSave').checked ? 'save' : 'session') : undefined);
  if (r.error) {
    msg.className = 'dlg-desc dbx-err';
    msg.textContent = `✗ ${r.error}`;
    return r;
  }
  msg.textContent = `✓ Connected: ${r.server}`;
  if (andSave) {
    $('#dbcDlg').classList.add('hidden');
    await dbxRemember(r.url);
    status(`Connected to ${r.server}`);
  }
  return r;
}

commands.showDatabase = () => { showPanel('database'); dbxDiscover(); };
commands.executeSql = () => {
  const tab = state.active;
  if (!tab || !/\.(sql|mongodb\.js|redis)$/i.test(tab.path)) return status('Open a .sql file (or a query from Database ▸ New Query) first');
  const sel = editor.getSelection();
  const text = sel && !sel.isEmpty() ? tab.model.getValueInRange(sel) : tab.model.getValue();
  // a query window runs on its own connection; other .sql files on the explorer's
  const conn = DBX.queryConns.get(normPathKey(tab.path)) || DBX.current;
  return dbxRun(text.replace(/^\s*(--|\/\/|#) [🐘🗄🐬🅾🍃🟥🪶][^\n]*\n/u, ''), conn);
};
commands.newDbQuery = () => dbxNewQuery('');
bus.on('ready', () => {
  $('#dbxConn').onchange = (e) => { if (!dbxConfirmDiscard()) { e.target.value = DBX.current || ''; return; } DBX.res = null; dbxResetEdits(); dbxRenderGrid(); dbxEditBar(); DBX.current = e.target.value || null; DBX.open.clear(); dbxLoad(); };
  $('#dbxRefresh').onclick = () => dbxDiscover();
  $('#dbxAdd').onclick = (e) => { e.stopPropagation(); dbxAdd(e); };
  $('#dbxRemove').onclick = () => dbxRemove();
  $('#dbcKind').onchange = (e) => dbcKind(e.target.value);
  $('#dbcConnStr').addEventListener('change', (e) => dbcApplyString(e.target.value));
  $('#dbcConnStr').addEventListener('paste', () => setTimeout(() => dbcApplyString($('#dbcConnStr').value), 0));
  $('#dbcFromApp').onchange = (e) => { const s = DBC.strings[+e.target.value]; if (s) { $('#dbcConnStr').value = s.value; dbcApplyString(s.value); } e.target.value = ''; };
  $('#dbcTest').onclick = () => dbcTest(false);
  $('#dbcOk').onclick = () => dbcTest(true);
  $('#dbcCancel').onclick = () => $('#dbcDlg').classList.add('hidden');
  $('#dbxExec').onclick = () => dbxRun();
  $('#dbxNewQuery').onclick = () => dbxNewQuery('');
  $('#dbxAddRow').onclick = () => dbxAddRow();
  $('#dbxSaveEdits').onclick = () => dbxSaveEdits();
  $('#dbxDiscard').onclick = () => { dbxResetEdits(); dbxRenderGrid(); };
  $('#dbxSql').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); dbxRun(); } });
  editor.addCommand(monacoRef.KeyMod.CtrlCmd | monacoRef.KeyMod.Shift | monacoRef.KeyCode.KeyE, () => commands.executeSql());
});
bus.on('folder', () => { DBX.conns = []; DBX.current = null; DBX.schema = null; });
