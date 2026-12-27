// Nova IDE - Visual Studio's Configuration Manager and Project Dependencies: solution configurations x platforms,
// per project the configuration / platform it builds with and whether it builds at all, new / renamed / removed
// solution configurations and platforms, the active platform box, and build dependencies without project references.
// .sln (GlobalSection ProjectConfigurationPlatforms, ProjectSection(ProjectDependencies)) and .slnx (<BuildType/Platform/
// Build Solution=".." Project=".."/>, <BuildDependency/>) are both read and written (main/solution.js).
'use strict';

const CM = { work: null };
const CM_PLATFORMS = ['Any CPU', 'x64', 'x86', 'ARM64'];
const cmSlnPath = () => (SOL.model && SOL.model.path) || null;
const cmPlatformsOf = (scs) => [...new Set(scs.map((s) => s.split('|')[1]))];
const cmConfigsOf = (scs) => [...new Set(scs.map((s) => s.split('|')[0]))];
const cmActive = () => `${$('#config').value || 'Debug'}|${($('#platform') && $('#platform').value) || 'Any CPU'}`;

// ---------------- the active platform box (next to Debug / Release) ----------------
(function cmToolbar() {
  const cfg = $('#config');
  const plat = h('select', { id: 'platform', title: 'Solution Platforms' });
  cfg.after(plat);
  plat.classList.add('hidden');
  const remember = () => { if (cmSlnPath()) store(`slnConfig:${cmSlnPath()}`, { cfg: cfg.value, plat: plat.value }); };
  cfg.addEventListener('change', () => {
    if (cfg.value === '__cm') { cfg.value = cfg.dataset.last || 'Debug'; commands.configurationManager(); return; }
    cfg.dataset.last = cfg.value;
    remember();
  });
  plat.addEventListener('change', () => {
    if (plat.value === '__cm') { plat.value = plat.dataset.last || 'Any CPU'; commands.configurationManager(); return; }
    plat.dataset.last = plat.value;
    remember();
  });
})();
// called by renderConfigs (solution.js) after a solution loads
function cmRenderPlatforms(saved) {
  const sel = $('#platform');
  if (!sel) return;
  const scs = (SOL.model && SOL.model.solutionConfigs) || [];
  const list = cmPlatformsOf(scs);
  sel.innerHTML = '';
  for (const p of list) sel.appendChild(h('option', { value: p }, p));
  if (cmSlnPath()) sel.appendChild(h('option', { value: '__cm' }, 'Configuration Manager...'));
  const want = (saved && saved.plat) || sel.dataset.last;
  sel.value = list.includes(want) ? want : list[0] || '';
  sel.dataset.last = sel.value;
  sel.classList.toggle('hidden', !cmSlnPath() || !list.length);
}

// what a project builds with in the active solution configuration
function cmProjectBuild(projPath, sc = cmActive()) {
  const p = projectByPath(projPath);
  const e = p && p.cfgMap && p.cfgMap[sc];
  if (!e) return { cfg: sc.split('|')[0], plat: null, build: true };
  return { cfg: e.cfg || sc.split('|')[0], plat: e.plat && !/^any ?cpu$/i.test(e.plat) ? e.plat : null, build: e.build !== false };
}

// Build / Rebuild / Clean Solution: the solution platform goes with the configuration (only for solutions with more
// than "Any CPU", so MSBuild's default stays what it was)
const cmOrigCommandFor = commandFor;
commandFor = function (kind) { // eslint-disable-line no-func-assign
  const c = cmOrigCommandFor(kind);
  if (!c || !['build', 'rebuild', 'clean'].includes(kind) || !cmSlnPath()) return c;
  const plat = $('#platform') && $('#platform').value;
  const plats = cmPlatformsOf(SOL.model.solutionConfigs || []);
  if (!plat || plat === '__cm' || (plats.length <= 1 && plat === 'Any CPU')) return c;
  const target = [cmSlnPath(), typeof SE !== 'undefined' && SE.filterFile].filter(Boolean).map((t) => quote(t)).find((t) => c.includes(t));
  return target ? c.replace(target, `${target} -p:Platform=${quote(plat)}`) : c;
};

