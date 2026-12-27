// Nova IDE - table data editor like Navicat's / DBeaver's (Phase 56): "Open Table" shows a table's rows in a full
// view over the editor — pages (100 – 1000 rows, total count), sorting by a column header, a WHERE filter and
// "filter by this value", editing in place (type to start, Tab / Enter / arrows), new / duplicated / deleted rows,
// set NULL / default, paste from Excel (TSV) and copy back, a value panel for long text and JSON, a form view of one
// row, foreign keys (a list of the referenced values while editing, open the referenced row, rows that reference this
// one), every change highlighted until Save (one transaction) or Revert, Show SQL of the pending changes, and Export
// of the filtered rows as CSV, TSV, JSON, SQL INSERTs, Markdown, HTML or XML.
'use strict';

const TD = { stack: [], cur: null };
const TD_SIZES = [100, 200, 500, 1000];
const tdEsc = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tdIsBlob = (v) => v && typeof v === 'object' && 'blob' in v;
const tdText = (v) => (v === null ? 'NULL' : v === undefined ? '(default)' : tdIsBlob(v) ? `(blob, ${v.blob} bytes)` : String(v));

// ---------------- SQL for a page ----------------
function tdDialect(conn) {
  const k = dbxKind(conn);
  return k === 'mssql' ? 'mssql' : k === 'mysql' ? 'mysql' : k === 'oracle' ? 'oracle' : k === 'postgres' ? 'postgres' : k === 'sqlite' ? 'sqlite' : k;
}
function tdQuoteFor(d) {
  if (d === 'mssql') return (n) => `[${String(n).replace(/]/g, ']]')}]`;
  if (d === 'mysql') return (n) => `\`${String(n).replace(/`/g, '``')}\``;
  return (n) => `"${String(n).replace(/"/g, '""')}"`;
}
// a table object from the schema → { schema, name } and its quoted full name
function tdTableRef(o) {
  if (o.table) return { schema: o.schema ? o.table.schema : null, name: o.table.name };
  if (o.schema && o.name.includes('.')) return { schema: o.schema, name: o.name.split('.').pop() };
  return { schema: o.schema && o.schema !== o.name ? o.schema : null, name: o.name };
}
function tdFull(o, d) { const q = tdQuoteFor(d); const t = tdTableRef(o); return t.schema ? `${q(t.schema)}.${q(t.name)}` : q(t.name); }
function tdPageSql({ o, d, filter, sort, size, page }) {
  const q = tdQuoteFor(d);
  const where = filter && filter.trim() ? ` WHERE ${filter.trim()}` : '';
  const pkCols = o.columns.filter((c) => c.pk).map((c) => c.name);
  const order = sort ? ` ORDER BY ${q(sort.col)} ${sort.dir === 'desc' ? 'DESC' : 'ASC'}` : d === 'mssql' ? ` ORDER BY ${pkCols.length ? pkCols.map(q).join(', ') : '(SELECT NULL)'}` : '';
  const off = page * size;
  const paging = d === 'mssql' || d === 'oracle' ? ` OFFSET ${off} ROWS FETCH NEXT ${size} ROWS ONLY` : ` LIMIT ${size}${off ? ` OFFSET ${off}` : ''}`;
  return { rows: `SELECT * FROM ${tdFull(o, d)}${where}${order}${paging}`, count: `SELECT COUNT(*) AS n FROM ${tdFull(o, d)}${where}` };
}
// a value written into a filter or an INSERT
function tdLiteral(v, d) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return d === 'mssql' ? (v ? '1' : '0') : v ? 'TRUE' : 'FALSE';
  return `${d === 'mssql' && /[^\x00-\x7f]/.test(String(v)) ? 'N' : ''}'${String(v).replace(/'/g, "''")}'`;
}
// ---------------- export formats ----------------
function tdExport(fmt, cols, rows, { table = 'data', d = 'postgres' } = {}) {
  const csvCell = (v, sepc) => { const s = v == null ? '' : tdIsBlob(v) ? '' : String(v); return new RegExp(`[${sepc === '\t' ? '\\t' : ','}"\\r\\n]`).test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  if (fmt === 'csv' || fmt === 'tsv') { const s = fmt === 'csv' ? ',' : '\t'; return [cols.map((c) => csvCell(c, s)).join(s), ...rows.map((r) => r.map((v) => csvCell(v, s)).join(s))].join('\r\n') + '\r\n'; }
  if (fmt === 'json') return `${JSON.stringify(rows.map((r) => Object.fromEntries(cols.map((c, i) => [c, tdIsBlob(r[i]) ? null : r[i]]))), null, 2)}\n`;
  if (fmt === 'sql') { const q = tdQuoteFor(d); return rows.map((r) => `INSERT INTO ${table} (${cols.map(q).join(', ')}) VALUES (${r.map((v) => tdLiteral(tdIsBlob(v) ? null : v, d)).join(', ')});`).join('\n') + '\n'; }
  if (fmt === 'md') { const cell = (v) => (v == null ? '' : String(v)).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>'); return [`| ${cols.map(cell).join(' | ')} |`, `| ${cols.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n') + '\n'; }
  if (fmt === 'html') return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${tdEsc(table)}</title><style>table{border-collapse:collapse;font-family:sans-serif;font-size:13px}td,th{border:1px solid #ccc;padding:3px 6px}th{background:#eee}</style></head><body>\n<table>\n<tr>${cols.map((c) => `<th>${tdEsc(c)}</th>`).join('')}</tr>\n${rows.map((r) => `<tr>${r.map((v) => `<td>${v == null ? '<i>NULL</i>' : tdEsc(v)}</td>`).join('')}</tr>`).join('\n')}\n</table>\n</body></html>\n`;
  if (fmt === 'xml') { const tag = (c) => String(c).replace(/[^\w.-]/g, '_').replace(/^(\d)/, '_$1'); return `<?xml version="1.0" encoding="utf-8"?>\n<rows>\n${rows.map((r) => `  <row>${r.map((v, i) => (v == null ? `<${tag(cols[i])} null="true"/>` : `<${tag(cols[i])}>${tdEsc(v)}</${tag(cols[i])}>`)).join('')}</row>`).join('\n')}\n</rows>\n`; }
  throw new Error(`unknown format ${fmt}`);
}
// TSV from Excel / another grid → rows of strings
function tdParseTsv(text) {
  const rows = [];
  let row = [], cell = '', i = 0, quoted = false;
  const s = String(text).replace(/\r\n/g, '\n').replace(/\n$/, '');
  while (i < s.length) {
    const ch = s[i];
    if (quoted) { if (ch === '"' && s[i + 1] === '"') { cell += '"'; i += 2; continue; } if (ch === '"') { quoted = false; i++; continue; } cell += ch; i++; continue; }
    if (ch === '"' && cell === '') { quoted = true; i++; continue; }
    if (ch === '\t') { row.push(cell); cell = ''; i++; continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; continue; }
    cell += ch; i++;
  }
  row.push(cell); rows.push(row);
  return rows;
}

// ---------------- the view ----------------
function tdView() {
  let v = $('#tdView');
  if (v) return v;
  v = h('div', { id: 'tdView', class: 'td-view hidden', tabindex: '-1' },
    h('div', { class: 'td-top' },
      h('button', { id: 'tdBack', title: 'Back to the previous table' }, '←'),
      h('span', { id: 'tdTitle', class: 'td-title' }),
      h('span', { class: 'tb-spacer' }),
      h('button', { id: 'tdClose', title: 'Close (Esc)' }, '✕')),
    h('div', { class: 'td-bar' },
      h('button', { id: 'tdRefresh', title: 'Refresh (F5)' }, '⟳'),
      h('button', { id: 'tdAdd', title: 'Add a row (Ctrl+N / Insert)' }, '＋ Row'),
      h('button', { id: 'tdDup', title: 'Duplicate the row (Ctrl+D)' }, '⧉ Duplicate'),
      h('button', { id: 'tdDel', title: 'Delete the selected rows (Delete)' }, '✕ Delete'),
      h('span', { class: 'td-sep' }),
      h('button', { id: 'tdSave', class: 'primary', title: 'Save the changes in one transaction (Ctrl+S)' }, '💾 Save'),
      h('button', { id: 'tdRevert', title: 'Revert all changes' }, '↶ Revert'),
      h('button', { id: 'tdSql', title: 'The SQL Save will run' }, 'SQL'),
      h('span', { class: 'td-sep' }),
      h('span', { class: 'td-where' }, 'WHERE'),
      h('input', { id: 'tdFilter', class: 'dlg-input td-filter', spellcheck: false, placeholder: 'a filter, e.g. total > 100 AND status = \'paid\' (Enter)' }),
      h('button', { id: 'tdClearFilter', title: 'Clear the filter' }, '⌫'),
      h('span', { class: 'td-sep' }),
      h('button', { id: 'tdForm', title: 'Form view: one row at a time' }, '☰ Form'),
      h('button', { id: 'tdValueBtn', title: 'Value panel' }, '⊟ Value'),
      h('button', { id: 'tdExportBtn', title: 'Export the filtered rows' }, '⇩ Export ▾')),
    h('div', { class: 'td-main' },
      h('div', { id: 'tdGridWrap', class: 'td-grid-wrap' }, h('table', { id: 'tdGrid', class: 'td-grid' })),
      h('div', { id: 'tdFormView', class: 'td-form hidden' }),
      h('div', { id: 'tdValue', class: 'td-value hidden' },
        h('div', { class: 'td-value-head' }, h('b', { id: 'tdValueCol' }), h('span', { class: 'tb-spacer' }), h('button', { id: 'tdValueJson', title: 'Format as JSON' }, '{ }'), h('button', { id: 'tdValueNull', title: 'Set NULL' }, 'NULL'), h('button', { id: 'tdValueApply', title: 'Apply (Ctrl+Enter)' }, '✓')),
        h('textarea', { id: 'tdValueText', spellcheck: false }))),
    h('div', { class: 'td-foot' },
      h('span', { id: 'tdMsg', class: 'td-msg' }), h('span', { class: 'tb-spacer' }),
      h('select', { id: 'tdSize', title: 'Rows per page' }, ...TD_SIZES.map((n) => h('option', { value: n }, `${n} rows`))),
      h('button', { id: 'tdFirst', title: 'First page' }, '⏮'), h('button', { id: 'tdPrev', title: 'Previous page' }, '◀'),
      h('span', { id: 'tdPage', class: 'td-page' }),
      h('button', { id: 'tdNext', title: 'Next page' }, '▶'), h('button', { id: 'tdLast', title: 'Last page' }, '⏭')));
  ($('#editorArea') || document.body).appendChild(v);
  $('#tdClose').onclick = () => tdClose();
  $('#tdBack').onclick = () => tdBack();
  $('#tdRefresh').onclick = () => tdLoad();
  $('#tdAdd').onclick = () => tdAddRow();
  $('#tdDup').onclick = () => tdDuplicate();
  $('#tdDel').onclick = () => tdDeleteRows();
  $('#tdSave').onclick = () => tdSave();
  $('#tdRevert').onclick = () => tdRevert();
  $('#tdSql').onclick = () => tdShowSql();
  $('#tdFilter').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); tdSetFilter($('#tdFilter').value); } e.stopPropagation(); };
  $('#tdClearFilter').onclick = () => tdSetFilter('');
  $('#tdForm').onclick = () => { const T = TD.cur; T.form = !T.form; tdRender(); };
  $('#tdValueBtn').onclick = () => { const T = TD.cur; T.valuePanel = !T.valuePanel; tdRender(); };
  $('#tdExportBtn').onclick = (e) => { e.stopPropagation(); const r = e.target.getBoundingClientRect(); popup(r.left, r.bottom, [['csv', 'CSV'], ['tsv', 'TSV (Excel paste)'], ['json', 'JSON'], ['sql', 'SQL INSERT statements'], ['md', 'Markdown table'], ['html', 'HTML table'], ['xml', 'XML']].map(([f, l]) => ({ label: l, run: () => tdExportTo(f) }))); };
  $('#tdSize').onchange = (e) => { TD.cur.size = +e.target.value; TD.cur.page = 0; store('tdSize', TD.cur.size); tdLoad(); };
  $('#tdFirst').onclick = () => tdGo(0);
  $('#tdPrev').onclick = () => tdGo(TD.cur.page - 1);
  $('#tdNext').onclick = () => tdGo(TD.cur.page + 1);
  $('#tdLast').onclick = () => tdGo(Math.max(0, Math.ceil(TD.cur.total / TD.cur.size) - 1));
  $('#tdValueApply').onclick = () => tdValueApply();
  $('#tdValueNull').onclick = () => { const T = TD.cur; if (T.sel) tdSet(T.sel.r, T.sel.c, null); };
  $('#tdValueJson').onclick = () => { try { $('#tdValueText').value = JSON.stringify(JSON.parse($('#tdValueText').value), null, 2); } catch { status('The value is not JSON'); } };
  $('#tdValueText').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); tdValueApply(); } };
  v.addEventListener('keydown', tdKey);
  // clicks in the grid keep the keyboard in the view (menus and dialogs move the focus away)
  v.addEventListener('mousedown', (e) => { if (!e.target.closest('input, textarea, select')) setTimeout(() => { if (!document.activeElement || !document.activeElement.closest('#tdView input, #tdView textarea')) v.focus({ preventScroll: true }); }, 0); });
  popupFocusBack(v);
  v.addEventListener('copy', (e) => { if (e.target.closest('input, textarea')) return; const t = tdCopyText(); if (t) { e.clipboardData.setData('text/plain', t); e.preventDefault(); } });
  v.addEventListener('paste', (e) => { if (e.target.closest('input, textarea')) return; e.preventDefault(); tdPaste(e.clipboardData.getData('text/plain')); });
  return v;
}
const tdPendingCount = (T = TD.cur) => (T ? [...T.changes.values()].filter((m) => m.size).length + T.deleted.size + T.added.length : 0);
function tdConfirmDiscard(T = TD.cur) { const n = tdPendingCount(T); return !n || confirm(`Discard ${n} unsaved change(s) to ${T.o.name}?`); }

