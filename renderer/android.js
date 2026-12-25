// Nova IDE - Android (like Android Studio): Gradle Android projects (Kotlin, Java, Jetpack Compose), the build variant and
// the target device on the toolbar, Build / Run (assemble, adb install, launch) and F5 (debug on the device: JDWP through adb
// forward, Nova's jdb adapter), Logcat, Device Manager (devices, emulators, Create Device, Wi-Fi pairing), SDK Manager,
// APK Analyzer, Generate Signed Bundle / APK, and New Android Project templates.
'use strict';

const AND = { sdk: null, info: null, devices: [], avds: [], device: load('androidDevice', null), variant: 'debug', module: null, logcat: [], logOn: false, pid: null, pidTimer: null };
const andIs = () => !!(state.project && state.project.type === 'android');
const andCap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const andWin = () => /^[A-Za-z]:|\\/.test(state.root || '');
const andMod = () => (AND.info && AND.info.modules || []).find((m) => m.name === AND.module) || (AND.info && AND.info.modules || []).find((m) => m.application) || null;

// ---------------- the project, the SDK, the toolbar ----------------
async function andRefresh() {
  if (!andIs()) { andToolbar(); return; }
  [AND.sdk, AND.info] = await Promise.all([api.android.sdk(state.root), api.android.project(state.root)]);
  const m = andMod();
  AND.module = m ? m.name : null;
  if (m && !m.variants.includes(AND.variant)) AND.variant = m.variants.includes('debug') ? 'debug' : m.variants[0];
  await andDevices();
  andToolbar();
}
async function andDevices() {
  const [d, a] = await Promise.all([api.android.devices(state.root), api.android.avds(state.root)]);
  AND.devices = (d && d.devices) || [];
  AND.avds = (a && a.avds) || [];
  AND.devError = d && d.error;
  const online = AND.devices.filter((x) => x.state === 'device');
  if (!online.some((x) => x.serial === AND.device)) AND.device = online.length ? online[0].serial : AND.device;
  andToolbar();
  return AND.devices;
}
const andDevName = (d) => (d.emulator ? `${(d.avd || d.model || d.serial).replace(/_/g, ' ')}${d.api && !/API \d/.test((d.avd || '').replace(/_/g, ' ')) ? ` (API ${d.api})` : ''}` : `${d.model || d.serial}${d.api ? ` (Android ${d.release || d.api})` : ''}`);
function andToolbar() {
  let bar = $('#andBar');
  if (!bar) {
    bar = h('span', { id: 'andBar', class: 'and-bar hidden' },
      h('select', { id: 'andModule', title: 'Run configuration (the app module)' }),
      h('select', { id: 'andVariant', title: 'Build Variant' }),
      h('select', { id: 'andDevice', title: 'Target device (Device Manager: 📱)' }),
      h('button', { id: 'andDevMgr', title: 'Device Manager' }, '📱'),
      h('button', { id: 'andLogcatBtn', title: 'Logcat' }, '🐞'));
    $('#config').after(bar);
    $('#andModule').onchange = (e) => { AND.module = e.target.value; andToolbar(); };
    $('#andVariant').onchange = (e) => { AND.variant = e.target.value; status(`Build variant: ${AND.variant}`); };
    $('#andDevice').onchange = async (e) => {
      const v = e.target.value;
      if (v.startsWith('avd:')) { e.target.value = AND.device || ''; await andStartAvd(v.slice(4)); return; }
      if (v === '__refresh') { await andDevices(); return; }
      if (v === '__mgr') { andDeviceManager(); andToolbar(); return; }
      AND.device = v; store('androidDevice', v);
      if (AND.logOn) andLogcatStart();
    };
    $('#andDevMgr').onclick = () => andDeviceManager();
    $('#andLogcatBtn').onclick = () => { showPanel('logcat'); if (!AND.logOn) andLogcatStart(); };
  }
  const on = andIs();
  bar.classList.toggle('hidden', !on);
  $('#config').classList.toggle('hidden', on);
  $('#andTab') && $('#andTab').classList.toggle('hidden', !on && !AND.logOn);
  if (!DBG.root && window.startLabel) $('#runLabel').textContent = window.startLabel();
  if (!on) return;
  const mods = (AND.info && AND.info.modules || []).filter((m) => m.application);
  $('#andModule').innerHTML = '';
  for (const m of mods) $('#andModule').appendChild(h('option', { value: m.name }, m.name));
  $('#andModule').value = AND.module || '';
  $('#andModule').classList.toggle('hidden', mods.length < 2);
  const m = andMod();
  $('#andVariant').innerHTML = '';
  for (const v of (m ? m.variants : ['debug', 'release'])) $('#andVariant').appendChild(h('option', { value: v }, v));
  $('#andVariant').value = AND.variant;
  const sel = $('#andDevice');
  sel.innerHTML = '';
  const online = AND.devices.filter((x) => x.state === 'device');
  if (!online.length) sel.appendChild(h('option', { value: '' }, AND.devError ? 'No adb (SDK not found)' : 'No devices'));
  for (const d of AND.devices) sel.appendChild(h('option', { value: d.serial, disabled: d.state !== 'device' }, `${d.emulator ? '📱' : '🔌'} ${andDevName(d)}${d.state !== 'device' ? ` — ${d.state}` : ''}`));
  const running = new Set(AND.devices.map((d) => d.avd).filter(Boolean));
  const idle = AND.avds.filter((a) => !running.has(a));
  if (idle.length) { const g = h('optgroup', { label: 'Start an emulator' }); for (const a of idle) g.appendChild(h('option', { value: `avd:${a}` }, `▶ ${a.replace(/_/g, ' ')}`)); sel.appendChild(g); }
  sel.appendChild(h('option', { value: '__refresh' }, '⟳ Refresh devices'));
  sel.appendChild(h('option', { value: '__mgr' }, 'Device Manager...'));
  sel.value = online.some((x) => x.serial === AND.device) ? AND.device : (online[0] ? online[0].serial : '');
}
window.addEventListener('focus', () => { if (andIs() && AND.info) andDevices(); });
bus.on('folder', () => { AND.info = null; setTimeout(andRefresh, 0); });
const andStartLabelBase = window.startLabel;
window.startLabel = () => (andIs() && andMod() ? andMod().name : andStartLabelBase ? andStartLabelBase() : 'Start');

