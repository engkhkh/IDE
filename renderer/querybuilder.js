// Nova IDE - visual Query Builder (Phase 57), like SSMS's "Design Query in Editor" and Navicat's Query Builder: add
// tables to a diagram (joins from their foreign keys appear by themselves; drag a column onto another table's column
// for more; click a join line to make it INNER / LEFT / RIGHT / FULL or remove it), tick columns, and set aliases,
// sort, GROUP BY / aggregates and filters in the criteria grid; the SQL (per dialect: quoting, TOP / LIMIT / FETCH,
// WHERE vs HAVING) is written as you go; Run shows the rows, and the SQL goes to the query window.
'use strict';

const QB = { m: null };
const QB_AGG = ['', 'Group By', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'COUNT DISTINCT'];

// model = { tables: [{ id, name, schema, alias, x, y, columns: [names] }], joins: [{ a: {t, col}, b: {t, col}, type }],
//           cols: [{ t, col, alias, out, sort: ''|'ASC'|'DESC', sortOrder, agg, filter, or }], distinct, top }
function qbQuote(d) { return d === 'mssql' ? (n) => `[${String(n).replace(/]/g, ']]')}]` : d === 'mysql' ? (n) => `\`${String(n).replace(/`/g, '``')}\`` : (n) => `"${String(n).replace(/"/g, '""')}"`; }
function qbSql(m, d) {
  const q = qbQuote(d);
  if (!m.tables.length) return '';
  const tref = (t) => `${t.schema && !(d === 'postgres' && t.schema === 'public') && !(d === 'mssql' && t.schema === 'dbo') && d !== 'sqlite' ? `${q(t.schema)}.` : ''}${q(t.name)}${t.alias && t.alias !== t.name ? ` ${d === 'oracle' ? '' : 'AS '}${q(t.alias)}` : ''}`;
  const tn = (id) => { const t = m.tables.find((x) => x.id === id); return t ? q(t.alias || t.name) : '?'; };
  const expr = (c) => (c.col === '*' ? `${tn(c.t)}.*` : `${tn(c.t)}.${q(c.col)}`);
  const aggExpr = (c) => (!c.agg || c.agg === 'Group By' ? expr(c) : c.agg === 'COUNT DISTINCT' ? `COUNT(DISTINCT ${expr(c)})` : `${c.agg}(${c.col === '*' && c.agg !== 'COUNT' ? expr({ ...c, col: '*' }) : expr(c)})`);
  const out = m.cols.filter((c) => c.out);
  const grouped = m.cols.some((c) => c.agg);
  const select = out.length ? out.map((c) => `${aggExpr(c)}${c.alias ? ` AS ${q(c.alias)}` : ''}`) : ['*'];
  // FROM with the joins, in the order tables were added (a table joined to one already placed)
  const placed = [m.tables[0].id];
  const lines = [`FROM ${tref(m.tables[0])}`];
  const pending = [...m.joins];
  let guard = 0;
  while (pending.length && guard++ < 100) {
    const i = pending.findIndex((j) => placed.includes(j.a.t) !== placed.includes(j.b.t) || (placed.includes(j.a.t) && placed.includes(j.b.t)));
    if (i < 0) break;
    const j = pending.splice(i, 1)[0];
    const [near, far] = placed.includes(j.a.t) ? [j.a, j.b] : [j.b, j.a];
    if (placed.includes(far.t)) { lines[lines.length - 1] += ` AND ${tn(near.t)}.${q(near.col)} = ${tn(far.t)}.${q(far.col)}`; continue; }
    // the same join type read from the side that is already in the query
    let type = j.type || 'INNER';
    if (near === j.b && type === 'LEFT') type = 'RIGHT'; else if (near === j.b && type === 'RIGHT') type = 'LEFT';
    const others = pending.filter((x) => (x.a.t === far.t && placed.includes(x.b.t)) || (x.b.t === far.t && placed.includes(x.a.t)));
    lines.push(`${type === 'INNER' ? 'INNER' : `${type} OUTER`} JOIN ${tref(m.tables.find((t) => t.id === far.t))} ON ${tn(near.t)}.${q(near.col)} = ${tn(far.t)}.${q(far.col)}${others.map((x) => { pending.splice(pending.indexOf(x), 1); return ` AND ${tn(x.a.t)}.${q(x.a.col)} = ${tn(x.b.t)}.${q(x.b.col)}`; }).join('')}`);
    placed.push(far.t);
  }
  // tables with no join: a cross product, as SSMS writes it
  for (const t of m.tables) if (!placed.includes(t.id)) { lines.push(`CROSS JOIN ${tref(t)}`); placed.push(t.id); }
  // filters: on aggregates → HAVING, else WHERE; "or" filters are OR-ed within their column, columns AND-ed
  const cond = (c, f) => { const v = String(f || '').trim(); if (!v) return null; const e = c.agg && c.agg !== 'Group By' ? aggExpr(c) : expr(c); return /^(=|<>|!=|<=|>=|<|>|like\b|not\b|in\b|is\b|between\b)/i.test(v) ? `${e} ${v}` : `${e} = ${v}`; };
  const where = [], having = [];
  for (const c of m.cols) {
    const parts = [cond(c, c.filter), cond(c, c.or)].filter(Boolean);
    if (!parts.length) continue;
    const s = parts.length > 1 ? `(${parts.join(' OR ')})` : parts[0];
    (c.agg && c.agg !== 'Group By' ? having : where).push(s);
  }
  const groupBy = grouped ? m.cols.filter((c) => (c.out || c.agg === 'Group By') && (!c.agg || c.agg === 'Group By') && c.col !== '*').map(expr) : [];
  const order = m.cols.filter((c) => c.sort).sort((a, b) => (a.sortOrder || 99) - (b.sortOrder || 99)).map((c) => `${c.alias && c.out ? q(c.alias) : aggExpr(c)} ${c.sort}`);
  const top = +m.top > 0 ? +m.top : 0;
  let sql = `SELECT ${m.distinct ? 'DISTINCT ' : ''}${top && d === 'mssql' ? `TOP (${top}) ` : ''}${select.join(',\n       ')}\n${lines.join('\n')}`;
  if (where.length) sql += `\nWHERE ${where.join('\n  AND ')}`;
  if (groupBy.length) sql += `\nGROUP BY ${[...new Set(groupBy)].join(', ')}`;
  if (having.length) sql += `\nHAVING ${having.join('\n   AND ')}`;
  if (order.length) sql += `\nORDER BY ${order.join(', ')}`;
  if (top && d !== 'mssql') sql += d === 'oracle' ? `\nFETCH FIRST ${top} ROWS ONLY` : `\nLIMIT ${top}`;
  return sql;
}
// a table object of the schema → a builder table (alias made unique when it is added twice)
function qbAddTable(m, o, x, y) {
  const base = o.table ? o.table.name : o.schema && o.name.includes('.') ? o.name.split('.').pop() : o.name;
  let alias = base, n = 2;
  while (m.tables.some((t) => (t.alias || t.name) === alias)) alias = `${base}${n++}`;
  const id = `t${(m.seq = (m.seq || 0) + 1)}`;
  const t = { id, name: base, schema: o.schema && o.schema !== base ? o.schema : null, alias: alias === base ? '' : alias, x: x != null ? x : 20 + (m.tables.length % 4) * 230, y: y != null ? y : 20 + Math.floor(m.tables.length / 4) * 220, columns: o.columns.map((c) => c.name), pk: o.columns.filter((c) => c.pk).map((c) => c.name), fks: o.foreignKeys || [] };
  // joins from foreign keys, both ways
  for (const other of m.tables) {
    for (const f of t.fks) if ((f.table.split('.').pop() === other.name) && other.columns.includes(f.to)) m.joins.push({ a: { t: other.id, col: f.to }, b: { t: id, col: f.from }, type: 'INNER', auto: true });
    for (const f of other.fks) if ((f.table.split('.').pop() === base) && t.columns.includes(f.to)) m.joins.push({ a: { t: id, col: f.to }, b: { t: other.id, col: f.from }, type: 'INNER', auto: true });
  }
  m.tables.push(t);
  return t;
}
function qbRemoveTable(m, id) {
  m.tables = m.tables.filter((t) => t.id !== id);
  m.joins = m.joins.filter((j) => j.a.t !== id && j.b.t !== id);
  m.cols = m.cols.filter((c) => c.t !== id);
}
function qbToggleColumn(m, tid, col, on) {
  const c = m.cols.find((x) => x.t === tid && x.col === col);
  if (on && !c) m.cols.push({ t: tid, col, alias: '', out: true, sort: '', sortOrder: 0, agg: '', filter: '', or: '' });
  else if (c && !on) { if (c.filter || c.sort || c.agg) c.out = false; else m.cols.splice(m.cols.indexOf(c), 1); }
  else if (c && on) c.out = true;
}

