// Phase 40: launch profiles UI, multi-select and Scope to This in Solution Explorer
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8');
// the pure helpers of launchedit.js, run without the DOM
function helpers() {
  const s = src('launchedit.js');
  const pick = (name) => new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`).exec(s)[0];
  const ctx = {};
  vm.runInNewContext(`${['leSerialize', 'leNewName', 'leNewProfile', 'leRenameKey'].map(pick).join('\n')}; this.h = { leSerialize, leNewName, leNewProfile, leRenameKey };`, ctx);
  return ctx.h;
}

test('launchSettings.json is written as Visual Studio writes it (two spaces, the file\'s line endings)', () => {
  const { leSerialize } = helpers();
  const j = { $schema: 'https://json.schemastore.org/launchsettings.json', profiles: { Api: { commandName: 'Project', environmentVariables: { A: '1' } } } };
  assert.strictEqual(leSerialize(j), '{\n  "$schema": "https://json.schemastore.org/launchsettings.json",\n  "profiles": {\n    "Api": {\n      "commandName": "Project",\n      "environmentVariables": {\n        "A": "1"\n      }\n    }\n  }\n}\n');
  assert.ok(!/[^\r]\n/.test(leSerialize(j, '\r\n')));
});

test('new profile names, renaming in place, the new profile template', () => {
  const { leNewName, leNewProfile, leRenameKey } = helpers();
  assert.strictEqual(leNewName(['Api'], 'Web'), 'Web');
  assert.strictEqual(leNewName(['Api', 'Api 2'], 'Api'), 'Api 3');
  assert.strictEqual(JSON.stringify(Object.keys(leRenameKey({ a: 1, b: 2, c: 3 }, 'b', 'x'))), JSON.stringify(['a', 'x', 'c']));
  assert.strictEqual(JSON.stringify(leNewProfile({ profiles: { Api: { commandName: 'Project', applicationUrl: 'http://localhost:5100', launchBrowser: true } } })), JSON.stringify({ commandName: 'Project', launchBrowser: true, applicationUrl: 'http://localhost:5100', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } }));
  assert.strictEqual(JSON.stringify(leNewProfile({ profiles: {} })), JSON.stringify({ commandName: 'Project', environmentVariables: { DOTNET_ENVIRONMENT: 'Development' } }));
});

test('entry points: Properties > Debug, Debug menu, the launch profile popup; scripts loaded after what they wrap', () => {
  assert.match(src('slnexplorer.js'), /\['Debug', \[\]\]/);
  assert.match(src('slnexplorer.js'), /'Open debug launch profiles UI'/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8'), /cmd: 'launchProfilesEditor'/);
  assert.match(src('launchedit.js'), /'Manage Launch Profiles\.\.\.'/);
  const html = src('index.html');
  const at = (f) => html.indexOf(`src="${f}"`);
  assert.ok(at('launchprofiles.js') < at('launchedit.js') && at('slnexplorer.js') < at('solutionscope.js') && at('solutionscope.js') < at('trust.js'));
});

test('Solution Explorer: Scope to This in the project / folder menus, multi-select in the capture phase', () => {
  const sol = src('solution.js');
  assert.match(sol, /label: 'Scope to This', run: \(\) => commands\.scopeToThis\(\{ type: 'project', path: p\.path \}\)/);
  assert.match(sol, /\['Scope to This', \(\) => commands\.scopeToThis\(\{ type: 'dir', path: node\.entry\.path \}\)\]/);
  assert.match(sol, /SX\.scope && await sxRenderScoped\(frag\)/);
  const sx = src('solutionscope.js');
  assert.match(sx, /sxTree\.addEventListener\('click', [\s\S]*?\}, true\);/);
  assert.match(sx, /sxTree\.addEventListener\('contextmenu', [\s\S]*?\}, true\);/);
  assert.match(sx, /selection\.slnf/);
});