// ---------------- Gradle ----------------
function andGradle(tasks, extra = '') {
  const w = AND.info && AND.info.wrapper;
  const g = w ? (andWin() ? 'gradlew.bat' : 'sh ./gradlew') : 'gradle';
  return `${g} ${tasks}${extra ? ` ${extra}` : ''} --console=plain`;
}
function andEnv(extra = {}) {
  const env = { ...extra };
  if (AND.sdk && AND.sdk.jdk && !state.settings.javaHome) env.JAVA_HOME = AND.sdk.jdk;
  if (state.settings.javaHome) env.JAVA_HOME = state.settings.javaHome;
  if (AND.sdk && AND.sdk.root) env.ANDROID_HOME = AND.sdk.root;
  return env;
}
const andTask = (verb) => { const m = andMod(); return `${m ? m.gradlePath : ':app'}:${verb}${andCap(AND.variant)}`; };
async function andAdb(args, timeout) { return api.android.adb(state.root, AND.device ? ['-s', AND.device, ...args] : args, timeout); }
async function andApk() {
  const m = andMod();
  const apks = m ? await api.android.apks(m.dir, AND.variant) : [];
  return apks[0] || null;
}
function andNeedDevice() {
  if (AND.devices.some((d) => d.serial === AND.device && d.state === 'device')) return null;
  return AND.devError ? `${AND.devError}` : 'No device is connected: start an emulator (📱 Device Manager) or connect a phone with USB debugging on';
}
// install the APK and launch the app (Run 'app')
async function andInstallAndLaunch({ debug = false } = {}) {
  const m = andMod();
  const apk = await andApk();
  if (!apk) return { error: `Built, but no APK was found in ${m ? m.name : 'app'}/build/outputs/apk` };
  const dev = AND.devices.find((d) => d.serial === AND.device);
  log(`Installing ${baseName(apk)} on ${dev ? andDevName(dev) : AND.device}...\n`, 'info');
  const ins = await andAdb(['install', '-r', '-t', apk], 300000);
  const insOut = `${ins.stdout}${ins.stderr}`.trim();
  if (!ins.ok || /Failure|failed/i.test(insOut)) {
    log(`${insOut}\n`, 'stderr');
    if (/INSTALL_FAILED_UPDATE_INCOMPATIBLE|signatures do not match/.test(insOut)) log(`The app on the device is signed with another key: uninstall it (adb uninstall ${m.packageName}) and run again\n`, 'stderr');
    return { error: 'Installation failed' };
  }
  log(`${insOut.split(/\r?\n/).pop()}\n`);
  const pkg = m.packageName;
  const comp = m.activity ? `${pkg}/${m.activity}` : null;
  await andAdb(['shell', 'am', 'force-stop', pkg]);
  const start = comp ? await andAdb(['shell', 'am', 'start', ...(debug ? ['-D'] : []), '-n', comp, '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER']) : await andAdb(['shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1']);
  const out = `${start.stdout}${start.stderr}`.trim();
  if (!start.ok || /Error|Exception/.test(out)) { log(`${out}\n`, 'stderr'); return { error: `Could not start ${comp || pkg}` }; }
  log(`Launched ${comp || pkg}${debug ? ' (waiting for the debugger)' : ''}\n`, 'info');
  return { ok: true, pkg, apk };
}
async function andPid(pkg) {
  const r = await andAdb(['shell', 'pidof', pkg], 10000);
  const pid = parseInt(String(r.stdout).trim().split(/\s+/)[0], 10);
  return Number.isFinite(pid) ? pid : null;
}

// exec(): Build (assemble), Rebuild (clean + assemble), Clean, Run (assemble, install, launch)
const andExecBase = exec;
exec = async function (kind, commandOverride, env, cwdOverride) { // eslint-disable-line no-func-assign
  if (commandOverride || !andIs() || !['build', 'rebuild', 'clean', 'run'].includes(kind)) return andExecBase(kind, commandOverride, env, cwdOverride);
  if (state.runId) { status('A process is already running. Stop it first (Shift+F5).'); return null; }
  if (!AND.info) await andRefresh();
  if (!andMod()) { log('No Android application module was found (a module whose build.gradle applies com.android.application)\n', 'stderr'); showPanel('output'); return null; }
  if (kind === 'run') { const e = andNeedDevice(); if (e) { await andDevices(); const e2 = andNeedDevice(); if (e2) { log(`${e2}\n`, 'stderr'); showPanel('output'); status(e2); return null; } } }
  const tasks = kind === 'clean' ? 'clean' : kind === 'rebuild' ? `clean ${andTask('assemble')}` : andTask('assemble');
  const outBefore = $('#panel-output').textContent.length;
  const code = await andExecBase('build', andGradle(tasks), { ...andEnv(), ...(env || {}) }, state.root);
  if (code !== 0) {
    if (typeof natHint === 'function') natHint(AND.info.wrapper ? 'gradlew' : 'gradle', code, $('#panel-output').textContent.slice(outBefore));
    if (!AND.info.wrapper && (code === 127 || code === 9009)) log('This project has no Gradle wrapper (gradlew) and Gradle is not installed: install Gradle (winget install Gradle.Gradle) or open the project once in Android Studio\n', 'stderr');
    return code;
  }
  if (kind !== 'run') return code;
  const r = await andInstallAndLaunch();
  if (r.error) { log(`${r.error}\n`, 'stderr'); status(r.error); return 1; }
  status(`Running ${r.pkg} on ${AND.device}`);
  andLogcatStart({ mine: true });
  showPanel('logcat');
  return 0;
};

// Error List: Kotlin (e: file:///x/A.kt:12:5 msg, e: /x/A.kt: (12, 5): msg), javac (A.java:12: error: msg), AAPT (ERROR: x.xml:12: AAPT: error: msg)
const andParseBase = parseErrors;
parseErrors = function (text) { // eslint-disable-line no-func-assign
  andParseBase(text);
  if (!andIs()) return;
  let changed = false;
  const add = (file, line, col, sev, msg) => { if (state.errors.some((e) => e.file === file.trim() && e.line === line && e.msg === msg.trim())) return; changed = natAddError(file, line, col, sev, /\.kts?$/i.test(file) ? 'kotlin' : /\.xml$/i.test(file) ? 'AAPT' : 'javac', msg.trim()) || changed; };
  for (const l of String(text).split(/\r?\n/)) {
    let m = /^([ew]): (?:file:\/\/)?(\/?[A-Za-z]:[^:]+|\/[^:]+):(\d+):(\d+) (.*)$/.exec(l);
    if (m) { add(m[2].replace(/^\/([A-Za-z]:)/, '$1'), +m[3], +m[4], m[1] === 'e' ? 'error' : 'warning', m[5]); continue; }
    m = /^([ew]): (.+?\.kts?): \((\d+), (\d+)\): (.*)$/.exec(l);
    if (m) { add(m[2], +m[3], +m[4], m[1] === 'e' ? 'error' : 'warning', m[5]); continue; }
    m = /^ERROR: ?(.+?\.xml):(\d+): AAPT: error: (.*)$/.exec(l);
    if (m) { add(m[1], +m[2], 1, 'error', m[3]); continue; }
    m = /^(.+?\.java):(\d+): (error|warning): (.*)$/.exec(l);
    if (m) add(m[1], +m[2], 1, m[3], m[4]);
  }
  if (changed) renderErrors();
};

