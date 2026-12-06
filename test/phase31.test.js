// Phase 31: Docker Compose debugging — the merged config (real `docker compose config`, client-side only),
// the .NET project behind each service, the generated override, `compose ps` output, VS compose launch profiles
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const cmp = require('../main/compose');
const J = (x) => JSON.parse(JSON.stringify(x));
let hasCompose = false;
try { execSync('docker compose version', { stdio: 'ignore' }); hasCompose = true; } catch {}

function layout() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'My Shop-'));
  for (const p of ['ShopApi', 'Pricing']) { fs.mkdirSync(path.join(d, p)); fs.writeFileSync(path.join(d, p, `${p}.csproj`), '<Project Sdk="Microsoft.NET.Sdk.Web"/>'); fs.writeFileSync(path.join(d, p, 'Dockerfile'), 'FROM x AS base\n'); }
  fs.writeFileSync(path.join(d, 'docker-compose.yml'), 'services:\n  shopapi:\n    image: ${DOCKER_REGISTRY-}shopapi\n    build:\n      context: .\n      dockerfile: ShopApi/Dockerfile\n    depends_on:\n      - pricing\n  pricing:\n    build:\n      context: ./Pricing\n  cache:\n    image: redis:7\n');
  fs.writeFileSync(path.join(d, 'docker-compose.override.yml'), 'services:\n  shopapi:\n    environment:\n      - ORDERS_REGION=${REGION:-eu-north}\n    ports:\n      - "8080"\n      - "5005:8081"\n');
  fs.mkdirSync(path.join(d, 'Properties'));
  fs.writeFileSync(path.join(d, 'Properties', 'launchSettings.json'), '{\n  // Visual Studio\n  "profiles": {\n    "Docker Compose": { "commandName": "DockerCompose", "commandVersion": "1.0", "serviceName": "shopapi", "launchBrowser": true, "launchUrl": "{Scheme}://localhost:{ServicePort}/swagger", "serviceActions": { "shopapi": "StartDebugging", "pricing": "StartWithoutDebugging", "cache": "StartWithoutDebugging" }, },\n    "Other": { "commandName": "Project" }\n  }\n}\n');
  return d;
}

test('compose file + override found; merged config: services, their .NET projects, ports, depends_on', { skip: !hasCompose && 'docker compose not installed' }, async () => {
  const d = layout();
  const f = await cmp.find(d);
  assert.strictEqual(f, path.join(d, 'docker-compose.yml'));
  assert.deepStrictEqual(await cmp.filesFor(f), [f, path.join(d, 'docker-compose.override.yml')]);
  const c = await cmp.config(f);
  assert.ok(!c.error, c.error);
  assert.strictEqual(c.name, `${path.basename(d).toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}-nova`);
  const by = Object.fromEntries(c.services.map((s) => [s.name, s]));
  assert.strictEqual(by.shopapi.project, path.join(d, 'ShopApi', 'ShopApi.csproj'));
  assert.strictEqual(by.pricing.project, path.join(d, 'Pricing', 'Pricing.csproj'), 'dockerfile defaults to <context>/Dockerfile');
  assert.strictEqual(by.cache.project, null);
  assert.deepStrictEqual(J(by.shopapi.ports), [{ target: 8080, published: null }, { target: 8081, published: 5005 }]);
  assert.deepStrictEqual(by.shopapi.dependsOn, ['pricing']);
  assert.deepStrictEqual(c.profiles.map((p) => [p.name, p.serviceName, p.serviceActions.pricing]), [['Docker Compose', 'shopapi', 'StartWithoutDebugging']]);
  fs.writeFileSync(path.join(d, 'docker-compose.yml'), 'services:\n  shopapi: [broken\n');
  assert.match((await cmp.config(f)).error, /^docker compose config failed: /);
});

test('the generated override: base stage, idle entrypoint, build output and debugger mounted, Development', () => {
  const o = cmp.override([{ name: 'shopapi', project: '/src/ShopApi/ShopApi.csproj', targetPath: '/src/ShopApi/bin/Debug/net8.0/ShopApi.dll' }], '/dbg/netcoredbg');
  assert.deepStrictEqual(o, { services: { shopapi: {
    build: { target: 'base' }, entrypoint: ['tail', '-f', '/dev/null'], working_dir: '/app',
    volumes: ['/src/ShopApi/bin/Debug/net8.0:/app', '/dbg/netcoredbg:/remote_debugger:ro'],
    environment: { ASPNETCORE_ENVIRONMENT: 'Development', DOTNET_ENVIRONMENT: 'Development' },
    labels: { 'com.novaide.dev': '1', 'com.novaide.project': '/src/ShopApi/ShopApi.csproj' }
  } } });
});

test('compose ps --format json: one object per line or an array; published ports once (IPv4 / IPv6)', () => {
  const line = (s, ports) => JSON.stringify({ ID: `abcdef1234567890${s}`, Name: `app-nova-${s}-1`, Service: s, State: 'running', Publishers: ports });
  const text = `${line('shopapi', [{ URL: '0.0.0.0', TargetPort: 8080, PublishedPort: 32770, Protocol: 'tcp' }, { URL: '::', TargetPort: 8080, PublishedPort: 32770, Protocol: 'tcp' }, { URL: '', TargetPort: 8081, PublishedPort: 0, Protocol: 'tcp' }])}\n${line('cache', [])}\n`;
  assert.deepStrictEqual(cmp.parsePs(text), [
    { service: 'shopapi', id: 'abcdef123456', name: 'app-nova-shopapi-1', state: 'running', ports: [{ container: 8080, host: 32770 }] },
    { service: 'cache', id: 'abcdef123456', name: 'app-nova-cache-1', state: 'running', ports: [] }
  ]);
  assert.strictEqual(cmp.parsePs(`[${text.trim().split('\n').join(',')}]`).length, 2);
  assert.deepStrictEqual(cmp.parsePs(''), []);
});

test('compose project names', () => {
  assert.strictEqual(cmp.projectName('/x/My Shop'), 'my-shop-nova');
  assert.strictEqual(cmp.projectName('/x/__'), 'app-nova');
});
