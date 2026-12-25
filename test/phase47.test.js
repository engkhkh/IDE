// Phase 47: Android (like Android Studio) — SDK discovery, devices, project model, Logcat parsing, APK Analyzer,
// keystores, and the jdb adapter attaching to a JVM (as it does to an app through adb forward).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync, spawn } = require('child_process');
const A = require('../main/android');

const has = (c) => { try { execSync(`command -v ${c}`, { stdio: 'ignore' }); return true; } catch { return false; } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova47-'));

test('parseDevices reads adb devices -l', () => {
  const d = A.parseDevices('List of devices attached\nemulator-5554          device product:sdk_gphone64_x86_64 model:Pixel_8 device:emu64xa transport_id:1\nR58M12ABCDE            unauthorized usb:1-1 transport_id:2\n192.168.1.20:37521     offline\n\n');
  assert.strictEqual(d.length, 3);
  assert.deepStrictEqual([d[0].serial, d[0].state, d[0].model, d[0].emulator], ['emulator-5554', 'device', 'Pixel 8', true]);
  assert.strictEqual(d[1].state, 'unauthorized');
  assert.strictEqual(d[1].emulator, false);
  assert.strictEqual(d[2].state, 'offline');
});

test('settings.gradle modules and module build files (Kotlin DSL and Groovy)', () => {
  assert.deepStrictEqual(A.parseModules('rootProject.name = "X"\ninclude(":app", ":core:data")\ninclude ":wear"'), ['app', 'core/data', 'wear']);
  const kts = A.parseModule(`plugins {\n    alias(libs.plugins.android.application)\n    alias(libs.plugins.kotlin.android)\n}\nandroid {\n    namespace = "com.example.shop"\n    compileSdk = 35\n    defaultConfig {\n        applicationId = "com.example.shop.app"\n        minSdk = 26\n        targetSdk = 35\n    }\n    buildTypes {\n        release {\n            isMinifyEnabled = true\n        }\n        create("staging") {\n        }\n    }\n    flavorDimensions += "tier"\n    productFlavors {\n        create("free") {\n        }\n        create("paid") {\n        }\n    }\n    buildFeatures {\n        compose = true\n    }\n}\n`);
  assert.strictEqual(kts.application, true);
  assert.strictEqual(kts.kotlin, true);
  assert.strictEqual(kts.compose, true);
  assert.strictEqual(kts.namespace, 'com.example.shop');
  assert.strictEqual(kts.applicationId, 'com.example.shop.app');
  assert.deepStrictEqual([kts.minSdk, kts.targetSdk, kts.compileSdk], [26, 35, 35]);
  assert.deepStrictEqual(kts.buildTypes.sort(), ['debug', 'release', 'staging']);
  assert.deepStrictEqual(kts.flavors, ['free', 'paid']);
  const groovy = A.parseModule("apply plugin: 'com.android.library'\nandroid {\n    compileSdkVersion 33\n    defaultConfig {\n        minSdkVersion 21\n    }\n}\n");
  assert.strictEqual(groovy.library, true);
  assert.strictEqual(groovy.application, false);
  assert.strictEqual(groovy.minSdk, 21);
});

test('launcherActivity finds MAIN/LAUNCHER (relative, short and full names)', () => {
  const man = (name) => `<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application><activity android:name=".Settings" /><activity android:name="${name}" android:exported="true"><intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter></activity></application></manifest>`;
  assert.strictEqual(A.launcherActivity(man('.ui.MainActivity'), 'com.example.app'), 'com.example.app.ui.MainActivity');
  assert.strictEqual(A.launcherActivity(man('MainActivity'), 'com.example.app'), 'com.example.app.MainActivity');
  assert.strictEqual(A.launcherActivity(man('org.other.Start'), 'com.example.app'), 'org.other.Start');
  assert.strictEqual(A.launcherActivity('<manifest package="old.pkg"><application><activity android:name=".Main"><intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity></application></manifest>'), 'old.pkg.Main');
  assert.strictEqual(A.launcherActivity('<manifest><application><activity android:name=".A"/></application></manifest>', 'x.y'), null);
});

test('parseLogcat reads -v threadtime lines', () => {
  const e = A.parseLogcat('12-25 18:31:02.123  1234  1260 E AndroidRuntime: FATAL EXCEPTION: main');
  assert.deepStrictEqual(e, { date: '12-25', time: '18:31:02.123', pid: 1234, tid: 1260, level: 'E', tag: 'AndroidRuntime', msg: 'FATAL EXCEPTION: main' });
  assert.strictEqual(A.parseLogcat('12-25 18:31:02.123  99  99 I chatty  : uid=1000 expire 3 lines').tag, 'chatty');
  assert.strictEqual(A.parseLogcat('--------- beginning of main'), null);
});

test('sdkInfo finds a stand-in SDK through settings and local.properties', { skip: !has('javac') || !has('aapt') }, () => {
  const { makeSdk, makeProject } = require('./android-shim');
  const sdk = makeSdk(path.join(tmp, 'sdk'));
  const proj = makeProject(path.join(tmp, 'proj'), sdk);
  const viaSettings = A.sdkInfo(null, { androidSdk: sdk });
  assert.strictEqual(viaSettings.root, sdk);
  const s = A.sdkInfo(proj, {});
  assert.strictEqual(s.root, sdk, 'local.properties sdk.dir');
  assert.ok(s.adb.endsWith(path.join('platform-tools', 'adb')));
  assert.ok(s.emulator && s.avdmanager && s.sdkmanager && s.aapt);
  assert.deepStrictEqual(s.platforms, ['android-35', 'android-34']);
  assert.deepStrictEqual(s.images, ['system-images;android-35;google_apis;x86_64']);
});

test('APK Analyzer: contents, dex counts, ABIs and aapt badging', { skip: !has('javac') || !has('aapt') }, async () => {
  const apk = path.join(tmp, 'proj', '.prebuilt', 'app.apk');
  const a = await A.analyzeApk(apk, A.sdkInfo(path.join(tmp, 'proj'), {}));
  assert.ok(a.entries.some((e) => e.name === 'AndroidManifest.xml'));
  assert.ok(a.groups.dex && a.groups['resources.arsc'] && a.groups.lib);
  assert.deepStrictEqual(a.dex, [{ name: 'classes.dex', methods: 1234, classes: 56 }]);
  assert.deepStrictEqual(a.abis, ['arm64-v8a']);
  assert.strictEqual(a.badging.package, 'com.example.app');
  assert.strictEqual(a.badging.versionName, '1.2');
  assert.strictEqual(a.badging.activity, 'com.example.app.MainActivity');
  assert.deepStrictEqual(a.badging.permissions, ['android.permission.INTERNET']);
  assert.strictEqual(a.signed, false);
  await assert.rejects(A.analyzeApk(path.join(tmp, 'proj', 'settings.gradle.kts')), /not a zip/);
});

test('jdb adapter attaches to a waiting JVM, stops at a breakpoint and evaluates', { skip: !has('javac') || !has('jdb') }, async () => {
  const classes = path.join(tmp, 'sdk', 'appclasses');
  const src = path.join(tmp, 'proj', 'app', 'src', 'main', 'java');
  const port = 9600 + Math.floor(Math.random() * 300);
  const jvm = spawn('java', [`-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:${port}`, '-cp', classes, 'com.example.app.MainActivity'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const ad = spawn(process.execPath, [path.join(__dirname, '..', 'main', 'adapters', 'java-jdb.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = Buffer.alloc(0); let seq = 1; const waiters = []; const events = [];
  ad.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const i = buf.indexOf('\r\n\r\n'); if (i < 0) break;
      const len = +/Content-Length: (\d+)/.exec(buf.slice(0, i).toString())[1];
      if (buf.length < i + 4 + len) break;
      const msg = JSON.parse(buf.slice(i + 4, i + 4 + len).toString()); buf = buf.slice(i + 4 + len);
      events.push(msg); for (const w of waiters.splice(0)) w();
    }
  });
  const send = (command, args) => { const s = seq++; const b = JSON.stringify({ seq: s, type: 'request', command, arguments: args }); ad.stdin.write(`Content-Length: ${Buffer.byteLength(b)}\r\n\r\n${b}`); return s; };
  const until = async (pred, ms = 20000) => { const end = Date.now() + ms; for (;;) { const m = events.find(pred); if (m) return m; if (Date.now() > end) throw new Error('timeout'); await new Promise((r) => { waiters.push(r); setTimeout(r, 200); }); } };
  try {
    send('initialize', { adapterID: 'java' });
    await until((m) => m.event === 'initialized');
    send('attach', { host: 'localhost', port, sourcePaths: [src] });
    const bp = send('setBreakpoints', { source: { path: path.join(src, 'com', 'example', 'app', 'MainActivity.java') }, breakpoints: [{ line: 6 }] });
    assert.strictEqual((await until((m) => m.request_seq === bp)).body.breakpoints[0].verified, true);
    send('configurationDone', {});
    await until((m) => m.event === 'output' && /Attached to localhost/.test(m.body.output));
    await until((m) => m.event === 'stopped');
    const st = send('stackTrace', { threadId: 1 });
    const frames = (await until((m) => m.request_seq === st)).body.stackFrames;
    assert.match(frames[0].name, /compute/);
    assert.strictEqual(frames[0].line, 6);
    const ev = send('evaluate', { expression: 'doubled + 1', frameId: frames[0].id, context: 'watch' });
    assert.strictEqual((await until((m) => m.request_seq === ev)).body.result, '41');
    send('setBreakpoints', { source: { path: path.join(src, 'com', 'example', 'app', 'MainActivity.java') }, breakpoints: [] });
    send('continue', { threadId: 1 });
    await until((m) => m.event === 'terminated', 15000);
  } finally { try { ad.kill(); } catch {} try { jvm.kill(); } catch {} }
});

test('createKeystore makes a PKCS12 keystore with keytool and refuses weak passwords', { skip: !has('keytool') }, async () => {
  // through the module: register() is not needed, the helper is internal; drive it via ipc-like call
  const handlers = {};
  A.register({ ipcMain: { handle: (n, f) => { handlers[n] = f; } }, send: () => {}, app: { on: () => {} } });
  const file = path.join(tmp, 'release.jks');
  const weak = await handlers['android:createKeystore']({}, { file, password: '123', alias: 'key0' });
  assert.match(weak.error, /6 characters/);
  const r = await handlers['android:createKeystore']({}, { file, password: 'secret123', alias: 'upload', dname: 'CN=Test' });
  assert.ok(r.ok, r.error);
  const list = execSync(`keytool -list -keystore ${file} -storepass secret123 2>&1`).toString();
  assert.match(list, /upload/);
  const again = await handlers['android:createKeystore']({}, { file, password: 'secret123' });
  assert.match(again.error, /already exists/);
  // the device commands go through adb of the SDK in the project's local.properties
  if (fs.existsSync(path.join(tmp, 'proj'))) {
    const d = await handlers['android:devices']({}, path.join(tmp, 'proj'));
    assert.strictEqual(d.devices[0].serial, 'emulator-5554');
    assert.strictEqual(d.devices[0].api, 35);
    assert.strictEqual(d.devices[0].avd, 'Pixel_8_API_35');
    const avds = await handlers['android:avds']({}, path.join(tmp, 'proj'));
    assert.deepStrictEqual(avds.avds.sort(), ['Pixel_8_API_35', 'Tablet_API_34']);
    const p = await handlers['android:project']({}, path.join(tmp, 'proj'));
    assert.strictEqual(p.modules[0].packageName, 'com.example.app');
    assert.strictEqual(p.modules[0].activity, 'com.example.app.MainActivity');
    assert.deepStrictEqual(p.modules[0].variants.sort(), ['debug', 'release', 'staging']);
    assert.strictEqual(p.wrapper, true);
  }
});
