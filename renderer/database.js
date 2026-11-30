// Nova IDE - Database Explorer (View > Database Explorer): the SQLite databases of the folder (*.db, *.sqlite,
// *.sqlite3, *.db3) or any you add; tables and views with columns, keys, indexes and row counts; double-click a
// table for its first rows; a query box (Ctrl+Enter) and Ctrl+Shift+E in a .sql file run SQL on the chosen database.
'use strict';

const DBX = { conns: [], current: null, schema: null, open: new Set() };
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
  return dbxRun();
}

async function dbxRun(sql = $('#dbxSql').value) {
  if (!DBX.current) return status('Choose a database first');
  if (!sql.trim()) return;
  showPanel('database');
  $('#dbxResultMsg').textContent = 'Running...';
  const r = await api.db.query(DBX.current, sql);
  const grid = $('#dbxGrid');
  grid.innerHTML = '';
  if (r.error) { $('#dbxResultMsg').textContent = `Error: ${r.error}`; $('#dbxResultMsg').classList.add('dbx-err'); return r; }
  $('#dbxResultMsg').classList.remove('dbx-err');
  const last = r.results[r.results.length - 1];
  const parts = [];
  if (last) parts.push(`${last.rows.length}${last.more ? '+' : ''} row(s)`);
  if (r.changes) parts.push(`${r.changes} row(s) affected`);
  if (r.saved) parts.push(`saved to ${baseName(DBX.current)}`);
  $('#dbxResultMsg').textContent = `${parts.join(' · ') || 'Done'} · ${r.ms} ms`;
  if (last) {
    const head = document.createElement('tr');
    for (const c of last.columns) { const th = document.createElement('th'); th.textContent = c; head.appendChild(th); }
    const thead = document.createElement('thead');
    thead.appendChild(head);
    const tbody = document.createElement('tbody');
    for (const row of last.rows) {
      const tr = document.createElement('tr');
      for (const v of row) {
        const td = document.createElement('td');
        if (v === null) { td.textContent = 'NULL'; td.className = 'dbx-null'; }
        else if (v && typeof v === 'object' && 'blob' in v) { td.textContent = `(blob, ${v.blob} bytes)`; td.className = 'dbx-null'; }
        else td.textContent = String(v);
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    grid.append(thead, tbody);
  }
  if (r.saved || r.ddl || (dbxIsServer(DBX.current) && r.changes)) dbxLoad();
  bus.emit('dbQuery', r);
  return r;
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
  $('#dbxConn').onchange = (e) => { DBX.current = e.target.value || null; DBX.open.clear(); dbxLoad(); };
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
  $('#dbxSql').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); dbxRun(); } });
  editor.addCommand(monacoRef.KeyMod.CtrlCmd | monacoRef.KeyMod.Shift | monacoRef.KeyCode.KeyE, () => commands.executeSql());
});
bus.on('folder', () => { DBX.conns = []; DBX.current = null; DBX.schema = null; });
