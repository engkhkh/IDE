// Phase 53: Android Studio's other tool windows — Gradle tasks (parsed from "gradlew tasks --all"), Lint (the Gradle
// XML report and Nova's quick checks), the Translations Editor (strings.xml read / written per locale, Android
// escaping), the Device Explorer (ls parsing, the stand-in device with run-as), SQLite WAL merging for the Database
// Inspector, and the layout preview (XML with lines, colors, dimensions, containers, widgets, include).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync, execSync } = require('child_process');
const T = require('../main/androidtools');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova53-'));
const w = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const hasJava = (() => { try { execSync('javac -version', { stdio: 'pipe' }); execSync('command -v aapt', { stdio: 'pipe' }); return true; } catch { return false; } })();

test('Gradle tasks: groups, modules and paths from "gradlew tasks --all"', { skip: !hasJava && 'needs javac + aapt for the stand-in project' }, () => {
  const shim = require('./android-shim');
  const sdk = shim.makeSdk(path.join(tmp, 'sdk'));
  const proj = shim.makeProject(path.join(tmp, 'proj'), sdk);
  const out = execFileSync('sh', ['./gradlew', 'tasks', '--all', '--console=plain'], { cwd: proj }).toString();
  const tasks = T.parseTasks(out);
  const groups = [...new Set(tasks.map((t) => t.group))];
  assert.deepStrictEqual(groups, ['Android', 'Build', 'Help', 'Verification']);
  const ad = tasks.find((t) => t.path === ':app:assembleDebug');
  assert.deepStrictEqual(ad, { group: 'Build', module: 'app', name: 'assembleDebug', path: ':app:assembleDebug', desc: 'Assembles main output for variant debug' });
  assert.deepStrictEqual(tasks.find((t) => t.name === 'clean' && !t.module), { group: 'Build', module: '', name: 'clean', path: 'clean', desc: 'Deletes the build directory.' });
  assert.ok(!tasks.some((t) => /Pattern|clean<TaskName>/.test(t.name)), 'rules are not tasks');
  // lint: the report the task writes, file paths relative to the module resolved
  execFileSync('sh', ['./gradlew', ':app:lintDebug', '--console=plain'], { cwd: proj });
  const xml = fs.readFileSync(path.join(proj, 'app/build/reports/lint-results-debug.xml'), 'utf8');
  const issues = T.parseLintXml(xml, path.join(proj, 'app'));
  assert.deepStrictEqual(issues.map((i) => [i.id, i.sev, path.relative(proj, i.file), i.line]), [
    ['ObsoleteSdkInt', 'warning', 'app/src/main/java/com/example/app/MainActivity.java', 5],
    ['MissingPermission', 'error', 'app/src/main/java/com/example/app/MainActivity.java', 11]]);
  assert.strictEqual(issues[0].message, 'Unnecessary; SDK_INT is always >= 24');
});

