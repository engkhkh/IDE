// Nova IDE - Publish (right-click a project > Publish..., or Build > Publish): folder publish profiles like
// Visual Studio's — configuration, target framework, framework-dependent or self-contained, target runtime,
// single file, ReadyToRun, trimming — kept as Properties/PublishProfiles/<Name>.pubxml (Visual Studio reads them
// too) and run with `dotnet publish -p:PublishProfile=<Name>`; the output goes to the Output window.
// Azure App Service profiles (WebPublishMethod ZipDeploy, filled from the site's .PublishSettings): Nova publishes
// to obj/nova-publish/<Name>, zips it and deploys it to the site's Kudu endpoint (main/azuredeploy.js).
// Container registry profiles (Visual Studio's Docker Container Registry: PublishProvider ContainerRegistry) build
// an image with the .NET SDK (no Dockerfile) or the project's Dockerfile and push it to Docker Hub, Azure Container
// Registry, GitHub or any registry — or only to the local Docker when no registry is given (main/containerpublish.js).
'use strict';

const PUB = { project: null, profiles: [], current: null, procs: new Map() };
const PUB_RIDS = [['', 'Portable (any OS)'], ['win-x64', 'win-x64'], ['win-arm64', 'win-arm64'], ['win-x86', 'win-x86'], ['linux-x64', 'linux-x64'], ['linux-arm64', 'linux-arm64'], ['linux-musl-x64', 'linux-musl-x64'], ['osx-arm64', 'osx-arm64'], ['osx-x64', 'osx-x64']];

