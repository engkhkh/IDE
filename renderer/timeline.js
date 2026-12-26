// Nova IDE - VS Code's Timeline (bottom panel "Timeline"): the active file's Git commits (following renames) and its
// Local History saves on one time line; click an entry to compare that version with the file; Restore a version.
// Also Emmet in HTML / CSS-like editors (the emmet-monaco-es package): type "ul>li.item*3" and press Tab.
'use strict';

const TLN = { path: null, items: [] };
const tlnAgo = (at) => { const s = Math.round((Date.now() - at) / 1000); return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };

function tlnPanel() {
  if ($('#panel-timeline')) return;
  const tab = h('button', { 'data-panel': 'timeline', id: 'tlnTab' }, 'Timeline');
  $('[data-panel="history"]').after(tab);
  tab.onclick = () => { showPanel('timeline'); tlnShow(); };
  const panel = h('div', { id: 'panel-timeline', class: 'panel dbg-panel' },
    h('div', { class: 'err-bar' }, h('b', { id: 'tlnTitle' }, 'Timeline'), h('label', {}, h('input', { type: 'checkbox', id: 'tlnGit', checked: true }), ' Git commits'), h('label', {}, h('input', { type: 'checkbox', id: 'tlnLocal', checked: true }), ' Local History'), h('button', { id: 'tlnRefresh', title: 'Refresh' }, '⟳')),
    h('div', { class: 'lc-scroll' }, h('table', { class: 'var-table tl-table' }, h('tbody', { id: 'tlnBody' }))));
  $('#panel-history').after(panel);
  $('#tlnGit').onchange = () => tlnRender();
  $('#tlnLocal').onchange = () => tlnRender();
  $('#tlnRefresh').onclick = () => tlnShow(TLN.path);
}
async function tlnShow(path = state.active && state.active.path) {
  tlnPanel();
  if (!path) { $('#tlnTitle').textContent = 'Timeline — open a file'; $('#tlnBody').innerHTML = ''; return []; }
  TLN.path = path;
  const [commits, saves] = await Promise.all([
    state.root && gitState.status && gitState.status.repo !== false ? api.git.fileLog(state.root, path).catch(() => []) : Promise.resolve([]),
    api.history.list(path).catch(() => [])
  ]);
  if (TLN.path !== path) return TLN.items;
  TLN.items = [
    ...commits.map((c) => ({ kind: 'git', at: c.at, title: c.subject, detail: `${c.author} · ${c.hash.slice(0, 7)}`, c })),
    ...saves.map((v) => ({ kind: 'local', at: v.at, title: v.label || 'File Saved', detail: `${v.size.toLocaleString()} bytes`, v }))
  ].sort((a, b) => b.at - a.at);
  tlnRender();
  return TLN.items;
}
function tlnRender() {
  $('#tlnTitle').textContent = `Timeline — ${baseName(TLN.path || '')}`;
  const body = $('#tlnBody');
  body.innerHTML = '';
  const list = TLN.items.filter((x) => (x.kind === 'git' ? $('#tlnGit').checked : $('#tlnLocal').checked));
  for (const it of list) {
    const cmp = h('button', {}, 'Compare');
    cmp.onclick = (e) => { e.stopPropagation(); tlnCompare(it); };
    const rs = h('button', {}, 'Restore');
    rs.onclick = (e) => { e.stopPropagation(); tlnRestore(it); };
    const tr = h('tr', { class: `tl-${it.kind}`, 'data-kind': it.kind }, h('td', { class: 'tl-icon' }, it.kind === 'git' ? '◉' : '💾'), h('td', {}, h('b', {}, it.title)), h('td', { class: 'dlg-desc' }, it.detail), h('td', { title: new Date(it.at).toLocaleString() }, tlnAgo(it.at)), h('td', { class: 'lh-actions' }, cmp, rs));
    tr.onclick = () => tlnCompare(it);
    body.appendChild(tr);
  }
  if (!list.length) body.appendChild(h('tr', {}, h('td', { colspan: 5, class: 'dlg-desc' }, 'No history for this file yet (commits that changed it, or saves kept by Local History).')));
}
async function tlnText(it) { return it.kind === 'git' ? api.git.show(state.root, `${state.root}${sep()}${it.c.path.split('/').join(sep())}`, it.c.hash) : api.history.read(TLN.path, it.v.id); }
async function tlnCompare(it) {
  const path = TLN.path;
  const seq = (TLN.seq = (TLN.seq || 0) + 1);
  const old = await tlnText(it);
  if (seq !== TLN.seq) return null; // a later click won
  closeDiff();
  const tab = findTab(path);
  const modified = tab ? tab.model : monacoRef.editor.createModel(await api.readFile(path).catch(() => ''), langFor(path));
  const original = monacoRef.editor.createModel(old, langFor(path));
  const diffEditor = monacoRef.editor.createDiffEditor($('#diffEditor'), { automaticLayout: true, readOnly: !tab, originalEditable: false, renderSideBySide: !gitState.inline, fontSize: state.settings.fontSize, minimap: { enabled: false } });
  diffEditor.setModel({ original, modified });
  gitState.diff = { diffEditor, originalModel: original, modifiedModel: modified, ownsModel: !tab, path };
  $('#diffTitle').textContent = `${baseName(path)}  —  ${it.kind === 'git' ? `${it.c.hash.slice(0, 7)} ${it.title}` : `Local History ${new Date(it.at).toLocaleString()}`} ↔ current`;
  $('#diffView').classList.remove('hidden');
  return diffEditor;
}
async function tlnRestore(it) {
  const text = await tlnText(it);
  closeDiff();
  let tab = findTab(TLN.path);
  if (!tab) { await openFile(TLN.path); tab = findTab(TLN.path); }
  tab.model.pushStackElement();
  tab.model.pushEditOperations([], [{ range: tab.model.getFullModelRange(), text }], () => null);
  tab.model.pushStackElement();
  activate(tab);
  status(`Restored the version from ${tlnAgo(it.at)} (not saved yet; Ctrl+Z undoes it)`);
}
// follow the active editor while the panel is open
const tlnActivate = activate;
activate = function (tab) { // eslint-disable-line no-func-assign
  const r = tlnActivate(tab);
  if ($('#panel-timeline') && $('#panel-timeline').classList.contains('active') && tab && tab.path !== TLN.path) tlnShow(tab.path);
  return r;
};
bus.on('saved', (tab) => { if (tab && tab.path === TLN.path && $('#panel-timeline') && $('#panel-timeline').classList.contains('active')) setTimeout(() => tlnShow(TLN.path), 300); });

// ---------------- Emmet ----------------
function tlnEmmet() {
  if (typeof emmetMonaco === 'undefined' || TLN.emmet) return;
  if (state.settings.emmet === false) return;
  try {
    TLN.emmet = [emmetMonaco.emmetHTML(monaco, ['html', 'php', 'razor', 'handlebars', 'xml']), emmetMonaco.emmetCSS(monaco, ['css', 'scss', 'less'])];
    if (state.settings.emmetJsx) TLN.emmet.push(emmetMonaco.emmetJSX(monaco, ['javascript', 'typescript']));
  } catch (e) { log(`Emmet: ${e.message}\n`, 'stderr'); }
}
bus.on('ready', () => { tlnPanel(); tlnEmmet(); });

Object.assign(commands, { showTimeline: () => { tlnPanel(); showPanel('timeline'); return tlnShow(); } });
