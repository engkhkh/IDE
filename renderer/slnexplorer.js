// Nova IDE - Solution Explorer features from Visual Studio: Unload / Reload Project (+ dependencies), solution filters
// (.slnf), Exclude From / Include In Project, Show All Files, project Properties, Rename project, Manage User Secrets,
// Project Build Order, Sync with Active Document
'use strict';

const SE = { filterFile: null };

// ---------------- Unload / Reload ----------------
const seInside = (file, dir) => samePath(dirName(file), dir) || normPathKey(file).startsWith(`${normPathKey(dir)}\\`);
async function seSetUnloaded(list, unload) {
  list = list.filter((p) => !!p.unloaded !== unload);
  if (!list.length) return false;
  if (unload) {
    // like Visual Studio: modified documents of the project are saved first (or the unload is cancelled), then closed
    const tabs = state.tabs.filter((t) => t.path && list.some((p) => seInside(t.path, dirName(p.path))));
    const dirty = tabs.filter((t) => isDirty(t));
    if (dirty.length && !confirm(`Save changes to ${dirty.map((t) => baseName(t.path)).join(', ')} before unloading?\n\nOK = Save and unload, Cancel = keep the project loaded`)) return false;
    for (const t of dirty) await saveTab(t);
    for (const t of tabs) await closeTab(t);
  }
  for (const p of list) {
    p.unloaded = unload;
    if (!unload) p.info = await api.sln.projectInfo(p.path); // reloading reads the project file again
  }
  store(unloadKey(), projects().filter((p) => p.unloaded).map((p) => p.path));
  if (unload && SOL.startup && list.some((p) => samePath(p.path, SOL.startup))) { const next = runnable()[0]; setStartup(next ? next.path : null, false); }
  if (!unload && !SOL.startup) { const next = runnable()[0]; if (next) setStartup(next.path, false); }
  await seWriteBuildFilter();
  renderTree();
  renderStartupSelect();
  bus.emit('solution', SOL.model);
  status(`${unload ? 'Unloaded' : 'Reloaded'} ${list.length === 1 ? list[0].name : `${list.length} projects`}`);
  return true;
}
// the projects a project references, directly or through the whole tree
function seDependencies(p, deep) {
  const out = [];
  const visit = (x) => {
    for (const ref of (x.info && x.info.references) || []) {
      const d = projectByPath(ref);
      if (!d || out.includes(d)) continue;
      out.push(d);
      if (deep) visit(d);
    }
  };
  visit(p);
  return out;
}
function seDependencyItems(p) {
  const direct = seDependencies(p, false).filter((d) => d.unloaded);
  const all = seDependencies(p, true).filter((d) => d.unloaded);
  if (!all.length) return [];
  return [
    { label: 'Load Direct Dependencies', run: () => seSetUnloaded(direct, false), disabled: !direct.length },
    { label: 'Load Entire Dependency Tree', run: () => seSetUnloaded(all, false) }
  ];
}
function seUnloadedMenu(x, y, p) {
  popup(x, y, [
    { label: 'Reload Project', run: () => seSetUnloaded([p], false) },
    { label: 'Reload Project with Dependencies', run: () => seSetUnloaded([p, ...seDependencies(p, true)], false) },
    '-',
    { label: 'Edit Project File', run: () => openFile(p.path) },
    { label: 'Open Folder in File Explorer', run: () => api.reveal(p.path) },
    { label: 'Copy Full Path', run: () => navigator.clipboard.writeText(p.path) },
    { label: 'Remove from Solution', disabled: !SOL.model.path, run: async () => {
      if (!confirm(`Remove "${p.name}" from the solution? The files stay on disk.`)) return;
      showPanel('output');
      if (await dotnetStep(`dotnet sln ${quote(SOL.model.path)} remove ${quote(p.path)}`, dirName(SOL.model.path))) reloadSolution();
    } }
  ]);
}

