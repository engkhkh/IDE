// Test helper (Phase 47): a stand-in Android SDK and Gradle Android project for machines without Android Studio.
// adb / emulator / avdmanager / sdkmanager are small Node scripts that keep their state in <sdk>/.state.json:
// "am start -D" starts a real JVM waiting for a debugger (JDWP), "adb forward tcp:N jdwp:PID" proxies to it,
// "adb logcat" prints threadtime lines. aapt is the real one when installed. gradlew builds a real APK with aapt.
'use strict';
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ADB = String.raw`#!/usr/bin/env node
const fs = require('fs'), path = require('path'), net = require('net'), { spawn, execSync } = require('child_process');
const SDK = path.resolve(__dirname, '..');
const SF = path.join(SDK, '.state.json');
const st = () => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { installed: {}, devices: [{ serial: 'emulator-5554', avd: 'Pixel_8_API_35', model: 'sdk_gphone64_x86_64', api: 35, release: '15' }], log: [] }; } };
const save = (s) => fs.writeFileSync(SF, JSON.stringify(s, null, 1));
let a = process.argv.slice(2);
const s = st();
let serial = null;
if (a[0] === '-s') { serial = a[1]; a = a.slice(2); }
s.log.push(a.join(' ')); save(s);
const dev = s.devices.find((d) => d.serial === serial) || s.devices[0];
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
if (a[0] === 'version') { console.log('Android Debug Bridge version 1.0.41\nVersion 35.0.2-shim'); process.exit(0); }
if (a[0] === 'devices') { console.log('List of devices attached'); for (const d of s.devices) console.log(d.serial + '\tdevice product:' + d.model + ' model:' + (d.avd ? d.avd.replace(/_API_\d+$/, '') : d.model) + ' device:emu64x transport_id:1'); console.log(''); process.exit(0); }
if (a[0] === 'connect') { s.devices.push({ serial: a[1], model: 'Pixel_7', api: 34, release: '14' }); save(s); console.log('connected to ' + a[1]); process.exit(0); }
if (a[0] === 'pair') { console.log('Successfully paired to ' + a[1]); process.exit(0); }
if (a[0] === 'emu' && a[1] === 'kill') { s.devices = s.devices.filter((d) => d.serial !== serial); save(s); console.log('OK: killing emulator, bye bye'); process.exit(0); }
if (a[0] === 'install') {
  const apk = a[a.length - 1];
  if (!fs.existsSync(apk)) { console.error('adb: failed to stat ' + apk); process.exit(1); }
  const out = execSync('aapt dump badging ' + JSON.stringify(apk) + ' 2>/dev/null || true').toString();
  const pkg = (/package: name='([^']+)'/.exec(out) || [])[1] || 'unknown';
  s.installed[pkg] = apk; save(s);
  console.log('Performing Streamed Install\nSuccess'); process.exit(0);
}
if (a[0] === 'forward') {
  if (a[1] === '--remove') { const f = (s.forwards || {})[a[2]]; if (f && alive(f)) process.kill(f); delete (s.forwards || {})[a[2]]; save(s); process.exit(0); }
  const port = +a[1].split(':')[1];
  const pid = +a[2].split(':')[1];
  const app = Object.values(s.apps || {}).find((x) => x.pid === pid);
  if (!app) { console.error('error: no such jdwp process ' + pid); process.exit(1); }
  // a detached TCP proxy localhost:port -> the app's JDWP port
  const p = spawn(process.execPath, ['-e', 'const net=require("net");net.createServer((c)=>{const u=net.connect(' + app.jdwp + ',"127.0.0.1");c.pipe(u);u.pipe(c);u.on("error",()=>c.destroy());c.on("error",()=>u.destroy());}).listen(' + port + ',"127.0.0.1");setTimeout(()=>process.exit(0),600000);'], { detached: true, stdio: 'ignore' });
  p.unref();
  s.forwards = s.forwards || {}; s.forwards['tcp:' + port] = p.pid; save(s);
  setTimeout(() => process.exit(0), 300);
  return;
}
if (a[0] === 'logcat') {
  if (a[1] === '-c') { s.logcat = []; save(s); process.exit(0); }
  const pad = (n) => String(n).padStart(2, '0');
  let n = 0;
  const line = (pid, lvl, tag, msg) => { const d = new Date(); console.log(pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '.' + String(d.getMilliseconds()).padStart(3, '0') + ' ' + String(pid).padStart(5) + ' ' + String(pid + 7).padStart(5) + ' ' + lvl + ' ' + tag + ': ' + msg); };
  line(512, 'I', 'ActivityManager', 'System ready');
  line(640, 'D', 'WifiService', 'scan done');
  const tick = () => {
    const cur = st();
    const app = Object.values(cur.apps || {}).find((x) => alive(x.pid)) || Object.entries(cur.apps || {}).map(([k, v]) => ({ ...v, pkg: k }))[0];
    n++;
    if (app) {
      line(app.pid, 'I', 'MyApplication', 'onCreate ' + n);
      if (n === 2) line(app.pid, 'W', 'MyApplication', 'low memory warning');
      if (n === 3) { line(app.pid, 'E', 'AndroidRuntime', 'FATAL EXCEPTION: main'); line(app.pid, 'E', 'AndroidRuntime', '\tat com.example.app.MainActivity.compute(MainActivity.java:6)'); }
    }
    line(512, 'V', 'ActivityManager', 'heartbeat ' + n);
  };
  const t = setInterval(tick, 400);
  process.on('SIGTERM', () => { clearInterval(t); process.exit(0); });
  return;
}
if (a[0] === 'shell') {
  const cmd = a.slice(1).join(' ');
  if (/getprop/.test(cmd)) { console.log(dev.api + '\n' + dev.release + '\n' + (dev.avd || '')); process.exit(0); }
  let m = /^pidof (\S+)/.exec(cmd);
  if (m) { const app = (s.apps || {})[m[1]]; if (app && alive(app.pid)) { console.log(app.pid); process.exit(0); } process.exit(1); }
  m = /^am force-stop (\S+)/.exec(cmd);
  if (m) { const app = (s.apps || {})[m[1]]; if (app && alive(app.pid)) { try { process.kill(app.pid); } catch {} } process.exit(0); }
  m = /^am start (.*)-n (\S+)/.exec(cmd);
  if (m) {
    const [pkg, act] = m[2].split('/');
    if (!s.installed[pkg]) { console.log('Starting: Intent { cmp=' + m[2] + ' }'); console.error('Error type 3\nError: Activity class {' + m[2] + '} does not exist.'); process.exit(1); }
    const debug = /-D\b/.test(m[1]);
    const classes = process.env.SHIM_APP_CLASSES || path.join(SDK, 'appclasses');
    const jdwp = 9100 + Math.floor(Math.random() * 400);
    const cls = act.startsWith('.') ? pkg + act : act;
    const p = spawn('java', [...(debug ? ['-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:' + jdwp] : []), '-cp', classes, cls], { detached: true, stdio: 'ignore' });
    p.unref();
    s.apps = s.apps || {}; s.apps[pkg] = { pid: p.pid, jdwp }; save(s);
    console.log('Starting: Intent { act=android.intent.action.MAIN cat=[android.intent.category.LAUNCHER] cmp=' + m[2] + ' }');
    setTimeout(() => process.exit(0), debug ? 700 : 100);
    return;
  }
  console.log(''); process.exit(0);
}
console.error('adb shim: unknown command ' + a.join(' ')); process.exit(1);
`;

