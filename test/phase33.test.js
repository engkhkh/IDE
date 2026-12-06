// Phase 33: Publish to a container registry — image names, tags, registries, the SDK arguments, Visual Studio's
// Docker Container Registry .pubxml, and the test registry stand-in (Docker Registry HTTP API v2)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const cp = require('../main/containerpublish');
const reg = require('./mock-registry');
const J = (x) => JSON.parse(JSON.stringify(x));
const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8');
const fnSrc = (file, name) => { const t = src(file); const i = t.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return t.slice(i, t.indexOf('\n}\n', i) + 2); };

test('registries as Visual Studio writes them -> host names', () => {
  assert.strictEqual(cp.normRegistry('https://index.docker.io/v1/'), 'docker.io');
  assert.strictEqual(cp.normRegistry('registry-1.docker.io'), 'docker.io');
  assert.strictEqual(cp.normRegistry('https://MyAcr.azurecr.io/'), 'myacr.azurecr.io');
  assert.strictEqual(cp.normRegistry('ghcr.io'), 'ghcr.io');
  assert.strictEqual(cp.normRegistry('http://localhost:5000'), 'localhost:5000');
  assert.strictEqual(cp.normRegistry(''), '');
});

test('tags, names, validation, references', () => {
  assert.deepStrictEqual(cp.splitTags('latest; 1.0, 1.0  beta'), ['latest', '1.0', 'beta']);
  assert.strictEqual(cp.repoFromProject('/x/My.Web Api.csproj'), 'my.web-api');
  assert.strictEqual(cp.validate({ registry: '', repository: 'webapi', tags: 'latest' }), null);
  assert.match(cp.validate({ registry: '', repository: 'WebApi', tags: 'latest' }), /valid image name/);
  assert.match(cp.validate({ registry: '', repository: 'web', tags: '' }), /at least one tag/);
  assert.match(cp.validate({ registry: '', repository: 'web', tags: 'ok; bad:tag' }), /"bad:tag" isn't valid/);
  assert.match(cp.validate({ registry: 'https://index.docker.io/v1/', repository: 'web', tags: 'latest', user: 'Kh' }), /Docker Hub images are named <user>\/<name>: try kh\/web/);
  assert.strictEqual(cp.validate({ registry: 'docker.io', repository: 'kh/web', tags: 'latest' }), null);
  assert.deepStrictEqual(cp.refs({ registry: 'https://myacr.azurecr.io/', repository: 'team/web', tags: '1.0;latest' }), ['myacr.azurecr.io/team/web:1.0', 'myacr.azurecr.io/team/web:latest']);
  assert.deepStrictEqual(cp.refs({ registry: '', repository: 'web', tags: 'dev' }), ['web:dev']);
});

test('.NET SDK container build arguments: one tag / several (quoted), registry, base image, runtime', () => {
  assert.deepStrictEqual(cp.sdkArgs({ csproj: 'W.csproj', repository: 'web', tags: 'latest' }), ['publish', 'W.csproj', '-t:PublishContainer', '-c', 'Release', '-p:ContainerRepository=web', '-p:ContainerImageTag=latest']);
  assert.deepStrictEqual(cp.sdkArgs({ csproj: 'W.csproj', configuration: 'Debug', framework: 'net8.0', runtime: 'linux-x64', registry: 'https://ghcr.io', repository: 'kh/web', tags: '1.0; latest', baseImage: 'mcr.microsoft.com/dotnet/aspnet:8.0-alpine' }),
    ['publish', 'W.csproj', '-t:PublishContainer', '-c', 'Debug', '-f', 'net8.0', '-r', 'linux-x64', '-p:ContainerRepository=kh/web', '-p:ContainerImageTags="1.0;latest"', '-p:ContainerRegistry=ghcr.io', '-p:ContainerBaseImage=mcr.microsoft.com/dotnet/aspnet:8.0-alpine']);
});

test('the Dockerfile next to the project, or <DockerfileFile> / <DockerfileContext>', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cp33-'));
  fs.mkdirSync(path.join(d, 'Api'));
  fs.writeFileSync(path.join(d, 'Api', 'Api.csproj'), '<Project Sdk="Microsoft.NET.Sdk.Web"/>');
  assert.strictEqual(await cp.dockerfileFor(path.join(d, 'Api', 'Api.csproj')), null);
  fs.writeFileSync(path.join(d, 'Api', 'Dockerfile'), 'FROM x\n');
  assert.deepStrictEqual(await cp.dockerfileFor(path.join(d, 'Api', 'Api.csproj')), { file: path.join(d, 'Api', 'Dockerfile'), context: path.join(d, 'Api') });
  fs.writeFileSync(path.join(d, 'Api', 'Api.csproj'), '<Project><PropertyGroup><DockerfileFile>docker/Prod.Dockerfile</DockerfileFile><DockerfileContext>..</DockerfileContext></PropertyGroup></Project>');
  fs.mkdirSync(path.join(d, 'Api', 'docker'));
  fs.writeFileSync(path.join(d, 'Api', 'docker', 'Prod.Dockerfile'), 'FROM x\n');
  assert.deepStrictEqual(await cp.dockerfileFor(path.join(d, 'Api', 'Api.csproj')), { file: path.join(d, 'Api', 'docker', 'Prod.Dockerfile'), context: d });
});

test('publish refuses a bad profile before running anything', async () => {
  const r = await cp.publish({ csproj: '/nowhere/A.csproj', mode: 'sdk', registry: 'docker.io', repository: 'web', tags: 'latest' });
  assert.match(r.error, /Docker Hub images are named/);
  const r2 = await cp.publish({ csproj: path.join(os.tmpdir(), 'nope', 'A.csproj'), mode: 'dockerfile', registry: '', repository: 'web', tags: 'latest' });
  assert.match(r2.error, /No Dockerfile next to A\.csproj/);
});

