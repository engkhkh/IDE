// Nova IDE - Android Studio's other tool windows (Phase 53): the Gradle tool window (tasks of every module, run on a
// double-click, Execute Gradle Task, recent tasks), Android Lint (Inspect Code = quick checks without a build, Run Lint
// = the Gradle lint report) into the Error List, the Translations Editor (all res/values*/strings.xml side by side),
// the layout preview (res/layout/*.xml drawn beside the editor as you type, click to go to the tag), the Device
// Explorer (browse / open / save / upload / delete on the device, app folders through run-as) and the Database
// Inspector (the app's SQLite databases copied out, WAL included, opened in the Database Explorer, pushed back).
'use strict';

const ANDT = { open: new Set(['m:', 'm:app']), tasks: null, recent: [], dbs: new Map(), res: new Map(), dev: { path: '/', sel: null } };
const andtEsc = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const andtMods = () => (AND.info && AND.info.modules) || [];
const andtResDir = (m) => `${m.dir}${sep()}src${sep()}main${sep()}res`;
async function andtNeedProject() {
  if (!AND.info) await andRefresh();
  if (!andtMods().length) { status('Open an Android project (a Gradle project with an Android module) first'); return false; }
  return true;
}

// ================= Gradle tool window =================
function grdPanel() {
  if ($('#side-gradle')) return;
  const btn = h('button', { 'data-side': 'gradle', class: 'hidden', id: 'grdTab' }, 'Gradle');
  $('#sideTabs').appendChild(btn);
  btn.addEventListener('click', () => { showSide('gradle'); grdLoad(); });
  const panel = h('div', { id: 'side-gradle', class: 'side-panel' },
    h('div', { class: 'dg-head' }, h('span', { class: 'dg-title' }, 'Gradle'), h('span', { class: 'tb-spacer' }),
      h('button', { id: 'grdReload', title: 'Reload All Gradle Projects (runs gradlew tasks --all)' }, '⟳'),
      h('button', { id: 'grdRun', title: 'Run the selected task' }, '▶'),
      h('button', { id: 'grdCollapse', title: 'Collapse All' }, '⊟')),
    h('div', { class: 'grd-bar' },
      h('input', { id: 'grdExec', class: 'dlg-input', placeholder: 'Execute Gradle Task: e.g. :app:dependencies (Enter)', spellcheck: false }),
      h('input', { id: 'grdFilter', class: 'dlg-input', placeholder: 'Search tasks', spellcheck: false })),
    h('div', { id: 'grdMsg', class: 'dlg-desc grd-msg' }),
    h('div', { id: 'grdTree', class: 'grd-tree' }));
  $('#explorer').appendChild(panel);
  $('#grdReload').onclick = () => grdLoad(true);
  $('#grdRun').onclick = () => { const s = $('#grdTree .grd-task.sel'); if (s) grdRunTask(s.dataset.path); else status('Select a task first'); };
  $('#grdCollapse').onclick = () => { ANDT.open = new Set(); grdRender(); };
  $('#grdFilter').oninput = () => grdRender();
  $('#grdExec').onkeydown = (e) => { if (e.key === 'Enter' && e.target.value.trim()) { grdRunTask(e.target.value.trim()); e.target.value = ''; } };
}
const grdRecentKey = () => `nova.gradleRecent:${state.root ? normPathKey(state.root) : ''}`;
async function grdLoad(refresh) {
  if (!state.root || !andIs()) return;
  if (ANDT.tasks && !refresh && ANDT.tasksRoot === state.root) return grdRender();
  try { ANDT.recent = JSON.parse(localStorage.getItem(grdRecentKey()) || '[]'); } catch { ANDT.recent = []; }
  $('#grdMsg').textContent = refresh ? 'Loading tasks (gradlew tasks --all)...' : 'Loading tasks...';
  const r = await api.andt.tasks(state.root, { refresh: !!refresh, env: andEnv() });
  if (r.error) { $('#grdMsg').textContent = `Could not load the tasks: ${r.error}`; ANDT.tasks = []; ANDT.tasksRoot = state.root; return grdRender(); }
  ANDT.tasks = r.tasks; ANDT.tasksRoot = state.root;
  if (!ANDT.open) ANDT.open = new Set(['m:app', 'm:']);
  $('#grdMsg').textContent = `${r.tasks.length} task(s)${r.cached ? ' (cached: ⟳ reloads)' : ''}`;
  grdRender();
}
function grdRow(cls, depth, text, attrs = {}) {
  return h('div', { class: `grd-row ${cls}`, style: `padding-left:${6 + depth * 14}px`, ...attrs }, text);
}
function grdRender() {
  const host = $('#grdTree');
  if (!host) return;
  host.innerHTML = '';
  const tasks = ANDT.tasks || [];
  const q = $('#grdFilter').value.trim().toLowerCase();
  const taskRow = (t, depth, label) => {
    const r = grdRow('grd-task', depth, `⚙ ${label || t.name}`, { 'data-path': t.path, title: `${t.path}${t.desc ? ` — ${t.desc}` : ''}` });
    r.onclick = () => { $$('#grdTree .sel').forEach((x) => x.classList.remove('sel')); r.classList.add('sel'); };
    r.ondblclick = () => grdRunTask(t.path);
    return r;
  };
  if (q) {
    for (const t of tasks.filter((x) => `${x.path} ${x.desc}`.toLowerCase().includes(q))) host.appendChild(taskRow(t, 0, t.path));
    if (!host.children.length) host.appendChild(h('div', { class: 'dlg-desc grd-msg' }, 'No task matches'));
    return;
  }
  if (ANDT.recent.length) {
    const key = 'recent';
    const open = ANDT.open.has(key);
    const r = grdRow('grd-folder', 0, `${open ? '▾' : '▸'} 🕘 Recent Tasks`);
    r.onclick = () => { if (open) ANDT.open.delete(key); else ANDT.open.add(key); grdRender(); };
    host.appendChild(r);
    if (open) for (const p of ANDT.recent) host.appendChild(taskRow({ path: p, name: p, desc: '' }, 1));
  }
  const mods = [...new Set(tasks.map((t) => t.module))].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
  const rootName = baseName(state.root || '') || 'project';
  for (const m of mods) {
    const key = `m:${m}`;
    const open = ANDT.open.has(key);
    const r = grdRow('grd-module', 0, `${open ? '▾' : '▸'} 🐘 ${m || rootName}`, { 'data-module': m });
    r.onclick = () => { if (open) ANDT.open.delete(key); else ANDT.open.add(key); grdRender(); };
    host.appendChild(r);
    if (!open) continue;
    const groups = [...new Set(tasks.filter((t) => t.module === m).map((t) => t.group))];
    for (const g of groups) {
      const gk = `g:${m}:${g}`;
      const gopen = ANDT.open.has(gk);
      const gr = grdRow('grd-folder', 1, `${gopen ? '▾' : '▸'} 📁 ${g.toLowerCase()}`, { 'data-group': g });
      gr.onclick = () => { if (gopen) ANDT.open.delete(gk); else ANDT.open.add(gk); grdRender(); };
      host.appendChild(gr);
      if (gopen) for (const t of tasks.filter((x) => x.module === m && x.group === g)) host.appendChild(taskRow(t, 2));
    }
  }
}
async function grdRunTask(task) {
  if (state.runId) return status('A process is already running. Stop it first (Shift+F5).');
  ANDT.recent = [task, ...ANDT.recent.filter((x) => x !== task)].slice(0, 8);
  try { localStorage.setItem(grdRecentKey(), JSON.stringify(ANDT.recent)); } catch { /* full */ }
  grdRender();
  showPanel('output');
  const code = await andExecBase('build', andGradle(task), andEnv(), state.root);
  status(code === 0 ? `Gradle: ${task} succeeded` : `Gradle: ${task} failed (exit code ${code})`);
  return code;
}