const EMULATOR = String.raw`#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const SDK = path.resolve(__dirname, '..');
const SF = path.join(SDK, '.state.json');
const a = process.argv.slice(2);
const st = () => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { installed: {}, devices: [], log: [] }; } };
const avdDir = path.join(SDK, 'avd');
if (a[0] === '-list-avds') { for (const f of fs.readdirSync(avdDir)) if (f.endsWith('.ini')) console.log(f.slice(0, -4)); process.exit(0); }
const i = a.indexOf('-avd');
if (i >= 0) { const s = st(); const n = 5554 + s.devices.length * 2; s.devices.push({ serial: 'emulator-' + n, avd: a[i + 1], model: 'sdk_gphone64_x86_64', api: 35, release: '15', flags: a.slice(i + 2).join(' ') }); s.log.push('emulator ' + a.join(' ')); fs.writeFileSync(SF, JSON.stringify(s, null, 1)); setTimeout(() => process.exit(0), 200); }
`;
const AVDMANAGER = String.raw`#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const SDK = path.resolve(__dirname, '..', '..', '..');
const a = process.argv.slice(2);
if (a[0] === 'create' && a[1] === 'avd') {
  const name = a[a.indexOf('-n') + 1], img = a[a.indexOf('-k') + 1];
  if (!fs.existsSync(path.join(SDK, ...img.split(';')))) { console.error('Error: Package path is not valid. Valid system image paths are:'); process.exit(1); }
  process.stdout.write('Do you wish to create a custom hardware profile? [no] ');
  process.stdin.once('data', () => { fs.writeFileSync(path.join(SDK, 'avd', name + '.ini'), 'image.sysdir.1=' + img + '\n'); console.log('\nCreated ' + name); process.exit(0); });
} else { console.error('avdmanager shim'); process.exit(1); }
`;
const SDKMANAGER = String.raw`#!/usr/bin/env node
console.log('[=======================================] 100% Unzipping... ' + process.argv.slice(2).join(' '));
console.log('Installed (shim): ' + process.argv.slice(3).join(' '));
`;