// ---------------- Configuration Manager ----------------
function cmCopyWork() {
  const pj = {};
  for (const p of projects()) pj[p.path] = { map: JSON.parse(JSON.stringify(p.cfgMap || {})), deps: [...(p.deps || [])] };
  return { solutionConfigs: [...(SOL.model.solutionConfigs || [])], projects: pj };
}
function cmAddSolutionConfig(w, name, copyFrom, makeProjectConfigs) {
  if (cmConfigsOf(w.solutionConfigs).some((c) => c.toLowerCase() === name.toLowerCase())) return `"${name}" already exists`;
  for (const pl of cmPlatformsOf(w.solutionConfigs)) {
    const sc = `${name}|${pl}`;
    w.solutionConfigs.push(sc);
    for (const pm of Object.values(w.projects)) {
      const src = pm.map[`${copyFrom}|${pl}`];
      pm.map[sc] = src ? { ...src, cfg: makeProjectConfigs ? name : src.cfg } : { cfg: name, plat: 'Any CPU', build: true, deploy: false };
    }
  }
  return null;
}
function cmAddSolutionPlatform(w, name, copyFrom, makeProjectPlatforms) {
  if (cmPlatformsOf(w.solutionConfigs).some((c) => c.toLowerCase() === name.toLowerCase())) return `"${name}" already exists`;
  for (const b of cmConfigsOf(w.solutionConfigs)) {
    const sc = `${b}|${name}`;
    w.solutionConfigs.push(sc);
    for (const pm of Object.values(w.projects)) {
      const src = pm.map[`${b}|${copyFrom}`];
      pm.map[sc] = src ? { ...src, plat: makeProjectPlatforms ? name : src.plat } : { cfg: b, plat: makeProjectPlatforms ? name : 'Any CPU', build: true, deploy: false };
    }
  }
  return null;
}
function cmRemove(w, which, name) { // which: 0 = configuration, 1 = platform
  const left = w.solutionConfigs.filter((sc) => sc.split('|')[which] !== name);
  if (!left.length) return 'A solution needs at least one configuration and platform';
  w.solutionConfigs = left;
  for (const pm of Object.values(w.projects)) for (const k of Object.keys(pm.map)) if (k.split('|')[which] === name) delete pm.map[k];
  return null;
}
function cmRename(w, which, from, to) {
  if ((which ? cmPlatformsOf : cmConfigsOf)(w.solutionConfigs).some((c) => c.toLowerCase() === to.toLowerCase())) return `"${to}" already exists`;
  const ren = (sc) => { const parts = sc.split('|'); if (parts[which] === from) parts[which] = to; return parts.join('|'); };
  w.solutionConfigs = w.solutionConfigs.map(ren);
  for (const pm of Object.values(w.projects)) pm.map = Object.fromEntries(Object.entries(pm.map).map(([k, v]) => [ren(k), v]));
  return null;
}

