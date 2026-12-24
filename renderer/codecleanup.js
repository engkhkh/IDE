// Nova IDE - Code Cleanup, as in Visual Studio: two profiles of fixers (Configure Code Cleanup), run on the document
// (Ctrl+K, Ctrl+E; editor menu), a project or the solution. The fixes come from `dotnet format` (whitespace, code
// style by IDE rule, analyzers) with the preferences in .editorconfig; Sort usings is Nova's own.
'use strict';

const CCL_FIXERS = [
  { id: 'removeUsings', label: 'Remove unnecessary usings', ids: ['IDE0005'] },
  { id: 'sortUsings', label: 'Sort usings' },
  { id: 'fileHeader', label: 'Apply file header preferences', ids: ['IDE0073'] },
  { id: 'namespaces', label: 'Apply namespace preferences (file-scoped / block)', ids: ['IDE0160', 'IDE0161'] },
  { id: 'var', label: "Apply 'var' preferences", ids: ['IDE0007', 'IDE0008'] },
  { id: 'accessibility', label: 'Add accessibility modifiers', ids: ['IDE0040'] },
  { id: 'braces', label: 'Add required braces for single-line control statements', ids: ['IDE0011'] },
  { id: 'expressionBody', label: 'Apply expression/block body preferences', ids: ['IDE0021', 'IDE0022', 'IDE0023', 'IDE0024', 'IDE0025', 'IDE0026', 'IDE0027', 'IDE0053', 'IDE0061'] },
  { id: 'readonly', label: 'Make private fields readonly when possible', ids: ['IDE0044'] },
  { id: 'unusedValue', label: 'Remove unnecessary casts and parentheses', ids: ['IDE0004', 'IDE0047'] },
  { id: 'analyzers', label: 'Fix all warnings and errors set in EditorConfig' },
  { id: 'format', label: 'Format document' }
];
const CCL_DEFAULT = { active: 0, profiles: [{ name: 'Profile 1 (default)', fixers: ['removeUsings', 'sortUsings', 'format'] }, { name: 'Profile 2', fixers: ['sortUsings', 'format'] }] };
const cclConfig = () => {
  const c = state.settings.codeCleanup;
  return c && Array.isArray(c.profiles) && c.profiles.length === 2 ? c : JSON.parse(JSON.stringify(CCL_DEFAULT));
};

