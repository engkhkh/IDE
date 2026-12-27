// Phase 41: per-configuration project properties, Signing (.snk), Resources (strongly typed class), Executable launch profiles
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const sol = require('../main/solution');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8');
const BASE = '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n';

test('per-configuration values go to Visual Studio\'s conditional PropertyGroups and come back out', () => {
  let t = sol.setProps(BASE, { DefineConstants: '$(DefineConstants);X' }, { config: 'Debug', platform: 'Any CPU' });
  t = sol.setProps(t, { Optimize: 'true' }, { config: 'Release' });
  assert.match(t, /<PropertyGroup Condition="'\$\(Configuration\)\|\$\(Platform\)'=='Debug\|AnyCPU'">\n    <DefineConstants>\$\(DefineConstants\);X<\/DefineConstants>\n  <\/PropertyGroup>/);
  assert.ok(t.indexOf('Debug|AnyCPU') < t.indexOf('Release|AnyCPU'), 'groups in the order they were added');
  assert.deepStrictEqual(sol.readProps(t, ['DefineConstants', 'Optimize'], { config: 'Debug' }), { DefineConstants: '$(DefineConstants);X' });
  assert.deepStrictEqual(sol.readProps(t, ['DefineConstants', 'Optimize'], { config: 'Release', platform: 'AnyCPU' }), { Optimize: 'true' });
  assert.deepStrictEqual(sol.readProps(t, ['DefineConstants', 'Optimize']), {}, 'shared values unaffected');
  // the older "'$(Configuration)'=='Debug'" form is read and edited too
  const old = BASE.replace('</Project>', '  <PropertyGroup Condition=" \'$(Configuration)\' == \'Debug\' ">\n    <DebugType>full</DebugType>\n  </PropertyGroup>\n</Project>');
  assert.deepStrictEqual(sol.readProps(old, ['DebugType'], { config: 'Debug' }), { DebugType: 'full' });
  assert.match(sol.setProps(old, { DebugType: 'portable' }, { config: 'Debug' }), /== 'Debug' ">\n    <DebugType>portable<\/DebugType>/);
  // another platform is another group
  assert.deepStrictEqual(sol.readProps(t, ['Optimize'], { config: 'Release', platform: 'x64' }), {});
  // removing the last value removes the group, and the file is as before
  t = sol.setProps(t, { DefineConstants: '' }, { config: 'Debug', platform: 'AnyCPU' });
  t = sol.setProps(t, { Optimize: '' }, { config: 'Release' });
  assert.strictEqual(t, BASE);
  assert.deepStrictEqual(sol.projectConfigs(sol.setProps(BASE, { Optimize: 'true' }, { config: 'Staging' })), ['Staging']);
});

test('a new strong name key is a 1024-bit RSA PRIVATEKEYBLOB whose numbers make a working key', () => {
  const b = sol.snkBlob();
  assert.strictEqual(b.length, 596);
  assert.deepStrictEqual([b[0], b[1], b.readUInt32LE(4), b.slice(8, 12).toString(), b.readUInt32LE(12), b.readUInt32LE(16)], [7, 2, 0x2400, 'RSA2', 1024, 65537]);
  // rebuild the key from the blob (little-endian numbers) and sign / verify with it
  const be = (off, len) => Buffer.from(b.slice(off, off + len)).reverse().toString('base64url');
  const jwk = { kty: 'RSA', e: 'AQAB', n: be(20, 128), p: be(148, 64), q: be(212, 64), dp: be(276, 64), dq: be(340, 64), qi: be(404, 64), d: be(468, 128) };
  const key = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from('nova'), key);
  assert.ok(crypto.verify('sha256', Buffer.from('nova'), crypto.createPublicKey(key), sig));
});

