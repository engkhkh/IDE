// Nova IDE - Visual Studio's "New Solution Explorer View": a second (third, ...) Solution Explorer window rooted at a
// project or folder. Each view is a floating, movable, resizable window; its rows work like the main tree's (open
// files, context menus, expand / collapse — the expanded state is shared with the main tree) and it follows changes
// to the solution. Also: Run Code Analysis (Build menu, Alt+F11; project menu; Properties > Code Analysis).
'use strict';

const SEV = { views: [], n: 0 };

// ---------------- New Solution Explorer View ----------------
function sevOpen(scope) {
  if (!scope || !SOL.model) return status('Open a solution first');
  const id = ++SEV.n;
  const v = { id, scope, build: 0 };
  const title = h('span', { class: 'sev-title' }, `Solution Explorer (${id}) - ${sxLabel(scope)}`);
  const close = h('button', { class: 'sev-close', title: 'Close' }, '✕');
  const head = h('div', { class: 'sev-head', title: scope.path }, title, close);
  v.body = h('div', { class: 'sev-tree' });
  v.panel = h('div', { class: 'sev-panel', id: `sv${id}` }, head, v.body);
  const off = 30 * ((id - 1) % 6);
  // beside the main Solution Explorer (left or right of the editor, wherever it is docked), not over it
  const ex = $('#explorer') && $('#explorer').getBoundingClientRect();
  const right = ex && ex.width && ex.left > window.innerWidth / 2;
  const x = right ? ex.left - 380 - off : (ex && ex.width ? ex.right : 0) + 20 + off;
  Object.assign(v.panel.style, { left: `${Math.max(0, Math.min(window.innerWidth - 380, x))}px`, top: `${110 + off}px` });
  document.body.append(v.panel);
  close.onclick = () => sevClose(v);
  // move by the title bar
  head.onmousedown = (e) => {
    if (e.target === close) return;
    const sx = e.clientX - v.panel.offsetLeft;
    const sy = e.clientY - v.panel.offsetTop;
    const mv = (ev) => { v.panel.style.left = `${Math.max(0, ev.clientX - sx)}px`; v.panel.style.top = `${Math.max(0, ev.clientY - sy)}px`; };
    const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
    document.addEventListener('mousemove', mv);
    document.addEventListener('mouseup', up);
    e.preventDefault();
  };
  v.panel.addEventListener('mousedown', () => sevFront(v), true);
  SEV.views.push(v);
  sevFront(v);
  if (scope.type === 'project') state.expanded.add(`proj:${scope.path}`);
  else state.expanded.add(scope.path);
  sevRender(v);
  return v;
}
function sevFront(v) { let z = 60; for (const x of SEV.views) x.panel.style.zIndex = String(x === v ? 70 : z++); }
function sevClose(v) { v.panel.remove(); SEV.views = SEV.views.filter((x) => x !== v); }
// draws the view's root the way Scope to This does, without touching the main tree's scope
async function sevRender(v) {
  const b = ++v.build;
  const frag = document.createElement('div');
  const s = v.scope;
  let gone = '';
  if (!SOL.model) gone = 'No solution is open';
  else if (s.type === 'project') {
    const p = projectByPath(s.path);
    if (!p) gone = `${sxLabel(s)} is no longer in the solution`;
    else await renderProject(frag, p, 0);
  } else if (!((await api.ws.stat(s.path).catch(() => ({}))) || {}).exists) gone = `${sxLabel(s)} no longer exists`;
  else {
    const node = makeRow({ path: s.path, name: baseName(s.path), isDir: true }, 0);
    frag.append(node.row, node.kids);
    if (node.open) await expand(node, 0);
  }
  if (b !== v.build || !v.panel.isConnected) return;
  if (gone) { v.body.replaceChildren(h('div', { class: 'sev-empty' }, gone)); return; }
  const scroll = v.body.scrollTop;
  v.body.replaceChildren(...frag.childNodes);
  v.body.scrollTop = scroll;
}
// every full redraw of the main tree (add, rename, reload, a project expanded...) redraws the views; a folder
// expanded somewhere (treeRendered with its node, also from the views' own rows) does not
bus.on('treeRendered', (node) => { if (!node) for (const v of SEV.views) sevRender(v); });
bus.on('folder', () => { for (const v of [...SEV.views]) sevClose(v); });

