// Nova IDE - Publish (right-click a project > Publish..., or Build > Publish): folder publish profiles like
// Visual Studio's — configuration, target framework, framework-dependent or self-contained, target runtime,
// single file, ReadyToRun, trimming — kept as Properties/PublishProfiles/<Name>.pubxml (Visual Studio reads them
// too) and run with `dotnet publish -p:PublishProfile=<Name>`; the output goes to the Output window.
'use strict';

const PUB = { project: null, profiles: [], current: null, procs: new Map() };
const PUB_RIDS = [['', 'Portable (any OS)'], ['win-x64', 'win-x64'], ['win-arm64', 'win-arm64'], ['win-x86', 'win-x86'], ['linux-x64', 'linux-x64'], ['linux-arm64', 'linux-arm64'], ['linux-musl-x64', 'linux-musl-x64'], ['osx-arm64', 'osx-arm64'], ['osx-x64', 'osx-x64']];

// a .pubxml <-> settings
function pubParse(xml) {
  const get = (n) => { const m = String(xml).match(new RegExp(`<${n}>([^<]*)</${n}>`)); return m ? m[1].trim() : ''; };
  return {
    configuration: get('Configuration') || 'Release', framework: get('TargetFramework'), publishDir: get('PublishDir') || get('PublishUrl'),
    runtime: get('RuntimeIdentifier'), selfContained: get('SelfContained') === 'true', singleFile: get('PublishSingleFile') === 'true',
    readyToRun: get('PublishReadyToRun') === 'true', trimmed: get('PublishTrimmed') === 'true', deleteExisting: get('DeleteExistingFiles') === 'true'
  };
}
function pubXml(p) {
  const line = (n, v) => `    <${n}>${v}</${n}>`;
  return ['<?xml version="1.0" encoding="utf-8"?>', '<!-- https://go.microsoft.com/fwlink/?LinkID=208121 -->', '<Project>', '  <PropertyGroup>',
    line('Configuration', p.configuration), line('Platform', 'Any CPU'), line('PublishDir', p.publishDir), line('PublishProtocol', 'FileSystem'), line('_TargetId', 'Folder'),
    ...(p.framework ? [line('TargetFramework', p.framework)] : []), ...(p.runtime ? [line('RuntimeIdentifier', p.runtime)] : []),
    line('SelfContained', !!(p.selfContained && p.runtime)), line('PublishSingleFile', !!(p.singleFile && p.runtime)), line('PublishReadyToRun', !!(p.readyToRun && p.runtime)),
    ...(p.trimmed && p.selfContained && p.runtime ? [line('PublishTrimmed', true)] : []), ...(p.deleteExisting ? [line('DeleteExistingFiles', true)] : []),
    '  </PropertyGroup>', '</Project>', ''].join('\n');
}
const pubDir = (proj) => `${dirName(proj)}${sep()}Properties${sep()}PublishProfiles`;