test('assembly resources: the EmbeddedResource item that makes MSBuild generate Properties.Resources', () => {
  const t = sol.addResourcesItem(BASE, 'Properties\\Resources.resx', 'App.Properties', 'CSharp');
  assert.match(t, /<EmbeddedResource Update="Properties\\Resources\.resx">\n      <Generator>MSBuild:Compile<\/Generator>\n      <StronglyTypedFileName>\$\(IntermediateOutputPath\)\\Resources\.Designer\.cs<\/StronglyTypedFileName>\n      <StronglyTypedLanguage>CSharp<\/StronglyTypedLanguage>\n      <StronglyTypedNamespace>App\.Properties<\/StronglyTypedNamespace>\n      <StronglyTypedClassName>Resources<\/StronglyTypedClassName>/);
  assert.ok(t.endsWith('  </ItemGroup>\n\n</Project>\n'));
  assert.strictEqual(sol.addResourcesItem(t, 'Properties\\Resources.resx', 'App.Properties', 'CSharp'), t, 'added once');
  assert.match(sol.addResourcesItem(BASE.replace(/\n/g, '\r\n'), 'Properties\\Resources.resx', 'App', 'VB'), /Resources\.Designer\.vb<\/StronglyTypedFileName>\r\n/);
});

test('Executable launch profiles: macros in the program path and arguments', () => {
  const s = src('launchprofiles.js');
  const pick = (name) => new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`).exec(s)[0];
  const ctx = { dirName: (p) => p.replace(/\/[^/]*$/, ''), baseName: (p) => p.split('/').pop(), sep: () => '/' };
  vm.runInNewContext(`${['lpSplitArgs', 'lpApply', 'lpExpand', 'lpExecutable'].map(pick).join('\n')}; this.h = { lpApply, lpExecutable };`, ctx);
  const csproj = '/src/App/App.csproj';
  const lp = ctx.h.lpApply({ name: 'Host', executable: true, executablePath: 'tools/host', commandLineArgs: '$(TargetPath) --dir "$(TargetDir)x y" %MODE%', workingDirectory: '$(ProjectDir)data', environmentVariables: { MODE: 'fast' } }, csproj);
  assert.strictEqual(lp.executable, true);
  assert.strictEqual(lp.cwd, '/src/App/data');
  const ex = ctx.h.lpExecutable(lp, csproj, '/src/App/bin/Debug/net8.0/App.dll');
  assert.strictEqual(ex.exe, '/src/App/tools/host', 'a relative path with a folder is under the project');
  assert.strictEqual(JSON.stringify(ex.args), JSON.stringify(['/src/App/bin/Debug/net8.0/App.dll', '--dir', '/src/App/bin/Debug/net8.0/x y', 'fast']));
  assert.strictEqual(ctx.h.lpExecutable(ctx.h.lpApply({ name: 'd', executable: true, executablePath: 'dotnet' }, csproj), csproj, null).exe, 'dotnet', 'a bare name is found on PATH');
  assert.match(s, /\['Project', 'Docker', 'Executable', 'WSL2'\]\.includes\(p\.commandName\)/);
  assert.match(src('debug.js'), /if \(lp\.executable\) \{/);
  assert.match(src('multistart.js'), /lp && lp\.executable \? lpExecutable\(lp, e\.path, built\)/);
});

test('Properties dialog: Build per configuration, Signing and Resources pages', () => {
  const s = src('slnexplorer.js');
  assert.match(s, /const SE_PER_CONFIG_PAGES = new Set\(\['Build'\]\)/);
  for (const p of ['Signing', 'Resources']) assert.match(s, new RegExp(`\\['${p}', \\[`));
  for (const k of ['SignAssembly', 'AssemblyOriginatorKeyFile', 'DelaySign', 'PublicSign', 'NeutralLanguage', 'PlatformTarget', 'DebugType']) assert.ok(sol.PROPERTY_NAMES.includes(k), k);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8'), /newKey: invoke\('proj:newKey'\),\n\s*addResources: invoke\('proj:addResources'\)/);
});
