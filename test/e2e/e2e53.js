// Phase 53: Android Studio's other tool windows with the stand-in SDK: the Gradle tool window (tasks by module and
// group, double-click runs, recent tasks, search, Execute Gradle Task), Inspect Code and Run Lint into the Error List,
// the Translations Editor (edit a translation, add a key / a locale, untranslatable, only missing, remove; an open
// strings.xml follows), the layout preview (resources, click to go to the tag, the cursor selects, live update, a
// broken file keeps the last render, dark, devices, close), the Device Explorer (browse, open, new folder, upload, save,
// delete, the app's folder through run-as) and the Database Inspector (WAL merged, edit, push back).
// Needs: javac, aapt, zip, python3 (sqlite3).
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs');
const { execFileSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
const { makeSdk, makeProject } = require(path.join(APP, 'test', 'android-shim.js'));
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p53');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  const SDK = makeSdk(path.join(D, 'sdk'));
  const P = makeProject(path.join(D, 'MyApplication'), SDK);
  const RES = path.join(P, 'app', 'src', 'main', 'res');
  const wr = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); return f; };
  const STR = wr(path.join(RES, 'values', 'strings.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="app_name">My Application</string>\n    <string name="greeting">Hello Android</string>\n    <string name="action_go">Go</string>\n    <string name="unused_text">Nobody uses me</string>\n</resources>\n');
  const STR_FR = wr(path.join(RES, 'values-fr', 'strings.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="app_name">Mon application</string>\n    <string name="action_go">Aller</string>\n</resources>\n');
  wr(path.join(RES, 'values', 'colors.xml'), '<resources>\n    <color name="brand">#FF5722</color>\n</resources>\n');
  wr(path.join(RES, 'layout', 'row.xml'), '<TextView xmlns:android="http://schemas.android.com/apk/res/android" android:layout_width="match_parent" android:layout_height="wrap_content" android:padding="12dp" android:text="@string/app_name" />\n');
  const LAYOUT = wr(path.join(RES, 'layout', 'activity_main.xml'), `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:padding="16dp">

    <TextView
        android:id="@+id/title"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="@string/greeting"
        android:textSize="24sp" />

    <Button
        android:id="@+id/go"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:background="@color/brand"
        android:text="@string/action_go" />

    <ImageView
        android:layout_width="96dp"
        android:layout_height="96dp"
        android:src="@drawable/logo" />

    <TextView
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="Hardcoded label" />

    <androidx.recyclerview.widget.RecyclerView
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        tools:listitem="@layout/row"
        tools:itemCount="3" />
</LinearLayout>
`);
  // the app is installed on the stand-in device, with a database that still has rows in its write-ahead log
  execFileSync(path.join(SDK, 'platform-tools', 'adb'), ['install', path.join(P, '.prebuilt', 'app.apk')]);
  execFileSync(path.join(SDK, 'platform-tools', 'adb'), ['shell', 'ls', '/']);
  const DBDIR = path.join(SDK, 'devicefs', 'data', 'data', 'com.example.app', 'databases');
  fs.mkdirSync(DBDIR, { recursive: true });
  execFileSync('python3', ['-c', `
import sqlite3, shutil, os
os.chdir(${JSON.stringify(D)})
c=sqlite3.connect('notes.db'); c.execute('pragma journal_mode=wal'); c.execute('pragma wal_autocheckpoint=0')
c.execute('create table notes(id integer primary key, body text)'); c.commit(); c.execute('pragma wal_checkpoint(TRUNCATE)')
for i in range(1, 6): c.execute("insert into notes(body) values (?)", ('note %d' % i,))
c.commit()
shutil.copy('notes.db', ${JSON.stringify(path.join(DBDIR, 'notes.db'))}); shutil.copy('notes.db-wal', ${JSON.stringify(path.join(DBDIR, 'notes.db-wal'))})
`]);
  const gradleLog = () => { try { return fs.readFileSync(path.join(P, '.gradle-calls.log'), 'utf8'); } catch { return ''; } };
  const ud = path.join(W, 'ud53-' + Date.now());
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
  const idle = () => page.waitForFunction(() => !state.runId, null, { timeout: 60000 }).catch(() => {});
  const answer = async (text) => { await page.waitForSelector('#modal:not(.hidden)', { timeout: 5000 }).catch(() => {}); await page.fill('#modalInput', text); await page.keyboard.press('Enter'); await wait(400); };
  await page.waitForFunction((p) => state.root === p && state.project && state.project.type === 'android', P, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => AND.info && AND.devices.length && AND.device, null, { timeout: 20000 }).catch(() => {});

  // ---------- Gradle tool window ----------
  ok('the Gradle tab is shown for an Android project', await page.evaluate(() => !!$('#grdTab') && !$('#grdTab').classList.contains('hidden')));
  await page.click('#grdTab');
  await page.waitForSelector('#grdTree .grd-module', { timeout: 30000 }).catch(() => {});
  let g = await page.evaluate(() => ({ mods: [...$$('#grdTree .grd-module')].map((x) => x.textContent), msg: $('#grdMsg').textContent, n: ANDT.tasks.length }));
  ok('…tasks from "gradlew tasks --all", by module (the project, app)', g.mods.length === 2 && /MyApplication/.test(g.mods[0]) && /app/.test(g.mods[1]) && g.n >= 17 && /args: tasks --all/.test(gradleLog()), `${g.mods.join(' | ')} · ${g.msg}`);
  const groups = await page.evaluate(() => [...$$('#grdTree [data-group]')].map((x) => x.dataset.group));
  ok('…and by group (android, build, help, verification)', ['Android', 'Build', 'Help', 'Verification'].every((x) => groups.includes(x)), groups.join(','));
  await page.click('#grdTree .grd-folder[data-group="Build"] >> nth=1');
  await page.dblclick('#grdTree .grd-task[data-path=":app:assembleDebug"]');
  await wait(500); await idle(); await wait(300);
  let o = await page.evaluate(() => $('#panel-output').textContent);
  ok('double-click runs the task (gradlew :app:assembleDebug)', /gradlew :app:assembleDebug --console=plain/.test(o) && /BUILD SUCCESSFUL/.test(o));
  g = await page.evaluate(() => ({ recent: [...$$('#grdTree .grd-folder')].map((x) => x.textContent).find((x) => /Recent/.test(x)), items: ANDT.recent }));
  ok('…it is listed under Recent Tasks', !!g.recent && g.items[0] === ':app:assembleDebug', JSON.stringify(g));
  await page.fill('#grdFilter', 'lint');
  const found = await page.evaluate(() => [...$$('#grdTree .grd-task')].map((x) => x.dataset.path));
  ok('Search: tasks matching "lint"', found.length === 2 && found.includes(':app:lintDebug'), found.join(','));
  await page.fill('#grdFilter', '');
  await page.fill('#grdExec', ':app:dependencies');
  await page.press('#grdExec', 'Enter');
  await wait(500); await idle();
  ok('Execute Gradle Task: :app:dependencies', /args: :app:dependencies --console=plain/.test(gradleLog()));

  // ---------- Lint ----------
  await page.evaluate(() => commands.androidInspectCode());
  await wait(800);
  let errs = await page.evaluate(() => state.errors.filter((e) => e.lint).map((e) => `${e.code}|${e.sev}|${e.file.split(/[\\/]/).pop()}|${e.line}`));
  ok('Inspect Code: quick checks into the Error List (no build)', ['HardcodedText|warning|activity_main.xml|31', 'ContentDescription|warning|activity_main.xml|23', 'MissingTranslation|error|strings.xml|4', 'UnusedResources|warning|strings.xml|6'].every((x) => errs.includes(x)), errs.join(' ; '));
  ok('…the Error List is shown', await page.evaluate(() => $('#panel-errors').classList.contains('active') && $$('#panel-errors tbody tr, #errBody tr').length > 0));
  await page.evaluate(() => { window.__l = undefined; commands.androidRunLint().then((x) => { window.__l = x || null; }); });
  await page.waitForFunction(() => window.__l !== undefined, null, { timeout: 60000 }).catch(() => {});
  errs = await page.evaluate(() => state.errors.filter((e) => e.lint).map((e) => `${e.code}|${e.sev}|${e.file}|${e.line}`));
  o = await page.evaluate(() => $('#panel-output').textContent);
  ok('Run Lint: gradlew :app:lintDebug, the XML report into the Error List', /gradlew :app:lintDebug/.test(o) && errs.some((x) => x.startsWith('MissingPermission|error|') && x.endsWith('MainActivity.java|11')) && errs.some((x) => x.startsWith('ObsoleteSdkInt|warning|') && x.includes(path.join(P, 'app', 'src'))), errs.join(' ; '));
  ok('…the report paths are in the Output', /HTML report: .*lint-results-debug\.html/.test(o));

  // ---------- Translations Editor ----------
  await page.evaluate(() => openFile(state.root + '/app/src/main/res/values/strings.xml'));
  await wait(500);
  await page.evaluate(() => commands.androidTranslations());
  await page.waitForSelector('#trdBody tr', { timeout: 10000 }).catch(() => {});
  let tr = await page.evaluate(() => ({ head: [...$$('#trdHead th')].map((x) => x.textContent), rows: [...$$('#trdBody tr')].map((r) => r.dataset.key), miss: [...$$('#trdBody tr[data-key="greeting"] .trd-missing textarea')].map((x) => x.dataset.locale), msg: $('#trdMsg').textContent }));
  ok('Translations Editor: keys × Default / French', tr.head.join('|') === 'Key|Untranslatable|Default Value|French fr' && tr.rows.join(',') === 'action_go,app_name,greeting,unused_text', `${tr.head.join('|')} · ${tr.rows}`);
  ok('…a missing translation is marked', tr.miss.join(',') === 'fr' && /2 key\(s\) need translations/.test(tr.msg), `${tr.miss} · ${tr.msg}`);
  await page.fill('#trdBody tr[data-key="greeting"] textarea[data-locale="fr"]', "Bonjour l'Android");
  await page.press('#trdBody tr[data-key="greeting"] textarea[data-locale="fr"]', 'Enter');
  await wait(600);
  ok('…typing a translation writes values-fr/strings.xml (escaped)', fs.readFileSync(STR_FR, 'utf8').includes('<string name="greeting">Bonjour l\\\'Android</string>'), fs.readFileSync(STR_FR, 'utf8').replace(/\n/g, '⏎'));
  await page.click('#trdAddKey');
  await answer('welcome_message');
  await answer('Welcome & enjoy');
  await wait(400);
  ok('Add Key: the default strings.xml gets it', fs.readFileSync(STR, 'utf8').includes('<string name="welcome_message">Welcome &amp; enjoy</string>'));
  ok('…the open strings.xml tab shows the new text', await page.evaluate(() => state.tabs.find((t) => /values[\\/]strings\.xml$/.test(t.path)).model.getValue().includes('welcome_message')));
  await page.click('#trdBody tr[data-key="unused_text"] .trd-untr');
  await wait(600);
  ok('Untranslatable: translatable="false"', /<string name="unused_text" translatable="false">/.test(fs.readFileSync(STR, 'utf8')));
  await page.click('#trdAddLocale');
  await answer('pt-BR');
  await wait(500);
  tr = await page.evaluate(() => [...$$('#trdHead th')].map((x) => x.textContent));
  ok('Add Locale: values-pt-rBR/strings.xml and a column', fs.existsSync(path.join(RES, 'values-pt-rBR', 'strings.xml')) && tr.includes('Portuguese (BR) pt-BR'), tr.join('|'));
  await page.check('#trdOnlyMissing');
  let rows = await page.evaluate(() => [...$$('#trdBody tr')].map((r) => r.dataset.key));
  ok('Show only keys needing translations (untranslatable ones are not)', !rows.includes('unused_text') && rows.includes('greeting') && rows.includes('welcome_message'), rows.join(','));
  await page.uncheck('#trdOnlyMissing');
  await page.click('#trdBody tr[data-key="welcome_message"] .trd-key');
  await page.click('#trdRemove');
  await wait(600);
  ok('Remove Key: gone from every locale', !fs.readFileSync(STR, 'utf8').includes('welcome_message') && !(await page.evaluate(() => !!$('#trdBody tr[data-key="welcome_message"]'))));
  await page.keyboard.press('Escape');
  await wait(300);

  // ---------- layout preview ----------
  await page.evaluate((f) => openFile(f), LAYOUT);
  await page.waitForSelector('#alpScreen .alp-v', { timeout: 10000 }).catch(() => {});
  let lp = await page.evaluate(() => ({ title: $('#spTitle').textContent, n: $$('#alpScreen .alp-v').length, text: $('#alpScreen').textContent, btn: (() => { const b = $('#alpScreen .alp-button'); return b && getComputedStyle(b).backgroundColor; })(), msg: $('#alpMsg').textContent }));
  ok('opening a layout shows the Design preview beside the editor', /Design: activity_main\.xml/.test(lp.title) && lp.n >= 8, `${lp.title} · ${lp.n} · ${lp.msg}`);
  ok('…strings, colors and the list item layout are resolved', /Hello Android/.test(lp.text) && /Go/.test(lp.text) && lp.btn === 'rgb(255, 87, 34)' && (lp.text.match(/My Application/g) || []).length === 3, `${lp.btn} · ${lp.text.slice(0, 120)}`);
  const box = await page.evaluate(() => { const r = $('#alpScreen').getBoundingClientRect(); const s = $('#alpDev').getBoundingClientRect(); return { w: r.width, dev: s.width }; });
  ok('…the device fits the pane', box.dev > 100 && box.dev < 1000, JSON.stringify(box));
  await page.click('#alpScreen .alp-button');
  await wait(300);
  let pos = await page.evaluate(() => ({ line: editor.getPosition().lineNumber, sel: editor.getModel().getValueInRange(editor.getSelection()) }));
  ok('click a view: the editor selects its tag', pos.line === 16 && /<Button/.test(pos.sel), JSON.stringify(pos));
  await page.evaluate(() => { editor.setPosition({ lineNumber: 12, column: 5 }); });
  await wait(300);
  let sel = await page.evaluate(() => { const s = $('#alpScreen .alp-sel'); return s && s.textContent; });
  ok('…the cursor in a tag selects its view', sel === 'Hello Android', sel);
  await page.evaluate(() => { const m = editor.getModel(); const t = m.getValue().replace('android:textSize="24sp" />', 'android:textSize="24sp" />\n\n    <CheckBox android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Remember me" android:checked="true" />'); m.pushEditOperations([], [{ range: m.getFullModelRange(), text: t }], () => null); });
  await wait(700);
  ok('typing updates the preview', await page.evaluate(() => /Remember me/.test($('#alpScreen').textContent) && !!$('#alpScreen .alp-check')));
  await page.evaluate(() => { const m = editor.getModel(); m.pushEditOperations([], [{ range: { startLineNumber: 16, startColumn: 1, endLineNumber: 16, endColumn: 1 }, text: '    <Broken\n' }], () => null); });
  await wait(700);
  lp = await page.evaluate(() => ({ err: $('#alpErr').classList.contains('hidden') ? '' : $('#alpErr').textContent, still: /Remember me/.test($('#alpScreen').textContent) }));
  ok('a broken tag: the problem is shown, the last render stays', /Render problem/.test(lp.err) && lp.still, lp.err);
  await page.keyboard.press('Control+z');
  await page.evaluate(() => editor.trigger('t', 'undo'));
  await wait(700);
  ok('…fixed again: the problem goes away', await page.evaluate(() => $('#alpErr').classList.contains('hidden')));
  await page.click('#alpTheme');
  await wait(400);
  ok('Dark theme', await page.evaluate(() => getComputedStyle($('#alpDev')).backgroundColor === 'rgb(28, 27, 31)' && /color: rgb\(230, 225, 229\)|#E6E1E5/i.test($('#alpScreen .alp-text').getAttribute('style'))));
  await page.click('#alpTheme');
  await page.selectOption('#alpDevice', 'tablet');
  await wait(400);
  ok('Devices: Tablet is 1280 dp wide', await page.evaluate(() => $('#alpDev').style.width === '1280px'));
  await page.selectOption('#alpDevice', 'phone');
  await page.click('#spClose');
  await wait(300);
  await page.evaluate((f) => { openFile(state.root + '/app/src/main/res/values/strings.xml'); }, LAYOUT);
  await wait(300);
  await page.evaluate((f) => openFile(f), LAYOUT);
  await wait(400);
  ok('closed: the layout tab comes back without the preview (the command shows it again)', await page.evaluate(() => $('#sidePane').classList.contains('hidden')));
  await page.evaluate(() => commands.androidLayoutPreview());
  await wait(400);
  ok('…Layout Preview shows it again', await page.evaluate(() => !$('#sidePane').classList.contains('hidden') && SP.owner === 'alp'));
  await page.evaluate(() => { for (const t of [...state.tabs]) t.model.setValue(t.model.getValue()); });

  // ---------- Device Explorer ----------
  await page.evaluate(() => { window.__d = commands.androidDeviceExplorer(); });
  await page.waitForSelector('#dexBody tr', { timeout: 15000 }).catch(() => {});
  let dx = await page.evaluate(() => ({ rows: [...$$('#dexBody tr')].map((r) => r.dataset.name), path: $('#dexPath').value, dev: $('#dexDevice').textContent }));
  ok('Device Explorer: the device\'s root', dx.path === '/' && ['data', 'sdcard', 'system'].every((x) => dx.rows.includes(x)) && /Pixel 8/.test(dx.dev), `${dx.rows} · ${dx.dev}`);
  await page.dblclick('#dexBody tr[data-name="sdcard"]');
  await page.waitForSelector('#dexBody tr[data-name="Download"]', { timeout: 5000 }).catch(() => {});
  await page.dblclick('#dexBody tr[data-name="Download"]');
  await page.waitForSelector('#dexBody tr[data-name="notes.txt"]', { timeout: 5000 }).catch(() => {});
  ok('…double-click opens folders', await page.evaluate(() => $('#dexPath').value === '/sdcard/Download' && !!$('#dexBody tr[data-name="notes.txt"]')));
  await page.click('#dexNewFolder');
  await answer('Shared Stuff');
  await wait(600);
  ok('New Folder (a name with a space)', fs.existsSync(path.join(SDK, 'devicefs', 'sdcard', 'Download', 'Shared Stuff')) && await page.evaluate(() => !!$('#dexBody tr[data-name="Shared Stuff"]')));
  const UP = wr(path.join(D, 'upload me.txt'), 'uploaded!\n');
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, UP);
  await page.click('#dexUpload');
  await wait(800);
  ok('Upload (adb push)', fs.readFileSync(path.join(SDK, 'devicefs', 'sdcard', 'Download', 'upload me.txt'), 'utf8') === 'uploaded!\n' && await page.evaluate(() => !!$('#dexBody tr[data-name="upload me.txt"]')));
  const SAVE = path.join(D, 'saved-notes.txt');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, SAVE);
  await page.click('#dexBody tr[data-name="notes.txt"]');
  await page.click('#dexSave');
  await wait(800);
  ok('Save As (adb pull)', fs.existsSync(SAVE) && fs.readFileSync(SAVE, 'utf8') === 'hello from the device\n');
  await page.click('#dexBody tr[data-name="upload me.txt"]');
  await page.click('#dexDelete');
  await wait(800);
  ok('Delete', !fs.existsSync(path.join(SDK, 'devicefs', 'sdcard', 'Download', 'upload me.txt')) && await page.evaluate(() => !$('#dexBody tr[data-name="upload me.txt"]')));
  await page.click('#dexAppData');
  await page.waitForSelector('#dexBody tr[data-name="shared_prefs"]', { timeout: 8000 }).catch(() => {});
  dx = await page.evaluate(() => ({ rows: [...$$('#dexBody tr')].map((r) => r.dataset.name), msg: $('#dexMsg').textContent }));
  ok('App data: /data/data/com.example.app through run-as', ['databases', 'shared_prefs', 'files'].every((x) => dx.rows.includes(x)) && /run-as/.test(dx.msg), `${dx.rows} · ${dx.msg}`);
  await page.dblclick('#dexBody tr[data-name="shared_prefs"]');
  await page.waitForSelector('#dexBody tr[data-name="settings.xml"]', { timeout: 5000 }).catch(() => {});
  await page.dblclick('#dexBody tr[data-name="settings.xml"]');
  await wait(1000);
  const opened = await page.evaluate(() => state.active && { p: state.active.path, t: state.active.model.getValue() });
  ok('…double-click a file: a copy opens in the editor', opened && /settings\.xml$/.test(opened.p) && /name="dark"/.test(opened.t), opened && opened.p);

  // ---------- Database Inspector ----------
  await page.evaluate(() => commands.androidDatabaseInspector());
  await page.waitForSelector('#dbiBody tr', { timeout: 10000 }).catch(() => {});
  const dbs = await page.evaluate(() => [...$$('#dbiBody tr')].map((r) => r.textContent));
  ok('Database Inspector: the app\'s databases (with their WAL)', dbs.length === 1 && /notes\.db \(WAL\)/.test(dbs[0]), dbs.join(' | '));
  await page.click('#dbiBody tr[data-db="notes.db"] .dbi-open');
  await wait(1500);
  let db = await page.evaluate(async () => ({ cur: DBX.current, label: dbxLabel(DBX.current), r: await dbxRun('SELECT count(*) AS n, max(body) AS last FROM notes') }));
  ok('Open: a copy in the Database Explorer, named after the app', /📱 notes\.db — com\.example\.app \(emulator-5554\)/.test(db.label), db.label);
  ok('…the rows still in the write-ahead log are there', db.r && db.r.results && JSON.stringify(db.r.results[0].rows) === '[[5,"note 5"]]', JSON.stringify(db.r && (db.r.results || db.r.error)));
  db = await page.evaluate(async () => { const r = await dbxRun("UPDATE notes SET body = 'edited in Nova' WHERE id = 1"); return r && (r.error || r.changes); });
  ok('…an edit in the copy', db === 1, String(db));
  await page.evaluate(() => commands.androidDatabaseInspector());
  await page.waitForSelector('#dbiBody tr[data-db="notes.db"] .dbi-push:not([disabled])', { timeout: 10000 }).catch(() => {});
  await page.click('#dbiBody tr[data-db="notes.db"] .dbi-push');
  await wait(1500);
  const msg = await page.evaluate(() => $('#dbiMsg').textContent);
  let onDevice = '';
  try { onDevice = execFileSync('python3', ['-c', `import sqlite3;c=sqlite3.connect(${JSON.stringify(path.join(DBDIR, 'notes.db'))});print(c.execute('select count(*), (select body from notes where id=1) from notes').fetchone())`]).toString().trim(); } catch (e) { onDevice = e.message; }
  ok('Push to device: the edit is in the app\'s database (and the old log is removed)', /Pushed notes\.db/.test(msg) && onDevice === "(5, 'edited in Nova')" && !fs.existsSync(path.join(DBDIR, 'notes.db-wal')), `${msg} · ${onDevice}`);
  await page.keyboard.press('Escape');

  // ---------- menu ----------
  const menu = await app.evaluate(({ Menu }) => { const out = []; const walk = (items) => { for (const i of items) { if (i.label) out.push(i.label); if (i.submenu) walk(i.submenu.items); } }; walk(Menu.getApplicationMenu().items); return out; });
  ok('Tools ▸ Android: Gradle, Translations Editor, Layout Preview, Device Explorer, Database Inspector, Inspect Code, Run Lint', ['Gradle', 'Translations Editor', 'Layout Preview (Design)', 'Device Explorer', 'App Inspection: Database Inspector', 'Inspect Code (quick Lint checks)', 'Run Lint (Gradle)'].every((x) => menu.includes(x)));
  ok('PAGE ERRORS: none', errors.length === 0, errors.slice(0, 5).join(' | '));
  await app.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