// ---------------- Sort usings (Roslyn's order: System first, then A-Z; using static after; aliases last) ----------------
function cclSortUsings(text) {
  const lines = text.split(/(?<=\n)/);
  const isUsing = (l) => /^\s*(global\s+)?using\s+(static\s+)?[\w.]+(\s*=\s*[\w.<>, ]+)?\s*;\s*(\/\/.*)?\r?\n?$/.test(l) && !/^\s*using\s*\(/.test(l);
  const key = (l) => {
    const m = /^\s*(global\s+)?using\s+(static\s+)?([\w.]+)(\s*=)?/.exec(l);
    const kind = (m[1] ? 0 : 10) + (m[4] ? 2 : m[2] ? 1 : 0);
    const name = m[3];
    const sys = !m[4] && /^System(\.|$)/.test(name) ? 0 : 1;
    return [kind, sys, name.toLowerCase(), name];
  };
  const cmp = (a, b) => { const x = key(a), y = key(b); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; };
  const out = [];
  for (let i = 0; i < lines.length;) {
    if (!isUsing(lines[i])) { out.push(lines[i++]); continue; }
    let j = i;
    while (j < lines.length && isUsing(lines[j])) j++;
    const block = lines.slice(i, j);
    // the last line may lack a newline: keep the block's line endings in place
    const ends = block.map((l) => (/\r?\n$/.exec(l) || [''])[0]);
    const sorted = block.map((l) => l.replace(/\r?\n$/, '')).sort((a, b) => cmp(`${a}\n`, `${b}\n`));
    for (let k = 0; k < sorted.length; k++) out.push(sorted[k] + ends[k]);
    i = j;
  }
  return out.join('');
}

// the .cs / .vb files of a project or solution folder (not bin / obj)
async function cclSourceFiles(dir) {
  const out = [];
  const walk = async (d, depth) => {
    for (const e of await api.readDir(d).catch(() => [])) {
      if (e.isDir) { if (!/^(bin|obj|\.vs|\.git|node_modules)$/i.test(e.name) && depth < 12) await walk(e.path, depth + 1); }
      else if (/\.(cs|vb)$/i.test(e.name)) out.push(e.path);
    }
  };
  await walk(dir, 0);
  return out;
}

// scope: { type: 'document', path } | { type: 'project', path } | { type: 'solution' }
async function cclRun(scope, profileIndex) {
  const cfg = cclConfig();
  const pi = profileIndex == null ? cfg.active : profileIndex;
  const prof = cfg.profiles[pi];
  const fx = new Set(prof.fixers);
  let target, cwd, include = null, files = null, label;
  if (scope.type === 'document') {
    const tab = state.tabs.find((t) => samePath(t.path, scope.path));
    if (!/\.(cs|vb)$/i.test(scope.path)) return status('Code Cleanup works on C# and Visual Basic files');
    let p = owningProject(dirName(scope.path));
    // a file of a shared project: cleaned up through a project that uses it
    if (p && p.info && p.info.kind === 'shared') p = projects().find((o) => (o.info && o.info.sharedRefs || []).some((r) => samePath(r, p.path))) || null;
    if (!p) return status('Code Cleanup: the file is not in a project of the solution');
    if (tab && isDirty(tab)) await saveTab(tab);
    target = p.path; cwd = dirName(p.path); include = scope.path; files = [scope.path]; label = baseName(scope.path);
  } else if (scope.type === 'project') {
    const p = projectByPath(scope.path);
    if (!p) return status('Select a project first');
    if (p.info && p.info.kind === 'shared') return status('Code Cleanup: run it on a project that uses the shared project');
    target = p.path; cwd = dirName(p.path); label = p.name;
  } else {
    target = SOL.model && SOL.model.path; cwd = target ? dirName(target) : state.root; label = target ? baseName(target) : baseName(state.root || '');
    if (!cwd) return status('Open a solution first');
  }
  for (const t of state.tabs) if (t.path && isDirty(t) && !include) await saveTab(t);
  const before = new Map();
  const scan = files || await cclSourceFiles(scope.type === 'project' ? dirName(target) : cwd);
  for (const f of scan) before.set(f, await api.readFile(f).catch(() => null));
  // dotnet format matches --include against paths relative to the folder it runs in
  const inc = include ? ` --include ${quote(include.slice(cwd.length).replace(/^[\\/]+/, ''))}` : '';
  const tgt = target ? ` ${quote(target)}` : '';
  const steps = [];
  const ids = CCL_FIXERS.filter((f) => fx.has(f.id) && f.ids).flatMap((f) => f.ids);
  if (ids.length) steps.push(`dotnet format style${tgt} --diagnostics ${ids.join(' ')} --severity info${inc}`);
  if (fx.has('analyzers')) { steps.push(`dotnet format style${tgt} --severity warn${inc}`); steps.push(`dotnet format analyzers${tgt} --severity warn${inc}`); }
  if (fx.has('format')) steps.push(`dotnet format whitespace${tgt}${inc}`);
  const t0 = Date.now();
  log(`Code Cleanup (${prof.name}) on ${label}: ${prof.fixers.map((id) => (CCL_FIXERS.find((f) => f.id === id) || {}).label).filter(Boolean).join(', ')}\n`, 'info');
  status(`Code Cleanup (${prof.name}) on ${label}...`);
  // the chosen rules are fixed whatever their severity (IDE0005 is hidden by default, preferences are often silent):
  // a temporary .globalconfig raises them for the run (an existing one gets the lines appended, then put back)
  const gc = `${cwd}${sep()}.globalconfig`;
  const gcWas = ids.length ? await api.readFile(gc).catch(() => null) : null;
  if (ids.length) {
    const lines = ids.map((id) => `dotnet_diagnostic.${id}.severity = warning`).join('\n');
    await api.writeFile(gc, gcWas == null ? `# Nova Code Cleanup (temporary)\nis_global = true\n${lines}\n` : `${gcWas.replace(/\s*$/, '')}\n\n# Nova Code Cleanup (temporary)\n${lines}\n`);
  }
  let failed = false;
  try {
    for (const cmd of steps) {
      log(`> ${cmd}\n`, 'info');
      const r = await api.capture(cmd, cwd);
      const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
      if (!r.ok) { log(`${out}\n`, 'stderr'); failed = true; break; }
      if (out) log(`${out}\n`);
    }
  } finally {
    if (ids.length) { if (gcWas == null) await api.removeTemp(gc).catch(() => {}); else await api.writeFile(gc, gcWas); }
  }
  if (failed) { status('Code Cleanup: dotnet format failed (see Output)'); return { ok: false }; }
  if (fx.has('sortUsings')) for (const f of scan) {
    if (!/\.cs$/i.test(f)) continue;
    const t = await api.readFile(f).catch(() => null);
    if (t == null) continue;
    const s = cclSortUsings(t);
    if (s !== t) await api.writeFile(f, s);
  }
  // what changed; open (unchanged) editors show it, undoable
  const changed = [];
  for (const [f, was] of before) {
    const now = await api.readFile(f).catch(() => null);
    if (now == null || now === was) continue;
    changed.push(f);
    const tab = state.tabs.find((t) => samePath(t.path, f));
    if (tab && !isDirty(tab) && tab.model) {
      tab.model.pushEditOperations([], [{ range: tab.model.getFullModelRange(), text: now }], () => null);
      tab.saved = tab.model.getAlternativeVersionId();
      tab.diskVersion = now;
    }
  }
  renderTabs();
  const said = `Code Cleanup (${prof.name}) on ${label}: ${changed.length ? `${changed.length} file${changed.length === 1 ? '' : 's'} changed${changed.length <= 5 ? ` (${changed.map(baseName).join(', ')})` : ''}` : 'nothing to change'} in ${Math.round((Date.now() - t0) / 1000)} s`;
  log(`${said}\n`, 'info');
  status(said);
  return { ok: true, changed };
}

// ---------------- Configure Code Cleanup ----------------
function cclConfigure() {
  const cfg = cclConfig();
  let cur = 0;
  const tabs = h('div', { class: 'pp-tabs ccl-tabs' });
  const list = h('div', { class: 'dlg-list ccl-fixers' });
  const run = h('label', { class: 'ccl-active' }, h('input', { type: 'checkbox' }), ' Run this profile with Ctrl+K, Ctrl+E (Run Code Cleanup)');
  const draw = () => {
    tabs.querySelectorAll('button').forEach((b, i) => b.classList.toggle('active', i === cur));
    list.innerHTML = '';
    const prof = cfg.profiles[cur];
    for (const f of CCL_FIXERS) {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = prof.fixers.includes(f.id);
      cb.dataset.fixer = f.id;
      cb.onchange = () => { prof.fixers = CCL_FIXERS.map((x) => x.id).filter((id) => (id === f.id ? cb.checked : prof.fixers.includes(id))); };
      list.appendChild(h('label', { class: 'dlg-item' }, cb, h('span', {}, f.label), h('span', { class: 'dlg-desc' }, f.ids ? f.ids.join(', ') : f.id === 'format' ? 'dotnet format whitespace' : f.id === 'analyzers' ? 'dotnet format style + analyzers' : 'Nova')));
    }
    const box = run.querySelector('input');
    box.checked = cfg.active === cur;
    box.onchange = () => { if (box.checked) cfg.active = cur; else if (cfg.active === cur) cfg.active = cur === 0 ? 1 : 0; };
  };
  cfg.profiles.forEach((p, i) => { const b = h('button', {}, p.name.replace(/ \(default\)$/, '')); b.onclick = () => { cur = i; draw(); }; tabs.appendChild(b); });
  draw();
  makeDialog({
    title: 'Configure Code Cleanup', cls: 'dlg-wide ccl-dlg',
    body: h('div', {}, h('div', { class: 'dlg-desc' }, 'The fixers a profile applies. Code style fixes follow the preferences in .editorconfig (for example csharp_style_var_for_built_in_types, file_header_template, csharp_style_namespace_declarations).'), tabs, list, run),
    buttons: ['spacer', { label: 'OK', primary: true, id: 'cclOk', onClick: async (close) => {
      cfg.profiles.forEach((p, i) => { p.name = `Profile ${i + 1}${cfg.active === i ? ' (default)' : ''}`; });
      await updateSetting({ codeCleanup: cfg });
      close();
      status(`Code Cleanup: Ctrl+K, Ctrl+E runs ${cfg.profiles[cfg.active].name.replace(/ \(default\)$/, '')}`);
    } }, { label: 'Cancel', onClick: (close) => close() }]
  });
}

Object.assign(commands, {
  codeCleanupDocument: (pi) => { if (!state.active || !state.active.path) return status('Open a C# file first'); return cclRun({ type: 'document', path: state.active.path }, pi); },
  codeCleanupProject: (p, pi) => cclRun({ type: 'project', path: p || SOL.selectedProject || SOL.startup }, pi),
  codeCleanupSolution: (pi) => cclRun({ type: 'solution' }, pi),
  configureCodeCleanup: () => cclConfigure()
});
bus.on('ready', () => {
  const { KeyMod, KeyCode } = monacoRef;
  editor.addCommand(KeyMod.chord(KeyMod.CtrlCmd | KeyCode.KeyK, KeyMod.CtrlCmd | KeyCode.KeyE), () => commands.codeCleanupDocument());
  editor.addAction({ id: 'nova.codeCleanup', label: 'Run Code Cleanup', contextMenuGroupId: '1_modification', contextMenuOrder: 2.5, run: () => commands.codeCleanupDocument() });
});
// project menu: Analyze and Code Cleanup > Run Code Cleanup (Profile 1 / 2), Configure Code Cleanup
const cclProjectMenuBase = projectMenu;
projectMenu = function (x, y, p) { // eslint-disable-line no-func-assign
  if (p.info && p.info.kind === 'shared') return cclProjectMenuBase(x, y, p);
  const base = popup;
  popup = (px, py, items) => { // eslint-disable-line no-func-assign
    popup = base; // eslint-disable-line no-func-assign
    const i = items.findIndex((it) => it && it.label === 'Analyze and Code Cleanup > Run Code Analysis');
    items.splice(i + 1, 0, { label: 'Analyze and Code Cleanup > Run Code Cleanup (Profile 1)', run: () => commands.codeCleanupProject(p.path, 0) },
      { label: 'Analyze and Code Cleanup > Run Code Cleanup (Profile 2)', run: () => commands.codeCleanupProject(p.path, 1) },
      { label: 'Analyze and Code Cleanup > Configure Code Cleanup...', run: () => commands.configureCodeCleanup() });
    return base(px, py, items);
  };
  try { return cclProjectMenuBase(x, y, p); } finally { popup = base; } // eslint-disable-line no-func-assign
};