// a .pubxml <-> settings
function pubParse(xml) {
  const get = (n) => { const m = String(xml).match(new RegExp(`<${n}>([^<]*)</${n}>`)); return m ? m[1].trim() : ''; };
  const azure = get('WebPublishMethod') === 'ZipDeploy' || get('PublishProvider') === 'AzureWebSite';
  const ctr = get('PublishProvider') === 'ContainerRegistry' || get('DockerPublish') === 'true';
  if (ctr) {
    return {
      target: 'container', registry: get('RegistryUrl'), user: get('UserName'), tags: get('PublishImageTag') || 'latest', repository: get('ContainerRepository'),
      ctrMode: /docker/i.test(get('ContainerPublishMethod')) ? 'dockerfile' : 'sdk', baseImage: get('ContainerBaseImage'),
      configuration: get('Configuration') || get('LastUsedBuildConfiguration') || 'Release', framework: get('TargetFramework'), runtime: get('RuntimeIdentifier'), publishDir: ''
    };
  }
  return {
    target: azure ? 'azure' : 'folder', scmUrl: azure ? get('PublishUrl') : '', siteUrl: get('SiteUrlToLaunchAfterPublish'), user: get('UserName'), launch: get('LaunchSiteAfterPublish') !== 'false',
    configuration: get('Configuration') || 'Release', framework: get('TargetFramework'), publishDir: azure ? '' : get('PublishDir') || get('PublishUrl'),
    runtime: get('RuntimeIdentifier'), selfContained: get('SelfContained') === 'true', singleFile: get('PublishSingleFile') === 'true',
    readyToRun: get('PublishReadyToRun') === 'true', trimmed: get('PublishTrimmed') === 'true', deleteExisting: get('DeleteExistingFiles') === 'true'
  };
}
const pubEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function pubXml(p) {
  const line = (n, v) => `    <${n}>${pubEsc(v)}</${n}>`;
  if (p.target === 'azure') {
    // Visual Studio's Azure App Service (zip deploy) profile; the password is not kept here
    return ['<?xml version="1.0" encoding="utf-8"?>', '<!-- https://go.microsoft.com/fwlink/?LinkID=208121 -->', '<Project>', '  <PropertyGroup>',
      line('WebPublishMethod', 'ZipDeploy'), line('PublishProvider', 'AzureWebSite'), line('LastUsedBuildConfiguration', p.configuration), line('Configuration', p.configuration), line('LastUsedPlatform', 'Any CPU'),
      line('SiteUrlToLaunchAfterPublish', p.siteUrl), line('LaunchSiteAfterPublish', !!p.launch), line('ExcludeApp_Data', false), line('_TargetId', 'AzureWebApp'),
      line('PublishUrl', p.scmUrl), line('UserName', p.user), line('_SavePWD', true),
      ...(p.framework ? [line('TargetFramework', p.framework)] : []), ...(p.runtime ? [line('RuntimeIdentifier', p.runtime)] : []), line('SelfContained', !!(p.selfContained && p.runtime)),
      '  </PropertyGroup>', '</Project>', ''].join('\n');
  }
  if (p.target === 'container') {
    // Visual Studio's Docker Container Registry profile (+ the SDK container properties); the password is not kept here
    const reg = String(p.registry || '').trim();
    return ['<?xml version="1.0" encoding="utf-8"?>', '<!-- https://go.microsoft.com/fwlink/?LinkID=208121 -->', '<Project>', '  <PropertyGroup>',
      line('WebPublishMethod', 'Custom'), line('DockerPublish', true), line('PublishProvider', 'ContainerRegistry'),
      line('RegistryUrl', reg && !/^[a-z]+:\/\//i.test(reg) ? `https://${reg}` : reg), line('UserName', p.user || ''), line('PublishImageTag', p.tags || 'latest'),
      line('ContainerRepository', p.repository || ''), line('ContainerPublishMethod', p.ctrMode === 'dockerfile' ? 'DockerDesktop' : 'NetSdk'), ...(p.baseImage && p.ctrMode !== 'dockerfile' ? [line('ContainerBaseImage', p.baseImage)] : []),
      line('LastUsedBuildConfiguration', p.configuration), line('Configuration', p.configuration), ...(p.framework ? [line('TargetFramework', p.framework)] : []), ...(p.runtime ? [line('RuntimeIdentifier', p.runtime)] : []),
      '  </PropertyGroup>', '</Project>', ''].join('\n');
  }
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
  PUB.dockerfile = await api.cpub.dockerfile(proj).catch(() => null);
  const text = await api.readFile(proj).catch(() => '');
  const tfms = ((text.match(/<TargetFrameworks?>([^<]*)</) || [])[1] || '').split(';').map((x) => x.trim()).filter(Boolean);
  $('#pubTitle').textContent = `Publish ${baseName(proj).replace(/\.\w+proj$/, '')}`;
  $('#pubFramework').innerHTML = tfms.map((t) => `<option>${t}</option>`).join('');
  $('#pubRuntime').innerHTML = PUB_RIDS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  const files = (await api.ws.listFiles(pubDir(proj)).catch(() => [])).filter((f) => /\.pubxml$/i.test(f));
  PUB.profiles = [];
  for (const f of files) PUB.profiles.push({ name: baseName(f).replace(/\.pubxml$/i, ''), file: f, ...pubParse(await api.readFile(f)) });
  $('#pubProfile').innerHTML = PUB.profiles.map((p) => `<option value="${p.name}">${p.name}${p.target === 'azure' ? ' (Azure App Service)' : p.target === 'container' ? (p.registry ? ' (Container registry)' : ' (Docker)') : ''}</option>`).join('') + '<option value="">＋ New profile</option>';
  pubShowProfile(PUB.profiles[0] || null, tfms[0]);
  $('#pubDlg').classList.remove('hidden');
  return PUB.profiles;
}
function pubShowProfile(p, tfm) {
  PUB.current = p;
  $('#pubProfile').value = p ? p.name : '';
  $('#pubName').value = p ? p.name : PUB.profiles.some((x) => x.name === 'FolderProfile') ? `FolderProfile${PUB.profiles.length + 1}` : 'FolderProfile';
  $('#pubName').disabled = !!p;
  const d = p || { target: $('#pubTarget').value || 'folder', scmUrl: '', siteUrl: '', user: '', launch: true, configuration: 'Release', framework: tfm || '', publishDir: `bin\\Release\\${tfm || 'net8.0'}\\publish\\`, runtime: '', selfContained: false, singleFile: false, readyToRun: false, trimmed: false, deleteExisting: false };
  $('#pubConfig').value = d.configuration;
  if (d.framework) $('#pubFramework').value = d.framework;
  $('#pubFolder').value = d.publishDir;
  $('#pubRuntime').value = d.runtime;
  $('#pubMode').value = d.selfContained ? 'self' : 'fdd';
  $('#pubSingle').checked = d.singleFile; $('#pubR2R').checked = d.readyToRun; $('#pubTrim').checked = d.trimmed; $('#pubClean').checked = d.deleteExisting;
  $('#pubTarget').value = d.target || 'folder';
  $('#pubTarget').disabled = !!p;
  $('#pubScm').value = d.scmUrl || ''; $('#pubSite').value = d.siteUrl || ''; $('#pubUser').value = d.user || ''; $('#pubPass').value = ''; $('#pubLaunch').checked = d.launch !== false;
  $('#pubPass').placeholder = '';
  if (p && p.target === 'azure') api.azure.hasPassword(p.file).then((has) => { $('#pubPass').placeholder = has ? '(saved — type to change)' : '(not saved)'; });
  // container registry
  $('#pubCtrMode').value = d.ctrMode || (PUB.dockerfile ? 'dockerfile' : 'sdk');
  $('#pubReg').value = d.registry || ''; $('#pubRepo').value = d.repository || pubRepoName(PUB.project); $('#pubTags').value = d.tags || 'latest';
  $('#pubBase').value = d.baseImage || ''; $('#pubRegUser').value = d.target === 'container' ? d.user || '' : ''; $('#pubRegPass').value = '';
  $('#pubRegPass').placeholder = 'password or access token';
  if (p && p.target === 'container') api.azure.hasPassword(p.file).then((has) => { $('#pubRegPass').placeholder = has ? '(saved — type to change)' : 'password or access token'; });
  pubSync();
}
// "My.Web Api.csproj" -> "my.web-api" (an image name)
function pubRepoName(proj) { return baseName(String(proj || '')).replace(/\.\w+proj$/i, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '') || 'app'; }
// Folder, Azure App Service or container registry
function pubTargetSync() {
  const t = $('#pubTarget').value;
  const az = t === 'azure', ctr = t === 'container';
  $$('.pub-folder').forEach((x) => x.classList.toggle('hidden', az || ctr));
  $$('.pub-azure').forEach((x) => x.classList.toggle('hidden', !az));
  $$('.pub-ctr').forEach((x) => x.classList.toggle('hidden', !ctr));
  $$('.pub-noctr').forEach((x) => x.classList.toggle('hidden', ctr));
  if (ctr) {
    const sdk = $('#pubCtrMode').value === 'sdk';
    $$('.pub-ctr-sdk').forEach((x) => x.classList.toggle('hidden', !sdk));
    $$('.pub-ctr-reg').forEach((x) => x.classList.toggle('hidden', !$('#pubReg').value.trim()));
  }
  if (!PUB.current && az && /^FolderProfile\d*$/.test($('#pubName').value)) $('#pubName').value = 'AzureProfile';
  if (!PUB.current && ctr && /^(FolderProfile|AzureProfile)\d*$/.test($('#pubName').value)) $('#pubName').value = 'ContainerProfile';
}
// Import the site's publish profile (.PublishSettings) from the Azure portal
async function pubImport(file) {
  file = file || await api.openFilteredDialog('Import publish settings (Azure portal > Download publish profile)', [{ name: 'Publish settings', extensions: ['PublishSettings', 'publishsettings', 'xml'] }]);
  if (!file) return null;
  const s = await api.azure.parseSettings(file);
  if (s.error) { $('#pubHint').textContent = `✗ ${s.error}`; return s; }
  $('#pubTarget').value = 'azure';
  pubTargetSync();
  if (!PUB.current) $('#pubName').value = s.name;
  $('#pubScm').value = s.scmUrl; $('#pubSite').value = s.siteUrl; $('#pubUser').value = s.user; $('#pubPass').value = s.password || '';
  $('#pubHint').textContent = `Imported ${baseName(file)}: ${s.siteUrl || s.scmUrl} (zip deploy). The password will be saved encrypted, not in the .pubxml.`;
  return s;
}
// options that need a runtime / self-contained (as in Visual Studio)
function pubSync() {
  const rid = $('#pubRuntime').value;
  for (const id of ['pubSingle', 'pubR2R']) $(`#${id}`).disabled = !rid;
  $('#pubMode').disabled = !rid;
  if (!rid) $('#pubMode').value = 'fdd';
  $('#pubTrim').disabled = !rid || $('#pubMode').value !== 'self';
  pubTargetSync();
  if ($('#pubTarget').value === 'container') {
    const reg = $('#pubReg').value.trim(), sdk = $('#pubCtrMode').value === 'sdk';
    $('#pubHint').textContent = `${sdk ? 'dotnet publish -t:PublishContainer builds the image (no Dockerfile needed)' : PUB.dockerfile ? `docker build with ${baseName(PUB.dockerfile.file)}` : 'No Dockerfile next to the project: build with the .NET SDK, or add one'}, then ${reg ? `pushes it to ${reg}${/azurecr\.io/i.test(reg) ? ' (Azure Container Registry: the admin user, or a token)' : ''}` : 'keeps it in the local Docker (no registry)'}. The password is saved encrypted, not in the .pubxml.`;
    return;
  }
  if ($('#pubTarget').value === 'azure') { $('#pubHint').textContent = $('#pubHint').textContent.startsWith('Imported') ? $('#pubHint').textContent : 'Zip deploy to an Azure App Service: import the publish settings from the Azure portal (Download publish profile).'; return; }
  $('#pubHint').textContent = !rid ? 'Portable: runs anywhere .NET is installed.' : $('#pubMode').value === 'self' ? `Includes the .NET runtime for ${rid}: no .NET needed on the target.` : `Needs .NET on the ${rid} machine.`;
}
function pubCollect() {
  return {
    target: $('#pubTarget').value || 'folder', scmUrl: $('#pubScm').value.trim().replace(/\/+$/, ''), siteUrl: $('#pubSite').value.trim(), user: $('#pubUser').value.trim(), launch: $('#pubLaunch').checked,
    name: ($('#pubName').value || 'FolderProfile').trim().replace(/[^\w.-]/g, '_'),
    configuration: $('#pubConfig').value, framework: $('#pubFramework').value, publishDir: $('#pubFolder').value.trim() || 'bin\\Release\\publish\\',
    runtime: $('#pubRuntime').value, selfContained: $('#pubMode').value === 'self', singleFile: $('#pubSingle').checked && !$('#pubSingle').disabled,
    readyToRun: $('#pubR2R').checked && !$('#pubR2R').disabled, trimmed: $('#pubTrim').checked && !$('#pubTrim').disabled, deleteExisting: $('#pubClean').checked,
    ...($('#pubTarget').value === 'container' ? { ctrMode: $('#pubCtrMode').value, registry: $('#pubReg').value.trim(), repository: $('#pubRepo').value.trim(), tags: $('#pubTags').value.trim() || 'latest', baseImage: $('#pubBase').value.trim(), user: $('#pubRegUser').value.trim() } : {})
  };
}
async function pubSave() {
  const p = pubCollect();
  const file = `${pubDir(PUB.project)}${sep()}${p.name}.pubxml`;
  await api.writeFile(file, pubXml(p));
  if (p.target === 'azure' && $('#pubPass').value) await api.azure.setPassword(file, $('#pubPass').value);
  if (p.target === 'container' && $('#pubRegPass').value) await api.azure.setPassword(file, $('#pubRegPass').value);
  status(`Saved ${p.name}.pubxml`);
  return { ...p, file };
}
// Azure: dotnet publish -o obj/nova-publish/<Name>, then zip deploy
async function pubRunAzure(p) {
  const out = `${dirName(PUB.project)}${sep()}obj${sep()}nova-publish${sep()}${p.name}`;
  const args = [`-c ${p.configuration}`, p.framework && `-f ${p.framework}`, p.runtime && `-r ${p.runtime} --self-contained ${p.selfContained}`, `-o "${out}"`].filter(Boolean).join(' ');
  const cmd = `dotnet publish "${PUB.project}" ${args}`;
  log(`\n------ Publish ${baseName(PUB.project)} to Azure App Service (${p.name}) ------\n> ${cmd}\n`, 'info');
  const id = await api.run({ command: cmd, cwd: dirName(PUB.project) });
  const code = await new Promise((resolve) => PUB.procs.set(id, resolve));
  if (code !== 0) { log(`====== Publish failed (exit code ${code}) ======\n`, 'stderr'); status('Publish failed'); bus.emit('published', { code }); return { code }; }
  log(`Deploying to ${p.siteUrl || p.scmUrl} ...\n`, 'info');
  PUB.deploying = p.file;
  const r = await api.azure.deploy({ key: p.file, scmUrl: p.scmUrl, user: p.user, dir: out, pollMs: state.settings.azureDeployPollMs || 2000 });
  PUB.deploying = null;
  if (r.error) { log(`====== Deploy failed: ${r.error} ======\n`, 'stderr'); status('Deploy to Azure failed'); bus.emit('published', { code: 1, error: r.error }); return { code: 1, error: r.error }; }
  log(`====== Deployed to ${p.siteUrl || p.scmUrl} (${r.files} files, ${(r.ms / 1000).toFixed(1)} s) ======\n`, 'info');
  status(`Deployed to ${p.siteUrl || p.scmUrl}`);
  if (p.launch && p.siteUrl) api.openExternal(p.siteUrl);
  bus.emit('published', { code: 0, azure: true, site: p.siteUrl, deployment: r.id });
  return { code: 0, deployment: r.id };
}
// container: the .NET SDK or the Dockerfile builds the image; pushed when there is a registry
async function pubRunContainer(p) {
  const where = p.registry ? `${p.registry}` : 'the local Docker';
  log(`\n------ Publish ${baseName(PUB.project)} as a container image to ${where} (${p.name}) ------\n`, 'info');
  PUB.deploying = p.file;
  const r = await api.cpub.publish({ key: p.file, csproj: PUB.project, mode: p.ctrMode, registry: p.registry, repository: p.repository, tags: p.tags, user: p.user, baseImage: p.ctrMode === 'sdk' ? p.baseImage : '', configuration: p.configuration, framework: p.framework, runtime: p.runtime, dockerPath: state.settings.dockerPath || 'docker' });
  PUB.deploying = null;
  if (r.error) { log(`====== Publish failed: ${r.error} ======\n`, 'stderr'); status('Publish failed'); bus.emit('published', { code: 1, error: r.error }); return { code: 1, error: r.error }; }
  if (!r.pushed) log(`Run it: docker run --rm -p 8080:8080 ${r.refs[0]}\n`, 'info');
  log(`====== ${r.pushed ? 'Pushed' : 'Image built in the local Docker'}: ${r.refs.join(', ')}${r.digest ? ` (${r.digest.slice(0, 19)}…)` : ''} (${(r.ms / 1000).toFixed(1)} s) ======\n`, 'info');
  status(`${r.pushed ? 'Pushed' : 'Built'} ${r.refs[0]}`);
  bus.emit('published', { code: 0, container: true, refs: r.refs, pushed: r.pushed });
  return { code: 0, refs: r.refs, pushed: r.pushed };
}
async function pubRun() {
  if ($('#pubTarget').value === 'container') {
    const c = pubCollect();
    const problem = await api.cpub.validate({ registry: c.registry, repository: c.repository, tags: c.tags, user: c.user });
    if (problem) { $('#pubHint').textContent = `✗ ${problem}`; return { code: 1, error: problem }; }
  }
  const p = await pubSave();
  $('#pubDlg').classList.add('hidden');
  await saveAll();
  showPanel('output');
  if (p.target === 'azure') return pubRunAzure(p);
  if (p.target === 'container') return pubRunContainer(p);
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
api.on('azure:progress', ({ key, text }) => { if (PUB.deploying === key) log(`  ${text}\n`); });
api.on('cpub:log', ({ key, text }) => { if (PUB.deploying === key) log(text); });
api.on('proc:exit', ({ id, code }) => { const r = PUB.procs.get(id); if (r) { PUB.procs.delete(id); r(code); } });

commands.publish = () => pubOpen();
bus.on('ready', () => {
  $('#pubProfile').onchange = (e) => pubShowProfile(PUB.profiles.find((p) => p.name === e.target.value) || null, $('#pubFramework').value);
  for (const id of ['pubRuntime', 'pubMode', 'pubTarget', 'pubCtrMode']) $(`#${id}`).onchange = pubSync;
  $('#pubReg').oninput = pubSync;
  $('#pubImport').onclick = () => pubImport();
  $('#pubSave').onclick = () => pubSave().then(() => pubOpen(PUB.project));
  $('#pubGo').onclick = pubGuarded(pubRun);
  $('#pubCancel').onclick = () => $('#pubDlg').classList.add('hidden');
  $('#pubOpenFolder').onclick = () => { if (PUB.lastDir) api.reveal(PUB.lastDir); };
});
