// Nova IDE - Jupyter notebooks (.ipynb, nbformat 4) like VS Code: code and Markdown cells, run a cell (Shift+Enter run
// and next, Ctrl+Enter run, Alt+Enter run and insert), Run All, Interrupt, Restart, Clear Outputs; outputs = text,
// errors with tracebacks, rich results (HTML tables such as pandas, images, matplotlib figures). One Python kernel per
// notebook (main/notebook.js), the folder's .venv when there is one. The notebook stays the tab's document (Ctrl+S saves
// the .ipynb with its outputs; "View JSON" shows the file).
'use strict';

const NB = { tab: null, nb: null, editors: [], queue: [], busy: null, syncing: false, kernels: new Map() }; // kernels: tab path -> info
const nbIs = (tab) => tab && /\.ipynb$/i.test(tab.path);
const nbUid = () => Math.random().toString(36).slice(2, 10);
const nbSrc = (s) => (Array.isArray(s) ? s.join('') : String(s || ''));
const nbLines = (s) => { const t = String(s); if (!t) return []; const parts = t.split('\n'); return parts.map((l, i) => (i < parts.length - 1 ? `${l}\n` : l)).filter((l, i) => l !== '' || i < parts.length - 1); };
const nbAnsi = (s) => String(s || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

function nbParse(text) {
  let j;
  try { j = text && text.trim() ? JSON.parse(text) : null; } catch (e) { return { error: `Not valid notebook JSON: ${e.message} (use View JSON to fix it)` }; }
  if (!j) j = { cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 };
  if (!Array.isArray(j.cells)) return { error: 'Not a notebook (no "cells")' };
  j.metadata = j.metadata || {};
  j.metadata.kernelspec = j.metadata.kernelspec || { display_name: 'Python 3', language: 'python', name: 'python3' };
  j.metadata.language_info = j.metadata.language_info || { name: 'python' };
  j.nbformat = j.nbformat || 4; j.nbformat_minor = Math.max(j.nbformat_minor || 0, 5);
  for (const c of j.cells) { if (!c.id) c.id = nbUid(); c.metadata = c.metadata || {}; if (c.cell_type === 'code') { c.outputs = c.outputs || []; if (!('execution_count' in c)) c.execution_count = null; } }
  if (!j.cells.length) j.cells.push({ cell_type: 'code', id: nbUid(), metadata: {}, source: [], outputs: [], execution_count: null });
  return { nb: j };
}
function nbSerialize(nb) {
  const cells = nb.cells.map((c) => {
    const out = { cell_type: c.cell_type, id: c.id, metadata: c.metadata || {}, source: nbLines(nbSrc(c.source)) };
    if (c.cell_type === 'code') { out.execution_count = c.execution_count ?? null; out.outputs = c.outputs || []; }
    if (c.attachments) out.attachments = c.attachments;
    return out;
  });
  return `${JSON.stringify({ ...nb, cells }, null, 1)}\n`;
}
// outputs in nbformat shape from kernel messages
function nbOutputOf(m) {
  if (m.type === 'stream') return { output_type: 'stream', name: m.name, text: nbLines(m.text) };
  if (m.type === 'display') {
    const data = {};
    for (const [k, v] of Object.entries(m.data || {})) data[k] = /^(image\/png|image\/jpeg)$/.test(k) ? v : nbLines(v);
    return m.result ? { output_type: 'execute_result', execution_count: null, data, metadata: {} } : { output_type: 'display_data', data, metadata: {} };
  }
  if (m.type === 'error') return { output_type: 'error', ename: m.ename, evalue: m.evalue, traceback: m.traceback || [] };
  return null;
}
// consecutive stream chunks of the same stream are merged (as Jupyter shows them)
function nbAddOutput(cell, o) {
  const last = cell.outputs[cell.outputs.length - 1];
  if (o.output_type === 'stream' && last && last.output_type === 'stream' && last.name === o.name) last.text = nbLines(nbSrc(last.text) + nbSrc(o.text));
  else cell.outputs.push(o);
}

// ---------------- the document ----------------
function nbSync() {
  if (!NB.tab || !NB.nb) return;
  const text = nbSerialize(NB.nb);
  const m = NB.tab.model;
  if (m.getValue() === text) return;
  NB.syncing = true;
  m.pushEditOperations([], [{ range: m.getFullModelRange(), text }], () => null);
  NB.syncing = false;
}
let nbSyncTimer = null;
const nbSyncSoon = () => { clearTimeout(nbSyncTimer); nbSyncTimer = setTimeout(nbSync, 250); };

// ---------------- the view ----------------
function nbView() {
  let v = $('#nbView');
  if (v) return v;
  v = h('section', { id: 'nbView', class: 'resx-view nb-view hidden' },
    h('div', { class: 'err-bar nb-bar' },
      h('b', { id: 'nbTitle' }),
      h('button', { id: 'nbRunAll', title: 'Run All' }, '▶▶ Run All'),
      h('button', { id: 'nbInterrupt', title: 'Interrupt the kernel' }, '■ Interrupt'),
      h('button', { id: 'nbRestart', title: 'Restart the kernel (variables are lost)' }, '⟲ Restart'),
      h('button', { id: 'nbClear', title: 'Clear All Outputs' }, '⌫ Clear Outputs'),
      h('button', { id: 'nbAddCode', title: 'Add a code cell at the end' }, '＋ Code'),
      h('button', { id: 'nbAddMd', title: 'Add a Markdown cell at the end' }, '＋ Markdown'),
      h('span', { class: 'tb-spacer' }),
      h('span', { id: 'nbKernel', class: 'dlg-desc' }, 'Python (not started)'),
      h('button', { id: 'nbJson', title: 'View the .ipynb file as JSON' }, '{ } View JSON')),
    h('div', { class: 'nb-scroll', id: 'nbCells' }));
  $('#resxView').after(v);
  $('#nbRunAll').onclick = () => nbRunAll();
  $('#nbInterrupt').onclick = () => nbInterrupt();
  $('#nbRestart').onclick = () => nbRestart();
  $('#nbClear').onclick = () => { for (const c of NB.nb.cells) if (c.cell_type === 'code') { c.outputs = []; c.execution_count = null; } nbRender(); nbSync(); };
  $('#nbAddCode').onclick = () => nbInsert(NB.nb.cells.length, 'code');
  $('#nbAddMd').onclick = () => nbInsert(NB.nb.cells.length, 'markdown');
  $('#nbJson').onclick = () => { if (NB.tab) { nbSync(); NB.tab.nbCode = true; nbHide(); editor.focus(); nbBackButton(true); } };
  return v;
}
function nbBackButton(show) {
  let b = $('#nbBack');
  if (!b) { b = h('span', { id: 'nbBack', class: 'clickable hidden', title: 'Back to the notebook' }, '📓 Notebook'); $('#xlBackToGrid').after(b); b.onclick = () => { const t = state.active; if (nbIs(t)) { t.nbCode = false; nbBackButton(false); nbShow(t); } }; }
  b.classList.toggle('hidden', !show);
}
function nbDisposeEditors() { for (const e of NB.editors) { try { e.dispose(); } catch { /* gone */ } } NB.editors = []; }
function nbKernelLabel() {
  const k = NB.tab && NB.kernels.get(NB.tab.path);
  $('#nbKernel').textContent = k ? `Python ${k.python || ''} · ${NB.busy ? 'busy' : 'idle'}` : 'Python (not started: runs on the first cell)';
  $('#nbKernel').title = k ? k.executable || '' : '';
}
function nbOutputsEl(cell) {
  const box = h('div', { class: 'nb-outputs' });
  for (const o of cell.outputs || []) {
    if (o.output_type === 'stream') box.appendChild(h('pre', { class: `nb-out nb-${o.name}` }, nbAnsi(nbSrc(o.text))));
    else if (o.output_type === 'error') box.appendChild(h('pre', { class: 'nb-out nb-error' }, nbAnsi((o.traceback || []).join('')) || `${o.ename}: ${o.evalue}`));
    else if (o.data) {
      const d = o.data;
      if (d['image/png'] || d['image/jpeg']) box.appendChild(h('img', { class: 'nb-img', src: `data:${d['image/png'] ? 'image/png' : 'image/jpeg'};base64,${nbSrc(d['image/png'] || d['image/jpeg']).replace(/\s/g, '')}` }));
      else if (d['text/html']) {
        // HTML (pandas tables...) in a sandbox without scripts
        const f = h('iframe', { class: 'nb-html', sandbox: 'allow-same-origin' });
        f.srcdoc = `<style>body{font:12px sans-serif;margin:0;color:#ddd;background:transparent}table{border-collapse:collapse}td,th{border:1px solid #555;padding:2px 6px;text-align:right}th{background:#333}</style>${nbSrc(d['text/html'])}`;
        f.onload = () => { try { f.style.height = `${f.contentDocument.body.scrollHeight + 8}px`; } catch { /* sandbox */ } };
        box.appendChild(f);
      } else if (d['image/svg+xml']) { const img = h('img', { class: 'nb-img' }); img.src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(nbSrc(d['image/svg+xml']))))}`; box.appendChild(img); }
      else if (d['text/markdown']) { const m = h('div', { class: 'nb-md md-body' }); m.innerHTML = mdRender(nbSrc(d['text/markdown'])); box.appendChild(m); }
      else box.appendChild(h('pre', { class: 'nb-out' }, nbAnsi(nbSrc(d['text/plain']))));
    }
  }
  return box;
}
function nbFit(ed, host) {
  const n = Math.max(1, ed.getModel().getLineCount());
  host.style.height = `${Math.min(600, n * 19 + 12)}px`;
  ed.layout();
}
function nbCellEl(cell, i) {
  const el = h('div', { class: `nb-cell nb-${cell.cell_type}${NB.busy === cell.id ? ' nb-running' : ''}`, 'data-cell': cell.id, 'data-i': i });
  const gutter = h('div', { class: 'nb-gutter' });
  const tools = h('div', { class: 'nb-tools' });
  const mk = (label, title, fn) => { const b = h('button', { title }, label); b.onclick = (e) => { e.stopPropagation(); fn(); }; tools.appendChild(b); return b; };
  if (cell.cell_type === 'code') {
    const run = h('button', { class: 'nb-run', title: 'Run Cell (Ctrl+Enter)' }, NB.busy === cell.id ? '◌' : NB.queue.includes(cell.id) ? '…' : '▶');
    run.onclick = () => nbRun([cell.id]);
    gutter.append(run, h('div', { class: 'nb-count' }, NB.busy === cell.id ? '[*]' : `[${cell.execution_count ?? ' '}]`));
  } else gutter.appendChild(h('div', { class: 'nb-count' }, 'M↓'));
  mk('↑', 'Move Up', () => nbMove(i, -1));
  mk('↓', 'Move Down', () => nbMove(i, 1));
  mk(cell.cell_type === 'code' ? 'M↓' : '{ }', cell.cell_type === 'code' ? 'Change to Markdown' : 'Change to Code', () => { cell.cell_type = cell.cell_type === 'code' ? 'markdown' : 'code'; if (cell.cell_type === 'code') { cell.outputs = []; cell.execution_count = null; } else { delete cell.outputs; delete cell.execution_count; } nbRender(); nbSync(); });
  mk('＋', 'Insert a code cell below', () => nbInsert(i + 1, 'code'));
  mk('🗑', 'Delete Cell', () => { NB.nb.cells.splice(i, 1); if (!NB.nb.cells.length) NB.nb.cells.push({ cell_type: 'code', id: nbUid(), metadata: {}, source: [], outputs: [], execution_count: null }); nbRender(); nbSync(); });
  const body = h('div', { class: 'nb-body' });
  const editing = cell.cell_type === 'code' || cell._edit || !nbSrc(cell.source).trim();
  if (editing) {
    const host = h('div', { class: 'nb-editor' });
    body.appendChild(host);
    requestAnimationFrame(() => {
      if (!host.isConnected) return;
      const ed = monaco.editor.create(host, { value: nbSrc(cell.source), language: cell.cell_type === 'code' ? 'python' : 'markdown', minimap: { enabled: false }, scrollBeyondLastLine: false, lineNumbers: 'off', glyphMargin: false, folding: false, lineDecorationsWidth: 6, renderLineHighlight: 'none', overviewRulerLanes: 0, scrollbar: { alwaysConsumeMouseWheel: false, vertical: 'hidden' }, fontSize: (state.settings && state.settings.fontSize) || 13, theme: (state.settings && /light/.test(state.settings.theme || '')) ? 'vs' : 'vs-dark', automaticLayout: false, wordWrap: cell.cell_type === 'markdown' ? 'on' : 'off', tabSize: 4 });
      NB.editors.push(ed);
      el._editor = ed;
      nbFit(ed, host);
      ed.onDidChangeModelContent(() => { cell.source = ed.getValue(); nbFit(ed, host); nbSyncSoon(); });
      ed.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.Enter, () => nbRunAndAdvance(cell, 'next'));
      ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => nbRunAndAdvance(cell, 'stay'));
      ed.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.Enter, () => nbRunAndAdvance(cell, 'insert'));
      ed.onDidFocusEditorText(() => { NB.focused = cell.id; for (const c of $$('.nb-cell.nb-focus')) c.classList.remove('nb-focus'); el.classList.add('nb-focus'); });
      if (cell.cell_type === 'markdown') ed.onDidBlurEditorText(() => { if (cell._edit && nbSrc(cell.source).trim()) { cell._edit = false; nbRender(); } });
      if (NB.focusNext === cell.id) { NB.focusNext = null; ed.focus(); }
    });
  } else {
    const md = h('div', { class: 'nb-md md-body', title: 'Double-click to edit' });
    md.innerHTML = mdRender(nbSrc(cell.source));
    md.ondblclick = () => { cell._edit = true; NB.focusNext = cell.id; nbRender(); };
    body.appendChild(md);
  }
  if (cell.cell_type === 'code') body.appendChild(nbOutputsEl(cell));
  el.append(gutter, body, tools);
  return el;
}
function nbRender() {
  if (!NB.nb) return;
  const host = $('#nbCells');
  const top = host.scrollTop;
  nbDisposeEditors();
  host.innerHTML = '';
  if (NB.error) { host.appendChild(h('div', { class: 'np-err' }, NB.error)); return; }
  NB.nb.cells.forEach((c, i) => host.appendChild(nbCellEl(c, i)));
  host.scrollTop = top;
  nbKernelLabel();
}
// only this cell's outputs and gutter (keeps the editors and the caret where they are)
function nbRenderCell(cell) {
  const el = $(`#nbCells .nb-cell[data-cell="${cell.id}"]`);
  if (!el) return;
  const old = el.querySelector('.nb-outputs');
  if (old) old.replaceWith(nbOutputsEl(cell));
  const run = el.querySelector('.nb-run');
  if (run) run.textContent = NB.busy === cell.id ? '◌' : NB.queue.includes(cell.id) ? '…' : '▶';
  const cnt = el.querySelector('.nb-count');
  if (cnt && cell.cell_type === 'code') cnt.textContent = NB.busy === cell.id ? '[*]' : `[${cell.execution_count ?? ' '}]`;
  el.classList.toggle('nb-running', NB.busy === cell.id);
}
function nbInsert(at, type, focus = true) {
  const c = type === 'code' ? { cell_type: 'code', id: nbUid(), metadata: {}, source: [], outputs: [], execution_count: null } : { cell_type: 'markdown', id: nbUid(), metadata: {}, source: [], _edit: true };
  NB.nb.cells.splice(at, 0, c);
  if (focus) NB.focusNext = c.id;
  nbRender();
  nbSync();
  return c;
}
function nbMove(i, d) {
  const j = i + d;
  if (j < 0 || j >= NB.nb.cells.length) return;
  const [c] = NB.nb.cells.splice(i, 1);
  NB.nb.cells.splice(j, 0, c);
  nbRender();
  nbSync();
}

// ---------------- running ----------------
async function nbEnsureKernel() {
  const tab = NB.tab;
  if (NB.kernels.has(tab.path)) return true;
  $('#nbKernel').textContent = 'Starting the Python kernel...';
  const r = await api.notebook.start(tab.path, dirName(tab.path), state.settings.pythonPath || '');
  if (r.error) { $('#nbKernel').textContent = `Kernel: ${r.error}`; log(`Notebook kernel: ${r.error}\n`, 'stderr'); return false; }
  NB.kernels.set(tab.path, { python: r.python, executable: r.executable });
  nbKernelLabel();
  return true;
}
async function nbRun(ids) {
  if (!NB.tab) return;
  for (const id of ids) if (!NB.queue.includes(id) && NB.busy !== id) NB.queue.push(id);
  for (const id of ids) { const c = NB.nb.cells.find((x) => x.id === id); if (c) nbRenderCell(c); }
  if (NB.busy) return;
  if (!(await nbEnsureKernel())) { NB.queue = []; nbRender(); return; }
  nbNext();
}
function nbNext() {
  const id = NB.queue.shift();
  if (!id) { NB.busy = null; nbKernelLabel(); nbSync(); bus.emit('notebookIdle', NB.tab && NB.tab.path); return; }
  const cell = NB.nb.cells.find((c) => c.id === id && c.cell_type === 'code');
  if (!cell) { nbNext(); return; }
  cell.outputs = [];
  NB.busy = id;
  NB.busyTab = NB.tab.path;
  nbRenderCell(cell);
  nbKernelLabel();
  api.notebook.exec(NB.tab.path, id, nbSrc(cell.source)).then((r) => { if (r && r.error) { nbAddOutput(cell, { output_type: 'error', ename: 'Kernel', evalue: r.error, traceback: [r.error] }); NB.busy = null; nbRenderCell(cell); nbNext(); } });
}
api.on('notebook:out', (m) => {
  if (m.type === 'exit') {
    NB.kernels.delete(m.key);
    if (NB.busyTab === m.key && NB.busy) { const c = NB.nb && NB.nb.cells.find((x) => x.id === NB.busy); if (c) { nbAddOutput(c, { output_type: 'error', ename: 'Kernel', evalue: 'died', traceback: ['The kernel died. Run the cell again to restart it.'] }); NB.busy = null; NB.queue = []; nbRenderCell(c); } }
    if (NB.tab && NB.tab.path === m.key) nbKernelLabel();
    return;
  }
  if (!NB.nb || !NB.tab || NB.tab.path !== m.key) return;
  const cell = NB.nb.cells.find((c) => c.id === m.id);
  if (!cell) return;
  if (m.type === 'done') {
    cell.execution_count = m.count;
    for (const o of cell.outputs) if (o.output_type === 'execute_result') o.execution_count = m.count;
    NB.busy = null;
    nbRenderCell(cell);
    nbSyncSoon();
    nbNext();
    return;
  }
  const o = nbOutputOf(m);
  if (o) { nbAddOutput(cell, o); nbRenderCell(cell); }
});
function nbRunAndAdvance(cell, how) {
  if (cell.cell_type === 'markdown') { cell._edit = false; nbRender(); nbSync(); } else nbRun([cell.id]);
  const i = NB.nb.cells.indexOf(cell);
  if (how === 'insert' || (how === 'next' && i === NB.nb.cells.length - 1)) nbInsert(i + 1, 'code');
  else if (how === 'next') { const next = NB.nb.cells[i + 1]; const el = $(`#nbCells .nb-cell[data-cell="${next.id}"]`); if (el && el._editor) el._editor.focus(); else { NB.focusNext = next.id; } }
}
function nbRunAll() { nbRun(NB.nb.cells.filter((c) => c.cell_type === 'code').map((c) => c.id)); }
async function nbInterrupt() {
  if (!NB.tab) return;
  NB.queue = [];
  const r = await api.notebook.interrupt(NB.tab.path);
  if (r.restarted) { NB.kernels.delete(NB.tab.path); NB.busy = null; nbRender(); }
}
async function nbRestart() {
  if (!NB.tab) return;
  NB.queue = []; NB.busy = null;
  await api.notebook.stop(NB.tab.path);
  NB.kernels.delete(NB.tab.path);
  await nbEnsureKernel();
  nbRender();
  status('Kernel restarted');
}

function nbShow(tab) {
  nbView();
  if (NB.tab !== tab) {
    NB.tab = tab;
    const p = nbParse(tab.model.getValue());
    NB.error = p.error || null;
    NB.nb = p.nb || null;
    NB.queue = []; if (NB.busyTab !== tab.path) NB.busy = null;
  }
  $('#nbView').classList.remove('hidden');
  $('#nbTitle').textContent = baseName(tab.path);
  nbRender();
}
function nbHide() { $('#nbView') && $('#nbView').classList.add('hidden'); nbDisposeEditors(); NB.tab = null; NB.nb = null; }

const nbActivate = activate;
activate = function (tab) { // eslint-disable-line no-func-assign
  nbActivate(tab);
  if (nbIs(tab) && tab.nbCode !== true) nbShow(tab); else nbHide();
  nbBackButton(nbIs(tab) && tab.nbCode === true);
};
bus.on('tabOpened', (tab) => {
  if (!nbIs(tab)) return;
  // the JSON edited by hand (View JSON) or reloaded from disk: read it again
  tab.model.onDidChangeContent(() => { if (!NB.syncing && NB.tab === tab) { const p = nbParse(tab.model.getValue()); if (p.nb) { NB.nb = p.nb; NB.error = null; nbRender(); } } });
});
// closing the notebook stops its kernel
const nbCloseTab = closeTab;
closeTab = function (tab, ...rest) { // eslint-disable-line no-func-assign
  const t = tab || state.active;
  const r = nbCloseTab.call(this, tab, ...rest);
  Promise.resolve(r).then(() => { if (t && nbIs(t) && !state.tabs.includes(t)) { api.notebook.stop(t.path); NB.kernels.delete(t.path); if (NB.tab === t) nbHide(); } });
  return r;
};

async function nbNew() {
  if (!state.root) return status('Open a folder first');
  let n = 1, file;
  do file = `${state.root}${sep()}Untitled${n > 1 ? `-${n}` : ''}.ipynb`; while (await api.exists(file) && ++n < 200);
  const nb = { cells: [{ cell_type: 'markdown', id: nbUid(), metadata: {}, source: ['# New notebook'] }, { cell_type: 'code', id: nbUid(), metadata: {}, source: ['print("Hello from Nova")'], outputs: [], execution_count: null }], metadata: { kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' }, language_info: { name: 'python' } }, nbformat: 4, nbformat_minor: 5 };
  await api.writeFile(file, nbSerialize(nb));
  await openFile(file);
  return file;
}
Object.assign(commands, {
  newNotebook: () => nbNew(),
  notebookRunAll: () => NB.nb && nbRunAll(),
  notebookRestart: () => NB.nb && nbRestart(),
  notebookInterrupt: () => NB.nb && nbInterrupt(),
  notebookClearOutputs: () => NB.nb && $('#nbClear').click()
});