commands.configurationManager = () => {
  if (!cmSlnPath()) return status('Configuration Manager needs a solution (.sln / .slnx)');
  const w = cmCopyWork();
  CM.work = w;
  let activeCfg = $('#config').value;
  let activePlat = $('#platform').value;
  const body = h('div', { class: 'cm-body' });
  const msg = h('div', { class: 'dlg-desc cm-msg' });
  const inline = h('div', { class: 'cm-inline hidden' });
  const top = h('div', { class: 'cm-top' });
  const grid = h('table', { class: 'cm-grid' });
  body.append(top, inline, grid, msg);

  const showInline = (kind, which) => {
    inline.innerHTML = '';
    inline.classList.remove('hidden');
    const label = which ? 'platform' : 'configuration';
    const existing = which ? cmPlatformsOf(w.solutionConfigs) : cmConfigsOf(w.solutionConfigs);
    if (kind === 'new') {
      const name = h('input', { type: 'text', class: 'cm-new-name', placeholder: which ? 'x64' : 'Staging', spellcheck: false });
      const from = h('select', { class: 'cm-new-from' }, ...existing.map((x) => h('option', { value: x }, x)));
      from.value = which ? activePlat : activeCfg;
      const mk = h('input', { type: 'checkbox', class: 'cm-new-create', checked: true });
      const ok = h('button', { class: 'primary cm-new-ok' }, 'OK');
      const cancel = h('button', {}, 'Cancel');
      ok.onclick = () => {
        const n = name.value.trim();
        if (!/^[^|"<>]+$/.test(n)) { msg.textContent = `Type a name for the new solution ${label}`; return; }
        const err = which ? cmAddSolutionPlatform(w, n, from.value, mk.checked) : cmAddSolutionConfig(w, n, from.value, mk.checked);
        if (err) { msg.textContent = err; return; }
        if (which) activePlat = n; else activeCfg = n;
        inline.classList.add('hidden');
        msg.textContent = `Added the solution ${label} "${n}"`;
        render();
      };
      cancel.onclick = () => { inline.classList.add('hidden'); render(); };
      inline.append(h('b', {}, `New Solution ${which ? 'Platform' : 'Configuration'}`),
        h('label', {}, 'Name ', name), h('label', {}, 'Copy settings from ', from),
        h('label', {}, mk, ` Create new project ${which ? 'platforms' : 'configurations'}`), ok, cancel);
      focusIfIdle(name);
    } else {
      inline.append(h('b', {}, `Edit Solution ${which ? 'Platforms' : 'Configurations'}`));
      for (const x of existing) {
        const ren = h('button', { class: 'cm-ren' }, 'Rename');
        const rem = h('button', { class: 'cm-rem' }, 'Remove');
        const row = h('div', { class: 'cm-edit-row' }, h('span', { class: 'cm-edit-name' }, x), ren, rem);
        row.dataset.name = x;
        rem.onclick = () => {
          const err = cmRemove(w, which, x);
          if (err) { msg.textContent = err; return; }
          if (which && activePlat === x) activePlat = cmPlatformsOf(w.solutionConfigs)[0];
          if (!which && activeCfg === x) activeCfg = cmConfigsOf(w.solutionConfigs)[0];
          msg.textContent = `Removed "${x}"`;
          showInline('edit', which); render();
        };
        ren.onclick = () => {
          const input = h('input', { type: 'text', value: x, class: 'cm-ren-input', spellcheck: false });
          const ok = h('button', { class: 'primary cm-ren-ok' }, 'OK');
          row.replaceChildren(input, ok);
          focusIfIdle(input);
          ok.onclick = () => {
            const to = input.value.trim();
            if (!to || to === x) { showInline('edit', which); return; }
            const err = cmRename(w, which, x, to);
            if (err) { msg.textContent = err; return; }
            if (which && activePlat === x) activePlat = to;
            if (!which && activeCfg === x) activeCfg = to;
            msg.textContent = `Renamed "${x}" to "${to}"`;
            showInline('edit', which); render();
          };
        };
        inline.append(row);
      }
      const close = h('button', {}, 'Close');
      close.onclick = () => { inline.classList.add('hidden'); render(); };
      inline.append(close);
    }
  };

  const render = () => {
    const cfgs = cmConfigsOf(w.solutionConfigs);
    const plats = cmPlatformsOf(w.solutionConfigs);
    if (!cfgs.includes(activeCfg)) activeCfg = cfgs[0];
    if (!plats.includes(activePlat)) activePlat = plats[0];
    const sc = `${activeCfg}|${activePlat}`;
    top.innerHTML = '';
    const pick = (id, list, value, which) => {
      const s = h('select', { id }, ...list.map((x) => h('option', { value: x }, x)), h('option', { value: '__new' }, '<New...>'), h('option', { value: '__edit' }, '<Edit...>'));
      s.value = value;
      s.onchange = () => {
        if (s.value === '__new' || s.value === '__edit') { const k = s.value === '__new' ? 'new' : 'edit'; s.value = value; showInline(k, which); return; }
        if (which) activePlat = s.value; else activeCfg = s.value;
        render();
      };
      return s;
    };
    top.append(h('label', {}, 'Active solution configuration: ', pick('cmCfg', cfgs, activeCfg, 0)), h('label', {}, 'Active solution platform: ', pick('cmPlat', plats, activePlat, 1)));
    grid.innerHTML = '';
    grid.append(h('thead', {}, h('tr', {}, h('th', {}, 'Project'), h('th', {}, 'Configuration'), h('th', {}, 'Platform'), h('th', {}, 'Build'), h('th', { title: 'Build Solution also deploys these projects (dotnet publish with their publish profile)' }, 'Deploy'))));
    const tb = h('tbody');
    const allCfgs = [...new Set(['Debug', 'Release', ...cfgs, ...Object.values(w.projects).flatMap((pm) => Object.values(pm.map).map((e) => e.cfg))])].filter(Boolean);
    const allPlats = [...new Set([...CM_PLATFORMS, ...plats, ...Object.values(w.projects).flatMap((pm) => Object.values(pm.map).map((e) => e.plat))])].filter(Boolean);
    for (const p of projects().filter((x) => !(x.info && x.info.kind === 'shared'))) {
      const pm = w.projects[p.path];
      const e = pm.map[sc] || (pm.map[sc] = { cfg: activeCfg, plat: 'Any CPU', build: true, deploy: false });
      const c = h('select', { class: 'cm-pcfg' }, ...allCfgs.map((x) => h('option', { value: x }, x)));
      c.value = e.cfg;
      c.onchange = () => { e.cfg = c.value; };
      const pl = h('select', { class: 'cm-pplat' }, ...allPlats.map((x) => h('option', { value: x }, x)));
      pl.value = e.plat || 'Any CPU';
      pl.onchange = () => { e.plat = pl.value; };
      const b = h('input', { type: 'checkbox', class: 'cm-pbuild', checked: !!e.build });
      b.onchange = () => { e.build = b.checked; };
      const dp = h('input', { type: 'checkbox', class: 'cm-pdeploy', checked: !!e.deploy, title: cmDeployable(p) ? 'Deploy (publish) when the solution builds' : 'Only SDK-style .NET projects deploy' });
      dp.onchange = () => { e.deploy = dp.checked; };
      const tr = h('tr', {}, h('td', {}, `${p.name}${p.unloaded ? ' (unloaded)' : ''}`), h('td', {}, c), h('td', {}, pl), h('td', { class: 'cm-c' }, b), h('td', { class: 'cm-c' }, dp));
      tr.dataset.project = p.path;
      if (!cmDeployable(p)) dp.disabled = true;
      if (p.unloaded) [c, pl, b, dp].forEach((x) => { x.disabled = true; });
      tb.append(tr);
    }
    grid.append(tb);
  };
  render();
  makeDialog({
    title: 'Configuration Manager', cls: 'dlg-wide cm-dlg', body,
    buttons: [h('span', { class: 'dlg-desc' }, baseName(cmSlnPath())), 'spacer', { label: 'Save', primary: true, id: 'cmSave', onClick: async (close) => {
      const r = await api.sln.saveConfig(cmSlnPath(), w);
      if (r.error) { msg.textContent = r.error; return; }
      close();
      store(`slnConfig:${cmSlnPath()}`, { cfg: activeCfg, plat: activePlat });
      await reloadSolution();
      status(r.changed ? `Saved the configurations to ${baseName(cmSlnPath())} (active: ${activeCfg} | ${activePlat})` : 'No configuration changes');
    } }, { label: 'Cancel', onClick: (close) => close() }]
  });
};

// ---------------- Project Dependencies ----------------
function cmReferences(p) { return ((p.info && p.info.references) || []).map((r) => projectByPath(r)).filter(Boolean); }
// would p depending on d create a cycle (through references and dependencies)?
function cmWouldCycle(w, p, d) {
  const seen = new Set();
  const visit = (x) => {
    if (x === p) return true;
    if (seen.has(x)) return false;
    seen.add(x);
    const deps = [...cmReferences(x), ...((w.projects[x.path] && w.projects[x.path].deps) || []).map((y) => projectByPath(y)).filter(Boolean)];
    return deps.some(visit);
  };
  return visit(d);
}
commands.projectDependencies = (projPath) => {
  if (!cmSlnPath()) return status('Project Dependencies needs a solution (.sln / .slnx)');
  const w = cmCopyWork();
  let cur = projectByPath(projPath || SOL.selectedProject || '') || projects()[0];
  if (!cur) return status('The solution has no projects');
  const body = h('div', { class: 'cm-body' });
  const sel = h('select', { id: 'pdProject' }, ...projects().filter((x) => !(x.info && x.info.kind === 'shared')).map((p) => h('option', { value: p.path }, p.name)));
  const list = h('div', { class: 'pd-list' });
  const msg = h('div', { class: 'dlg-desc cm-msg' });
  body.append(h('label', {}, 'Projects: ', sel), h('div', { class: 'dlg-desc' }, 'Depends on:'), list, msg);
  const render = () => {
    sel.value = cur.path;
    list.innerHTML = '';
    const refs = cmReferences(cur);
    const deps = w.projects[cur.path].deps;
    for (const o of projects().filter((x) => x !== cur && !(x.info && x.info.kind === 'shared'))) {
      const isRef = refs.includes(o);
      const cb = h('input', { type: 'checkbox', checked: isRef || deps.some((d) => samePath(d, o.path)), disabled: isRef });
      cb.onchange = () => {
        if (cb.checked && cmWouldCycle(w, cur, o)) { cb.checked = false; msg.textContent = `${o.name} already depends on ${cur.name}: this would make a circular dependency`; return; }
        w.projects[cur.path].deps = cb.checked ? [...deps.filter((d) => !samePath(d, o.path)), o.path] : deps.filter((d) => !samePath(d, o.path));
        msg.textContent = '';
        render();
      };
      const row = h('label', { class: 'pd-row' }, cb, ` ${o.name}`, isRef ? h('span', { class: 'dlg-desc' }, ' (project reference)') : null);
      row.dataset.project = o.path;
      list.append(row);
    }
  };
  sel.onchange = () => { cur = projectByPath(sel.value); render(); };
  render();
  makeDialog({
    title: 'Project Dependencies', cls: 'pd-dlg', body,
    buttons: ['spacer', { label: 'Save', primary: true, id: 'pdSave', onClick: async (close) => {
      const r = await api.sln.saveConfig(cmSlnPath(), w);
      if (r.error) { msg.textContent = r.error; return; }
      close();
      await reloadSolution();
      status(r.changed ? `Saved the project dependencies to ${baseName(cmSlnPath())}` : 'No dependency changes');
    } }, { label: 'Cancel', onClick: (close) => close() }]
  });
};

window.CM = CM;
window.cmProjectBuild = cmProjectBuild;

// ---------------- Deploy (Phase 54) ----------------
// projects ticked in the Deploy column of the active solution configuration are published after Build Solution
// (and by Build ▸ Deploy Solution): with their first publish profile (Properties/PublishProfiles/*.pubxml), or to
// bin/<configuration>/publish
const cmDeployable = (p) => !!(p && /\.(cs|vb|fs)proj$/i.test(p.path) && !(p.info && p.info.kind === 'shared'));
function cmDeployProjects(sc = cmActive()) {
  return projects().filter((p) => cmDeployable(p) && !p.unloaded && p.cfgMap && p.cfgMap[sc] && p.cfgMap[sc].deploy);
}
async function cmDeployOne(p) {
  const pb = cmProjectBuild(p.path);
  const files = (await api.ws.listFiles(`${dirName(p.path)}${sep()}Properties${sep()}PublishProfiles`).catch(() => [])).filter((f) => /\.pubxml$/i.test(f)).sort();
  const profile = files.length ? baseName(files[0]).replace(/\.pubxml$/i, '') : null;
  const cmd = `dotnet publish ${quote(p.path)} -c ${pb.cfg}${pb.plat ? ` -p:Platform=${quote(pb.plat)}` : ''}${profile ? ` -p:PublishProfile=${quote(profile)}` : ''}`;
  log(`------ Deploy started: Project: ${p.name}, Configuration: ${pb.cfg}${profile ? `, Publish profile: ${profile}` : ''} ------\n`, 'info');
  const code = await exec('deploy', cmd, {}, dirName(p.path));
  return { p, code, profile };
}
async function cmDeploySolution() {
  const list = cmDeployProjects();
  if (!list.length) { status('No project is set to deploy in this configuration (Configuration Manager ▸ Deploy)'); log('No project is set to deploy in the active solution configuration: tick Deploy in Build ▸ Configuration Manager.\n', 'info'); return { ok: 0, failed: 0 }; }
  showPanel('output');
  let ok = 0, failed = 0;
  for (const p of list) { const r = await cmDeployOne(p); if (r.code === 0) ok++; else failed++; }
  log(`========== Deploy: ${ok} succeeded, ${failed} failed, 0 skipped ==========\n`, failed ? 'stderr' : 'info');
  status(`Deploy: ${ok} succeeded, ${failed} failed`);
  return { ok, failed };
}
commands.deploySolution = () => cmDeploySolution();
{
  const cmBuildBase = commands.build;
  commands.build = async (...a) => {
    const code = await cmBuildBase(...a);
    if (code === 0 && cmSlnPath() && cmDeployProjects().length) await cmDeploySolution();
    return code;
  };
}
