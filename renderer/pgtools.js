// Nova IDE - PostgreSQL tools in the Database Explorer (like pgAdmin / SSMS): 📊 Explain and Explain Analyze
// (Ctrl+L / Ctrl+M: the plan as a tree, the costly steps marked, hints), 🐘 menu: Dashboard (sizes, databases, schemas,
// tables with VACUUM / ANALYZE, extensions, roles, sequences, settings), Activity Monitor (sessions, blocking, locks;
// cancel / terminate), Backup / Restore (pg_dump / pg_restore / psql), Create Database.
'use strict';

const PGT = { plan: null, actTimer: null };
const pgtConn = () => {
  const a = state.active;
  const c = a && DBX.queryConns && (DBX.queryConns.get(normPathKey(a.path)) || DBX.queryConns.get(a.path));
  return c || DBX.current;
};
const pgtIsPg = (c = DBX.current) => !!c && dbxIsServer(c) && dbxKind(c) === 'postgres';

// ---------------- execution plans ----------------
function pgtStatement(fromEditor) {
  if (fromEditor && state.active && /\.sql$/i.test(state.active.path)) {
    const sel = editor.getSelection();
    return sel && !sel.isEmpty() ? state.active.model.getValueInRange(sel) : state.active.model.getValue();
  }
  const ta = $('#dbxSql');
  return ta.selectionEnd > ta.selectionStart ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : ta.value;
}
async function pgtExplain(analyze, fromEditor) {
  const conn = fromEditor ? pgtConn() : DBX.current;
  if (!pgtIsPg(conn)) { status('Execution plans are for PostgreSQL connections'); return null; }
  const sql = pgtStatement(fromEditor);
  if (!sql.trim()) return null;
  showPanel('database');
  $('#dbxResultMsg').textContent = analyze ? 'Running EXPLAIN ANALYZE (in a transaction that is rolled back)...' : 'Explaining...';
  $('#dbxResultMsg').classList.remove('dbx-err');
  const r = await api.db.pg(conn, 'explain', { sql, analyze });
  if (r.error) { $('#dbxResultMsg').textContent = `Error: ${r.error}`; $('#dbxResultMsg').classList.add('dbx-err'); return r; }
  PGT.plan = r;
  pgtRenderPlan(r);
  return r;
}
function pgtRenderPlan(r) {
  DBX.res = null;
  if (typeof dbxResetEdits === 'function') dbxResetEdits();
  dbxEditBar();
  $('#dbxResultMsg').textContent = `${r.analyze ? 'Actual' : 'Estimated'} execution plan · cost ${r.totalCost}${r.planningTime != null ? ` · planning ${r.planningTime} ms` : ''}${r.executionTime != null ? ` · execution ${r.executionTime} ms` : ''}${r.hints.length ? ` · ${r.hints.length} hint(s)` : ''}`;
  const grid = $('#dbxGrid');
  grid.innerHTML = '';
  grid.classList.add('pgt-plan');
  const head = ['Step', 'Cost', r.analyze ? 'Rows (planned → actual)' : 'Rows', r.analyze ? 'Time ms' : 'Width', r.analyze ? '% of time' : '% of cost', 'Condition'];
  grid.appendChild(h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))));
  const tb = h('tbody');
  const max = Math.max(...r.nodes.map((n) => n.pct));
  for (const n of r.nodes) {
    const hot = n.pct >= 30 && n.pct === max;
    const tr = h('tr', { class: `${hot ? 'pgt-hot' : ''}${n.seqScanBig ? ' pgt-seq' : ''}${n.misestimate >= 10 && !(n.underLimit && n.actualRows < n.rows) ? ' pgt-mis' : ''}` },
      h('td', { class: 'pgt-step', style: `padding-left:${8 + n.depth * 18}px` }, h('span', { class: 'pgt-arrow' }, n.depth ? '↳ ' : ''), h('b', {}, n.type), n.detail ? ` ${n.detail}` : ''),
      h('td', {}, `${n.startupCost}..${n.cost}`),
      h('td', {}, r.analyze ? `${n.rows} → ${n.actualRows}${n.loops > 1 ? ` ×${n.loops}` : ''}` : String(n.rows)),
      h('td', {}, r.analyze ? (n.time != null ? n.time.toFixed(3) : '') : String(n.width)),
      h('td', {}, h('span', { class: 'pgt-bar', style: `--p:${Math.min(100, n.pct)}%` }, `${n.pct}%`)),
      h('td', { class: 'pgt-cond', title: n.filter || '' }, `${n.filter || ''}${n.removed ? ` (−${n.removed} rows)` : ''}${n.buffers ? ` · buffers hit ${n.buffers.hit} read ${n.buffers.read}` : ''}`));
    tb.appendChild(tr);
  }
  grid.appendChild(tb);
  // hints and the text plan go to Messages
  DBX.messages = [...(r.hints.length ? ['Hints:', ...r.hints.map((x) => `  • ${x}`), ''] : []), r.text];
  $('#dbxResultTabs').innerHTML = '';
  const tPlan = h('button', { class: 'active' }, 'Execution plan');
  const tMsg = h('button', {}, r.hints.length ? `Messages (${r.hints.length} hint${r.hints.length > 1 ? 's' : ''})` : 'Messages');
  tPlan.onclick = () => { $('.dbx-grid-wrap').classList.remove('hidden'); $('#dbxMessages').classList.add('hidden'); tPlan.classList.add('active'); tMsg.classList.remove('active'); };
  tMsg.onclick = () => { $('#dbxMessages').textContent = DBX.messages.join('\n'); $('#dbxMessages').classList.remove('hidden'); $('.dbx-grid-wrap').classList.add('hidden'); tMsg.classList.add('active'); tPlan.classList.remove('active'); };
  $('#dbxResultTabs').append(tPlan, tMsg);
  tPlan.onclick();
}
// a normal result set clears the plan look
bus.on('dbQuery', () => $('#dbxGrid').classList.remove('pgt-plan'));

