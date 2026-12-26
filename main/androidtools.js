// Nova IDE - Android Studio's other tool windows (Phase 53): the Gradle tool window (every task of every module),
// Android Lint (the Gradle lint report, and quick checks that need no build), the Translations Editor
// (res/values*/strings.xml side by side), the Device Explorer and the Database Inspector (adb, run-as), and the
// resources the layout preview needs (strings, colors, dimens).
'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const AND = require('./android');

const isWin = process.platform === 'win32';
const readText = (f) => fsp.readFile(f, 'utf8').catch(() => '');

// ---------------- Gradle tasks ----------------
// the report of "gradlew tasks --all": a group title, a line of dashes, then "app:assembleDebug - Assembles ..."
function parseTasks(text) {
  const lines = String(text).split(/\r?\n/);
  const out = [];
  let group = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trimEnd();
    if (/^-{3,}$/.test((lines[i + 1] || '').trim()) && l && !/^-+$/.test(l)) {
      group = /^Tasks runnable from|^All tasks runnable/.test(l) ? null : l.replace(/ tasks$/i, '');
      i++;
      continue;
    }
    if (!l) continue;
    if (/^(Rules|To see|BUILD|Pattern:|> )/.test(l)) { if (/^Rules/.test(l)) group = null; continue; }
    if (!group) continue;
    const m = /^([\w.-]+(?::[\w.-]+)*)(?:\s+-\s+(.*))?$/.exec(l);
    if (!m) continue;
    const parts = m[1].split(':');
    const name = parts.pop();
    out.push({ group, module: parts.join(':'), name, path: parts.length ? `:${m[1]}` : m[1], desc: m[2] || '' });
  }
  return out;
}

// ---------------- Lint ----------------
const xmlAttr = (attrs, name) => { const m = new RegExp(`(?:^|\\s)${name.replace(/[.:]/g, '\\$&')}\\s*=\\s*"([^"]*)"`).exec(attrs); return m ? xmlUnescape(m[1]) : null; };
const xmlUnescape = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');
const xmlEscape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const SEV = { Fatal: 'error', Error: 'error', Warning: 'warning', Information: 'info', Informational: 'info', Ignore: 'info' };
// lint-results-<variant>.xml: <issue id severity message category ...><location file line column/></issue>
function parseLintXml(text, baseDir = '') {
  const out = [];
  for (const m of String(text).matchAll(/<issue\b([^>]*?)(?:\/>|>([\s\S]*?)<\/issue>)/g)) {
    const a = m[1];
    const loc = /<location\b([^>]*?)\/?>/.exec(m[2] || '');
    let file = loc ? xmlAttr(loc[1], 'file') : '';
    if (file && baseDir && !path.isAbsolute(file)) file = path.resolve(baseDir, file);
    out.push({ id: xmlAttr(a, 'id'), severity: xmlAttr(a, 'severity'), sev: SEV[xmlAttr(a, 'severity')] || 'warning', message: xmlAttr(a, 'message') || '', category: xmlAttr(a, 'category') || '', summary: xmlAttr(a, 'summary') || '', file: file || '', line: loc ? +(xmlAttr(loc[1], 'line') || 1) : 1, column: loc ? +(xmlAttr(loc[1], 'column') || 1) : 1 });
  }
  return out;
}
async function lintReport(moduleDir, variant) {
  const dir = path.join(moduleDir, 'build', 'reports');
  const names = [`lint-results-${variant}.xml`, `lint-results-${String(variant).toLowerCase()}.xml`, 'lint-results.xml'];
  let best = null;
  for (const e of await fsp.readdir(dir).catch(() => [])) {
    if (!/^lint-results.*\.xml$/i.test(e)) continue;
    const st = await fsp.stat(path.join(dir, e));
    const rank = names.indexOf(e) >= 0 ? 2 : 1;
    if (!best || rank > best.rank || (rank === best.rank && st.mtimeMs > best.mtime)) best = { file: path.join(dir, e), rank, mtime: st.mtimeMs };
  }
  if (!best) return { error: `No lint report in ${dir}` };
  return { file: best.file, html: best.file.replace(/\.xml$/i, '.html'), issues: parseLintXml(await readText(best.file), moduleDir) };
}

