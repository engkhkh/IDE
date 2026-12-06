// Nova IDE - "Container (Dockerfile)" launch profiles (commandName "Docker", as Visual Studio writes them):
// F5 builds the project here, starts the development container (main/containerdebug.js) and debugs inside it
// through `docker exec`; Ctrl+F5 runs the program in it without the debugger. The container is removed when the
// session / run ends. Ports are published (publishAllPorts, httpPort) and the browser opens on the mapped port.
'use strict';

const CTD = { session: null, run: null };

api.on('ctdbg:log', ({ text }) => log(text));

// the local netcoredbg (installed on first use, like F5 does) — mounted into the container on Linux x64
async function ctdLocalDebugger() {
  let r = await api.dap.resolve('coreclr');
  if (!r.ok && r.missing && r.installable) {
    if (!confirm(`${r.message}\n\nDownload and install it now?`)) return null;
    const inst = await api.dap.install('coreclr');
    log(`${inst.output}\n`, inst.ok ? 'info' : 'stderr');
    if (!inst.ok) return null;
    r = await api.dap.resolve('coreclr');
  }
  return r.ok ? r.spec.command : null;
}
async function ctdPrepare(csproj, target, profile) {
  log(`Launch profile: ${profile.name} (container)\n`, 'info');
  const dbg = await ctdLocalDebugger();
  if (!dbg) return { error: 'The .NET debugger (netcoredbg) is needed for containers too.' };
  const r = await api.ctdbg.prepare({ csproj, targetPath: target, profile, dockerPath: state.settings.dockerPath || 'docker', localDebugger: dbg });
  if (r.error) return r;
  log(`Container ${r.container} (${r.image}) is running${r.ports.length ? `: ${r.ports.map((p) => `localhost:${p.host} → ${p.container}`).join(', ')}` : ''}\n`, 'info');
  r.browserUrl = await api.ctdbg.browserUrl(profile, r.httpPort);
  bus.emit('containerStarted', r);
  return r;
}
async function ctdStop(why) {
  const c = CTD.session || CTD.run;
  CTD.session = null; CTD.run = null;
  if (!c || state.settings.containerKeepRunning) return;
  await api.ctdbg.stop(c.container, state.settings.dockerPath || 'docker');
  log(`Removed the container ${c.container}${why ? ` (${why})` : ''}\n`, 'info');
  bus.emit('containerStopped', c);
}

// F5: called by debug.js once the project is built (target = the built dll on this machine)
async function ctdPreLaunch(csproj, target, profile) {
  const c = await ctdPrepare(csproj, target, profile);
  if (c.error) return { error: c.error };
  CTD.session = c;
  lpOpenBrowserWhenReady(c.browserUrl);
  return {
    patch: { program: c.program, cwd: '/app', args: lpSplitArgs(profile.commandLineArgs), env: {} },
    pipe: { program: state.settings.dockerPath || 'docker', args: ['exec', '-i', c.container], debugger: c.debugger },
    hostCwd: dirName(csproj),
    container: c
  };
}
bus.on('debugEnded', () => { if (CTD.session) ctdStop('debugging ended'); });

// Ctrl+F5 with a container profile: build, start the container, run `dotnet /app/X.dll` in it
async function ctdRunNoDebug(csproj, profile) {
  const cfgName = $('#config').value || 'Debug';
  await saveAll();
  showPanel('output');
  const code = await exec('build', `dotnet build "${csproj}" -c ${cfgName}`);
  if (code !== 0) return status('Build failed');
  const t = await api.capture(`dotnet msbuild "${csproj}" -getProperty:TargetPath -p:Configuration=${cfgName}`, dirName(csproj));
  const target = (t.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop();
  if (!t.ok || !target) return status('Could not find the built program');
  const c = await ctdPrepare(csproj, target, profile);
  if (c.error) { log(`${c.error}\n`, 'stderr'); return status(c.error); }
  CTD.run = c;
  lpOpenBrowserWhenReady(c.browserUrl);
  const docker = state.settings.dockerPath || 'docker';
  const cmd = `${docker} exec -i ${c.container} dotnet ${c.program} ${profile.commandLineArgs || ''}`.trim();
  log(`> ${cmd}\n`, 'info');
  const id = await api.run({ command: cmd, cwd: dirName(csproj) });
  state.runId = id;
  CTD.runId = id;
  updateDebugUI();
  return id;
}
api.on('proc:exit', ({ id }) => { if (CTD.run && id === CTD.runId) { CTD.runId = null; ctdStop('the program ended'); } });

// the startup project's profile, when it is a container one
async function ctdProfile() {
  const proj = state.project && state.project.type === 'dotnet' ? state.project.startup : null;
  if (!proj || typeof lpSelected !== 'function') return null;
  const p = await lpSelected(proj);
  return p && p.container ? { proj, profile: p } : null;
}
const ctdOrigRunNoDebug = commands.runNoDebug;
commands.runNoDebug = async (...a) => {
  if (!state.runId && !DBG.root) { const c = await ctdProfile(); if (c) return ctdRunNoDebug(c.proj, c.profile); }
  return ctdOrigRunNoDebug(...a);
};
commands.containerStopDev = () => ctdStop('stopped');
window.CTD = CTD;
