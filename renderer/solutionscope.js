// Nova IDE - Solution Explorer like Visual Studio's: Scope to This (a project or folder as the tree's root, with
// Back / Forward / Home) and multi-select (Ctrl+click, Shift+click) with actions on all the selected items: build,
// rebuild, clean, unload / reload, remove from the solution, exclude / include, delete, open, copy paths.
'use strict';

const SX = { scope: null, back: [], fwd: [], sel: new Map(), anchor: null };

// ---------------- Scope to This ----------------
// scope = { type: 'project', path } | { type: 'dir', path }
function sxLabel(s) { return s.type === 'project' ? baseName(s.path).replace(/\.\w+proj$/i, '') : baseName(s.path); }
function sxSetScope(s, push = true) {
  if (push) { SX.back.push(SX.scope); SX.fwd = []; }
  SX.scope = s;
  if (s && s.type === 'project') state.expanded.add(`proj:${s.path}`);
  if (s && s.type === 'dir') state.expanded.add(s.path);
  sxRenderBar();
  renderTree();
}
commands.scopeToThis = (s) => { if (s) sxSetScope(s); };
commands.solutionExplorerBack = () => { if (!SX.back.length) return; SX.fwd.push(SX.scope); sxSetScope(SX.back.pop(), false); };
commands.solutionExplorerForward = () => { if (!SX.fwd.length) return; SX.back.push(SX.scope); sxSetScope(SX.fwd.pop(), false); };
commands.solutionExplorerHome = () => { if (!SX.scope) return; sxSetScope(null); };

const sxBar = h('div', { id: 'sxScopeBar', class: 'sx-bar hidden' });
$('#tree').before(sxBar);
function sxRenderBar() {
  sxBar.innerHTML = '';
  sxBar.classList.toggle('hidden', !SX.scope);
  if (!SX.scope) return;
  const b = (id, label, title, fn, disabled) => { const x = h('button', { id, title, disabled: !!disabled }, label); x.onclick = fn; return x; };
  sxBar.append(
    b('sxBack', '◀', 'Back', () => commands.solutionExplorerBack(), !SX.back.length),
    b('sxFwd', '▶', 'Forward', () => commands.solutionExplorerForward(), !SX.fwd.length),
    b('sxHome', '⌂', 'Home (the whole solution)', () => commands.solutionExplorerHome()),
    h('span', { class: 'sx-scope-label', title: SX.scope.path }, `Scoped to: ${sxLabel(SX.scope)}`)
  );
}
// called by renderSolutionTree (solution.js): draws the scoped node instead of the solution; false = not scoped
async function sxRenderScoped(frag) {
  const s = SX.scope;
  if (!s || !SOL.model) return false;
  if (s.type === 'project') {
    const p = projectByPath(s.path);
    if (!p || p.unloaded) { SX.scope = null; sxRenderBar(); return false; }
    await renderProject(frag, p, 0);
    return true;
  }
  if (!((await api.ws.stat(s.path).catch(() => ({}))) || {}).exists) { SX.scope = null; sxRenderBar(); return false; }
  const node = makeRow({ path: s.path, name: baseName(s.path), isDir: true }, 0);
  frag.append(node.row, node.kids);
  if (node.open) await expand(node, 0);
  return true;
}
// a new folder or solution: the whole solution again
bus.on('folder', () => { SX.scope = null; SX.back = []; SX.fwd = []; SX.sel.clear(); sxRenderBar(); });

// ---------------- multi-select ----------------
// rows that can be part of a multi-selection: projects (proj:<path>) and files / folders (their path)
function sxKeyOf(row) {
  if (!row) return null;
  if (row.classList.contains('sol-row')) return /^proj:/.test(row.dataset.key || '') ? row.dataset.key : null;
  return row.dataset.path ? `f:${row.dataset.path}` : null;
}
function sxItemOf(row) {
  const key = sxKeyOf(row);
  if (!key) return null;
  if (key.startsWith('proj:')) return { key, kind: 'project', path: key.slice(5) };
  const chev = row.querySelector('.chev');
  return { key, kind: 'item', path: row.dataset.path, isDir: !!(chev && chev.textContent) };
}
function sxMark() {
  for (const r of $$('#tree .tree-row')) {
    const k = sxKeyOf(r);
    r.classList.toggle('multi', !!k && SX.sel.has(k));
  }
}
function sxClear() { if (SX.sel.size) { SX.sel.clear(); sxMark(); } }
bus.on('treeRendered', () => { if (SX.sel.size) sxMark(); });

