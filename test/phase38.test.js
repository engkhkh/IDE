// Phase 38: Solution Explorer features from Visual Studio (unload / reload, solution filters, Exclude / Include,
// Properties, Rename, User Secrets)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const s = require('../main/solution');

const PROJ = '<Project Sdk="Microsoft.NET.Sdk">\r\n\r\n  <PropertyGroup>\r\n    <OutputType>Exe</OutputType>\r\n    <TargetFramework>net8.0</TargetFramework>\r\n    <Nullable>enable</Nullable>\r\n  </PropertyGroup>\r\n\r\n  <ItemGroup>\r\n    <PackageReference Include="X" Version="1.0.0" />\r\n  </ItemGroup>\r\n\r\n</Project>\r\n';

test('Properties: set / change / remove keep the layout and line endings; new values escaped', () => {
  const out = s.setProps(PROJ, { Nullable: '', LangVersion: 'latest', OutputType: 'Library', Authors: 'A & B' });
  assert.strictEqual(out, PROJ.replace('    <OutputType>Exe</OutputType>', '    <OutputType>Library</OutputType>').replace('    <Nullable>enable</Nullable>\r\n', '    <LangVersion>latest</LangVersion>\r\n    <Authors>A &amp; B</Authors>\r\n'));
  assert.deepStrictEqual(s.readProps(out, ['OutputType', 'Authors', 'Nullable']), { OutputType: 'Library', Authors: 'A & B' });
  // conditional groups are left alone; no plain group -> one is added
  const cond = '<Project>\n  <PropertyGroup Condition="\'$(Configuration)\'==\'Debug\'">\n    <Optimize>false</Optimize>\n  </PropertyGroup>\n</Project>\n';
  const c2 = s.setProps(cond, { Optimize: 'true' });
  assert.match(c2, /Condition[^>]*>\n    <Optimize>false<\/Optimize>/);
  assert.match(c2, /<PropertyGroup>\n    <Optimize>true<\/Optimize>\n  <\/PropertyGroup>/);
  assert.deepStrictEqual(s.readProps(cond, ['Optimize']), {});
});

test('Exclude From Project / Include In Project: Visual Studio\'s Remove items, a round trip restores the file', () => {
  let t = s.excludeItem(PROJ, 'Old/Bad.cs', false, 'Microsoft.NET.Sdk');
  t = s.excludeItem(t, 'Drafts', true, 'Microsoft.NET.Sdk');
  t = s.excludeItem(t, 'Drafts', true, 'Microsoft.NET.Sdk'); // already excluded: unchanged
  t = s.excludeItem(t, 'notes.txt', false, 'Microsoft.NET.Sdk');
  assert.deepStrictEqual(s.parseProject(t, '/x/a.csproj').removes, [
    { type: 'Compile', pattern: 'Old\\Bad.cs' },
    { type: 'Compile', pattern: 'Drafts\\**' }, { type: 'Content', pattern: 'Drafts\\**' }, { type: 'EmbeddedResource', pattern: 'Drafts\\**' }, { type: 'None', pattern: 'Drafts\\**' },
    { type: 'None', pattern: 'notes.txt' }
  ]);
  // one ItemGroup for one exclusion after another (as Visual Studio groups them)
  assert.match(t, /\r\n  <ItemGroup>\r\n    <Compile Remove="Old\\Bad\.cs" \/>\r\n    <Compile Remove="Drafts\\\*\*" \/>\r\n[\s\S]*    <None Remove="notes\.txt" \/>\r\n  <\/ItemGroup>\r\n\r\n<\/Project>/);
  assert.strictEqual((t.match(/<ItemGroup>/g) || []).length, 2);
  t = s.includeItem(t, 'Old\\Bad.cs', false);
  t = s.includeItem(t, 'Drafts', true);
  t = s.includeItem(t, 'notes.txt', false);
  assert.strictEqual(t, PROJ);
  // web projects: wwwroot / json are Content; one pattern of several kept
  assert.deepStrictEqual(s.removeTypesFor('wwwroot\\site.css', false, 'Microsoft.NET.Sdk.Web'), ['Content']);
  assert.deepStrictEqual(s.removeTypesFor('Strings.resx', false, 'Microsoft.NET.Sdk'), ['EmbeddedResource']);
  const multi = '<Project>\n  <ItemGroup>\n    <Compile Remove="a.cs;b.cs" />\n  </ItemGroup>\n</Project>\n';
  assert.match(s.includeItem(multi, 'a.cs', false), /<Compile Remove="b\.cs" \/>/);
});

test('solution filters: Visual Studio\'s .slnf JSON, paths relative to the filter and to the solution', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slnf38-'));
  const sln = path.join(dir, 'Shop.sln');
  const text = s.slnfText(path.join(dir, '.vs', 'Shop', 'nova', 'loaded.slnf'), sln, [path.join(dir, 'src', 'Api', 'Api.csproj')]);
  const j = JSON.parse(text);
  assert.strictEqual(j.solution.path, ['..', '..', '..', 'Shop.sln'].join('\\'));
  assert.deepStrictEqual(j.solution.projects, ['src\\Api\\Api.csproj']);
  const f = s.parseSlnf('﻿{"solution":{"path":"Shop.sln","projects":["src\\\\Api\\\\Api.csproj"]}}', path.join(dir, 'ApiOnly.slnf'));
  assert.strictEqual(f.slnPath, sln);
  assert.deepStrictEqual(f.projects, [path.join(dir, 'src', 'Api', 'Api.csproj')]);
  assert.throws(() => s.parseSlnf('{"x":1}', path.join(dir, 'bad.slnf')), /not a solution filter/);
});

