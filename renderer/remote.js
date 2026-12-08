// Nova IDE - remote folders over SSH (File > Open Remote Folder (SSH)...). A remote folder's paths are
// ssh://user@host:port/path; the main process (main/remote.js) serves them. Here: the connect dialog (hosts from
// ~/.ssh/config and recent ones, key / agent / password, a folder browser), the host-key confirmation, reconnecting
// when a remote folder is reopened (recent list, restored session), and the status bar item.
const RM = { resolve: null, browsing: null, hosts: null };
const isRemotePath = (p) => typeof p === 'string' && p.startsWith('ssh://');
// ssh://kh@box:22/home/kh/app -> { user, host, port, path }
function rmParse(uri) {
  const m = /^ssh:\/\/(?:([^@/]+)@)?(\[[^\]]+\]|[^:/]+)(?::(\d+))?(\/.*)?$/.exec(uri || '');
  return m ? { user: decodeURIComponent(m[1] || ''), host: m[2].replace(/^\[|\]$/g, ''), port: +(m[3] || 22), path: m[4] || '/' } : null;
}
function rmUri({ user, host, port }, p) { const h = host.includes(':') ? `[${host}]` : host; return `ssh://${encodeURIComponent(user)}@${h}:${port}${p.startsWith('/') ? p : `/${p}`}`.replace(/(.)\/+$/, '$1'); }

// connect with what the dialog says; handles the host key question; returns the connect result or null
async function rmConnect(cfg) {
  for (let i = 0; i < 2; i++) {
    const r = await api.remote.connect(cfg);
    if (r.needsHostKey) {
      const ok = await rmAskHostKey(`The authenticity of ${r.needsHostKey.host}:${r.needsHostKey.port} can't be established yet.\n\nIts key fingerprint is\n${r.needsHostKey.fingerprint}\n\nCheck it with the server's administrator (ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub on the server). Nova remembers it and refuses the connection if it ever changes.`, 'Unknown host');
      if (!ok) return { cancelled: true };
      await api.remote.trustHost(r.needsHostKey.host, r.needsHostKey.port, r.needsHostKey.fingerprint);
      continue;
    }
    if (r.hostKeyChanged) {
      await rmAskHostKey(`WARNING: the host key of ${r.hostKeyChanged.host}:${r.hostKeyChanged.port} has CHANGED.\n\nExpected ${r.hostKeyChanged.expected}\nbut the server sent ${r.hostKeyChanged.got}.\n\nSomeone could be intercepting the connection, or the server was reinstalled. Nova won't connect. If the change is expected, remove the host from ssh-known-hosts.json in Nova's data folder.`, 'Host key changed', true);
      return { error: 'The host key changed: not connected' };
    }
    return r;
  }
  return { error: 'The host key was not accepted' };
}
function rmAskHostKey(text, title, warnOnly = false) {
  return new Promise((resolve) => {
    $('#rmKeyTitle').textContent = title;
    $('#rmKeyText').textContent = text;
    $('#rmKeyTrust').classList.toggle('hidden', warnOnly);
    $('#rmKeyCancel').textContent = warnOnly ? 'Close' : 'Cancel';
    $('#rmKeyDlg').classList.remove('hidden');
    const done = (v) => { $('#rmKeyDlg').classList.add('hidden'); resolve(v); };
    $('#rmKeyTrust').onclick = () => done(true);
    $('#rmKeyCancel').onclick = () => done(false);
  });
}

