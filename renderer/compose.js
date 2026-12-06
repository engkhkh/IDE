// Nova IDE - Docker Compose as a startup target ("🐳 Docker Compose" in the startup box, like Visual Studio's
// docker-compose project): F5 builds the .NET services' projects here, starts the whole app with
// `docker compose up` (main/compose.js) and debugs the startup project's service — or the services a compose
// launch profile marks "StartDebugging" — every one of them, each with its own debugger, like Visual Studio's
// multiple-service debugging (the Call Stack and Threads show them side by side, output as "[service] ...") —
// while the other .NET services run without the debugger and the rest start as written. Ctrl+F5 runs everything
// without the debugger. Stop: `compose down`. Diagnostic Tools shows every container's CPU and memory.
'use strict';

const CMP = { file: null, active: false, up: null, runId: null };
const cmpKey = () => `compose:${state.root || ''}`;
const cmpDocker = () => state.settings.dockerPath || 'docker';

async function cmpDetect() {
  const dirs = [SOL.model && SOL.model.path ? dirName(SOL.model.path) : null, state.root].filter(Boolean);
  CMP.file = dirs.length ? await api.compose.find([...new Set(dirs)]) : null;
  CMP.active = !!(CMP.file && load(cmpKey(), false));
  renderStartupSelect();
}
bus.on('solution', () => cmpDetect());
bus.on('folder', () => setTimeout(cmpDetect, 0));

// startup box: a "Docker Compose" entry when the folder has a compose file
const cmpOrigRender = renderStartupSelect;
renderStartupSelect = function (...a) { // eslint-disable-line no-func-assign
  const r = cmpOrigRender.apply(this, a);
  const sel = $('#startupSelect');
  if (!CMP.file) return r;
  sel.classList.remove('hidden');
  const g = document.createElement('optgroup');
  g.label = 'Docker Compose';
  const o = document.createElement('option');
  o.value = 'cmp:'; o.textContent = `🐳 Docker Compose (${baseName(CMP.file)})`;
  g.appendChild(o);
  const st = document.createElement('option');
  st.value = 'cmp::settings'; st.textContent = 'Docker Compose Launch Settings...';
  g.appendChild(st);
  sel.appendChild(g);
  if (CMP.active) sel.value = 'cmp:';
  if (!DBG.root) $('#runLabel').textContent = window.startLabel();
  if (CMP.active) $('#lpProfile').classList.add('hidden');
  return r;
};
const cmpOrigChange = $('#startupSelect').onchange;
$('#startupSelect').onchange = (e) => {
  if (e.target.value === 'cmp::settings') { renderStartupSelect(); cmpShowSettings(); return; }
  if (e.target.value === 'cmp:') {
    CMP.active = true; store(cmpKey(), true);
    if (typeof MS !== 'undefined' && MS.active) msSetActive(null);
    renderStartupSelect();
    status('Startup: Docker Compose');
    return;
  }
  if (CMP.active) { CMP.active = false; store(cmpKey(), false); }
  return cmpOrigChange(e);
};
const cmpOrigLabel = window.startLabel;
window.startLabel = () => (CMP.active ? 'Docker Compose' : cmpOrigLabel());
const cmpOrigLpRender = lpRender;
lpRender = async function (...a) { await cmpOrigLpRender.apply(this, a); if (CMP.active) $('#lpProfile').classList.add('hidden'); }; // eslint-disable-line no-func-assign

