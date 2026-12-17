// Phase 39: Configuration Manager and Project Dependencies (.sln and .slnx)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const s = require('../main/solution');

const A = 'DFA47C7A-793D-4143-8A1B-66750C27D621';
const B = 'FB5E83C0-ADC9-41A2-B5AB-5690073FAE2C';
const SLN = [
  '', 'Microsoft Visual Studio Solution File, Format Version 12.00', '# Visual Studio Version 17',
  `Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "A", "A\\A.csproj", "{${A}}"`, 'EndProject',
  `Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "B", "B\\B.csproj", "{${B}}"`,
  '\tProjectSection(ProjectDependencies) = postProject', `\t\t{${A}} = {${A}}`, '\tEndProjectSection', 'EndProject',
  'Global',
  '\tGlobalSection(SolutionConfigurationPlatforms) = preSolution', '\t\tDebug|Any CPU = Debug|Any CPU', '\t\tRelease|Any CPU = Release|Any CPU', '\t\tDebug|x64 = Debug|x64', '\t\tRelease|x64 = Release|x64', '\tEndGlobalSection',
  '\tGlobalSection(SolutionProperties) = preSolution', '\t\tHideSolutionNode = FALSE', '\tEndGlobalSection',
  '\tGlobalSection(ProjectConfigurationPlatforms) = postSolution',
  `\t\t{${A}}.Debug|Any CPU.ActiveCfg = Debug|Any CPU`, `\t\t{${A}}.Debug|Any CPU.Build.0 = Debug|Any CPU`,
  `\t\t{${A}}.Release|Any CPU.ActiveCfg = Debug|Any CPU`, `\t\t{${A}}.Release|Any CPU.Build.0 = Debug|Any CPU`,
  `\t\t{${A}}.Debug|x64.ActiveCfg = Debug|x64`, `\t\t{${A}}.Debug|x64.Build.0 = Debug|x64`,
  `\t\t{${A}}.Release|x64.ActiveCfg = Release|x64`, `\t\t{${A}}.Release|x64.Build.0 = Release|x64`,
  `\t\t{${B}}.Debug|Any CPU.ActiveCfg = Debug|Any CPU`,
  `\t\t{${B}}.Release|Any CPU.ActiveCfg = Release|Any CPU`, `\t\t{${B}}.Release|Any CPU.Build.0 = Release|Any CPU`,
  `\t\t{${B}}.Debug|x64.ActiveCfg = Debug|Any CPU`,
  `\t\t{${B}}.Release|x64.ActiveCfg = Release|Any CPU`, `\t\t{${B}}.Release|x64.Build.0 = Release|Any CPU`, `\t\t{${B}}.Release|x64.Deploy.0 = Release|Any CPU`,
  '\tEndGlobalSection', 'EndGlobal', ''
].join('\r\n');
const dir = path.join(os.tmpdir(), 'cm39');
const slnPath = path.join(dir, 'S.sln');
const pa = path.join(dir, 'A', 'A.csproj'); const pb = path.join(dir, 'B', 'B.csproj');
const modelOf = (m) => ({ solutionConfigs: m.solutionConfigs, projects: Object.fromEntries(m.items.filter((i) => i.type === 'project').map((i) => [i.path, { map: i.cfgMap, deps: i.deps }])) });
const sorted = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));

test('.sln: solution configurations, per-project mappings (Build / Deploy) and dependencies are read', () => {
  const m = s.parseSln(SLN, slnPath);
  assert.deepStrictEqual(m.solutionConfigs, ['Debug|Any CPU', 'Release|Any CPU', 'Debug|x64', 'Release|x64']);
  assert.deepStrictEqual(m.configurations, ['Debug', 'Release']);
  const a = m.items.find((i) => i.name === 'A'); const b = m.items.find((i) => i.name === 'B');
  assert.deepStrictEqual(a.cfgMap['Release|Any CPU'], { cfg: 'Debug', plat: 'Any CPU', build: true, deploy: false });
  assert.deepStrictEqual(a.cfgMap['Release|x64'], { cfg: 'Release', plat: 'x64', build: true, deploy: false });
  assert.deepStrictEqual(b.cfgMap['Debug|Any CPU'], { cfg: 'Debug', plat: 'Any CPU', build: false, deploy: false });
  assert.deepStrictEqual(b.cfgMap['Release|x64'], { cfg: 'Release', plat: 'Any CPU', build: true, deploy: true });
  assert.deepStrictEqual(b.deps, [pa]);
});