test('Rename project: .sln / .slnx entries and ProjectReferences in other projects', async () => {
  const sln = 'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Data", "src\\Data\\Data.csproj", "{1}"\nEndProject\nProject("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Data2", "src\\Data2\\Data2.csproj", "{2}"\nEndProject\n';
  assert.strictEqual(s.renameInSln(sln, 'src\\Data\\Data.csproj', 'src\\Data\\Storage.csproj', 'Data', 'Storage'), sln.replace('"Data", "src\\Data\\Data.csproj"', '"Storage", "src\\Data\\Storage.csproj"'));
  assert.strictEqual(s.renameInSlnx('<Solution>\n  <Project Path="src/Data/Data.csproj" />\n</Solution>', 'src\\Data\\Data.csproj', 'src\\Data\\Storage.csproj'), '<Solution>\n  <Project Path="src/Data/Storage.csproj" />\n</Solution>');
  assert.strictEqual(s.renameReferences('<ProjectReference Include="..\\Data\\Data.csproj" /><ProjectReference Include="../Data2/Data.csproj.bak" />', 'Data.csproj', 'Storage.csproj'), '<ProjectReference Include="..\\Data\\Storage.csproj" /><ProjectReference Include="../Data2/Data.csproj.bak" />');
  // on disk
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ren38-'));
  fs.mkdirSync(path.join(dir, 'src', 'Data'), { recursive: true }); fs.mkdirSync(path.join(dir, 'src', 'Api'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Shop.sln'), 'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Data", "src\\Data\\Data.csproj", "{1}"\nEndProject\n');
  fs.writeFileSync(path.join(dir, 'src', 'Data', 'Data.csproj'), '<Project />');
  fs.writeFileSync(path.join(dir, 'src', 'Api', 'Api.csproj'), '<Project><ItemGroup><ProjectReference Include="..\\Data\\Data.csproj" /></ItemGroup></Project>');
  assert.match((await s.renameProject(path.join(dir, 'Shop.sln'), path.join(dir, 'src', 'Data', 'Data.csproj'), 'bad name!', [])).error, /not a valid project name/);
  const r = await s.renameProject(path.join(dir, 'Shop.sln'), path.join(dir, 'src', 'Data', 'Data.csproj'), 'Storage', [path.join(dir, 'src', 'Api', 'Api.csproj')]);
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(fs.existsSync(path.join(dir, 'src', 'Data', 'Storage.csproj')));
  assert.match(fs.readFileSync(path.join(dir, 'Shop.sln'), 'utf8'), /"Storage", "src\\Data\\Storage\.csproj"/);
  assert.match(fs.readFileSync(path.join(dir, 'src', 'Api', 'Api.csproj'), 'utf8'), /Include="\.\.\\Data\\Storage\.csproj"/);
  assert.strictEqual(r.changed.length, 2);
});

test('Manage User Secrets: <UserSecretsId> added once, secrets.json where .NET reads it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'us38-'));
  const proj = path.join(dir, 'Api.csproj');
  fs.writeFileSync(proj, PROJ);
  const home = process.env.HOME; const appdata = process.env.APPDATA;
  process.env.HOME = dir; process.env.APPDATA = dir;
  try {
    const a = await s.userSecrets(proj);
    assert.ok(a.created && /^[0-9a-f-]{36}$/.test(a.id));
    assert.strictEqual(fs.readFileSync(a.file, 'utf8'), '{\n}\n');
    assert.match(a.file, process.platform === 'win32' ? /Microsoft[\\/]UserSecrets/ : /\.microsoft\/usersecrets/);
    assert.match(fs.readFileSync(proj, 'utf8'), new RegExp(`<UserSecretsId>${a.id}</UserSecretsId>\\r\\n  </PropertyGroup>`));
    fs.writeFileSync(a.file, '{ "Key": "secret" }');
    const b = await s.userSecrets(proj);
    assert.strictEqual(b.id, a.id); assert.ok(!b.created);
    assert.strictEqual(fs.readFileSync(b.file, 'utf8'), '{ "Key": "secret" }');
  } finally { process.env.HOME = home; if (appdata === undefined) delete process.env.APPDATA; else process.env.APPDATA = appdata; }
});

test('renderer: Remove patterns (* and **) match project-relative paths; unload hooks are in place', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'slnexplorer.js'), 'utf8');
  const body = /function seGlob\(pattern, rel\) \{[\s\S]*?\n\}/.exec(src)[0];
  const seGlob = new Function(`${body}; return seGlob;`)();
  assert.ok(seGlob('Drafts\\**', 'Drafts\\a\\b.cs'));
  assert.ok(!seGlob('Drafts\\**', 'Draftsx\\b.cs'));
  assert.ok(seGlob('*.txt', 'a.txt') && !seGlob('*.txt', 'd\\a.txt'));
  assert.ok(seGlob('**\\*.tmp', 'd\\e\\a.tmp') && seGlob('**\\*.tmp', 'a.tmp'));
  assert.ok(seGlob('Old/Bad.cs', 'old\\bad.cs'));
  const sol = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'solution.js'), 'utf8');
  assert.match(sol, /const runnable = \(\) => projects\(\)\.filter\(\(p\) => p\.info && p\.info\.runnable && !p\.unloaded\);/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'tests.js'), 'utf8'), /!i\.unloaded && i\.info && i\.info\.kind === 'test'/);
  assert.match(src, /return c\.replace\(quote\(SOL\.model\.path\), quote\(SE\.filterFile\)\);/);
});
