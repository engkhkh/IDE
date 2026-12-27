// Nova IDE - Dev Containers (Phase 55), like VS Code / Visual Studio: a folder with .devcontainer/devcontainer.json
// offers "Reopen in Container"; once connected, Build / Rebuild / Clean / Run / Deploy and the tasks run inside the
// container (docker exec in the workspace folder, the remote user and remoteEnv), output paths come back as this
// folder's paths (the Error List works), new terminals open in the container, F5 debugs .NET there (a Linux
// netcoredbg copied in, paths mapped both ways), forwarded ports are published on localhost. The status bar shows
// "⧉ Dev Container: name" with Rebuild, Rebuild Without Cache, Reopen Folder Locally, terminal, log and the file.
// Add Dev Container Configuration Files... writes one for .NET, Node.js, Python, C++, Java, Go, Rust or PHP.
'use strict';

const DEVC = { active: null, configs: [], busy: false };
const dcKey = (root) => `nova.devcontainer:${normPathKey(root)}`;
const DC_IMAGES = {
  dotnet: ['C# (.NET)', 'mcr.microsoft.com/devcontainers/dotnet:1-8.0', ['ms-dotnettools.csdevkit'], 'dotnet restore'],
  node: ['Node.js & TypeScript', 'mcr.microsoft.com/devcontainers/typescript-node:1-22', [], 'npm install'],
  python: ['Python 3', 'mcr.microsoft.com/devcontainers/python:1-3.12', [], 'pip3 install --user -r requirements.txt'],
  cpp: ['C++', 'mcr.microsoft.com/devcontainers/cpp:1-ubuntu-24.04', [], ''],
  java: ['Java', 'mcr.microsoft.com/devcontainers/java:1-21', [], ''],
  go: ['Go', 'mcr.microsoft.com/devcontainers/go:1-1.23', [], 'go mod download'],
  rust: ['Rust', 'mcr.microsoft.com/devcontainers/rust:1', [], ''],
  php: ['PHP', 'mcr.microsoft.com/devcontainers/php:1-8.3', [], '']
};