test('.sln: writing the same model back gives the same bytes; changes edit only their sections', () => {
  const m = s.parseSln(SLN, slnPath);
  assert.strictEqual(s.writeSlnConfig(SLN, slnPath, modelOf(m)), SLN);
  const cm = modelOf(m);
  cm.projects[pb].map['Debug|Any CPU'].build = true;
  cm.projects[pb].deps = [];
  cm.projects[pa].deps = [pb];
  cm.solutionConfigs.push('Staging|Any CPU');
  cm.projects[pa].map['Staging|Any CPU'] = { cfg: 'Staging', plat: 'Any CPU', build: true, deploy: false };
  cm.projects[pb].map['Staging|Any CPU'] = { cfg: 'Release', plat: 'Any CPU', build: false, deploy: false };
  const out = s.writeSlnConfig(SLN, slnPath, cm);
  assert.match(out, /\t\tStaging\|Any CPU = Staging\|Any CPU\r\n\tEndGlobalSection\r\n\tGlobalSection\(SolutionProperties\)/);
  assert.match(out, new RegExp(`\\{${B}\\}\\.Debug\\|Any CPU\\.Build\\.0 = Debug\\|Any CPU`));
  assert.match(out, new RegExp(`\\{${A}\\}\\.Staging\\|Any CPU\\.Build\\.0 = Staging\\|Any CPU`));
  assert.doesNotMatch(out, new RegExp(`\\{${B}\\}\\.Staging\\|Any CPU\\.Build\\.0`));
  assert.match(out, new RegExp(`"A\\\\A\\.csproj", "\\{${A}\\}"\\r\\n\\tProjectSection\\(ProjectDependencies\\) = postProject\\r\\n\\t\\t\\{${B}\\} = \\{${B}\\}\\r\\n\\tEndProjectSection\\r\\nEndProject`));
  assert.match(out, new RegExp(`"B\\\\B\\.csproj", "\\{${B}\\}"\\r\\nEndProject`));
  assert.ok(!/[^\r]\n/.test(out), 'CRLF kept');
  // read back
  const back = s.parseSln(out, slnPath);
  assert.strictEqual(sorted(back.items.find((i) => i.name === 'A').cfgMap), sorted(cm.projects[pa].map));
  // a solution without any configuration sections gets them
  const bare = `Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "A", "A\\A.csproj", "{${A}}"\nEndProject\nGlobal\nEndGlobal\n`;
  const filled = s.writeSlnConfig(bare, slnPath, { solutionConfigs: ['Debug|Any CPU'], projects: { [pa]: { map: { 'Debug|Any CPU': { cfg: 'Debug', plat: 'Any CPU', build: true } }, deps: [] } } });
  assert.strictEqual(filled, `Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "A", "A\\A.csproj", "{${A}}"\nEndProject\nGlobal\n\tGlobalSection(SolutionConfigurationPlatforms) = preSolution\n\t\tDebug|Any CPU = Debug|Any CPU\n\tEndGlobalSection\n\tGlobalSection(ProjectConfigurationPlatforms) = postSolution\n\t\t{${A}}.Debug|Any CPU.ActiveCfg = Debug|Any CPU\n\t\t{${A}}.Debug|Any CPU.Build.0 = Debug|Any CPU\n\tEndGlobalSection\nEndGlobal\n`);
});