// comments replaced by spaces, so offsets (and lines) stay the same
const blankComments = (t) => String(t).replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
const lineAt = (t, i) => { let n = 1; for (let k = 0; k < i; k++) if (t.charCodeAt(k) === 10) n++; return n; };
function* tags(text) {
  const t = blankComments(text);
  for (const m of t.matchAll(/<([A-Za-z][\w.:-]*)(\s[^<>]*?)?(\/?)>/g)) yield { tag: m[1], attrs: m[2] || '', index: m.index, line: lineAt(t, m.index), selfClosing: !!m[3] };
}
// the <string> entries of a strings.xml: name, translatable, value (unescaped), line
function parseStrings(text) {
  const t = blankComments(text);
  const out = [];
  for (const m of t.matchAll(/<string\b([^>]*?)(?:\/>|>([\s\S]*?)<\/string>)/g)) {
    const name = xmlAttr(m[1], 'name');
    if (!name) continue;
    out.push({ name, translatable: xmlAttr(m[1], 'translatable') !== 'false', value: andUnescape(m[2] || ''), raw: m[2] || '', line: lineAt(t, m.index) });
  }
  return out;
}
// Android string escaping: \' \" \n \t \\ \@ \? and the XML entities; "quoted" text keeps its spaces
function andUnescape(raw) {
  let s = String(raw);
  if (/^\s*"[\s\S]*"\s*$/.test(s)) s = s.trim().slice(1, -1);
  s = xmlUnescape(s);
  return s.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, c) => (c[0] === 'u' && c.length === 5 ? String.fromCharCode(parseInt(c.slice(1), 16)) : c === 'n' ? '\n' : c === 't' ? '\t' : c));
}
function andEscape(v) {
  let s = String(v).replace(/\\/g, '\\\\').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, "\\'").replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
  if (/^[@?]/.test(s) && !/^[@?][\w:]+\/[\w.]+$/.test(s)) s = `\\${s}`; // a leading @ or ? that is not a reference
  if (/^\s|\s$|\s\s/.test(s)) s = `"${s}"`;
  return s;
}