// ================= Lint =================
function andtLintToErrors(issues, source) {
  state.errors = state.errors.filter((e) => !e.lint);
  for (const i of issues) {
    const key = `lint|${i.file}|${i.line}|${i.id}|${i.message}`;
    if (state.errors.some((e) => e.key === key)) continue;
    state.errors.push({ key, file: i.file, line: i.line || 1, col: i.column || 1, sev: i.sev, code: i.id, msg: `${i.message}${source ? ` [${source}]` : ''}`, lint: true });
  }
  renderErrors();
  showPanel('errors');
  const n = (s) => issues.filter((x) => x.sev === s).length;
  return `${issues.length} problem(s): ${n('error')} error(s), ${n('warning')} warning(s)${n('info') ? `, ${n('info')} info` : ''}`;
}
async function andtInspect() {
  if (!(await andtNeedProject())) return;
  const all = [];
  let checked = null;
  for (const m of andtMods()) { const r = await api.andt.quickLint(m.dir); all.push(...r.issues); checked = r.checked; }
  const msg = andtLintToErrors(all, 'Inspect Code');
  log(`Inspect Code (quick checks: HardcodedText, ContentDescription, MissingTranslation, ExtraTranslation, UnusedResources, SetTextI18n)${checked ? ` — ${checked.layouts} layout(s), ${checked.strings} string(s), ${checked.locales} translation(s)` : ''}: ${msg}\n`, 'info');
  status(`Inspect Code: ${msg}`);
  return all;
}
async function andtRunLint() {
  if (!(await andtNeedProject())) return;
  if (state.runId) return status('A process is already running. Stop it first (Shift+F5).');
  const m = andMod();
  const task = `${m.gradlePath}:lint${andCap(AND.variant)}`;
  showPanel('output');
  log(`Running Android Lint: ${task}\n`, 'info');
  await andExecBase('build', andGradle(task), andEnv(), state.root);
  const r = await api.andt.lintReport(m.dir, AND.variant);
  if (r.error) { log(`${r.error}\n`, 'stderr'); status(r.error); return null; }
  const msg = andtLintToErrors(r.issues, 'Lint');
  log(`Lint report: ${r.file}\nHTML report: ${r.html}\n${msg}\n`, 'info');
  status(`Lint: ${msg}`);
  return r.issues;
}

// ================= Translations Editor =================
async function trdOpen(moduleName) {
  if (!(await andtNeedProject())) return;
  const mods = andtMods();
  const TR = { mod: mods.find((m) => m.name === moduleName) || andMod() || mods[0], data: null, onlyMissing: false, filter: '' };
  const body = h('div', { class: 'trd' },
    h('div', { class: 'trd-bar' },
      mods.length > 1 ? h('select', { id: 'trdModule' }, ...mods.map((m) => h('option', { value: m.name }, m.name))) : '',
      h('button', { id: 'trdAddKey', title: 'Add Key' }, '＋ Add Key'),
      h('button', { id: 'trdAddLocale', title: 'Add Locale (a values-xx folder)' }, '🌐 Add Locale'),
      h('button', { id: 'trdRemove', title: 'Remove the selected key from every locale' }, '✕ Remove Key'),
      h('label', { class: 'trd-only' }, h('input', { type: 'checkbox', id: 'trdOnlyMissing' }), ' Show only keys needing translations'),
      h('input', { id: 'trdFilter', class: 'dlg-input', placeholder: 'Filter keys and values', spellcheck: false }),
      h('button', { id: 'trdReload', title: 'Reload' }, '⟳')),
    h('div', { class: 'trd-scroll' }, h('table', { class: 'var-table trd-table' }, h('thead', { id: 'trdHead' }), h('tbody', { id: 'trdBody' }))),
    h('div', { id: 'trdMsg', class: 'dlg-desc' }));
  const dlg = makeDialog({ title: 'Translations Editor', cls: 'trd-dlg', body, buttons: ['spacer', { label: 'Close', onClick: (close) => close() }] });
  ANDT.trd = TR;
  const load = async () => { TR.data = await api.andt.strings(andtResDir(TR.mod)); render(); };
  const write = async (locale, name, value, translatable) => {
    const file = `${andtResDir(TR.mod)}${sep()}${locale ? trdDir(locale) : 'values'}${sep()}strings.xml`;
    const open = state.tabs.find((t) => samePath(t.path, file));
    if (open && isDirty(open)) { status(`${baseName(dirName(file))}/strings.xml has unsaved changes in the editor: save it first`); return false; }
    const r = await api.andt.setString(andtResDir(TR.mod), locale, name, value, translatable);
    if (r.error) { status(r.error); return false; }
    if (r.text != null) andtReloadTab(r.file, r.text);
    return true;
  };
  const render = () => {
    const d = TR.data;
    const locs = d.locales.filter((l) => l.locale);
    $('#trdHead').innerHTML = `<tr><th>Key</th><th title="translatable=&quot;false&quot;">Untranslatable</th><th>Default Value</th>${locs.map((l) => `<th>${andtEsc(trdLabel(l.locale))}</th>`).join('')}</tr>`;
    const tb = $('#trdBody');
    tb.innerHTML = '';
    const q = TR.filter.toLowerCase();
    let missing = 0;
    for (const k of d.keys) {
      const needs = k.translatable && locs.some((l) => k.values[l.locale] == null);
      if (needs) missing++;
      if (TR.onlyMissing && !needs && k.inDefault) continue;
      if (q && !`${k.name} ${Object.values(k.values).join(' ')}`.toLowerCase().includes(q)) continue;
      const tr = h('tr', { 'data-key': k.name, class: TR.sel === k.name ? 'sel' : '' });
      const keyTd = h('td', { class: `trd-key${k.inDefault ? '' : ' trd-extra'}`, title: k.inDefault ? 'Double-click: go to the definition' : 'Not in the default locale (ExtraTranslation)' }, k.name);
      keyTd.onclick = () => { TR.sel = k.name; $$('#trdBody tr').forEach((x) => x.classList.toggle('sel', x === tr)); };
      keyTd.ondblclick = () => { const f = d.locales[0].file; dlg.close(); openFile(f, k.lines[''] || 1); };
      const un = h('input', { type: 'checkbox', class: 'trd-untr', checked: !k.translatable, disabled: !k.inDefault });
      un.onchange = async () => { if (await write('', k.name, k.values[''] ?? '', un.checked ? false : true)) await load(); };
      tr.append(keyTd, h('td', { class: 'trd-c' }, un));
      const cell = (locale) => {
        const v = k.values[locale];
        const td = h('td', { class: `trd-cell${v == null && (locale === '' ? true : k.translatable) ? ' trd-missing' : ''}${locale && !k.translatable ? ' trd-na' : ''}` });
        const input = h('textarea', { rows: 1, spellcheck: true, class: 'trd-in', 'data-locale': locale, placeholder: v == null ? (locale && !k.translatable ? '(untranslatable)' : '(missing)') : '' });
        input.value = v ?? '';
        if (locale && !k.translatable) input.disabled = true;
        input.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); input.blur(); } if (e.key === 'Escape') { e.stopPropagation(); input.value = v ?? ''; input.blur(); } };
        input.onchange = async () => {
          const val = input.value;
          if (await write(locale, k.name, val === '' && locale ? null : val)) await load();
        };
        td.appendChild(input);
        return td;
      };
      tr.appendChild(cell(''));
      for (const l of locs) tr.appendChild(cell(l.locale));
      tb.appendChild(tr);
    }
    $('#trdMsg').textContent = `${d.keys.length} key(s) · ${locs.length} locale(s)${locs.length ? ` (${locs.map((l) => l.locale).join(', ')})` : ''} · ${missing} key(s) need translations · ${andtResDir(TR.mod)}`;
  };
  if ($('#trdModule')) { $('#trdModule').value = TR.mod.name; $('#trdModule').onchange = (e) => { TR.mod = mods.find((m) => m.name === e.target.value); load(); }; }
  $('#trdOnlyMissing').onchange = (e) => { TR.onlyMissing = e.target.checked; render(); };
  $('#trdFilter').oninput = (e) => { TR.filter = e.target.value; render(); };
  $('#trdReload').onclick = () => load();
  $('#trdAddKey').onclick = async () => {
    const name = (await ask('Key (letters, digits and _)', '') || '').trim();
    if (!name) return;
    if (!/^[A-Za-z_][\w.]*$/.test(name)) return status(`Not a valid resource name: ${name}`);
    if (TR.data.keys.some((k) => k.name === name && k.inDefault)) return status(`${name} already exists`);
    const value = await ask(`Default value of ${name}`, '');
    if (value == null) return;
    if (await write('', name, value)) { TR.sel = name; await load(); }
  };
  $('#trdAddLocale').onclick = async () => {
    const loc = (await ask('Locale (fr, de, ar, pt-BR, zh-TW, sr-Latn)', '') || '').trim();
    if (!loc) return;
    const r = await api.andt.addLocale(andtResDir(TR.mod), loc);
    if (r.error) return status(r.error);
    await load();
    status(r.existed ? `${loc} already exists` : `Added ${trdDir(loc)}/strings.xml`);
  };
  $('#trdRemove').onclick = async () => {
    if (!TR.sel) return status('Select a key first (click its name)');
    if (!confirm(`Remove "${TR.sel}" from every locale?`)) return;
    const r = await api.andt.removeKey(andtResDir(TR.mod), TR.sel);
    for (const f of r.files || []) { const t = await api.readFile(f).catch(() => null); if (t != null) andtReloadTab(f, t); }
    TR.sel = null;
    await load();
  };
  await load();
  return dlg;
}
const TRD_NAMES = { ar: 'Arabic', de: 'German', es: 'Spanish', fr: 'French', it: 'Italian', ja: 'Japanese', ko: 'Korean', pt: 'Portuguese', ru: 'Russian', tr: 'Turkish', zh: 'Chinese', hi: 'Hindi', nl: 'Dutch', pl: 'Polish', sv: 'Swedish', he: 'Hebrew', iw: 'Hebrew', fa: 'Persian', ur: 'Urdu', id: 'Indonesian', in: 'Indonesian', uk: 'Ukrainian', vi: 'Vietnamese', th: 'Thai', sr: 'Serbian' };
const trdLabel = (loc) => { const p = loc.split('-'); return `${TRD_NAMES[p[0]] || p[0]}${p[1] ? ` (${p.slice(1).join('-')})` : ''} ${loc}`; };
function trdDir(locale) {
  const p = locale.split('-');
  if (p.length === 1) return `values-${p[0]}`;
  if (p.length === 2 && /^[A-Z]{2}$/.test(p[1])) return `values-${p[0]}-r${p[1]}`;
  return `values-b+${p.join('+')}`;
}
// a file changed outside the editor: an open, unmodified tab shows the new text
function andtReloadTab(file, text) {
  const t = state.tabs.find((x) => samePath(x.path, file));
  if (!t || isDirty(t) || t.model.getValue() === text) return;
  t.model.setValue(text);
  t.saved = t.model.getAlternativeVersionId();
  if (typeof renderTabs === 'function') renderTabs();
}