// ---------------- F5: debug the app on the device ----------------
const andResolveBase = resolveLaunchConfig;
resolveLaunchConfig = async function (opts) { // eslint-disable-line no-func-assign
  if (!andIs() || DBG.nextLaunch || await api.exists(`${state.root}${sep()}.nova${sep()}launch.json`)) return andResolveBase(opts);
  if (!AND.info) await andRefresh();
  const m = andMod();
  if (!m) return { error: 'No Android application module was found' };
  await andDevices();
  const e = andNeedDevice();
  if (e) return { error: e };
  const s = sep();
  const sourcePaths = ['java', 'kotlin'].map((x) => `${m.dir}${s}src${s}main${s}${x}`);
  return {
    name: `${m.name} on ${AND.device}`,
    preLaunch: async () => {
      const code = await andExecBase('build', andGradle(andTask('assemble')), andEnv(), state.root);
      if (code !== 0) return { error: code === null ? 'Gradle could not start.' : 'Build failed. Fix the errors and try again.' };
      const r = await andInstallAndLaunch({ debug: true });
      if (r.error) return { error: r.error };
      // the app waits for a debugger ("am start -D"): its process, then adb forward tcp:N jdwp:PID
      let pid = null;
      for (let i = 0; i < 40 && !pid; i++) { pid = await andPid(r.pkg); if (!pid) await new Promise((res) => setTimeout(res, 250)); }
      if (!pid) return { error: `${r.pkg} did not start on the device` };
      const port = 8600 + Math.floor(Math.random() * 300);
      const f = await andAdb(['forward', `tcp:${port}`, `jdwp:${pid}`]);
      if (!f.ok) return { error: `adb forward failed: ${f.stderr || f.stdout}` };
      AND.debugPort = port;
      log(`Connecting the debugger to ${r.pkg} (pid ${pid}) through localhost:${port}\n`, 'info');
      andLogcatStart({ mine: true });
      return { patch: { port } };
    },
    config: { type: 'java', request: 'attach', host: 'localhost', port: 0, cwd: state.root, sourcePaths }
  };
};
// Stop: the debugger detaches, the forward goes and the app is stopped (as Android Studio does)
bus.on('debugEnded', async () => {
  if (!AND.debugPort) return;
  await andAdb(['forward', '--remove', `tcp:${AND.debugPort}`]).catch(() => {});
  AND.debugPort = null;
  const m = andMod();
  if (m && m.packageName && AND.debugPkgStop !== false) await andAdb(['shell', 'am', 'force-stop', m.packageName]).catch(() => {});
});

// ---------------- Logcat ----------------
const LOGCAT_MAX = 5000;
function andLogcatPanel() {
  if ($('#panel-logcat')) return;
  const tab = h('button', { 'data-panel': 'logcat', id: 'andTab', class: andIs() ? '' : 'hidden' }, 'Logcat');
  const dbTab = $('#bottom [data-panel="database"]') || $('[data-panel="database"]');
  dbTab.after(tab);
  tab.onclick = () => showPanel('logcat');
  const levels = h('select', { id: 'lcLevel', title: 'Minimum level' }, ...['V Verbose', 'D Debug', 'I Info', 'W Warn', 'E Error', 'A Assert'].map((x) => h('option', { value: x[0] }, x.slice(2))));
  const panel = h('div', { id: 'panel-logcat', class: 'panel dbg-panel' },
    h('div', { class: 'err-bar' },
      h('button', { id: 'lcToggle', title: 'Start / stop reading the device log' }, '▶'),
      h('label', { class: 'lc-mine', title: 'Only the log of the running app (package:mine)' }, h('input', { type: 'checkbox', id: 'lcMine', checked: true }), ' package:mine'),
      levels,
      h('input', { id: 'lcSearch', class: 'dlg-input', placeholder: 'Search (text, tag:Name, -exclude, /regex/)', spellcheck: false }),
      h('button', { id: 'lcClear', title: 'Clear Logcat' }, '🧹'),
      h('span', { id: 'lcMsg', class: 'dlg-desc' })),
    h('div', { class: 'lc-scroll', id: 'lcScroll' }, h('table', { class: 'var-table lc-table' }, h('tbody', { id: 'lcBody' }))));
  const after = $('#panel-database');
  after.after(panel);
  $('#lcToggle').onclick = () => (AND.logOn ? andLogcatStop() : andLogcatStart());
  $('#lcMine').onchange = () => { andPidWatch(); andLogcatRender(); };
  $('#lcLevel').onchange = () => andLogcatRender();
  $('#lcSearch').oninput = () => andLogcatRender();
  $('#lcClear').onclick = async () => { AND.logcat = []; andLogcatRender(); if (AND.device) await andAdb(['logcat', '-c']).catch(() => {}); };
}
const LC_LEVELS = 'VDIWEFA';
function andLogFilter() {
  const min = LC_LEVELS.indexOf(($('#lcLevel') && $('#lcLevel').value) || 'V');
  const mine = $('#lcMine') && $('#lcMine').checked && andIs();
  const q = (($('#lcSearch') && $('#lcSearch').value) || '').trim();
  const terms = q ? q.split(/\s+/) : [];
  const tests = terms.map((t) => {
    const neg = t.startsWith('-');
    const s = neg ? t.slice(1) : t;
    let f;
    if (/^tag:/i.test(s)) { const v = s.slice(4).toLowerCase(); f = (e) => e.tag.toLowerCase().includes(v); } else if (/^level:/i.test(s)) { const v = LC_LEVELS.indexOf(s.slice(6, 7).toUpperCase()); f = (e) => LC_LEVELS.indexOf(e.level) >= v; } else if (/^\/.+\/$/.test(s)) { let re; try { re = new RegExp(s.slice(1, -1), 'i'); } catch { re = /$^/; } f = (e) => re.test(e.msg) || re.test(e.tag); } else { const v = s.toLowerCase(); f = (e) => e.msg.toLowerCase().includes(v) || e.tag.toLowerCase().includes(v); }
    return neg ? (e) => !f(e) : f;
  });
  return (e) => LC_LEVELS.indexOf(e.level) >= min && (!mine || !AND.pid || e.pid === AND.pid) && tests.every((t) => t(e));
}
function andLogRow(e) {
  const tr = h('tr', { class: `lc-${e.level}` }, h('td', { class: 'lc-time' }, `${e.date} ${e.time}`), h('td', { class: 'lc-pid' }, `${e.pid}-${e.tid}`), h('td', { class: 'lc-tag', title: e.tag }, e.tag), h('td', { class: 'lc-lvl' }, e.level), h('td', { class: 'lc-msg' }, e.msg));
  // a stack frame "at com.example.app.MainActivity.onCreate(MainActivity.kt:21)": double-click opens the source
  const fm = /\bat ([\w.$]+)\.[\w$<>]+\(([\w$]+\.(?:kt|java)):(\d+)\)/.exec(e.msg);
  if (fm) { tr.classList.add('lc-link'); tr.title = 'Double-click: go to the source'; tr.ondblclick = () => andOpenFrame(fm[1], fm[2], +fm[3]); }
  return tr;
}
async function andOpenFrame(cls, file, line) {
  const m = andMod();
  if (!m) return;
  const pkgPath = cls.split('.').slice(0, -1).join(sep());
  for (const src of ['java', 'kotlin']) {
    const f = `${m.dir}${sep()}src${sep()}main${sep()}${src}${sep()}${pkgPath}${sep()}${file}`;
    if (await api.exists(f)) return openFile(f, line);
  }
  status(`${file} is not a source of this project`);
}
function andLogcatRender() {
  const body = $('#lcBody');
  if (!body) return;
  const ok = andLogFilter();
  const rows = AND.logcat.filter(ok).slice(-1500);
  body.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const e of rows) frag.appendChild(andLogRow(e));
  body.appendChild(frag);
  $('#lcScroll').scrollTop = $('#lcScroll').scrollHeight;
  $('#lcMsg').textContent = `${rows.length} of ${AND.logcat.length} lines${AND.pid && $('#lcMine').checked ? ` · pid ${AND.pid}` : ''}`;
}
async function andPidWatch() {
  clearInterval(AND.pidTimer);
  const m = andMod();
  if (!AND.logOn || !m || !m.packageName) { AND.pid = null; return; }
  const tick = async () => { const p = await andPid(m.packageName); if (p !== AND.pid) { AND.pid = p; andLogcatRender(); } };
  await tick();
  AND.pidTimer = setInterval(tick, 2000);
}
async function andLogcatStart({ mine } = {}) {
  andLogcatPanel();
  if (!AND.device) { await andDevices(); }
  if (!AND.device) { $('#lcMsg').textContent = 'No device'; return; }
  if (mine !== undefined) $('#lcMine').checked = mine;
  const r = await api.android.logcat(state.root, AND.device, true);
  if (r && r.error) { $('#lcMsg').textContent = r.error; return; }
  AND.logOn = true;
  AND.logcat = [];
  $('#lcToggle').textContent = '■';
  $('#andTab').classList.remove('hidden');
  andPidWatch();
  andLogcatRender();
}
async function andLogcatStop() {
  AND.logOn = false;
  clearInterval(AND.pidTimer);
  await api.android.logcat(state.root, AND.device, false);
  if ($('#lcToggle')) $('#lcToggle').textContent = '▶';
}
api.on('android:logcat', (p) => {
  if (p.ended) { AND.logOn = false; if ($('#lcToggle')) $('#lcToggle').textContent = '▶'; return; }
  AND.logcat.push(...p.lines);
  if (AND.logcat.length > LOGCAT_MAX) AND.logcat.splice(0, AND.logcat.length - LOGCAT_MAX);
  const body = $('#lcBody');
  if (!body) return;
  const ok = andLogFilter();
  const sc = $('#lcScroll');
  const atEnd = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 30;
  for (const e of p.lines) if (ok(e)) body.appendChild(andLogRow(e));
  while (body.children.length > 1500) body.firstChild.remove();
  if (atEnd) sc.scrollTop = sc.scrollHeight;
  $('#lcMsg').textContent = `${body.children.length} of ${AND.logcat.length} lines${AND.pid && $('#lcMine').checked ? ` · pid ${AND.pid}` : ''}`;
});