// what to start: a DockerCompose launch profile's serviceActions, else the startup project's service (debugged)
const cmpProfKey = () => `composeProfile:${state.root || ''}`;
function cmpPlan(cfg, debug) {
  const dotnet = cfg.services.filter((s) => s.project);
  const chosen = load(cmpProfKey(), null);
  const prof = cfg.profiles.find((p) => p.name === chosen) || cfg.profiles[0] || null;
  const actions = {};
  for (const s of dotnet) actions[s.name] = 'StartWithoutDebugging';
  if (prof && prof.serviceActions) Object.assign(actions, prof.serviceActions);
  else {
    const main = dotnet.find((s) => SOL.startup && samePath(s.project, SOL.startup)) || dotnet[0];
    if (main) actions[main.name] = 'StartDebugging';
  }
  if (!debug) for (const k of Object.keys(actions)) if (actions[k] === 'StartDebugging') actions[k] = 'StartWithoutDebugging';
  // the first debugger is the main one (its end ends debugging): the profile's browser service, else the startup project's
  const mainName = (prof && prof.serviceName) || ((dotnet.find((s) => SOL.startup && samePath(s.project, SOL.startup)) || {}).name);
  const debugServices = dotnet.filter((s) => actions[s.name] === 'StartDebugging').sort((x, y) => (y.name === mainName) - (x.name === mainName));
  const debugService = debugServices[0] || null;
  const browserService = (prof && prof.serviceName && cfg.services.find((s) => s.name === prof.serviceName)) || debugService || dotnet.find((s) => actions[s.name] === 'StartWithoutDebugging') || null;
  // services the profile leaves out: start only the others (compose still brings their depends_on)
  const only = cfg.services.some((s) => actions[s.name] === 'DoNotStart') ? cfg.services.filter((s) => actions[s.name] !== 'DoNotStart').map((s) => s.name) : null;
  return { dotnet: dotnet.filter((s) => actions[s.name] !== 'DoNotStart'), actions, debugService, debugServices, browserService, prof, only };
}
function cmpBrowserUrl(prof, c) {
  if (!prof || !prof.launchBrowser || !c || !c.ports.length) return null;
  const port = (c.ports.find((p) => p.container === 8080) || c.ports.find((p) => p.container === 80) || c.ports[0]).host;
  const lu = prof.launchUrl || '{Scheme}://localhost:{ServicePort}';
  return lu.replace(/\{Scheme\}/g, 'http').replace(/\{ServiceHost\}/g, 'localhost').replace(/\{ServicePort\}/g, String(port)).replace(/\{ServiceIPAddress\}/g, 'localhost');
}
async function cmpBuildTarget(csproj, cfgName) {
  const code = await exec('build', `dotnet build "${csproj}" -c ${cfgName}`);
  if (code !== 0) return null;
  const t = await api.capture(`dotnet msbuild "${csproj}" -getProperty:TargetPath -p:Configuration=${cfgName}`, dirName(csproj));
  return (t.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || null;
}

async function cmpStart(debug) {
  if (CMP.up || CMP.starting) return status('Docker Compose is already running: stop it first (Shift+F5)');
  CMP.starting = true;
  try {
    await saveAll();
    showPanel('output');
    log(`\n------ Docker Compose: ${baseName(CMP.file)} (${debug ? 'debugging' : 'without debugging'}) ------\n`, 'info');
    const cfg = await api.compose.config(CMP.file, cmpDocker());
    if (cfg.error) { log(`${cfg.error}\n`, 'stderr'); return status(cfg.error); }
    const plan = cmpPlan(cfg, debug);
    if (!plan.dotnet.length) { log('No service is built from a Dockerfile in a .NET project folder: nothing to debug (use the Containers window to run it).\n', 'stderr'); return null; }
    const cfgName = $('#config').value || 'Debug';
    const services = [];
    for (const s of plan.dotnet) {
      const target = await cmpBuildTarget(s.project, cfgName);
      if (!target) { status(`Build failed: ${baseName(s.project)}`); return null; }
      services.push({ name: s.name, project: s.project, targetPath: target });
    }
    const dbg = await ctdLocalDebugger();
    if (!dbg) return status('The .NET debugger (netcoredbg) is needed');
    if (plan.prof) log(`Launch profile: ${plan.prof.name}${plan.only ? ` (not started: ${cfg.services.filter((s) => !plan.only.includes(s.name)).map((s) => s.name).join(', ')})` : ''}\n`, 'info');
    const r = await api.compose.up({ file: CMP.file, services, only: plan.only, localDebugger: dbg, dockerPath: cmpDocker() });
    if (r.error) { log(`${r.error}\n`, 'stderr'); return status(r.error); }
    CMP.up = { ...r, plan, services, debug };
    for (const c of r.containers) log(`  ${c.service}: ${c.name}${c.ports.length ? ` (${c.ports.map((p) => `localhost:${p.host} → ${p.container}`).join(', ')})` : ''}\n`, 'info');
    bus.emit('composeUp', CMP.up);
    // the .NET programs that run without the debugger
    for (const s of services) {
      if (plan.debugServices.some((d) => d.name === s.name)) continue;
      const c = r.containers.find((x) => x.service === s.name);
      if (!c) continue;
      if (!debug && plan.browserService && s.name === plan.browserService.name && !CMP.runId) {
        // Ctrl+F5: the main service is the "run" (Stop button, output)
        const cmd = `${cmpDocker()} exec -i ${c.id} dotnet /app/${baseName(s.targetPath)}`;
        log(`> ${cmd}\n`, 'info');
        CMP.runId = await api.run({ command: cmd, cwd: dirName(s.project) });
        state.runId = CMP.runId;
        updateDebugUI();
      } else await api.compose.exec(r.project, c.id, ['dotnet', `/app/${baseName(s.targetPath)}`], `[${s.name}] `);
    }
    const bc = plan.browserService && r.containers.find((x) => x.service === plan.browserService.name);
    const url = cmpBrowserUrl(plan.prof, bc);
    if (url) lpOpenBrowserWhenReady(url);
    if (debug && plan.debugService) {
      const many = plan.debugServices.length > 1;
      const launchOf = (d) => {
        const s = services.find((x) => x.name === d.name);
        const c = r.containers.find((x) => x.service === s.name);
        if (!c) return null;
        return {
          name: `${s.name} (compose)`, service: s.name,
          config: { type: 'coreclr', request: 'launch', program: `/app/${baseName(s.targetPath)}`, cwd: '/app', args: [], env: {}, console: 'internalConsole', justMyCode: true },
          pre: { patch: {}, pipe: { program: cmpDocker(), args: ['exec', '-i', c.id], debugger: '/remote_debugger/netcoredbg' }, hostCwd: dirName(s.project), container: { container: c.name, compose: r.project, service: s.name } }
        };
      };
      const first = launchOf(plan.debugService);
      DBG.nextLaunch = { name: first.name, config: first.config, preLaunch: async () => first.pre };
      CMP.debugging = true;
      await startDebugging();
      if (!DBG.root) { await cmpDown('the debugger did not start'); return CMP.up; }
      if (many) {
        DBG.root.prefix = `[${first.service}] `;
        // the other services: one more debugger each (docker exec into its container), as peers of the first
        for (const d of plan.debugServices.slice(1)) {
          const l = launchOf(d);
          if (!l || !DBG.root) continue;
          log(`------ Debugging ${l.name} (coreclr, in container ${l.pre.container.container}) started ------\n`, 'info');
          const ps = await createSession('coreclr', null, l.pre.hostCwd, l.pre.pipe);
          if (!ps) continue;
          ps.name = l.name; ps.prefix = `[${l.service}] `; ps.container = l.pre.container;
          ps.peer = true; ps.parent = DBG.root;
          updateDebugUI();
          try { await initSession(ps, 'launch', l.config); } catch (err) { log(`[${l.service}] Could not start debugging: ${err.message}\n`, 'stderr'); }
        }
        updateDebugUI();
        status(`Debugging ${plan.debugServices.length} services: ${plan.debugServices.map((x) => x.name).join(', ')}`);
      }
    } else if (!debug && !CMP.runId) {
      status('Docker Compose is running (Stop ends it)');
    }
    return CMP.up;
  } finally { CMP.starting = false; }
}
async function cmpDown(why) {
  const up = CMP.up;
  if (!up) return;
  CMP.up = null; CMP.debugging = false;
  const runId = CMP.runId; CMP.runId = null;
  if (runId && state.runId === runId) { await api.kill(runId).catch(() => {}); state.runId = null; updateDebugUI(); }
  await api.compose.down(up.project);
  log(`Docker Compose stopped${why ? ` (${why})` : ''}\n`, 'info');
  bus.emit('composeDown', up);
}
bus.on('debugEnded', () => { if (CMP.debugging) cmpDown('debugging ended'); });
api.on('proc:exit', ({ id }) => { if (CMP.runId && id === CMP.runId) { CMP.runId = null; cmpDown('the program ended'); } });

const cmpOrigDebugStart = commands.debugStart;
commands.debugStart = (...a) => (CMP.active && !DBG.root && !CMP.up ? cmpStart(true) : cmpOrigDebugStart(...a));
const cmpOrigRunNoDebug = commands.runNoDebug;
commands.runNoDebug = (...a) => (CMP.active && !DBG.root && !state.runId && !CMP.up ? cmpStart(false) : cmpOrigRunNoDebug(...a));
const cmpOrigStop = commands.stop;
commands.stop = async (...a) => { const r = await cmpOrigStop(...a); if (CMP.up && !CMP.debugging) await cmpDown('stopped'); return r; };
commands.composeDown = () => cmpDown('stopped');

// ---------------- Docker Compose Launch Settings (Visual Studio: "Manage Docker Compose Launch Settings") ----------------
// per service: Start debugging / Start without debugging / Do not start (non-.NET services: start or not), the
// service whose URL opens in the browser, and the URL; saved as a DockerCompose profile in Properties/launchSettings.json
const CMPD = { cfg: null, prof: null, oldName: null };
const CMP_ACTIONS = [['StartDebugging', 'Start debugging'], ['StartWithoutDebugging', 'Start without debugging'], ['DoNotStart', 'Do not start']];
async function cmpShowSettings() {
  if (!CMP.file) { status('No docker-compose.yml in this folder'); return; }
  const cfg = await api.compose.config(CMP.file, cmpDocker());
  if (cfg.error) { log(`${cfg.error}\n`, 'stderr'); status(cfg.error); return; }
  CMPD.cfg = cfg;
  const chosen = load(cmpProfKey(), null);
  cmpEditProfile(cfg.profiles.find((p) => p.name === chosen) || cfg.profiles[0] || null);
  $('#cmpDlg').classList.remove('hidden');
}
function cmpEditProfile(p) {
  const cfg = CMPD.cfg;
  const isNew = !p;
  if (!p) {
    let n = 'Docker Compose', i = 2;
    while (cfg.profiles.some((x) => x.name === n)) n = `Docker Compose ${i++}`;
    const plan = cmpPlan({ ...cfg, profiles: [] }, true);
    p = { name: n, serviceActions: plan.actions, serviceName: plan.debugService ? plan.debugService.name : '', launchBrowser: false, launchUrl: '' };
  }
  const sa = {};
  for (const s of cfg.services) sa[s.name] = (p.serviceActions && p.serviceActions[s.name]) || (s.project ? 'StartWithoutDebugging' : 'StartWithoutDebugging');
  CMPD.prof = { name: p.name, serviceActions: sa, serviceName: p.serviceName || '', launchBrowser: !!p.launchBrowser, launchUrl: p.launchUrl || '' };
  CMPD.oldName = isNew ? null : p.name;
  cmpRenderSettings();
}
function cmpRenderSettings() {
  const cfg = CMPD.cfg, p = CMPD.prof;
  const sel = $('#cmpProfiles');
  sel.innerHTML = '';
  for (const x of cfg.profiles) sel.appendChild(h('option', { value: x.name }, x.name));
  if (CMPD.oldName == null) sel.appendChild(h('option', { value: '' }, `(new) ${p.name}`));
  sel.value = CMPD.oldName == null ? '' : CMPD.oldName;
  $('#cmpName').value = p.name;
  $('#cmpDelete').disabled = CMPD.oldName == null;
  const t = $('#cmpTable');
  t.innerHTML = '';
  t.appendChild(h('tr', {}, h('th', {}, 'Service'), h('th', {}, 'Project'), h('th', {}, 'Action')));
  for (const s of cfg.services) {
    const a = h('select', { class: 'cmp-action', 'data-service': s.name });
    for (const [v, label] of CMP_ACTIONS) if (s.project || v !== 'StartDebugging') a.appendChild(h('option', { value: v }, s.project || v !== 'StartWithoutDebugging' ? label : 'Start'));
    a.value = p.serviceActions[s.name];
    a.onchange = () => { p.serviceActions[s.name] = a.value; cmpRenderSettings(); };
    t.appendChild(h('tr', { class: p.serviceActions[s.name] === 'DoNotStart' ? 'ms-none' : '' }, h('td', {}, s.name), h('td', { class: 'dlg-desc' }, s.project ? baseName(s.project) : (s.image || '')), h('td', {}, a)));
  }
  const svc = $('#cmpService');
  svc.innerHTML = '';
  svc.appendChild(h('option', { value: '' }, '(none)'));
  for (const s of cfg.services) svc.appendChild(h('option', { value: s.name }, s.name));
  svc.value = p.serviceName || '';
  $('#cmpBrowser').checked = p.launchBrowser;
  $('#cmpUrl').value = p.launchUrl || '{Scheme}://localhost:{ServicePort}';
  $('#cmpUrl').disabled = !p.launchBrowser;
  const dbg = cfg.services.filter((s) => p.serviceActions[s.name] === 'StartDebugging').map((s) => s.name);
  const off = cfg.services.filter((s) => p.serviceActions[s.name] === 'DoNotStart').map((s) => s.name);
  $('#cmpSummary').textContent = `${dbg.length ? `Debugged: ${dbg.join(', ')}` : 'Nothing is debugged'}${off.length ? ` · not started: ${off.join(', ')}` : ''}. Saved to Properties/launchSettings.json.`;
}
$('#cmpProfiles').onchange = () => { const v = $('#cmpProfiles').value; const p = CMPD.cfg.profiles.find((x) => x.name === v); if (p) cmpEditProfile(p); };
$('#cmpNew').onclick = () => cmpEditProfile(null);
$('#cmpName').oninput = () => { CMPD.prof.name = $('#cmpName').value; };
$('#cmpService').onchange = () => { CMPD.prof.serviceName = $('#cmpService').value; };
$('#cmpBrowser').onchange = () => { CMPD.prof.launchBrowser = $('#cmpBrowser').checked; cmpRenderSettings(); };
$('#cmpUrl').oninput = () => { CMPD.prof.launchUrl = $('#cmpUrl').value; };
const cmpCloseSettings = () => $('#cmpDlg').classList.add('hidden');
$('#cmpCancel').onclick = cmpCloseSettings;
$('#cmpClose').onclick = cmpCloseSettings;
$('#cmpDelete').onclick = async () => {
  if (CMPD.oldName == null || !confirm(`Delete the launch profile "${CMPD.oldName}"?`)) return;
  await api.compose.deleteProfile(CMPD.cfg.dir, CMPD.oldName);
  CMPD.cfg.profiles = CMPD.cfg.profiles.filter((x) => x.name !== CMPD.oldName);
  cmpEditProfile(CMPD.cfg.profiles[0] || null);
};
$('#cmpSave').onclick = async () => {
  const p = CMPD.prof;
  p.name = ($('#cmpName').value || '').trim();
  p.launchUrl = $('#cmpUrl').value.trim();
  if (!p.name) { status('Give the profile a name'); return; }
  if (CMPD.cfg.profiles.some((x) => x.name === p.name) && p.name !== CMPD.oldName) { status(`A profile named "${p.name}" exists already`); return; }
  const r = await api.compose.saveProfile(CMPD.cfg.dir, p, CMPD.oldName);
  if (r.error) { status(r.error); return; }
  store(cmpProfKey(), p.name);
  cmpCloseSettings();
  status(`Docker Compose launch profile saved: ${p.name}`);
};
$('#cmpDlg').addEventListener('keydown', (e) => { if (e.key === 'Escape') cmpCloseSettings(); });
commands.composeSettings = () => cmpShowSettings();
window.CMP = CMP;