// ---------------- the dialog ----------------
async function rmShow(prefill = {}, message = '') {
  RM.hosts = await api.remote.hosts().catch(() => ({ config: [], recent: [] }));
  const dl = $('#rmHosts');
  dl.innerHTML = '';
  for (const x of RM.hosts.config) dl.appendChild(h('option', { value: x.alias }, `${x.user ? `${x.user}@` : ''}${x.host}${x.port !== 22 ? `:${x.port}` : ''} (ssh config)`));
  for (const x of RM.hosts.recent) dl.appendChild(h('option', { value: `${x.user}@${x.host}${x.port !== 22 ? `:${x.port}` : ''}` }, 'recent'));
  const last = RM.hosts.recent[0] || {};
  $('#rmHost').value = prefill.host || '';
  $('#rmUser').value = prefill.user || '';
  $('#rmPort').value = prefill.port || 22;
  $('#rmFolder').value = prefill.path && prefill.path !== '/' ? prefill.path : '';
  $('#rmAuth').value = prefill.auth || (prefill.host ? 'password' : 'key');
  $('#rmKey').value = prefill.identityFile || '';
  $('#rmPassword').value = ''; $('#rmPassphrase').value = ''; $('#rmSavePw').checked = false;
  $('#rmBrowse').classList.add('hidden');
  if (!prefill.host && last.host) $('#rmHost').placeholder = `${last.user}@${last.host}${last.port !== 22 ? `:${last.port}` : ''} (last used)`;
  $('#rmMsg').textContent = message;
  rmAuthSync();
  $('#rmDlg').classList.remove('hidden');
  focusIfIdle(prefill.host ? (prefill.auth === 'password' ? $('#rmPassword') : $('#rmFolder')) : $('#rmHost'));
  return new Promise((resolve) => { RM.resolve = resolve; });
}
function rmAuthSync() {
  const pw = $('#rmAuth').value === 'password';
  $$('.rm-pw').forEach((x) => x.classList.toggle('hidden', !pw));
  $$('.rm-key').forEach((x) => x.classList.toggle('hidden', pw));
}
// "user@host:port" or a ~/.ssh/config alias -> the fields
function rmHostInput() {
  const v = $('#rmHost').value.trim();
  const alias = (RM.hosts && RM.hosts.config || []).find((h) => h.alias === v);
  if (alias) { if (!$('#rmUser').value) $('#rmUser').value = alias.user; $('#rmPort').value = alias.port; if (alias.identityFile && !$('#rmKey').value) $('#rmKey').value = alias.identityFile; return; }
  const m = /^(?:([^@\s]+)@)?([^:\s]+)(?::(\d+))?$/.exec(v);
  if (m && (m[1] || m[3])) { if (m[1]) $('#rmUser').value = m[1]; if (m[3]) $('#rmPort').value = m[3]; $('#rmHost').value = m[2]; }
}
function rmCfg() {
  rmHostInput();
  const v = $('#rmHost').value.trim();
  const alias = (RM.hosts && RM.hosts.config || []).find((h) => h.alias === v);
  const pw = $('#rmAuth').value === 'password';
  return { host: alias ? alias.host : v, port: +$('#rmPort').value || 22, user: $('#rmUser').value.trim(), password: pw ? $('#rmPassword').value : '', savePassword: pw ? $('#rmSavePw').checked : undefined, identityFile: pw ? '' : $('#rmKey').value.trim(), passphrase: pw ? '' : $('#rmPassphrase').value, useAgent: !pw };
}
async function rmDialogConnect() {
  const cfg = rmCfg();
  if (!cfg.host) { $('#rmMsg').textContent = '✗ Give a host name'; return null; }
  $('#rmMsg').textContent = `Connecting to ${cfg.host}...`;
  $('#rmConnect').disabled = $('#rmBrowseBtn').disabled = true;
  const r = await rmConnect(cfg);
  $('#rmConnect').disabled = $('#rmBrowseBtn').disabled = false;
  if (r.cancelled) { $('#rmMsg').textContent = 'Not connected: the host key was not accepted'; return null; }
  if (!r.ok) {
    $('#rmMsg').textContent = `✗ ${r.error || 'Could not connect'}`;
    if (r.authFailed && $('#rmAuth').value !== 'password') { $('#rmAuth').value = 'password'; rmAuthSync(); focusIfIdle($('#rmPassword')); }
    return null;
  }
  RM.last = { ...cfg, home: r.home };
  return r;
}
async function rmBrowseTo(dir) {
  const c = RM.last;
  let list;
  try { list = await api.readDir(rmUri(c, dir)); } catch (e) { $('#rmMsg').textContent = `✗ ${e.message}`; return; }
  RM.browsing = dir;
  $('#rmBrowsePath').textContent = `${c.user}@${c.host}:${dir}`;
  $('#rmFolder').value = dir;
  const sel = $('#rmList');
  sel.innerHTML = '';
  if (dir !== '/') sel.appendChild(h('option', { value: '..' }, '📁 ..'));
  for (const e of list.filter((x) => x.isDir)) sel.appendChild(h('option', { value: e.name }, `📁 ${e.name}`));
  $('#rmBrowse').classList.remove('hidden');
}
$('#rmAuth').onchange = rmAuthSync;
$('#rmHost').onchange = rmHostInput;
$('#rmBrowseBtn').onclick = async () => {
  const r = await rmDialogConnect();
  if (r) rmBrowseTo(($('#rmFolder').value.trim() || r.home).replace(/^~(?=\/|$)/, r.home));
};
$('#rmList').addEventListener('click', (e) => {
  if (e.detail !== 2) return;
  const v = $('#rmList').value;
  if (!v) return;
  const d = RM.browsing;
  rmBrowseTo(v === '..' ? d.replace(/\/[^/]+$/, '') || '/' : `${d === '/' ? '' : d}/${v}`);
});
const rmClose = (v = null) => { $('#rmDlg').classList.add('hidden'); if (RM.resolve) { const r = RM.resolve; RM.resolve = null; r(v); } };
$('#rmCancel').onclick = () => rmClose(null);
$('#rmClose').onclick = () => rmClose(null);
$('#rmDlg').addEventListener('keydown', (e) => { if (e.key === 'Escape') rmClose(null); if (e.key === 'Enter' && e.target.tagName === 'INPUT') $('#rmConnect').click(); });
$('#rmConnect').onclick = async () => {
  const r = await rmDialogConnect();
  if (!r) return;
  const c = RM.last;
  let dir = ($('#rmFolder').value.trim() || c.home).replace(/^~(?=\/|$)/, c.home);
  if (!dir.startsWith('/')) dir = `${c.home}/${dir}`;
  const uri = rmUri(c, dir.replace(/\/+$/, '') || '/');
  try { await api.readDir(uri); } catch (e) { $('#rmMsg').textContent = `✗ ${dir}: ${e.message}`; return; }
  rmClose(uri);
};

