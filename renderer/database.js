// Nova IDE - Database Explorer (View > Database Explorer): the SQLite databases of the folder (*.db, *.sqlite,
// *.sqlite3, *.db3) or any you add; tables and views with columns, keys, indexes and row counts; double-click a
// table for its first rows; a query box (Ctrl+Enter) and Ctrl+Shift+E in a .sql file run SQL on the chosen database.
'use strict';

const DBX = { conns: [], current: null, schema: null, open: new Set(), res: null, changes: new Map(), deleted: new Set(), added: [], editTarget: null };
const dbxIsServer = (c) => /^(postgres|postgresql|mssql):\/\//i.test(c || '');
// postgres://nova@127.0.0.1:5432/shop -> 🐘 shop on 127.0.0.1:5432 (nova)
function dbxLabel(c) {
  if (!dbxIsServer(c)) return state.root && c.startsWith(state.root) ? c.slice(state.root.length + 1) : c;
  try {
    const u = new URL(c);
    const ms = /^mssql:/i.test(c);
    const inst = u.searchParams.get('instance');
    return `${ms ? '🗄' : '🐘'} ${decodeURIComponent(u.pathname.slice(1)) || (ms ? 'master' : 'postgres')} on ${u.hostname}${inst ? `\\${inst}` : u.port ? `:${u.port}` : ''}${u.username ? ` (${decodeURIComponent(u.username)})` : ''}`;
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
  sel.innerHTML = DBX.conns.length ? '' : '<option value="">No database yet: ＋ adds SQLite, PostgreSQL or SQL Server</option>';
  for (const c of DBX.conns) { const o = document.createElement('option'); o.value = c; o.textContent = dbxLabel(c); sel.appendChild(o); }
  $('#dbxRemove').disabled = !DBX.current || !dbxSaved().includes(DBX.current);
  if (DBX.current) sel.value = DBX.current;
}
async function dbxLoad() {
  if (!DBX.current) return;
  $('#dbxMsg').textContent = 'Reading...';
  DBX.schema = await api.db.schema(DBX.current);
  dbxRenderTree();
  return DBX.schema;
}
function dbxRenderTree() {
  const host = $('#dbxTree');
  host.innerHTML = '';
  const s = DBX.schema;
  if (!s) { $('#dbxMsg').textContent = DBX.conns.length ? '' : 'Add a .db / .sqlite file with ＋'; return; }
  if (s.error) { $('#dbxMsg').textContent = s.error; return; }
  $('#dbxMsg').textContent = `${s.server && s.server !== 'SQLite' ? `${s.server} · ` : ''}${s.objects.filter((o) => o.type === 'table').length} table(s), ${s.objects.filter((o) => o.type === 'view').length} view(s)`;
  for (const o of s.objects) {
    const row = document.createElement('div');
    row.className = 'dbx-obj';
    const open = DBX.open.has(o.name);
    row.innerHTML = '<span class="ch-twist"></span><span></span><span class="dbx-name"></span><span class="ch-detail"></span>';
    row.children[0].textContent = open ? '▾' : '▸';
    row.children[1].textContent = o.type === 'view' ? '👁' : '▦';
    row.children[2].textContent = o.name;
    row.children[3].textContent = o.rows != null ? `${o.rows} row(s)` : '';
    row.onclick = (e) => {
      if (e.detail === 2) { dbxSelectTop(o); return; }
      if (open) DBX.open.delete(o.name); else DBX.open.add(o.name);
      dbxRenderTree();
    };
    row.oncontextmenu = (e) => { e.preventDefault(); popup(e.clientX, e.clientY, [
      { label: 'Select Top 200 Rows', run: () => dbxSelectTop(o) },
      { label: 'Script as CREATE', run: () => { $('#dbxSql').value = `${o.sql};`; } },
      ...(o.type === 'table' ? [{ label: 'Script as SELECT', run: () => { $('#dbxSql').value = `SELECT ${o.columns.map((c) => dbxQ(c.name)).join(', ')}\nFROM ${dbxFull(o)};`; } }] : []),
      { label: 'Copy Name', run: () => navigator.clipboard.writeText(o.name).catch(() => {}) }
    ]); };
    host.appendChild(row);
    if (!open) continue;
    for (const c of o.columns) {
      const fk = o.foreignKeys.find((f) => f.from === c.name);
      const r = document.createElement('div');
      r.className = 'dbx-col';
      r.textContent = `${c.pk ? '🔑 ' : fk ? '🔗 ' : ''}${c.name}  ${c.type || 'ANY'}${c.notNull ? ' NOT NULL' : ''}${c.default === 'identity' ? ' IDENTITY' : ''}${fk ? ` → ${fk.table}(${fk.to})` : ''}`;
      host.appendChild(r);
    }
    for (const i of o.indexes) {
      const r = document.createElement('div');
      r.className = 'dbx-col dbx-idx';
      r.textContent = `⚡ ${i.name}${i.unique ? ' (unique)' : ''}`;
      host.appendChild(r);
    }
  }
}
// quoting by dialect: "name" (SQLite, PostgreSQL) or [name] (SQL Server)
const dbxDialect = () => (DBX.schema && DBX.schema.dialect) || 'sqlite';
const dbxQ = (n) => (dbxDialect() === 'mssql' ? `[${String(n).replace(/]/g, ']]')}]` : dbxQuote(n));
const dbxFull = (o) => (o.schema ? `${dbxQ(o.schema)}.${dbxQ(o.name.split('.').pop())}` : dbxQ(o.name));
function dbxSelectTop(o) {
  $('#dbxSql').value = o.selectTop || `SELECT * FROM ${dbxQuote(o.name)} LIMIT 200;`;
  DBX.editTarget = o;
  return dbxRun();
}

async function dbxRun(sql = $('#dbxSql').value) {
  if (!DBX.current) return status('Choose a database first');
  if (!sql.trim()) return;
  // the rows of Select Top 200 Rows can be edited (the table and its primary key are known)
  const target = DBX.editTarget && sql === (DBX.editTarget.selectTop || '') ? DBX.editTarget : null;
  DBX.editTarget = null;
  if (!dbxConfirmDiscard()) return;
  showPanel('database');
  $('#dbxResultMsg').textContent = 'Running...';
  const r = await api.db.query(DBX.current, sql);
  const grid = $('#dbxGrid');
  grid.innerHTML = '';
  DBX.res = null;
  dbxEditBar();
  if (r.error) { $('#dbxResultMsg').textContent = `Error: ${r.error}`; $('#dbxResultMsg').classList.add('dbx-err'); return r; }
  $('#dbxResultMsg').classList.remove('dbx-err');
  const last = r.results[r.results.length - 1];
  const parts = [];
  if (last) parts.push(`${last.rows.length}${last.more ? '+' : ''} row(s)`);
  if (r.changes) parts.push(`${r.changes} row(s) affected`);
  if (r.saved) parts.push(`saved to ${baseName(DBX.current)}`);
  $('#dbxResultMsg').textContent = `${parts.join(' · ') || 'Done'} · ${r.ms} ms`;
  if (last) {
    DBX.res = { columns: last.columns, rows: last.rows, more: last.more, edit: null, sql, connection: DBX.current };
    if (target && r.results.length === 1) {
      const pk = target.columns.filter((c) => c.pk).map((c) => last.columns.indexOf(c.name));
      DBX.res.edit = pk.length && pk.every((i) => i >= 0) ? { o: target, pk } : { o: target, pk: null };
    }
    dbxResetEdits();
    dbxRenderGrid();
  }
  if (r.saved || r.ddl || (dbxIsServer(DBX.current) && r.changes)) dbxLoad();
  bus.emit('dbQuery', r);
  return r;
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
  const table = { schema: o.schema || null, name: o.schema ? o.name.split('.').pop() : o.name };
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
    { label: 'SQLite database file...', run: () => dbxAddFile() },
    { label: 'PostgreSQL...', run: () => dbcOpen('postgres') },
    { label: 'SQL Server...', run: () => dbcOpen('mssql') }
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
  $('#dbcTitle').textContent = kind === 'mssql' ? 'Connect to SQL Server' : 'Connect to PostgreSQL';
  $$('.dbc-pg').forEach((x) => x.classList.toggle('hidden', kind !== 'postgres'));
  $$('.dbc-ms').forEach((x) => x.classList.toggle('hidden', kind !== 'mssql'));
  $('#dbcPort').placeholder = kind === 'mssql' ? '1433' : '5432';
  if (!$('#dbcDb').value || ['postgres', 'master'].includes($('#dbcDb').value)) $('#dbcDb').value = kind === 'mssql' ? 'master' : 'postgres';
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
  for (const id of ['dbcConnStr', 'dbcHost', 'dbcPort', 'dbcDb', 'dbcUser', 'dbcPass', 'dbcInstance']) $(`#${id}`).value = '';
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
  $('#dbcPort').value = c.port && !((c.kind === 'postgres' && c.port === 5432) || (c.kind === 'mssql' && c.port === 1433)) ? String(c.port) : '';
  $('#dbcDb').value = c.database || '';
  $('#dbcUser').value = c.user || '';
  if (c.password != null) $('#dbcPass').value = c.password;
  if (c.kind === 'postgres') $('#dbcSsl').value = c.ssl || 'prefer';
  else { $('#dbcEncrypt').checked = c.encrypt !== false; $('#dbcTrust').checked = !!c.trust; $('#dbcInstance').value = c.instance || ''; }
  $('#dbcMsg').className = c.integrated || c.localdb ? 'dlg-desc dbx-err' : 'dlg-desc';
  $('#dbcMsg').textContent = c.integrated ? 'Windows authentication isn\'t supported: enter a SQL Server login.' : c.localdb ? 'LocalDB isn\'t supported: use a SQL Server instance with a SQL login.' : 'Read from the connection string.';
}
function dbcConfig() {
  const kind = $('#dbcKind').value;
  return { kind, host: $('#dbcHost').value.trim() || 'localhost', port: +$('#dbcPort').value || null, database: $('#dbcDb').value.trim(), user: $('#dbcUser').value.trim(), ssl: $('#dbcSsl').value, encrypt: $('#dbcEncrypt').checked, trust: $('#dbcTrust').checked, instance: kind === 'mssql' ? $('#dbcInstance').value.trim() : '' };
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
  if (!tab || !/\.sql$/i.test(tab.path)) return status('Open a .sql file first');
  const sel = editor.getSelection();
  return dbxRun(sel && !sel.isEmpty() ? tab.model.getValueInRange(sel) : tab.model.getValue());
};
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
  $('#dbxAddRow').onclick = () => dbxAddRow();
  $('#dbxSaveEdits').onclick = () => dbxSaveEdits();
  $('#dbxDiscard').onclick = () => { dbxResetEdits(); dbxRenderGrid(); };
  $('#dbxSql').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); dbxRun(); } });
  editor.addCommand(monacoRef.KeyMod.CtrlCmd | monacoRef.KeyMod.Shift | monacoRef.KeyCode.KeyE, () => commands.executeSql());
});
bus.on('folder', () => { DBX.conns = []; DBX.current = null; DBX.schema = null; });
