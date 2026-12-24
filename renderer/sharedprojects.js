// Nova IDE - Shared projects (.shproj + .projitems), as in Visual Studio: listed in Solution Explorer with only the
// items of their .projitems (Show All Files: the others greyed, Include In Project), files added / renamed / deleted
// in them kept in the .projitems, Add > Shared Project Reference... on a project, Add > New Shared Project...
'use strict';

const shpIsShared = (p) => !!(p && p.info && p.info.kind === 'shared');
const shpProjitemsDir = (p) => dirName(p.info.projitems || p.path);
const shpRel = (p, file) => file.slice(shpProjitemsDir(p).length).replace(/^[\\/]+/, '').replace(/\//g, '\\');
const shpListed = (p) => new Set((p.info.items || []).map((i) => i.rel.toLowerCase()));

// Solution Explorer: an entry of a shared project is "excluded" unless its .projitems lists it (folders: anything under)
function shpIsExcluded(p, entry) {
  if (/\.(shproj|projitems)$/i.test(entry.name || entry.path)) return true;
  const rel = shpRel(p, entry.path).toLowerCase();
  if (!rel) return false;
  const items = shpListed(p);
  if (entry.isDir) { for (const i of items) if (i.startsWith(`${rel}\\`)) return false; return true; }
  return !items.has(rel);
}
async function shpSetItem(p, file, include, isDir) {
  const r = await api.sln.sharedItem(p.info.projitems, shpRel(p, file), include);
  if (r.error) { log(`${r.error}\n`, 'stderr'); status(`Could not change ${baseName(p.info.projitems)}`); return false; }
  // a folder included: everything in it
  if (include && isDir) {
    const walk = async (dir) => {
      for (const e of await api.readDir(dir).catch(() => [])) {
        if (/^(bin|obj)$/i.test(e.name)) continue;
        if (e.isDir) await walk(e.path); else await api.sln.sharedItem(p.info.projitems, shpRel(p, e.path), true);
      }
    };
    await walk(file);
  }
  return true;
}
// after New File / Rename / Delete / Add Class in Solution Explorer: keep the .projitems in step
async function shpAfterFileOp(op, from, to) {
  const p = owningProject(dirName(from));
  if (!shpIsShared(p) || /\.(shproj|projitems)$/i.test(from)) return;
  if (op === 'create') await shpSetItem(p, from, true);
  else if (op === 'delete') await shpSetItem(p, from, false);
  else if (op === 'rename') {
    const rel = shpRel(p, from).toLowerCase();
    const moved = (p.info.items || []).filter((i) => i.rel.toLowerCase() === rel || i.rel.toLowerCase().startsWith(`${rel}\\`));
    await shpSetItem(p, from, false);
    for (const i of moved) await api.sln.sharedItem(p.info.projitems, shpRel(p, to) + i.rel.slice(rel.length), true);
  }
  await refreshProject(p.path);
}

// ---------------- menus ----------------
const shpProjects = () => projects().filter(shpIsShared);
// a shared project: no build / run / NuGet / references — items, folders, views, Remove from Solution
function shpProjectMenu(x, y, p) {
  popup(x, y, [
    { label: 'Add Class...', run: () => addItem(dirName(p.path), 'class') },
    { label: 'Add New Item...', run: () => addNewItemDialog(dirName(p.path)) },
    { label: 'Add New Folder', run: async () => { const n = await ask('New folder name', 'NewFolder'); if (n) { await api.createDir(dirName(p.path) + sep() + n); renderTree(); } } },
    '-',
    { label: 'Scope to This', run: () => commands.scopeToThis({ type: 'project', path: p.path }) },
    { label: 'New Solution Explorer View', run: () => commands.newSolutionExplorerView({ type: 'project', path: p.path }) },
    { label: 'Edit Shared Items File (.projitems)', run: () => openFile(p.info.projitems) },
    { label: 'Open Folder in File Explorer', run: () => api.reveal(p.path) },
    { label: 'Copy Full Path', run: () => navigator.clipboard.writeText(p.path) },
    { label: 'Referenced By...', run: () => { const by = projects().filter((o) => (o.info && o.info.sharedRefs || []).some((r) => samePath(r, p.path))); status(by.length ? `${p.name} is used by ${by.map((o) => o.name).join(', ')}` : `No project references ${p.name}`); } },
    '-',
    { label: 'Remove from Solution', disabled: !SOL.model.path, run: async () => {
      if (!confirm(`Remove "${p.name}" from the solution? The files stay on disk.`)) return;
      showPanel('output');
      if (await dotnetStep(`dotnet sln ${q(SOL.model.path)} remove ${q(p.path)}`, dirName(SOL.model.path))) reloadSolution();
    } }
  ]);
}
// projectMenu: shared projects get their own; the others get Add Shared Project Reference... after Add Project Reference...
const shpProjectMenuBase = projectMenu;
projectMenu = function (x, y, p) { // eslint-disable-line no-func-assign
  if (shpIsShared(p)) return shpProjectMenu(x, y, p);
  const base = popup;
  popup = (px, py, items) => { // eslint-disable-line no-func-assign
    popup = base; // eslint-disable-line no-func-assign
    const i = items.findIndex((it) => it && it.label === 'Add Project Reference...');
    items.splice(i + 1, 0, { label: 'Add Shared Project Reference...', run: () => shpReferenceManager(p), disabled: !shpProjects().length });
    return base(px, py, items);
  };
  try { return shpProjectMenuBase(x, y, p); } finally { popup = base; } // eslint-disable-line no-func-assign
};
const shpSolutionMenuBase = solutionMenu;
solutionMenu = function (x, y) { // eslint-disable-line no-func-assign
  const base = popup;
  popup = (px, py, items) => { // eslint-disable-line no-func-assign
    popup = base; // eslint-disable-line no-func-assign
    const i = items.findIndex((it) => it && it.label === 'Add Existing Project...');
    items.splice(i + 1, 0, { label: 'Add New Shared Project...', run: () => commands.addSharedProject(), disabled: !SOL.model.path });
    return base(px, py, items);
  };
  try { return shpSolutionMenuBase(x, y); } finally { popup = base; } // eslint-disable-line no-func-assign
};

// Reference Manager > Shared Projects: a checkbox per shared project in the solution
function shpReferenceManager(p) {
  const all = shpProjects();
  if (!all.length) return status('There are no shared projects in the solution');
  const refs = (p.info && p.info.sharedRefs) || [];
  const boxes = [];
  const list = h('div', { class: 'dlg-list refs shp-refs' });
  for (const s of all) {
    const cb = h('input', { type: 'checkbox' });
    cb.checked = refs.some((r) => samePath(r, s.path));
    boxes.push([s, cb, cb.checked]);
    list.appendChild(h('label', { class: 'dlg-item' }, cb, h('span', {}, `🔗 ${s.name}`), h('span', { class: 'dlg-desc' }, `${(s.info.items || []).length} item${(s.info.items || []).length === 1 ? '' : 's'}`)));
  }
  makeDialog({
    title: `Reference Manager - ${p.name}`, body: h('div', {}, h('div', { class: 'dlg-desc' }, 'Shared Projects: their files are compiled into this project (an Import of their .projitems).'), list),
    buttons: ['spacer', { label: 'OK', primary: true, id: 'shpRefOk', onClick: async (close) => {
      close();
      const said = [];
      for (const [s, cb, was] of boxes) {
        if (cb.checked === was) continue;
        const r = await api.sln.sharedRef(p.path, s.info.projitems, cb.checked);
        if (r.error) { log(`${r.error}\n`, 'stderr'); status('Could not change the project file'); return; }
        said.push(`${cb.checked ? 'added' : 'removed'} ${s.name}`);
      }
      if (said.length) { log(`${p.name}: shared project reference ${said.join(', ')}\n`, 'info'); status(`${p.name}: ${said.join(', ')}`); }
      await refreshProject(p.path);
    } }, { label: 'Cancel', onClick: (close) => close() }]
  });
}

commands.addSharedProject = async () => {
  if (!SOL.model || !SOL.model.path) return status('Open a solution first: a shared project lives in a solution');
  const name = await ask('New Shared Project name (a folder next to the solution)', 'SharedProject1');
  if (!name) return;
  if (!/^[\w.-]+$/.test(name)) return status('Use letters, digits, dots, - and _ in the name');
  const lang = (loadedProjects().find((p) => p.info && p.info.lang === 'vb') && !loadedProjects().find((p) => p.info && p.info.lang === 'csharp')) ? 'vb' : 'csharp';
  const r = await api.sln.newShared(SOL.model.path, dirName(SOL.model.path), name, lang);
  if (r.error) { log(`${r.error}\n`, 'stderr'); status(`Could not create the shared project: ${r.error}`); return; }
  log(`Created shared project ${name} (${r.path})\n`, 'info');
  await reloadSolution();
  status(`Added shared project ${name}: add files to it, then Add > Shared Project Reference... on the projects that use it`);
};