test('strings.xml: Android escaping, locales and folder names, edits that keep the rest of the file', () => {
  for (const v of ["Don't stop", 'Say "hi"\nnext', 'a & b < c', '@not a ref', '  spaced  ', 'tab\there', 'back\\slash'])
    assert.strictEqual(T.andUnescape(T.andEscape(v)), v, v);
  assert.strictEqual(T.andEscape("Don't"), "Don\\'t");
  assert.strictEqual(T.andEscape('@string/other'), '@string/other');
  assert.strictEqual(T.andUnescape('"  keep  "'), '  keep  ');
  assert.strictEqual(T.andUnescape('caf\\u00e9 &amp; co'), 'café & co');
  assert.deepStrictEqual(['values', 'values-fr', 'values-pt-rBR', 'values-b+sr+Latn', 'values-night', 'values-v21', 'values-land'].map(T.localeOf), ['', 'fr', 'pt-BR', 'sr-Latn', null, null, null]);
  assert.deepStrictEqual(['', 'fr', 'pt-BR', 'sr-Latn'].map(T.dirOf), ['values', 'values-fr', 'values-pt-rBR', 'values-b+sr+Latn']);
  const src = '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <!-- <string name="title">old</string> -->\n    <string name="app_name" translatable="false">My App</string>\n    <string name="title">Hello</string>\n    <plurals name="n"><item quantity="one">one</item></plurals>\n</resources>\n';
  let x = T.setStringText(src, 'title', "It's new");
  assert.match(x, /<!-- <string name="title">old<\/string> -->/, 'the comment is left alone');
  assert.match(x, /    <string name="title">It\\'s new<\/string>\n/);
  x = T.setStringText(x, 'added', 'A & B');
  assert.match(x, /    <string name="added">A &amp; B<\/string>\n<\/resources>/);
  x = T.setStringText(x, 'title', 'Hello', false);
  assert.match(x, /<string name="title" translatable="false">Hello<\/string>/);
  x = T.setStringText(x, 'title', 'Hello', true);
  assert.match(x, /<string name="title">Hello<\/string>/);
  x = T.setStringText(x, 'added', null);
  assert.ok(!/added/.test(x));
  assert.match(x, /<plurals name="n">/);
  const parsed = T.parseStrings(x);
  assert.deepStrictEqual(parsed.map((s) => [s.name, s.translatable, s.value, s.line]), [['app_name', false, 'My App', 4], ['title', true, 'Hello', 5]]);
  assert.match(T.setStringText('', 'k', 'v'), /^<\?xml[\s\S]*<resources>\n    <string name="k">v<\/string>\n<\/resources>\n$/);
});

test('Translations Editor data and quick Lint checks on a module', async () => {
  const mod = path.join(tmp, 'mod');
  const rw = (rel, text) => w(path.join('mod', rel), text);
  rw('src/main/res/values/strings.xml', '<resources>\n    <string name="app_name">Demo</string>\n    <string name="greeting">Hello</string>\n    <string name="unused_one">Nobody</string>\n    <string name="api_key" translatable="false">abc</string>\n</resources>\n');
  rw('src/main/res/values-fr/strings.xml', '<resources>\n    <string name="app_name">Démo</string>\n    <string name="old_key">Vieux</string>\n</resources>\n');
  rw('src/main/res/values-night/colors.xml', '<resources><color name="bg">#000000</color></resources>\n');
  rw('src/main/res/layout/activity_main.xml', '<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:orientation="vertical">\n  <TextView android:text="@string/greeting" />\n  <Button android:text="Click me" />\n  <!-- <TextView android:text="commented" /> -->\n  <ImageView android:src="@drawable/logo" />\n  <ImageView android:src="@drawable/deco" android:importantForAccessibility="no" />\n</LinearLayout>\n');
  rw('src/main/AndroidManifest.xml', '<manifest><application android:label="@string/app_name" /></manifest>\n');
  rw('src/main/java/com/x/Main.java', 'class Main {\n  void f(android.widget.TextView t) {\n    t.setText("Count: " + 3);\n    String k = getString(R.string.api_key);\n  }\n}\n');
  const s = await T.readStrings(path.join(mod, 'src/main/res'));
  assert.deepStrictEqual(s.locales.map((l) => l.locale), ['', 'fr']);
  assert.deepStrictEqual(s.keys.map((k) => [k.name, k.inDefault, k.translatable, k.values.fr ?? null]), [
    ['api_key', true, false, null], ['app_name', true, true, 'Démo'], ['greeting', true, true, null], ['unused_one', true, true, null], ['old_key', false, true, 'Vieux']]);
  const r = await T.quickLint(mod);
  const got = r.issues.map((i) => `${i.id}:${path.basename(i.file)}:${i.line}`).sort();
  assert.deepStrictEqual(got, ['ContentDescription:activity_main.xml:5', 'ExtraTranslation:strings.xml:3', 'HardcodedText:activity_main.xml:3', 'MissingTranslation:strings.xml:3', 'MissingTranslation:strings.xml:4', 'SetTextI18n:Main.java:3', 'UnusedResources:strings.xml:4'].sort());
  assert.match(r.issues.find((i) => i.id === 'MissingTranslation').message, /"greeting" is not translated in "fr"/);
  assert.strictEqual(r.issues.find((i) => i.id === 'MissingTranslation').sev, 'error');
  assert.deepStrictEqual(r.checked, { layouts: 1, strings: 5, locales: 1, sources: 6 });
});

test('Device Explorer: ls output, shell quoting, app folders; the stand-in device with run-as', { skip: !hasJava && 'needs javac + aapt' }, () => {
  const ls = 'total 4\ndrwxrwx--x  4 system system 4096 2026-12-26 10:00 .\ndrwxr-xr-x 20 root root 4096 2026-12-26 10:00 ..\n-rw-rw---- 1 u0_a190 u0_a190 1234 2026-12-25 09:15 my file.txt\nlrw-r--r-- 1 root root 21 2026-01-01 00:00 sdcard -> /storage/self/primary\ndrwxrwx--x 2 u0_a190 u0_a190 4096 2026-12-26 10:01 Download\n';
  const e = T.parseLs(ls);
  assert.deepStrictEqual(e.map((x) => [x.name, x.dir, x.size, x.link]), [['Download', true, 4096, false], ['sdcard', true, 21, true], ['my file.txt', false, 1234, false]]);
  assert.strictEqual(e[1].target, '/storage/self/primary');
  assert.strictEqual(T.shq("it's here"), "'it'\\''s here'");
  assert.strictEqual(T.shq('/sdcard/Download'), '/sdcard/Download');
  assert.strictEqual(T.appOf('/data/data/com.example.app/databases'), 'com.example.app');
  assert.strictEqual(T.appOf('/data/user/0/com.x.y'), 'com.x.y');
  assert.strictEqual(T.appOf('/sdcard/x'), null);
  const adb = path.join(tmp, 'sdk', 'platform-tools', 'adb');
  const run = (...a) => { try { return execFileSync(adb, a, { stdio: 'pipe' }).toString(); } catch (er) { return `EXIT ${er.status}: ${er.stdout}${er.stderr}`; } };
  assert.ok(T.parseLs(run('shell', 'ls', '-la', '/sdcard/')).some((x) => x.name === 'Download' && x.dir));
  assert.match(run('shell', 'ls', '-la', '/data/data/com.example.app/'), /Permission denied/);
  assert.match(run('shell', 'run-as', 'com.example.app', 'ls', '-la', 'databases/'), /unknown package/, 'run-as needs the app installed');
  run('install', path.join(tmp, 'proj', '.prebuilt', 'app.apk'));
  assert.ok(T.parseLs(run('shell', 'run-as', 'com.example.app', 'ls', '-la', "'/data/data/com.example.app/'")).some((x) => x.name === 'shared_prefs'));
  run('shell', 'mkdir', '-p', "'/sdcard/My Folder'");
  assert.ok(T.parseLs(run('shell', 'ls', '-la', '/sdcard/')).some((x) => x.name === 'My Folder'));
  assert.match(run('exec-out', 'run-as', 'com.example.app', 'cat', 'shared_prefs/settings.xml'), /name="dark"/);
});

test('Database Inspector: the write-ahead log merged into the copy (sql.js reads only the main file)', () => {
  const dir = path.join(tmp, 'wal');
  fs.mkdirSync(dir, { recursive: true });
  try { execSync('python3 -c "import sqlite3"', { stdio: 'pipe' }); } catch { return; }
  execFileSync('python3', ['-c', `
import sqlite3, shutil
c=sqlite3.connect('a.db'); c.execute('pragma journal_mode=wal'); c.execute('pragma wal_autocheckpoint=0')
c.execute('create table notes(id integer primary key, body text)'); c.commit(); c.execute('pragma wal_checkpoint(TRUNCATE)')
for i in range(200): c.execute("insert into notes(body) values (?)", ('note %d ' % i * 10,))
c.commit()
c.execute("update notes set body='changed' where id=1"); c.commit()
c.execute("insert into notes(body) values ('not committed')")
shutil.copy('a.db','b.db'); shutil.copy('a.db-wal','b.db-wal')
c.rollback()`], { cwd: dir });
  const before = execFileSync('python3', ['-c', "import sqlite3;print(sqlite3.connect('file:b.db?immutable=1',uri=True).execute('select count(*) from notes').fetchone()[0])"], { cwd: dir }).toString().trim();
  assert.strictEqual(before, '0', 'without the log the main file has no rows yet');
  fs.writeFileSync(path.join(dir, 'm.db'), T.walMerge(fs.readFileSync(path.join(dir, 'b.db')), fs.readFileSync(path.join(dir, 'b.db-wal'))));
  const after = execFileSync('python3', ['-c', "import sqlite3;c=sqlite3.connect('file:m.db?immutable=1',uri=True);print(c.execute('select count(*), (select body from notes where id=1) from notes').fetchone(), c.execute('pragma journal_mode').fetchone()[0])"], { cwd: dir }).toString().trim();
  assert.strictEqual(after, "(200, 'changed') delete");
  assert.deepStrictEqual(T.walMerge(Buffer.from('abc'), null), Buffer.from('abc'));
});

// the layout preview runs in the renderer: loaded here with the few globals it touches
const ctx = { console, ANDT: null, activate() {}, spOpen() {}, spClose() {}, api: { on() {} }, bus: { on() {} }, load: (k, d) => d, store() {}, dbxLabel: (c) => c, andToolbar() {}, window: { addEventListener() {} }, commands: {}, AND: {} };
vm.createContext(ctx);
vm.runInContext(`${fs.readFileSync(path.join(__dirname, '..', 'renderer', 'androidtools.js'), 'utf8')}\nthis.L = { alpParse, alpColor, alpDim, alpText, alpRender, ALP_THEMES, trdDir, trdLabel };`, ctx);
const L = ctx.L;
const rctx = (extra = {}) => ({ res: { strings: { hi: 'Hello there', btn: 'Go' }, colors: { brand: '#FF5722', accent: '@color/brand' }, nightColors: { brand: '#111111' }, dimens: { pad: '24dp' }, layoutText: { row: '<TextView xmlns:android="x" android:text="@string/hi" android:layout_width="match_parent" android:layout_height="wrap_content"/>' } }, dark: false, theme: L.ALP_THEMES.light, ...extra });

test('layout preview: XML with lines and errors; colors, dimensions and text resources', () => {
  const p = L.alpParse('<?xml version="1.0"?>\n<!-- c -->\n<LinearLayout a:b="1">\n  <TextView\n     android:text="a &amp; b"/>\n</LinearLayout>');
  assert.strictEqual(p.root.tag, 'LinearLayout');
  assert.strictEqual(p.root.line, 3);
  assert.strictEqual(p.root.children[0].line, 4);
  assert.strictEqual(p.root.children[0].attrs['android:text'], 'a & b');
  assert.match(L.alpParse('<A>\n<B>\n</A>').error, /Line 3: <\/A> does not close <B> \(line 2\)/);
  assert.match(L.alpParse('<A>\n<B/>').error, /<A> \(line 1\) is not closed/);
  assert.match(L.alpParse('<A>\n  <TextView android:text="x"\n</A>').error, /malformed|unfinished/);
  const c = rctx();
  assert.strictEqual(L.alpColor('#abc', c), '#AABBCC');
  assert.strictEqual(L.alpColor('#80FF0000', c), 'rgba(255,0,0,0.502)');
  assert.strictEqual(L.alpColor('@color/accent', c), '#FF5722');
  assert.strictEqual(L.alpColor('@color/accent', rctx({ dark: true, theme: L.ALP_THEMES.dark })), '#111111', 'values-night in the dark preview');
  assert.strictEqual(L.alpColor('?attr/colorPrimary', c), '#6750A4');
  assert.strictEqual(L.alpColor('@android:color/white', c), '#FFFFFF');
  assert.deepStrictEqual(['match_parent', 'wrap_content', '16dp', '12sp', '@dimen/pad', '?attr/actionBarSize', 'nonsense'].map((d) => L.alpDim(d, c)), ['match', 'wrap', 16, 12, 24, 56, null]);
  assert.strictEqual(L.alpText('@string/hi', c), 'Hello there');
  assert.strictEqual(L.alpText('@string/missing', c), '@string/missing');
  assert.strictEqual(L.alpText('@android:string/cancel', c), 'Cancel');
  assert.deepStrictEqual(['fr', 'pt-BR', 'sr-Latn'].map(L.trdDir), ['values-fr', 'values-pt-rBR', 'values-b+sr+Latn']);
  assert.strictEqual(L.trdLabel('pt-BR'), 'Portuguese (BR) pt-BR');
});

test('layout preview: containers, widgets, tools: attributes, include and list items', () => {
  const xml = `<androidx.constraintlayout.widget.ConstraintLayout xmlns:android="http://schemas.android.com/apk/res/android" xmlns:app="a" xmlns:tools="t"
    android:layout_width="match_parent" android:layout_height="match_parent" android:background="@color/brand">
    <LinearLayout android:layout_width="wrap_content" android:layout_height="wrap_content" android:orientation="vertical" android:padding="@dimen/pad"
        app:layout_constraintStart_toStartOf="parent" app:layout_constraintEnd_toEndOf="parent" app:layout_constraintTop_toTopOf="parent" app:layout_constraintBottom_toBottomOf="parent">
        <TextView android:id="@+id/title" android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="@string/hi" tools:text="Preview title" android:textSize="20sp" android:textStyle="bold"/>
        <Button android:layout_width="match_parent" android:layout_height="wrap_content" android:text="@string/btn"/>
        <EditText android:layout_width="200dp" android:layout_height="wrap_content" android:hint="Name"/>
        <TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="gone" android:visibility="gone"/>
        <include layout="@layout/row" />
        <androidx.recyclerview.widget.RecyclerView android:layout_width="match_parent" android:layout_height="200dp" tools:listitem="@layout/row" tools:itemCount="2"/>
        <com.example.FancyView android:layout_width="40dp" android:layout_height="40dp"/>
        <Switch android:text="Wi-Fi" android:checked="true" android:layout_width="match_parent" android:layout_height="wrap_content"/>
    </LinearLayout>
</androidx.constraintlayout.widget.ConstraintLayout>`;
  const r = L.alpRender(xml, rctx());
  assert.ok(!r.error, r.error);
  const html = r.html;
  assert.match(html, /^<div class="alp-v alp-constraint" data-line="1"[^>]*style="width:100%;height:100%;background:#FF5722;display:grid;"/);
  assert.match(html, /class="alp-v alp-linear" data-line="3"[^>]*style="grid-area:1\/1;justify-self:center;align-self:center;padding:24px 24px 24px 24px;display:flex;flex-direction:column;align-items:flex-start;"/);
  assert.match(html, /data-line="5" title="TextView #title \(line 5\)" style="font-size:20px;color:#1C1B1F;font-weight:600;">Preview title</, 'tools:text wins in the preview');
  assert.match(html, /alp-button" data-line="6"[^>]*style="align-self:stretch;[^"]*background:#6750A4;[^"]*">Go</);
  assert.match(html, /alp-edit" data-line="7"[^>]*style="height:auto|alp-edit" data-line="7"[^>]*>Name</);
  assert.ok(!/>gone</.test(html), 'visibility gone is not drawn');
  assert.strictEqual((html.match(/Hello there/g) || []).length, 3, 'include + two list items render layout/row');
  assert.match(html, /alp-custom" data-line="11"[^>]*>FancyView</);
  assert.match(html, /alp-switch" data-line="12"[\s\S]*background:#6750A4/);
  assert.strictEqual(r.count, 11);
  const dark = L.alpRender('<TextView xmlns:android="x" android:text="Hi"/>', rctx({ dark: true, theme: L.ALP_THEMES.dark })).html;
  assert.match(dark, /color:#E6E1E5/);
  // sibling constraints: a column in document order, aligned by start / end
  const col = L.alpRender('<ConstraintLayout xmlns:app="a" xmlns:android="x"><TextView android:id="@+id/a" android:text="A" app:layout_constraintEnd_toEndOf="parent"/><TextView android:text="B" app:layout_constraintTop_toBottomOf="@id/a"/></ConstraintLayout>', rctx()).html;
  assert.match(col, /<div class="alp-col"[^>]*><div class="alp-v alp-text" data-line="1"[^>]*style="align-self:flex-end;/);
  assert.ok(col.indexOf('>A<') < col.indexOf('>B<'));
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