// res/values-fr, values-pt-rBR, values-b+sr+Latn -> fr, pt-BR, sr-Latn (other qualifiers are not locales)
function localeOf(dir) {
  if (dir === 'values') return '';
  let m = /^values-([a-z]{2,3})(?:-r([A-Z]{2}))?$/.exec(dir);
  if (m) return m[2] ? `${m[1]}-${m[2]}` : m[1];
  m = /^values-b\+([a-z]{2,3})((?:\+[A-Za-z0-9]+)*)$/.exec(dir);
  if (m) return [m[1], ...m[2].split('+').filter(Boolean)].join('-');
  return null;
}
function dirOf(locale) {
  if (!locale) return 'values';
  const p = locale.split('-');
  if (p.length === 1) return `values-${p[0]}`;
  if (p.length === 2 && /^[A-Z]{2}$/.test(p[1])) return `values-${p[0]}-r${p[1]}`;
  return `values-b+${p.join('+')}`;
}
async function readStrings(resDir) {
  const locales = [];
  for (const e of (await fsp.readdir(resDir, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isDirectory()) continue;
    const loc = localeOf(e.name);
    if (loc == null) continue;
    const file = path.join(resDir, e.name, 'strings.xml');
    if (!fs.existsSync(file)) { if (loc === '') locales.unshift({ locale: '', dir: e.name, file, entries: [] }); continue; }
    const entry = { locale: loc, dir: e.name, file, entries: parseStrings(await readText(file)) };
    if (loc === '') locales.unshift(entry); else locales.push(entry);
  }
  if (!locales.length || locales[0].locale !== '') locales.unshift({ locale: '', dir: 'values', file: path.join(resDir, 'values', 'strings.xml'), entries: [] });
  const keys = new Map();
  for (const l of locales) for (const e of l.entries) {
    if (!keys.has(e.name)) keys.set(e.name, { name: e.name, translatable: true, values: {}, lines: {}, inDefault: false });
    const k = keys.get(e.name);
    k.values[l.locale] = e.value; k.lines[l.locale] = e.line;
    if (l.locale === '') { k.inDefault = true; k.translatable = e.translatable; }
  }
  const list = [...keys.values()].sort((a, b) => (a.inDefault === b.inDefault ? 0 : a.inDefault ? -1 : 1) || a.name.localeCompare(b.name));
  return { resDir, locales: locales.map(({ locale, dir, file }) => ({ locale, dir, file, exists: fs.existsSync(file) })), keys: list };
}
const EMPTY = '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n';
const nameRe = (name) => new RegExp(`([ \\t]*)<string\\b([^>]*?\\bname\\s*=\\s*"${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/string>)([ \\t]*\\r?\\n)?`);
// value null = remove the entry; translatable (default locale only) = true / false / undefined (keep)
function setStringText(text, name, value, translatable) {
  let t = text || EMPTY;
  const re = nameRe(name);
  const m = re.exec(blankComments(t));
  if (value == null) return m ? t.slice(0, m.index) + t.slice(m.index + m[0].length) : t;
  let attrs = m ? m[2] : ` name="${xmlEscape(name)}"`;
  if (translatable === false && !/translatable\s*=/.test(attrs)) attrs += ' translatable="false"';
  if (translatable === true) attrs = attrs.replace(/\s+translatable\s*=\s*"[^"]*"/, '');
  if (translatable === false) attrs = attrs.replace(/translatable\s*=\s*"[^"]*"/, 'translatable="false"');
  const el = `<string${attrs}>${andEscape(value)}</string>`;
  if (m) return t.slice(0, m.index) + m[1] + el + (m[4] || '') + t.slice(m.index + m[0].length);
  const end = t.lastIndexOf('</resources>');
  if (end < 0) return `${t.trimEnd()}\n<resources>\n    ${el}\n</resources>\n`;
  const before = t.slice(0, end);
  return `${before}${/\n$/.test(before) ? '' : '\n'}    ${el}\n${t.slice(end)}`;
}
async function setString(resDir, locale, name, value, translatable) {
  const file = path.join(resDir, dirOf(locale), 'strings.xml');
  const old = await readText(file);
  if (!old && value == null) return { ok: true, file };
  const next = setStringText(old, name, value, translatable);
  if (next === old) return { ok: true, file, unchanged: true };
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, next);
  return { ok: true, file, text: next };
}
async function removeKey(resDir, name) {
  const s = await readStrings(resDir);
  const files = [];
  for (const l of s.locales) { const r = await setString(resDir, l.locale, name, null); if (r.text != null) files.push(r.file); }
  return { ok: true, files };
}
async function addLocale(resDir, locale) {
  if (!/^[a-z]{2,3}(-[A-Z]{2}|(-[A-Za-z0-9]+)+)?$/.test(locale)) return { error: `Not a locale: ${locale} (fr, pt-BR, sr-Latn)` };
  const file = path.join(resDir, dirOf(locale), 'strings.xml');
  if (fs.existsSync(file)) return { ok: true, file, existed: true };
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, EMPTY);
  return { ok: true, file };
}

