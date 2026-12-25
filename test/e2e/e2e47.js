// Phase 47: Android (like Android Studio) with a stand-in SDK (test/android-shim.js): a Gradle Android project is detected,
// the toolbar shows the run configuration, build variant and device; Build runs gradlew assemble<Variant>; Run installs and
// launches on the device and opens Logcat (package:mine, level, search, go to source); compile errors reach the Error List;
// F5 debugs the app through adb forward + JDWP; Device Manager, SDK Manager, APK Analyzer, Generate Signed Bundle;
// New Android Project (Compose) with a Gradle wrapper; Check Language Tools lists the Android SDK.
// Needs: javac / java / jdb, aapt, zip, keytool, Gradle on PATH (for the wrapper).
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
const { makeSdk, makeProject } = require(path.join(APP, 'test', 'android-shim.js'));
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p47');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  const SDK = makeSdk(path.join(D, 'sdk'));
  const P = makeProject(path.join(D, 'MyApplication'), SDK);
  const MA = path.join(P, 'app', 'src', 'main', 'java', 'com', 'example', 'app', 'MainActivity.java');
  const adbLog = () => { try { return JSON.parse(fs.readFileSync(path.join(SDK, '.state.json'), 'utf8')).log.join('\n'); } catch { return ''; } };
  const gradleLog = () => { try { return fs.readFileSync(path.join(P, '.gradle-calls.log'), 'utf8'); } catch { return ''; } };
  const ud = path.join(W, 'ud47-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [P] }));
  const env = { ...process.env, NOVA_TRUST_ALL: '1' };
  delete env.ANDROID_HOME; delete env.ANDROID_SDK_ROOT;
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  await page.evaluate(() => { window.confirm = () => true; });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);
  const run = async (mark, cmd, timeout = 60000) => {
    await page.evaluate(([m, c]) => { log(`${m}\n`); window.__r = undefined; Promise.resolve(commands[c]()).then((x) => { window.__r = x === undefined ? 'done' : x; }); }, [mark, cmd]);
    await page.waitForFunction(() => window.__r !== undefined && !state.runId, null, { timeout }).catch(() => {});
    await wait(300);
    return out(mark);
  };

  // ---------- the project ----------
  await page.waitForFunction((p) => state.root === p && state.project && state.project.type === 'android', P, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => AND.info && AND.devices.length, null, { timeout: 20000 }).catch(() => {});
  const tb = await page.evaluate(() => ({ type: state.project.type, bar: !$('#andBar').classList.contains('hidden'), config: $('#config').classList.contains('hidden'), variants: [...$('#andVariant').options].map((o) => o.value), variant: $('#andVariant').value, devices: [...$('#andDevice').options].map((o) => o.textContent), device: $('#andDevice').value, label: $('#runLabel').textContent, sdk: AND.sdk.root }));
  ok('a Gradle Android project is detected (settings.gradle.kts + com.android.application)', tb.type === 'android', tb.type);
  ok('…the SDK comes from local.properties (sdk.dir)', tb.sdk === SDK, tb.sdk);
  ok('…toolbar: Build Variant (debug, release, staging) instead of Debug/Release', tb.bar && tb.config && ['debug', 'release', 'staging'].every((v) => tb.variants.includes(v)) && tb.variant === 'debug', tb.variants.join(','));
  ok('…target device: the running emulator (Pixel 8, API 35), idle AVDs to start, Device Manager', tb.device === 'emulator-5554' && tb.devices.some((x) => /Pixel_8_API_35|Pixel 8 API 35/.test(x) && /API 35/.test(x)) && tb.devices.some((x) => /▶ Tablet API 34/.test(x)) && tb.devices.some((x) => /Device Manager/.test(x)), tb.devices.join(' | '));
  ok('…Start button names the app module', /app/.test(tb.label), tb.label);

  // ---------- build ----------
  let o = await run('@@B1', 'build');
  ok('Build: gradlew :app:assembleDebug --console=plain', /gradlew :app:assembleDebug --console=plain/.test(o) && /BUILD SUCCESSFUL/.test(o) && fs.existsSync(path.join(P, 'app/build/outputs/apk/debug/app-debug.apk')), o.slice(-200).replace(/\n/g, '⏎'));
  ok('…ANDROID_HOME is the SDK for Gradle', gradleLog().includes(`ANDROID_HOME=${SDK}`));
  await page.selectOption('#andVariant', 'staging');
  o = await run('@@B2', 'build');
  ok('…variant staging: :app:assembleStaging', /:app:assembleStaging/.test(o) && fs.existsSync(path.join(P, 'app/build/outputs/apk/staging/app-staging.apk')));
  o = await run('@@B3', 'rebuild');
  ok('…Rebuild: clean :app:assembleStaging', /gradlew clean :app:assembleStaging/.test(o));
  await page.selectOption('#andVariant', 'debug');

  // compile errors → Error List
  const src = fs.readFileSync(MA, 'utf8');
  fs.writeFileSync(MA, src.replace('int doubled', '// BROKEN\n        int doubled'));
  await page.evaluate(() => { state.errors = []; });
  o = await run('@@B4', 'build');
  const errs = await page.evaluate(() => state.errors.map((e) => `${baseName(e.file)}:${e.line}:${e.code}`));
  ok('compile errors go to the Error List (javac and Kotlin "e: file:///…:3:5")', errs.some((e) => e.startsWith('MainActivity.java:6:')) && errs.includes('Util.kt:3:kotlin'), errs.join(','));
  fs.writeFileSync(MA, src);

  // ---------- run: install, launch, Logcat ----------
  o = await run('@@R1', 'runNoDebug');
  const al = adbLog();
  ok('Run: assemble, adb install -r on the device, am start the launcher activity', /install -r -t .*app-debug\.apk/.test(al) && /shell am start -n com\.example\.app\/com\.example\.app\.MainActivity/.test(al) && /Success/.test(o) && /Launched com\.example\.app/.test(o), o.slice(-250).replace(/\n/g, '⏎'));
  await page.waitForFunction(() => $('#panel-logcat') && $('#panel-logcat').classList.contains('active') && $$('#lcBody tr').length >= 2, null, { timeout: 15000 }).catch(() => {});
  const lc = await page.evaluate(() => ({ active: $('#panel-logcat').classList.contains('active'), mine: $('#lcMine').checked, pid: AND.pid, rows: [...$$('#lcBody tr')].map((r) => r.textContent), tab: !$('#andTab').classList.contains('hidden') }));
  ok('…Logcat opens with package:mine: only the app\'s lines (its pid)', lc.active && lc.tab && lc.mine && lc.pid && lc.rows.length && lc.rows.every((r) => r.includes(`${lc.pid}-`)) && lc.rows.some((r) => /MyApplication/.test(r)), `${lc.pid} ${lc.rows.slice(0, 3).join(' | ')}`);
  await page.waitForFunction(() => AND.logcat.some((e) => e.level === 'E'), null, { timeout: 10000 }).catch(() => {});
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'logcat.png') });
  await page.selectOption('#lcLevel', 'E');
  const errRows = await page.evaluate(() => [...$$('#lcBody tr')].map((r) => r.className));
  ok('…level filter Error: only E lines', errRows.length >= 1 && errRows.every((c) => /lc-E/.test(c)), errRows.join(','));
  await page.selectOption('#lcLevel', 'V');
  await page.uncheck('#lcMine');
  await page.fill('#lcSearch', 'tag:ActivityManager -heartbeat');
  const sr = await page.evaluate(() => [...$$('#lcBody tr')].map((r) => r.querySelector('.lc-tag').textContent + ' ' + r.querySelector('.lc-msg').textContent));
  ok('…search: tag:ActivityManager -heartbeat (all processes)', sr.length >= 1 && sr.every((x) => /^ActivityManager/.test(x) && !/heartbeat/.test(x)), sr.join(' | '));
  await page.fill('#lcSearch', '');
  await page.check('#lcMine');
  await page.dblclick('#lcBody tr.lc-link');
  await page.waitForFunction(() => state.active && /MainActivity\.java$/.test(state.active.path), null, { timeout: 5000 }).catch(() => {});
  ok('…a stack frame line (at …MainActivity.compute(MainActivity.java:6)) opens the source at line 6', await page.evaluate(() => state.active && /MainActivity\.java$/.test(state.active.path) && editor.getPosition().lineNumber === 6));
  await page.evaluate(() => commands.androidLogcat && andLogcatStop());

  // ---------- F5: debug on the device ----------
  await page.evaluate((f) => { openFile(f); toggleBreakpoint(f, 6); }, MA);
  await page.evaluate(() => { log('@@DBG\n'); commands.debugStart(); });
  await page.waitForFunction(() => DBG.stopped && DBG.frames[0] && DBG.frames[0].line === 6, null, { timeout: 90000 }).catch(() => {});
  const frame = await page.evaluate(() => DBG.frames[0] && `${baseName((DBG.frames[0].source && DBG.frames[0].source.path) || '')}:${DBG.frames[0].line} ${DBG.frames[0].name}`);
  const al2 = adbLog();
  ok('F5: builds, installs, am start -D (wait for debugger), adb forward tcp:N jdwp:PID, jdb attaches and stops at the breakpoint', /MainActivity\.java:6/.test(frame || '') && /shell am start -D -n com\.example\.app/.test(al2) && /forward tcp:\d+ jdwp:\d+/.test(al2), `${frame} | ${(al2.match(/forward[^\n]*/) || [''])[0]}`);
  const ev = await page.evaluate(async () => { try { const r = await evaluate('doubled + 1'); return r && (r.result || r.value); } catch (e) { return `ERR ${e.message}`; } });
  ok('…evaluate doubled + 1 = 41 in compute(20)', /^41$/.test(String(ev)), String(ev));
  const stk = await page.evaluate(() => (DBG.frames || []).map((f) => `${f.name}@${baseName((f.source && f.source.path) || '')}:${f.line}`).join(' | '));
  ok('…call stack with the project\'s sources (compute ← main)', /compute@MainActivity\.java:6 \| .*main@MainActivity\.java:11/.test(stk), stk);
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 20000 }).catch(() => {});
  await wait(1500);
  const al3 = adbLog();
  ok('…Stop: the debugger detaches, the forward is removed and the app is stopped (am force-stop)', await page.evaluate(() => !DBG.root) && /forward --remove tcp:\d+/.test(al3) && /am force-stop com\.example\.app[\s\S]*forward --remove|forward --remove[\s\S]*am force-stop com\.example\.app/.test(al3));
  await page.evaluate((f) => toggleBreakpoint(f, 6), MA);

  // ---------- Device Manager ----------
  await page.evaluate(() => commands.androidDeviceManager());
  await page.waitForSelector('.and-dm tr[data-avd="Tablet_API_34"]', { timeout: 10000 }).catch(() => {});
  const dm = await page.evaluate(() => ({ devs: [...$$('.and-dm tr[data-serial]')].map((r) => r.dataset.serial), avds: [...$$('.and-dm tr[data-avd]')].map((r) => r.dataset.avd), images: [...$('#dmImage').options].map((o) => o.value) }));
  ok('Device Manager: running devices, virtual devices, system images for Create Device', dm.devs.includes('emulator-5554') && dm.avds.includes('Pixel_8_API_35') && dm.avds.includes('Tablet_API_34') && dm.images.includes('system-images;android-35;google_apis;x86_64'), JSON.stringify(dm));
  await page.click('.and-dm tr[data-avd="Tablet_API_34"] td button');
  await page.waitForFunction(() => AND.devices.some((d) => d.serial === 'emulator-5556'), null, { timeout: 20000 }).catch(() => {});
  ok('…▶ Start launches the emulator (emulator -avd Tablet_API_34) and it becomes the target device', /emulator -avd Tablet_API_34 -netdelay none/.test(adbLog()) && await page.evaluate(() => AND.device === 'emulator-5556'), await page.evaluate(() => AND.device));
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'devmgr.png') });
  await page.fill('#dmName', 'Phone_Test');
  await page.click('#dmCreate');
  await page.waitForFunction(() => /Created Phone_Test/.test($('#dmMsg').textContent), null, { timeout: 15000 }).catch(() => {});
  ok('…Create Device: avdmanager create avd (answers the hardware-profile question)', fs.existsSync(path.join(SDK, 'avd', 'Phone_Test.ini')) && await page.evaluate(() => /Created Phone_Test/.test($('#dmMsg').textContent)), await page.evaluate(() => $('#dmMsg').textContent));
  await page.fill('#dmHost', '192.168.1.20:37521');
  await page.click('#dmConnect');
  await page.waitForFunction(() => /connected to 192\.168\.1\.20/.test($('#dmMsg').textContent), null, { timeout: 10000 }).catch(() => {});
  await page.waitForFunction(() => [...$$('.and-dm tr[data-serial]')].some((r) => r.dataset.serial === '192.168.1.20:37521'), null, { timeout: 10000 }).catch(() => {});
  ok('…Wi-Fi: adb connect adds the phone', await page.evaluate(() => [...$$('.and-dm tr[data-serial]')].some((r) => r.dataset.serial === '192.168.1.20:37521')));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { AND.device = 'emulator-5554'; andToolbar(); });

  // ---------- SDK Manager ----------
  await page.evaluate(() => commands.androidSdkManager());
  await page.waitForSelector('#sdkPath', { timeout: 10000 }).catch(() => {});
  const sm = await page.evaluate(() => $('.and-sdk').textContent);
  ok('SDK Manager: location, platform-tools, emulator, command-line tools, platforms, build-tools, images', sm.includes(SDK) && /android-35, android-34/.test(sm) && /35\.0\.0/.test(sm) && /android-35;google_apis;x86_64/.test(sm), sm.slice(0, 200));
  await page.click('#sdkInstall');
  await page.waitForFunction(() => /Installed \(shim\): platforms;android-35/.test($('#panel-output').textContent), null, { timeout: 15000 }).catch(() => {});
  ok('…Install runs sdkmanager --install "platforms;android-35"', await page.evaluate(() => /Installed \(shim\): platforms;android-35/.test($('#panel-output').textContent)));
  await page.click('#sdkSave');
  await page.waitForFunction((s) => state.settings.androidSdk === s, SDK, { timeout: 5000 }).catch(() => {});
  ok('…Save stores the SDK location in settings (androidSdk)', await page.evaluate((s) => state.settings.androidSdk === s, SDK));

  // ---------- APK Analyzer ----------
  await page.evaluate(() => commands.androidAnalyzeApk());
  await page.waitForSelector('.and-apk', { timeout: 15000 }).catch(() => {});
  const apk = await page.evaluate(() => ({ info: $('.and-apk-info').textContent, groups: [...$$('.and-apk-groups tbody tr td:first-child')].map((t) => t.textContent), files: [...$$('.and-apk-files tbody tr')].length }));
  ok('APK Analyzer: package, version, launchable activity, DEX method references, ABIs, permissions', /com\.example\.app/.test(apk.info) && /1\.2 \(3\)/.test(apk.info) && /1234 method references/.test(apk.info) && /arm64-v8a/.test(apk.info) && /INTERNET/.test(apk.info), apk.info.slice(0, 250));
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'apk.png') });
  ok('…contents by download size (dex, res, resources.arsc, lib, AndroidManifest.xml) and the file list', ['dex', 'resources.arsc', 'lib', 'AndroidManifest.xml'].every((g) => apk.groups.includes(g)) && apk.files >= 4, apk.groups.join(','));
  await page.keyboard.press('Escape');

  // ---------- Generate Signed Bundle / APK ----------
  await page.evaluate(() => commands.androidSignedBuild());
  await page.waitForSelector('#sgStore', { timeout: 10000 }).catch(() => {});
  const ks = path.join(D, 'upload.jks');
  await page.fill('#sgStore', ks);
  await page.fill('#sgStorePw', 'storepass1');
  await page.fill('#sgAlias', 'upload');
  await page.click('#sgCreate');
  await page.waitForFunction(() => /Created /.test($('#sgErr').textContent), null, { timeout: 30000 }).catch(() => {});
  ok('Generate Signed Bundle: Create new… makes the keystore with keytool', fs.existsSync(ks), await page.evaluate(() => $('#sgErr').textContent));
  ok('…the release variant is preselected', await page.evaluate(() => $('#sgVariant').value === 'release'));
  await page.evaluate(() => log('@@SIGN\n'));
  await page.click('#sgGo');
  await page.waitForFunction(() => /Signed bundle is in/.test($('#panel-output').textContent.split('@@SIGN').pop()), null, { timeout: 30000 }).catch(() => {});
  const gl = gradleLog();
  o = await out('@@SIGN');
  ok('…bundleRelease with -Pandroid.injected.signing.* (passwords expanded by the shell, not shown in Output)', /:app:bundleRelease/.test(o) && !/storepass1/.test(o) && /\$NOVA_SIGN_SPW/.test(o) && gl.includes(`-Pandroid.injected.signing.store.file=${ks}`) && /-Pandroid\.injected\.signing\.key\.alias=upload/.test(gl) && /store password length: 10/.test(gl) && fs.existsSync(path.join(P, 'app/build/outputs/bundle/release/app-release.aab')), o.slice(-200).replace(/\n/g, '⏎'));

  // ---------- Check Language Tools ----------
  await page.evaluate(() => log('@@T\n'));
  const tools = await page.evaluate(() => commands.checkLanguageTools());
  const t = Object.fromEntries(tools.map((x) => [x.name, x.ok]));
  ok('Check Language Tools: Android SDK, adb, emulator, JDK', t['Android SDK'] && t.adb && t.emulator && t['JDK (Gradle)'], (await out('@@T')).split('\n').filter((l) => /Android|adb|emulator|JDK/.test(l)).join(' / '));

  // ---------- New Android Project ----------
  await page.evaluate(() => commands.newAndroidProject());
  await page.waitForSelector('.and-tpls', { timeout: 10000 });
  await page.click('.and-tpls .dlg-item[data-tpl="compose"]');
  await page.fill('#anName', 'ComposeDemo');
  ok('New Android Project: the package name follows the name', await page.evaluate(() => $('#anPkg').value === 'com.example.composedemo'));
  await page.fill('#anLoc', D);
  await page.click('#anCreate');
  const ND = path.join(D, 'ComposeDemo');
  await page.waitForFunction((d) => state.root === d && state.project && state.project.type === 'android' && state.active && andMod() && andMod().packageName === 'com.example.composedemo', ND, { timeout: 120000 }).catch(() => {});
  const nd = (rel) => { try { return fs.readFileSync(path.join(ND, rel), 'utf8'); } catch { return ''; } };
  ok('…Empty Activity (Compose): settings, app/build.gradle.kts (namespace, compose), MainActivity.kt, manifest, local.properties', /include\(":app"\)/.test(nd('settings.gradle.kts')) && /namespace = "com.example.composedemo"/.test(nd('app/build.gradle.kts')) && /compose = true/.test(nd('app/build.gradle.kts')) && /setContent/.test(nd('app/src/main/java/com/example/composedemo/MainActivity.kt')) && /android.intent.category.LAUNCHER/.test(nd('app/src/main/AndroidManifest.xml')) && nd('local.properties').includes('sdk.dir='));
  ok('…the Gradle wrapper was added (gradlew, gradle-wrapper.jar, Gradle 8.11.1)', fs.existsSync(path.join(ND, 'gradlew')) && fs.existsSync(path.join(ND, 'gradle/wrapper/gradle-wrapper.jar')) && /gradle-8\.11\.1-bin/.test(nd('gradle/wrapper/gradle-wrapper.properties')));
  const nm = await page.evaluate(() => ({ file: baseName(state.active.path), lang: state.active.model.getLanguageId(), mod: andMod() && andMod().packageName, act: andMod() && andMod().activity, compose: andMod() && andMod().compose }));
  ok('…opens as an Android project: MainActivity.kt (Kotlin), module com.example.composedemo with its launcher activity', nm.file === 'MainActivity.kt' && nm.lang === 'kotlin' && nm.mod === 'com.example.composedemo' && nm.act === 'com.example.composedemo.MainActivity' && nm.compose, JSON.stringify(nm));
  await page.evaluate((f) => openFile(f), path.join(ND, 'app', 'build.gradle.kts'));
  await page.waitForFunction(() => state.active && /build\.gradle\.kts$/.test(state.active.path), null, { timeout: 5000 }).catch(() => {});
  ok('…build.gradle.kts opens as Kotlin', await page.evaluate(() => state.active.model.getLanguageId() === 'kotlin'));

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 15000))]);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
