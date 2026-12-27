// Nova IDE - Visual Studio's launch profiles UI (Debug > <Project> Debug Properties): create, duplicate, rename and
// delete the profiles of Properties/launchSettings.json, and edit their arguments, working directory, environment
// variables, app URL, browser and Hot Reload; other keys of the file and of each profile are kept.
'use strict';

const LE = { file: null, json: null, current: null };
const LE_SCHEMA = 'https://json.schemastore.org/launchsettings.json';

// launchSettings.json as Visual Studio writes it: two-space JSON, the file's line endings
function leSerialize(json, eol = '\n') { return `${JSON.stringify(json, null, 2).replace(/\n/g, eol)}${eol}`; }
// "Api", "Api 2", "Api 3"...
function leNewName(names, base) {
  if (!names.includes(base)) return base;
  for (let i = 2; ; i++) if (!names.includes(`${base} ${i}`)) return `${base} ${i}`;
}
// a new profile like Visual Studio's "Project" template (URLs taken from an existing web profile)
function leNewProfile(json, projName) {
  const web = Object.values(json.profiles || {}).find((p) => p && p.applicationUrl);
  const p = { commandName: 'Project' };
  if (web) { p.launchBrowser = !!web.launchBrowser; p.applicationUrl = web.applicationUrl; }
  p.environmentVariables = { [web ? 'ASPNETCORE_ENVIRONMENT' : 'DOTNET_ENVIRONMENT']: 'Development' };
  return p;
}
// renames a key of an object without moving it (profile order matters: Visual Studio lists them in file order)
function leRenameKey(obj, from, to) {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k === from ? to : k, v]));
}

async function leLoad(csproj) {
  const file = `${dirName(csproj)}${sep()}Properties${sep()}launchSettings.json`;
  let text = null;
  try { text = await api.readFile(file); } catch { /* no file yet */ }
  let json;
  try { json = text ? lpParse(text) : { $schema: LE_SCHEMA, profiles: {} }; } catch (e) { return { error: `launchSettings.json could not be read: ${e.message}` }; }
  if (!json.profiles || typeof json.profiles !== 'object') json.profiles = {};
  // comments outside strings (JSON.parse after lpParse drops them; saving can't keep them)
  const hadComments = !!text && /\/\/|\/\*/.test(text.replace(/"(?:[^"\\]|\\.)*"/g, '""'));
  return { file, json, eol: text && text.includes('\r\n') ? '\r\n' : '\n', exists: !!text, hadComments };
}