// Build / Rebuild / Clean Solution skip unloaded projects: dotnet builds a solution filter of the loaded ones,
// written to .vs/<Solution>/nova/loaded.slnf whenever the set changes
async function seWriteBuildFilter() {
  SE.filterFile = null;
  if (!SOL.model || !SOL.model.path || !projects().some((p) => p.unloaded)) return;
  const s = sep();
  const file = `${dirName(SOL.model.path)}${s}.vs${s}${SOL.model.name}${s}nova${s}loaded.slnf`;
  const r = await api.sln.writeFilter(file, SOL.model.path, loadedProjects().map((p) => p.path));
  if (r && r.error) { log(`Could not write the solution filter for the loaded projects: ${r.error}\n`, 'stderr'); return; }
  SE.filterFile = file;
}
const seOrigCommandFor = commandFor;
commandFor = function (kind) { // eslint-disable-line no-func-assign
  const c = seOrigCommandFor(kind);
  const unloaded = projects().filter((p) => p.unloaded);
  if (!c || !['build', 'rebuild', 'clean'].includes(kind) || !SOL.model || !SOL.model.path || !unloaded.length || !state.project || state.project.type !== 'dotnet') return c;
  if (!loadedProjects().length) { log('All projects are unloaded: nothing to build.\n', 'info'); return null; }
  if (!SE.filterFile) return c;
  log(`${unloaded.length} unloaded project${unloaded.length === 1 ? ' is' : 's are'} skipped: ${unloaded.map((p) => p.name).join(', ')}\n`, 'info');
  return c.replace(quote(SOL.model.path), quote(SE.filterFile));
};

