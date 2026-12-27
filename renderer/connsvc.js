// Nova IDE - Connected Services (Phase 54), like Visual Studio's (a project's context menu ▸ Connected Services):
// the project's service dependencies with their connection strings, and Add: SQL Server, PostgreSQL, MySQL, SQLite,
// MongoDB, Redis, Azure Storage (Azurite), RabbitMQ — the NuGet package, the connection string in user secrets or
// appsettings.json, Properties/serviceDependencies(.local).json, Test Connection, and a local Docker container.
'use strict';

const CSV = { catalog: null };
const csvMask = (cs) => String(cs || '').replace(/((?:password|pwd)\s*=\s*)[^;,]*/gi, '$1••••').replace(/(\/\/[^:/@]*:)[^@]*@/, '$1••••@');
const csvPassword = () => `Nova_${Math.random().toString(36).slice(2, 10)}${Math.floor(Math.random() * 90 + 10)}!`;

async function csvReloadTab(file) {
  const t = state.tabs.find((x) => samePath(x.path, file));
  if (!t || isDirty(t)) return;
  const text = await api.readFile(file).catch(() => null);
  if (text != null && text !== t.model.getValue()) { t.model.setValue(text); t.saved = t.model.getAlternativeVersionId(); t.diskVersion = text; }
}
async function csvOpen(projPath) {
  const p = (projPath && projectByPath(projPath)) || projectByPath(SOL.selectedProject || '') || projects().find((x) => /\.csproj$/i.test(x.path)) || (state.project && state.project.startup ? { path: state.project.startup, name: baseName(state.project.startup).replace(/\.\w+proj$/i, '') } : null);
  if (!p || !/\.(cs|vb|fs)proj$/i.test(p.path)) return status('Connected Services: select a .NET project first');
  const open = state.tabs.find((t) => samePath(t.path, p.path));
  if (open && isDirty(open)) return status(`Save or close ${baseName(p.path)} first`);
  CSV.catalog = CSV.catalog || await api.connsvc.catalog();
  const projName = p.name || baseName(p.path).replace(/\.\w+proj$/i, '');
  const body = h('div', { class: 'csv' },
    h('div', { class: 'csv-head' }, h('b', {}, 'Service Dependencies'), h('span', { class: 'tb-spacer' }), h('button', { id: 'csvAdd', class: 'primary' }, '＋ Add a service dependency')),
    h('table', { class: 'var-table csv-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Service'), h('th', {}, 'Connection'), h('th', {}, 'Stored in'), h('th', {}, 'Connection string'), h('th', {}, ''))), h('tbody', { id: 'csvBody' })),
    h('div', { id: 'csvForm', class: 'csv-form hidden' }),
    h('div', { id: 'csvMsg', class: 'dlg-desc' }));
  const dlg = makeDialog({ title: `Connected Services — ${projName}`, cls: 'csv-dlg', body, buttons: [h('span', { class: 'dlg-desc' }, baseName(p.path)), 'spacer', { label: 'Close', onClick: (close) => close() }] });
  const msg = (t, bad) => { $('#csvMsg').textContent = t; $('#csvMsg').classList.toggle('csv-bad', !!bad); };
  const render = async () => {
    const list = await api.connsvc.list(p.path);
    const tb = $('#csvBody');
    tb.innerHTML = '';
    for (const d of list) {
      const tr = h('tr', { 'data-id': d.id },
        h('td', {}, `${d.label}${d.local && /container/.test(d.local) ? ' (container)' : ''}`),
        h('td', { class: 'csv-mono' }, d.connectionId),
        h('td', {}, d.store === 'secrets' ? 'secrets.json' : d.store === 'appsettings' ? 'appsettings.json' : '—'),
        h('td', { class: 'csv-mono', title: 'Passwords hidden' }, csvMask(d.connection) || '(not set)'),
        h('td', { class: 'csv-actions' }, h('button', { class: 'csv-test' }, 'Test'), ' ', h('button', { class: 'csv-remove' }, 'Remove')));
      tr.querySelector('.csv-test').onclick = async () => { msg(`Testing ${d.connectionId}...`); const r = await api.connsvc.test(p.path, d.type, d.connection); msg(r.ok ? `✓ ${d.connectionId}: ${r.server}` : `✗ ${d.connectionId}: ${r.error}`, !r.ok); };
      tr.querySelector('.csv-remove').onclick = async () => {
        if (!confirm(`Remove the ${d.label} dependency (${d.connectionId}) and its connection string? The NuGet package stays.`)) return;
        const r = await api.connsvc.remove(p.path, d.id);
        msg(r.error ? r.error : `Removed ${d.label}`, !!r.error);
        await render();
      };
      tb.appendChild(tr);
    }
    if (!list.length) tb.appendChild(h('tr', {}, h('td', { colspan: 5, class: 'dlg-desc' }, 'No service dependencies yet: ＋ Add a service dependency')));
    return list;
  };
  const form = () => {
    const f = $('#csvForm');
    f.classList.remove('hidden');
    f.innerHTML = '';
    const svc = h('select', { id: 'csvType' }, ...Object.entries(CSV.catalog).map(([k, v]) => h('option', { value: k }, v.label)));
    const name = h('input', { id: 'csvName', class: 'dlg-input', spellcheck: false });
    const cs = h('input', { id: 'csvConn', class: 'dlg-input csv-mono', spellcheck: false });
    const store = h('select', { id: 'csvStore' }, h('option', { value: 'secrets' }, 'User secrets (secrets.json, not in source control)'), h('option', { value: 'appsettings' }, 'appsettings.json'));
    const pkg = h('input', { type: 'checkbox', id: 'csvPkg', checked: true });
    const pkgLabel = h('span', { id: 'csvPkgLabel' });
    const cont = h('input', { type: 'checkbox', id: 'csvContainer' });
    const contLabel = h('span', { id: 'csvContLabel' });
    const usage = h('div', { id: 'csvUsage', class: 'csv-usage dlg-desc' });
    let pw = csvPassword();
    const fillDefaults = () => {
      const c = CSV.catalog[svc.value];
      name.value = c.name;
      cs.value = c.local.replace(/\{db\}/g, projName.replace(/[^\w]/g, '')).replace(/\{password\}/g, pw);
      pkgLabel.textContent = c.package ? ` Add the NuGet package ${c.package}` : ' (no package)';
      pkg.disabled = !c.package;
      cont.disabled = !c.container;
      cont.checked = false;
      contLabel.textContent = c.container ? ` Start a local container (${c.image}) for it now` : ' (no container needed)';
    };
    svc.onchange = () => { pw = csvPassword(); fillDefaults(); };
    fillDefaults();
    const row = (label, el) => h('label', { class: 'csv-row' }, h('span', { class: 'csv-l' }, label), el);
    const test = h('button', { id: 'csvTest' }, 'Test Connection');
    const finish = h('button', { id: 'csvFinish', class: 'primary' }, 'Finish');
    const cancel = h('button', { id: 'csvCancel' }, 'Cancel');
    f.append(h('div', { class: 'csv-form-title' }, 'Add a service dependency'), row('Service', svc), row('Connection string name', name), row('Connection string', cs), row('Save it in', store),
      h('label', { class: 'csv-check' }, pkg, pkgLabel), h('label', { class: 'csv-check' }, cont, contLabel), usage, h('div', { class: 'csv-btns' }, test, h('span', { class: 'tb-spacer' }), cancel, finish));
    test.onclick = async () => { msg('Testing...'); const r = await api.connsvc.test(p.path, svc.value, cs.value); msg(r.ok ? `✓ ${r.server}` : `✗ ${r.error}`, !r.ok); };
    cancel.onclick = () => { f.classList.add('hidden'); };
    finish.onclick = async () => {
      finish.disabled = true;
      let containerName = null;
      if (cont.checked) {
        containerName = `${projName.toLowerCase().replace(/[^a-z0-9]/g, '')}-${svc.value}`;
        const args = await api.connsvc.containerArgs(svc.value, containerName, { password: pw, db: projName.replace(/[^\w]/g, '') });
        const docker = state.settings.dockerPath || 'docker';
        log(`> ${docker} ${args.join(' ').replace(pw, '••••')}\n`, 'info');
        const r = await api.capture(`${quote(docker)} ${args.map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(' ')}`, dirName(p.path));
        if (!r.ok) { msg(`✗ The container did not start: ${(r.stderr || r.stdout).trim().split('\n').pop()}`, true); finish.disabled = false; return; }
        log(`Started the container ${containerName}\n`, 'info');
      }
      const r = await api.connsvc.add(p.path, { type: svc.value, name: name.value, connection: cs.value, store: store.value, addPackage: pkg.checked, container: cont.checked, containerName });
      finish.disabled = false;
      if (r.error) return msg(r.error, true);
      for (const file of r.files) await csvReloadTab(file);
      if (r.files.some((x) => samePath(x, p.path)) && typeof refreshProject === 'function') await refreshProject(p.path).catch(() => {});
      f.classList.add('hidden');
      await render();
      msg(`Added ${CSV.catalog[svc.value].label} as ${r.key}${r.package ? ` · package ${r.package} (restore on the next build)` : ''} · in code: ${r.usage}`);
      log(`Connected Services: ${CSV.catalog[svc.value].label} → ${r.key}\n  ${r.files.join('\n  ')}\n  In code: ${r.usage}\n`, 'info');
    };
  };
  $('#csvAdd').onclick = form;
  await render();
  return dlg;
}
commands.connectedServices = (projPath) => csvOpen(typeof projPath === 'string' ? projPath : null);
commands.deployProject = async (projPath) => {
  const p = projectByPath(projPath || SOL.selectedProject || '');
  if (!p) return status('Select a project first');
  showPanel('output');
  const r = await cmDeployOne(p);
  log(`========== Deploy: ${r.code === 0 ? 1 : 0} succeeded, ${r.code === 0 ? 0 : 1} failed, 0 skipped ==========\n`, r.code === 0 ? 'info' : 'stderr');
  return r.code;
};