// the selected project or folder (main tree or a view), or the solution's startup project
// (the row clicked last: after a redraw several rows can look selected — a project by its key, a folder by its path)
document.addEventListener('mousedown', (e) => { const r = e.target.closest && e.target.closest('.tree-row'); if (r && (r.closest('#tree') || r.closest('.sev-tree'))) SEV.last = r; }, true);
function sevSelectedScope() {
  const row = SEV.last || document.querySelector('.tree-row.selected');
  if (row) {
    const key = row.dataset.key || '';
    if (key.startsWith('proj:')) return { type: 'project', path: key.slice(5) };
    const chev = row.querySelector('.chev');
    if (row.dataset.path && chev && chev.textContent && !row.classList.contains('sol-row')) return { type: 'dir', path: row.dataset.path };
  }
  if (SOL.selectedProject) return { type: 'project', path: SOL.selectedProject };
  return SOL.startup ? { type: 'project', path: SOL.startup } : null;
}
commands.newSolutionExplorerView = (scope) => {
  const s = scope || sevSelectedScope();
  if (!s) return status('Select a project or folder in Solution Explorer first');
  sevOpen(s);
};

// ---------------- Run Code Analysis ----------------
// Visual Studio's Build > Run Code Analysis on Solution (Alt+F11) / on a project: a rebuild with the analyzers on
// (also when the project turns them off during build); the CA / IDE warnings go to the Error List.
async function sevRunCodeAnalysis(projPath) {
  const target = projPath || (SOL.model && SOL.model.path) || null;
  if (!target && !state.root) return status('Open a solution or project first');
  const pb = projPath && typeof cmProjectBuild === 'function' ? cmProjectBuild(projPath) : { cfg: $('#config').value || 'Debug', plat: null };
  const mark = `Running code analysis on ${target ? baseName(target) : baseName(state.root)}...`;
  log(`${mark}\n`, 'info');
  const code = await exec('build', `dotnet build${target ? ` ${quote(target)}` : ''} -c ${pb.cfg}${pb.plat ? ` -p:Platform=${pb.plat}` : ''} --no-incremental -p:RunAnalyzers=true -p:RunAnalyzersDuringBuild=true`);
  const text = $('#panel-output').textContent.split(mark).pop();
  const ids = new Set();
  for (const m of text.matchAll(/(\S+?\(\d+,\d+\)): warning ((?:CA|IDE)\d+)/g)) ids.add(`${m[1]} ${m[2]}`);
  const rules = new Set([...ids].map((x) => x.split(' ')[1]));
  const said = code === 0 ? `Code analysis finished: ${ids.size} warning${ids.size === 1 ? '' : 's'}${rules.size ? ` (${[...rules].sort().slice(0, 6).join(', ')}${rules.size > 6 ? ', ...' : ''})` : ''}` : 'Code analysis: the build failed';
  log(`${said}\n`, code === 0 ? 'info' : 'stderr');
  status(said);
  return { code, warnings: ids.size, rules: [...rules] };
}
commands.runCodeAnalysis = () => sevRunCodeAnalysis(null);
commands.runCodeAnalysisProject = (p) => sevRunCodeAnalysis(p || SOL.selectedProject || SOL.startup);

// .editorconfig for rule severities: the nearest one from the project folder up to the solution folder, else a new one
// next to the solution (root = true), like Visual Studio's "Add > New EditorConfig"
async function sevOpenEditorConfig(projPath) {
  const stop = SOL.model && SOL.model.path ? dirName(SOL.model.path) : state.root || dirName(projPath);
  let dir = dirName(projPath);
  for (;;) {
    const f = `${dir}${sep()}.editorconfig`;
    if ((await api.ws.stat(f).catch(() => ({}))).exists) return openFile(f);
    if (samePath(dir, stop) || dirName(dir) === dir) break;
    dir = dirName(dir);
  }
  const f = `${stop}${sep()}.editorconfig`;
  await api.writeFile(f, ['root = true', '', '[*.{cs,vb}]', '# Code analysis rule severities (none, silent, suggestion, warning, error), for example:', '# dotnet_diagnostic.CA1822.severity = warning', '# dotnet_analyzer_diagnostic.category-Performance.severity = warning', ''].join('\n'));
  log(`Created ${f}\n`, 'info');
  if (typeof refreshProject === 'function' && projPath) await refreshProject(projPath);
  return openFile(f);
}
