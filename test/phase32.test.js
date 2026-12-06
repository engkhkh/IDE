// Phase 32: several Compose services debugged at once (launch profiles saved from the IDE), and Diagnostic Tools
// for programs in containers (`docker stats`)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cmp = require('../main/compose');
const diag = require('../main/diagnostics');

test('docker sizes: binary and decimal units', () => {
  assert.strictEqual(diag.parseDockerSize('12.5MiB / 7.6GiB'), Math.round(12.5 * 1024 * 1024));
  assert.strictEqual(diag.parseDockerSize('1.5GiB'), Math.round(1.5 * 1024 ** 3));
  assert.strictEqual(diag.parseDockerSize('900KiB'), 900 * 1024);
  assert.strictEqual(diag.parseDockerSize('3.2MB'), 3200000);
  assert.strictEqual(diag.parseDockerSize('0B'), 0);
  assert.strictEqual(diag.parseDockerSize(''), 0);
});

test('docker stats JSON lines (with the terminal escapes some versions print)', () => {
  const text = [
    '\x1b[2J\x1b[H{"BlockIO":"0B / 0B","CPUPerc":"150.25%","Container":"a1","ID":"a1b2c3","MemPerc":"1.0%","MemUsage":"64MiB / 7.6GiB","Name":"shop-api-1","NetIO":"1kB / 0B","PIDs":"23"}',
    '{"CPUPerc":"0.00%","ID":"d4e5f6","MemUsage":"8.5MiB / 7.6GiB","Name":"shop-cache-1","PIDs":"1"}',
    'garbage', ''
  ].join('\n');
  const rows = diag.parseDockerStats(text);
  assert.deepStrictEqual(rows.map((r) => r.name), ['shop-api-1', 'shop-cache-1']);
  assert.strictEqual(rows[0].cpu, 150.25);
  assert.strictEqual(rows[0].mem, 64 * 1024 * 1024);
  assert.strictEqual(rows[0].pids, 23);
  assert.strictEqual(rows[1].cpu, 0);
});

test('a container session: setPid from the debugger (an in-container pid) leaves it watching the container', () => {
  const r = diag.start({ containers: ['no-such-container-nova'], docker: 'definitely-not-docker-nova' }, 0);
  assert.ok(r.id && r.interval >= 1000, JSON.stringify(r));
  assert.strictEqual(diag.setPid(r.id, 12345), true);
  diag.stop(r.id);
});

test('compose launch profile saved from the IDE: other profiles and unknown keys kept, comments dropped, rename', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cmp32-'));
  fs.mkdirSync(path.join(d, 'Properties'));
  fs.writeFileSync(path.join(d, 'Properties', 'launchSettings.json'), '{\n  // VS\n  "profiles": {\n    "Docker Compose": { "commandName": "DockerCompose", "commandVersion": "1.0", "dockerComposeProfiles": "dev", "serviceActions": { "a": "StartDebugging" }, },\n    "Other": { "commandName": "Project" }\n  }\n}\n');
  let r = await cmp.saveProfile(d, { name: 'Both', serviceActions: { a: 'StartDebugging', b: 'StartDebugging', c: 'DoNotStart', x: 'Bogus' }, serviceName: 'a', launchBrowser: true, launchUrl: '{Scheme}://localhost:{ServicePort}/x' }, 'Docker Compose');
  assert.ok(r.ok, r.error);
  let j = JSON.parse(fs.readFileSync(path.join(d, 'Properties', 'launchSettings.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(j.profiles), ['Both', 'Other']);
  assert.deepStrictEqual(j.profiles.Both, { commandName: 'DockerCompose', commandVersion: '1.0', dockerComposeProfiles: 'dev', serviceActions: { a: 'StartDebugging', b: 'StartDebugging', c: 'DoNotStart' }, serviceName: 'a', launchBrowser: true, launchUrl: '{Scheme}://localhost:{ServicePort}/x' });
  // browser off: no launchUrl left behind; a second (new) profile goes after the others
  r = await cmp.saveProfile(d, { name: 'Both', serviceActions: { a: 'StartWithoutDebugging' }, launchBrowser: false, launchUrl: 'ignored' }, 'Both');
  r = await cmp.saveProfile(d, { name: 'Api only', serviceActions: { a: 'StartDebugging' } });
  j = JSON.parse(fs.readFileSync(path.join(d, 'Properties', 'launchSettings.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(j.profiles), ['Both', 'Other', 'Api only']);
  assert.ok(!('launchUrl' in j.profiles.Both) && !('launchBrowser' in j.profiles.Both) && !('serviceName' in j.profiles.Both));
  const profs = await cmp.composeProfiles(d);
  assert.deepStrictEqual(profs.map((p) => p.name), ['Both', 'Api only']);
  assert.strictEqual((await cmp.deleteProfile(d, 'Both')).ok, true);
  assert.deepStrictEqual((await cmp.composeProfiles(d)).map((p) => p.name), ['Api only']);
  assert.ok((await cmp.saveProfile(d, { name: '  ' })).error);
});

test('compose launch profile: a folder without Properties gets one', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cmp32b-'));
  const r = await cmp.saveProfile(d, { name: 'Docker Compose', serviceActions: { web: 'StartDebugging' } });
  assert.ok(r.ok);
  assert.deepStrictEqual((await cmp.composeProfiles(d))[0].serviceActions, { web: 'StartDebugging' });
});