test('.slnx: the same model is written as `dotnet sln migrate` writes it, and read back', () => {
  const m = s.parseSln(SLN, slnPath);
  const x0 = '<Solution>\n  <Project Path="A/A.csproj" />\n  <Project Path="B/B.csproj" />\n</Solution>\n';
  const x = s.writeSlnxConfig(x0, path.join(dir, 'S.slnx'), modelOf(m));
  // the exact output of `dotnet sln S.sln migrate` (SDK 10.0.116) for this solution, plus the Deploy rule it drops
  assert.strictEqual(x, '<Solution>\n  <Configurations>\n    <Platform Name="Any CPU" />\n    <Platform Name="x64" />\n  </Configurations>\n'
    + '  <Project Path="A/A.csproj">\n    <BuildType Solution="Release|Any CPU" Project="Debug" />\n    <Platform Solution="*|x64" Project="x64" />\n  </Project>\n'
    + '  <Project Path="B/B.csproj">\n    <BuildDependency Project="A/A.csproj" />\n    <Build Solution="Debug|*" Project="false" />\n    <Deploy Solution="Release|x64" Project="true" />\n  </Project>\n</Solution>\n');
  const back = s.parseSlnx(x, path.join(dir, 'S.slnx'));
  assert.deepStrictEqual(back.solutionConfigs, ['Debug|Any CPU', 'Debug|x64', 'Release|Any CPU', 'Release|x64']);
  for (const it of back.items.filter((i) => i.type === 'project')) assert.strictEqual(sorted(it.cfgMap), sorted(modelOf(m).projects[it.path].map), it.name);
  assert.deepStrictEqual(back.items.find((i) => i.name === 'B').deps, [pa]);
  // defaults write nothing; other children of <Project> are kept; a new build type list is written
  const plain = '<Solution>\n  <Folder Name="/src/">\n    <Project Path="A/A.csproj">\n      <Properties Name="x" />\n    </Project>\n  </Folder>\n</Solution>\n';
  const defaults = { solutionConfigs: ['Debug|Any CPU', 'Release|Any CPU'], projects: { [pa]: { map: { 'Debug|Any CPU': { cfg: 'Debug', plat: 'Any CPU', build: true }, 'Release|Any CPU': { cfg: 'Release', plat: 'Any CPU', build: true } }, deps: [] } } };
  assert.strictEqual(s.writeSlnxConfig(plain, path.join(dir, 'S.slnx'), defaults), plain);
  defaults.solutionConfigs.push('QA|Any CPU');
  defaults.projects[pa].map['QA|Any CPU'] = { cfg: 'Release', plat: 'Any CPU', build: false };
  assert.strictEqual(s.writeSlnxConfig(plain, path.join(dir, 'S.slnx'), defaults), '<Solution>\n  <Configurations>\n    <BuildType Name="Debug" />\n    <BuildType Name="Release" />\n    <BuildType Name="QA" />\n  </Configurations>\n  <Folder Name="/src/">\n    <Project Path="A/A.csproj">\n      <BuildType Solution="QA|Any CPU" Project="Release" />\n      <Build Solution="QA|Any CPU" Project="false" />\n      <Properties Name="x" />\n    </Project>\n  </Folder>\n</Solution>\n');
});

test('.slnx rules: wildcards, later rules win, compaction to *|x / x|* / everything', () => {
  const scs = ['Debug|Any CPU', 'Debug|x64', 'Release|Any CPU', 'Release|x64'];
  const map = s.slnxMap([{ kind: 'build', solution: '*|*', project: 'false' }, { kind: 'build', solution: 'Release|x64', project: 'true' }, { kind: 'platform', solution: '*|x64', project: 'x64' }], scs);
  assert.deepStrictEqual(Object.values(map).map((e) => `${e.build}/${e.plat}`), ['false/Any CPU', 'false/x64', 'false/Any CPU', 'true/x64']);
  const all = Object.fromEntries(scs.map((sc) => [sc, { cfg: sc.split('|')[0], plat: 'Any CPU', build: false }]));
  assert.deepStrictEqual(s.slnxRules(all, scs), [{ kind: 'Build', solution: null, project: 'false' }]);
});

test('saveSolutionConfig keeps the BOM of a .sln file', async () => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(slnPath, `\uFEFF${SLN}`);
  const m = s.parseSln(SLN, slnPath);
  const cm = modelOf(m);
  cm.projects[pb].map['Debug|Any CPU'].build = true;
  const r = await s.saveSolutionConfig(slnPath, cm);
  assert.ok(r.ok && r.changed);
  const t = fs.readFileSync(slnPath, 'utf8');
  assert.ok(t.startsWith('\uFEFF'));
  assert.match(t, new RegExp(`\\{${B}\\}\\.Debug\\|Any CPU\\.Build\\.0`));
  assert.ok(!(await s.saveSolutionConfig(slnPath, cm)).changed);
});

test('renderer: the platform box, the build commands and F5 use the Configuration Manager', () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8');
  assert.match(src('debug.js'), /cmProjectBuild\(csproj\)/);
  assert.match(src('debug.js'), /dotnet build "\$\{csproj\}" -c \$\{cfgName\}\$\{platArg\}/);
  assert.match(src('solution.js'), /cmRenderPlatforms\(saved\)/);
  assert.match(src('configmanager.js'), /`\$\{target\} -p:Platform=\$\{quote\(plat\)\}`/);
  assert.match(src('slnexplorer.js'), /\.\.\.\(p\.deps \|\| \[\]\)/);
});
