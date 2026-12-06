// Nova IDE - Docker Compose as a startup target ("🐳 Docker Compose" in the startup box, like Visual Studio's
// docker-compose project): F5 builds the .NET services' projects here, starts the whole app with
// `docker compose up` (main/compose.js) and debugs the startup project's service — or the services a compose
// launch profile marks "StartDebugging" (the first of them) — while the other .NET services run without the
// debugger and the rest start as written. Ctrl+F5 runs everything without the debugger. Stop: `compose down`.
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
  sel.appendChild(g);
  if (CMP.active) sel.value = 'cmp:';
  if (!DBG.root) $('#runLabel').textContent = window.startLabel();
  if (CMP.active) $('#lpProfile').classList.add('hidden');
  return r;
};
const cmpOrigChange = $('#startupSelect').onchange;
$('#startupSelect').onchange = (e) => {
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
function cmpPlan(cfg, debug) {
  const dotnet = cfg.services.filter((s) => s.project);
  const prof = cfg.profiles[0] || null;
  const actions = {};
  for (const s of dotnet) actions[s.name] = 'StartWithoutDebugging';
  if (prof && prof.serviceActions) Object.assign(actions, prof.serviceActions);
  else {
    const main = dotnet.find((s) => SOL.startup && samePath(s.project, SOL.startup)) || dotnet[0];
    if (main) actions[main.name] = 'StartDebugging';
  }
  if (!debug) for (const k of Object.keys(actions)) if (actions[k] === 'StartDebugging') actions[k] = 'StartWithoutDebugging';
  const debugService = dotnet.find((s) => actions[s.name] === 'StartDebugging') || null;
  const browserService = (prof && prof.serviceName && cfg.services.find((s) => s.name === prof.serviceName)) || debugService || dotnet.find((s) => actions[s.name] === 'StartWithoutDebugging') || null;
  return { dotnet: dotnet.filter((s) => actions[s.name] !== 'DoNotStart'), actions, debugService, browserService, prof };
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
    const r = await api.compose.up({ file: CMP.file, services, localDebugger: dbg, dockerPath: cmpDocker() });
    if (r.error) { log(`${r.error}\n`, 'stderr'); return status(r.error); }
    CMP.up = { ...r, plan, services, debug };
    for (const c of r.containers) log(`  ${c.service}: ${c.name}${c.ports.length ? ` (${c.ports.map((p) => `localhost:${p.host} → ${p.container}`).join(', ')})` : ''}\n`, 'info');
    bus.emit('composeUp', CMP.up);
    // the .NET programs that run without the debugger
    for (const s of services) {
      if (plan.debugService && s.name === plan.debugService.name) continue;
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
      const s = services.find((x) => x.name === plan.debugService.name);
      const c = r.containers.find((x) => x.service === s.name);
      DBG.nextLaunch = {
        name: `${s.name} (compose)`,
        config: { type: 'coreclr', request: 'launch', program: `/app/${baseName(s.targetPath)}`, cwd: '/app', args: [], env: {}, console: 'internalConsole', justMyCode: true },
        preLaunch: async () => ({ patch: {}, pipe: { program: cmpDocker(), args: ['exec', '-i', c.id], debugger: '/remote_debugger/netcoredbg' }, hostCwd: dirName(s.project), container: { container: c.name, compose: r.project } })
      };
      CMP.debugging = true;
      await startDebugging();
      if (!DBG.root) await cmpDown('the debugger did not start');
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
window.CMP = CMP;