async function pubOpen(projectPath) {
  const list = projects();
  const proj = projectPath || (SOL.startup && list.find((p) => samePath(p.path, SOL.startup)) || list[0] || {}).path;
  if (!proj) return status('Open a .NET project or solution first');
  PUB.project = proj;
  const text = await api.readFile(proj).catch(() => '');
  const tfms = ((text.match(/<TargetFrameworks?>([^<]*)</) || [])[1] || '').split(';').map((x) => x.trim()).filter(Boolean);
  $('#pubTitle').textContent = `Publish ${baseName(proj).replace(/\.\w+proj$/, '')}`;
  $('#pubFramework').innerHTML = tfms.map((t) => `<option>${t}</option>`).join('');
  $('#pubRuntime').innerHTML = PUB_RIDS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  const files = (await api.ws.listFiles(pubDir(proj)).catch(() => [])).filter((f) => /\.pubxml$/i.test(f));
  PUB.profiles = [];
  for (const f of files) PUB.profiles.push({ name: baseName(f).replace(/\.pubxml$/i, ''), file: f, ...pubParse(await api.readFile(f)) });
  $('#pubProfile').innerHTML = PUB.profiles.map((p) => `<option>${p.name}</option>`).join('') + '<option value="">＋ New folder profile</option>';
  pubShowProfile(PUB.profiles[0] || null, tfms[0]);
  $('#pubDlg').classList.remove('hidden');
  return PUB.profiles;
}
function pubShowProfile(p, tfm) {
  PUB.current = p;
  $('#pubProfile').value = p ? p.name : '';
  $('#pubName').value = p ? p.name : PUB.profiles.some((x) => x.name === 'FolderProfile') ? `FolderProfile${PUB.profiles.length + 1}` : 'FolderProfile';
  $('#pubName').disabled = !!p;
  const d = p || { configuration: 'Release', framework: tfm || '', publishDir: `bin\\Release\\${tfm || 'net8.0'}\\publish\\`, runtime: '', selfContained: false, singleFile: false, readyToRun: false, trimmed: false, deleteExisting: false };
  $('#pubConfig').value = d.configuration;
  if (d.framework) $('#pubFramework').value = d.framework;
  $('#pubFolder').value = d.publishDir;
  $('#pubRuntime').value = d.runtime;
  $('#pubMode').value = d.selfContained ? 'self' : 'fdd';
  $('#pubSingle').checked = d.singleFile; $('#pubR2R').checked = d.readyToRun; $('#pubTrim').checked = d.trimmed; $('#pubClean').checked = d.deleteExisting;
  pubSync();
}
// options that need a runtime / self-contained (as in Visual Studio)
function pubSync() {
  const rid = $('#pubRuntime').value;
  for (const id of ['pubSingle', 'pubR2R']) $(`#${id}`).disabled = !rid;
  $('#pubMode').disabled = !rid;
  if (!rid) $('#pubMode').value = 'fdd';
  $('#pubTrim').disabled = !rid || $('#pubMode').value !== 'self';
  $('#pubHint').textContent = !rid ? 'Portable: runs anywhere .NET is installed.' : $('#pubMode').value === 'self' ? `Includes the .NET runtime for ${rid}: no .NET needed on the target.` : `Needs .NET on the ${rid} machine.`;
}
function pubCollect() {
  return {
    name: ($('#pubName').value || 'FolderProfile').trim().replace(/[^\w.-]/g, '_'),
    configuration: $('#pubConfig').value, framework: $('#pubFramework').value, publishDir: $('#pubFolder').value.trim() || 'bin\\Release\\publish\\',
    runtime: $('#pubRuntime').value, selfContained: $('#pubMode').value === 'self', singleFile: $('#pubSingle').checked && !$('#pubSingle').disabled,
    readyToRun: $('#pubR2R').checked && !$('#pubR2R').disabled, trimmed: $('#pubTrim').checked && !$('#pubTrim').disabled, deleteExisting: $('#pubClean').checked
  };
}
async function pubSave() {
  const p = pubCollect();
  const file = `${pubDir(PUB.project)}${sep()}${p.name}.pubxml`;
  await api.writeFile(file, pubXml(p));
  status(`Saved ${p.name}.pubxml`);
  return { ...p, file };
}
async function pubRun() {
  const p = await pubSave();
  $('#pubDlg').classList.add('hidden');
  await saveAll();
  showPanel('output');
  const cmd = `dotnet publish "${PUB.project}" -p:PublishProfile=${p.name}`;
  log(`\n------ Publish ${baseName(PUB.project)} (${p.name}) ------\n> ${cmd}\n`, 'info');
  const id = await api.run({ command: cmd, cwd: dirName(PUB.project) });
  const code = await new Promise((resolve) => PUB.procs.set(id, resolve));
  const out = /^([A-Za-z]:|[\\/])/.test(p.publishDir) ? p.publishDir : `${dirName(PUB.project)}${sep()}${p.publishDir.replace(/[\\/]/g, sep())}`;
  log(code === 0 ? `====== Publish succeeded: ${out} ======\n` : `====== Publish failed (exit code ${code}) ======\n`, code === 0 ? 'info' : 'stderr');
  status(code === 0 ? `Published to ${out}` : 'Publish failed');
  PUB.lastDir = code === 0 ? out.replace(/[\\/]+$/, '') : null;
  bus.emit('published', { code, dir: PUB.lastDir });
  return { code, dir: PUB.lastDir };
}
const pubGuarded = (fn) => async (...a) => (typeof trAsk === 'function' && !(await trAsk('publish the project'))) ? null : fn(...a);
api.on('proc:data', ({ id, data, stream }) => { if (PUB.procs.has(id)) log(data, stream === 'stderr' ? 'stderr' : null); });
api.on('proc:exit', ({ id, code }) => { const r = PUB.procs.get(id); if (r) { PUB.procs.delete(id); r(code); } });

commands.publish = () => pubOpen();
bus.on('ready', () => {
  $('#pubProfile').onchange = (e) => pubShowProfile(PUB.profiles.find((p) => p.name === e.target.value) || null, $('#pubFramework').value);
  for (const id of ['pubRuntime', 'pubMode']) $(`#${id}`).onchange = pubSync;
  $('#pubSave').onclick = () => pubSave().then(() => pubOpen(PUB.project));
  $('#pubGo').onclick = pubGuarded(pubRun);
  $('#pubCancel').onclick = () => $('#pubDlg').classList.add('hidden');
  $('#pubOpenFolder').onclick = () => { if (PUB.lastDir) api.reveal(PUB.lastDir); };
});
