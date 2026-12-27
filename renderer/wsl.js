// Nova IDE - WSL launch profiles (Phase 54): "commandName": "WSL2" in launchSettings.json, as Visual Studio writes
// them. F5: the project is built here, then debugged inside the WSL distribution by a Linux netcoredbg started
// through `wsl -d <distro> --` (Nova downloads it once, like for containers); Ctrl+F5 runs `dotnet <the dll>` there.
// The profile's environment, arguments, working folder (as /mnt/<drive>/...) and browser go along.
'use strict';

const WSL = { run: null };
const wslQ = (a) => (a === '' || /[\s"&|<>^()%!]/.test(a) ? `"${String(a).replace(/"/g, '\\"')}"` : a);
// the wsl.exe arguments up to the program: distribution, folder, PATH with its dotnet, and the profile's environment
function wslPrefix(r, env = {}) {
  return ['-d', r.distro, '--cd', r.cwd, '--', 'env', `PATH=${r.dotnetDir}:${r.path}`, `DOTNET_ROOT=${r.dotnetDir}`, ...Object.entries(env).map(([k, v]) => `${k}=${v}`)];
}
async function wslPrepare(csproj, target, lp, debug) {
  log(`Launch profile: ${lp.name} (WSL${lp.profile.distributionName ? `: ${lp.profile.distributionName}` : ''})\n`, 'info');
  let localDebugger = null;
  if (debug) {
    localDebugger = typeof ctdLocalDebugger === 'function' ? await ctdLocalDebugger() : null;
    if (!localDebugger) return { error: 'The .NET debugger (netcoredbg) is needed to debug in WSL.' };
  }
  const r = await api.wsl.prepare({ targetPath: target, cwd: lp.cwd || dirName(csproj), distributionName: lp.profile.distributionName || '', debug, localDebugger });
  if (r.error) return r;
  log(`WSL: ${r.distro} · ${r.dotnet} · ${r.program}\n`, 'info');
  return r;
}
// F5 (debug.js calls it once the project is built)
async function wslPreLaunch(csproj, target, lp) {
  const r = await wslPrepare(csproj, target, lp, true);
  if (r.error) return { error: r.error };
  lpOpenBrowserWhenReady(lp.browserUrl);
  const env = { DOTNET_ENVIRONMENT: 'Development', ...lp.env };
  return {
    patch: { program: r.program, cwd: r.cwd, args: lp.args, env },
    pipe: { program: r.wsl, args: wslPrefix(r), debugger: r.debugger },
    hostCwd: dirName(csproj),
    wsl: r
  };
}
// Ctrl+F5
async function wslRunNoDebug(csproj, lp) {
  const pb = typeof cmProjectBuild === 'function' ? cmProjectBuild(csproj) : { cfg: $('#config').value || 'Debug', plat: null };
  const code = await exec('build', `dotnet build "${csproj}" -c ${pb.cfg}${pb.plat ? ` -p:Platform=${pb.plat}` : ''}`);
  if (code !== 0) { status('Build failed. Fix the errors and try again.'); return code; }
  const target = await lpTargetPath(csproj);
  if (!target) return status('Could not find the built program');
  const r = await wslPrepare(csproj, target, lp, false);
  if (r.error) { log(`${r.error}\n`, 'stderr'); showPanel('output'); status(r.error); return null; }
  lpOpenBrowserWhenReady(lp.browserUrl);
  const cmd = [quote(r.wsl), ...wslPrefix(r, { DOTNET_ENVIRONMENT: 'Development', ...lp.env }).map(wslQ), r.dotnet, wslQ(r.program), ...lp.args.map(wslQ)].join(' ');
  return exec('run', cmd, {}, dirName(csproj));
}
{
  const wslRunBase = commands.runNoDebug;
  commands.runNoDebug = async (...a) => {
    const proj = state.project && state.project.type === 'dotnet' ? state.project.startup : null;
    if (!state.runId && !DBG.root && proj && typeof lpSelected === 'function') {
      const p = await lpSelected(proj);
      if (p && p.wsl) return wslRunNoDebug(proj, { ...lpApply(p, proj), wsl: true, profile: p });
    }
    return wslRunBase(...a);
  };
}
// Debug ▸ WSL distributions: what is installed, and a WSL profile for the startup project
async function wslAddProfile() {
  const proj = state.project && state.project.startup;
  if (!proj) return status('Open a .NET project first');
  const d = await api.wsl.distros();
  if (d.error) { log(`${d.error}\n`, 'stderr'); showPanel('output'); return status(d.error); }
  const file = `${dirName(proj)}${sep()}Properties${sep()}launchSettings.json`;
  let json = { profiles: {} };
  try { json = lpParse(await api.readFile(file)); json.profiles = json.profiles || {}; } catch { /* a new file */ }
  if (Object.values(json.profiles).some((p) => p.commandName === 'WSL2')) { status('The project already has a WSL profile (Debug ▸ Launch Profiles)'); return json; }
  const web = Object.values(json.profiles).find((p) => p.applicationUrl);
  json.profiles.WSL = { commandName: 'WSL2', ...(web ? { launchBrowser: !!web.launchBrowser, launchUrl: web.launchUrl, environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development', ASPNETCORE_URLS: (web.applicationUrl || '').split(';').filter((u) => u.startsWith('http:')).join(';') || 'http://localhost:5000' } } : {}), distributionName: '' };
  for (const k of Object.keys(json.profiles.WSL)) if (json.profiles.WSL[k] === undefined) delete json.profiles.WSL[k];
  await api.writeFile(file, `${JSON.stringify(json, null, 2)}\n`);
  try { localStorage.setItem(lpKey(proj), 'WSL'); } catch { /* full */ }
  if (typeof lpRender === 'function') lpRender();
  log(`Added the launch profile "WSL" to ${file} (distributions: ${d.distros.map((x) => `${x.name}${x.default ? ' (default)' : ''}`).join(', ')}); F5 / Ctrl+F5 now run in WSL.\n`, 'info');
  status('WSL launch profile added and selected');
  return json;
}
commands.wslAddProfile = () => wslAddProfile();