// ---------------- Exclude From Project / Include In Project / Show All Files ----------------
// an MSBuild Remove pattern (\, *, **) against a project-relative path
function seGlob(pattern, rel) {
  const pat = pattern.replace(/\//g, '\\');
  let re = '';
  for (let i = 0; i < pat.length; i++) {
    if (pat.startsWith('**\\', i)) { re += '(?:.*\\\\)?'; i += 2; }
    else if (pat.startsWith('**', i)) { re += '.*'; i += 1; }
    else if (pat[i] === '*') re += '[^\\\\]*';
    else if (pat[i] === '?') re += '[^\\\\]';
    else re += pat[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'i').test(rel.replace(/\//g, '\\'));
}
function seRelInProject(p, file) { return file.slice(dirName(p.path).length + 1).replace(/\//g, '\\'); }
function seIsExcluded(entry) {
  const p = owningProject(dirName(entry.path));
  if (p && p.info && p.info.kind === 'shared' && typeof shpIsExcluded === 'function') return shpIsExcluded(p, entry);
  const removes = p && p.info && p.info.removes;
  if (!removes || !removes.length) return false;
  const rel = seRelInProject(p, entry.path);
  if (entry.isDir) return removes.some((r) => r.pattern.toLowerCase() === `${rel}\\**`.toLowerCase());
  const code = /\.(cs|fs|vb)$/i.test(rel);
  return removes.some((r) => (!code || r.type === 'Compile') && seGlob(r.pattern, rel));
}
function seItemMenu(node) {
  const e = node.entry;
  const p = owningProject(dirName(e.path));
  if (!p || p.unloaded || /^(bin|obj)$/i.test(e.name || baseName(e.path))) return [];
  const excluded = seIsExcluded({ path: e.path, isDir: e.isDir });
  if (p.info && p.info.kind === 'shared') return [[excluded ? 'Include In Project' : 'Exclude From Project', async () => { if (await shpSetItem(p, e.path, excluded, !!e.isDir)) { status(`${excluded ? 'Included' : 'Excluded'} ${baseName(e.path)} ${excluded ? 'in' : 'from'} ${p.name}`); await refreshProject(p.path); } }]];
  return [[excluded ? 'Include In Project' : 'Exclude From Project', async () => {
    const r = await api.sln.exclude(p.path, seRelInProject(p, e.path), !!e.isDir, excluded);
    if (r.error) { log(`${r.error}\n`, 'stderr'); status('Could not change the project file'); return; }
    status(`${excluded ? 'Included' : 'Excluded'} ${baseName(e.path)} ${excluded ? 'in' : 'from'} ${p.name}`);
    await refreshProject(p.path);
  }]];
}
// with Show All Files, excluded items are listed greyed (Visual Studio's dotted icons)
bus.on('treeRendered', () => {
  if (!SOL.model || SOL.view !== 'solution' || !SOL.showAll) return;
  for (const row of $$('#tree .tree-row[data-path]:not(.sol-row)')) {
    const isDir = !!row.querySelector('.chev') && !!row.querySelector('.chev').textContent;
    const ex = seIsExcluded({ path: row.dataset.path, isDir });
    row.classList.toggle('excluded', ex);
    if (ex) row.title = 'Excluded from the project (right-click > Include In Project)';
  }
});
commands.toggleShowAllFiles = () => {
  SOL.showAll = !SOL.showAll;
  store('slnShowAll', SOL.showAll);
  $('#btnShowAll').classList.toggle('active', SOL.showAll);
  renderTree();
  status(SOL.showAll ? 'Show All Files: on (bin, obj and excluded items are listed)' : 'Show All Files: off');
};

// ---------------- Properties ----------------
// a page's fields: [property, label, kind, options]. Build values can be set per configuration (like Visual Studio's
// "Configuration: All configurations / Debug / Release" choice): stored in PropertyGroups with a Condition.
const SE_PAGES = [
  ['Application', [
    ['AssemblyName', 'Assembly name', 'text'], ['RootNamespace', 'Default namespace', 'text'], ['TargetFramework', 'Target framework', 'framework'],
    ['OutputType', 'Output type', 'select', ['', 'Exe', 'WinExe', 'Library']], ['StartupObject', 'Startup object', 'text'], ['ApplicationIcon', 'Win32 icon', 'text']
  ]],
  ['Build', [
    ['Nullable', 'Nullable', 'select', ['', 'enable', 'disable', 'warnings', 'annotations']], ['ImplicitUsings', 'Implicit global usings', 'select', ['', 'enable', 'disable']],
    ['LangVersion', 'Language version', 'select', ['', 'latest', 'latestMajor', 'preview', 'default', '14.0', '13.0', '12.0', '11.0', '10.0', '9.0']],
    ['DefineConstants', 'Conditional compilation symbols', 'text'], ['PlatformTarget', 'Platform target', 'select', ['', 'AnyCPU', 'x64', 'x86', 'ARM64']],
    ['TreatWarningsAsErrors', 'Treat warnings as errors', 'bool'],
    ['WarningLevel', 'Warning level', 'select', ['', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '9999']], ['NoWarn', 'Suppress specific warnings', 'text'],
    ['AllowUnsafeBlocks', 'Allow unsafe code', 'bool'], ['Optimize', 'Optimize code', 'bool'], ['CheckForOverflowUnderflow', 'Check for arithmetic overflow', 'bool'],
    ['DebugType', 'Debug symbols', 'select', ['', 'portable', 'embedded', 'full', 'pdbonly', 'none']], ['Deterministic', 'Deterministic', 'bool'],
    ['OutputPath', 'Output path', 'text'], ['GenerateDocumentationFile', 'Generate documentation file', 'bool'],
    ['InvariantGlobalization', 'Invariant globalization', 'bool'], ['PublishAot', 'Publish native AOT', 'bool']
  ]],
  ['Debug', []],
  ['Package', [
    ['GeneratePackageOnBuild', 'Generate NuGet package on build', 'bool'], ['PackageId', 'Package ID', 'text'], ['Version', 'Package version', 'text'], ['Authors', 'Authors', 'text'],
    ['Company', 'Company', 'text'], ['Product', 'Product', 'text'], ['Description', 'Description', 'textarea'], ['Copyright', 'Copyright', 'text'], ['PackageTags', 'Tags', 'text'],
    ['PackageLicenseExpression', 'License expression', 'text'], ['PackageProjectUrl', 'Project URL', 'text'], ['RepositoryUrl', 'Repository URL', 'text']
  ]],
  ['Signing', [
    ['SignAssembly', 'Sign the assembly', 'bool'], ['AssemblyOriginatorKeyFile', 'Strong name key file', 'keyfile'], ['DelaySign', 'Delay sign only', 'bool'], ['PublicSign', 'Public sign (OSS signing)', 'bool']
  ]],
  ['Code Analysis', [
    // on by default in the SDK: (default) / true / false rather than a checkbox that would read "off"
    ['RunAnalyzersDuringBuild', 'Run on build', 'select', ['', 'true', 'false']], ['RunAnalyzersDuringLiveAnalysis', 'Run on live analysis', 'select', ['', 'true', 'false']],
    ['EnableNETAnalyzers', 'Enable .NET analyzers', 'select', ['', 'true', 'false']],
    ['AnalysisLevel', 'Analysis level', 'select', ['', 'latest', 'preview', 'none', '10.0', '9.0', '8.0', '7.0', '6.0', '5.0']],
    ['AnalysisMode', 'Analysis mode', 'select', ['', 'Default', 'None', 'Minimum', 'Recommended', 'All']],
    ['EnforceCodeStyleInBuild', 'Enforce code style on build', 'bool'], ['CodeAnalysisTreatWarningsAsErrors', 'Treat code analysis warnings as errors', 'bool']
  ]],
  ['Resources', [
    ['NeutralLanguage', 'Assembly neutral language', 'text'], ['SatelliteResourceLanguages', 'Satellite resource languages', 'text']
  ]]
];
const SE_PER_CONFIG_PAGES = new Set(['Build']);
// the configurations a project builds in: its mappings in the solution, the ones its file names, Debug and Release
function seProjectConfigs(p, fromFile) {
  const out = new Map();
  const add = (config, platform) => {
    const plat = String(platform || 'AnyCPU').replace(/\s+/g, '');
    const key = `${config}|${plat}`;
    if (config && !out.has(key.toLowerCase())) out.set(key.toLowerCase(), { key, config, platform: plat });
  };
  add('Debug'); add('Release');
  for (const e of Object.values((p && p.cfgMap) || {})) if (e && e.cfg) add(e.cfg, e.plat);
  for (const c of fromFile || []) add(c);
  return [...out.values()];
}
// the value of a per-configuration property for one configuration, as MSBuild sees it (own value, else the shared one)
const seEffective = (key, shared, own) => (own != null && own !== '' ? own : shared || '');

async function seProperties(p, startPage) {
  if (!p) return status('Select a project in Solution Explorer first');
  if (p.unloaded) return status(`${p.name} is unloaded: reload it to edit its properties`);
  const openTab = state.tabs.find((t) => samePath(t.path, p.path));
  if (openTab && isDirty(openTab)) return status(`Save or close ${baseName(p.path)} first: it has unsaved changes`);
  let configs = seProjectConfigs(p);
  let r = await api.sln.props(p.path, configs);
  if (r.error) { log(`${r.error}\n`, 'stderr'); return; }
  if (r.configs && r.configs.length) { configs = seProjectConfigs(p, r.configs); r = await api.sln.props(p.path, configs); }
  const orig = r.props;
  const origPer = r.perConfig || {};
  const multi = !!orig.TargetFrameworks;
  const sdks = await api.sln.sdks().catch(() => ({ frameworks: [] }));
  const inputs = {};
  // edited values: work[''] = shared (unconditional), work['Debug|AnyCPU'] = that configuration's own values
  const work = { '': { ...orig } };
  for (const c of configs) work[c.key] = { ...(origPer[c.key] || {}) };
  let buildCfg = '';
  const placeholders = { AssemblyName: p.name, RootNamespace: (p.info && p.info.rootNamespace) || p.name, PackageId: p.name, Version: '1.0.0', OutputType: '', Authors: p.name };
  const tabs = h('div', { class: 'pp-tabs' });
  const pages = h('div', { class: 'pp-pages' });
  const projDir = dirName(p.path);
  const readInput = (key) => { const { input, kind } = inputs[key]; return kind === 'bool' && !buildCfgOf(key) ? (input.checked ? 'true' : '') : input.value.trim(); };
  const buildCfgOf = (key) => (inputs[key] && inputs[key].perConfig ? buildCfg : '');
  // remember what the Build page shows before switching configuration
  const storeBuild = () => { for (const [key, it] of Object.entries(inputs)) if (it.perConfig) { const v = readInput(key); const bag = work[buildCfg]; if (it.kind === 'bool' && !buildCfg && !v && /^false$/i.test(bag[key] || '')) continue; if (v && v.toLowerCase() === String(bag[key] || '').toLowerCase()) continue; if (v) bag[key] = v; else delete bag[key]; } };
  let buildPage = null;
  const renderField = (page, key0, label, kind, options, perConfig) => {
    const key = kind === 'framework' && multi ? 'TargetFrameworks' : key0;
    const cfgKey = perConfig ? buildCfg : '';
    const cur = (work[cfgKey] || {})[key] || '';
    const inherited = perConfig && buildCfg ? (work[''][key] || '') : '';
    let input;
    let extra = null;
    if (kind === 'select' || (kind === 'bool' && cfgKey)) {
      input = h('select', {});
      const base = kind === 'bool' ? ['', 'true', 'false'] : options;
      const opts = base.includes(cur) ? base : [...base, cur];
      for (const o of opts) input.appendChild(h('option', { value: o }, o || (cfgKey ? `(same as all configurations${inherited ? `: ${inherited}` : ''})` : '(default)')));
      input.value = cur;
    } else if (kind === 'bool') {
      input = h('input', { type: 'checkbox' });
      input.checked = /^true$/i.test(cur);
    } else if (kind === 'textarea') {
      input = h('textarea', { rows: 3, spellcheck: false });
      input.value = cur;
    } else {
      input = h('input', { type: 'text', spellcheck: false, placeholder: cfgKey ? (inherited ? `same as all configurations: ${inherited}` : 'same as all configurations') : placeholders[key] || '' });
      input.value = cur;
      if (kind === 'framework') {
        const dl = h('datalist', { id: 'ppFrameworks' });
        for (const f of sdks.frameworks || []) dl.appendChild(h('option', { value: f }));
        page.appendChild(dl);
        input.setAttribute('list', 'ppFrameworks');
      }
      if (kind === 'keyfile') {
        const browse = h('button', { class: 'pp-key-browse' }, 'Browse...');
        browse.onclick = async () => { const f = await api.openFileDialog(); if (f) input.value = samePath(dirName(f), projDir) ? baseName(f) : f; };
        const nk = h('button', { class: 'pp-key-new' }, 'New...');
        nk.onclick = async () => {
          const name = await ask('New strong name key file (in the project folder)', `${p.name}.snk`);
          if (!name) return;
          const file = /^([a-zA-Z]:)?[\\/]/.test(name) ? name : `${projDir}${sep()}${name}`;
          if (await api.ws.stat(file).then((x) => x && x.exists)) { status(`${baseName(file)} already exists: pick it with Browse... or choose another name`); return; }
          const res = await api.sln.newKey(file);
          if (res.error) { status(`Could not create the key: ${res.error}`); return; }
          input.value = samePath(dirName(file), projDir) ? baseName(file) : file;
          if (inputs.SignAssembly) inputs.SignAssembly.input.checked = true;
          status(`Created ${baseName(file)} (RSA 1024-bit strong name key)`);
        };
        extra = h('span', { class: 'pp-key-btns' }, browse, nk);
      }
    }
    input.dataset.prop = key;
    inputs[key] = { input, kind, perConfig };
    // with "All configurations": say when a configuration has its own value
    let note = null;
    if (perConfig && !buildCfg) {
      const own = configs.filter((c) => (work[c.key] || {})[key]).map((c) => `${c.config}${c.platform !== 'AnyCPU' ? ` | ${c.platform}` : ''}: ${work[c.key][key]}`);
      if (own.length) note = h('span', { class: 'pp-percfg', title: 'These configurations set their own value' }, own.join(' · '));
    }
    page.appendChild(h('label', { class: `pp-row${kind === 'bool' && !cfgKey ? ' pp-bool' : ''}` }, h('span', {}, kind === 'framework' && multi ? 'Target frameworks' : label), input, extra, note));
  };
  const renderBuild = () => {
    buildPage.innerHTML = '';
    for (const k of Object.keys(inputs)) if (inputs[k].perConfig) delete inputs[k];
    const sel = h('select', { class: 'pp-config' }, h('option', { value: '' }, 'All configurations'));
    for (const c of configs) sel.appendChild(h('option', { value: c.key }, `${c.config} | ${c.platform === 'AnyCPU' ? 'Any CPU' : c.platform}`));
    sel.value = buildCfg;
    sel.onchange = () => { storeBuild(); buildCfg = sel.value; renderBuild(); };
    buildPage.appendChild(h('label', { class: 'pp-row pp-config-row' }, h('span', {}, 'Configuration'), sel));
    if (buildCfg) buildPage.appendChild(h('div', { class: 'dlg-desc' }, `Values set here apply only to ${buildCfg.replace('|', ' | ')} (a PropertyGroup with a Condition); empty ones come from "All configurations".`));
    for (const [key, label, kind, options] of SE_PAGES.find((x) => x[0] === 'Build')[1]) renderField(buildPage, key, label, kind, options, true);
  };
  const resxPath = `${projDir}${sep()}Properties${sep()}Resources.resx`;
  for (const [i, [title, fields]] of SE_PAGES.entries()) {
    const page = h('div', { class: 'pp-page hidden' });
    page.dataset.page = title;
    if (title === 'Debug') {
      const open = h('button', { class: 'pp-debug-open' }, 'Open debug launch profiles UI');
      open.onclick = () => commands.launchProfilesEditor(p.path);
      page.append(h('div', { class: 'dlg-desc' }, 'Launch profiles (Properties/launchSettings.json): command line arguments, working directory, environment variables, app URL, browser; "Executable" profiles start another program.'), open);
    }
    if (title === 'Code Analysis') {
      const run = h('button', { class: 'pp-ca-run' }, 'Run Code Analysis');
      run.onclick = () => commands.runCodeAnalysisProject(p.path);
      const ec = h('button', { class: 'pp-ca-editorconfig' }, 'Configure rules (.editorconfig)');
      ec.onclick = () => sevOpenEditorConfig(p.path);
      page.append(h('div', { class: 'dlg-desc' }, 'The .NET analyzers (CA rules) and code style (IDE rules): which run, how many (Analysis mode), and whether they run on build. Rule severities are set in .editorconfig. Save first: Run Code Analysis uses the saved settings.'), h('div', { class: 'pp-resx-row' }, run, ec));
    }
    if (title === 'Signing') page.append(h('div', { class: 'dlg-desc' }, 'Strong naming: the key file (.snk) signs the assembly. New... creates a key in the project folder.'));
    if (title === 'Resources') {
      const exists = await api.ws.stat(resxPath).then((x) => !!(x && x.exists)).catch(() => false);
      const btn = h('button', { class: 'pp-resx-open' }, exists ? 'Open assembly resources' : 'Create assembly resources');
      btn.onclick = async () => {
        const res = await api.sln.addResources(p.path);
        if (res.error) { status(`Could not add the resources: ${res.error}`); return; }
        if (res.created || res.changed) { log(`${p.name}: ${res.created ? 'created Properties/Resources.resx' : 'Properties/Resources.resx'}${res.changed ? ' with a strongly typed Resources class (generated at build)' : ''}\n`, 'info'); await refreshProject(p.path); }
        btn.textContent = 'Open assembly resources';
        openFile(res.path);
      };
      page.append(h('div', { class: 'dlg-desc' }, `Assembly resources (Properties${sep()}Resources.resx): strings and files compiled into the assembly, used from code through the generated Properties.Resources class.`), h('div', { class: 'pp-resx-row' }, btn, h('span', { class: 'dlg-desc pp-resx-state' }, exists ? 'Properties/Resources.resx exists' : 'The project has no assembly resources yet')));
    }
    if (SE_PER_CONFIG_PAGES.has(title)) { buildPage = page; renderBuild(); } else for (const [key0, label, kind, options] of fields) renderField(page, key0, label, kind, options, false);
    pages.appendChild(page);
    const b = h('button', {}, title);
    b.onclick = () => { tabs.querySelectorAll('button').forEach((x) => x.classList.remove('active')); b.classList.add('active'); pages.querySelectorAll('.pp-page').forEach((x) => x.classList.toggle('hidden', x.dataset.page !== title)); };
    tabs.appendChild(b);
    if (title === (startPage || 'Application') || (!startPage && i === 0)) { b.classList.add('active'); page.classList.remove('hidden'); }
  }
  const body = h('div', { class: 'pp-body' }, tabs, pages);
  makeDialog({
    title: `${p.name} - Properties`, cls: 'dlg-wide pp-dlg', body,
    buttons: ['spacer', { label: 'Save', primary: true, id: 'ppSave', onClick: async (close) => {
      storeBuild();
      // the other pages: straight from their inputs
      for (const [key, { input, kind, perConfig }] of Object.entries(inputs)) {
        if (perConfig) continue;
        const was = orig[key] || '';
        let v = kind === 'bool' ? (input.checked ? 'true' : (/^false$/i.test(was) ? was : '')) : input.value.trim();
        if (kind === 'bool' && input.checked && /^true$/i.test(was)) v = was;
        if (v) work[''][key] = v; else delete work[''][key];
      }
      const diff = (a, b) => { const out = {}; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if ((a[k] || '') !== (b[k] || '')) out[k] = b[k] || ''; return out; };
      const sets = [[null, diff(orig, work[''])], ...configs.map((c) => [c, diff(origPer[c.key] || {}, work[c.key])])].filter(([, ch]) => Object.keys(ch).length);
      close();
      if (!sets.length) { status('No properties changed'); return; }
      const said = [];
      for (const [cfg, changes] of sets) {
        const res = await api.sln.setProps(p.path, changes, cfg ? { config: cfg.config, platform: cfg.platform } : null);
        if (res.error) { log(`${res.error}\n`, 'stderr'); status('Could not save the project file'); return; }
        said.push(`${cfg ? `[${cfg.config}${cfg.platform !== 'AnyCPU' ? ` | ${cfg.platform}` : ''}] ` : ''}${Object.entries(changes).map(([k, v]) => `${k} = ${v || '(removed)'}`).join(', ')}`);
      }
      log(`${p.name}: ${said.join('; ')}\n`, 'info');
      status(`Saved ${p.name} properties (${[...new Set(sets.flatMap(([, ch]) => Object.keys(ch)))].join(', ')})`);
      if (openTab && state.tabs.includes(openTab) && !isDirty(openTab)) { const text = await api.readFile(p.path); openTab.model.setValue(text); openTab.saved = openTab.model.getAlternativeVersionId(); openTab.diskVersion = text; renderTabs(); }
      await refreshProject(p.path);
      renderStartupSelect();
    } }, { label: 'Cancel', onClick: (close) => close() }]
  });
}

// ---------------- Rename / User Secrets ----------------
async function seRenameProject(p) {
  const n = await ask(`Rename project ${p.name} (the project file and its entry in the solution; references are updated)`, p.name);
  if (!n || n === p.name) return;
  const openTab = state.tabs.find((t) => samePath(t.path, p.path));
  if (openTab && isDirty(openTab)) { status(`Save or close ${baseName(p.path)} first`); return; }
  const r = await api.sln.rename(SOL.model.path || null, p.path, n, projects().filter((x) => x !== p).map((x) => x.path));
  if (r.error) { log(`Rename failed: ${r.error}\n`, 'stderr'); status(`Rename failed: ${r.error}`); return; }
  if (openTab) { await closeTab(openTab); await openFile(r.path); }
  const wasStartup = SOL.startup && samePath(SOL.startup, p.path);
  if (wasStartup) store(`startup:${SOL.model.path || state.root}`, r.path);
  if (state.expanded.has(`proj:${p.path}`)) { state.expanded.delete(`proj:${p.path}`); state.expanded.add(`proj:${r.path}`); saveExpanded(); }
  const un = load(unloadKey(), null);
  if (un) store(unloadKey(), un.map((x) => (samePath(x, p.path) ? r.path : x)));
  log(`Renamed ${p.name} to ${n}${r.changed.length ? ` (updated ${r.changed.map(baseName).join(', ')})` : ''}\n`, 'info');
  await reloadSolution();
  status(`Renamed ${p.name} to ${n}`);
}
async function seUserSecrets(p) {
  if (!p) return status('Select a project in Solution Explorer first');
  const openTab = state.tabs.find((t) => samePath(t.path, p.path));
  if (openTab && isDirty(openTab)) return status(`Save or close ${baseName(p.path)} first`);
  const r = await api.sln.userSecrets(p.path);
  if (r.error) { log(`Manage User Secrets: ${r.error}\n`, 'stderr'); return; }
  if (r.created) {
    log(`Added <UserSecretsId>${r.id}</UserSecretsId> to ${baseName(p.path)}\n`, 'info');
    if (openTab && !isDirty(openTab)) { const text = await api.readFile(p.path); openTab.model.setValue(text); openTab.saved = openTab.model.getAlternativeVersionId(); openTab.diskVersion = text; }
    await refreshProject(p.path);
  }
  await openFile(r.file);
  status(`User secrets of ${p.name}: ${r.file}`);
}

// ---------------- solution filters / build order ----------------
commands.saveSolutionFilter = async () => {
  if (!SOL.model || !SOL.model.path) return status('Open a solution first');
  const n = await ask(`Save As Solution Filter: the ${loadedProjects().length} loaded project(s) of ${SOL.model.name}`, `${SOL.model.filterName || SOL.model.name}.slnf`);
  if (!n) return;
  const file = `${dirName(SOL.model.path)}${sep()}${/\.slnf$/i.test(n) ? n : `${n}.slnf`}`;
  const r = await api.sln.writeFilter(file, SOL.model.path, loadedProjects().map((p) => p.path));
  if (r.error) { log(`${r.error}\n`, 'stderr'); return; }
  const unloaded = projects().filter((p) => p.unloaded).map((p) => p.path);
  SOL.model.filterPath = file;
  SOL.model.filterName = baseName(file).replace(/\.slnf$/i, '');
  SOL.model.filter = loadedProjects().map((p) => p.path);
  store(unloadKey(), unloaded);
  $('#projectBadge').textContent = `Solution · ${SOL.model.name} (filter: ${SOL.model.filterName})`;
  log(`Saved solution filter ${file} (${SOL.model.filter.length} project${SOL.model.filter.length === 1 ? '' : 's'})\n`, 'info');
  status(`Saved ${baseName(file)}`);
};
// Visual Studio's Project Dependencies > Build Order: projects ordered so that each comes after what it references
function seBuildOrder() {
  const list = loadedProjects();
  const order = [];
  const state2 = new Map();
  let cycle = null;
  const visit = (p, trail) => {
    if (state2.get(p) === 2) return;
    if (state2.get(p) === 1) { cycle = cycle || [...trail, p].map((x) => x.name).join(' → '); return; }
    state2.set(p, 1);
    for (const ref of [...((p.info && p.info.references) || []), ...(p.deps || [])]) { const d = projectByPath(ref); if (d && !d.unloaded) visit(d, [...trail, p]); }
    state2.set(p, 2);
    order.push(p);
  };
  for (const p of [...list].sort((a, b) => a.name.localeCompare(b.name))) visit(p, []);
  return { order, cycle };
}
commands.projectBuildOrder = () => {
  if (!SOL.model) return status('Open a solution first');
  const { order, cycle } = seBuildOrder();
  const list = h('ol', { class: 'pp-order' });
  for (const p of order) {
    const deps = [...new Set([...((p.info && p.info.references) || []), ...(p.deps || [])].map((r) => projectByPath(r)).filter(Boolean))];
    list.appendChild(h('li', {}, h('b', {}, p.name), deps.length ? h('span', { class: 'dlg-desc' }, ` — depends on ${deps.map((d) => `${d.name}${d.unloaded ? ' (unloaded)' : ''}`).join(', ')}`) : null));
  }
  const unloaded = projects().filter((p) => p.unloaded);
  makeDialog({
    title: 'Project Build Order', body: h('div', {}, h('div', { class: 'dlg-desc' }, 'Projects build in this order (from their project references):'), list,
      cycle ? h('div', { class: 'dlg-desc pp-warn' }, `Circular reference: ${cycle}`) : null,
      unloaded.length ? h('div', { class: 'dlg-desc' }, `Not built (unloaded): ${unloaded.map((p) => p.name).join(', ')}`) : null),
    buttons: ['spacer', { label: 'Close', primary: true, onClick: (close) => close() }]
  });
};

// ---------------- Sync with Active Document (Ctrl+[, S) ----------------
commands.syncActiveDocument = async () => {
  const f = state.active && state.active.path;
  if (!f || !state.root) return status('No active document');
  showSideSolution();
  if ($('#treeFilter').value) $('#treeFilter').value = '';
  const solutionView = SOL.model && SOL.view === 'solution';
  let top = state.root;
  if (solutionView) {
    const p = owningProject(dirName(f));
    if (!p) return status(`${baseName(f)} is not in a project of the solution`);
    state.expanded.add(`sln:${SOL.model.path || state.root}`);
    for (let parent = p.parent; parent; parent = (SOL.model.items.find((i) => i.id === parent) || {}).parent) state.expanded.add(`sf:${SOL.model.path}:${parent}`);
    state.expanded.add(`proj:${p.path}`);
    top = dirName(p.path);
  } else if (!seInside(f, state.root)) return status(`${baseName(f)} is outside the folder`);
  for (let d = dirName(f); d && normPathKey(d).length > normPathKey(top).length; d = dirName(d)) state.expanded.add(d);
  saveExpanded();
  state.selectedPath = f;
  SOL.selectedKey = null;
  await renderTree();
  const row = [...$$('#tree .tree-row')].find((r) => r.dataset.path === f);
  if (row) { $$('#tree .tree-row.selected').forEach((r) => r.classList.remove('selected')); row.classList.add('selected'); row.scrollIntoView({ block: 'nearest' }); }
  status(row ? `Selected ${baseName(f)} in Solution Explorer` : `${baseName(f)} is hidden (excluded from the project?)`);
};

// ---------------- commands for menus / palette ----------------
const seSelected = () => projectByPath(SOL.selectedProject || '') || projectByPath(SOL.startup || '');
Object.assign(commands, {
  projectProperties: () => seProperties(seSelected()),
  manageUserSecrets: () => seUserSecrets(seSelected()),
  unloadProject: () => { const p = seSelected(); if (p) seSetUnloaded([p], true); else status('Select a project in Solution Explorer first'); },
  reloadProject: () => { const p = projectByPath(SOL.selectedProject || ''); if (p && p.unloaded) seSetUnloaded([p], false); else status('Select an unloaded project in Solution Explorer first'); },
  loadAllProjects: () => seSetUnloaded(projects(), false),
  renameProject: () => { const p = seSelected(); if (p) seRenameProject(p); else status('Select a project in Solution Explorer first'); }
});

// toolbar: Show All Files, Sync with Active Document
(function seToolbar() {
  const collapse = $('#btnCollapse');
  const all = h('button', { id: 'btnShowAll', title: 'Show All Files', class: SOL.showAll ? 'active' : '' }, '▤');
  all.onclick = () => commands.toggleShowAllFiles();
  const sync = h('button', { id: 'btnSyncActive', title: 'Sync with Active Document (Ctrl+[, S)' }, '⇆');
  sync.onclick = () => commands.syncActiveDocument();
  collapse.before(sync, all);
})();

window.SE = SE;
window.seGlob = seGlob;