// the APK that gradlew "builds": a real one made with aapt (manifest + resources) plus a minimal classes.dex header
function makeApk(dir, pkg, activity, out) {
  const tmp = path.join(dir, '.apk-src');
  fs.mkdirSync(path.join(tmp, 'res', 'values'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'AndroidManifest.xml'), `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${pkg}" android:versionCode="3" android:versionName="1.2">
  <uses-sdk android:minSdkVersion="21" android:targetSdkVersion="23" />
  <uses-permission android:name="android.permission.INTERNET" />
  <application android:label="@string/app_name"><activity android:name="${activity}"><intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter></activity></application>
</manifest>`);
  fs.writeFileSync(path.join(tmp, 'res', 'values', 'strings.xml'), '<resources><string name="app_name">My Application</string></resources>');
  const jar = fs.readdirSync('/usr/lib/android-sdk/platforms').map((p) => `/usr/lib/android-sdk/platforms/${p}/android.jar`).find((f) => fs.existsSync(f));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.rmSync(out, { force: true });
  execSync(`aapt package -f -M AndroidManifest.xml -S res -I ${jar} -F ${JSON.stringify(out)}`, { cwd: tmp, stdio: 'pipe' });
  // classes.dex: a dex header (magic, ... method_ids_size @88 = 1234, class_defs_size @96 = 56) padded with data so it compresses
  const dex = Buffer.alloc(4096);
  dex.write('dex\n035\0', 0, 'latin1');
  dex.writeUInt32LE(1234, 88);
  dex.writeUInt32LE(56, 96);
  for (let i = 112; i < dex.length; i++) dex[i] = i % 7;
  fs.writeFileSync(path.join(tmp, 'classes.dex'), dex);
  fs.mkdirSync(path.join(tmp, 'lib', 'arm64-v8a'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'lib', 'arm64-v8a', 'libnative.so'), Buffer.alloc(2048, 1));
  execSync(`zip -q ${JSON.stringify(out)} classes.dex lib/arm64-v8a/libnative.so`, { cwd: tmp });
}

function makeSdk(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  const w = (rel, text, mode) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); if (mode) fs.chmodSync(f, mode); return f; };
  w('platform-tools/adb', ADB, 0o755);
  w('emulator/emulator', EMULATOR, 0o755);
  w('cmdline-tools/latest/bin/avdmanager', AVDMANAGER, 0o755);
  w('cmdline-tools/latest/bin/sdkmanager', SDKMANAGER, 0o755);
  fs.mkdirSync(path.join(dir, 'platforms', 'android-35'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'platforms', 'android-34'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'system-images', 'android-35', 'google_apis', 'x86_64'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'avd'), { recursive: true });
  w('avd/Pixel_8_API_35.ini', 'image.sysdir.1=system-images/android-35/google_apis/x86_64/\n');
  w('avd/Tablet_API_34.ini', 'image.sysdir.1=system-images/android-34/google_apis/x86_64/\n');
  const bt = path.join(dir, 'build-tools', '35.0.0');
  fs.mkdirSync(bt, { recursive: true });
  try { fs.symlinkSync(execSync('command -v aapt').toString().trim(), path.join(bt, 'aapt')); } catch { /* no aapt */ }
  return dir;
}