// ---------------- Device Manager ----------------
async function andStartAvd(name, opts) {
  const r = await api.android.startAvd(state.root, name, opts);
  if (r.error) { log(`${r.error}\n`, 'stderr'); status(r.error); return r; }
  status(`Starting the emulator ${name}...`);
  log(`Starting the emulator ${name} (it appears in the device list once it has booted)\n`, 'info');
  // wait for it to show up in adb (boot takes a while)
  for (let i = 0; i < 60; i++) {
    await new Promise((res) => setTimeout(res, 3000));
    await andDevices();
    const d = AND.devices.find((x) => x.avd === name && x.state === 'device');
    if (d) { AND.device = d.serial; store('androidDevice', d.serial); andToolbar(); status(`${name} is running`); break; }
  }
  return r;
}
function andDeviceManager() {
  const body = h('div', { class: 'and-dm' });
  const msg = h('div', { class: 'np-err', id: 'dmMsg' });
  const draw = async () => {
    await andDevices();
    body.innerHTML = '';
    body.appendChild(h('div', { class: 'and-sec' }, 'Running devices'));
    const t1 = h('table', { class: 'var-table and-dev' }, h('thead', {}, h('tr', {}, h('th', {}, 'Device'), h('th', {}, 'Serial'), h('th', {}, 'API'), h('th', {}, 'State'), h('th', {}, ''))));
    const tb1 = h('tbody');
    for (const d of AND.devices) {
      const sel = h('button', { title: 'Use as the target device' }, d.serial === AND.device ? '✓ Target' : 'Select');
      sel.onclick = () => { AND.device = d.serial; store('androidDevice', d.serial); andToolbar(); draw(); };
      const kill = d.emulator ? h('button', { title: 'Stop the emulator' }, '■') : '';
      if (kill) kill.onclick = async () => { await api.android.adb(state.root, ['-s', d.serial, 'emu', 'kill']); setTimeout(draw, 1500); };
      tb1.appendChild(h('tr', { 'data-serial': d.serial }, h('td', {}, `${d.emulator ? '📱' : '🔌'} ${andDevName(d)}`), h('td', {}, d.serial), h('td', {}, String(d.api || '')), h('td', {}, d.state), h('td', {}, sel, kill)));
    }
    if (!AND.devices.length) tb1.appendChild(h('tr', {}, h('td', { colspan: 5, class: 'dlg-desc' }, AND.devError || 'No device: start a virtual device below, or connect a phone (Settings ▸ Developer options ▸ USB debugging)')));
    t1.appendChild(tb1);
    body.appendChild(t1);
    body.appendChild(h('div', { class: 'and-sec' }, 'Virtual devices (AVD)'));
    const t2 = h('table', { class: 'var-table and-avd' });
    const tb2 = h('tbody');
    for (const a of AND.avds) {
      const run = AND.devices.find((d) => d.avd === a);
      const start = h('button', { title: 'Start the emulator' }, run ? 'Running' : '▶ Start');
      start.disabled = !!run;
      start.onclick = () => { andStartAvd(a); msg.textContent = `Starting ${a}...`; };
      const cold = h('button', { title: 'Cold boot (no snapshot)' }, 'Cold Boot');
      cold.disabled = !!run;
      cold.onclick = () => andStartAvd(a, { coldBoot: true });
      const wipe = h('button', { title: 'Wipe Data (factory reset) and start' }, 'Wipe Data');
      wipe.disabled = !!run;
      wipe.onclick = () => andStartAvd(a, { wipe: true });
      tb2.appendChild(h('tr', { 'data-avd': a }, h('td', {}, `📱 ${a.replace(/_/g, ' ')}`), h('td', {}, start, cold, wipe)));
    }
    if (!AND.avds.length) tb2.appendChild(h('tr', {}, h('td', { class: 'dlg-desc' }, AND.sdk && AND.sdk.emulator ? 'No virtual device yet: Create Device' : 'The Android Emulator is not installed (SDK Manager ▸ Android Emulator)')));
    t2.appendChild(tb2);
    body.appendChild(t2);
    // Create Device
    const name = h('input', { class: 'dlg-input', id: 'dmName', value: 'Pixel_8_API_35', spellcheck: false });
    const img = h('select', { id: 'dmImage' }, ...((AND.sdk && AND.sdk.images) || []).slice().sort().reverse().map((x) => h('option', { value: x }, x.replace(/^system-images;/, ''))));
    const dev = h('select', { id: 'dmProfile' }, ...['pixel_8', 'pixel_7', 'pixel_6', 'pixel_tablet', 'medium_phone', 'small_phone', 'Nexus 5X'].map((x) => h('option', { value: x }, x)));
    const create = h('button', { id: 'dmCreate' }, '＋ Create Device');
    create.onclick = async () => {
      msg.textContent = 'Creating...';
      const r = await api.android.createAvd(state.root, { name: name.value.trim(), image: img.value, device: dev.value });
      msg.textContent = r.error || `Created ${r.name} (${r.image})`;
      if (!r.error) draw();
    };
    body.appendChild(h('div', { class: 'and-sec' }, 'Create Device'));
    body.appendChild(h('div', { class: 'and-row' }, name, dev, img, create));
    // Pair / connect over Wi-Fi (Android 11+: Developer options ▸ Wireless debugging)
    const host = h('input', { class: 'dlg-input', id: 'dmHost', placeholder: '192.168.1.20:37521', spellcheck: false });
    const code = h('input', { class: 'dlg-input', id: 'dmCode', placeholder: 'Pairing code (optional)', spellcheck: false });
    const conn = h('button', { id: 'dmConnect' }, 'Pair / Connect');
    conn.onclick = async () => {
      const hp = host.value.trim();
      if (!hp) return;
      const r = code.value.trim() ? await api.android.adb(state.root, ['pair', hp, code.value.trim()]) : await api.android.adb(state.root, ['connect', hp]);
      msg.textContent = `${r.stdout}${r.stderr}`.trim() || (r.ok ? 'Done' : 'Failed');
      draw();
    };
    body.appendChild(h('div', { class: 'and-sec' }, 'Wi-Fi (Wireless debugging)'));
    body.appendChild(h('div', { class: 'and-row' }, host, code, conn));
    body.appendChild(msg);
  };
  draw();
  return makeDialog({ title: 'Device Manager', cls: 'dlg-wide and-dlg', body, buttons: [{ label: '⟳ Refresh', onClick: () => draw() }, 'spacer', { label: 'Close', primary: true, onClick: (close) => close() }] });
}