// ---------------- quick checks (no build needed) ----------------
async function walk(dir, pred, out = [], depth = 0) {
  if (depth > 12) return out;
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory()) { if (!/^(build|\.gradle|\.git|\.idea|node_modules)$/.test(e.name)) await walk(path.join(dir, e.name), pred, out, depth + 1); } else if (pred(e.name, dir)) out.push(path.join(dir, e.name));
  }
  return out;
}
async function quickLint(moduleDir) {
  const res = path.join(moduleDir, 'src', 'main', 'res');
  const issues = [];
  const add = (id, sev, file, line, message, category) => issues.push({ id, severity: sev === 'error' ? 'Error' : 'Warning', sev, file, line, column: 1, message, category });
  // layouts: HardcodedText, ContentDescription
  const layouts = await walk(res, (n, d) => /\.xml$/i.test(n) && /^layout/.test(path.basename(d)));
  for (const f of layouts) {
    const text = await readText(f);
    for (const t of tags(text)) {
      for (const a of ['android:text', 'android:hint', 'android:contentDescription']) {
        const v = xmlAttr(t.attrs, a);
        if (v != null && v !== '' && !/^[@?]/.test(v)) add('HardcodedText', 'warning', f, lineAt(text, t.index + 1 + t.tag.length + Math.max(0, t.attrs.indexOf(a))), `Hardcoded string "${v}", should use @string resource`, 'Internationalization');
      }
      if (/^(ImageView|ImageButton|androidx\.appcompat\.widget\.AppCompatImageView|com\.google\.android\.material\.imageview\.ShapeableImageView)$/.test(t.tag) && xmlAttr(t.attrs, 'android:contentDescription') == null && xmlAttr(t.attrs, 'android:importantForAccessibility') !== 'no')
        add('ContentDescription', 'warning', f, t.line, 'Missing contentDescription attribute on image', 'Accessibility');
    }
  }
  // strings: MissingTranslation, ExtraTranslation, UnusedResources
  const s = await readStrings(res);
  const translated = s.locales.filter((l) => l.locale && l.exists);
  for (const k of s.keys) {
    if (k.inDefault && k.translatable) {
      const missing = translated.filter((l) => k.values[l.locale] == null).map((l) => l.locale);
      if (missing.length) add('MissingTranslation', 'error', s.locales[0].file, k.lines[''], `"${k.name}" is not translated in ${missing.map((x) => `"${x}"`).join(', ')}`, 'Correctness:Messages');
    }
    if (!k.inDefault) for (const l of translated) if (k.values[l.locale] != null) add('ExtraTranslation', 'error', l.file, k.lines[l.locale], `"${k.name}" is translated here but not found in default locale`, 'Correctness:Messages');
  }
  const sources = await walk(path.join(moduleDir, 'src'), (n) => /\.(xml|kt|java)$/i.test(n));
  const used = new Set();
  const setText = [];
  for (const f of sources) {
    const text = await readText(f);
    for (const m of text.matchAll(/@(?:\+)?string\/([\w.]+)|R\.string\.(\w+)/g)) used.add((m[1] || m[2]).replace(/\./g, '_'));
    if (/\.(kt|java)$/i.test(f)) {
      const lines = text.split('\n');
      lines.forEach((l, i) => { if (/\.setText\(\s*"(?:[^"\\]|\\.)*"\s*(\+|\))/.test(l) || /\.setText\([^)]*"\s*\+/.test(l)) setText.push({ f, line: i + 1 }); });
    }
  }
  for (const k of s.keys) if (k.inDefault && !used.has(k.name.replace(/\./g, '_'))) add('UnusedResources', 'warning', s.locales[0].file, k.lines[''], `The resource R.string.${k.name} appears to be unused`, 'Performance');
  for (const x of setText) add('SetTextI18n', 'warning', x.f, x.line, 'String literal in setText can not be translated. Use Android resources instead.', 'Internationalization');
  return { issues, checked: { layouts: layouts.length, strings: s.keys.length, locales: translated.length, sources: sources.length } };
}

// ---------------- resources for the layout preview ----------------
async function resources(resDir) {
  const out = { strings: {}, colors: {}, dimens: {}, layouts: [] };
  for (const e of await fsp.readdir(path.join(resDir, 'values')).catch(() => [])) {
    if (!/\.xml$/i.test(e)) continue;
    const t = blankComments(await readText(path.join(resDir, 'values', e)));
    for (const m of t.matchAll(/<string\b([^>]*?)>([\s\S]*?)<\/string>/g)) { const n = xmlAttr(m[1], 'name'); if (n) out.strings[n] = andUnescape(m[2]); }
    for (const m of t.matchAll(/<color\b([^>]*?)>([\s\S]*?)<\/color>/g)) { const n = xmlAttr(m[1], 'name'); if (n) out.colors[n] = m[2].trim(); }
    for (const m of t.matchAll(/<dimen\b([^>]*?)>([\s\S]*?)<\/dimen>/g)) { const n = xmlAttr(m[1], 'name'); if (n) out.dimens[n] = m[2].trim(); }
  }
  // values-night colors for the dark preview
  out.nightColors = {};
  for (const e of await fsp.readdir(path.join(resDir, 'values-night')).catch(() => [])) {
    if (!/\.xml$/i.test(e)) continue;
    const t = blankComments(await readText(path.join(resDir, 'values-night', e)));
    for (const m of t.matchAll(/<color\b([^>]*?)>([\s\S]*?)<\/color>/g)) { const n = xmlAttr(m[1], 'name'); if (n) out.nightColors[n] = m[2].trim(); }
  }
  out.layoutText = {};
  for (const e of (await fsp.readdir(path.join(resDir, 'layout')).catch(() => [])).slice(0, 400)) {
    if (!/\.xml$/i.test(e)) continue;
    const name = e.replace(/\.xml$/i, '');
    out.layouts.push(name);
    const f = path.join(resDir, 'layout', e);
    if ((await fsp.stat(f)).size < 256 * 1024) out.layoutText[name] = await readText(f);
  }
  return out;
}

