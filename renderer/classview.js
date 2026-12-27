// Nova IDE - Class View (Phase 54), like Visual Studio's (View ▸ Class View, Ctrl+Shift+C): the projects, their
// namespaces and types (nested types under their parent, Base Types under each type) above, the selected type's
// members below; search, sort by name / by kind / by access, double-click goes to the declaration.
'use strict';

const CV = { data: new Map(), open: new Set(), sel: null, sort: load('cvSort', 'kind'), loading: null };
const CV_ICON = { namespace: ['{}', 'ns'], class: ['C', 'class'], struct: ['S', 'struct'], interface: ['I', 'iface'], enum: ['E', 'enum'], record: ['R', 'class'], 'record struct': ['R', 'struct'], delegate: ['D', 'deleg'], method: ['M', 'method'], ctor: ['M', 'method'], destructor: ['M', 'method'], operator: ['O', 'method'], property: ['P', 'prop'], indexer: ['P', 'prop'], field: ['F', 'field'], const: ['K', 'const'], event: ['⚡', 'event'], 'enum-member': ['e', 'const'], project: ['▣', 'proj'], bases: ['⇡', 'ns'] };
const CV_KIND_ORDER = ['ctor', 'destructor', 'method', 'operator', 'property', 'indexer', 'event', 'field', 'const', 'enum-member'];
const CV_ACCESS_ORDER = ['public', 'protected internal', 'protected', 'internal', 'private protected', 'private'];
const cvIcon = (kind, access) => { const [t, c] = CV_ICON[kind] || ['•', 'ns']; return h('span', { class: `cv-ic cv-${c}${access && access !== 'public' ? ' cv-dim' : ''}`, title: access || kind }, t); };
const cvProjects = () => { const list = projects().filter((p) => /\.csproj$/i.test(p.path) && !p.unloaded); if (!list.length && state.project && state.project.startup && /\.csproj$/i.test(state.project.startup)) list.push({ path: state.project.startup, name: baseName(state.project.startup).replace(/\.csproj$/i, '') }); return list; };