// ---------------- SDK Manager ----------------
async function andSdkManager() {
  const sdk = await api.android.sdk(state.root);
  AND.sdk = sdk;
  const pathIn = h('input', { class: 'dlg-input', id: 'sdkPath', value: state.settings.androidSdk || sdk.root || '', spellcheck: false, placeholder: andWin() ? '%LOCALAPPDATA%\\Android\\Sdk' : '~/Android/Sdk' });
  const pkg = h('input', { class: 'dlg-input', id: 'sdkPkg', value: 'platforms;android-35', spellcheck: false });
  const row = (k, v) => h('tr', {}, h('td', {}, k), h('td', {}, v));
  const yes = (x) => (x ? `✓ ${x}` : '✗ not installed');
  const tbl = h('table', { class: 'var-table and-sdk' }, h('tbody', {},
    row('SDK location', sdk.root || '✗ not found'), row('Platform-Tools (adb)', yes(sdk.adb)), row('Emulator', yes(sdk.emulator)), row('Command-line Tools (sdkmanager, avdmanager)', yes(sdk.sdkmanager)),
    row('SDK Platforms', sdk.platforms.join(', ') || '—'), row('Build-Tools', sdk.buildTools.join(', ') || '—'), row('System images', sdk.images.map((x) => x.replace(/^system-images;/, '')).join(', ') || '—'), row('JDK for Gradle', sdk.jdk || 'JAVA_HOME not set (Android Studio\'s JDK was not found either)')));
  const dlg = makeDialog({
    title: 'Android SDK Manager', cls: 'dlg-wide and-dlg',
    body: h('div', {}, h('label', { class: 'np-row' }, h('span', {}, 'Android SDK Location'), h('div', { class: 'np-field' }, pathIn)), tbl,
      h('div', { class: 'and-sec' }, 'Install a package (sdkmanager)'), h('div', { class: 'and-row' }, pkg, h('span', { class: 'dlg-desc' }, 'e.g. platform-tools · emulator · "build-tools;35.0.0" · "system-images;android-35;google_apis;x86_64"')),
      !sdk.root ? h('div', { class: 'np-err' }, `No Android SDK was found. Install Android Studio (it installs the SDK in ${andWin() ? '%LOCALAPPDATA%\\Android\\Sdk' : '~/Android/Sdk'}), or the command-line tools from developer.android.com/studio, and set the location above.`) : ''),
    buttons: [{ label: 'Install', id: 'sdkInstall', onClick: async () => {
      if (!sdk.sdkmanager) { status('sdkmanager is not installed: install the Android SDK Command-line Tools'); return; }
      showPanel('output');
      const pkgs = pkg.value.trim().split(/\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((x) => `"${x.replace(/"/g, '')}"`).join(' ');
      await andExecBase('build', `echo y | ${quote(sdk.sdkmanager)} --install ${pkgs}`, andEnv(), state.root || undefined);
    } }, 'spacer', { label: 'Save', primary: true, id: 'sdkSave', onClick: async (close) => { await updateSetting({ androidSdk: pathIn.value.trim() || undefined }); close(); await andRefresh(); status('Android SDK location saved'); } }, { label: 'Cancel', onClick: (close) => close() }]
  });
  return dlg;
}

// ---------------- APK Analyzer ----------------
const andSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);
async function andAnalyze(file) {
  if (!file) {
    if (andIs() && !AND.info) await andRefresh();
    file = andIs() ? await andApk() : null;
    if (!file) file = await api.openFilteredDialog('Choose an APK', [{ name: 'Android package', extensions: ['apk'] }]);
    if (!file) { status('Build the app first (no APK found), or choose an APK'); return null; }
  }
  const a = await api.android.analyze(file, state.root);
  if (a.error) { log(`APK Analyzer: ${a.error}\n`, 'stderr'); status(a.error); return null; }
  const b = a.badging || {};
  const info = h('table', { class: 'var-table and-apk-info' }, h('tbody', {}, ...[
    ['Package', b.package], ['Version', b.versionName ? `${b.versionName} (${b.versionCode})` : null], ['Label', b.label], ['Min / Target SDK', b.minSdk ? `${b.minSdk} / ${b.targetSdk || '?'}` : null], ['Launchable activity', b.activity],
    ['APK size', `${andSize(a.size)} (download ${andSize(a.entries.reduce((s, e) => s + e.compressed, 0))})`], ['Native ABIs', a.abis.join(', ') || 'none'], ['Signed', a.signed ? 'yes' : 'no'],
    ['DEX', a.dex.map((d) => `${d.name}: ${d.classes ?? '?'} classes, ${d.methods ?? '?'} method references`).join(' · ')], ['Permissions', (b.permissions || []).join(', ') || null]
  ].filter((x) => x[1]).map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', {}, v)))));
  const groups = Object.entries(a.groups).sort((x, y) => y[1].compressed - x[1].compressed);
  const total = groups.reduce((s, [, g]) => s + g.compressed, 0) || 1;
  const gt = h('table', { class: 'var-table and-apk-groups' }, h('thead', {}, h('tr', {}, h('th', {}, 'Contents'), h('th', {}, 'Raw size'), h('th', {}, 'Download size'), h('th', {}, '% of download'), h('th', {}, 'Files'))),
    h('tbody', {}, ...groups.map(([n, g]) => h('tr', {}, h('td', {}, n), h('td', {}, andSize(g.size)), h('td', {}, andSize(g.compressed)), h('td', {}, h('span', { class: 'and-bar-pct', style: `--p:${(g.compressed / total * 100).toFixed(1)}%` }, `${(g.compressed / total * 100).toFixed(1)}%`)), h('td', {}, String(g.files))))));
  const files = h('table', { class: 'var-table and-apk-files' }, h('thead', {}, h('tr', {}, h('th', {}, 'File'), h('th', {}, 'Raw'), h('th', {}, 'Download'))),
    h('tbody', {}, ...a.entries.slice(0, 300).map((e) => h('tr', {}, h('td', {}, e.name), h('td', {}, andSize(e.size)), h('td', {}, andSize(e.compressed))))));
  makeDialog({ title: `APK Analyzer — ${baseName(file)}`, cls: 'dlg-wide and-dlg and-apk', body: h('div', {}, info, gt, h('div', { class: 'and-sec' }, `Files (${a.entries.length})`), h('div', { class: 'and-files-scroll' }, files)), buttons: ['spacer', { label: 'Close', primary: true, onClick: (close) => close() }] });
  return a;
}

// ---------------- Generate Signed Bundle / APK ----------------
function andSignDialog() {
  if (!andIs()) { status('Open an Android project first'); return null; }
  const saved = load(`androidSign:${state.root}`, {}) || {};
  const kind = h('select', { id: 'sgKind' }, h('option', { value: 'bundle' }, 'Android App Bundle (.aab) — for Google Play'), h('option', { value: 'apk' }, 'APK'));
  const store = h('input', { class: 'dlg-input', id: 'sgStore', value: saved.store || '', spellcheck: false, placeholder: 'path/to/release.jks' });
  const spw = h('input', { class: 'dlg-input', id: 'sgStorePw', type: 'password' });
  const alias = h('input', { class: 'dlg-input', id: 'sgAlias', value: saved.alias || 'key0', spellcheck: false });
  const kpw = h('input', { class: 'dlg-input', id: 'sgKeyPw', type: 'password', placeholder: 'same as the keystore password if empty' });
  const variant = h('select', { id: 'sgVariant' }, ...((andMod() || {}).variants || ['release']).map((v) => h('option', { value: v }, v)));
  variant.value = ((andMod() || {}).variants || []).find((v) => /release/i.test(v)) || variant.value;
  const err = h('div', { class: 'np-err', id: 'sgErr' });
  const browse = h('button', {}, '...');
  browse.onclick = async () => { const p = await api.openFilteredDialog('Key store', [{ name: 'Keystore', extensions: ['jks', 'keystore', 'p12'] }]).catch(() => null); if (p) store.value = p; };
  const createNew = h('button', { id: 'sgCreate' }, 'Create new...');
  createNew.onclick = async () => {
    const file = store.value.trim() || `${state.root}${sep()}release.jks`;
    if (!spw.value) { err.textContent = 'Type the new keystore\'s password first'; return; }
    const r = await api.android.createKeystore({ file, password: spw.value, alias: alias.value.trim() || 'key0', keyPassword: kpw.value || spw.value, dname: `CN=${baseName(state.root)}` });
    err.textContent = r.error || `Created ${r.file}. Keep it and its passwords safe: every update of the app must be signed with it.`;
    if (!r.error) store.value = r.file;
  };
  const row = (label, ...el) => h('label', { class: 'np-row' }, h('span', {}, label), h('div', { class: 'np-field' }, ...el));
  return makeDialog({
    title: 'Generate Signed Bundle or APK', cls: 'dlg-wide and-dlg',
    body: h('div', {}, row('Format', kind), row('Key store path', store, browse, createNew), row('Key store password', spw), row('Key alias', alias), row('Key password', kpw), row('Build variant', variant), err),
    buttons: ['spacer', { label: 'Create', primary: true, id: 'sgGo', onClick: async (close) => {
      if (!store.value.trim() || !spw.value) { err.textContent = 'The keystore and its password are needed'; return; }
      storeSet(`androidSign:${state.root}`, { store: store.value.trim(), alias: alias.value.trim() });
      close();
      const m = andMod();
      const task = `${m ? m.gradlePath : ':app'}:${kind.value === 'bundle' ? 'bundle' : 'assemble'}${andCap(variant.value)}`;
      // as Android Studio does: -Pandroid.injected.signing.* — the values come from environment variables that the shell
      // expands, so the passwords are not shown in the Output window
      const env = andEnv({ NOVA_SIGN_STORE: store.value.trim(), NOVA_SIGN_SPW: spw.value, NOVA_SIGN_ALIAS: alias.value.trim(), NOVA_SIGN_KPW: kpw.value || spw.value });
      const v = (n) => (andWin() ? `%${n}%` : `$${n}`);
      const props = [['store.file', 'NOVA_SIGN_STORE'], ['store.password', 'NOVA_SIGN_SPW'], ['key.alias', 'NOVA_SIGN_ALIAS'], ['key.password', 'NOVA_SIGN_KPW']].map(([k, n]) => `"-Pandroid.injected.signing.${k}=${v(n)}"`).join(' ');
      showPanel('output');
      const code = await andExecBase('build', andGradle(task, props), env, state.root);
      if (code === 0) { const out = `${m.dir}${sep()}build${sep()}outputs${sep()}${kind.value === 'bundle' ? 'bundle' : 'apk'}`; log(`Signed ${kind.value === 'bundle' ? 'bundle' : 'APK'} is in ${out}\n`, 'info'); status('Signed build ready'); }
    } }, { label: 'Cancel', onClick: (close) => close() }]
  });
}
function storeSet(k, v) { store(k, v); }

// ---------------- New Android Project ----------------
const AND_AGP = '8.7.3';
const AND_KOTLIN = '2.0.21';
const AND_GRADLE = '8.11.1';
const AND_TEMPLATES = [
  { id: 'compose', name: 'Empty Activity (Jetpack Compose)', desc: 'A Kotlin app with a Compose UI (Material 3)', lang: 'Kotlin' },
  { id: 'views', name: 'Empty Views Activity (Kotlin)', desc: 'A Kotlin app with an XML layout (AppCompat, ConstraintLayout)', lang: 'Kotlin' },
  { id: 'java', name: 'Empty Views Activity (Java)', desc: 'A Java app with an XML layout (AppCompat)', lang: 'Java' }
];
function andProjectFiles(tpl, name, pkg, minSdk, sdkDir) {
  const kt = tpl !== 'java';
  const compose = tpl === 'compose';
  const p = pkg.replace(/\./g, '/');
  const src = kt ? `app/src/main/java/${p}/MainActivity.kt` : `app/src/main/java/${p}/MainActivity.java`;
  const files = {
    'settings.gradle.kts': `pluginManagement {\n    repositories {\n        google()\n        mavenCentral()\n        gradlePluginPortal()\n    }\n}\ndependencyResolutionManagement {\n    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)\n    repositories {\n        google()\n        mavenCentral()\n    }\n}\n\nrootProject.name = "${name}"\ninclude(":app")\n`,
    'build.gradle.kts': `// Top-level build file\nplugins {\n    id("com.android.application") version "${AND_AGP}" apply false\n${kt ? `    id("org.jetbrains.kotlin.android") version "${AND_KOTLIN}" apply false\n` : ''}${compose ? `    id("org.jetbrains.kotlin.plugin.compose") version "${AND_KOTLIN}" apply false\n` : ''}}\n`,
    'gradle.properties': 'org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8\nandroid.useAndroidX=true\nkotlin.code.style=official\nandroid.nonTransitiveRClass=true\n',
    'gradle/wrapper/gradle-wrapper.properties': `distributionBase=GRADLE_USER_HOME\ndistributionPath=wrapper/dists\ndistributionUrl=https\\://services.gradle.org/distributions/gradle-${AND_GRADLE}-bin.zip\nnetworkTimeout=10000\nvalidateDistributionUrl=true\nzipStoreBase=GRADLE_USER_HOME\nzipStorePath=wrapper/dists\n`,
    '.gitignore': '*.iml\n.gradle\n/local.properties\n/.idea\n.DS_Store\n/build\n/captures\n.externalNativeBuild\n.cxx\n*.jks\n',
    'app/.gitignore': '/build\n',
    'app/proguard-rules.pro': '# Project-specific ProGuard rules\n',
    'app/build.gradle.kts': `plugins {\n    id("com.android.application")\n${kt ? '    id("org.jetbrains.kotlin.android")\n' : ''}${compose ? '    id("org.jetbrains.kotlin.plugin.compose")\n' : ''}}\n\nandroid {\n    namespace = "${pkg}"\n    compileSdk = 35\n\n    defaultConfig {\n        applicationId = "${pkg}"\n        minSdk = ${minSdk}\n        targetSdk = 35\n        versionCode = 1\n        versionName = "1.0"\n\n        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"\n    }\n\n    buildTypes {\n        release {\n            isMinifyEnabled = false\n            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")\n        }\n    }\n    compileOptions {\n        sourceCompatibility = JavaVersion.VERSION_11\n        targetCompatibility = JavaVersion.VERSION_11\n    }\n${kt ? '    kotlinOptions {\n        jvmTarget = "11"\n    }\n' : ''}${compose ? '    buildFeatures {\n        compose = true\n    }\n' : ''}}\n\ndependencies {\n${compose
      ? '    implementation("androidx.core:core-ktx:1.15.0")\n    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")\n    implementation("androidx.activity:activity-compose:1.9.3")\n    implementation(platform("androidx.compose:compose-bom:2024.12.01"))\n    implementation("androidx.compose.ui:ui")\n    implementation("androidx.compose.ui:ui-graphics")\n    implementation("androidx.compose.ui:ui-tooling-preview")\n    implementation("androidx.compose.material3:material3")\n    debugImplementation("androidx.compose.ui:ui-tooling")\n'
      : `${kt ? '    implementation("androidx.core:core-ktx:1.15.0")\n' : ''}    implementation("androidx.appcompat:appcompat:1.7.0")\n    implementation("com.google.android.material:material:1.12.0")\n    implementation("androidx.constraintlayout:constraintlayout:2.2.0")\n`}    testImplementation("junit:junit:4.13.2")\n}\n`,
    'app/src/main/AndroidManifest.xml': `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n\n    <application\n        android:allowBackup="true"\n        android:icon="@android:drawable/sym_def_app_icon"\n        android:label="@string/app_name"\n        android:supportsRtl="true"\n        android:theme="@style/Theme.${name}">\n        <activity\n            android:name=".MainActivity"\n            android:exported="true">\n            <intent-filter>\n                <action android:name="android.intent.action.MAIN" />\n                <category android:name="android.intent.category.LAUNCHER" />\n            </intent-filter>\n        </activity>\n    </application>\n\n</manifest>\n`,
    'app/src/main/res/values/strings.xml': `<resources>\n    <string name="app_name">${name}</string>\n</resources>\n`,
    'app/src/main/res/values/themes.xml': compose
      ? `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <style name="Theme.${name}" parent="android:Theme.Material.Light.NoActionBar" />\n</resources>\n`
      : `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <style name="Theme.${name}" parent="Theme.Material3.DayNight.NoActionBar" />\n</resources>\n`,
    [`app/src/test/java/${p}/ExampleUnitTest.${kt ? 'kt' : 'java'}`]: kt
      ? `package ${pkg}\n\nimport org.junit.Assert.assertEquals\nimport org.junit.Test\n\nclass ExampleUnitTest {\n    @Test\n    fun addition_isCorrect() {\n        assertEquals(4, 2 + 2)\n    }\n}\n`
      : `package ${pkg};\n\nimport static org.junit.Assert.assertEquals;\n\nimport org.junit.Test;\n\npublic class ExampleUnitTest {\n    @Test\n    public void addition_isCorrect() {\n        assertEquals(4, 2 + 2);\n    }\n}\n`
  };
  if (!compose) files['app/src/main/res/layout/activity_main.xml'] = `<?xml version="1.0" encoding="utf-8"?>\n<androidx.constraintlayout.widget.ConstraintLayout xmlns:android="http://schemas.android.com/apk/res/android"\n    xmlns:app="http://schemas.android.com/apk/res-auto"\n    android:id="@+id/main"\n    android:layout_width="match_parent"\n    android:layout_height="match_parent">\n\n    <TextView\n        android:id="@+id/greeting"\n        android:layout_width="wrap_content"\n        android:layout_height="wrap_content"\n        android:text="Hello from ${name}!"\n        android:textSize="24sp"\n        app:layout_constraintBottom_toBottomOf="parent"\n        app:layout_constraintEnd_toEndOf="parent"\n        app:layout_constraintStart_toStartOf="parent"\n        app:layout_constraintTop_toTopOf="parent" />\n\n</androidx.constraintlayout.widget.ConstraintLayout>\n`;
  files[src] = compose
    ? `package ${pkg}\n\nimport android.os.Bundle\nimport android.util.Log\nimport androidx.activity.ComponentActivity\nimport androidx.activity.compose.setContent\nimport androidx.activity.enableEdgeToEdge\nimport androidx.compose.foundation.layout.fillMaxSize\nimport androidx.compose.foundation.layout.padding\nimport androidx.compose.material3.Scaffold\nimport androidx.compose.material3.Text\nimport androidx.compose.material3.MaterialTheme\nimport androidx.compose.runtime.Composable\nimport androidx.compose.ui.Modifier\nimport androidx.compose.ui.tooling.preview.Preview\n\nclass MainActivity : ComponentActivity() {\n    override fun onCreate(savedInstanceState: Bundle?) {\n        super.onCreate(savedInstanceState)\n        Log.i("${name}", "onCreate")\n        enableEdgeToEdge()\n        setContent {\n            MaterialTheme {\n                Scaffold(modifier = Modifier.fillMaxSize()) { innerPadding ->\n                    Greeting(name = "${name}", modifier = Modifier.padding(innerPadding))\n                }\n            }\n        }\n    }\n}\n\n@Composable\nfun Greeting(name: String, modifier: Modifier = Modifier) {\n    Text(text = "Hello from $name!", modifier = modifier)\n}\n\n@Preview(showBackground = true)\n@Composable\nfun GreetingPreview() {\n    MaterialTheme {\n        Greeting("Android")\n    }\n}\n`
    : kt
      ? `package ${pkg}\n\nimport android.os.Bundle\nimport android.util.Log\nimport androidx.appcompat.app.AppCompatActivity\n\nclass MainActivity : AppCompatActivity() {\n    override fun onCreate(savedInstanceState: Bundle?) {\n        super.onCreate(savedInstanceState)\n        setContentView(R.layout.activity_main)\n        Log.i("${name}", "onCreate")\n    }\n}\n`
      : `package ${pkg};\n\nimport android.os.Bundle;\nimport android.util.Log;\n\nimport androidx.appcompat.app.AppCompatActivity;\n\npublic class MainActivity extends AppCompatActivity {\n    @Override\n    protected void onCreate(Bundle savedInstanceState) {\n        super.onCreate(savedInstanceState);\n        setContentView(R.layout.activity_main);\n        Log.i("${name}", "onCreate");\n    }\n}\n`;
  if (sdkDir) files['local.properties'] = `sdk.dir=${sdkDir.replace(/\\/g, '\\\\').replace(/:/g, '\\:')}\n`;
  return { files, main: src };
}
function andNewProject() {
  let tpl = AND_TEMPLATES[0];
  const list = h('div', { class: 'dlg-list tpl-list and-tpls' });
  const nameIn = h('input', { class: 'dlg-input', id: 'anName', spellcheck: false, value: 'MyApplication' });
  const pkgIn = h('input', { class: 'dlg-input', id: 'anPkg', spellcheck: false, value: 'com.example.myapplication' });
  const locIn = h('input', { class: 'dlg-input', id: 'anLoc', spellcheck: false });
  const minIn = h('select', { id: 'anMin' }, ...[[24, '7.0 Nougat'], [26, '8.0 Oreo'], [28, '9 Pie'], [29, '10'], [30, '11'], [31, '12'], [33, '13'], [34, '14']].map(([v, n]) => h('option', { value: v }, `API ${v} ("${n}")`)));
  minIn.value = '24';
  const err = h('div', { class: 'np-err' });
  let pkgTouched = false;
  pkgIn.oninput = () => { pkgTouched = true; };
  nameIn.oninput = () => { if (!pkgTouched) pkgIn.value = `com.example.${nameIn.value.toLowerCase().replace(/[^a-z0-9]/g, '')}`; };
  api.projectsDir().then((d) => { if (!locIn.value) locIn.value = load('lastProjectsDir', null) || d; });
  const draw = () => {
    list.innerHTML = '';
    for (const t of AND_TEMPLATES) {
      const r = h('div', { class: `dlg-item tpl${t === tpl ? ' sel' : ''}` }, h('div', { class: 'tpl-name' }, t.name), h('div', { class: 'dlg-desc' }, t.desc), h('div', { class: 'tpl-tags' }, h('span', {}, t.lang), h('span', {}, 'Android')));
      r.dataset.tpl = t.id;
      r.onclick = () => { tpl = t; draw(); };
      list.appendChild(r);
    }
  };
  draw();
  const row = (label, ...el) => h('label', { class: 'np-row' }, h('span', {}, label), h('div', { class: 'np-field' }, ...el));
  const dlg = makeDialog({
    title: 'New Android Project', cls: 'dlg-wide and-dlg',
    body: h('div', {}, list, row('Name', nameIn), row('Package name', pkgIn), row('Save location', locIn), row('Minimum SDK', minIn), err),
    buttons: ['spacer', { label: 'Finish', primary: true, id: 'anCreate', onClick: () => create() }, { label: 'Cancel', onClick: (close) => close() }]
  });
  async function create() {
    const n = nameIn.value.trim();
    const pkg = pkgIn.value.trim();
    if (!/^[A-Za-z][\w]*$/.test(n)) { err.textContent = 'The name can contain letters, digits and "_", and must start with a letter.'; return; }
    if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(pkg)) { err.textContent = 'The package name needs at least two parts (com.example.app), in lower case.'; return; }
    const loc = locIn.value.trim().replace(/[\\/]+$/, '');
    const s = loc.includes('\\') ? '\\' : '/';
    const dir = `${loc}${s}${n}`;
    if (await api.exists(dir)) { err.textContent = `The folder "${dir}" already exists.`; return; }
    const sdk = await api.android.sdk(dir).catch(() => ({}));
    const { files, main } = andProjectFiles(tpl.id, n, pkg, +minIn.value, sdk && sdk.root);
    for (const [rel, text] of Object.entries(files)) {
      const f = `${dir}${s}${rel.replace(/\//g, s)}`;
      await api.createDir(f.slice(0, f.lastIndexOf(s))).catch(() => {});
      await api.writeFile(f, text);
    }
    store('lastProjectsDir', loc);
    dlg.close();
    // the Gradle wrapper (gradlew + its jar) comes from an installed Gradle; Android Studio makes it too
    const g = await api.capture('gradle --version', dir);
    let wrapped = false;
    if (g.ok) {
      log(`Adding the Gradle wrapper (Gradle ${AND_GRADLE})...\n`, 'info');
      const w = await api.android.wrapper(dir, AND_GRADLE);
      if (w.error) log(`gradle wrapper: ${w.error.split(/\r?\n/).slice(-3).join('\n')}\n`, 'stderr'); else wrapped = true;
    }
    await openFolder(dir);
    await openFile(`${dir}${s}${main.replace(/\//g, s)}`);
    log(`Created ${tpl.name} "${n}" (${pkg}) in ${dir}. Build: Ctrl+Shift+B, run on the selected device: Ctrl+F5, debug: F5.\n`, 'info');
    if (!wrapped) log(`The project has no Gradle wrapper (gradlew) yet: ${g.ok ? 'gradle wrapper failed (see above)' : 'Gradle is not installed'}. Install Gradle (winget install Gradle.Gradle) or open the project once in Android Studio.\n`, 'info');
    log('The first build downloads the Android Gradle Plugin and libraries (internet needed).\n', 'info');
    if (!sdk || !sdk.root) log('No Android SDK was found: install Android Studio, or set the SDK location in Tools ▸ Android ▸ SDK Manager.\n', 'stderr');
    status(`Created ${n}`);
  }
  return dlg;
}

// ---------------- Check Language Tools: the Android side ----------------
if (typeof natCheckTools === 'function') {
  const natCheckBase = natCheckTools;
  // eslint-disable-next-line no-func-assign
  natCheckTools = async function () {
    const res = await natCheckBase();
    const sdk = await api.android.sdk(state.root);
    const add = (name, ok, text, hint) => { res.push({ name, ok, version: ok ? text : '' }); log(`  ${ok ? '✓' : '✗'} ${name.padEnd(8)} ${ok ? text : `not found — ${hint}`}\n`, ok ? null : 'stderr'); };
    add('Android SDK', !!sdk.root, sdk.root || '', 'install Android Studio (or the command-line tools) and set Tools ▸ Android ▸ SDK Manager ▸ location');
    let adbv = '';
    if (sdk.adb) { const r = await api.android.adb(state.root, ['version']); adbv = (r.stdout.split(/\r?\n/)[0] || '').trim(); }
    add('adb', !!sdk.adb, adbv || sdk.adb || '', 'SDK Manager ▸ Android SDK Platform-Tools');
    add('emulator', !!sdk.emulator, sdk.emulator || '', 'SDK Manager ▸ Android Emulator');
    add('JDK (Gradle)', !!sdk.jdk || res.some((x) => x.name === 'javac' && x.ok), sdk.jdk || 'javac on PATH', 'a JDK 17+ (Android Studio has one: set JAVA_HOME to its jbr folder)');
    status(`Language tools: ${res.filter((x) => x.ok).length} of ${res.length} found (see Output)`);
    return res;
  };
}

Object.assign(commands, {
  newAndroidProject: () => andNewProject(),
  androidDeviceManager: () => andDeviceManager(),
  androidSdkManager: () => andSdkManager(),
  androidLogcat: () => { andLogcatPanel(); showPanel('logcat'); if (!AND.logOn) andLogcatStart(); },
  androidAnalyzeApk: () => andAnalyze(),
  androidSignedBuild: () => andSignDialog(),
  androidSync: async () => { await andRefresh(); status(AND.info && AND.info.modules.length ? `Synced: ${AND.info.modules.map((m) => m.name).join(', ')}` : 'No Android module found'); }
});
bus.on('ready', () => andLogcatPanel());