// reconnect for a remote folder: silently with what worked last time, else the dialog
async function rmEnsure(uri) {
  const r = await api.remote.ensure(uri);
  if (r.ok) return true;
  const p = rmParse(uri);
  if (r.needsHostKey || r.hostKeyChanged) {
    const c = await rmConnect({ host: p.host, port: p.port, user: p.user });
    if (c.ok) return true;
    if (c.cancelled || r.hostKeyChanged) return false;
  }
  const chosen = await rmShow({ ...p, auth: r.authFailed ? 'password' : 'key' }, r.authFailed ? `${p.user}@${p.host} needs a password (or a key it knows)` : `✗ ${r.error || 'Could not connect'}`);
  if (!chosen) return false;
  if (chosen !== uri) { setTimeout(() => openFolder(chosen), 0); return false; }
  return true;
}

// Monaco's own JavaScript checker (used when IntelliSense is off) can't find remote files (TypeScript folds the "//" of
// their names), so its diagnostics are off while a remote folder is open
function rmBuiltinChecks(on) {
  const ts = typeof monacoRef !== "undefined" && monacoRef && monacoRef.languages.typescript;
  if (!ts) return;
  for (const d of [ts.javascriptDefaults, ts.typescriptDefaults]) {
    const o = d.getDiagnosticsOptions();
    if (on ? o.novaRemoteOff : !o.novaRemoteOff) d.setDiagnosticsOptions(on ? { ...o, noSemanticValidation: o.novaWas[0], noSyntaxValidation: o.novaWas[1], noSuggestionDiagnostics: o.novaWas[2], novaRemoteOff: false } : { ...o, noSemanticValidation: true, noSyntaxValidation: true, noSuggestionDiagnostics: true, novaRemoteOff: true, novaWas: [o.noSemanticValidation, o.noSyntaxValidation, o.noSuggestionDiagnostics] });
  }
}
// …and its other features (hover, highlights, outline, inlay hints) skip remote files: Monaco's TypeScript adapters
// (they keep the worker in _worker; Nova's own LSP providers don't) are wrapped when they register
bus.on('ready', function rmWrapBuiltinProviders() {
  const L = monacoRef.languages;
  const remoteModel = (m) => m && m.uri && typeof m.uri.path === 'string' && m.uri.path.startsWith('/ssh:');
  for (const k of Object.keys(L).filter((n) => /^register\w+Provider$/.test(n))) {
    const orig = L[k];
    L[k] = function (selector, provider, ...rest) {
      if (!provider || !provider._worker) return orig.call(this, selector, provider, ...rest);
      const wrapped = new Proxy(provider, { get(t, prop) { const v = t[prop]; return typeof v === 'function' ? function (...args) { return remoteModel(args[0]) ? undefined : v.apply(t, args); } : v; } });
      return orig.call(this, selector, wrapped, ...rest);
    };
  }
});
// opening a remote folder connects first
const rmOrigOpenFolder = openFolder;
openFolder = async function (p) {
  if (isRemotePath(p) && !(await rmEnsure(p))) { status('Remote folder not opened'); return false; }
  rmBuiltinChecks(!isRemotePath(p));
  const r = await rmOrigOpenFolder.apply(this, arguments);
  rmStatus();
  return r;
};
commands.openRemote = async () => { const uri = await rmShow(); if (uri) await openFolder(uri); };