// ---------------- Device Explorer ----------------
// toybox "ls -la": drwxrwx--x  4 system system 4096 2026-12-26 10:00 name (-> target)
function parseLs(text) {
  const out = [];
  for (const l of String(text).split(/\r?\n/)) {
    const m = /^([-dlcbsp])([-rwxsStT]{9})[.+@]?\s+\d+\s+(\S+)\s+(\S+)\s+(\d+|\d+,\s*\d+)\s+(\d{4}-\d\d-\d\d \d\d:\d\d)\s+(.+)$/.exec(l.trimEnd());
    if (!m) continue;
    let name = m[7], target = null;
    if (m[1] === 'l') { const i = name.indexOf(' -> '); if (i >= 0) { target = name.slice(i + 4); name = name.slice(0, i); } }
    if (name === '.' || name === '..') continue;
    out.push({ name, dir: m[1] === 'd' || (m[1] === 'l' && !/\.\w+$/.test(target || '')), link: m[1] === 'l', target, perms: m[1] + m[2], owner: m[3], group: m[4], size: /,/.test(m[5]) ? 0 : +m[5], date: m[6] });
  }
  return out.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
}
// a shell word for "adb shell" (the device's sh splits the joined arguments again)
const shq = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${String(s).replace(/'/g, "'\\''")}'`);
// /data/data/<package>/... is private to the app: read it as the app (run-as, debuggable builds only)
const appOf = (p) => (/^\/data\/(?:data|user\/\d+)\/([\w.]+)(?:\/|$)/.exec(p) || [])[1] || null;

// SQLite write-ahead log: the committed frames of the current log written into the database pages (sql.js reads
// only the main file), and the header switched back to rollback-journal mode so any SQLite opens the copy
function walMerge(db, wal) {
  db = Buffer.from(db);
  if (!wal || wal.length < 32) return db;
  const magic = wal.readUInt32BE(0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) return db;
  const pageSize = wal.readUInt32BE(8) || 65536;
  const salt1 = wal.readUInt32BE(16), salt2 = wal.readUInt32BE(20);
  const frame = 24 + pageSize;
  const pending = new Map();
  let committed = new Map(), size = Math.ceil(db.length / pageSize);
  for (let off = 32; off + frame <= wal.length; off += frame) {
    if (wal.readUInt32BE(off + 8) !== salt1 || wal.readUInt32BE(off + 12) !== salt2) break;
    const pg = wal.readUInt32BE(off), commit = wal.readUInt32BE(off + 4);
    pending.set(pg, off + 24);
    if (commit) { committed = new Map([...committed, ...pending]); pending.clear(); size = commit; }
  }
  if (!committed.size) return db;
  const out = Buffer.alloc(size * pageSize);
  db.copy(out, 0, 0, Math.min(db.length, out.length));
  for (const [pg, at] of committed) if (pg <= size) wal.copy(out, (pg - 1) * pageSize, at, at + pageSize);
  if (out.length >= 20 && out[18] === 2) { out[18] = 1; out[19] = 1; }
  return out;
}

function adbBuffer(adb, args, timeout = 120000) {
  return new Promise((resolve) => {
    const p = spawn(adb, args, { windowsHide: true });
    const out = []; let err = '';
    const t = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, timeout);
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(t); resolve({ ok: false, stderr: e.message }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ ok: code === 0, code, data: Buffer.concat(out), stderr: err }); });
  });
}