const sxTree = $('#tree');
sxTree.addEventListener('click', (e) => {
  const row = e.target.closest('.tree-row');
  if (!row) return;
  const multi = e.ctrlKey || e.metaKey || e.shiftKey;
  if (!multi) { sxClear(); return; }
  const it = sxItemOf(row);
  if (!it) return;
  e.preventDefault();
  e.stopPropagation();
  // the row that was selected before the first Ctrl+click joins the selection (as in Visual Studio)
  if (!SX.sel.size) { const cur = sxItemOf($('#tree .tree-row.selected')); if (cur) { SX.sel.set(cur.key, cur); SX.anchor = cur.key; } }
  if (e.shiftKey && SX.anchor) {
    const rows = [...$$('#tree .tree-row')].filter((r) => sxKeyOf(r));
    const keys = rows.map(sxKeyOf);
    let a = keys.indexOf(SX.anchor); let b = keys.indexOf(it.key);
    if (a < 0) a = b;
    if (a > b) [a, b] = [b, a];
    if (!e.ctrlKey && !e.metaKey) SX.sel.clear();
    for (const r of rows.slice(a, b + 1)) { const x = sxItemOf(r); SX.sel.set(x.key, x); }
  } else {
    if (SX.sel.has(it.key)) SX.sel.delete(it.key); else SX.sel.set(it.key, it);
    SX.anchor = it.key;
  }
  sxMark();
  status(`${SX.sel.size} item${SX.sel.size === 1 ? '' : 's'} selected`);
}, true);
sxTree.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('.tree-row');
  const it = sxItemOf(row);
  if (!it || SX.sel.size < 2 || !SX.sel.has(it.key)) { if (!it || !SX.sel.has(it.key)) sxClear(); return; }
  e.preventDefault();
  e.stopPropagation();
  sxMenu(e.clientX, e.clientY);
}, true);