test('Visual Studio\'s Docker Container Registry .pubxml <-> profile', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fnSrc('publish.js', 'pubParse')}; const pubEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); ${fnSrc('publish.js', 'pubXml')}; this.f = { pubParse, pubXml };`, ctx);
  const p = { target: 'container', registry: 'myacr.azurecr.io', user: 'myacr', tags: '1.0;latest', repository: 'team/web', ctrMode: 'sdk', baseImage: 'mcr.microsoft.com/dotnet/aspnet:8.0-alpine', configuration: 'Release', framework: 'net8.0', runtime: 'linux-x64', publishDir: '' };
  const xml = ctx.f.pubXml(p);
  for (const l of ['<WebPublishMethod>Custom</WebPublishMethod>', '<PublishProvider>ContainerRegistry</PublishProvider>', '<RegistryUrl>https://myacr.azurecr.io</RegistryUrl>', '<PublishImageTag>1.0;latest</PublishImageTag>', '<ContainerPublishMethod>NetSdk</ContainerPublishMethod>', '<ContainerRepository>team/web</ContainerRepository>']) assert.ok(xml.includes(l), l);
  assert.ok(!/Password|PWD/i.test(xml));
  assert.deepStrictEqual(J(ctx.f.pubParse(xml)), { ...p, registry: 'https://myacr.azurecr.io' });
  // a profile written by Visual Studio (Docker Hub, Dockerfile build)
  const vs = '<Project><PropertyGroup><WebPublishMethod>Custom</WebPublishMethod><DockerPublish>true</DockerPublish><RegistryUrl>https://index.docker.io/v1/</RegistryUrl><UserName>kh</UserName><PublishImageTag>latest</PublishImageTag><PublishProvider>ContainerRegistry</PublishProvider><ContainerPublishMethod>DockerDesktop</ContainerPublishMethod></PropertyGroup></Project>';
  const v = ctx.f.pubParse(vs);
  assert.strictEqual(v.target, 'container'); assert.strictEqual(v.ctrMode, 'dockerfile'); assert.strictEqual(v.user, 'kh'); assert.strictEqual(v.tags, 'latest'); assert.strictEqual(v.configuration, 'Release');
  // local Docker only: no RegistryUrl
  assert.ok(ctx.f.pubXml({ ...p, registry: '', ctrMode: 'dockerfile' }).includes('<RegistryUrl></RegistryUrl>') && !ctx.f.pubXml({ ...p, ctrMode: 'dockerfile' }).includes('ContainerBaseImage'));
});

test('the registry stand-in: auth, chunked and monolithic uploads, mount, manifests by tag and digest', async () => {
  const { server, port, store } = await reg.start({ auth: 'u:p' });
  const base = `http://127.0.0.1:${port}`;
  const H = { Authorization: `Basic ${Buffer.from('u:p').toString('base64')}` };
  try {
    assert.strictEqual((await fetch(`${base}/v2/`)).status, 401);
    assert.strictEqual((await fetch(`${base}/v2/`, { headers: H })).status, 200);
    const blob = Buffer.from('layer data');
    const dg = `sha256:${crypto.createHash('sha256').update(blob).digest('hex')}`;
    let r = await fetch(`${base}/v2/a/b/blobs/uploads/`, { method: 'POST', headers: H });
    assert.strictEqual(r.status, 202);
    const loc = r.headers.get('location');
    r = await fetch(base + loc, { method: 'PATCH', headers: H, body: blob.subarray(0, 4) });
    assert.strictEqual(r.headers.get('range'), '0-3');
    r = await fetch(`${base}${loc}?digest=${dg}`, { method: 'PUT', headers: H, body: blob.subarray(4) });
    assert.strictEqual(r.status, 201);
    assert.strictEqual((await fetch(`${base}/v2/a/b/blobs/${dg}`, { method: 'HEAD', headers: H })).status, 200);
    r = await fetch(`${base}/v2/c/blobs/uploads/?mount=${dg}&from=a/b`, { method: 'POST', headers: H });
    assert.strictEqual(r.status, 201);
    const bad = await fetch(`${base}/v2/a/b/blobs/uploads/?digest=sha256:${'0'.repeat(64)}`, { method: 'POST', headers: H, body: blob });
    assert.strictEqual(bad.status, 400);
    const man = JSON.stringify({ schemaVersion: 2, layers: [{ digest: dg }] });
    r = await fetch(`${base}/v2/a/b/manifests/1.0`, { method: 'PUT', headers: { ...H, 'Content-Type': 'application/vnd.oci.image.manifest.v1+json' }, body: man });
    const md = r.headers.get('docker-content-digest');
    assert.strictEqual(r.status, 201);
    r = await fetch(`${base}/v2/a/b/manifests/${md}`, { headers: H });
    assert.strictEqual(await r.text(), man);
    assert.strictEqual(r.headers.get('content-type'), 'application/vnd.oci.image.manifest.v1+json');
    assert.deepStrictEqual(await (await fetch(`${base}/v2/a/b/tags/list`, { headers: H })).json(), { name: 'a/b', tags: ['1.0'] });
    assert.deepStrictEqual(await (await fetch(`${base}/v2/_catalog`, { headers: H })).json(), { repositories: ['a/b'] });
    assert.strictEqual((await fetch(`${base}/v2/a/b/manifests/nope`, { headers: H })).status, 404);
    assert.ok(store.log.length > 5);
  } finally { server.close(); }
});