// ---------------- the view ----------------
async function qbOpen() {
  if (!DBX.current || !DBX.schema) { status('Open a database in the Database Explorer first'); return null; }
  const d = tdDialect(DBX.current);
  if (['mongo', 'redis'].includes(d)) { status('The Query Builder is for SQL databases'); return null; }
  QB.m = { tables: [], joins: [], cols: [], distinct: false, top: 0, d, conn: DBX.current };
  const objs = (DBX.schema.objects || []).filter((o) => o.type === 'table' || o.type === 'view');
  const body = h('div', { class: 'qb' },
    h('div', { class: 'qb-top' },
      h('div', { class: 'qb-list' }, h('input', { id: 'qbFind', class: 'dlg-input', placeholder: 'Tables and views (double-click or drag)', spellcheck: false }),
        h('div', { id: 'qbTables', class: 'qb-tables' }, ...objs.map((o) => h('div', { class: 'qb-titem', draggable: 'true', 'data-name': o.name, title: `${o.type} ${o.name}` }, `${o.type === 'view' ? '👁' : '▦'} ${o.name}`)))),
      h('div', { id: 'qbCanvas', class: 'qb-canvas' }, (() => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.id = 'qbLines'; s.setAttribute('class', 'qb-lines'); return s; })())),
    h('div', { class: 'qb-opts' }, h('label', {}, h('input', { type: 'checkbox', id: 'qbDistinct' }), ' DISTINCT'), h('label', {}, ' Top ', h('input', { type: 'number', id: 'qbTop', min: 0, value: 0, class: 'qb-num' }), ' rows (0 = all)'), h('span', { class: 'tb-spacer' }), h('span', { class: 'dlg-desc' }, 'Drag a column onto another table\'s column to join them; click a join line to change it.')),
    h('div', { class: 'qb-grid-wrap' }, h('table', { class: 'var-table qb-grid' }, h('thead', {}, h('tr', {}, ...['Column', 'Alias', 'Table', 'Output', 'Sort Type', 'Sort Order', 'Group By', 'Filter', 'Or...', ''].map((x) => h('th', {}, x)))), h('tbody', { id: 'qbGrid' }))),
    h('textarea', { id: 'qbSql', class: 'qb-sql', spellcheck: false, readonly: true }),
    h('div', { id: 'qbMsg', class: 'dlg-desc' }),
    h('div', { class: 'qb-result' }, h('table', { id: 'qbResult', class: 'var-table' })));
  const dlg = makeDialog({ title: `Query Builder — ${dbxLabel(DBX.current)}`, cls: 'qb-dlg', body, buttons: [
    { label: '▶ Run', id: 'qbRun', onClick: () => qbRun() },
    { label: 'Copy SQL', onClick: () => navigator.clipboard.writeText(qbSql(QB.m, QB.m.d)).catch(() => {}) },
    'spacer',
    { label: 'Open in a Query Window', primary: true, id: 'qbToQuery', onClick: (close) => { const sql = qbSql(QB.m, QB.m.d); close(); if (typeof dbxNewQuery === 'function') dbxNewQuery(`${sql};`, 'Query Builder'); else dbxSetQuery(sql); } },
    { label: 'Close', onClick: (close) => close() }] });
  $('#qbFind').oninput = (e) => { const v = e.target.value.toLowerCase(); $$('#qbTables .qb-titem').forEach((x) => x.classList.toggle('hidden', !x.dataset.name.toLowerCase().includes(v))); };
  $$('#qbTables .qb-titem').forEach((el) => {
    el.ondblclick = () => qbAdd(el.dataset.name);
    el.ondragstart = (e) => e.dataTransfer.setData('text/x-qb-table', el.dataset.name);
  });
  const cv = $('#qbCanvas');
  cv.ondragover = (e) => { if (e.dataTransfer.types.includes('text/x-qb-table')) e.preventDefault(); };
  cv.ondrop = (e) => { const n = e.dataTransfer.getData('text/x-qb-table'); if (!n) return; e.preventDefault(); const r = cv.getBoundingClientRect(); qbAdd(n, e.clientX - r.left + cv.scrollLeft, e.clientY - r.top + cv.scrollTop); };
  $('#qbDistinct').onchange = (e) => { QB.m.distinct = e.target.checked; qbRenderSql(); };
  $('#qbTop').oninput = (e) => { QB.m.top = +e.target.value || 0; qbRenderSql(); };
  qbRender();
  return dlg;
}
function qbAdd(name, x, y) {
  const o = (DBX.schema.objects || []).find((t) => t.name === name);
  if (!o) return null;
  const t = qbAddTable(QB.m, o, x, y);
  qbRender();
  return t;
}
function qbRender() {
  const m = QB.m;
  const cv = $('#qbCanvas');
  if (!cv) return;
  $$('#qbCanvas .qb-box').forEach((b) => b.remove());
  for (const t of m.tables) {
    const box = h('div', { class: 'qb-box', 'data-t': t.id, style: `left:${t.x}px;top:${t.y}px` },
      h('div', { class: 'qb-box-head' }, h('span', {}, `${t.name}${t.alias ? ` (${t.alias})` : ''}`), h('span', { class: 'tb-spacer' }), h('button', { class: 'qb-x', title: 'Remove the table' }, '✕')),
      h('div', { class: 'qb-box-cols' }, ...['*', ...t.columns].map((c) => {
        const sel = m.cols.some((x) => x.t === t.id && x.col === c && x.out);
        const row = h('label', { class: 'qb-col', 'data-col': c, draggable: c !== '*' ? 'true' : 'false' }, h('input', { type: 'checkbox', checked: sel }), ` ${c === '*' ? '* (All Columns)' : `${t.pk.includes(c) ? '🔑 ' : t.fks.some((f) => f.from === c) ? '🔗 ' : ''}${c}`}`);
        row.querySelector('input').onchange = (e) => { qbToggleColumn(m, t.id, c, e.target.checked); qbRenderGrid(); qbRenderSql(); };
        row.ondragstart = (e) => { e.stopPropagation(); e.dataTransfer.setData('text/x-qb-col', JSON.stringify({ t: t.id, col: c })); };
        row.ondragover = (e) => { if (e.dataTransfer.types.includes('text/x-qb-col')) e.preventDefault(); };
        row.ondrop = (e) => { const s = e.dataTransfer.getData('text/x-qb-col'); if (!s) return; e.preventDefault(); e.stopPropagation(); const a = JSON.parse(s); if (a.t !== t.id && c !== '*') { m.joins.push({ a, b: { t: t.id, col: c }, type: 'INNER' }); qbRender(); } };
        return row;
      })));
    box.querySelector('.qb-x').onclick = () => { qbRemoveTable(m, t.id); qbRender(); };
    // move by the header
    box.querySelector('.qb-box-head').onmousedown = (e) => {
      if (e.target.closest('button')) return;
      const sx = e.clientX, sy = e.clientY, ox = t.x, oy = t.y;
      const mv = (ev) => { t.x = Math.max(0, ox + ev.clientX - sx); t.y = Math.max(0, oy + ev.clientY - sy); box.style.left = `${t.x}px`; box.style.top = `${t.y}px`; qbRenderLines(); };
      const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    };
    cv.appendChild(box);
  }
  qbRenderLines();
  qbRenderGrid();
  qbRenderSql();
}
function qbColPoint(tid, col, side) {
  const box = $(`#qbCanvas .qb-box[data-t="${tid}"]`);
  const row = box && box.querySelector(`.qb-col[data-col="${CSS.escape(col)}"]`);
  if (!box || !row) return null;
  const t = QB.m.tables.find((x) => x.id === tid);
  const y = t.y + row.offsetTop + row.offsetHeight / 2 - box.querySelector('.qb-box-cols').scrollTop;
  return { x: side === 'r' ? t.x + box.offsetWidth : t.x, y: Math.max(t.y + 12, Math.min(t.y + box.offsetHeight - 6, y)) };
}
function qbRenderLines() {
  const svg = $('#qbLines');
  if (!svg) return;
  const cv = $('#qbCanvas');
  svg.setAttribute('width', cv.scrollWidth); svg.setAttribute('height', cv.scrollHeight);
  svg.innerHTML = '';
  const ns = 'http://www.w3.org/2000/svg';
  QB.m.joins.forEach((j, i) => {
    const ta = QB.m.tables.find((t) => t.id === j.a.t), tb = QB.m.tables.find((t) => t.id === j.b.t);
    if (!ta || !tb) return;
    const aRight = ta.x < tb.x;
    const p1 = qbColPoint(j.a.t, j.a.col, aRight ? 'r' : 'l'), p2 = qbColPoint(j.b.t, j.b.col, aRight ? 'l' : 'r');
    if (!p1 || !p2) return;
    const g = document.createElementNS(ns, 'g');
    g.setAttribute('class', 'qb-join');
    g.dataset.join = String(i);
    const path = document.createElementNS(ns, 'path');
    const mx = (p1.x + p2.x) / 2;
    path.setAttribute('d', `M${p1.x},${p1.y} C${mx},${p1.y} ${mx},${p2.y} ${p2.x},${p2.y}`);
    const hit = path.cloneNode();
    hit.setAttribute('class', 'qb-hit');
    const label = document.createElementNS(ns, 'text');
    label.setAttribute('x', mx); label.setAttribute('y', (p1.y + p2.y) / 2 - 4);
    label.textContent = { INNER: '⋈', LEFT: '⟕', RIGHT: '⟖', FULL: '⟗' }[j.type] || '⋈';
    g.append(hit, path, label);
    g.onclick = (e) => {
      e.stopPropagation();
      popup(e.clientX, e.clientY, [
        ...[['INNER', `Inner join: only matching rows`], ['LEFT', `All rows from ${ta.alias || ta.name}`], ['RIGHT', `All rows from ${tb.alias || tb.name}`], ['FULL', 'All rows from both']].map(([ty, l]) => ({ label: `${j.type === ty ? '● ' : ''}${l}`, run: () => { j.type = ty; qbRender(); } })),
        '-', { label: 'Remove Join', run: () => { QB.m.joins.splice(i, 1); qbRender(); } }]);
    };
    svg.appendChild(g);
  });
}
function qbRenderGrid() {
  const tb = $('#qbGrid');
  if (!tb) return;
  tb.innerHTML = '';
  const m = QB.m;
  m.cols.forEach((c, i) => {
    const t = m.tables.find((x) => x.id === c.t);
    const inp = (key, ph, w) => { const e = h('input', { class: 'qb-in', value: c[key] || '', placeholder: ph || '', spellcheck: false, style: w ? `width:${w}px` : '' }); e.oninput = () => { c[key] = e.value; qbRenderSql(); }; e.onkeydown = (ev) => ev.stopPropagation(); return e; };
    const sel = (key, opts) => { const e = h('select', { class: 'qb-sel' }, ...opts.map((o) => h('option', { value: o }, o || '(none)'))); e.value = c[key] || ''; e.onchange = () => { c[key] = e.value; if (key === 'sort' && c.sort && !c.sortOrder) c.sortOrder = Math.max(0, ...m.cols.map((x) => x.sortOrder || 0)) + 1; if (key === 'sort' && !c.sort) c.sortOrder = 0; qbRenderGrid(); qbRenderSql(); }; return e; };
    const out = h('input', { type: 'checkbox', checked: c.out });
    out.onchange = () => { c.out = out.checked; qbRender(); };
    const order = h('input', { type: 'number', class: 'qb-num', min: 0, value: c.sortOrder || '', disabled: !c.sort });
    order.oninput = () => { c.sortOrder = +order.value || 0; qbRenderSql(); };
    const del = h('button', { title: 'Remove the row' }, '✕');
    del.onclick = () => { m.cols.splice(i, 1); qbRender(); };
    tb.appendChild(h('tr', { 'data-i': i }, h('td', {}, c.col), h('td', {}, inp('alias', 'alias', 90)), h('td', {}, t ? t.alias || t.name : '?'), h('td', { class: 'qb-c' }, out), h('td', {}, sel('sort', ['', 'ASC', 'DESC'])), h('td', {}, order), h('td', {}, sel('agg', QB_AGG)), h('td', {}, inp('filter', "e.g. > 100, LIKE 'A%'", 150)), h('td', {}, inp('or', '', 110)), h('td', {}, del)));
  });
  if (!m.cols.length) tb.appendChild(h('tr', {}, h('td', { colspan: 10, class: 'dlg-desc' }, m.tables.length ? 'Tick columns in the tables above' : 'Double-click a table on the left (or drag it into the diagram)')));
}
function qbRenderSql() {
  const sql = qbSql(QB.m, QB.m.d);
  const ta = $('#qbSql');
  if (ta) ta.value = sql;
  if ($('#qbToQuery')) $('#qbToQuery').disabled = !sql;
  if ($('#qbRun')) $('#qbRun').disabled = !sql;
  return sql;
}
async function qbRun() {
  const sql = qbSql(QB.m, QB.m.d);
  if (!sql) return null;
  $('#qbMsg').textContent = 'Running...';
  const r = await api.db.query(QB.m.conn, sql, 200);
  const g = $('#qbResult');
  g.innerHTML = '';
  if (r.error) { $('#qbMsg').textContent = `Error: ${r.error}`; return r; }
  const set = r.results && r.results[0];
  if (!set) { $('#qbMsg').textContent = 'No rows'; return r; }
  g.append(h('thead', {}, h('tr', {}, ...set.columns.map((c) => h('th', {}, c)))), h('tbody', {}, ...set.rows.map((row) => h('tr', {}, ...row.map((v) => h('td', { class: v == null ? 'td-null' : '' }, v == null ? 'NULL' : String(v)))))));
  $('#qbMsg').textContent = `${set.rows.length}${set.more ? '+' : ''} row(s) · ${r.ms != null ? `${r.ms} ms` : ''}`;
  return r;
}
commands.dbQueryBuilder = () => qbOpen();
window.QB = QB;