async function tdOpen(o, { conn = DBX.current, filter = '', push = false } = {}) {
  if (!o || !conn) return null;
  const d = tdDialect(conn);
  if (['mongo', 'redis'].includes(d)) { status('Open Table is for SQL databases (use the query window for MongoDB / Redis)'); return null; }
  if (TD.cur && !push && !tdConfirmDiscard()) return null;
  if (TD.cur && push) TD.stack.push(TD.cur);
  else TD.stack = [];
  TD.cur = { o, conn, d, filter, sort: null, size: +load('tdSize', 200) || 200, page: 0, total: 0, cols: [], rows: [], changes: new Map(), deleted: new Set(), added: [], sel: null, selRows: new Set(), anchor: null, form: false, valuePanel: false, fkCache: new Map() };
  const v = tdView();
  v.classList.remove('hidden');
  await tdLoad();
  v.focus();
  return TD.cur;
}
function tdClose() {
  if (!TD.cur || !tdConfirmDiscard()) return false;
  TD.cur = null; TD.stack = [];
  $('#tdView').classList.add('hidden');
  return true;
}
async function tdBack() {
  if (!TD.stack.length || !tdConfirmDiscard()) return;
  TD.cur = TD.stack.pop();
  await tdLoad();
}
async function tdLoad() {
  const T = TD.cur;
  if (!T) return;
  const sql = tdPageSql(T);
  $('#tdMsg').textContent = 'Loading...';
  $('#tdMsg').classList.remove('dbx-err');
  const t0 = Date.now();
  const [r, c] = await Promise.all([api.db.query(T.conn, sql.rows, T.size), api.db.query(T.conn, sql.count, 1)]);
  if (r.error || !r.results || !r.results.length) { $('#tdMsg').textContent = `Error: ${r.error || 'no result'}`; $('#tdMsg').classList.add('dbx-err'); T.rows = []; T.cols = T.o.columns.map((x) => x.name); tdRender(); return r; }
  const set = r.results[0];
  T.cols = set.columns; T.rows = set.rows;
  T.total = c.results && c.results[0] && c.results[0].rows[0] ? +c.results[0].rows[0][0] : set.rows.length;
  T.changes = new Map(); T.deleted = new Set(); T.added = []; T.selRows = new Set();
  if (!T.sel || T.sel.r >= T.rows.length) T.sel = T.rows.length ? { r: 0, c: 0 } : null;
  T.ms = Date.now() - t0;
  T.pk = T.o.columns.filter((x) => x.pk).map((x) => T.cols.indexOf(x.name));
  T.editable = T.pk.length > 0 && T.pk.every((i) => i >= 0);
  tdRender();
  return r;
}
async function tdGo(page) {
  const T = TD.cur;
  const last = Math.max(0, Math.ceil(T.total / T.size) - 1);
  page = Math.max(0, Math.min(last, page));
  if (page === T.page) return;
  if (!tdConfirmDiscard()) return;
  T.page = page;
  await tdLoad();
}
async function tdSetFilter(f) {
  const T = TD.cur;
  if (!tdConfirmDiscard()) { $('#tdFilter').value = T.filter; return; }
  T.filter = f; T.page = 0;
  $('#tdFilter').value = f;
  await tdLoad();
}
async function tdSort(col) {
  const T = TD.cur;
  if (!tdConfirmDiscard()) return;
  T.sort = !T.sort || T.sort.col !== col ? { col, dir: 'asc' } : T.sort.dir === 'asc' ? { col, dir: 'desc' } : null;
  T.page = 0;
  await tdLoad();
}
// a row key: a number for loaded rows, 'n<i>' for new ones
const tdRowVal = (T, r, c) => (typeof r === 'string' ? T.added[+r.slice(1)][c] : T.changes.get(r) && T.changes.get(r).has(c) ? T.changes.get(r).get(c) : T.rows[r][c]);
const tdColInfo = (T, ci) => T.o.columns.find((x) => x.name === T.cols[ci]) || {};
const tdFkOf = (T, ci) => (T.o.foreignKeys || []).find((f) => f.from === T.cols[ci]);
function tdAllRowKeys(T) { return [...T.rows.map((_, i) => i), ...T.added.map((_, i) => `n${i}`)]; }