// the folder's paths ↔ the container's (/workspaces/<name>/...)
function dcMapper(root, wf) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const variants = [...new Set([root, root.replace(/\\/g, '/'), root.replace(/\//g, '\\')])].sort((a, b) => b.length - a.length);
  const toC = new RegExp(`(${variants.map(esc).join('|')})(?=[\\\\/\\s"'<>|;&),:]|$)((?:[\\\\/][^\\s"'<>|;&]*)?)`, root.includes('\\') ? 'gi' : 'g');
  const toL = new RegExp(`${esc(wf)}((?:/[^\\s"'<>|;:(),\\]]*)?)(?![\\w.-])`, 'g');
  const lsep = root.includes('\\') ? '\\' : '/';
  return {
    toContainer: (t) => String(t).replace(toC, (m, r, rest) => `${wf}${(rest || '').replace(/\\/g, '/')}`),
    toLocal: (t) => String(t).replace(toL, (m, rest) => `${root}${(rest || '').replace(/\//g, lsep)}`)
  };
}

function dcStatusBar() {
  let el = $('#dcStatus');
  if (!el) { el = h('span', { id: 'dcStatus', class: 'clickable hidden', title: 'Dev Container (click for options)' }); $('#stRemote').before(el); el.onclick = (e) => dcMenu(e); }
  if (DEVC.busy) { el.textContent = '⧉ Opening Dev Container...'; el.classList.remove('hidden'); el.classList.add('dc-busy'); return; }
  el.classList.remove('dc-busy');
  el.classList.toggle('dc-on', !!DEVC.active);
  el.textContent = DEVC.active ? `⧉ Dev Container: ${DEVC.active.name}` : '⧉ Local';
  el.classList.toggle('hidden', !DEVC.active && !DEVC.configs.length);
}
function dcBar(show) {
  let bar = $('#dcBar');
  if (!show) { if (bar) bar.remove(); return; }
  if (bar) return;
  bar = h('div', { id: 'dcBar', class: 'dc-bar' }, h('span', {}, '⧉ This folder has a Dev Container configuration. Reopen it in a container to develop with the tools it defines.'), h('span', { class: 'tb-spacer' }),
    h('button', { id: 'dcBarReopen', class: 'primary' }, 'Reopen in Container'), h('button', { id: 'dcBarLater' }, 'Not now'));
  $('#editorArea') ? $('#editorArea').prepend(bar) : document.body.prepend(bar);
  $('#dcBarReopen').onclick = () => dcReopen();
  $('#dcBarLater').onclick = () => { dcBar(false); try { localStorage.setItem(`${dcKey(state.root)}:dismissed`, '1'); } catch { /* full */ } };
}
function dcMenu(e) {
  const r = e.target.getBoundingClientRect();
  const items = DEVC.active ? [
    { label: 'Rebuild Container', run: () => dcReopen({ rebuild: true }) },
    { label: 'Rebuild Container Without Cache', run: () => dcReopen({ rebuild: true, noCache: true }) },
    { label: 'Reopen Folder Locally', run: () => dcLocal() },
    '-',
    { label: 'New Terminal in Container', run: () => dcTerminal() },
    { label: 'Show Container Log', run: () => showPanel('output') },
    { label: 'Open Dev Container Configuration File', run: () => openFile(DEVC.active.file) },
    { label: `Forwarded ports: ${DEVC.active.ports && DEVC.active.ports.length ? DEVC.active.ports.map((p) => p.host).join(', ') : 'none'}`, disabled: !(DEVC.active.ports && DEVC.active.ports.length), run: () => api.openExternal(`http://localhost:${DEVC.active.ports[0].host}/`) }
  ] : [
    { label: 'Reopen in Container', run: () => dcReopen(), disabled: !DEVC.configs.length },
    { label: 'Rebuild and Reopen in Container', run: () => dcReopen({ rebuild: true }), disabled: !DEVC.configs.length },
    { label: 'Add Dev Container Configuration Files...', run: () => dcAddConfig() },
    { label: 'Open Dev Container Configuration File', run: () => openFile(DEVC.configs[0].file), disabled: !DEVC.configs.length }
  ];
  popup(r.left, r.top - 10 - items.length * 26, items);
}
async function dcPickConfig() {
  if (DEVC.configs.length <= 1) return DEVC.configs[0] || null;
  const names = DEVC.configs.map((c) => c.name);
  const pick = await ask(`Which configuration? (${names.join(', ')})`, names[0]);
  return DEVC.configs.find((c) => c.name === pick) || null;
}
api.on('devc:log', ({ text }) => log(DEVC.active ? dcMapper(DEVC.active.root, DEVC.active.workspaceFolder).toLocal(text) : text));
// Reopen in Container / Rebuild
async function dcReopen({ rebuild = false, noCache = false, file = null, quiet = false } = {}) {
  if (!state.root) return status('Open a folder first');
  if (DEVC.busy) return null;
  DEVC.configs = await api.devc.configs(state.root);
  const cfg = file ? { file } : (DEVC.active && rebuild ? { file: DEVC.active.file } : await dcPickConfig());
  if (!cfg) { status('No .devcontainer/devcontainer.json here: Add Dev Container Configuration Files... first'); return null; }
  if (typeof trAsk === 'function' && !(await trAsk('build and run its dev container'))) return null;
  dcBar(false);
  await saveAll();
  showPanel('output');
  log(`\n------ ${rebuild ? 'Rebuilding' : 'Opening'} the Dev Container: ${new Date().toLocaleTimeString()} ------\n`, 'info');
  DEVC.busy = true; dcStatusBar();
  const r = await api.devc.up({ root: state.root, file: cfg.file, rebuild, noCache });
  DEVC.busy = false;
  if (r.error) { DEVC.active = null; dcStatusBar(); log(`Dev Container: ${r.error}\n`, 'stderr'); status(`Dev Container: ${r.error}`); return r; }
  DEVC.active = { root: state.root, file: cfg.file, container: r.container, workspaceFolder: r.workspaceFolder, remoteUser: r.remoteUser, remoteEnv: r.remoteEnv || {}, name: r.name, ports: r.ports || [] };
  try { localStorage.setItem(dcKey(state.root), JSON.stringify({ file: cfg.file })); } catch { /* full */ }
  dcStatusBar();
  if (!quiet) status(`Dev Container: ${r.name} — builds, runs, terminals and debugging now happen in the container`);
  bus.emit('devcontainer', DEVC.active);
  return r;
}
async function dcLocal() {
  if (!DEVC.active) return;
  const a = DEVC.active;
  DEVC.active = null;
  try { localStorage.removeItem(dcKey(a.root)); } catch { /* */ }
  dcStatusBar();
  const r = await api.devc.down({ root: a.root, file: a.file });
  log(`Reopened ${baseName(a.root)} locally${r.left ? ' (the container keeps running: shutdownAction none)' : r.stopped ? ` — stopped the container ${r.stopped}` : ''}\n`, 'info');
  status('Reopened locally');
  bus.emit('devcontainer', null);
}
// a command for this machine that runs `command` in the container
async function dcWrap(command, cwd, env) {
  const a = DEVC.active;
  const m = dcMapper(a.root, a.workspaceFolder);
  const inside = cwd ? m.toContainer(cwd) : a.workspaceFolder;
  return api.devc.command({ container: a.container, cwd: inside.startsWith(a.workspaceFolder) ? inside : a.workspaceFolder, user: a.remoteUser, env: { ...(a.remoteEnv || {}), ...(env || {}) }, command: m.toContainer(command) });
}
// Build / Rebuild / Clean / Run / Deploy / tasks: in the container while one is open
const dcExecBase = exec;
exec = async function (kind, commandOverride, env, cwdOverride) { // eslint-disable-line no-func-assign
  if (!DEVC.active || !samePath(state.root || '', DEVC.active.root) || (commandOverride && /^"?[^"\s]*docker(\.exe)?"? /.test(commandOverride))) return dcExecBase(kind, commandOverride, env, cwdOverride);
  const command = commandOverride || commandFor(kind);
  if (!command) return dcExecBase(kind, commandOverride, env, cwdOverride);
  const wrapped = await dcWrap(command, cwdOverride || state.root, env);
  return dcExecBase(kind, wrapped, undefined, state.root);
};
// output: the container's paths shown as this folder's (clickable, and the Error List finds the files)
const dcLogBase = log;
log = function (text, cls) { // eslint-disable-line no-func-assign
  // (the command line itself is shown as it runs, with the container's paths)
  return dcLogBase(DEVC.active && typeof text === 'string' && text.includes(DEVC.active.workspaceFolder) && !text.includes(' /bin/sh -lc ') ? dcMapper(DEVC.active.root, DEVC.active.workspaceFolder).toLocal(text) : text, cls);
};
// terminals: a shell in the container
async function dcTerminal() {
  if (!DEVC.active) return newTerminalLocal();
  const a = DEVC.active;
  const dk = await api.devc.dockerPath();
  const args = ['exec', '-it', '-w', a.workspaceFolder, ...(a.remoteUser ? ['-u', a.remoteUser] : []), ...Object.entries(a.remoteEnv || {}).flatMap(([k, v]) => ['-e', `${k}=${v}`]), a.container, '/bin/sh', '-c', 'if command -v bash >/dev/null; then exec bash -l; else exec sh -l; fi'];
  return newTerminalLocal(state.root, { command: dk, args, title: `${a.name} (container)` });
}
const newTerminalLocal = newTerminal;
newTerminal = function (cwd, opts = {}) { // eslint-disable-line no-func-assign
  if (DEVC.active && !opts.command && !opts.agentPath && (!cwd || samePath(cwd, DEVC.active.root) || normPathKey(cwd).startsWith(normPathKey(DEVC.active.root)))) return dcTerminal();
  return newTerminalLocal(cwd, opts);
};
// F5 for .NET: built in the container, debugged there by netcoredbg (paths mapped both ways)
const dcResolveBase = resolveLaunchConfig;
resolveLaunchConfig = async function (o) { // eslint-disable-line no-func-assign
  const p = state.project || {};
  if (!DEVC.active || DBG.nextLaunch || p.type !== 'dotnet' || !p.startup) return dcResolveBase(o);
  try { await api.readFile(`${state.root}${sep()}.nova${sep()}launch.json`); return dcResolveBase(o); } catch { /* no launch.json: ours */ }
  const a = DEVC.active;
  const csproj = p.startup;
  const m = dcMapper(a.root, a.workspaceFolder);
  const cfgName = $('#config').value || 'Debug';
  return {
    name: baseName(csproj).replace(/\.\w+proj$/i, ''),
    config: { type: 'coreclr', request: 'launch', console: 'internalConsole', justMyCode: true, stopAtEntry: !!(o && o.stopAtEntry) },
    preLaunch: async () => {
      const code = await exec('build', `dotnet build "${csproj}" -c ${cfgName}`);
      if (code !== 0) return { error: code === null ? 'Build could not start.' : 'Build failed. Fix the errors and try again.' };
      const t = await api.devc.exec({ container: a.container, cwd: m.toContainer(dirName(csproj)), user: a.remoteUser, env: a.remoteEnv, argv: ['dotnet', 'msbuild', m.toContainer(csproj), '-getProperty:TargetPath', `-p:Configuration=${cfgName}`] });
      const target = (t.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop();
      if (!t.ok || !target) return { error: `Could not find the built program in the container: ${(t.stderr || t.stdout).trim()}` };
      const dap = await api.dap.resolve('coreclr');
      const d = await api.devc.debugger({ container: a.container, localDebugger: dap && dap.ok ? dap.spec.command : null });
      if (d.error) return { error: `The debugger could not be put in the container: ${d.error}` };
      const lp = typeof lpForProject === 'function' ? await lpForProject(csproj).catch(() => null) : null;
      const dk = await api.devc.dockerPath();
      log(`Debugging in the Dev Container ${a.name}: ${target}${d.copied ? ' (debugger copied in)' : ''}\n`, 'info');
      if (lp && lp.browserUrl) lpOpenBrowserWhenReady(lp.browserUrl);
      return {
        patch: { program: target, cwd: m.toContainer(lp && lp.cwd ? lp.cwd : dirName(csproj)), args: lp ? lp.args : [], env: { DOTNET_ENVIRONMENT: 'Development', ...((lp && lp.env) || {}) } },
        pipe: { program: dk, args: ['exec', '-i', ...(a.remoteUser ? ['-u', a.remoteUser] : []), ...Object.entries(a.remoteEnv || {}).flatMap(([k, v]) => ['-e', `${k}=${v}`]), a.container], debugger: d.debugger, map: { local: a.root, remote: a.workspaceFolder } },
        hostCwd: a.root
      };
    }
  };
};
// Add Dev Container Configuration Files...
async function dcAddConfig() {
  if (!state.root) return status('Open a folder first');
  const t = (state.project && state.project.type) || '';
  const guess = t === 'dotnet' ? 'dotnet' : t === 'node' ? 'node' : t === 'python' ? 'python' : ['c', 'cpp', 'cmake'].includes(t) ? 'cpp' : ['java', 'maven', 'gradle'].includes(t) ? 'java' : t === 'go' ? 'go' : t === 'rust' ? 'rust' : t === 'php' ? 'php' : 'dotnet';
  const keys = Object.keys(DC_IMAGES);
  const pick = (await ask(`Template (${keys.join(', ')})`, guess) || '').trim().toLowerCase();
  if (!pick) return null;
  const tpl = DC_IMAGES[pick];
  if (!tpl) { status(`No template "${pick}" (${keys.join(', ')})`); return null; }
  const file = `${state.root}${sep()}.devcontainer${sep()}devcontainer.json`;
  try { await api.readFile(file); status('.devcontainer/devcontainer.json already exists'); openFile(file); return file; } catch { /* new */ }
  const json = { name: `${baseName(state.root)} (${tpl[0]})`, image: tpl[1], forwardPorts: [], ...(tpl[3] ? { postCreateCommand: tpl[3] } : {}), customizations: { vscode: { extensions: tpl[2] } } };
  const text = `// Dev Container for ${baseName(state.root)} — format: https://containers.dev/implementors/json_reference/\n// Reopen in Container from the status bar (⧉). Nova and VS Code / Visual Studio share this file.\n${JSON.stringify(json, null, 2)}\n`;
  await api.writeFile(file, text);
  if (typeof renderTree === 'function') await renderTree();
  DEVC.configs = await api.devc.configs(state.root);
  dcStatusBar();
  await openFile(file);
  status(`Added .devcontainer/devcontainer.json (${tpl[0]}): ⧉ Reopen in Container when you are ready`);
  return file;
}
// a folder is opened: reconnect to its running container, or offer one
async function dcOnFolder() {
  DEVC.active = null;
  dcBar(false);
  DEVC.configs = state.root && !(typeof isRemotePath === 'function' && isRemotePath(state.root)) ? await api.devc.configs(state.root).catch(() => []) : [];
  dcStatusBar();
  if (!DEVC.configs.length) return;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(dcKey(state.root)) || 'null'); } catch { /* */ }
  if (saved && DEVC.configs.some((c) => samePath(c.file, saved.file))) {
    const f = await api.devc.find(state.root, saved.file);
    if (f.container) { log(`Reconnecting to the Dev Container of ${baseName(state.root)}...\n`, 'info'); await dcReopen({ file: saved.file, quiet: true }); return; }
  }
  let dismissed = false;
  try { dismissed = !!localStorage.getItem(`${dcKey(state.root)}:dismissed`); } catch { /* */ }
  if (!dismissed) dcBar(true);
}
bus.on('folder', () => { dcOnFolder(); });
bus.on('ready', () => dcStatusBar());
Object.assign(commands, {
  devcReopen: () => dcReopen(),
  devcRebuild: () => dcReopen({ rebuild: true }),
  devcRebuildNoCache: () => dcReopen({ rebuild: true, noCache: true }),
  devcLocal: () => dcLocal(),
  devcAddConfig: () => dcAddConfig(),
  devcTerminal: () => dcTerminal()
});
window.DEVC = DEVC;