// ================= Layout preview =================
// a small XML reader that keeps the line of every element (the preview selects the tag you click)
function alpParse(xml) {
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>|<\/([\w.:-]+)\s*>|<([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<[^>]*>?/g;
  const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');
  const stack = [];
  let root = null, line = 1, last = 0;
  for (const m of xml.matchAll(re)) {
    for (let i = last; i < m.index; i++) if (xml.charCodeAt(i) === 10) line++;
    last = m.index;
    if (m[2]) {
      const attrs = {};
      for (const a of (m[3] || '').matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unesc(a[2] ?? a[3]);
      const node = { tag: m[2], attrs, children: [], line };
      if (stack.length) stack[stack.length - 1].children.push(node);
      else if (!root) root = node;
      else return { root, error: `Line ${line}: a second root element <${m[2]}>`, line };
      if (!m[4]) stack.push(node);
    } else if (m[1]) {
      const top = stack.pop();
      if (!top || top.tag !== m[1]) return { root, error: `Line ${line}: </${m[1]}> does not close ${top ? `<${top.tag}> (line ${top.line})` : 'anything'}`, line };
    } else if (/^<[^!?]/.test(m[0])) return { root, error: `Line ${line}: unfinished or malformed tag ${m[0].slice(0, 40)}`, line };
  }
  if (stack.length) return { root, error: `<${stack[stack.length - 1].tag}> (line ${stack[stack.length - 1].line}) is not closed`, line: stack[stack.length - 1].line };
  if (!root) return { error: 'No layout element' };
  return { root };
}
const ALP_THEMES = {
  light: { bg: '#FFFBFE', text: '#1C1B1F', sub: '#49454F', primary: '#6750A4', onPrimary: '#FFFFFF', primaryContainer: '#EADDFF', secondary: '#625B71', surfaceVar: '#E7E0EC', outline: '#79747E', error: '#B3261E', bar: '#F3EDF7' },
  dark: { bg: '#1C1B1F', text: '#E6E1E5', sub: '#CAC4D0', primary: '#D0BCFF', onPrimary: '#381E72', primaryContainer: '#4F378B', secondary: '#CCC2DC', surfaceVar: '#49454F', outline: '#938F99', error: '#F2B8B5', bar: '#2B2930' }
};
const ALP_ANDROID_COLORS = { white: '#FFFFFF', black: '#000000', transparent: 'transparent', darker_gray: '#AAAAAA', background_dark: '#000000', background_light: '#FFFFFF', holo_blue_light: '#33B5E5', holo_blue_dark: '#0099CC', holo_green_light: '#99CC00', holo_red_light: '#FF4444', holo_orange_light: '#FFBB33', holo_purple: '#AA66CC' };
function alpColor(v, ctx, depth = 0) {
  if (v == null || v === '' || depth > 8) return null;
  v = String(v).trim();
  const th = ctx.theme;
  let m = /^#([0-9a-f]{3,8})$/i.exec(v);
  if (m) {
    let x = m[1];
    if (x.length === 3 || x.length === 4) x = x.split('').map((c) => c + c).join('');
    if (x.length === 6) return `#${x.toUpperCase()}`;
    if (x.length === 8) { const a = parseInt(x.slice(0, 2), 16) / 255; return `rgba(${parseInt(x.slice(2, 4), 16)},${parseInt(x.slice(4, 6), 16)},${parseInt(x.slice(6, 8), 16)},${+a.toFixed(3)})`; }
    return null;
  }
  m = /^@android:color\/(\w+)$/.exec(v);
  if (m) return ALP_ANDROID_COLORS[m[1]] || null;
  m = /^@color\/([\w.]+)$/.exec(v);
  if (m) { const c = (ctx.dark && ctx.res.nightColors && ctx.res.nightColors[m[1]]) || (ctx.res.colors || {})[m[1]]; return c ? alpColor(c, ctx, depth + 1) : null; }
  m = /^\?(?:android:)?(?:attr\/)?(\w+)$/.exec(v);
  if (m) {
    const a = m[1];
    return { colorPrimary: th.primary, colorAccent: th.primary, colorOnPrimary: th.onPrimary, colorPrimaryContainer: th.primaryContainer, colorSecondary: th.secondary, colorSurface: th.bg, colorBackground: th.bg, colorOnSurface: th.text, colorOnBackground: th.text, colorOnSurfaceVariant: th.sub, colorSurfaceVariant: th.surfaceVar, colorOutline: th.outline, colorError: th.error, textColorPrimary: th.text, textColorSecondary: th.sub, colorControlNormal: th.sub, windowBackground: th.bg, colorSurfaceContainer: th.bar }[a] || null;
  }
  return null;
}
function alpDim(v, ctx, depth = 0) {
  if (v == null || v === '' || depth > 8) return null;
  v = String(v).trim();
  if (v === 'match_parent' || v === 'fill_parent') return 'match';
  if (v === 'wrap_content') return 'wrap';
  let m = /^(-?\d*\.?\d+)(dp|dip|sp|px|pt|in|mm)?$/.exec(v);
  if (m) { const n = +m[1]; return m[2] === 'pt' ? n * 1.333 : m[2] === 'in' ? n * 160 : m[2] === 'mm' ? n * 6.3 : n; }
  m = /^@dimen\/([\w.]+)$/.exec(v);
  if (m) return alpDim((ctx.res.dimens || {})[m[1]], ctx, depth + 1);
  if (/actionBarSize/.test(v)) return 56;
  if (/listPreferredItemHeightSmall/.test(v)) return 48;
  if (/listPreferredItemHeight/.test(v)) return 64;
  return null;
}
const ALP_ANDROID_STRINGS = { ok: 'OK', cancel: 'Cancel', yes: 'Yes', no: 'No', copy: 'Copy', paste: 'Paste', search_go: 'Search', untitled: '<Untitled>' };
function alpText(v, ctx) {
  if (v == null) return null;
  let m = /^@string\/([\w.]+)$/.exec(v);
  if (m) return (ctx.res.strings || {})[m[1]] ?? v;
  m = /^@android:string\/(\w+)$/.exec(v);
  if (m) return ALP_ANDROID_STRINGS[m[1]] || m[1];
  return v.replace(/^\\([@?])/, '$1');
}
const ALP_TEXT_SIZES = { DisplayLarge: 57, DisplayMedium: 45, DisplaySmall: 36, HeadlineLarge: 32, HeadlineMedium: 28, HeadlineSmall: 24, TitleLarge: 22, TitleMedium: 16, TitleSmall: 14, BodyLarge: 16, BodyMedium: 14, BodySmall: 12, LabelLarge: 14, LabelMedium: 12, LabelSmall: 11, Large: 22, Medium: 18, Small: 14, Headline1: 96, Headline2: 60, Headline3: 48, Headline4: 34, Headline5: 24, Headline6: 20, Subtitle1: 16, Subtitle2: 14, Body1: 16, Body2: 14, Caption: 12, Button: 14, Overline: 10 };
function alpTextAppearance(v) {
  if (!v) return null;
  const m = /(?:textAppearance|TextAppearance[.\w]*\.)(\w+?)$/i.exec(v.replace(/^\?(?:android:)?(?:attr\/)?/, ''));
  return m ? ALP_TEXT_SIZES[m[1]] || ALP_TEXT_SIZES[m[1].replace(/^textAppearance/, '')] || null : null;
}
function alpSides(n, prefix, ctx) {
  const g = (k) => { const d = alpDim(n.attrs[`android:${prefix}${k}`], ctx); return typeof d === 'number' ? d : null; };
  const all = g(''), hz = g('Horizontal'), vt = g('Vertical');
  const pick = (...ks) => { for (const k of ks) { if (k != null) return k; } return null; };
  const t = pick(g('Top'), vt, all), b = pick(g('Bottom'), vt, all), l = pick(g('Start'), g('Left'), hz, all), r = pick(g('End'), g('Right'), hz, all);
  if ([t, r, b, l].every((x) => x == null)) return '';
  const css = prefix === 'padding' ? 'padding' : 'margin';
  return `${css}:${t || 0}px ${r || 0}px ${b || 0}px ${l || 0}px;`;
}
const alpShort = (tag) => tag.split('.').pop();
const alpGravity = (g) => {
  const s = String(g || '').split('|');
  const has = (x) => s.includes(x);
  const h = has('center') || has('center_horizontal') ? 'center' : has('end') || has('right') ? 'flex-end' : has('start') || has('left') ? 'flex-start' : null;
  const v = has('center') || has('center_vertical') ? 'center' : has('bottom') ? 'flex-end' : has('top') ? 'flex-start' : null;
  return { h, v, text: h === 'center' ? 'center' : h === 'flex-end' ? 'right' : h === 'flex-start' ? 'left' : null };
};
const ALP_CONTAINERS = /^(LinearLayout|LinearLayoutCompat|FrameLayout|CoordinatorLayout|ConstraintLayout|RelativeLayout|ScrollView|NestedScrollView|HorizontalScrollView|CardView|MaterialCardView|AppBarLayout|CollapsingToolbarLayout|TableLayout|TableRow|GridLayout|DrawerLayout|merge|TextInputLayout|RadioGroup|ChipGroup|SwipeRefreshLayout|MotionLayout|FlexboxLayout|BottomAppBar)$/;
const ALP_LEAF = /^(Button|MaterialButton|TextView|EditText|ImageView|TabLayout|BottomNavigationView|NavigationBarView|Spinner|RecyclerView|ListView|GridView|Toolbar|MaterialToolbar|include|fragment|FragmentContainerView)$/;
function alpRender(xml, ctx) {
  const p = alpParse(xml);
  if (p.error) return { error: p.error, line: p.line, html: null };
  ctx.depth = 0;
  ctx.count = 0;
  return { html: alpNode(p.root, 'root', ctx), count: ctx.count };
}
function alpNode(n, parent, ctx) {
  if (ctx.depth > 40) return '';
  const tag = alpShort(n.tag);
  const A = (k) => n.attrs[`tools:${k}`] ?? n.attrs[`android:${k}`];
  const vis = A('visibility');
  if (vis === 'gone') return '';
  ctx.count++;
  const th = ctx.theme;
  let st = '';
  const w = alpDim(n.attrs['android:layout_width'], ctx), hgt = alpDim(n.attrs['android:layout_height'], ctx);
  const weight = +(n.attrs['android:layout_weight'] || 0);
  const lg = alpGravity(n.attrs['android:layout_gravity']);
  const size = (d, prop) => (typeof d === 'number' ? `${prop}:${d}px;` : '');
  if (parent === 'row' || parent === 'col') {
    const main = parent === 'row' ? w : hgt, cross = parent === 'row' ? hgt : w;
    const mp = parent === 'row' ? 'width' : 'height', cp = parent === 'row' ? 'height' : 'width';
    if (weight > 0) st += `flex:${weight} 1 0;min-${mp}:0;`;
    else if (main === 'match') st += 'flex:1 1 auto;';
    else if (typeof main === 'number') st += `${mp}:${main}px;flex-shrink:0;`;
    if (cross === 'match') st += 'align-self:stretch;';
    else if (typeof cross === 'number') st += `${cp}:${cross}px;`;
    const self = parent === 'row' ? lg.v : lg.h;
    if (self && cross !== 'match') st += `align-self:${self};`;
  } else if (parent === 'stack') {
    st += 'grid-area:1/1;';
    st += w === 'match' ? 'justify-self:stretch;' : size(w, 'width');
    st += hgt === 'match' ? 'align-self:stretch;' : size(hgt, 'height');
    const c = n.cons || {};
    const jh = c.h || lg.h, av = c.v || lg.v;
    if (jh && w !== 'match') st += `justify-self:${jh === 'flex-start' ? 'start' : jh === 'flex-end' ? 'end' : 'center'};`;
    else if (w !== 'match') st += 'justify-self:start;';
    if (av && hgt !== 'match') st += `align-self:${av === 'flex-start' ? 'start' : av === 'flex-end' ? 'end' : 'center'};`;
    else if (hgt !== 'match') st += 'align-self:start;';
  } else {
    st += w === 'match' ? 'width:100%;' : size(w, 'width');
    st += hgt === 'match' ? (parent === 'scroll' ? 'min-height:100%;' : 'height:100%;') : size(hgt, 'height');
  }
  st += alpSides(n, 'layout_margin', ctx) + alpSides(n, 'padding', ctx);
  const bgAttr = n.attrs['android:background'];
  const bg = alpColor(bgAttr, ctx) || alpColor(n.attrs['app:backgroundTint'] || n.attrs['android:backgroundTint'], ctx);
  if (bg) st += `background:${bg};`;
  else if (/^@(drawable|mipmap)\//.test(bgAttr || '')) st += `background:${th.surfaceVar};`;
  if (vis === 'invisible') st += 'visibility:hidden;';
  if (n.attrs['android:alpha']) st += `opacity:${+n.attrs['android:alpha']};`;
  const elev = alpDim(n.attrs['android:elevation'] || n.attrs['app:cardElevation'], ctx);
  if (typeof elev === 'number' && elev > 0) st += `box-shadow:0 ${Math.min(elev, 12)}px ${Math.min(elev * 2, 24)}px rgba(0,0,0,.25);`;
  const minH = alpDim(n.attrs['android:minHeight'], ctx), minW = alpDim(n.attrs['android:minWidth'], ctx);
  if (typeof minH === 'number') st += `min-height:${minH}px;`;
  if (typeof minW === 'number') st += `min-width:${minW}px;`;
  const id = (n.attrs['android:id'] || '').replace(/^@\+?id\//, '');
  const title = `${tag}${id ? ` #${id}` : ''} (line ${n.line})`;
  const open = (cls, extra = '') => `<div class="alp-v alp-${cls}" data-line="${n.line}" title="${andtEsc(title)}" style="${andtEsc(st + extra)}">`;
  const textStyle = (dflt = 14, color = th.text) => {
    const ta = alpTextAppearance(n.attrs['android:textAppearance'] || n.attrs.style);
    const sz = alpDim(A('textSize'), ctx);
    const ts = A('textStyle') || '';
    const g = alpGravity(A('gravity'));
    let s = `font-size:${typeof sz === 'number' ? sz : ta || dflt}px;color:${alpColor(A('textColor'), ctx) || color};`;
    if (/bold/.test(ts)) s += 'font-weight:600;';
    if (/italic/.test(ts)) s += 'font-style:italic;';
    if (g.text) s += `text-align:${g.text};`;
    if (A('maxLines') === '1' || A('singleLine') === 'true' || A('lines') === '1') s += 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    if (A('textAllCaps') === 'true') s += 'text-transform:uppercase;';
    return s;
  };
  const txt = (k = 'text') => andtEsc(alpText(A(k), ctx) ?? '').replace(/\n/g, '<br>');
  const kids = (kind) => { ctx.depth++; const out = n.children.map((c) => alpNode(c, kind, ctx)).join(''); ctx.depth--; return out; };
  // ---------- containers ----------
  if (ALP_CONTAINERS.test(tag) || (n.children.length && !ALP_LEAF.test(tag))) {
    if (tag === 'LinearLayout' || tag === 'LinearLayoutCompat' || tag === 'RadioGroup' || tag === 'TableRow' || tag === 'TableLayout' || tag === 'AppBarLayout' || tag === 'merge' || tag === 'SwipeRefreshLayout' || tag === 'FlexboxLayout' || tag === 'ChipGroup') {
      const vert = tag === 'TableLayout' || tag === 'AppBarLayout' || tag === 'merge' || tag === 'SwipeRefreshLayout' || (A('orientation') === 'vertical' && tag !== 'TableRow') || (tag === 'RadioGroup' && A('orientation') !== 'horizontal');
      const g = alpGravity(A('gravity'));
      const kind = vert ? 'col' : 'row';
      const wrap = tag === 'ChipGroup' || tag === 'FlexboxLayout' ? 'flex-wrap:wrap;gap:8px;' : '';
      return `${open('linear', `display:flex;flex-direction:${vert ? 'column' : 'row'};${wrap}${(vert ? g.v : g.h) ? `justify-content:${vert ? g.v : g.h};` : ''}${(vert ? g.h : g.v) ? `align-items:${vert ? g.h : g.v};` : 'align-items:flex-start;'}`)}${kids(kind)}</div>`;
    }
    if (/^(ScrollView|NestedScrollView|HorizontalScrollView)$/.test(tag)) return `${open('scroll', `overflow:${tag === 'HorizontalScrollView' ? 'auto hidden' : 'hidden auto'};display:flex;flex-direction:column;`)}${kids('scroll')}</div>`;
    if (tag === 'TextInputLayout') {
      const hint = alpText(A('hint'), ctx);
      const was = ctx.inTil;
      ctx.inTil = true;
      const inner = kids('col');
      ctx.inTil = was;
      return `${open('til', `display:flex;flex-direction:column;border:1px solid ${th.outline};border-radius:4px;position:relative;`)}${hint ? `<span class="alp-til-label" style="color:${th.primary};background:${th.bg}">${andtEsc(hint)}</span>` : ''}${inner}</div>`;
    }
    if (tag === 'CardView' || tag === 'MaterialCardView') {
      const r = alpDim(n.attrs['app:cardCornerRadius'], ctx);
      const cbg = alpColor(n.attrs['app:cardBackgroundColor'], ctx) || (ctx.dark ? '#2B2930' : '#F7F2FA');
      return `${open('card', `display:grid;border-radius:${typeof r === 'number' ? r : 12}px;background:${cbg};box-shadow:0 1px 3px rgba(0,0,0,.3);`)}${alpStack(n, ctx, kids)}</div>`;
    }
    if (tag === 'GridLayout') {
      const cols = +(n.attrs['app:columnCount'] || A('columnCount') || 2);
      return `${open('grid', `display:grid;grid-template-columns:repeat(${cols},auto);align-items:start;`)}${kids('cell')}</div>`;
    }
    if (tag === 'DrawerLayout') { ctx.depth++; const first = n.children[0] ? alpNode(n.children[0], 'root', ctx) : ''; ctx.depth--; return `${open('frame', 'display:grid;')}${first}</div>`; }
    if (tag === 'BottomAppBar') return `${open('bab', `height:80px;background:${th.bar};display:flex;align-items:center;padding:0 16px;gap:24px;`)}${kids('row')}</div>`;
    // ConstraintLayout, RelativeLayout, FrameLayout, CoordinatorLayout and unknown view groups: children share one cell
    return `${open(tag === 'ConstraintLayout' || tag === 'MotionLayout' ? 'constraint' : tag === 'RelativeLayout' ? 'relative' : ALP_CONTAINERS.test(tag) ? 'frame' : 'custom', 'display:grid;')}${alpStack(n, ctx, kids)}${ALP_CONTAINERS.test(tag) ? '' : `<span class="alp-tag">${andtEsc(tag)}</span>`}</div>`;
  }
  // ---------- widgets ----------
  switch (tag) {
    case 'TextView': case 'AppCompatTextView': case 'MaterialTextView': case 'CheckedTextView':
      return `${open('text', textStyle())}${txt() || '&nbsp;'}</div>`;
    case 'Button': case 'MaterialButton': case 'AppCompatButton': case 'ToggleButton': {
      const style = n.attrs.style || '';
      const outlined = /Outlined/.test(style), textBtn = /TextButton/.test(style), tonal = /Tonal/.test(style);
      const bb = bg || (outlined || textBtn ? 'transparent' : tonal ? th.primaryContainer : th.primary);
      const fg = outlined || textBtn ? th.primary : tonal ? th.text : th.onPrimary;
      const icon = n.attrs['app:icon'] ? '◆ ' : '';
      return `${open('button', `${textStyle(14, fg)}background:${bb};border-radius:20px;${outlined ? `border:1px solid ${th.outline};` : ''}padding:${alpSides(n, 'padding', ctx) ? '' : '10px 24px'};min-height:40px;display:flex;align-items:center;justify-content:center;font-weight:500;box-sizing:border-box;`)}${icon}${txt() || txt('textOn') || '&nbsp;'}</div>`;
    }
    case 'EditText': case 'TextInputEditText': case 'AppCompatEditText': case 'AutoCompleteTextView': case 'MaterialAutoCompleteTextView': case 'SearchView': {
      const inTil = !!ctx.inTil;
      const v = txt();
      return `${open('edit', `${textStyle(16, v ? th.text : th.sub)}${inTil ? '' : `border-bottom:1px solid ${th.outline};`}padding:${alpSides(n, 'padding', ctx) ? '' : '12px 4px'};min-height:24px;`)}${tag === 'SearchView' ? '🔍 ' : ''}${v || txt('hint') || '&nbsp;'}</div>`;
    }
    case 'ImageView': case 'AppCompatImageView': case 'ShapeableImageView': case 'ImageButton': case 'AppCompatImageButton': {
      const src = (A('src') || n.attrs['app:srcCompat'] || '').replace(/^@(drawable|mipmap)\//, '');
      const btn = /Button$/.test(tag);
      const dflt = (w === 'wrap' || w == null) && (hgt === 'wrap' || hgt == null) ? `width:${btn ? 48 : 64}px;height:${btn ? 48 : 64}px;` : `${w === 'wrap' ? 'width:64px;' : ''}${hgt === 'wrap' ? 'height:64px;' : ''}`;
      return `${open('image', `${dflt}${bg ? '' : `background:${btn ? 'transparent' : th.surfaceVar};`}display:flex;flex-direction:column;align-items:center;justify-content:center;color:${th.sub};font-size:11px;${btn ? 'border-radius:50%;' : 'border-radius:4px;'}overflow:hidden;`)}<span style="font-size:20px">${btn ? '◉' : '🖼'}</span>${src && !btn ? `<span class="alp-src">${andtEsc(src)}</span>` : ''}</div>`;
    }
    case 'CheckBox': case 'MaterialCheckBox': case 'AppCompatCheckBox': case 'RadioButton': case 'MaterialRadioButton': case 'AppCompatRadioButton': {
      const on = A('checked') === 'true';
      const glyph = /Radio/.test(tag) ? (on ? '◉' : '○') : (on ? '☑' : '☐');
      return `${open('check', `${textStyle()}display:flex;align-items:center;gap:8px;min-height:40px;`)}<span style="font-size:20px;color:${on ? th.primary : th.sub}">${glyph}</span>${txt()}</div>`;
    }
    case 'Switch': case 'SwitchCompat': case 'SwitchMaterial': case 'MaterialSwitch': {
      const on = A('checked') === 'true';
      return `${open('switch', `${textStyle()}display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:40px;`)}<span>${txt()}</span><span class="alp-switch" style="background:${on ? th.primary : th.surfaceVar};border-color:${on ? th.primary : th.outline}"><i style="background:${on ? th.onPrimary : th.outline};${on ? 'margin-left:auto' : ''}"></i></span></div>`;
    }
    case 'ProgressBar': case 'LinearProgressIndicator': case 'CircularProgressIndicator': {
      const bar = /Horizontal/.test(n.attrs.style || '') || tag === 'LinearProgressIndicator';
      const max = +(A('max') || 100), pr = +(A('progress') || (bar ? 40 : 0));
      if (bar) return `${open('progress', `height:4px;background:${th.surfaceVar};border-radius:2px;min-width:40px;`)}<i style="display:block;height:100%;width:${Math.max(0, Math.min(100, (pr / max) * 100))}%;background:${th.primary};border-radius:2px"></i></div>`;
      return `${open('spinner', `width:${typeof w === 'number' ? w : 40}px;height:${typeof hgt === 'number' ? hgt : 40}px;border:4px solid ${th.surfaceVar};border-top-color:${th.primary};border-radius:50%;box-sizing:border-box;`)}</div>`;
    }
    case 'SeekBar': case 'Slider': case 'RangeSlider': {
      const max = +(A('max') || n.attrs['android:valueTo'] || 100), pr = +(A('progress') || n.attrs['android:value'] || 50);
      const pct = Math.max(0, Math.min(100, (pr / max) * 100));
      return `${open('seek', 'height:32px;display:flex;align-items:center;min-width:80px;')}<span class="alp-track" style="background:linear-gradient(90deg,${th.primary} ${pct}%,${th.surfaceVar} ${pct}%)"><i style="left:${pct}%;background:${th.primary}"></i></span></div>`;
    }
    case 'RatingBar': {
      const stars = +(A('numStars') || 5), rating = +(A('rating') || 0);
      return `${open('rating', `color:${th.primary};font-size:24px;letter-spacing:2px;`)}${'★'.repeat(Math.round(rating))}${'☆'.repeat(Math.max(0, stars - Math.round(rating)))}</div>`;
    }
    case 'Spinner': case 'AppCompatSpinner':
      return `${open('spin', `${textStyle(16)}display:flex;justify-content:space-between;align-items:center;min-height:40px;border-bottom:1px solid ${th.outline};gap:12px;`)}<span>${andtEsc(n.attrs['tools:listitem'] ? 'Item' : (A('prompt') && alpText(A('prompt'), ctx)) || 'Item 1')}</span><span>▾</span></div>`;
    case 'RecyclerView': case 'ListView': case 'GridView': case 'ViewPager': case 'ViewPager2': {
      const item = (n.attrs['tools:listitem'] || '').replace(/^@layout\//, '');
      const count = Math.min(+(n.attrs['tools:itemCount'] || (item ? 3 : 5)), 20);
      let rows = '';
      if (item && ctx.res.layoutText && ctx.res.layoutText[item] && ctx.depth < 6) {
        const sub = alpParse(ctx.res.layoutText[item]);
        if (sub.root) { ctx.depth++; for (let i = 0; i < count; i++) rows += alpNode({ ...sub.root, line: n.line }, 'col', ctx); ctx.depth--; }
      }
      if (!rows) for (let i = 1; i <= count; i++) rows += `<div class="alp-item" style="border-bottom:1px solid ${th.surfaceVar};color:${th.text}">Item ${i}<br><span style="color:${th.sub};font-size:12px">Sub Item ${i}</span></div>`;
      return `${open('list', 'display:flex;flex-direction:column;overflow:hidden;')}${rows}</div>`;
    }
    case 'View': case 'Divider': case 'MaterialDivider':
      return `${open('view', bg || tag !== 'View' ? (bg ? '' : `background:${th.surfaceVar};${hgt == null || hgt === 'wrap' ? 'height:1px;' : ''}`) : '')}</div>`;
    case 'Space':
      return `${open('space')}</div>`;
    case 'Toolbar': case 'MaterialToolbar': {
      const t = alpText(n.attrs['app:title'] ?? A('title') ?? n.attrs['tools:title'], ctx);
      return `${open('toolbar', `height:${typeof hgt === 'number' ? hgt : 64}px;background:${bg || th.bar};display:flex;align-items:center;padding:0 16px;gap:24px;color:${th.text};font-size:22px;box-sizing:border-box;`)}${n.attrs['app:navigationIcon'] ? '<span>←</span>' : ''}${andtEsc(t || '')}</div>`;
    }
    case 'FloatingActionButton': case 'ExtendedFloatingActionButton': {
      const ext = tag === 'ExtendedFloatingActionButton';
      return `${open('fab', `background:${bg || th.primaryContainer};color:${th.text};${ext ? 'height:56px;padding:0 20px;border-radius:16px;' : 'width:56px;height:56px;border-radius:16px;justify-content:center;'}display:flex;align-items:center;gap:12px;font-size:${ext ? 14 : 24}px;box-shadow:0 3px 6px rgba(0,0,0,.3);`)}${ext ? `＋ ${txt()}` : '＋'}</div>`;
    }
    case 'BottomNavigationView': case 'NavigationBarView':
      return `${open('bnav', `height:80px;background:${bg || th.bar};display:flex;align-items:center;justify-content:space-around;color:${th.sub};font-size:12px;`)}${['Home', 'Search', 'Profile'].map((x, i) => `<span style="text-align:center;${i ? '' : `color:${th.text}`}">${i ? '○' : '●'}<br>${x}</span>`).join('')}</div>`;
    case 'TabLayout': {
      const items = n.children.filter((c) => alpShort(c.tag) === 'TabItem').map((c) => alpText(c.attrs['android:text'], ctx) || 'Tab');
      return `${open('tabs', `height:48px;display:flex;color:${th.sub};font-size:14px;border-bottom:1px solid ${th.surfaceVar};`)}${(items.length ? items : ['Tab 1', 'Tab 2', 'Tab 3']).map((x, i) => `<span style="flex:1;display:flex;align-items:center;justify-content:center;${i ? '' : `color:${th.primary};border-bottom:3px solid ${th.primary}`}">${andtEsc(x)}</span>`).join('')}</div>`;
    }
    case 'Chip':
      return `${open('chip', `${textStyle(14)}height:32px;display:inline-flex;align-items:center;padding:0 16px;border:1px solid ${th.outline};border-radius:8px;`)}${txt()}</div>`;
    case 'WebView': case 'MapView': case 'SurfaceView': case 'TextureView': case 'VideoView': case 'PreviewView': case 'ComposeView':
      return `${open('box', `border:1px dashed ${th.outline};display:flex;align-items:center;justify-content:center;color:${th.sub};min-height:48px;`)}${andtEsc(tag)}</div>`;
    case 'include': {
      const name = (n.attrs.layout || '').replace(/^@layout\//, '');
      const text = ctx.res.layoutText && ctx.res.layoutText[name];
      if (text && ctx.depth < 6) {
        const sub = alpParse(text);
        if (sub.root) { ctx.count--; ctx.depth++; const html = alpNode({ ...sub.root, attrs: { ...sub.root.attrs, ...Object.fromEntries(Object.entries(n.attrs).filter(([k]) => k.startsWith('android:layout_'))) }, line: n.line }, parent, ctx); ctx.depth--; return html; }
      }
      return `${open('box', `border:1px dashed ${th.outline};color:${th.sub};padding:8px;`)}&lt;include layout/${andtEsc(name)}&gt;</div>`;
    }
    case 'fragment': case 'FragmentContainerView': {
      const name = (A('name') || '').split('.').pop();
      return `${open('box', `border:1px dashed ${th.outline};color:${th.sub};display:flex;align-items:center;justify-content:center;min-height:48px;`)}${andtEsc(tag)}${name ? ` · ${andtEsc(name)}` : ''}</div>`;
    }
    default:
      return `${open('custom', `border:1px dashed ${th.outline};color:${th.sub};padding:6px;min-height:24px;`)}${andtEsc(tag)}${A('text') ? ` · ${txt()}` : ''}</div>`;
  }
}
// ConstraintLayout / RelativeLayout / FrameLayout: parent-only constraints place children in one shared grid cell
// (start, end, centered, top, bottom); constraints between siblings (below, toBottomOf...) fall back to a column in
// document order, still aligned by their start / end constraints
function alpStack(n, ctx, kids) {
  const cons = (c) => {
    const a = c.attrs;
    const P = (k) => a[`app:layout_constraint${k}`] === 'parent';
    const s = P('Start_toStartOf') || P('Left_toLeftOf') || a['android:layout_alignParentStart'] === 'true' || a['android:layout_alignParentLeft'] === 'true';
    const e = P('End_toEndOf') || P('Right_toRightOf') || a['android:layout_alignParentEnd'] === 'true' || a['android:layout_alignParentRight'] === 'true';
    const t = P('Top_toTopOf') || a['android:layout_alignParentTop'] === 'true';
    const b = P('Bottom_toBottomOf') || a['android:layout_alignParentBottom'] === 'true';
    const ch = a['android:layout_centerInParent'] === 'true' || a['android:layout_centerHorizontal'] === 'true';
    const cv = a['android:layout_centerInParent'] === 'true' || a['android:layout_centerVertical'] === 'true';
    return { h: (s && e) || ch ? 'center' : e ? 'flex-end' : s ? 'flex-start' : null, v: (t && b) || cv ? 'center' : b ? 'flex-end' : t ? 'flex-start' : null };
  };
  const sibling = n.children.some((c) => Object.entries(c.attrs).some(([k, v]) => (/^app:layout_constraint(Top_toBottomOf|Bottom_toTopOf|Top_toTopOf|Bottom_toBottomOf|Start_toEndOf|End_toStartOf|Baseline_toBaselineOf)$/.test(k) && v !== 'parent') || /^android:layout_(below|above|toEndOf|toStartOf|toRightOf|toLeftOf)$/.test(k)));
  for (const c of n.children) c.cons = cons(c);
  if (!sibling) return kids('stack');
  // a column: each child aligned horizontally by its own constraints
  ctx.depth++;
  const out = n.children.map((c) => {
    const hh = c.cons.h;
    const html = alpNode(c, 'col', ctx);
    return hh ? html.replace(/style="/, `style="align-self:${hh};`) : html;
  }).join('');
  ctx.depth--;
  return `<div class="alp-col" style="display:flex;flex-direction:column;align-items:flex-start;grid-area:1/1;min-width:0">${out}</div>`;
}

const ALP_DEVICES = { phone: { label: 'Pixel 8', w: 412, h: 915 }, small: { label: 'Small Phone', w: 360, h: 640 }, fold: { label: 'Foldable', w: 673, h: 841 }, tablet: { label: 'Tablet', w: 1280, h: 800 } };
const ALP = { device: load('alpDevice', 'phone'), dark: !!load('alpDark', false), zoom: null, timer: null };
const alpIsLayout = (tab) => !!(tab && /[\\/]res[\\/]layout[^\\/]*[\\/][^\\/]+\.xml$/i.test(tab.path));
const alpResDir = (tab) => tab.path.replace(/[\\/]layout[^\\/]*[\\/][^\\/]+$/, '');
async function alpRes(tab) {
  const dir = alpResDir(tab);
  if (!ANDT.res.has(dir)) ANDT.res.set(dir, await api.andt.resources(dir));
  return ANDT.res.get(dir);
}
function alpShow(tab) {
  tab.alpPreview = true;
  const body = spOpen('alp', tab, `Design: ${baseName(tab.path)}`);
  body.innerHTML = '';
  const devSel = h('select', { id: 'alpDevice', title: 'Device' }, ...Object.entries(ALP_DEVICES).map(([k, d]) => h('option', { value: k }, `${d.label} (${d.w}×${d.h})`)));
  devSel.value = ALP.device;
  body.append(
    h('div', { class: 'alp-bar' }, devSel,
      h('button', { id: 'alpTheme', title: 'Light / Dark (values-night)' }, ALP.dark ? '🌙' : '☀'),
      h('button', { id: 'alpZoomOut', title: 'Zoom out' }, '−'), h('button', { id: 'alpFit', title: 'Zoom to fit' }, '⤢'), h('button', { id: 'alpZoomIn', title: 'Zoom in' }, '＋'),
      h('span', { class: 'tb-spacer' }), h('span', { id: 'alpMsg', class: 'dlg-desc' })),
    h('div', { id: 'alpErr', class: 'alp-err hidden' }),
    h('div', { id: 'alpStage', class: 'alp-stage' }, h('div', { id: 'alpDev', class: 'alp-device' }, h('div', { class: 'alp-status' }), h('div', { id: 'alpScreen', class: 'alp-screen' }))));
  devSel.onchange = () => { ALP.device = devSel.value; store('alpDevice', ALP.device); ALP.zoom = null; alpRefresh(); };
  $('#alpTheme').onclick = () => { ALP.dark = !ALP.dark; store('alpDark', ALP.dark); $('#alpTheme').textContent = ALP.dark ? '🌙' : '☀'; alpRefresh(); };
  $('#alpZoomOut').onclick = () => { ALP.zoom = Math.max(0.2, (ALP.zoom || alpFitZoom()) - 0.1); alpRefresh(); };
  $('#alpZoomIn').onclick = () => { ALP.zoom = Math.min(2, (ALP.zoom || alpFitZoom()) + 0.1); alpRefresh(); };
  $('#alpFit').onclick = () => { ALP.zoom = null; alpRefresh(); };
  $('#alpScreen').onclick = (e) => {
    const el = e.target.closest('[data-line]');
    if (!el || !SP.tab) return;
    const line = +el.dataset.line;
    if (state.active !== SP.tab) activate(SP.tab);
    editor.revealLineInCenter(line);
    const col = (SP.tab.model.getLineContent(line).indexOf('<') + 1) || 1;
    editor.setSelection({ startLineNumber: line, startColumn: col, endLineNumber: line, endColumn: SP.tab.model.getLineMaxColumn(line) });
    editor.focus();
    alpSelect(line);
  };
  alpRefresh();
}
function alpFitZoom() {
  const d = ALP_DEVICES[ALP.device] || ALP_DEVICES.phone;
  const st = $('#alpStage');
  if (!st) return 1;
  return Math.max(0.2, Math.min(1, (st.clientWidth - 24) / d.w, (st.clientHeight - 24) / (d.h + 24)));
}
async function alpRefresh() {
  const tab = SP.owner === 'alp' ? SP.tab : null;
  if (!tab || !$('#alpScreen')) return;
  const res = await alpRes(tab);
  const d = ALP_DEVICES[ALP.device] || ALP_DEVICES.phone;
  const ctx = { res, dark: ALP.dark, theme: ALP.dark ? ALP_THEMES.dark : ALP_THEMES.light };
  const r = alpRender(tab.model.getValue(), ctx);
  const err = $('#alpErr');
  err.classList.toggle('hidden', !r.error);
  err.textContent = r.error ? `Render problem: ${r.error} (showing the last layout that rendered)` : '';
  const dev = $('#alpDev');
  dev.style.width = `${d.w}px`;
  dev.style.height = `${d.h + 24}px`;
  dev.style.zoom = ALP.zoom || alpFitZoom();
  dev.style.background = ctx.theme.bg;
  dev.style.color = ctx.theme.text;
  dev.firstChild.style.background = ctx.theme.bar;
  dev.firstChild.style.color = ctx.theme.text;
  dev.firstChild.textContent = '12:00';
  if (r.html != null) { $('#alpScreen').innerHTML = r.html; tab.alpLast = r.html; } else if (!$('#alpScreen').innerHTML && tab.alpLast) $('#alpScreen').innerHTML = tab.alpLast;
  $('#alpMsg').textContent = r.html != null ? `${r.count} view(s) · ${Math.round((ALP.zoom || alpFitZoom()) * 100)}%` : '';
  const pos = editor.getPosition();
  if (state.active === tab && pos) alpSelect(pos.lineNumber);
}
// the element whose tag starts at or before the cursor line
function alpSelect(line) {
  const els = $$('#alpScreen [data-line]');
  let best = null;
  for (const el of els) { const l = +el.dataset.line; if (l <= line && (!best || l >= +best.dataset.line)) best = el; }
  $$('#alpScreen .alp-sel').forEach((x) => x.classList.remove('alp-sel'));
  if (best) best.classList.add('alp-sel');
  return best;
}
function alpToggle(tab = state.active) {
  if (!alpIsLayout(tab)) return status('Layout preview: open a layout file (res/layout/*.xml) first');
  if (SP.owner === 'alp' && SP.tab === tab) { spClose(); return; }
  alpShow(tab);
}
const alpActivate = activate;
activate = function (tab) { // eslint-disable-line no-func-assign
  alpActivate(tab);
  if (alpIsLayout(tab) && tab.alpPreview !== false) alpShow(tab);
};
const alpSpOpen = spOpen;
spOpen = function (owner, tab, title) { // eslint-disable-line no-func-assign
  const body = alpSpOpen(owner, tab, title);
  body.classList.toggle('alp-body', owner === 'alp');
  return body;
};
const alpSpClose = spClose;
spClose = function () { // eslint-disable-line no-func-assign
  if (SP.owner === 'alp' && SP.tab) SP.tab.alpPreview = false;
  alpSpClose();
};
bus.on('tabOpened', (tab) => {
  if (!alpIsLayout(tab)) return;
  tab.model.onDidChangeContent(() => { if (SP.owner === 'alp' && SP.tab === tab) { clearTimeout(ALP.timer); ALP.timer = setTimeout(alpRefresh, 200); } });
});
api.on('fs:changed', ({ paths } = {}) => {
  for (const dir of [...ANDT.res.keys()]) if ((paths || []).some((p) => normPathKey(p).startsWith(normPathKey(dir)))) ANDT.res.delete(dir);
  if (SP.owner === 'alp' && (paths || []).some((p) => /[\\/]res[\\/]values/.test(p))) { clearTimeout(ALP.timer); ALP.timer = setTimeout(alpRefresh, 300); }
});
window.addEventListener('resize', () => { if (SP.owner === 'alp' && !ALP.zoom) alpRefresh(); });

// ================= Device Explorer =================
async function dexOpen() {
  if (!(await andtNeedProject())) return;
  if (!AND.devices.length) await andDevices();
  const e = andNeedDevice();
  if (e) return status(e);
  const D = ANDT.dev;
  const devName = () => { const d = AND.devices.find((x) => x.serial === AND.device); return d ? andDevName(d) : AND.device; };
  const body = h('div', { class: 'dex' },
    h('div', { class: 'dex-bar' },
      h('span', { class: 'dlg-desc', id: 'dexDevice' }, `📱 ${devName()}`),
      h('button', { id: 'dexUp', title: 'Up one folder' }, '⬆'),
      h('input', { id: 'dexPath', class: 'dlg-input', spellcheck: false }),
      h('button', { id: 'dexGo', title: 'Go' }, '→'),
      h('button', { id: 'dexReload', title: 'Synchronize' }, '⟳')),
    h('div', { class: 'dex-bar' },
      h('button', { id: 'dexOpenBtn', title: 'Open in the editor (a copy)' }, '📄 Open'),
      h('button', { id: 'dexSave', title: 'Save As... (adb pull)' }, '⬇ Save As...'),
      h('button', { id: 'dexUpload', title: 'Upload a file into this folder (adb push)' }, '⬆ Upload...'),
      h('button', { id: 'dexNewFolder', title: 'New Directory' }, '📁 New Folder'),
      h('button', { id: 'dexDelete', title: 'Delete' }, '🗑 Delete'),
      h('span', { class: 'tb-spacer' }),
      h('button', { id: 'dexAppData', title: 'The app\'s private folder (run-as)' }, '📦 App data')),
    h('div', { class: 'dex-scroll' }, h('table', { class: 'var-table dex-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Permissions'), h('th', {}, 'Date'), h('th', {}, 'Size'))), h('tbody', { id: 'dexBody' }))),
    h('div', { id: 'dexMsg', class: 'dlg-desc' }));
  const dlg = makeDialog({ title: 'Device Explorer', cls: 'dex-dlg', body, buttons: ['spacer', { label: 'Close', onClick: (close) => close() }] });
  const join = (dir, name) => `${dir.replace(/\/$/, '')}/${name}`;
  const go = async (dir) => {
    dir = (dir || '/').replace(/\/+$/, '') || '/';
    $('#dexPath').value = dir;
    $('#dexMsg').textContent = 'Loading...';
    const r = await api.andt.ls(state.root, AND.device, dir);
    if (r.error) { $('#dexMsg').textContent = r.error; return; }
    D.path = dir; D.sel = null; D.entries = r.entries;
    const tb = $('#dexBody');
    tb.innerHTML = '';
    for (const en of r.entries) {
      const tr = h('tr', { 'data-name': en.name, class: 'dex-row' },
        h('td', {}, `${en.dir ? '📁' : en.link ? '🔗' : '📄'} ${en.name}${en.link ? ` → ${en.target}` : ''}`), h('td', { class: 'dlg-desc' }, en.perms), h('td', { class: 'dlg-desc' }, en.date), h('td', { class: 'dlg-desc' }, en.dir ? '' : andSize(en.size)));
      tr.onclick = () => { D.sel = en; $$('#dexBody tr').forEach((x) => x.classList.toggle('sel', x === tr)); };
      tr.ondblclick = () => (en.dir ? go(join(dir, en.name)) : openSel(en));
      tb.appendChild(tr);
    }
    $('#dexMsg').textContent = `${r.entries.length} item(s) in ${dir}${r.asApp ? ' (read as the app: run-as)' : ''}${r.denied ? ' · permission denied (a debuggable app\'s own folder can be read through run-as)' : ''}`;
  };
  const openSel = async (en = D.sel) => {
    if (!en || en.dir) return status('Select a file first');
    const r = await api.andt.pull(state.root, AND.device, join(D.path, en.name));
    if (r.error) return status(r.error);
    if (/\.(db|sqlite3?)$/i.test(en.name)) { dlg.close(); await dbxRemember(r.local); showPanel('database'); return status(`${en.name}: a copy from the device`); }
    dlg.close();
    await openFile(r.local);
    status(`${en.name}: a copy from ${devName()} (${r.local})`);
  };
  $('#dexPath').onkeydown = (ev) => { if (ev.key === 'Enter') go($('#dexPath').value.trim()); };
  $('#dexGo').onclick = () => go($('#dexPath').value.trim());
  $('#dexUp').onclick = () => go(D.path.replace(/\/[^/]*$/, '') || '/');
  $('#dexReload').onclick = () => go(D.path);
  $('#dexOpenBtn').onclick = () => openSel();
  $('#dexSave').onclick = async () => {
    const en = D.sel;
    if (!en || en.dir) return status('Select a file first');
    const local = await api.saveAsDialog(`${state.root}${sep()}${en.name}`);
    if (!local) return;
    const r = await api.andt.pull(state.root, AND.device, join(D.path, en.name), local);
    status(r.error ? r.error : `Saved ${en.name} to ${local}`);
  };
  $('#dexUpload').onclick = async () => {
    const local = await api.openFileDialog();
    if (!local) return;
    const r = await api.andt.push(state.root, AND.device, local, D.path);
    status(r.error ? r.error : `Uploaded ${baseName(local)} to ${r.remote}`);
    go(D.path);
  };
  $('#dexNewFolder').onclick = async () => {
    const name = (await ask('New directory name', '') || '').trim();
    if (!name) return;
    const r = await api.andt.shell(state.root, AND.device, 'mkdir', ['-p', join(D.path, name)]);
    status(r.error ? r.error : `Created ${join(D.path, name)}`);
    go(D.path);
  };
  $('#dexDelete').onclick = async () => {
    const en = D.sel;
    if (!en) return status('Select a file or folder first');
    if (!confirm(`Delete ${join(D.path, en.name)} from the device?`)) return;
    const r = await api.andt.shell(state.root, AND.device, 'rm', [en.dir ? '-rf' : '-f', join(D.path, en.name)]);
    status(r.error ? r.error : `Deleted ${en.name}`);
    go(D.path);
  };
  $('#dexAppData').onclick = () => { const m = andMod(); if (m && m.packageName) go(`/data/data/${m.packageName}`); };
  await go(D.path || '/');
  return dlg;
}

// ================= Database Inspector =================
async function dbiOpen() {
  if (!(await andtNeedProject())) return;
  if (!AND.devices.length) await andDevices();
  const e = andNeedDevice();
  if (e) return status(e);
  const m = andMod();
  const pkg = m && m.packageName;
  if (!pkg) return status('The app module has no applicationId');
  const body = h('div', { class: 'dbi' },
    h('div', { class: 'dlg-desc' }, `The SQLite databases of ${pkg} on ${AND.device} (read with run-as: a debuggable build). Open copies one into the Database Explorer (with its write-ahead log); Push writes your changes back (stop the app first).`),
    h('table', { class: 'var-table dbi-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Database'), h('th', {}, 'Size'), h('th', {}, ''))), h('tbody', { id: 'dbiBody' })),
    h('div', { id: 'dbiMsg', class: 'dlg-desc' }));
  const dlg = makeDialog({ title: 'App Inspection · Database Inspector', cls: 'dbi-dlg', body, buttons: [{ label: '⟳ Refresh', id: 'dbiRefresh', onClick: () => list() }, 'spacer', { label: 'Close', onClick: (close) => close() }] });
  const list = async () => {
    $('#dbiMsg').textContent = 'Looking for databases...';
    const r = await api.andt.appDatabases(state.root, AND.device, pkg);
    const tb = $('#dbiBody');
    tb.innerHTML = '';
    if (r.error) { $('#dbiMsg').textContent = r.error; return; }
    for (const d of r.databases) {
      const key = `${AND.device}|${pkg}|${d.name}`;
      const pulled = [...ANDT.dbs.entries()].find(([, v]) => v.key === key);
      const tr = h('tr', { 'data-db': d.name }, h('td', {}, `🗄 ${d.name}${d.wal ? ' (WAL)' : ''}`), h('td', { class: 'dlg-desc' }, andSize(d.size)),
        h('td', {}, h('button', { class: 'dbi-open' }, 'Open'), ' ', h('button', { class: 'dbi-push', disabled: !pulled, title: 'Write the local copy back to the device' }, 'Push to device')));
      tr.querySelector('.dbi-open').onclick = async () => {
        const p = await api.andt.pullDb(state.root, AND.device, pkg, d.name);
        if (p.error) { $('#dbiMsg').textContent = p.error; return; }
        ANDT.dbs.set(normPathKey(p.local), { key, serial: AND.device, pkg, name: d.name, local: p.local });
        dlg.close();
        await dbxRemember(p.local);
        showPanel('database');
        status(`${d.name} from ${pkg}: a copy${p.wal ? ' (write-ahead log merged)' : ''} — App Inspection ▸ Push to device writes changes back`);
      };
      tr.querySelector('.dbi-push').onclick = async () => {
        const info = pulled && pulled[1];
        if (!info) return;
        const p = await api.andt.pushDb(state.root, info.serial, info.pkg, info.name, info.local);
        $('#dbiMsg').textContent = p.error ? p.error : `Pushed ${info.name} to ${info.pkg} on ${info.serial}`;
      };
      tb.appendChild(tr);
    }
    $('#dbiMsg').textContent = r.databases.length ? `${r.databases.length} database(s)` : `No databases in /data/data/${pkg}/databases yet (run the app first)`;
  };
  await list();
  return dlg;
}
// the Database Explorer names a pulled copy after the app
const andtDbxLabelBase = dbxLabel;
dbxLabel = function (c) { // eslint-disable-line no-func-assign
  const d = typeof c === 'string' && ANDT.dbs.get(normPathKey(c));
  return d ? `📱 ${d.name} — ${d.pkg} (${d.serial})` : andtDbxLabelBase(c);
};

// ================= wiring =================
const andtToolbarBase = andToolbar;
andToolbar = function () { // eslint-disable-line no-func-assign
  andtToolbarBase();
  const on = andIs();
  const tab = $('#grdTab');
  if (tab) tab.classList.toggle('hidden', !on);
  const panel = $('#side-gradle');
  if (!panel) return;
  if (!on && panel.classList.contains('active')) showSide('solution');
  if (on && ANDT.tasksRoot !== state.root) { ANDT.tasks = null; if (panel.classList.contains('active')) grdLoad(); }
};
Object.assign(commands, {
  androidGradle: async () => { if (!(await andtNeedProject())) return; grdPanel(); $('#grdTab').classList.remove('hidden'); showSide('gradle'); await grdLoad(); },
  androidInspectCode: () => andtInspect(),
  androidRunLint: () => andtRunLint(),
  androidTranslations: () => trdOpen(),
  androidLayoutPreview: () => alpToggle(),
  androidDeviceExplorer: () => dexOpen(),
  androidDatabaseInspector: () => dbiOpen()
});
bus.on('ready', () => {
  grdPanel();
  editor.onDidChangeCursorPosition((e) => { if (SP.owner === 'alp' && SP.tab && state.active === SP.tab && $('#alpScreen')) alpSelect(e.position.lineNumber); });
});