// ---------------- debugging on the remote machine ----------------
// F5 on a remote .NET project (debug.js calls this once it is built there): netcoredbg on that machine (its PATH,
// else ~/.nova-ide/netcoredbg, uploaded once), talking DAP over an SSH channel; main maps the paths both ways
async function rmDebugPre(csproj, target, lp) {
  if (lp && lp.container) return { error: 'Container launch profiles are not supported for remote folders: pick another launch profile.' };
  const d = await api.remote.debugger(csproj);
  if (d.error) return { error: `Debugger on the remote machine: ${d.error}` };
  log(`Debugger on ${rmParse(csproj).host}: ${d.path}${d.source === 'PATH' ? '' : ` (${d.source})`}\n`, 'info');
  if (lp) {
    log(`Launch profile: ${lp.name}${lp.env.ASPNETCORE_URLS ? ` (${lp.env.ASPNETCORE_URLS})` : ''}\n`, 'info');
    lpOpenBrowserWhenReady(lp.browserUrl);
  }
  return {
    patch: lp ? { program: target, cwd: lp.cwd, args: lp.args, env: { DOTNET_ENVIRONMENT: 'Development', ...lp.env } } : { program: target },
    pipe: { ssh: csproj, debugger: d.path },
    remote: true
  };
}
api.on('remote:log', ({ text }) => log(text, 'info'));

// a web app on the remote machine listens there: once it says so ("Now listening on"), forward its port over SSH
// and open the browser here on the forwarded port (F5 and Ctrl+F5 both go through launchprofiles.js's lpOutput).
// Not before: the forward would take the port number first (the same number is used when it is free here).
const rmOrigLpOutput = lpOutput;
lpOutput = function (text) {
  const pending = LP.pendingBrowser;
  const m = pending && isRemotePath(state.root) ? /^(https?):\/\/(?:localhost|127\.0\.0\.1|\[::1?\]|0\.0\.0\.0|\*|\+)(?::(\d+))?(.*)$/i.exec(pending.url) : null;
  if (!m) return rmOrigLpOutput(text);
  if (!/Now listening on:|Application started\./.test(text)) return;
  LP.pendingBrowser = null;
  const port = +(m[2] || (m[1].toLowerCase() === 'https' ? 443 : 80));
  api.remote.forward(state.root, port).then((r) => {
    if (r.error) { log(`Could not forward port ${port}: ${r.error}\n`, 'stderr'); return; }
    if (!r.existing) log(`Port ${port} on ${rmParse(state.root).host} is forwarded to localhost:${r.localPort} (SSH)\n`, 'info');
    const url = `${m[1]}://localhost:${r.localPort}${m[3] || ''}`;
    api.openExternal(url);
    status(`Opened ${url}`);
    rmStatus();
  });
};
// forward a port by hand (status bar menu)
async function rmForwardPrompt() {
  const v = await rmAsk('Forward a port from the remote machine', 'Port on the remote machine (for example 5000)');
  const port = +String(v || '').trim();
  if (!port || port < 1 || port > 65535) { if (v) status('Not a port number'); return; }
  const r = await api.remote.forward(state.root, port);
  if (r.error) { log(`Could not forward port ${port}: ${r.error}\n`, 'stderr'); status(r.error); return; }
  log(`Port ${port} on ${rmParse(state.root).host} is forwarded to localhost:${r.localPort} (SSH)\n`, 'info');
  status(`Forwarded: localhost:${r.localPort} → ${rmParse(state.root).host}:${port}`);
  rmStatus();
}
// a one-line question in the host-key dialog's frame
function rmAsk(title, placeholder) {
  return new Promise((resolve) => {
    $('#rmKeyTitle').textContent = title;
    $('#rmKeyText').innerHTML = '';
    const input = h('input', { id: 'rmAskInput', placeholder, spellcheck: false, style: 'width:100%' });
    $('#rmKeyText').appendChild(input);
    $('#rmKeyTrust').classList.remove('hidden');
    $('#rmKeyTrust').textContent = 'OK';
    $('#rmKeyCancel').textContent = 'Cancel';
    $('#rmKeyDlg').classList.remove('hidden');
    const done = (v) => { $('#rmKeyDlg').classList.add('hidden'); $('#rmKeyTrust').textContent = 'Trust and connect'; resolve(v); };
    $('#rmKeyTrust').onclick = () => done(input.value);
    $('#rmKeyCancel').onclick = () => done(null);
    input.onkeydown = (e) => { if (e.key === 'Enter') done(input.value); if (e.key === 'Escape') done(null); };
    focusIfIdle(input);
  });
}

