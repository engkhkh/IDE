// Nova IDE - Navicat's Data Transfer and Structure Synchronization (Phase 56), across engines: copy chosen tables
// (structure, with types translated between SQLite, PostgreSQL, MySQL / MariaDB, SQL Server and Oracle, and / or their
// rows in batches, parents before children) from the open connection to another one; compare two databases' tables
// and columns and make the target like the source (CREATE TABLE, ADD / ALTER / DROP COLUMN, DROP TABLE — each one
// ticked or not), with the script shown before it runs.
'use strict';

// ---------------- types between dialects ----------------
function dtCategory(type) {
  const t = String(type || '').toLowerCase().trim();
  const n = (/\((\d+)(?:\s*,\s*(\d+))?\)/.exec(t) || []);
  if (/^(tinyint\(1\)|bool|boolean|bit)$/.test(t) || /^number\(1\)$/.test(t)) return { k: 'bool' };
  if (/^(bigint|int8|bigserial|number\(19\))/.test(t)) return { k: 'bigint' };
  if (/^(smallint|int2|tinyint|smallserial)/.test(t)) return { k: 'smallint' };
  if (/^(int|integer|int4|serial|mediumint|number\((?:[1-9]|10)\))/.test(t)) return { k: 'int' };
  if (/^(decimal|numeric|money|smallmoney|number\(\d+\s*,)/.test(t) || t === 'number') return { k: 'decimal', p: n[1] ? +n[1] : 18, s: n[2] ? +n[2] : (t === 'number' ? 6 : 2) };
  if (/^(real|float4)$/.test(t)) return { k: 'float' };
  if (/^(double|float8|float|binary_double|double precision)/.test(t)) return { k: 'double' };
  if (/^(uuid|uniqueidentifier)$/.test(t)) return { k: 'uuid' };
  if (/^jsonb?$/.test(t)) return { k: 'json' };
  if (/^(timestamptz|timestamp with time zone|datetimeoffset)/.test(t)) return { k: 'timestamptz' };
  if (/^(timestamp|datetime|datetime2|smalldatetime)/.test(t)) return { k: 'timestamp' };
  if (/^date$/.test(t)) return { k: 'date' };
  if (/^time/.test(t)) return { k: 'time' };
  if (/^(blob|bytea|varbinary|binary|image|longblob|mediumblob|raw)/.test(t)) return { k: 'blob' };
  if (/^(n?varchar2?|character varying|varchar)/.test(t) && n[1]) return { k: 'varchar', n: +n[1] };
  if (/^(n?char|character)\b/.test(t) && n[1]) return { k: 'char', n: +n[1] };
  return { k: 'text' };
}
function dtType(type, to) {
  const c = dtCategory(type);
  const M = {
    postgres: { bool: 'boolean', bigint: 'bigint', smallint: 'smallint', int: 'integer', decimal: `numeric(${c.p},${c.s})`, float: 'real', double: 'double precision', uuid: 'uuid', json: 'jsonb', timestamptz: 'timestamptz', timestamp: 'timestamp', date: 'date', time: 'time', blob: 'bytea', varchar: `varchar(${c.n})`, char: `char(${c.n})`, text: 'text' },
    mysql: { bool: 'TINYINT(1)', bigint: 'BIGINT', smallint: 'SMALLINT', int: 'INT', decimal: `DECIMAL(${c.p},${c.s})`, float: 'FLOAT', double: 'DOUBLE', uuid: 'CHAR(36)', json: 'JSON', timestamptz: 'DATETIME', timestamp: 'DATETIME', date: 'DATE', time: 'TIME', blob: 'LONGBLOB', varchar: `VARCHAR(${Math.min(c.n || 255, 16383)})`, char: `CHAR(${Math.min(c.n || 1, 255)})`, text: 'LONGTEXT' },
    mssql: { bool: 'bit', bigint: 'bigint', smallint: 'smallint', int: 'int', decimal: `decimal(${Math.min(c.p, 38)},${c.s})`, float: 'real', double: 'float', uuid: 'uniqueidentifier', json: 'nvarchar(max)', timestamptz: 'datetimeoffset', timestamp: 'datetime2', date: 'date', time: 'time', blob: 'varbinary(max)', varchar: c.n > 4000 ? 'nvarchar(max)' : `nvarchar(${c.n})`, char: `nchar(${Math.min(c.n || 1, 4000)})`, text: 'nvarchar(max)' },
    sqlite: { bool: 'INTEGER', bigint: 'INTEGER', smallint: 'INTEGER', int: 'INTEGER', decimal: 'NUMERIC', float: 'REAL', double: 'REAL', uuid: 'TEXT', json: 'TEXT', timestamptz: 'TEXT', timestamp: 'TEXT', date: 'TEXT', time: 'TEXT', blob: 'BLOB', varchar: `VARCHAR(${c.n})`, char: `CHAR(${c.n})`, text: 'TEXT' },
    oracle: { bool: 'NUMBER(1)', bigint: 'NUMBER(19)', smallint: 'NUMBER(5)', int: 'NUMBER(10)', decimal: `NUMBER(${Math.min(c.p, 38)},${c.s})`, float: 'BINARY_FLOAT', double: 'BINARY_DOUBLE', uuid: 'VARCHAR2(36)', json: 'CLOB', timestamptz: 'TIMESTAMP WITH TIME ZONE', timestamp: 'TIMESTAMP', date: 'DATE', time: 'VARCHAR2(16)', blob: 'BLOB', varchar: `VARCHAR2(${Math.min(c.n || 255, 4000)})`, char: `CHAR(${Math.min(c.n || 1, 2000)})`, text: 'CLOB' }
  };
  return (M[to] || M.postgres)[c.k];
}
const dtSameType = (a, b) => { const x = dtCategory(a), y = dtCategory(b); return x.k === y.k && (x.n || 0) === (y.n || 0) && (x.k !== 'decimal' || (x.p === y.p && x.s === y.s)); };
// a default that means the same everywhere: numbers, quoted strings, NULL; identity / sequences / functions are not carried
function dtDefault(def) {
  if (def == null) return null;
  const s = String(def).trim().replace(/^\((.*)\)$/, '$1').replace(/^\((.*)\)$/, '$1');
  if (/^-?\d+(\.\d+)?$/.test(s) || /^null$/i.test(s)) return s;
  const m = /^(?:N)?'((?:[^']|'')*)'(?:::[\w ]+)?$/.exec(s);
  return m ? `'${m[1]}'` : null;
}
const dtIdentity = (c, from, t) => !!(c.pk && ((from === 'sqlite' && /^integer$/i.test(c.type || '') && t && t.columns.filter((x) => x.pk).length === 1) || /int|serial|number/i.test(c.type || '') && (/nextval|identity|autoincrement|auto_increment|generated/i.test(`${c.default || ''} ${c.type || ''} ${c.extra || ''}`) || c.identity)));
const dtBaseName = (t) => (t.table ? t.table.name : t.schema && t.name.includes('.') ? t.name.split('.').pop() : t.name);
// a table of one database written for another
// booleans: TRUE / FALSE for PostgreSQL, 1 / 0 elsewhere
function dtBoolDefault(def, to) {
  if (def == null) return def;
  const v = String(def).replace(/^'(.*)'$/, '$1').toLowerCase();
  if (!/^(1|0|true|false|t|f|b'1'|b'0')$/.test(v)) return def;
  const on = /^(1|true|t|b'1')$/.test(v);
  return to === 'postgres' ? (on ? 'TRUE' : 'FALSE') : on ? '1' : '0';
}
function dtSpec(t, to, from) {
  return {
    name: dtBaseName(t), schema: '',
    columns: t.columns.map((c) => { const type = dtType(c.type, to); const def = dtDefault(c.default); return { name: c.name, type, pk: !!c.pk, notNull: !!c.notNull, default: dtCategory(type).k === 'bool' || dtCategory(c.type).k === 'bool' ? dtBoolDefault(def, to) : def, identity: to !== 'mssql' && dtIdentity(c, from, t) && t.columns.filter((x) => x.pk).length === 1 }; }),
    foreignKeys: (t.foreignKeys || []).map((f) => ({ ...f, table: f.table.split('.').pop() }))
  };
}
// parents before children (foreign keys), the rest by name
function dtOrder(tables) {
  const names = new Set(tables.map(dtBaseName));
  const done = new Set(); const out = [];
  const visit = (t, path = new Set()) => {
    const n = dtBaseName(t);
    if (done.has(n) || path.has(n)) return;
    path.add(n);
    for (const f of t.foreignKeys || []) { const p = tables.find((x) => dtBaseName(x) === f.table.split('.').pop()); if (p && names.has(dtBaseName(p)) && p !== t) visit(p, path); }
    done.add(n); out.push(t);
  };
  [...tables].sort((a, b) => dtBaseName(a).localeCompare(dtBaseName(b))).forEach((t) => visit(t));
  return out;
}
const dtDialectOf = (conn) => { const k = dbxKind(conn); return k === 'postgres' || k === 'mysql' || k === 'mssql' || k === 'oracle' ? k : k === 'sqlite' ? 'sqlite' : k; };