module.exports = {
  parseTasks, parseLintXml, parseStrings, andEscape, andUnescape, localeOf, dirOf, setStringText, readStrings, quickLint, parseLs, shq, appOf, resources, walMerge,
  register({ ipcMain }) {
    let settingsMod = null;
    const settings = async () => { try { settingsMod = settingsMod || require('./settings'); return await settingsMod.read(); } catch { return {}; } };
    const sdkFor = async (root) => AND.sdkInfo(root, await settings());
    const adb = async (root, serial, args, timeout) => { const sdk = await sdkFor(root); if (!sdk.adb) return { ok: false, stdout: '', stderr: 'adb was not found' }; return AND.run(sdk.adb, serial ? ['-s', serial, ...args] : args, { timeout: timeout || 60000 }); };
    const cacheFile = (root) => path.join(root, '.gradle', 'nova-tasks.json');
    ipcMain.handle('andt:tasks', async (_e, root, { refresh, env } = {}) => {
      if (!refresh) { try { return { ...JSON.parse(await fsp.readFile(cacheFile(root), 'utf8')), cached: true }; } catch { /* not yet */ } }
      const info = await AND.projectInfo(root);
      const file = info.gradlew || (isWin ? 'gradle.bat' : 'gradle');
      const r = await AND.run(isWin || !info.gradlew ? file : 'sh', [...(isWin || !info.gradlew ? [] : [file]), 'tasks', '--all', '--console=plain'], { cwd: root, timeout: 600000, env: { ...process.env, ...(env || {}) } });
      const tasks = parseTasks(r.stdout);
      if (!tasks.length) return { error: (r.stderr || r.stdout).trim().split('\n').slice(-6).join('\n') || 'gradle tasks failed' };
      const data = { tasks, at: Date.now() };
      await fsp.mkdir(path.dirname(cacheFile(root)), { recursive: true }).catch(() => {});
      await fsp.writeFile(cacheFile(root), JSON.stringify(data)).catch(() => {});
      return data;
    });
    ipcMain.handle('andt:lintReport', async (_e, moduleDir, variant) => lintReport(moduleDir, variant));
    ipcMain.handle('andt:quickLint', async (_e, moduleDir) => quickLint(moduleDir));
    ipcMain.handle('andt:strings', async (_e, resDir) => readStrings(resDir));
    ipcMain.handle('andt:setString', async (_e, resDir, locale, name, value, translatable) => setString(resDir, locale, name, value, translatable));
    ipcMain.handle('andt:removeKey', async (_e, resDir, name) => removeKey(resDir, name));
    ipcMain.handle('andt:addLocale', async (_e, resDir, locale) => addLocale(resDir, locale));
    ipcMain.handle('andt:resources', async (_e, resDir) => resources(resDir));
    // Device Explorer
    ipcMain.handle('andt:ls', async (_e, root, serial, dir) => {
      const pkg = appOf(dir);
      let r = await adb(root, serial, ['shell', 'ls', '-la', shq(dir.endsWith('/') ? dir : `${dir}/`)]);
      let asApp = false;
      if (pkg && (!r.ok || /Permission denied/i.test(r.stdout + r.stderr))) { r = await adb(root, serial, ['shell', 'run-as', pkg, 'ls', '-la', shq(`${dir}/`)]); asApp = true; }
      const text = r.stdout + r.stderr;
      if (!r.ok && !parseLs(text).length) return { error: text.trim() || 'ls failed', asApp };
      return { entries: parseLs(r.stdout), asApp, denied: /Permission denied/i.test(text) && !parseLs(r.stdout).length };
    });
    ipcMain.handle('andt:pull', async (_e, root, serial, remote, local) => {
      const pkg = appOf(remote);
      const sdk = await sdkFor(root);
      if (!sdk.adb) return { error: 'adb was not found' };
      local = local || path.join(os.tmpdir(), 'nova-device', serial.replace(/[^\w.-]/g, '_'), ...remote.split('/').filter(Boolean));
      await fsp.mkdir(path.dirname(local), { recursive: true });
      let r = await AND.run(sdk.adb, ['-s', serial, 'pull', remote, local], { timeout: 600000 });
      if ((!r.ok || !fs.existsSync(local)) && pkg) {
        const b = await adbBuffer(sdk.adb, ['-s', serial, 'exec-out', 'run-as', pkg, 'cat', shq(remote)]);
        if (!b.ok || /^run-as:|Permission denied|No such file/.test(b.data.slice(0, 200).toString())) return { error: (b.stderr || b.data.slice(0, 300).toString()).trim() || 'pull failed' };
        await fsp.writeFile(local, b.data);
        r = { ok: true };
      }
      return r.ok ? { ok: true, local } : { error: (r.stderr || r.stdout).trim() };
    });
    ipcMain.handle('andt:push', async (_e, root, serial, local, remoteDir) => {
      const pkg = appOf(remoteDir);
      const remote = `${remoteDir.replace(/\/$/, '')}/${path.basename(local)}`;
      if (!pkg) { const r = await adb(root, serial, ['push', local, remote], 600000); return r.ok ? { ok: true, remote } : { error: (r.stderr || r.stdout).trim() }; }
      // into an app's private folder: through /data/local/tmp, then copied as the app
      const tmp = `/data/local/tmp/nova-${Date.now()}-${path.basename(local).replace(/[^\w.-]/g, '_')}`;
      const r = await adb(root, serial, ['push', local, tmp], 600000);
      if (!r.ok) return { error: (r.stderr || r.stdout).trim() };
      const c = await adb(root, serial, ['shell', 'run-as', pkg, 'cp', tmp, shq(remote)]);
      await adb(root, serial, ['shell', 'rm', '-f', tmp]);
      return c.ok && !/denied|No such/i.test(c.stdout + c.stderr) ? { ok: true, remote } : { error: (c.stderr || c.stdout).trim() || 'copy failed' };
    });
    ipcMain.handle('andt:shell', async (_e, root, serial, cmd, args) => {
      const pkg = args.map(appOf).find(Boolean);
      const r = await adb(root, serial, ['shell', ...(pkg ? ['run-as', pkg] : []), cmd, ...args.map(shq)]);
      return r.ok && !/denied|No such file|cannot|Read-only/i.test(r.stdout + r.stderr) ? { ok: true } : { error: (r.stderr || r.stdout).trim() || `${cmd} failed` };
    });
    // Database Inspector: the app's databases, copied out (with -wal / -shm) to open in the Database Explorer
    ipcMain.handle('andt:appDatabases', async (_e, root, serial, pkg) => {
      const r = await adb(root, serial, ['shell', 'run-as', pkg, 'ls', '-la', 'databases/']);
      const text = r.stdout + r.stderr;
      if (/not debuggable|unknown package|is unknown/i.test(text)) return { error: `run-as ${pkg}: ${text.trim()}` };
      const names = parseLs(r.stdout).filter((e) => !e.dir).map((e) => e.name);
      return { databases: names.filter((n) => !/-(journal|wal|shm)$/.test(n)).map((n) => ({ name: n, wal: names.includes(`${n}-wal`), size: (parseLs(r.stdout).find((e) => e.name === n) || {}).size || 0 })) };
    });
    ipcMain.handle('andt:pullDb', async (_e, root, serial, pkg, name) => {
      const sdk = await sdkFor(root);
      if (!sdk.adb) return { error: 'adb was not found' };
      const dir = path.join(os.tmpdir(), 'nova-dbinspector', serial.replace(/[^\w.-]/g, '_'), pkg);
      await fsp.mkdir(dir, { recursive: true });
      const local = path.join(dir, name);
      const read = async (ext) => {
        const b = await adbBuffer(sdk.adb, ['-s', serial, 'exec-out', 'run-as', pkg, 'cat', `databases/${name}${ext}`]);
        const head = b.data ? b.data.slice(0, 120).toString() : '';
        return !b.ok || /^(cat|run-as):|No such file|Permission denied/.test(head) ? { error: (b.stderr || head).trim() || 'could not read the database' } : { data: b.data };
      };
      const main = await read('');
      if (main.error) return main;
      const wal = await read('-wal');
      await fsp.writeFile(local, wal.data ? walMerge(main.data, wal.data) : main.data);
      return { ok: true, local, wal: !!(wal.data && wal.data.length) };
    });
    ipcMain.handle('andt:pushDb', async (_e, root, serial, pkg, name, local) => {
      const tmp = `/data/local/tmp/nova-db-${Date.now()}`;
      const r = await adb(root, serial, ['push', local, tmp], 300000);
      if (!r.ok) return { error: (r.stderr || r.stdout).trim() };
      const c = await adb(root, serial, ['shell', 'run-as', pkg, 'cp', tmp, `databases/${name}`]);
      await adb(root, serial, ['shell', 'run-as', pkg, 'rm', '-f', `databases/${name}-wal`, `databases/${name}-shm`]);
      await adb(root, serial, ['shell', 'rm', '-f', tmp]);
      return c.ok && !/denied|No such/i.test(c.stdout + c.stderr) ? { ok: true } : { error: (c.stderr || c.stdout).trim() || 'copy failed' };
    });
  }
};
