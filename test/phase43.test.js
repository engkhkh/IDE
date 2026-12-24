// Phase 43: shared projects (.shproj / .projitems) and Code Cleanup
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const sol = require('../main/solution');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const GUID = '8A3B1C2D-1111-4222-8333-944455556666';

test('a new shared project: Visual Studio\'s .shproj / .projitems', () => {
  const f = sol.sharedProjectFiles('SharedLib', GUID, 'csharp', '\r\n');
  assert.match(f.shproj, /<ProjectGuid>\{8A3B1C2D-1111-4222-8333-944455556666\}<\/ProjectGuid>\r\n/);
  assert.match(f.shproj, /<Import Project="SharedLib\.projitems" Label="Shared" \/>/);
  assert.match(f.shproj, /CodeSharing\\Microsoft\.CodeSharing\.CSharp\.targets/);
  assert.match(sol.sharedProjectFiles('S', GUID, 'vb').shproj, /CodeSharing\.VisualBasic\.targets/);
  assert.match(f.projitems, /<HasSharedItems>true<\/HasSharedItems>/);
  assert.match(f.projitems, /<SharedGUID>8a3b1c2d-1111-4222-8333-944455556666<\/SharedGUID>/);
  assert.match(f.projitems, /<Import_RootNamespace>SharedLib<\/Import_RootNamespace>/);
  assert.deepStrictEqual(sol.parseProjitems(f.projitems), []);
});

test('shared items: add (Compile / EmbeddedResource / None), remove a file or a folder, read back', () => {
  let t = sol.sharedProjectFiles('S', GUID, 'csharp', '\n').projitems;
  t = sol.setSharedItem(t, 'Greeter.cs', true);
  t = sol.setSharedItem(t, 'Models\\A.cs', true);
  t = sol.setSharedItem(t, 'Models/B.cs', true);
  t = sol.setSharedItem(t, 'Strings.resx', true);
  t = sol.setSharedItem(t, 'readme.txt', true);
  assert.strictEqual(sol.setSharedItem(t, 'greeter.cs', true), t, 'once (case-insensitive)');
  assert.match(t, /  <ItemGroup>\n    <Compile Include="\$\(MSBuildThisFileDirectory\)Greeter\.cs" \/>\n    <Compile Include="\$\(MSBuildThisFileDirectory\)Models\\A\.cs" \/>/);
  assert.deepStrictEqual(sol.parseProjitems(t).map((i) => `${i.type}:${i.rel}`), ['Compile:Greeter.cs', 'Compile:Models\\A.cs', 'Compile:Models\\B.cs', 'EmbeddedResource:Strings.resx', 'None:readme.txt']);
  const noModels = sol.setSharedItem(t, 'Models', false);
  assert.deepStrictEqual(sol.parseProjitems(noModels).map((i) => i.rel), ['Greeter.cs', 'Strings.resx', 'readme.txt'], 'a folder removes what is under it');
  assert.deepStrictEqual(sol.parseProjitems(sol.setSharedItem(t, 'Greeter.cs', false)).map((i) => i.rel)[0], 'Models\\A.cs');
});

test('Shared Project Reference: the Import Label="Shared", added once, removed', () => {
  const base = '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n';
  const t = sol.setSharedReference(base, '/s/App/App.csproj', '/s/SharedLib/SharedLib.projitems', true);
  assert.match(t, /  <\/PropertyGroup>\n\n  <Import Project="\.\.\\SharedLib\\SharedLib\.projitems" Label="Shared" \/>\n\n<\/Project>\n$/);
  assert.strictEqual(sol.setSharedReference(t, '/s/App/App.csproj', '/s/SharedLib/SharedLib.projitems', true), t);
  assert.deepStrictEqual(sol.sharedImports(t, '/s/App/App.csproj'), ['/s/SharedLib/SharedLib.projitems']);
  assert.deepStrictEqual(sol.parseProject(t, '/s/App/App.csproj').sharedRefs, ['/s/SharedLib/SharedLib.shproj']);
  assert.strictEqual(sol.setSharedReference(t, '/s/App/App.csproj', '/s/SharedLib/SharedLib.projitems', false), base);
});

test('the shared project in the solution: .sln entry with the shared type (no configuration rows), .slnx', () => {
  const sln = 'Microsoft Visual Studio Solution File, Format Version 12.00\r\nProject("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "App", "App\\App.csproj", "{11111111-1111-1111-1111-111111111111}"\r\nEndProject\r\nGlobal\r\nEndGlobal\r\n';
  const t = sol.addProjectToSln(sln, sol.SHARED_GUID, 'SharedLib', 'SharedLib/SharedLib.shproj', GUID.toLowerCase());
  assert.match(t, /EndProject\r\nProject\("\{D954291E-2A0B-460D-934E-DC6B0785DB48\}"\) = "SharedLib", "SharedLib\\SharedLib\.shproj", "\{8A3B1C2D-1111-4222-8333-944455556666\}"\r\nEndProject\r\nGlobal\r\n/);
  const parsed = sol.parseSln(t, '/s/Shop.sln');
  assert.ok(parsed.items.some((i) => i.type === 'project' && /SharedLib\.shproj$/.test(i.path)));
  assert.match(sol.addProjectToSlnx('<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n', 'SharedLib\\SharedLib.shproj'), /  <Project Path="SharedLib\/SharedLib\.shproj" \/>\n<\/Solution>/);
});

test('Code Cleanup: Sort usings (System first, static, aliases), dotnet format steps, temporary .globalconfig', () => {
  const s = src('renderer/codecleanup.js');
  const sort = new Function(`${/function cclSortUsings[\s\S]*?\n\}/.exec(s)[0]}; return cclSortUsings;`)();
  assert.strictEqual(sort('using Zeta;\r\nusing System.Text;\r\nusing static System.Math;\r\nusing A = Foo.Bar;\r\nusing Alpha;\r\nusing System;\r\n\r\nclass C { void M() { using (var x = y) { } } }\r\n'),
    'using System;\r\nusing System.Text;\r\nusing Alpha;\r\nusing Zeta;\r\nusing static System.Math;\r\nusing A = Foo.Bar;\r\n\r\nclass C { void M() { using (var x = y) { } } }\r\n');
  assert.strictEqual(sort('global using B;\nglobal using A;\nusing System;'), 'global using A;\nglobal using B;\nusing System;', 'global usings first; a last line without newline stays so');
  assert.match(s, /dotnet format style\$\{tgt\} --diagnostics \$\{ids\.join\(' '\)\} --severity info\$\{inc\}/);
  assert.match(s, /dotnet format whitespace\$\{tgt\}\$\{inc\}/);
  assert.match(s, /dotnet_diagnostic\.\$\{id\}\.severity = warning/);
  assert.match(s, /include\.slice\(cwd\.length\)/, '--include relative to the folder dotnet format runs in');
  assert.match(s, /KeyMod\.chord\(KeyMod\.CtrlCmd \| KeyCode\.KeyK, KeyMod\.CtrlCmd \| KeyCode\.KeyE\)/);
  assert.match(src('main.js'), /ipc\.handle\('fs:removeTemp', \(_e, p\) => \(\/\[\\\\\/\]\\\.globalconfig\$\/\.test\(p\)/);
});