// ---------------- Activity Monitor ----------------
const pgtDur = (s) => (s == null ? '' : s < 60 ? `${s.toFixed(1)} s` : s < 3600 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${(s / 3600).toFixed(1)} h`);
function pgtActivity() {
  const conn = DBX.current;
  if (!pgtIsPg(conn)) { status('Choose a PostgreSQL connection first'); return null; }
  const body = h('div', { class: 'pgt-act' });
  const idle = h('input', { type: 'checkbox', id: 'pgtShowIdle' });
  const auto = h('input', { type: 'checkbox', id: 'pgtAuto', checked: true });
  const msg = h('span', { class: 'dlg-desc', id: 'pgtActMsg' });
  const draw = async () => {
    const r = await api.db.pg(conn, 'activity');
    if (!document.body.contains(body)) { clearInterval(PGT.actTimer); return; }
    if (r.error) { msg.textContent = r.error; return; }
    const list = r.sessions.filter((s) => idle.checked || s.state !== 'idle');
    msg.textContent = `${r.sessions.length} sessions, ${r.sessions.filter((s) => s.state === 'active').length} active, ${r.sessions.filter((s) => s.blocked_by.length).length} blocked · ${new Date().toLocaleTimeString()}`;
    body.innerHTML = '';
    const t = h('table', { class: 'var-table pgt-sessions' }, h('thead', {}, h('tr', {}, ...['PID', 'User', 'Database', 'Application', 'Client', 'State', 'Wait', 'Duration', 'Blocked by', 'Query', ''].map((x) => h('th', {}, x)))));
    const tb = h('tbody');
    for (const s of list) {
      const cancel = h('button', { title: 'Cancel the running query (pg_cancel_backend)' }, 'Cancel');
      const kill = h('button', { title: 'Close the connection (pg_terminate_backend)' }, 'Kill');
      cancel.disabled = kill.disabled = s.me;
      cancel.onclick = async () => { const x = await api.db.pg(conn, 'cancel', { pid: s.pid }); status(x.error || `Cancel sent to ${s.pid}`); setTimeout(draw, 400); };
      kill.onclick = async () => { if (!confirm(`Terminate session ${s.pid} (${s.user}, ${s.application || 'no application'})?`)) return; const x = await api.db.pg(conn, 'cancel', { pid: s.pid, terminate: true }); status(x.error || `Session ${s.pid} terminated`); setTimeout(draw, 400); };
      tb.appendChild(h('tr', { 'data-pid': s.pid, class: `${s.blocked_by.length ? 'pgt-blocked' : ''}${s.state === 'active' ? ' pgt-active' : ''}${s.me ? ' pgt-me' : ''}` },
        h('td', {}, String(s.pid)), h('td', {}, s.user || ''), h('td', {}, s.database || ''), h('td', {}, s.application || ''), h('td', {}, s.client || 'local'), h('td', {}, s.state || s.kind || ''),
        h('td', {}, s.wait ? `${s.wait_type}: ${s.wait}` : ''), h('td', {}, s.state === 'active' ? pgtDur(s.seconds) : ''), h('td', {}, s.blocked_by.join(', ')),
        h('td', { class: 'pgt-q', title: s.query || '' }, (s.query || '').replace(/\s+/g, ' ').slice(0, 160)), h('td', { class: 'pgt-acts' }, cancel, kill)));
    }
    t.appendChild(tb);
    body.appendChild(t);
    const waiting = r.locks.filter((l) => !l.granted);
    if (waiting.length) body.appendChild(h('div', { class: 'np-err' }, `Waiting for locks: ${waiting.map((l) => `pid ${l.pid} wants ${l.mode} on ${l.relation || l.locktype}`).join('; ')}`));
  };
  draw();
  clearInterval(PGT.actTimer);
  PGT.actTimer = setInterval(() => { if (auto.checked) draw(); }, 2000);
  idle.onchange = draw;
  return makeDialog({ title: `Activity Monitor — ${dbxLabel(conn)}`, cls: 'dlg-wide pgt-dlg', body: h('div', {}, h('div', { class: 'and-row' }, h('label', {}, idle, ' Show idle sessions'), h('label', {}, auto, ' Refresh every 2 s'), msg), body),
    buttons: [{ label: '⟳ Refresh', onClick: () => draw() }, 'spacer', { label: 'Close', primary: true, onClick: (close) => { clearInterval(PGT.actTimer); close(); } }] });
}

// ---------------- Dashboard ----------------
function pgtTable(cols, rows, extra) {
  const t = h('table', { class: 'var-table pgt-tbl' }, h('thead', {}, h('tr', {}, ...cols.map(([, l]) => h('th', {}, l)), ...(extra ? [h('th', {}, '')] : []))));
  const tb = h('tbody');
  for (const r of rows) tb.appendChild(h('tr', { 'data-name': r.name || '' }, ...cols.map(([k]) => h('td', {}, r[k] == null ? '' : Array.isArray(r[k]) ? r[k].join(', ') : typeof r[k] === 'boolean' ? (r[k] ? '✓' : '') : String(r[k]))), ...(extra ? [h('td', { class: 'pgt-acts' }, ...extra(r))] : [])));
  t.appendChild(tb);
  return t;
}
async function pgtDashboard(tabName = 'overview') {
  const conn = DBX.current;
  if (!pgtIsPg(conn)) { status('Choose a PostgreSQL connection first'); return null; }
  const body = h('div', { class: 'pgt-dash' }, h('div', { class: 'dlg-desc' }, 'Reading...'));
  const tabs = h('div', { class: 'hc-tabs pgt-tabs' });
  let d = null;
  let cur = tabName;
  const out = h('pre', { class: 'pgt-out hidden', id: 'pgtOut' });
  const maint = async (action, table) => {
    out.classList.remove('hidden');
    out.textContent = `${action.toUpperCase()} ${table || '(database)'}...`;
    const r = await api.db.pg(conn, 'maintenance', { action, table });
    out.textContent = r.error ? `Error: ${r.error}` : `${r.sql}\n${(r.notices || []).join('\n')}\nDone.`;
    if (!r.error) { await load(); show(cur); }
    return r;
  };
  const show = (name) => {
    cur = name;
    for (const b of tabs.children) b.classList.toggle('active', b.dataset.v === name);
    body.innerHTML = '';
    if (!d) return;
    if (d.error) { body.appendChild(h('div', { class: 'np-err' }, d.error)); return; }
    const i = d.info;
    if (name === 'overview') {
      body.appendChild(pgtTable([['k', ''], ['v', '']], [['Server', (i.version || '').split(',')[0]], ['Database', `${i.database} (${i.size})`], ['Connected as', i.user], ['Connections', `${i.connections} of ${i.max_connections}`], ['Cache hit ratio', i.cacheHitRatio != null ? `${i.cacheHitRatio}%${i.cacheHitRatio < 95 ? ' (low: more shared_buffers may help)' : ''}` : ''], ['Started', i.started ? new Date(i.started).toLocaleString() : ''], ['Data directory', i.data_dir || '(not visible to this user)']].map(([k, v]) => ({ k, v }))));
      body.appendChild(h('div', { class: 'and-row pgt-maint' }, ...[['analyze', 'ANALYZE database'], ['vacuum', 'VACUUM ANALYZE database'], ['reindex', 'REINDEX database']].map(([a, l]) => { const b = h('button', { 'data-maint': a }, l); b.onclick = () => maint(a); return b; })));
    } else if (name === 'databases') {
      body.appendChild(pgtTable([['name', 'Database'], ['size', 'Size'], ['encoding', 'Encoding'], ['collation', 'Collation']], d.databases, (r) => { const b = h('button', {}, 'Open'); b.onclick = async () => { await dbxUseDatabase(r.name); status(`Switched to ${r.name}`); }; return [b]; }));
      const nb = h('button', { id: 'pgtNewDb' }, '＋ New Database...');
      nb.onclick = () => pgtCreateDatabase(async () => { await load(); show('databases'); });
      body.appendChild(nb);
    } else if (name === 'schemas') body.appendChild(pgtTable([['name', 'Schema'], ['owner', 'Owner'], ['tables', 'Tables'], ['size', 'Size']], d.schemas));
    else if (name === 'tables') {
      body.appendChild(pgtTable([['schema', 'Schema'], ['name', 'Table'], ['total', 'Total'], ['data', 'Data'], ['indexes', 'Indexes'], ['live_rows', 'Live rows'], ['dead_rows', 'Dead rows'], ['seq_scans', 'Seq scans'], ['index_scans', 'Index scans'], ['analyzed', 'Analyzed']],
        d.tables.map((t) => ({ ...t, analyzed: t.analyzed ? new Date(t.analyzed).toLocaleString() : 'never' })), (t) => {
          const full = `${t.schema}.${t.name}`;
          return [['vacuum', 'Vacuum'], ['analyze', 'Analyze']].map(([a, l]) => { const b = h('button', { 'data-maint': a, title: `${a.toUpperCase()} ${full}` }, l); b.onclick = () => maint(a, full); return b; });
        }));
    } else if (name === 'extensions') {
      body.appendChild(pgtTable([['name', 'Extension'], ['installed', 'Installed'], ['default_version', 'Available'], ['comment', 'Description']], d.extensions, (x) => {
        const b = h('button', { 'data-ext': x.name }, x.installed ? 'Remove' : 'Install');
        b.onclick = async () => { if (x.installed && !confirm(`DROP EXTENSION ${x.name}?`)) return; const r = await api.db.pg(conn, 'extension', { name: x.name, drop: !!x.installed }); status(r.error || `${x.installed ? 'Removed' : 'Installed'} ${x.name}`); await load(); show('extensions'); };
        return [b];
      }));
    } else if (name === 'roles') body.appendChild(pgtTable([['name', 'Role'], ['login', 'Login'], ['superuser', 'Superuser'], ['createdb', 'Create DB'], ['createrole', 'Create role'], ['replication', 'Replication'], ['member_of', 'Member of']], d.roles));
    else if (name === 'sequences') body.appendChild(pgtTable([['schema', 'Schema'], ['name', 'Sequence'], ['type', 'Type'], ['last_value', 'Last value'], ['increment', 'Increment']], d.sequences));
    else if (name === 'settings') body.appendChild(pgtTable([['name', 'Setting'], ['setting', 'Value'], ['unit', 'Unit'], ['description', 'Description']], d.settings));
    body.appendChild(out);
  };
  for (const [v, l] of [['overview', 'Overview'], ['databases', 'Databases'], ['schemas', 'Schemas'], ['tables', 'Tables'], ['extensions', 'Extensions'], ['roles', 'Roles'], ['sequences', 'Sequences'], ['settings', 'Settings']]) {
    const b = h('button', { 'data-v': v }, l);
    b.onclick = () => show(v);
    tabs.appendChild(b);
  }
  const load = async () => { d = await api.db.pg(conn, 'dashboard'); PGT.dash = d; };
  const dlg = makeDialog({ title: `PostgreSQL Dashboard — ${dbxLabel(conn)}`, cls: 'dlg-wide pgt-dlg', body: h('div', {}, tabs, body), buttons: [{ label: '⟳ Refresh', onClick: async () => { await load(); show(cur); } }, 'spacer', { label: 'Close', primary: true, onClick: (close) => close() }] });
  await load();
  show(cur);
  return dlg;
}
function pgtCreateDatabase(after) {
  const conn = DBX.current;
  const name = h('input', { class: 'dlg-input', id: 'pgtDbName', spellcheck: false });
  const owner = h('input', { class: 'dlg-input', id: 'pgtDbOwner', spellcheck: false, placeholder: '(you)' });
  const enc = h('select', { id: 'pgtDbEnc' }, ...['UTF8', 'LATIN1', 'SQL_ASCII'].map((x) => h('option', {}, x)));
  const err = h('div', { class: 'np-err' });
  const row = (l, e) => h('label', { class: 'np-row' }, h('span', {}, l), h('div', { class: 'np-field' }, e));
  return makeDialog({ title: 'New Database', body: h('div', {}, row('Name', name), row('Owner', owner), row('Encoding', enc), err), buttons: ['spacer', { label: 'Create', primary: true, id: 'pgtDbCreate', onClick: async (close) => {
    const r = await api.db.pg(conn, 'createDatabase', { name: name.value.trim(), owner: owner.value.trim() || undefined, encoding: enc.value });
    if (r.error) { err.textContent = r.error; return; }
    close();
    status(`Created database ${name.value.trim()}`);
    if (after) after(name.value.trim());
  } }, { label: 'Cancel', onClick: (close) => close() }] });
}

// ---------------- Backup / Restore ----------------
api.on('db:pgLog', ({ line }) => { if (PGT.logging) log(`${line}\n`); });
async function pgtBackup(opts) {
  const conn = DBX.current;
  if (!pgtIsPg(conn)) { status('Choose a PostgreSQL connection first'); return null; }
  const dbName = (() => { try { return decodeURIComponent(new URL(conn.replace(/^[\w+]+:/, 'http:')).pathname.slice(1)) || 'postgres'; } catch { return 'db'; } })();
  const stamp = new Date().toISOString().slice(0, 10);
  const file = h('input', { class: 'dlg-input', id: 'pgtBkFile', spellcheck: false, value: `${state.root || ''}${state.root ? sep() : ''}${dbName}-${stamp}.backup` });
  const fmt = h('select', { id: 'pgtBkFormat' }, h('option', { value: 'custom' }, 'Custom (.backup, for pg_restore — compressed, selective restore)'), h('option', { value: 'plain' }, 'Plain SQL (.sql, for psql)'), h('option', { value: 'tar' }, 'Tar (.tar)'), h('option', { value: 'directory' }, 'Directory'));
  const what = h('select', { id: 'pgtBkWhat' }, h('option', { value: 'all' }, 'Schema and data'), h('option', { value: 'schema' }, 'Schema only'), h('option', { value: 'data' }, 'Data only'));
  const noOwner = h('input', { type: 'checkbox', id: 'pgtBkNoOwner' });
  const tables = h('input', { class: 'dlg-input', id: 'pgtBkTables', spellcheck: false, placeholder: 'all (or: public.orders, public.customers)' });
  fmt.onchange = () => { file.value = file.value.replace(/\.(backup|sql|tar)$|$/, { custom: '.backup', plain: '.sql', tar: '.tar', directory: '' }[fmt.value]); };
  const browse = h('button', {}, '...');
  browse.onclick = async () => { const f = await api.saveAsDialog(file.value); if (f) file.value = f; };
  const row = (l, ...e) => h('label', { class: 'np-row' }, h('span', {}, l), h('div', { class: 'np-field' }, ...e));
  const run = async (o) => {
    showPanel('output');
    log(`Backup of ${dbxLabel(conn)} to ${o.file} (pg_dump)\n`, 'info');
    PGT.logging = true;
    const r = await api.db.pg(conn, 'backup', o);
    PGT.logging = false;
    log(r.error ? `Backup failed: ${r.error}\n` : `Backup done: ${r.file} (${(r.size / 1024).toFixed(0)} KB)\n`, r.error ? 'stderr' : 'info');
    status(r.error ? 'Backup failed (see Output)' : `Backup done: ${baseName(r.file)}`);
    return r;
  };
  if (opts) return run(opts);
  return makeDialog({ title: `Back Up — ${dbxLabel(conn)}`, cls: 'dlg-wide', body: h('div', {}, row('File', file, browse), row('Format', fmt), row('Contents', what), row('Tables', tables), row('', h('label', {}, noOwner, ' No owner / privileges (restore into another server)'))),
    buttons: ['spacer', { label: 'Back Up', primary: true, id: 'pgtBkGo', onClick: (close) => { close(); run({ file: file.value.trim(), format: fmt.value, what: what.value, noOwner: noOwner.checked, tables: tables.value.split(/[,\s]+/).filter(Boolean) }); } }, { label: 'Cancel', onClick: (close) => close() }] });
}
async function pgtRestore(opts) {
  const conn = DBX.current;
  if (!pgtIsPg(conn)) { status('Choose a PostgreSQL connection first'); return null; }
  const run = async (o) => {
    showPanel('output');
    if (o.createDatabase) {
      const c = await api.db.pg(conn, 'createDatabase', { name: o.database });
      if (c.error) { log(`Create database ${o.database}: ${c.error}\n`, 'stderr'); return c; }
    }
    log(`Restore of ${o.file} into ${o.database || dbxLabel(conn)}\n`, 'info');
    PGT.logging = true;
    const r = await api.db.pg(conn, 'restore', o);
    PGT.logging = false;
    log(r.error ? `Restore finished with errors: ${r.error}\n` : `Restore done (${baseName(r.tool)}) into ${r.database}\n`, r.error ? 'stderr' : 'info');
    status(r.error ? 'Restore finished with errors (see Output)' : `Restored into ${r.database}`);
    if (!r.error) dbxLoad();
    return r;
  };
  if (opts) return run(opts);
  const file = h('input', { class: 'dlg-input', id: 'pgtRsFile', spellcheck: false });
  const browse = h('button', {}, '...');
  browse.onclick = async () => { const f = await api.openFilteredDialog('Backup file', [{ name: 'PostgreSQL backups', extensions: ['backup', 'dump', 'sql', 'tar'] }, { name: 'All files', extensions: ['*'] }]); if (f) file.value = f; };
  const d = await api.db.pg(conn, 'dashboard');
  const target = h('select', { id: 'pgtRsDb' }, ...((d && d.databases) || []).map((x) => h('option', { value: x.name }, x.name)), h('option', { value: '__new' }, '＋ a new database...'));
  const cur = (() => { try { return decodeURIComponent(new URL(conn.replace(/^[\w+]+:/, 'http:')).pathname.slice(1)); } catch { return ''; } })();
  if (cur) target.value = cur;
  const newName = h('input', { class: 'dlg-input hidden', id: 'pgtRsNew', spellcheck: false, placeholder: 'new database name' });
  target.onchange = () => newName.classList.toggle('hidden', target.value !== '__new');
  const clean = h('input', { type: 'checkbox', id: 'pgtRsClean' });
  const noOwner = h('input', { type: 'checkbox', id: 'pgtRsNoOwner', checked: true });
  const row = (l, ...e) => h('label', { class: 'np-row' }, h('span', {}, l), h('div', { class: 'np-field' }, ...e));
  return makeDialog({ title: `Restore — ${dbxLabel(conn)}`, cls: 'dlg-wide', body: h('div', {}, row('Backup file', file, browse), row('Into database', target, newName), row('', h('label', {}, clean, ' Drop the objects first (--clean)')), row('', h('label', {}, noOwner, ' No owner / privileges'))),
    buttons: ['spacer', { label: 'Restore', primary: true, id: 'pgtRsGo', onClick: (close) => {
      const isNew = target.value === '__new';
      if (!file.value.trim() || (isNew && !newName.value.trim())) return;
      close();
      run({ file: file.value.trim(), database: isNew ? newName.value.trim() : target.value, createDatabase: isNew, clean: clean.checked, noOwner: noOwner.checked });
    } }, { label: 'Cancel', onClick: (close) => close() }] });
}

// ---------------- the 🐘 menu and buttons ----------------
function pgtButtons() {
  const on = pgtIsPg();
  if (!$('#dbxPgMenu')) {
    const b = h('button', { id: 'dbxPgMenu', title: 'PostgreSQL: Dashboard, Activity Monitor, Backup, Restore' }, '🐘 ▾');
    $('#dbxRefresh').after(b);
    b.onclick = (e) => {
      const r = b.getBoundingClientRect();
      popup(r.left, r.bottom, [
        { label: 'Dashboard (sizes, tables, extensions, roles...)', run: () => pgtDashboard() },
        { label: 'Activity Monitor', run: () => pgtActivity() },
        '-',
        { label: 'Back Up... (pg_dump)', run: () => pgtBackup() },
        { label: 'Restore... (pg_restore / psql)', run: () => pgtRestore() },
        { label: 'New Database...', run: () => pgtCreateDatabase(() => dbxLoad()) }
      ]);
      e.stopPropagation();
    };
    const ex = h('button', { id: 'dbxExplain', title: 'Display Estimated Execution Plan (Ctrl+L)' }, '📊 Explain');
    ex.onclick = () => pgtExplain(false);
    const ea = h('button', { id: 'dbxExplainAnalyze', title: 'Actual Execution Plan: EXPLAIN ANALYZE, rolled back (Ctrl+M)' }, '⏱ Analyze');
    ea.onclick = () => pgtExplain(true);
    $('#dbxExec').after(ex, ea);
    $('#dbxSql').addEventListener('keydown', (e) => {
      if (!e.ctrlKey || e.shiftKey || e.altKey || !pgtIsPg()) return;
      if (e.key === 'l' || e.key === 'L') { e.preventDefault(); pgtExplain(false); } else if (e.key === 'm' || e.key === 'M') { e.preventDefault(); pgtExplain(true); }
    });
  }
  for (const id of ['#dbxPgMenu', '#dbxExplain', '#dbxExplainAnalyze']) $(id).classList.toggle('hidden', !on);
}
const pgtLoadBase = dbxLoad;
dbxLoad = async function (...a) { const r = await pgtLoadBase.apply(this, a); pgtButtons(); return r; }; // eslint-disable-line no-func-assign
bus.on('ready', () => { pgtButtons(); });

Object.assign(commands, {
  pgDashboard: () => pgtDashboard(),
  pgActivityMonitor: () => pgtActivity(),
  pgBackup: () => pgtBackup(),
  pgRestore: () => pgtRestore(),
  pgExplain: () => pgtExplain(false, true),
  pgExplainAnalyze: () => pgtExplain(true, true)
});