function cvPanel() {
  if ($('#side-classview')) return;
  const btn = h('button', { 'data-side': 'classview', class: 'hidden', id: 'cvTab' }, 'Class View');
  const gradle = $('#grdTab');
  $('#sideTabs').insertBefore(btn, gradle || null);
  btn.addEventListener('click', () => { showSide('classview'); cvLoad(); });
  const panel = h('div', { id: 'side-classview', class: 'side-panel cv-panel' },
    h('div', { class: 'dg-head' }, h('span', { class: 'dg-title' }, 'Class View'), h('span', { class: 'tb-spacer' }),
      h('select', { id: 'cvSort', title: 'Sort members' }, h('option', { value: 'kind' }, 'Group by member type'), h('option', { value: 'name' }, 'Sort alphabetically'), h('option', { value: 'access' }, 'Sort by access')),
      h('button', { id: 'cvReload', title: 'Refresh' }, '⟳')),
    h('div', { class: 'grd-bar' }, h('input', { id: 'cvSearch', class: 'dlg-input', placeholder: 'Search types and members (Enter)', spellcheck: false })),
    h('div', { id: 'cvMsg', class: 'dlg-desc grd-msg' }),
    h('div', { id: 'cvTree', class: 'cv-tree grd-tree' }),
    h('div', { class: 'cv-split' }),
    h('div', { id: 'cvMembers', class: 'cv-members grd-tree' }));
  $('#explorer').appendChild(panel);
  $('#cvSort').value = CV.sort;
  $('#cvSort').onchange = (e) => { CV.sort = e.target.value; store('cvSort', CV.sort); cvRenderMembers(); };
  $('#cvReload').onclick = () => cvLoad(true);
  $('#cvSearch').oninput = () => { clearTimeout(CV.t); CV.t = setTimeout(cvRender, 150); };
  $('#cvSearch').onkeydown = (e) => { if (e.key === 'Enter') cvRender(); if (e.key === 'Escape') { e.target.value = ''; cvRender(); } };
}
async function cvLoad(force, only) {
  const list = cvProjects();
  if (!list.length) { $('#cvMsg').textContent = 'Open a C# project or solution'; $('#cvTree').innerHTML = ''; $('#cvMembers').innerHTML = ''; return; }
  $('#cvMsg').textContent = 'Reading the projects...';
  const want = only ? list.filter((p) => samePath(p.path, only)) : list;
  CV.loading = Promise.all(want.filter((p) => force || only || !CV.data.has(normPathKey(p.path))).map(async (p) => CV.data.set(normPathKey(p.path), { ...(await api.classview.project(p.path)), name: p.name })));
  await CV.loading;
  for (const k of [...CV.data.keys()]) if (!list.some((p) => normPathKey(p.path) === k)) CV.data.delete(k);
  if (!CV.open.size) for (const p of list) CV.open.add(`p:${normPathKey(p.path)}`);
  const types = [...CV.data.values()].reduce((n, d) => n + d.types.length, 0);
  $('#cvMsg').textContent = `${list.length} project(s) · ${types} type(s)`;
  cvRender();
}
function cvRow(depth, icon, label, attrs = {}, extra = '') {
  const r = h('div', { class: 'grd-row cv-row', style: `padding-left:${4 + depth * 14}px`, ...attrs });
  if (icon) r.append(icon);
  r.append(h('span', { class: 'cv-label' }, label));
  if (extra) r.append(h('span', { class: 'cv-extra' }, extra));
  return r;
}
function cvToggle(key) { if (CV.open.has(key)) CV.open.delete(key); else CV.open.add(key); cvRender(); }
const cvTypeLabel = (t) => `${t.name}${t.generic || ''}`;
function cvRender() {
  const host = $('#cvTree');
  if (!host) return;
  host.innerHTML = '';
  const q = ($('#cvSearch').value || '').trim().toLowerCase();
  for (const p of cvProjects()) {
    const d = CV.data.get(normPathKey(p.path));
    if (!d) continue;
    const pk = `p:${normPathKey(p.path)}`;
    const match = (t) => !q || t.name.toLowerCase().includes(q) || t.members.some((m) => m.name.toLowerCase().includes(q));
    const types = d.types.filter(match);
    if (q && !types.length) continue;
    const open = q || CV.open.has(pk);
    const pr = cvRow(0, cvIcon('project'), `${open ? '▾' : '▸'} ${p.name}`, { 'data-project': p.path });
    pr.onclick = () => cvToggle(pk);
    host.appendChild(pr);
    if (!open) continue;
    const byNs = new Map();
    for (const t of types.filter((x) => !x.parent || (q && !types.some((y) => y.fullName === x.parent)))) { const ns = t.namespace || '-'; if (!byNs.has(ns)) byNs.set(ns, []); byNs.get(ns).push(t); }
    const typeRows = (t, depth) => {
      const tk = `t:${t.fullName}`;
      const kids = d.types.filter((x) => x.parent === t.fullName && match(x));
      const hasKids = kids.length || t.bases.length;
      const topen = CV.open.has(tk);
      const r = cvRow(depth, cvIcon(t.kind, t.access), cvTypeLabel(t), { 'data-type': t.fullName, title: `${t.access} ${t.kind} ${t.fullName.replace(/`\d+$/, '')}${t.locations.length > 1 ? ` (partial: ${t.locations.length} files)` : ''}` });
      const arrow = h('span', { class: 'cv-arrow' }, hasKids ? (topen ? '▾' : '▸') : '');
      arrow.onclick = (e) => { e.stopPropagation(); if (hasKids) cvToggle(tk); };
      r.prepend(arrow);
      if (CV.sel && CV.sel.fullName === t.fullName && CV.sel.project === p.path) r.classList.add('sel');
      r.onclick = () => { CV.sel = { ...t, project: p.path }; $$('#cvTree .sel').forEach((x) => x.classList.remove('sel')); r.classList.add('sel'); cvRenderMembers(); };
      r.ondblclick = () => cvGo(t.locations[0].file, t.locations[0].line);
      host.appendChild(r);
      if (!topen) return;
      if (t.bases.length) {
        const bk = `b:${t.fullName}`;
        const bopen = CV.open.has(bk);
        const br = cvRow(depth + 1, cvIcon('bases'), `${bopen ? '▾' : '▸'} Base Types`, { 'data-bases': t.fullName });
        br.onclick = () => cvToggle(bk);
        host.appendChild(br);
        if (bopen) for (const b of t.bases) {
          const target = d.types.find((x) => x.name === b.replace(/<.*$/, '') && x.fullName !== t.fullName);
          const row = cvRow(depth + 2, cvIcon(target ? target.kind : /^I[A-Z]/.test(b) ? 'interface' : 'class'), b, { 'data-base': b, title: target ? target.fullName : `${b} (outside this project)` });
          if (target) row.ondblclick = () => cvGo(target.locations[0].file, target.locations[0].line);
          host.appendChild(row);
        }
      }
      for (const k of kids.sort((a, b) => a.name.localeCompare(b.name))) typeRows(k, depth + 1);
    };
    for (const ns of [...byNs.keys()].sort()) {
      const nk = `n:${p.path}:${ns}`;
      const nopen = q || !CV.open.has(`c${nk}`);
      const nr = cvRow(1, cvIcon('namespace'), `${nopen ? '▾' : '▸'} ${ns === '-' ? '(global namespace)' : ns}`, { 'data-namespace': ns });
      nr.onclick = () => cvToggle(`c${nk}`);
      host.appendChild(nr);
      if (nopen) for (const t of byNs.get(ns).sort((a, b) => a.name.localeCompare(b.name))) typeRows(t, 2);
    }
  }
  if (!host.children.length) host.appendChild(h('div', { class: 'dlg-desc grd-msg' }, q ? 'Nothing matches' : 'No types'));
  cvRenderMembers();
}
function cvRenderMembers() {
  const host = $('#cvMembers');
  if (!host) return;
  host.innerHTML = '';
  const t = CV.sel && (CV.data.get(normPathKey(CV.sel.project)) || { types: [] }).types.find((x) => x.fullName === CV.sel.fullName);
  if (!t) { host.appendChild(h('div', { class: 'dlg-desc grd-msg' }, 'Select a type to see its members')); return; }
  const q = ($('#cvSearch').value || '').trim().toLowerCase();
  let ms = t.members.filter((m) => !q || t.name.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
  const byName = (a, b) => a.name.localeCompare(b.name) || a.signature.localeCompare(b.signature);
  if (CV.sort === 'name') ms = ms.sort(byName);
  else if (CV.sort === 'access') ms = ms.sort((a, b) => CV_ACCESS_ORDER.indexOf(a.access) - CV_ACCESS_ORDER.indexOf(b.access) || byName(a, b));
  else ms = ms.sort((a, b) => CV_KIND_ORDER.indexOf(a.kind) - CV_KIND_ORDER.indexOf(b.kind) || byName(a, b));
  if (t.kind === 'delegate' && t.signature) host.appendChild(cvRow(0, cvIcon('delegate'), t.signature));
  for (const m of ms) {
    const r = cvRow(0, cvIcon(m.kind, m.access), m.signature, { 'data-member': m.name, 'data-kind': m.kind, title: `${m.access}${m.static ? ' static' : ''} ${m.kind} — ${baseName(m.file || '')}:${m.line}` });
    r.onclick = () => { $$('#cvMembers .sel').forEach((x) => x.classList.remove('sel')); r.classList.add('sel'); };
    r.ondblclick = () => cvGo(m.file || t.locations[0].file, m.line);
    host.appendChild(r);
  }
  if (!ms.length) host.appendChild(h('div', { class: 'dlg-desc grd-msg' }, 'No members'));
}
async function cvGo(file, line) {
  await openFile(file, line);
  if (editor && line) { editor.revealLineInCenter(line); editor.setPosition({ lineNumber: line, column: 1 }); editor.focus(); }
}
function cvShowTab() {
  if (!$('#side-classview') && $('#sideTabs') && $('#explorer')) cvPanel();
  const on = cvProjects().length > 0;
  const tab = $('#cvTab');
  if (tab) tab.classList.toggle('hidden', !on);
  if (!on && $('#side-classview') && $('#side-classview').classList.contains('active')) showSide('solution');
}
bus.on('ready', () => { cvPanel(); cvShowTab(); });
bus.on('solution', () => { CV.data.clear(); CV.sel = null; cvShowTab(); if ($('#side-classview') && $('#side-classview').classList.contains('active')) cvLoad(); });
bus.on('saved', (tab) => {
  if (!tab || !/\.cs$/i.test(tab.path) || !$('#side-classview') || !$('#side-classview').classList.contains('active')) return;
  const p = cvProjects().filter((x) => normPathKey(tab.path).startsWith(normPathKey(dirName(x.path)))).sort((a, b) => b.path.length - a.path.length)[0];
  if (p) cvLoad(false, p.path);
});
commands.classView = async () => { cvPanel(); cvShowTab(); if (!cvProjects().length) return status('Class View: open a C# project or solution'); $('#cvTab').classList.remove('hidden'); showSide('classview'); await cvLoad(); $('#cvSearch').focus(); };