function tdRender() {
  const T = TD.cur;
  if (!T) return;
  const ref = tdTableRef(T.o);
  $('#tdTitle').textContent = `▦ ${ref.schema ? `${ref.schema}.` : ''}${ref.name} — ${typeof dbxLabel === 'function' ? dbxLabel(T.conn) : T.conn}`;
  $('#tdBack').classList.toggle('hidden', !TD.stack.length);
  $('#tdFilter').value = T.filter;
  $('#tdSize').value = String(T.size);
  const pages = Math.max(1, Math.ceil(T.total / T.size));
  $('#tdPage').textContent = `${T.total ? T.page * T.size + 1 : 0}–${T.page * T.size + T.rows.length} of ${T.total} · page ${T.page + 1}/${pages}`;
  $('#tdFirst').disabled = $('#tdPrev').disabled = T.page === 0;
  $('#tdNext').disabled = $('#tdLast').disabled = T.page >= pages - 1;
  const n = tdPendingCount();
  $('#tdSave').disabled = !n; $('#tdRevert').disabled = !n; $('#tdSql').disabled = !n;
  $('#tdSave').textContent = n ? `💾 Save (${n})` : '💾 Save';
  ['tdAdd', 'tdDup', 'tdDel'].forEach((id) => { $(`#${id}`).disabled = !T.editable; });
  $('#tdForm').classList.toggle('active', T.form);
  $('#tdValueBtn').classList.toggle('active', T.valuePanel);
  if (!$('#tdMsg').classList.contains('dbx-err')) $('#tdMsg').textContent = !T.editable ? `${T.o.name} has no primary key: read-only` : n ? `${n} unsaved change(s) — Ctrl+S saves` : `${T.rows.length} row(s) · ${T.ms || 0} ms · double-click or type to edit`;
  $('#tdGridWrap').classList.toggle('hidden', T.form);
  $('#tdFormView').classList.toggle('hidden', !T.form);
  $('#tdValue').classList.toggle('hidden', !T.valuePanel);
  if (T.form) tdRenderForm(); else tdRenderGrid();
  tdRenderValue();
}
function tdRenderGrid() {
  const T = TD.cur;
  const g = $('#tdGrid');
  g.innerHTML = '';
  const head = h('tr', {}, h('th', { class: 'td-rownum' }, '#'));
  T.cols.forEach((c, ci) => {
    const info = tdColInfo(T, ci);
    const fk = tdFkOf(T, ci);
    const th = h('th', { 'data-col': ci, title: `${c} ${info.type || ''}${info.notNull ? ' NOT NULL' : ''}${info.default != null ? ` DEFAULT ${info.default}` : ''}${fk ? ` → ${fk.table}(${fk.to})` : ''}\nClick to sort` },
      h('span', { class: 'td-colname' }, `${info.pk ? '🔑 ' : fk ? '🔗 ' : ''}${c}${T.sort && T.sort.col === c ? (T.sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}`), h('span', { class: 'td-coltype' }, info.type || ''));
    th.onclick = () => tdSort(c);
    head.appendChild(th);
  });
  const tbody = h('tbody');
  const row = (r, idx) => {
    const isNew = typeof r === 'string';
    const del = !isNew && T.deleted.has(r);
    const ch = !isNew && T.changes.get(r);
    const tr = h('tr', { 'data-row': String(r), class: `${isNew ? 'td-new' : ''}${del ? ' td-del' : ''}${T.selRows.has(String(r)) ? ' td-selrow' : ''}` });
    const num = h('td', { class: 'td-rownum' }, isNew ? '＋' : del ? '✕' : String(T.page * T.size + idx + 1));
    num.onmousedown = (e) => { e.preventDefault(); tdSelectRow(String(r), e); };
    tr.appendChild(num);
    T.cols.forEach((_, ci) => {
      const v = tdRowVal(T, r, ci);
      const td = h('td', { 'data-col': ci, class: `${v === null || v === undefined || tdIsBlob(v) ? 'td-null' : ''}${ch && ch.has(ci) ? ' td-dirty' : ''}${T.sel && String(T.sel.r) === String(r) && T.sel.c === ci ? ' td-sel' : ''}` });
      const s = tdText(v);
      td.textContent = s.length > 300 ? `${s.slice(0, 300)}…` : s;
      td.onmousedown = (e) => { if (e.button !== 0) return; T.sel = { r: isNew ? r : +r, c: ci }; if (!e.shiftKey && !e.ctrlKey) T.selRows = new Set(); $$('#tdGrid td.td-sel').forEach((x) => x.classList.remove('td-sel')); td.classList.add('td-sel'); tdRenderValue(); };
      td.ondblclick = () => tdEdit(isNew ? r : +r, ci);
      td.oncontextmenu = (e) => { e.preventDefault(); T.sel = { r: isNew ? r : +r, c: ci }; tdRender(); tdCellMenu(e.clientX, e.clientY, isNew ? r : +r, ci); };
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  };
  T.rows.forEach((_, i) => row(i, i));
  T.added.forEach((_, i) => row(`n${i}`, T.rows.length + i));
  g.append(h('thead', {}, head), tbody);
}
function tdSelectRow(key, e) {
  const T = TD.cur;
  const keys = tdAllRowKeys(T).map(String);
  if (e && e.shiftKey && T.anchor != null) { const a = keys.indexOf(T.anchor), b = keys.indexOf(key); keys.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((k) => T.selRows.add(k)); }
  else if (e && (e.ctrlKey || e.metaKey)) { if (T.selRows.has(key)) T.selRows.delete(key); else T.selRows.add(key); T.anchor = key; }
  else { T.selRows = new Set([key]); T.anchor = key; }
  T.sel = { r: key.startsWith('n') ? key : +key, c: T.sel ? T.sel.c : 0 };
  tdRender();
}
function tdCellMenu(x, y, r, ci) {
  const T = TD.cur;
  const v = tdRowVal(T, r, ci);
  const col = T.cols[ci];
  const q = tdQuoteFor(T.d);
  const isNew = typeof r === 'string';
  const fk = tdFkOf(T, ci);
  const refs = tdReferencing(T);
  const cond = (op) => (v === null ? `${q(col)} IS ${op === '=' ? '' : 'NOT '}NULL` : `${q(col)} ${op} ${tdLiteral(v, T.d)}`);
  popup(x, y, [
    { label: 'Edit Cell (F2)', run: () => tdEdit(r, ci), disabled: !T.editable || tdIsBlob(v) },
    { label: 'Set to NULL', run: () => tdSet(r, ci, null), disabled: !T.editable },
    ...(isNew ? [{ label: 'Set to Default', run: () => tdSet(r, ci, undefined) }] : []),
    { label: 'Revert Row', run: () => tdRevertRow(r), disabled: isNew || !T.changes.get(r) },
    '-',
    { label: `Filter: ${cond('=')}`, run: () => tdSetFilter(T.filter ? `(${T.filter}) AND ${cond('=')}` : cond('=')), disabled: tdIsBlob(v) || isNew },
    { label: `Filter: ${v === null ? `${col} IS NOT NULL` : `${col} <> …`}`, run: () => tdSetFilter(T.filter ? `(${T.filter}) AND ${cond('<>')}` : cond('<>')), disabled: tdIsBlob(v) || isNew },
    { label: 'Clear Filter', run: () => tdSetFilter(''), disabled: !T.filter },
    '-',
    ...(fk ? [{ label: `Open Referenced Row (${fk.table})`, run: () => tdOpenReferenced(fk, v), disabled: v == null }] : []),
    ...refs.map((rf) => ({ label: `Rows in ${rf.table.name} referencing this (${rf.fk.from})`, run: () => tdOpenReferencing(rf, r), disabled: isNew })),
    ...(fk || refs.length ? ['-'] : []),
    { label: 'Copy (Ctrl+C)', run: () => navigator.clipboard.writeText(tdCopyText()).catch(() => {}) },
    { label: 'Copy Row as INSERT', run: () => navigator.clipboard.writeText(tdExport('sql', T.cols, [T.cols.map((_, c) => tdRowVal(T, r, c))], { table: tdFull(T.o, T.d), d: T.d }).trim()).catch(() => {}) },
    { label: 'Copy Column Name', run: () => navigator.clipboard.writeText(col).catch(() => {}) },
    '-',
    { label: 'Duplicate Row (Ctrl+D)', run: () => tdDuplicate(), disabled: !T.editable },
    { label: (!isNew && T.deleted.has(r)) ? 'Undo Delete Row' : 'Delete Row (Delete)', run: () => tdDeleteRows(), disabled: !T.editable }
  ]);
}
// other tables' foreign keys that point at this table
function tdReferencing(T) {
  const ref = tdTableRef(T.o);
  const names = [ref.name, ref.schema ? `${ref.schema}.${ref.name}` : null].filter(Boolean);
  const out = [];
  for (const t of (DBX.schema && DBX.schema.objects) || []) for (const fk of t.foreignKeys || []) if (names.includes(fk.table) && T.cols.includes(fk.to)) out.push({ table: t, fk });
  return out;
}
const tdFindTable = (name) => ((DBX.schema && DBX.schema.objects) || []).find((t) => t.name === name || `${t.schema}.${t.name}` === name || (t.table && t.table.name === name));
async function tdOpenReferenced(fk, v) {
  const t = tdFindTable(fk.table);
  if (!t) return status(`${fk.table} is not in the schema`);
  await tdOpen(t, { conn: TD.cur.conn, push: true, filter: `${tdQuoteFor(TD.cur.d)(fk.to)} = ${tdLiteral(v, TD.cur.d)}` });
}
async function tdOpenReferencing(rf, r) {
  const T = TD.cur;
  const v = tdRowVal(T, r, T.cols.indexOf(rf.fk.to));
  await tdOpen(rf.table, { conn: T.conn, push: true, filter: `${tdQuoteFor(T.d)(rf.fk.from)} = ${tdLiteral(v, T.d)}` });
}
// ---------------- editing ----------------
function tdSet(r, ci, v) {
  const T = TD.cur;
  if (!T.editable) return;
  if (typeof r === 'string') T.added[+r.slice(1)][ci] = v;
  else {
    const orig = T.rows[r][ci];
    const m = T.changes.get(r) || new Map();
    if ((v === null && orig === null) || (v != null && orig != null && String(v) === String(orig))) m.delete(ci); else m.set(ci, v);
    if (m.size) T.changes.set(r, m); else T.changes.delete(r);
  }
  tdRender();
}
async function tdFkValues(T, fk) {
  if (T.fkCache.has(fk.table)) return T.fkCache.get(fk.table);
  const t = tdFindTable(fk.table);
  if (!t) return [];
  const q = tdQuoteFor(T.d);
  const label = (t.columns.find((c) => c.name !== fk.to && /char|text|name/i.test(`${c.type} ${c.name}`)) || {}).name;
  const sql = `SELECT ${q(fk.to)}${label ? `, ${q(label)}` : ''} FROM ${tdFull(t, T.d)} ORDER BY ${q(fk.to)}${T.d === 'mssql' || T.d === 'oracle' ? ' OFFSET 0 ROWS FETCH NEXT 500 ROWS ONLY' : ' LIMIT 500'}`;
  const r = await api.db.query(T.conn, sql, 500);
  const vals = r.results && r.results[0] ? r.results[0].rows.map((x) => ({ v: x[0], label: x[1] })) : [];
  T.fkCache.set(fk.table, vals);
  return vals;
}
async function tdEdit(r, ci, initial) {
  const T = TD.cur;
  if (!T.editable || T.form) return;
  if (typeof r !== 'string' && T.deleted.has(r)) return;
  const cur = tdRowVal(T, r, ci);
  if (tdIsBlob(cur)) return status('Binary values can\'t be edited here');
  const s = cur == null ? '' : String(cur);
  if (s.length > 200 || /\n/.test(s)) { T.valuePanel = true; T.sel = { r, c: ci }; tdRender(); $('#tdValueText').focus(); return; }
  const td = $(`#tdGrid tr[data-row="${r}"] td[data-col="${ci}"]`);
  if (!td) return;
  const input = h('input', { class: 'td-input', spellcheck: false });
  input.value = initial != null ? initial : s;
  input.placeholder = cur === null ? 'NULL' : cur === undefined ? '(default)' : '';
  const fk = tdFkOf(T, ci);
  td.textContent = '';
  td.appendChild(input);
  if (fk) {
    const list = h('datalist', { id: 'tdFkList' });
    input.setAttribute('list', 'tdFkList');
    td.appendChild(list);
    tdFkValues(T, fk).then((vals) => { for (const x of vals) list.appendChild(h('option', { value: x.v == null ? '' : String(x.v) }, x.label != null ? String(x.label) : '')); });
  }
  input.focus();
  if (initial == null) input.select(); else input.setSelectionRange(input.value.length, input.value.length);
  let done = false;
  const finish = (save, dr = 0, dc = 0) => {
    if (done) return;
    done = true;
    if (save && !(input.value === '' && cur == null && initial == null)) tdSet(r, ci, input.value); else tdRender();
    if (dr || dc) tdMove(dr, dc, true);
    $('#tdView').focus();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true, 1, 0); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    else if (e.key === 'Tab') { e.preventDefault(); finish(true, 0, e.shiftKey ? -1 : 1); }
  });
  input.addEventListener('blur', () => setTimeout(() => finish(true), 0));
}
function tdMove(dr, dc, edit) {
  const T = TD.cur;
  if (!T.sel) return;
  const keys = tdAllRowKeys(T);
  let ri = keys.findIndex((k) => String(k) === String(T.sel.r)) + dr;
  let c = T.sel.c + dc;
  if (c >= T.cols.length) { c = 0; ri++; } else if (c < 0) { c = T.cols.length - 1; ri--; }
  ri = Math.max(0, Math.min(keys.length - 1, ri));
  T.sel = { r: keys[ri], c };
  tdRender();
  const td = $(`#tdGrid tr[data-row="${keys[ri]}"] td[data-col="${c}"]`);
  if (td) td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (edit && dc) tdEdit(keys[ri], c);
}
function tdAddRow(values) {
  const T = TD.cur;
  if (!T.editable) return;
  T.added.push(values || T.cols.map(() => undefined));
  const key = `n${T.added.length - 1}`;
  // an auto-numbered key (identity, serial, SQLite's INTEGER PRIMARY KEY) is left to the database
  const single = T.o.columns.filter((x) => x.pk).length === 1;
  const first = T.cols.findIndex((c, i) => { const info = tdColInfo(T, i); return !(info.pk && (info.default != null || /serial|identity|auto/i.test(`${info.type} ${info.default}`) || (single && /int/i.test(info.type || '')))); });
  T.sel = { r: key, c: Math.max(0, first) };
  tdRender();
  const tr = $(`#tdGrid tr[data-row="${key}"]`);
  if (tr) tr.scrollIntoView({ block: 'nearest' });
  if (!values && !T.form) tdEdit(key, T.sel.c);
  return key;
}
function tdDuplicate() {
  const T = TD.cur;
  if (!T.editable || !T.sel) return;
  const vals = T.cols.map((_, ci) => { const info = tdColInfo(T, ci); return info.pk && (info.default != null || /serial|identity|auto|int/i.test(info.type || '')) ? undefined : tdRowVal(T, T.sel.r, ci); });
  tdAddRow(vals.map((v) => (tdIsBlob(v) ? undefined : v)));
}
function tdDeleteRows() {
  const T = TD.cur;
  if (!T.editable) return;
  const keys = T.selRows.size ? [...T.selRows] : T.sel ? [String(T.sel.r)] : [];
  const allDeleted = keys.every((k) => k.startsWith('n') || T.deleted.has(+k));
  for (const k of keys.sort((a, b) => (b.startsWith('n') ? +b.slice(1) : -1) - (a.startsWith('n') ? +a.slice(1) : -1))) {
    if (k.startsWith('n')) T.added.splice(+k.slice(1), 1);
    else if (allDeleted) T.deleted.delete(+k); else T.deleted.add(+k);
  }
  T.selRows = new Set();
  if (T.sel && typeof T.sel.r === 'string' && +T.sel.r.slice(1) >= T.added.length) T.sel = T.rows.length ? { r: T.rows.length - 1, c: T.sel.c } : null;
  tdRender();
}
function tdRevertRow(r) { const T = TD.cur; T.changes.delete(r); T.deleted.delete(r); tdRender(); }
function tdRevert() { const T = TD.cur; T.changes = new Map(); T.deleted = new Set(); T.added = []; T.selRows = new Set(); if (T.sel && typeof T.sel.r === 'string') T.sel = T.rows.length ? { r: 0, c: 0 } : null; tdRender(); }
function tdOps(T = TD.cur) {
  const table = tdTableRef(T.o);
  const key = (r) => T.pk.map((ci) => [T.cols[ci], T.rows[r][ci]]);
  const ops = [];
  for (const r of [...T.deleted].sort((a, b) => a - b)) ops.push({ op: 'delete', table, key: key(r) });
  for (const [r, m] of T.changes) if (m.size && !T.deleted.has(r)) ops.push({ op: 'update', table, set: [...m].map(([ci, v]) => [T.cols[ci], v]), key: key(r) });
  for (const row of T.added) ops.push({ op: 'insert', table, values: row.map((v, ci) => [T.cols[ci], v]).filter(([, v]) => v !== undefined) });
  return ops;
}
async function tdSave() {
  const T = TD.cur;
  if (!tdPendingCount()) return null;
  const ops = tdOps();
  $('#tdMsg').textContent = 'Saving...';
  const r = await api.db.apply(T.conn, ops);
  if (r.error) { $('#tdMsg').textContent = `Error: ${r.error}`; $('#tdMsg').classList.add('dbx-err'); return r; }
  const c = { update: 0, insert: 0, delete: 0 };
  ops.forEach((x) => c[x.op]++);
  const what = [c.update && `${c.update} updated`, c.insert && `${c.insert} inserted`, c.delete && `${c.delete} deleted`].filter(Boolean).join(', ');
  await tdLoad();
  $('#tdMsg').textContent = `Saved: ${what}`;
  status(`${T.o.name}: ${what}`);
  if (typeof dbxLoad === 'function' && samePath(String(T.conn), String(DBX.current || ''))) dbxLoad();
  return { ...r, counts: c };
}
async function tdShowSql() {
  const T = TD.cur;
  const r = await api.db.preview(T.conn, tdOps());
  const body = h('div', {}, h('pre', { id: 'tdSqlText', class: 'td-sql' }, r.error ? `Error: ${r.error}` : r.sql));
  makeDialog({ title: `Pending changes to ${T.o.name}`, cls: 'dlg-wide', body, buttons: [{ label: 'Copy', onClick: () => navigator.clipboard.writeText(r.sql || '').catch(() => {}) }, { label: 'Open in a Query Window', onClick: (close) => { close(); if (typeof dbxNewQuery === 'function') dbxNewQuery(r.sql || '', `${T.o.name} changes`); } }, 'spacer', { label: 'Close', onClick: (close) => close() }] });
  return r;
}
// ---------------- value panel and form view ----------------
function tdRenderValue() {
  const T = TD.cur;
  if (!T || !T.valuePanel) return;
  const ta = $('#tdValueText');
  if (!T.sel || !T.cols.length) { $('#tdValueCol').textContent = ''; ta.value = ''; ta.disabled = true; return; }
  const v = tdRowVal(T, T.sel.r, T.sel.c);
  const info = tdColInfo(T, T.sel.c);
  $('#tdValueCol').textContent = `${T.cols[T.sel.c]} ${info.type || ''}`;
  if (document.activeElement !== ta) ta.value = v == null || tdIsBlob(v) ? '' : String(v);
  ta.placeholder = v === null ? 'NULL' : v === undefined ? '(default)' : '';
  ta.disabled = !T.editable || tdIsBlob(v);
}
function tdValueApply() { const T = TD.cur; if (T.sel) tdSet(T.sel.r, T.sel.c, $('#tdValueText').value); }
function tdRenderForm() {
  const T = TD.cur;
  const host = $('#tdFormView');
  host.innerHTML = '';
  if (!T.sel) { host.appendChild(h('div', { class: 'dlg-desc' }, 'No rows')); return; }
  const keys = tdAllRowKeys(T);
  const idx = keys.findIndex((k) => String(k) === String(T.sel.r));
  const nav = h('div', { class: 'td-form-nav' }, h('button', { id: 'tdFormPrev', disabled: idx <= 0 }, '◀'), h('span', {}, ` Record ${idx + 1} of ${keys.length} `), h('button', { id: 'tdFormNext', disabled: idx >= keys.length - 1 }, '▶'));
  host.appendChild(nav);
  nav.querySelector('#tdFormPrev').onclick = () => { T.sel = { r: keys[idx - 1], c: T.sel.c }; tdRender(); };
  nav.querySelector('#tdFormNext').onclick = () => { T.sel = { r: keys[idx + 1], c: T.sel.c }; tdRender(); };
  const r = T.sel.r;
  const isNew = typeof r === 'string';
  T.cols.forEach((c, ci) => {
    const v = tdRowVal(T, r, ci);
    const info = tdColInfo(T, ci);
    const long = v != null && (String(v).length > 80 || /\n/.test(String(v)));
    const input = h(long ? 'textarea' : 'input', { class: `td-form-input${!isNew && T.changes.get(r) && T.changes.get(r).has(ci) ? ' td-dirty' : ''}`, 'data-col': ci, spellcheck: false, ...(long ? { rows: 4 } : {}) });
    input.value = v == null || tdIsBlob(v) ? '' : String(v);
    input.placeholder = v === null ? 'NULL' : v === undefined ? '(default)' : '';
    input.disabled = !T.editable || tdIsBlob(v) || (!isNew && T.deleted.has(r));
    input.onkeydown = (e) => e.stopPropagation();
    input.onchange = () => tdSet(r, ci, input.value);
    host.appendChild(h('label', { class: 'td-form-row' }, h('span', { class: 'td-form-label', title: info.type || '' }, `${info.pk ? '🔑 ' : tdFkOf(T, ci) ? '🔗 ' : ''}${c}`), input, h('button', { class: 'td-form-null', title: 'Set NULL', disabled: input.disabled, onclick: () => tdSet(r, ci, null) }, 'NULL')));
  });
}
// ---------------- copy / paste / keys ----------------
function tdCopyText() {
  const T = TD.cur;
  if (!T) return '';
  if (T.selRows.size) {
    const keys = tdAllRowKeys(T).filter((k) => T.selRows.has(String(k)));
    return tdExport('tsv', T.cols, keys.map((k) => T.cols.map((_, c) => tdRowVal(T, k, c)))).replace(/^[^\n]*\n/, '');
  }
  if (!T.sel) return '';
  const v = tdRowVal(T, T.sel.r, T.sel.c);
  return v == null || tdIsBlob(v) ? '' : String(v);
}
// Excel / grid rows pasted at the selected cell: they overwrite cells, and add rows past the end
function tdPaste(text) {
  const T = TD.cur;
  if (!T || !T.editable || !T.sel || !text) return;
  const data = tdParseTsv(text);
  const keys = tdAllRowKeys(T);
  let ri = keys.findIndex((k) => String(k) === String(T.sel.r));
  let added = 0, set = 0;
  for (const line of data) {
    let key = keys[ri];
    if (key === undefined) { T.added.push(T.cols.map(() => undefined)); key = `n${T.added.length - 1}`; keys.push(key); added++; }
    line.forEach((cell, j) => {
      const ci = T.sel.c + j;
      if (ci >= T.cols.length) return;
      const v = cell === 'NULL' ? null : cell;
      if (typeof key === 'string') T.added[+key.slice(1)][ci] = v;
      else { const orig = T.rows[key][ci]; const m = T.changes.get(key) || new Map(); if ((v === null && orig === null) || (v != null && orig != null && String(v) === String(orig))) m.delete(ci); else m.set(ci, v); if (m.size) T.changes.set(key, m); else T.changes.delete(key); }
      set++;
    });
    ri++;
  }
  tdRender();
  status(`Pasted ${set} cell(s)${added ? `, ${added} new row(s)` : ''}`);
}
function tdKey(e) {
  const T = TD.cur;
  if (!T || e.target.closest('input, textarea, select')) return;
  const k = e.key;
  if (k === 'Escape') { e.preventDefault(); tdClose(); return; }
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); tdSave(); return; }
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'd') { e.preventDefault(); e.stopPropagation(); tdDuplicate(); return; }
  if (((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'n') || k === 'Insert') { e.preventDefault(); e.stopPropagation(); tdAddRow(); return; }
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'f') { e.preventDefault(); e.stopPropagation(); $('#tdFilter').focus(); return; }
  if (k === 'F5') { e.preventDefault(); e.stopPropagation(); if (tdConfirmDiscard()) tdLoad(); return; }
  if (T.form) return;
  if (k === 'ArrowDown') { e.preventDefault(); tdMove(1, 0); }
  else if (k === 'ArrowUp') { e.preventDefault(); tdMove(-1, 0); }
  else if (k === 'ArrowRight' || (k === 'Tab' && !e.shiftKey)) { e.preventDefault(); tdMove(0, 1); }
  else if (k === 'ArrowLeft' || (k === 'Tab' && e.shiftKey)) { e.preventDefault(); tdMove(0, -1); }
  else if (k === 'F2' || k === 'Enter') { e.preventDefault(); if (T.sel) tdEdit(T.sel.r, T.sel.c); }
  else if (k === 'Delete') { e.preventDefault(); tdDeleteRows(); }
  else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && T.sel) { e.preventDefault(); tdEdit(T.sel.r, T.sel.c, k); }
}
// ---------------- export ----------------
async function tdExportTo(fmt) {
  const T = TD.cur;
  const ext = { csv: 'csv', tsv: 'tsv', json: 'json', sql: 'sql', md: 'md', html: 'html', xml: 'xml' }[fmt];
  const name = tdTableRef(T.o).name;
  const file = await api.saveAsDialog(`${state.root || ''}${state.root ? sep() : ''}${name}.${ext}`);
  if (!file) return null;
  $('#tdMsg').textContent = 'Exporting...';
  const all = [];
  const size = 1000;
  let cols = T.cols;
  for (let page = 0; page < 1000; page++) {
    const sql = tdPageSql({ ...T, size, page });
    const r = await api.db.query(T.conn, sql.rows, size);
    if (r.error) { $('#tdMsg').textContent = `Error: ${r.error}`; return r; }
    const set = r.results[0];
    cols = set.columns;
    all.push(...set.rows);
    if (set.rows.length < size) break;
  }
  await api.writeFile(file, tdExport(fmt, cols, all, { table: tdFull(T.o, T.d), d: T.d }));
  $('#tdMsg').textContent = `Exported ${all.length} row(s) to ${file}`;
  status(`Exported ${all.length} row(s) of ${name}`);
  return { file, rows: all.length };
}