const sxSelected = () => [...SX.sel.values()];
// Build / Rebuild / Clean Selection: one dotnet build of a solution filter with the selected projects (or one by one
// without a solution)
async function sxBuildProjects(kind, list) {
  list = list.filter((p) => !p.unloaded);
  if (!list.length) return status('The selected projects are unloaded');
  const cfgName = $('#config').value || 'Debug';
  const plat = $('#platform') && $('#platform').value;
  const plats = SOL.model && SOL.model.solutionConfigs ? [...new Set(SOL.model.solutionConfigs.map((s) => s.split('|')[1]))] : [];
  const platArg = SOL.model && SOL.model.path && plat && plat !== '__cm' && !(plats.length <= 1 && plat === 'Any CPU') ? ` -p:Platform=${quote(plat)}` : '';
  const verb = kind === 'clean' ? 'clean' : 'build';
  const extra = kind === 'rebuild' ? ' --no-incremental' : '';
  if (SOL.model && SOL.model.path && list.length > 1) {
    const file = `${dirName(SOL.model.path)}${sep()}.vs${sep()}${SOL.model.name}${sep()}nova${sep()}selection.slnf`;
    const r = await api.sln.writeFilter(file, SOL.model.path, list.map((p) => p.path));
    if (r && r.error) { log(`${r.error}\n`, 'stderr'); return; }
    log(`${kind === 'clean' ? 'Cleaning' : kind === 'rebuild' ? 'Rebuilding' : 'Building'} the selection: ${list.map((p) => p.name).join(', ')}\n`, 'info');
    return exec(kind, `dotnet ${verb} ${quote(file)} -c ${cfgName}${platArg}${extra}`);
  }
  let code = 0;
  for (const p of list) { code = await exec(kind, `dotnet ${verb} ${quote(p.path)} -c ${cfgName}${extra}`); if (code !== 0) break; }
  return code;
}
function sxMenu(x, y) {
  const all = sxSelected();
  const projs = all.filter((i) => i.kind === 'project').map((i) => projectByPath(i.path)).filter(Boolean);
  const items = all.filter((i) => i.kind === 'item');
  const copy = { label: 'Copy Full Paths', run: () => navigator.clipboard.writeText(all.map((i) => i.path).join('\n')) };
  const menu = [];
  if (projs.length === all.length) {
    menu.push(
      { label: `Build Selection (${projs.length})`, run: () => sxBuildProjects('build', projs) },
      { label: 'Rebuild Selection', run: () => sxBuildProjects('rebuild', projs) },
      { label: 'Clean Selection', run: () => sxBuildProjects('clean', projs) },
      '-',
      { label: 'Unload Projects', run: () => seSetUnloaded(projs, true), disabled: !projs.some((p) => !p.unloaded) },
      { label: 'Reload Projects', run: () => seSetUnloaded(projs, false), disabled: !projs.some((p) => p.unloaded) },
      { label: 'Remove from Solution', disabled: !SOL.model.path, run: async () => {
        if (!confirm(`Remove ${projs.length} projects from the solution? The files stay on disk.\n\n${projs.map((p) => p.name).join('\n')}`)) return;
        showPanel('output');
        sxClear();
        if (await dotnetStep(`dotnet sln ${quote(SOL.model.path)} remove ${projs.map((p) => quote(p.path)).join(' ')}`, dirName(SOL.model.path))) reloadSolution();
      } },
      '-', copy
    );
  } else if (items.length === all.length) {
    const inProject = items.map((i) => ({ i, p: owningProject(dirName(i.path)) })).filter((x) => x.p && !x.p.unloaded && !/^(bin|obj)$/i.test(baseName(x.i.path)));
    const files = items.filter((i) => !i.isDir);
    menu.push(
      { label: `Open (${files.length})`, run: async () => { for (const f of files) await openFile(f.path); }, disabled: !files.length },
      '-',
      { label: 'Exclude From Project', disabled: !inProject.some((x) => !seIsExcluded({ path: x.i.path, isDir: x.i.isDir })), run: () => sxExclude(inProject, false) },
      { label: 'Include In Project', disabled: !inProject.some((x) => seIsExcluded({ path: x.i.path, isDir: x.i.isDir })), run: () => sxExclude(inProject, true) },
      { label: `Delete (${items.length})`, run: async () => {
        if (!confirm(`Move these ${items.length} items to the Recycle Bin?\n\n${items.map((i) => baseName(i.path)).join('\n')}`)) return;
        for (const i of items) {
          for (const t of state.tabs.filter((t) => t.path === i.path || (i.isDir && t.path && t.path.startsWith(i.path + sep())))) await closeTab(t);
          await api.trash(i.path);
          if (typeof shpAfterFileOp === 'function') await shpAfterFileOp('delete', i.path);
        }
        sxClear();
        await renderTree();
        status(`Deleted ${items.length} items`);
      } },
      '-', copy
    );
  } else menu.push(copy);
  popup(x, y, menu);
}
async function sxExclude(list, include) {
  const touched = new Set();
  for (const { i, p } of list) {
    if (seIsExcluded({ path: i.path, isDir: i.isDir }) !== include) continue;
    if (p.info && p.info.kind === 'shared') { if (await shpSetItem(p, i.path, include, !!i.isDir)) touched.add(p.path); continue; }
    const r = await api.sln.exclude(p.path, seRelInProject(p, i.path), !!i.isDir, include);
    if (r.error) { log(`${r.error}\n`, 'stderr'); continue; }
    touched.add(p.path);
  }
  sxClear();
  for (const p of touched) await refreshProject(p);
  status(`${include ? 'Included' : 'Excluded'} ${list.length} item${list.length === 1 ? '' : 's'}`);
}

// keyboard: Escape clears the multi-selection
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && SX.sel.size && !e.target.closest('input, textarea, .monaco-editor, .dlg')) sxClear(); });

window.SX = SX;