// ---------------- status bar ----------------
const rmKey = (p) => `${p.user}@${p.host.includes(':') ? `[${p.host}]` : p.host}:${p.port}`;
async function rmStatus(disconnected = false) {
  const el = $('#stRemote');
  const p = isRemotePath(state.root) ? rmParse(state.root) : null;
  el.classList.toggle('hidden', !p);
  if (!p) return;
  RM.down = disconnected;
  RM.forwards = disconnected ? [] : await api.remote.forwards(rmKey(p)).catch(() => []);
  el.textContent = `${disconnected ? '⚠' : '🖧'} SSH: ${p.user}@${p.host}${disconnected ? ' (disconnected)' : ''}${RM.forwards.length ? ` · ${RM.forwards.length} port${RM.forwards.length > 1 ? 's' : ''}` : ''}`;
  el.title = RM.forwards.length ? `Forwarded ports: ${RM.forwards.map((f) => `localhost:${f.localPort} → ${f.remotePort}`).join(', ')}` : 'Remote folder (click for options)';
  el.classList.toggle('st-warn', disconnected);
}
$('#stRemote').onclick = (e) => {
  e.stopPropagation();
  const p = rmParse(state.root);
  if (!p) return;
  const r = $('#stRemote').getBoundingClientRect();
  const fw = (RM.forwards || []).map((f) => ({ label: `Stop forwarding localhost:${f.localPort} → ${p.host}:${f.remotePort}`, run: async () => { await api.remote.unforward(rmKey(p), f.remotePort); rmStatus(); } }));
  popup(r.left, r.top - 110 - fw.length * 24, [
    ...fw,
    { label: 'Forward a port...', run: () => rmForwardPrompt(), disabled: !!RM.down },
    { label: RM.down ? 'Reconnect' : 'Refresh files', run: async () => { if (await rmEnsure(state.root)) { rmStatus(); await renderTree(); status(`Connected to ${p.host}`); } } },
    { label: 'Open another remote folder...', run: () => commands.openRemote() },
    { label: `Disconnect from ${p.host} (close the folder)`, run: async () => { await api.remote.disconnect(`${p.user}@${p.host.includes(':') ? `[${p.host}]` : p.host}:${p.port}`); if (typeof closeFolder === 'function') closeFolder(); else { state.root = null; renderTree(); } rmStatus(); } }
  ]);
};
api.on('remote:closed', ({ key }) => {
  const p = rmParse(state.root);
  if (!p || key !== `${p.user}@${p.host.includes(':') ? `[${p.host}]` : p.host}:${p.port}`) return;
  rmStatus(true);
  log(`The connection to ${p.host} closed. Click the SSH item in the status bar to reconnect.\n`, 'stderr');
  status(`Disconnected from ${p.host}`);
});
// a remote folder isn't watched: refresh the tree when the window comes back
window.addEventListener('focus', () => { if (isRemotePath(state.root) && !RM.down && document.visibilityState === 'visible') renderTree(); });
bus.on('folder', () => rmStatus());