commands.launchProfilesEditor = async (projPath) => {
  const proj = projPath || (SOL && SOL.selectedProject && /proj$/i.test(SOL.selectedProject) ? SOL.selectedProject : null) || (state.project && state.project.startup);
  if (!proj || !/\.\w+proj$/i.test(proj)) return status('Launch profiles belong to a .NET project: select one or set a startup project');
  const r = await leLoad(proj);
  if (r.error) { log(`${r.error}\n`, 'stderr'); status(r.error); return; }
  const { file, json, eol } = r;
  const projName = baseName(proj).replace(/\.\w+proj$/i, '');
  LE.file = file; LE.json = json;
  let names = () => Object.keys(json.profiles);
  if (!names().length) json.profiles[projName] = leNewProfile(json, projName);
  LE.current = names().includes(lpChosenName(proj)) ? lpChosenName(proj) : names()[0];

  const list = h('div', { class: 'le-list' });
  const form = h('div', { class: 'le-form' });
  const msg = h('div', { class: 'dlg-desc le-msg' }, r.hadComments ? 'The comments in launchSettings.json are not kept when it is saved (as in Visual Studio).' : '');
  const tools = h('div', { class: 'le-tools' });
  const btn = (label, cls, fn, title) => { const b = h('button', { class: cls, title: title || label }, label); b.onclick = fn; return b; };
  tools.append(
    btn('New', 'le-new', () => { const n = leNewName(names(), projName); json.profiles[n] = leNewProfile(json, projName); LE.current = n; render(); }, 'New profile'),
    btn('Duplicate', 'le-dup', () => { const n = leNewName(names(), `${LE.current} (copy)`.replace(/ \(copy\)$/, ' copy')); json.profiles[n] = JSON.parse(JSON.stringify(json.profiles[LE.current])); LE.current = n; render(); }),
    btn('Rename', 'le-ren', () => renameInline()),
    btn('Delete', 'le-del', () => {
      if (names().length <= 1) { msg.textContent = 'Keep at least one profile'; return; }
      const i = names().indexOf(LE.current);
      delete json.profiles[LE.current];
      LE.current = names()[Math.max(0, i - 1)];
      render();
    })
  );
  const renameInline = () => {
    const row = list.querySelector('.le-item.active');
    if (!row) return;
    const input = h('input', { type: 'text', class: 'le-ren-input', value: LE.current, spellcheck: false });
    row.replaceChildren(input);
    focusIfIdle(input);
    const done = (ok) => {
      const to = input.value.trim();
      if (ok && to && to !== LE.current) {
        if (names().includes(to)) { msg.textContent = `A profile named "${to}" already exists`; render(); return; }
        json.profiles = leRenameKey(json.profiles, LE.current, to);
        LE.current = to;
      }
      render();
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); done(true); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); } };
    input.onblur = () => done(true);
  };

  const field = (label, input, cls = '') => h('label', { class: `pp-row ${cls}` }, h('span', {}, label), input);
  const render = () => {
    list.innerHTML = '';
    for (const n of names()) {
      const p = json.profiles[n] || {};
      const item = h('div', { class: `le-item${n === LE.current ? ' active' : ''}` }, h('span', {}, n), h('span', { class: 'dlg-desc' }, ` ${p.commandName || 'Project'}`));
      item.dataset.name = n;
      item.onclick = () => { LE.current = n; render(); };
      item.ondblclick = () => { LE.current = n; render(); renameInline(); };
      list.append(item);
    }
    const p = json.profiles[LE.current];
    form.innerHTML = '';
    if (!p) return;
    const text = (key, placeholder = '') => {
      const i = h('input', { type: 'text', spellcheck: false, placeholder });
      i.value = p[key] == null ? '' : String(p[key]);
      i.dataset.key = key;
      i.oninput = () => { if (i.value === '') delete p[key]; else p[key] = i.value; };
      return i;
    };
    const cmd = h('select', { class: 'le-command' }, h('option', { value: 'Project' }, 'Project'), h('option', { value: 'Executable' }, 'Executable'), h('option', { value: 'WSL2' }, 'WSL'));
    if (p.commandName && !['Project', 'Executable', 'WSL2'].includes(p.commandName)) cmd.append(h('option', { value: p.commandName }, `${p.commandName}${p.commandName === 'Docker' ? ' (container)' : ' (not started by Nova)'}`));
    cmd.value = p.commandName || 'Project';
    cmd.onchange = () => { p.commandName = cmd.value; render(); };
    form.append(field('Launch', cmd));
    if (p.commandName === 'Executable') {
      const exe = text('executablePath', 'e.g. dotnet, $(TargetDir)Host.exe or C:\\Tools\\host.exe');
      exe.classList.add('le-exe');
      const browse = h('button', { class: 'le-exe-browse' }, 'Browse...');
      browse.onclick = async () => { const f = await api.openFileDialog(); if (f) { exe.value = f; p.executablePath = f; } };
      form.append(field('Executable', h('span', { class: 'le-exe-row' }, exe, browse)));
    }
    if (p.commandName === 'WSL2') {
      const d = h('select', { class: 'le-distro' }, h('option', { value: '' }, '(the default distribution)'));
      if (p.distributionName) d.append(h('option', { value: p.distributionName }, p.distributionName));
      d.value = p.distributionName || '';
      d.onchange = () => { if (d.value) p.distributionName = d.value; else delete p.distributionName; };
      api.wsl.distros().then((r) => { for (const x of r.distros || []) if (![...d.options].some((o) => o.value === x.name)) d.append(h('option', { value: x.name }, `${x.name}${x.default ? ' (default)' : ''} · WSL ${x.version}`)); d.value = p.distributionName || ''; d.title = r.error || ''; }).catch(() => {});
      form.append(field('WSL distribution', d));
    }
    form.append(field('Command line arguments', text('commandLineArgs', 'e.g. --port 5000 "with spaces"')));
    form.append(field('Working directory', text('workingDirectory', 'the project folder ($(ProjectDir))')));
    // environment variables: a name / value table
    const envBox = h('div', { class: 'le-env' });
    const env = p.environmentVariables || {};
    const rows = Object.entries(env);
    const writeEnv = () => {
      const out = {};
      for (const tr of envBox.querySelectorAll('.le-env-row')) {
        const k = tr.querySelector('.le-env-name').value.trim();
        if (k) out[k] = tr.querySelector('.le-env-value').value;
      }
      if (Object.keys(out).length) p.environmentVariables = out; else delete p.environmentVariables;
    };
    const addRow = (k = '', v = '') => {
      const name = h('input', { type: 'text', class: 'le-env-name', placeholder: 'Name', spellcheck: false, value: k });
      const value = h('input', { type: 'text', class: 'le-env-value', placeholder: 'Value', spellcheck: false, value: v });
      const del = h('button', { class: 'le-env-del', title: 'Remove' }, '✕');
      const row = h('div', { class: 'le-env-row' }, name, value, del);
      name.oninput = writeEnv; value.oninput = writeEnv;
      del.onclick = () => { row.remove(); writeEnv(); };
      envBox.insertBefore(row, add);
      return row;
    };
    const add = h('button', { class: 'le-env-add' }, '+ Add');
    envBox.append(add);
    add.onclick = () => { const row = addRow(); focusIfIdle(row.querySelector('.le-env-name')); };
    rows.forEach(([k, v]) => addRow(k, String(v)));
    form.append(field('Environment variables', envBox, 'le-env-field'));
    if (['Project', 'WSL2'].includes(p.commandName || 'Project')) form.append(field('App URL', text('applicationUrl', 'https://localhost:7001;http://localhost:5001')));
    const lb = h('input', { type: 'checkbox', class: 'le-browser', checked: !!p.launchBrowser });
    lb.onchange = () => { if (lb.checked) p.launchBrowser = true; else delete p.launchBrowser; };
    form.append(field('Launch browser', lb, 'pp-bool'));
    form.append(field('URL', text('launchUrl', 'relative to the app URL, e.g. swagger')));
    const hr = h('input', { type: 'checkbox', class: 'le-hotreload', checked: p.hotReloadEnabled !== false });
    hr.onchange = () => { if (hr.checked) delete p.hotReloadEnabled; else p.hotReloadEnabled = false; };
    form.append(field('Enable Hot Reload', hr, 'pp-bool'));
    const use = h('button', { class: 'le-use' }, lpChosenName(proj) === LE.current ? '● Used for F5 / Ctrl+F5' : 'Use for F5 / Ctrl+F5');
    use.onclick = () => { try { localStorage.setItem(lpKey(proj), LE.current); } catch { /* */ } lpRender(); render(); };
    form.append(h('div', { class: 'le-use-row' }, use));
  };
  render();
  makeDialog({
    title: `${projName} - Launch Profiles`, cls: 'dlg-wide le-dlg',
    body: h('div', { class: 'le-body' }, h('div', { class: 'le-left' }, tools, list), form, msg),
    buttons: [h('span', { class: 'dlg-desc' }, `Properties${sep()}launchSettings.json`), 'spacer', { label: 'Save', primary: true, id: 'leSave', onClick: async (close) => {
      const bad = names().find((n) => !n.trim());
      if (bad != null) { msg.textContent = 'A profile needs a name'; return; }
      if (!json.$schema) json.$schema = LE_SCHEMA;
      // $schema first, as Visual Studio writes it
      const ordered = { $schema: json.$schema, ...json };
      await api.writeFile(file, leSerialize(ordered, eol));
      close();
      if (!names().includes(lpChosenName(proj))) { try { localStorage.removeItem(lpKey(proj)); } catch { /* */ } }
      lpRender();
      status(`Saved ${names().length} launch profile${names().length === 1 ? '' : 's'} to ${baseName(dirName(dirName(file)))}${sep()}Properties${sep()}launchSettings.json`);
    } }, { label: 'Cancel', onClick: (close) => close() }]
  });
};

// Debug > Launch Profile... popup: "Manage Launch Profiles..." too
const leOrigPick = lpPick;
lpPick = async function (anchor) { // eslint-disable-line no-func-assign
  await leOrigPick(anchor);
  const menu = $('#ctxMenu');
  if (menu && !menu.classList.contains('hidden')) {
    const d = document.createElement('div');
    d.textContent = 'Manage Launch Profiles...';
    d.onclick = () => { menu.classList.add('hidden'); commands.launchProfilesEditor(); };
    menu.appendChild(d);
  } else if (state.project && state.project.startup) commands.launchProfilesEditor(); // no profiles yet: create the first
};

window.LE = LE;
