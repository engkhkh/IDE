// Nova IDE - Android (like Android Studio): the Android SDK (adb, emulator, avdmanager, sdkmanager, build-tools),
// Gradle Android projects (modules, applicationId, launcher activity, variants), devices and emulators (Device Manager),
// Logcat, install / launch / debug (JDWP through adb forward), APK Analyzer, signing keys.
'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { spawn, execFile } = require('child_process');

const isWin = process.platform === 'win32';
const exe = (p) => (isWin ? `${p}.exe` : p);
const bat = (p) => (isWin ? `${p}.bat` : p);

// ---------------- the SDK ----------------
// settings.androidSdk, ANDROID_HOME / ANDROID_SDK_ROOT, the project's local.properties (sdk.dir), Android Studio's default place
function sdkCandidates(root, settings = {}) {
  const out = [];
  if (settings.androidSdk) out.push(settings.androidSdk);
  for (const v of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) if (process.env[v]) out.push(process.env[v]);
  if (root) {
    try {
      const lp = fs.readFileSync(path.join(root, 'local.properties'), 'utf8');
      const m = /^\s*sdk\.dir\s*=\s*(.+)$/m.exec(lp);
      if (m) out.push(m[1].trim().replace(/\\:/g, ':').replace(/\\\\/g, '\\'));
    } catch { /* none */ }
  }
  const home = os.homedir();
  if (isWin) out.push(path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Android', 'Sdk'));
  else if (process.platform === 'darwin') out.push(path.join(home, 'Library', 'Android', 'sdk'));
  else out.push(path.join(home, 'Android', 'Sdk'), '/usr/lib/android-sdk', '/opt/android-sdk');
  return [...new Set(out)];
}
const listDir = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
function sdkInfo(root, settings) {
  for (const dir of sdkCandidates(root, settings)) {
    if (!fs.existsSync(dir)) continue;
    const tool = (...p) => { const f = path.join(dir, ...p); return fs.existsSync(f) ? f : null; };
    const cmdline = listDir(path.join(dir, 'cmdline-tools')).sort().reverse().map((v) => path.join(dir, 'cmdline-tools', v, 'bin')).find((b) => fs.existsSync(path.join(b, bat('sdkmanager'))));
    const platforms = listDir(path.join(dir, 'platforms')).filter((x) => /^android-/.test(x)).sort((a, b) => parseInt(b.slice(8), 10) - parseInt(a.slice(8), 10));
    const buildTools = listDir(path.join(dir, 'build-tools')).sort().reverse();
    const images = [];
    for (const api of listDir(path.join(dir, 'system-images'))) for (const tag of listDir(path.join(dir, 'system-images', api))) for (const abi of listDir(path.join(dir, 'system-images', api, tag))) images.push(`system-images;${api};${tag};${abi}`);
    return {
      root: dir,
      adb: tool('platform-tools', exe('adb')),
      emulator: tool('emulator', exe('emulator')),
      sdkmanager: cmdline ? path.join(cmdline, bat('sdkmanager')) : tool('tools', 'bin', bat('sdkmanager')),
      avdmanager: cmdline ? path.join(cmdline, bat('avdmanager')) : tool('tools', 'bin', bat('avdmanager')),
      aapt: buildTools.map((b) => tool('build-tools', b, exe('aapt'))).find(Boolean) || null,
      platforms, buildTools, images
    };
  }
  return { root: null, platforms: [], buildTools: [], images: [] };
}
// Android Studio's own JDK (jbr) when JAVA_HOME is not set: Gradle needs a JDK 17+
function studioJdk() {
  const c = isWin ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Android', 'Android Studio', 'jbr')] : process.platform === 'darwin' ? ['/Applications/Android Studio.app/Contents/jbr/Contents/Home'] : [path.join(os.homedir(), 'android-studio', 'jbr'), '/opt/android-studio/jbr', '/snap/android-studio/current/jbr'];
  return c.find((d) => fs.existsSync(path.join(d, 'bin', exe('java')))) || null;
}

// a .bat (sdkmanager, avdmanager, gradle) runs through cmd.exe: quote the path (spaces) and arguments (spaces, ";")
const winQ = (a) => (/[\s;&|<>^()"]/.test(a) ? `"${String(a).replace(/"/g, '""')}"` : a);
const viaCmd = (file) => isWin && /\.(bat|cmd)$/i.test(file);
const run = (file, args, opts = {}) => new Promise((resolve) => {
  const cmd = viaCmd(file);
  execFile(cmd ? winQ(file) : file, cmd ? args.map(winQ) : args, { cwd: opts.cwd, timeout: opts.timeout || 30000, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: opts.env || process.env, encoding: opts.encoding || 'utf8', shell: cmd }, (err, stdout, stderr) => resolve({ ok: !err, code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: stdout || '', stderr: stderr || (err && !stdout ? err.message : '') }));
});

// ---------------- devices and emulators ----------------
// "emulator-5554 device product:sdk_gphone64 model:Pixel_8 device:emu64 transport_id:1"
function parseDevices(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^(\S+)\s+(device|offline|unauthorized|recovery|sideload|bootloader|authorizing|no permissions\S*)\b(.*)$/.exec(line.trim());
    if (!m || /^List of devices/.test(line)) continue;
    const kv = Object.fromEntries([...m[3].matchAll(/(\w+):(\S+)/g)].map((x) => [x[1], x[2]]));
    out.push({ serial: m[1], state: m[2], model: (kv.model || '').replace(/_/g, ' '), product: kv.product || '', device: kv.device || '', emulator: /^emulator-\d+$/.test(m[1]) });
  }
  return out;
}
async function devices(sdk) {
  if (!sdk.adb) return { error: 'adb was not found: install the Android SDK Platform-Tools (Android Studio ▸ SDK Manager, or set "androidSdk" in settings)' };
  const r = await run(sdk.adb, ['devices', '-l']);
  if (!r.ok) return { error: r.stderr || r.stdout };
  const list = parseDevices(r.stdout);
  for (const d of list.filter((x) => x.state === 'device')) {
    const p = await run(sdk.adb, ['-s', d.serial, 'shell', 'getprop ro.build.version.sdk; getprop ro.build.version.release; getprop ro.kernel.qemu.avd_name'], { timeout: 8000 });
    const [api, release, avd] = p.stdout.split(/\r?\n/).map((x) => x.trim());
    Object.assign(d, { api: +api || null, release: release || '', avd: avd || '' });
  }
  return { devices: list };
}
async function avds(sdk) {
  if (!sdk.emulator) return { avds: [], error: 'The Android Emulator is not installed (SDK Manager ▸ Android Emulator)' };
  const r = await run(sdk.emulator, ['-list-avds']);
  return { avds: r.stdout.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !/^(INFO|WARNING|ERROR)\b/.test(x)) };
}
function startAvd(sdk, name, opts = {}) {
  if (!sdk.emulator) return { error: 'The Android Emulator is not installed' };
  const args = ['-avd', name, '-netdelay', 'none', '-netspeed', 'full', ...(opts.coldBoot ? ['-no-snapshot-load'] : []), ...(opts.wipe ? ['-wipe-data'] : [])];
  const p = spawn(sdk.emulator, args, { detached: true, stdio: 'ignore', windowsHide: false });
  p.unref();
  return { ok: true, pid: p.pid };
}
// Create Device: avdmanager create avd (a phone with the newest installed system image)
async function createAvd(sdk, { name, image, device }) {
  if (!sdk.avdmanager) return { error: 'avdmanager was not found: install the Android SDK Command-line Tools (SDK Manager)' };
  if (!/^[\w.-]+$/.test(name || '')) return { error: 'An AVD name can contain letters, digits, ".", "_" and "-"' };
  const img = image || sdk.images.slice().sort().reverse()[0];
  if (!img) return { error: 'No system image installed: install one (SDK Manager ▸ e.g. system-images;android-35;google_apis;x86_64)' };
  return new Promise((resolve) => {
    const args = ['create', 'avd', '-n', name, '-k', img, ...(device ? ['-d', device] : [])];
    const p = viaCmd(sdk.avdmanager) ? spawn(winQ(sdk.avdmanager), args.map(winQ), { shell: true, windowsHide: true }) : spawn(sdk.avdmanager, args, { windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => { out += d; if (/custom hardware profile/i.test(String(d))) p.stdin.write('no\n'); });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve(code === 0 ? { ok: true, name, image: img, output: out } : { error: out.trim() || `avdmanager exited with ${code}` }));
    p.on('error', (e) => resolve({ error: e.message }));
  });
}

// ---------------- the project ----------------
const readText = (f) => fsp.readFile(f, 'utf8').catch(() => '');
// settings.gradle(.kts): include(":app", ":lib") / include ':app'
function parseModules(text) {
  const mods = new Set();
  for (const m of String(text).matchAll(/include\s*\(?([^)\n]+)\)?/g)) for (const x of m[1].matchAll(/["']:?([\w:.-]+)["']/g)) mods.add(x[1].replace(/:/g, '/'));
  return [...mods];
}
// the body of "name { ... }" (braces matched), or null
function block(text, name) {
  const m = new RegExp(`\\b${name}\\s*\\{`).exec(text);
  if (!m) return null;
  let depth = 1;
  for (let i = m.index + m[0].length; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(m.index + m[0].length, i);
  }
  return null;
}
// the names declared at the top level of a block body: release { / create("staging") { / getByName("debug") {
function topNames(body) {
  const out = [];
  let depth = 0;
  for (const line of String(body).split('\n')) {
    if (depth === 0) { const m = /^\s*(?:create\(\s*["'](\w+)["']\s*\)|getByName\(\s*["'](\w+)["']\s*\)|named\(\s*["'](\w+)["']\s*\)|(\w+))\s*\{/.exec(line); if (m) out.push(m[1] || m[2] || m[3] || m[4]); }
    for (const ch of line) { if (ch === '{') depth++; else if (ch === '}') depth--; }
  }
  return out;
}
// a module's build.gradle(.kts): plugin, namespace, applicationId, SDK levels, build types and flavors
function parseModule(text) {
  const t = String(text);
  const g = (re) => (re.exec(t) || [])[1];
  const app = /com\.android\.application|android\.application|id\s*\(?\s*["']com\.android\.application/.test(t) || /alias\(libs\.plugins\.android\.application\)/.test(t);
  const lib = /com\.android\.library|android\.library/.test(t);
  const types = new Set(['debug', 'release']);
  const bt = block(t, 'buildTypes');
  if (bt) for (const n of topNames(bt)) types.add(n);
  const pf = block(t, 'productFlavors');
  const flavors = pf ? topNames(pf) : [];
  return {
    android: app || lib, application: app, library: lib && !app,
    kotlin: /kotlin|org\.jetbrains\.kotlin/.test(t), compose: /compose\s*(=\s*true|true)|buildFeatures\s*\{[^}]*compose/.test(t),
    namespace: g(/namespace\s*=?\s*["']([\w.]+)["']/), applicationId: g(/applicationId\s*=?\s*["']([\w.]+)["']/),
    minSdk: +(g(/minSdk(?:Version)?\s*=?\s*(\d+)/) || 0) || null, targetSdk: +(g(/targetSdk(?:Version)?\s*=?\s*(\d+)/) || 0) || null, compileSdk: +(g(/compileSdk(?:Version)?\s*=?\s*(\d+)/) || 0) || null,
    buildTypes: [...types], flavors
  };
}
// the launcher activity of a manifest (MAIN + LAUNCHER), full class name
function launcherActivity(manifest, namespace) {
  const pkg = (/<manifest\b[^>]*\bpackage\s*=\s*"([^"]+)"/.exec(manifest) || [])[1] || namespace || '';
  for (const m of String(manifest).matchAll(/<(activity|activity-alias)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g)) {
    const body = m[3] || '';
    if (/android\.intent\.action\.MAIN/.test(body) && /android\.intent\.category\.LAUNCHER/.test(body)) {
      const name = (/android:name\s*=\s*"([^"]+)"/.exec(m[2]) || [])[1];
      if (name) return name.startsWith('.') ? `${pkg}${name}` : name.includes('.') ? name : `${pkg}.${name}`;
    }
  }
  return null;
}
async function projectInfo(root) {
  const settings = (await readText(path.join(root, 'settings.gradle.kts'))) || (await readText(path.join(root, 'settings.gradle')));
  const modules = [];
  for (const m of parseModules(settings).length ? parseModules(settings) : ['app']) {
    const dir = path.join(root, ...m.split('/'));
    const build = (await readText(path.join(dir, 'build.gradle.kts'))) || (await readText(path.join(dir, 'build.gradle')));
    if (!build) continue;
    const info = parseModule(build);
    if (!info.android) continue;
    const manifest = await readText(path.join(dir, 'src', 'main', 'AndroidManifest.xml'));
    const variants = info.flavors.length ? info.flavors.flatMap((f) => info.buildTypes.map((b) => `${f}${b[0].toUpperCase()}${b.slice(1)}`)) : info.buildTypes;
    modules.push({ name: m, gradlePath: `:${m.replace(/\//g, ':')}`, dir, ...info, variants, packageName: info.applicationId || info.namespace || (/<manifest\b[^>]*\bpackage\s*=\s*"([^"]+)"/.exec(manifest) || [])[1] || null, activity: launcherActivity(manifest, info.namespace) });
  }
  const wrapper = fs.existsSync(path.join(root, bat('gradlew')));
  return { modules, wrapper, gradlew: wrapper ? path.join(root, bat('gradlew')) : null };
}
// app/build/outputs/apk/<flavor>/<type>/*.apk, newest first
async function findApks(dir, variant) {
  const base = path.join(dir, 'build', 'outputs', 'apk');
  const out = [];
  const walk = async (d, depth) => { for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) { const f = path.join(d, e.name); if (e.isDirectory() && depth < 4) await walk(f, depth + 1); else if (/\.apk$/i.test(e.name)) out.push({ file: f, mtime: (await fsp.stat(f)).mtimeMs }); } };
  await walk(base, 0);
  const v = String(variant || '').toLowerCase();
  const pick = out.filter((x) => !v || x.file.toLowerCase().replace(/[\\/_-]/g, '').includes(v));
  return (pick.length ? pick : out).sort((a, b) => b.mtime - a.mtime).map((x) => x.file);
}

// ---------------- Logcat ----------------
// "12-25 18:31:02.123  1234  1260 I ActivityManager: Start proc ..." (-v threadtime)
function parseLogcat(line) {
  const m = /^(\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3})\s+(\d+)\s+(\d+)\s+([VDIWEFA])\s+(.*?)\s*: (.*)$/.exec(line);
  if (!m) return null;
  return { date: m[1], time: m[2], pid: +m[3], tid: +m[4], level: m[5], tag: m[6], msg: m[7] };
}
const logcats = new Map(); // owner -> process

// ---------------- APK Analyzer ----------------
// the files of an APK (a zip) with raw and download (compressed) sizes, from its central directory
async function apkEntries(file) {
  const buf = await fsp.readFile(file);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip / APK file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count && buf.readUInt32LE(p) === 0x02014b50; i++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    entries.push({ name: buf.slice(p + 46, p + 46 + nlen).toString('utf8'), size, compressed: csize, method, local });
    p += 46 + nlen + xlen + clen;
  }
  return { buf, entries };
}
function entryData(buf, e) {
  const nlen = buf.readUInt16LE(e.local + 26);
  const xlen = buf.readUInt16LE(e.local + 28);
  const data = buf.slice(e.local + 30 + nlen + xlen, e.local + 30 + nlen + xlen + e.compressed);
  return e.method === 8 ? zlib.inflateRawSync(data) : data;
}
async function analyzeApk(file, sdk) {
  const { buf, entries } = await apkEntries(file);
  const group = (n) => (/^classes\d*\.dex$/.test(n) ? 'dex' : /^res\//.test(n) ? 'res' : n === 'resources.arsc' ? 'resources.arsc' : /^assets\//.test(n) ? 'assets' : /^lib\//.test(n) ? 'lib' : /^META-INF\//.test(n) ? 'META-INF' : n === 'AndroidManifest.xml' ? 'AndroidManifest.xml' : 'other');
  const groups = {};
  for (const e of entries) { const g = group(e.name); groups[g] = groups[g] || { size: 0, compressed: 0, files: 0 }; groups[g].size += e.size; groups[g].compressed += e.compressed; groups[g].files++; }
  // dex: method references count (header field method_ids_size) per file
  const dex = entries.filter((e) => group(e.name) === 'dex').map((e) => { try { const d = entryData(buf, e); return { name: e.name, methods: d.readUInt32LE(88), classes: d.readUInt32LE(96) }; } catch { return { name: e.name }; } });
  const abis = [...new Set(entries.filter((e) => /^lib\/[^/]+\//.test(e.name)).map((e) => e.name.split('/')[1]))];
  let badging = null;
  if (sdk && sdk.aapt) {
    const r = await run(sdk.aapt, ['dump', 'badging', file]);
    if (r.ok) {
      const g = (re) => (re.exec(r.stdout) || [])[1] || null;
      badging = { package: g(/package: name='([^']+)'/), versionCode: g(/versionCode='([^']*)'/), versionName: g(/versionName='([^']*)'/), minSdk: g(/sdkVersion:'(\d+)'/), targetSdk: g(/targetSdkVersion:'(\d+)'/), label: g(/application-label:'([^']*)'/), activity: g(/launchable-activity: name='([^']+)'/), permissions: [...r.stdout.matchAll(/uses-permission: name='([^']+)'/g)].map((m) => m[1]) };
    }
  }
  const st = await fsp.stat(file);
  return { file, size: st.size, entries: entries.map(({ name, size, compressed }) => ({ name, size, compressed })).sort((a, b) => b.compressed - a.compressed), groups, dex, abis, badging, signed: entries.some((e) => /^META-INF\/.*\.(RSA|DSA|EC)$/i.test(e.name)) };
}

// ---------------- signing: a new keystore (keytool), like Generate Signed Bundle / APK ▸ Create new ----------------
async function createKeystore({ file, password, alias, keyPassword, dname, validityYears, javaHome }) {
  const keytool = javaHome && fs.existsSync(path.join(javaHome, 'bin', exe('keytool'))) ? path.join(javaHome, 'bin', exe('keytool')) : (process.env.JAVA_HOME && fs.existsSync(path.join(process.env.JAVA_HOME, 'bin', exe('keytool'))) ? path.join(process.env.JAVA_HOME, 'bin', exe('keytool')) : 'keytool');
  if (fs.existsSync(file)) return { error: `${path.basename(file)} already exists` };
  if (!password || password.length < 6) return { error: 'The keystore password needs at least 6 characters' };
  const r = await run(keytool, ['-genkeypair', '-v', '-keystore', file, '-storetype', 'PKCS12', '-alias', alias || 'key0', '-keyalg', 'RSA', '-keysize', '2048', '-validity', String((validityYears || 25) * 365), '-storepass', password, '-keypass', keyPassword || password, '-dname', dname || 'CN=Android'], { timeout: 60000 });
  return r.ok && fs.existsSync(file) ? { ok: true, file } : { error: (r.stderr || r.stdout).trim() || 'keytool failed (is a JDK installed?)' };
}

module.exports = {
  run, studioJdk, projectInfo, sdkCandidates, sdkInfo, parseDevices, parseModules, parseModule, launcherActivity, parseLogcat, analyzeApk, apkEntries,
  register({ ipcMain, send, app }) {
    let settingsMod = null;
    const settings = async () => { try { settingsMod = settingsMod || require('./settings'); return await settingsMod.read(); } catch { return {}; } };
    const sdkFor = async (root) => sdkInfo(root, await settings());
    ipcMain.handle('android:sdk', async (_e, root) => ({ ...(await sdkFor(root)), jdk: process.env.JAVA_HOME || studioJdk() }));
    ipcMain.handle('android:project', async (_e, root) => { try { return await projectInfo(root); } catch (e) { return { error: e.message }; } });
    ipcMain.handle('android:devices', async (_e, root) => devices(await sdkFor(root)));
    ipcMain.handle('android:avds', async (_e, root) => avds(await sdkFor(root)));
    ipcMain.handle('android:startAvd', async (_e, root, name, opts) => startAvd(await sdkFor(root), name, opts));
    ipcMain.handle('android:createAvd', async (_e, root, o) => createAvd(await sdkFor(root), o));
    ipcMain.handle('android:apks', async (_e, dir, variant) => findApks(dir, variant));
    ipcMain.handle('android:analyze', async (_e, file, root) => { try { return await analyzeApk(file, await sdkFor(root)); } catch (e) { return { error: e.message }; } });
    // the Gradle wrapper for a new project, made by an installed Gradle in an empty folder (the project's own
    // build files would need the Android Gradle Plugin downloaded first), then copied in
    ipcMain.handle('android:wrapper', async (_e, dir, version) => {
      const tmp = path.join(os.tmpdir(), `nova-wrapper-${Date.now()}`);
      await fsp.mkdir(tmp, { recursive: true });
      await fsp.writeFile(path.join(tmp, 'settings.gradle'), "rootProject.name = 'wrapper'\n");
      const r = await run(isWin ? 'gradle.bat' : 'gradle', ['wrapper', '--gradle-version', version, '--distribution-type', 'bin', '--offline', '-q'], { timeout: 180000, env: { ...process.env, ...(process.env.JAVA_HOME || !studioJdk() ? {} : { JAVA_HOME: studioJdk() }) }, cwd: tmp });
      try {
        if (!fs.existsSync(path.join(tmp, 'gradlew'))) return { error: (r.stderr || r.stdout).trim() || 'gradle wrapper failed' };
        for (const f of ['gradlew', 'gradlew.bat', path.join('gradle', 'wrapper', 'gradle-wrapper.jar'), path.join('gradle', 'wrapper', 'gradle-wrapper.properties')]) {
          await fsp.mkdir(path.dirname(path.join(dir, f)), { recursive: true });
          await fsp.copyFile(path.join(tmp, f), path.join(dir, f));
        }
        await fsp.chmod(path.join(dir, 'gradlew'), 0o755).catch(() => {});
        return { ok: true };
      } finally { fsp.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
    });
    ipcMain.handle('android:createKeystore', async (_e, o) => createKeystore({ ...o, javaHome: process.env.JAVA_HOME || studioJdk() }));
    // adb: a command for a device (install, shell am start, forward, pidof...)
    ipcMain.handle('android:adb', async (_e, root, args, timeout) => { const sdk = await sdkFor(root); if (!sdk.adb) return { ok: false, stderr: 'adb was not found' }; return run(sdk.adb, args, { timeout: timeout || 120000 }); });
    ipcMain.handle('android:logcat', async (ev, root, serial, on) => {
      const owner = ev.sender.id;
      const old = logcats.get(owner);
      if (old) { try { old.kill(); } catch { /* gone */ } logcats.delete(owner); }
      if (!on) return { ok: true };
      const sdk = await sdkFor(root);
      if (!sdk.adb) return { error: 'adb was not found' };
      const p = spawn(sdk.adb, ['-s', serial, 'logcat', '-v', 'threadtime', '-T', '500'], { windowsHide: true });
      logcats.set(owner, p);
      let part = '';
      let batch = [];
      let timer = null;
      const flush = () => { timer = null; if (batch.length) { send('android:logcat', { serial, lines: batch }); batch = []; } };
      p.stdout.on('data', (d) => {
        const text = part + d.toString();
        const cut = text.lastIndexOf('\n') + 1;
        part = text.slice(cut);
        for (const l of text.slice(0, cut).split(/\r?\n/)) { const e = parseLogcat(l); if (e) batch.push(e); }
        if (!timer) timer = setTimeout(flush, 150);
      });
      p.on('close', () => { flush(); send('android:logcat', { serial, ended: true }); if (logcats.get(owner) === p) logcats.delete(owner); });
      return { ok: true };
    });
    app.on('before-quit', () => { for (const p of logcats.values()) { try { p.kill(); } catch { /* gone */ } } });
  }
};