// after a context-menu item runs, the keyboard goes back to the view
function popupFocusBack(v) { const m = $('#ctxMenu'); if (m && !m.dataset.tdFocus) { m.dataset.tdFocus = '1'; m.addEventListener('click', () => { if (TD.cur && !v.classList.contains('hidden')) setTimeout(() => { if (!document.activeElement || !document.activeElement.closest('input, textarea, .modal')) v.focus({ preventScroll: true }); }, 0); }); } }
// ---------------- entry points ----------------
{
  const tdExtrasBase = dbxObjMenuExtras;
  dbxObjMenuExtras = function (o) { // eslint-disable-line no-func-assign
    const base = tdExtrasBase(o);
    if (!dbdIsSql() || !['table', 'view'].includes(o.type)) return base;
    return [{ label: 'Open Table (edit data)', run: () => tdOpen(o) }, ...base];
  };
}
// the menu's shortcuts act on the table view while it is open (Ctrl+S saves the rows, Ctrl+N adds one, Ctrl+F
// filters, F5 refreshes)
{
  const tdOpenNow = () => TD.cur && $('#tdView') && !$('#tdView').classList.contains('hidden');
  for (const [cmd, fn] of [['save', () => tdSave()], ['newFile', () => tdAddRow()], ['find', () => $('#tdFilter').focus()], ['debugStart', () => { if (tdConfirmDiscard()) tdLoad(); }]]) {
    const base = commands[cmd];
    commands[cmd] = (...a) => (tdOpenNow() ? fn() : base(...a));
  }
}
commands.dbOpenTable = async (name) => {
  const t = name ? tdFindTable(name) : null;
  if (!t) return status('Right-click a table in the Database Explorer ▸ Open Table');
  return tdOpen(t);
};
window.TD = TD;