// ---------------- Data Transfer ----------------
async function dtTransferDialog() {
  if (!DBX.current || !DBX.schema) return status('Open a database in the Database Explorer first');
  const sd = dtDialectOf(DBX.current);
  if (['mongo', 'redis'].includes(sd)) return status('Data Transfer is for SQL databases');
  const tables = (DBX.schema.objects || []).filter((t) => t.type === 'table');
  const targets = dbxSaved().filter((c) => c !== DBX.current && !['mongo', 'redis'].includes(dbxKind(c)));
  const body = h('div', { class: 'dt' },
    h('div', { class: 'dlg-desc' }, `From ${dbxLabel(DBX.current)}`),
    h('div', { class: 'dt-cols' },
      h('div', { class: 'dt-col' }, h('b', {}, 'Tables'), h('label', { class: 'dt-all' }, h('input', { type: 'checkbox', id: 'dtAll', checked: true }), ' all'),
        h('div', { id: 'dtTables', class: 'dt-list' }, ...tables.map((t) => h('label', { class: 'dt-item' }, h('input', { type: 'checkbox', class: 'dt-table', value: t.name, checked: true }), ` ${t.name}`, h('span', { class: 'dlg-desc' }, t.rows != null ? ` ${t.rows} row(s)` : ''))))),
      h('div', { class: 'dt-col' }, h('b', {}, 'To'),
        h('select', { id: 'dtTarget' }, ...targets.map((c) => h('option', { value: c }, dbxLabel(c))), h('option', { value: '__new' }, 'A new SQLite file...')),
        h('label', { class: 'dt-opt' }, h('input', { type: 'checkbox', id: 'dtCreate', checked: true }), ' Create the tables (when missing)'),
        h('label', { class: 'dt-opt' }, h('input', { type: 'checkbox', id: 'dtDrop' }), ' Drop and recreate tables that exist'),
        h('label', { class: 'dt-opt' }, h('input', { type: 'checkbox', id: 'dtData', checked: true }), ' Copy the rows'),
        h('label', { class: 'dt-opt' }, h('input', { type: 'checkbox', id: 'dtEmpty' }), ' Empty the target tables first'),
        h('label', { class: 'dt-opt' }, 'Rows per batch ', h('input', { type: 'number', id: 'dtBatch', value: 500, min: 1, max: 5000, class: 'dt-num' })))),
    h('pre', { id: 'dtLog', class: 'dt-log' }));
  const dlg = makeDialog({ title: 'Data Transfer', cls: 'dt-dlg', body, buttons: [{ label: 'Start', primary: true, id: 'dtStart', onClick: () => dtRun() }, 'spacer', { label: 'Close', onClick: (close) => close() }] });
  $('#dtAll').onchange = (e) => $$('.dt-table').forEach((x) => { x.checked = e.target.checked; });
  return dlg;
}
async function dtRun() {
  const log2 = (t) => { const el = $('#dtLog'); el.textContent += `${t}\n`; el.scrollTop = el.scrollHeight; };
  const src = DBX.current;
  const sd = dtDialectOf(src);
  let target = $('#dtTarget').value;
  if (target === '__new') {
    const f = await api.saveAsDialog(`${state.root || ''}${state.root ? sep() : ''}copy.db`);
    if (!f) return null;
    await api.db.create(f);
    target = f;
    // listed in the Database Explorer, without switching to it
    { const saved = dbxSaved(); if (!saved.includes(f)) { saved.push(f); try { localStorage.setItem(dbxKey(), JSON.stringify(saved)); } catch { /* full */ } } }
  }
  const td = dtDialectOf(target);
  const chosen = [...$$('.dt-table')].filter((x) => x.checked).map((x) => x.value);
  const tables = dtOrder((DBX.schema.objects || []).filter((t) => chosen.includes(t.name)));
  if (!tables.length) { log2('Choose at least one table'); return null; }
  const opt = { create: $('#dtCreate').checked, drop: $('#dtDrop').checked, data: $('#dtData').checked, empty: $('#dtEmpty').checked, batch: Math.max(1, +$('#dtBatch').value || 500) };
  $('#dtStart').disabled = true;
  $('#dtLog').textContent = '';
  log2(`${dbxLabel(src)} (${sd}) → ${dbxLabel(target)} (${td}): ${tables.length} table(s)`);
  const tq = tdQuoteFor(td);
  const run = async (sql) => { const r = await api.db.query(target, sql, 1); if (r.error) throw new Error(`${r.error}\n  in: ${sql.split('\n')[0]}`); return r; };
  let total = 0, made = 0;
  const t0 = Date.now();
  try {
    let tsch = await api.db.schema(target);
    const exists = (n) => (tsch.objects || []).some((x) => dtBaseName(x).toLowerCase() === n.toLowerCase());
    if (opt.drop) for (const t of [...tables].reverse()) if (exists(dtBaseName(t))) { await run(`DROP TABLE ${tq(dtBaseName(t))}`); log2(`  dropped ${dtBaseName(t)}`); }
    if (opt.drop) tsch = await api.db.schema(target);
    for (const t of tables) {
      const name = dtBaseName(t);
      if (opt.create && !exists(name)) { await run(dbdCreateSql(td, dtSpec(t, td, sd))); made++; log2(`  created ${name}`); }
      else if (!exists(name)) { log2(`  ${name}: not in the target, skipped`); continue; }
      if (!opt.data) continue;
      if (opt.empty) await run(`DELETE FROM ${tq(name)}`);
      const spec = dtSpec(t, td, sd);
      let n = 0;
      for (let page = 0; ; page++) {
        const q = tdPageSql({ o: t, d: sd, filter: '', sort: t.columns.some((c) => c.pk) ? { col: t.columns.find((c) => c.pk).name, dir: 'asc' } : null, size: opt.batch, page });
        const r = await api.db.query(src, q.rows, opt.batch);
        if (r.error) throw new Error(`${name}: ${r.error}`);
        const set = r.results[0];
        if (!set.rows.length) break;
        const ops = set.rows.map((row) => ({ op: 'insert', table: { schema: null, name }, values: set.columns.map((c, i) => { let v = row[i]; const col = spec.columns.find((x) => x.name === c); if (v && typeof v === 'object' && 'blob' in v) v = null; if (col && /^(boolean|bit|TINYINT\(1\)|INTEGER|NUMBER\(1\))$/i.test(col.type) && typeof v === 'boolean') v = td === 'postgres' ? v : v ? 1 : 0; if (col && /^(boolean)$/i.test(col.type) && (v === 0 || v === 1)) v = !!v; if (v && typeof v === 'object') v = JSON.stringify(v); return [c, v]; }) }));
        const a = await api.db.apply(target, ops);
        if (a.error) throw new Error(`${name}: ${a.error}`);
        n += set.rows.length;
        if (set.rows.length < opt.batch) break;
      }
      // PostgreSQL: the identity sequence continues after the copied ids
      const idc = spec.columns.find((c) => c.identity);
      if (td === 'postgres' && idc && n) await run(`SELECT setval(pg_get_serial_sequence('${name.replace(/'/g, "''")}', '${idc.name.replace(/'/g, "''")}'), (SELECT COALESCE(MAX(${tq(idc.name)}), 1) FROM ${tq(name)}))`).catch(() => {});
      total += n;
      log2(`  ${name}: ${n} row(s)`);
    }
    log2(`Done: ${made} table(s) created, ${total} row(s) copied in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    status(`Data Transfer: ${total} row(s) copied`);
    return { ok: true, total, made, target };
  } catch (e) {
    log2(`✗ ${e.message}`);
    status('Data Transfer stopped with an error');
    return { error: e.message };
  } finally { $('#dtStart').disabled = false; }
}

// ---------------- Structure Synchronization ----------------
function dtDiff(srcSchema, sd, tgtSchema, td) {
  const items = [];
  const T = (s) => (s.objects || s.tables || []).filter((t) => t.type === 'table');
  const find = (list, n) => list.find((x) => dtBaseName(x).toLowerCase() === n.toLowerCase());
  const tq = tdQuoteFor(td);
  const st = T(srcSchema), tt = T(tgtSchema);
  for (const s of dtOrder(st)) {
    const name = dtBaseName(s);
    const t = find(tt, name);
    if (!t) { items.push({ kind: 'create', table: name, sql: dbdCreateSql(td, dtSpec(s, td, sd)), checked: true }); continue; }
    for (const c of s.columns) {
      const tc = t.columns.find((x) => x.name.toLowerCase() === c.name.toLowerCase());
      const type = dtType(c.type, td);
      if (!tc) {
        const def = dtCategory(type).k === 'bool' ? dtBoolDefault(dtDefault(c.default), td) : dtDefault(c.default);
        items.push({ kind: 'add', table: name, column: c.name, sql: `ALTER TABLE ${tq(name)} ADD ${td === 'postgres' || td === 'sqlite' || td === 'mysql' ? 'COLUMN ' : ''}${tq(c.name)} ${type}${def != null ? ` DEFAULT ${def}` : ''}${c.notNull && def != null ? ' NOT NULL' : ''}`, checked: true });
      } else if (!dtSameType(type, tc.type)) {
        const sql = td === 'postgres' ? `ALTER TABLE ${tq(name)} ALTER COLUMN ${tq(c.name)} TYPE ${type} USING ${tq(c.name)}::${type}` : td === 'mysql' ? `ALTER TABLE ${tq(name)} MODIFY COLUMN ${tq(c.name)} ${type}` : td === 'mssql' ? `ALTER TABLE ${tq(name)} ALTER COLUMN ${tq(c.name)} ${type}` : td === 'oracle' ? `ALTER TABLE ${tq(name)} MODIFY (${tq(c.name)} ${type})` : null;
        items.push({ kind: 'type', table: name, column: c.name, from: tc.type, to: type, sql, checked: !!sql, note: sql ? '' : 'SQLite can\'t change a column type (rebuild the table in the Table Designer)' });
      }
    }
    for (const tc of t.columns) if (!s.columns.some((c) => c.name.toLowerCase() === tc.name.toLowerCase())) items.push({ kind: 'dropcol', table: name, column: tc.name, sql: `ALTER TABLE ${tq(name)} DROP COLUMN ${tq(tc.name)}`, checked: false });
  }
  for (const t of tt) if (!find(st, dtBaseName(t))) items.push({ kind: 'drop', table: dtBaseName(t), sql: `DROP TABLE ${tq(dtBaseName(t))}`, checked: false });
  return items;
}
const DT_KIND = { create: 'Create table', add: 'Add column', type: 'Change type', dropcol: 'Drop column', drop: 'Drop table' };
async function dtSyncDialog() {
  if (!DBX.current || !DBX.schema) return status('Open the source database in the Database Explorer first');
  const targets = dbxSaved().filter((c) => c !== DBX.current && !['mongo', 'redis'].includes(dbxKind(c)));
  if (!targets.length) return status('Add the target database to the Database Explorer first');
  const body = h('div', { class: 'dt' },
    h('div', { class: 'dt-row' }, h('span', {}, `Make `), h('select', { id: 'dsTarget' }, ...targets.map((c) => h('option', { value: c }, dbxLabel(c)))), h('span', {}, ` like ${dbxLabel(DBX.current)} `), h('button', { id: 'dsCompare' }, 'Compare')),
    h('table', { class: 'var-table ds-table' }, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Change'), h('th', {}, 'Object'), h('th', {}, 'Details'))), h('tbody', { id: 'dsBody' })),
    h('b', {}, 'Script'), h('textarea', { id: 'dsScript', class: 'ds-script', spellcheck: false }),
    h('div', { id: 'dsMsg', class: 'dlg-desc' }));
  const dlg = makeDialog({ title: 'Structure Synchronization', cls: 'dt-dlg', body, buttons: [{ label: 'Run on the target', primary: true, id: 'dsRun', onClick: () => dtSyncRun() }, 'spacer', { label: 'Close', onClick: (close) => close() }] });
  $('#dsCompare').onclick = () => dtSyncCompare();
  await dtSyncCompare();
  return dlg;
}
async function dtSyncCompare() {
  const target = $('#dsTarget').value;
  $('#dsMsg').textContent = 'Comparing...';
  const ts = await api.db.schema(target);
  if (ts.error) { $('#dsMsg').textContent = ts.error; return null; }
  const items = dtDiff(DBX.schema, dtDialectOf(DBX.current), ts, dtDialectOf(target));
  DT.sync = { target, items };
  const tb = $('#dsBody');
  tb.innerHTML = '';
  items.forEach((it, i) => {
    const cb = h('input', { type: 'checkbox', checked: it.checked, disabled: !it.sql, 'data-i': i, class: 'ds-check' });
    cb.onchange = () => { it.checked = cb.checked; dtSyncScript(); };
    tb.appendChild(h('tr', { 'data-kind': it.kind }, h('td', {}, cb), h('td', { class: /drop/.test(it.kind) ? 'ds-danger' : '' }, DT_KIND[it.kind]), h('td', {}, it.column ? `${it.table}.${it.column}` : it.table), h('td', { class: 'dlg-desc' }, it.kind === 'type' ? `${it.from} → ${it.to}${it.note ? ` — ${it.note}` : ''}` : '')));
  });
  if (!items.length) tb.appendChild(h('tr', {}, h('td', { colspan: 4, class: 'dlg-desc' }, 'The target has the same tables and columns')));
  dtSyncScript();
  $('#dsMsg').textContent = `${items.length} difference(s)`;
  return items;
}
function dtSyncScript() { $('#dsScript').value = DT.sync.items.filter((x) => x.checked && x.sql).map((x) => `${x.sql};`).join('\n\n'); }
async function dtSyncRun() {
  const stmts = $('#dsScript').value.split(/;\s*\n\s*\n|;\s*$/).map((s) => s.trim().replace(/;$/, '')).filter(Boolean);
  if (!stmts.length) { $('#dsMsg').textContent = 'Nothing to run'; return null; }
  if (stmts.some((s) => /^DROP\b|DROP COLUMN/i.test(s)) && !confirm('The script drops tables or columns in the target. Run it?')) return null;
  let n = 0;
  for (const s of stmts) {
    const r = await api.db.query(DT.sync.target, s, 1);
    if (r.error) { $('#dsMsg').textContent = `✗ ${r.error} — in: ${s.split('\n')[0]} (${n} statement(s) ran before it)`; return { error: r.error, ran: n }; }
    n++;
  }
  $('#dsMsg').textContent = `✓ ${n} statement(s) ran on the target`;
  await dtSyncCompare();
  $('#dsMsg').textContent = `✓ ${n} statement(s) ran on the target · now ${DT.sync.items.length} difference(s)`;
  return { ok: true, ran: n };
}
const DT = { sync: null };
Object.assign(commands, { dbDataTransfer: () => dtTransferDialog(), dbStructureSync: () => dtSyncDialog() });