// a Gradle Android project (Java sources, so the debug test can compile and run them with javac / java)
function makeProject(dir, sdkDir) {
  fs.rmSync(dir, { recursive: true, force: true });
  const w = (rel, text, mode) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); if (mode) fs.chmodSync(f, mode); return f; };
  w('settings.gradle.kts', 'pluginManagement { repositories { google(); mavenCentral() } }\nrootProject.name = "MyApplication"\ninclude(":app")\n');
  w('build.gradle.kts', 'plugins {\n    id("com.android.application") version "8.7.3" apply false\n}\n');
  w('local.properties', `sdk.dir=${sdkDir}\n`);
  w('app/build.gradle.kts', `plugins {\n    id("com.android.application")\n}\n\nandroid {\n    namespace = "com.example.app"\n    compileSdk = 35\n\n    defaultConfig {\n        applicationId = "com.example.app"\n        minSdk = 24\n        targetSdk = 35\n    }\n\n    buildTypes {\n        release {\n            isMinifyEnabled = false\n        }\n        create("staging") {\n            initWith(getByName("debug"))\n        }\n    }\n}\n`);
  w('app/src/main/AndroidManifest.xml', '<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <application android:label="My Application">\n        <activity android:name=".MainActivity" android:exported="true">\n            <intent-filter>\n                <action android:name="android.intent.action.MAIN" />\n                <category android:name="android.intent.category.LAUNCHER" />\n            </intent-filter>\n        </activity>\n    </application>\n</manifest>\n');
  // "the app": a plain Java main so the shim device can run it in a JVM (line 6 is in compute)
  w('app/src/main/java/com/example/app/MainActivity.java', 'package com.example.app;\n\npublic class MainActivity {\n    static int compute(int x) {\n        int doubled = x * 2;\n        return doubled + 1;\n    }\n\n    public static void main(String[] args) throws Exception {\n        int total = 0;\n        for (int i = 0; i < 3; i++) total += compute(i + 20);\n        System.out.println("total=" + total);\n        Thread.sleep(500);\n    }\n}\n');
  // gradlew: assemble<Variant> copies the prebuilt APK into build/outputs/apk/<variant>/; a source with BROKEN fails like kotlinc
  const apk = path.join(dir, '.prebuilt', 'app.apk');
  makeApk(dir, 'com.example.app', '.MainActivity', apk);
  fs.rmSync(path.join(dir, '.apk-src'), { recursive: true, force: true });
  w('gradlew', `#!/bin/sh
# Gradle wrapper stand-in for tests
echo "> Configure project :app"
echo "args: $*" | sed 's/password=[^ ]*/password=***/g' >> "$(dirname "$0")/.gradle-calls.log"
for a in "$@"; do case "$a" in -Pandroid.injected.signing.store.password=*) echo "store password length: $(printf %s "\${a#*=}" | wc -c)" >> "$(dirname "$0")/.gradle-calls.log" ;; esac; done
echo "JAVA_HOME=$JAVA_HOME ANDROID_HOME=$ANDROID_HOME" >> "$(dirname "$0")/.gradle-calls.log"
SRC="$(dirname "$0")/app/src/main/java/com/example/app/MainActivity.java"
for t in "$@"; do
  case "$t" in
    -P*|--*) ;;
    clean) echo "> Task :app:clean"; rm -rf "$(dirname "$0")/app/build" ;;
    :app:assemble*|:app:bundle*)
      v=$(echo "$t" | sed 's/^:app:assemble//; s/^:app:bundle//' | tr 'A-Z' 'a-z')
      if grep -q BROKEN "$SRC"; then
        echo "> Task :app:compileDebugJavaWithJavac FAILED"
        echo "$SRC:6: error: cannot find symbol"
        echo "e: file://$(cd "$(dirname "$0")" && pwd)/app/src/main/java/com/example/app/Util.kt:3:5 Unresolved reference 'foo'."
        echo "BUILD FAILED in 1s"; exit 1
      fi
      mkdir -p "$(dirname "$0")/app/build/outputs/apk/$v" "$(dirname "$0")/app/build/outputs/bundle/$v"
      cp "$(dirname "$0")/.prebuilt/app.apk" "$(dirname "$0")/app/build/outputs/apk/$v/app-$v.apk"
      case "$t" in :app:bundle*) cp "$(dirname "$0")/.prebuilt/app.apk" "$(dirname "$0")/app/build/outputs/bundle/$v/app-$v.aab" ;; esac
      echo "> Task $t" ;;
  esac
done
echo "BUILD SUCCESSFUL in 1s"
`, 0o755);
  // the classes the shim device runs
  const classes = path.join(sdkDir, 'appclasses');
  fs.mkdirSync(classes, { recursive: true });
  execSync(`javac -g -d ${JSON.stringify(classes)} ${JSON.stringify(path.join(dir, 'app/src/main/java/com/example/app/MainActivity.java'))}`, { stdio: 'pipe' });
  return dir;
}

module.exports = { makeSdk, makeProject, makeApk };
