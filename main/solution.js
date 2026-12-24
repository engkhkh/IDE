// Nova IDE - solutions (.sln / .slnx), project files (.csproj/.fsproj/.vbproj), dotnet templates and NuGet (main process)
'use strict';
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const { exec } = require('child_process');
const settings = require('./settings');

const FOLDER_GUID = '2150E333-8FDC-42A3-9474-1A3956D46DE8';
const toLocal = (rel) => rel.replace(/[\\/]+/g, path.sep);
// paths of a remote folder (ssh://user@host:port/...) use / and keep their prefix (main/remote.js)
const remote = require('./remote');
const rp = {
  dirname: (p) => { if (!remote.isRemote(p)) return path.dirname(p); const u = remote.parseUri(p); return u.prefix + path.posix.dirname(u.path); },
  resolve: (dir, rel) => { if (!remote.isRemote(dir)) return path.resolve(dir, toLocal(rel)); const u = remote.parseUri(dir); return u.prefix + path.posix.resolve(u.path, rel.replace(/\\/g, '/')); },
  read: (p) => (remote.isRemote(p) ? remote.readFile(p) : fsp.readFile(p, 'utf8')),
  write: (p, text) => (remote.isRemote(p) ? remote.writeFile(p, text) : fsp.mkdir(path.dirname(p), { recursive: true }).then(() => fsp.writeFile(p, text, 'utf8'))),
  writeBuffer: (p, buf) => (remote.isRemote(p) ? remote.writeFile(p, buf) : fsp.mkdir(path.dirname(p), { recursive: true }).then(() => fsp.writeFile(p, buf))),
  exists: (p) => (remote.isRemote(p) ? remote.stat(p).then(() => true, () => false) : fsp.access(p).then(() => true, () => false)),
  rename: (a, b) => (remote.isRemote(a) ? remote.rename(a, b) : fsp.rename(a, b)),
  // a path relative to a folder, with the separators the solution formats use (\)
  relative: (fromDir, to) => {
    if (remote.isRemote(fromDir)) return path.posix.relative(remote.parseUri(fromDir).path, remote.parseUri(to).path).replace(/\//g, '\\');
    return path.relative(fromDir, to).replace(/\//g, '\\');
  }
};
const xmlEscape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const xmlUnescape = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function langOf(file) {
  const e = path.extname(file).toLowerCase();
  return { '.csproj': 'csharp', '.fsproj': 'fsharp', '.vbproj': 'vb', '.sqlproj': 'sql', '.esproj': 'javascript', '.pyproj': 'python', '.njsproj': 'javascript' }[e] || 'other';
}

// ---------------- .sln (classic text format) ----------------
function parseSln(text, slnPath) {
  const dir = rp.dirname(slnPath);
  const items = [];
  const re = /^Project\("\{([0-9A-F-]+)\}"\)\s*=\s*"([^"]*)",\s*"([^"]*)",\s*"\{([0-9A-F-]+)\}"/gim;
  let m;
  while ((m = re.exec(text))) {
    const [, typeGuid, name, rel, guid] = m;
    if (typeGuid.toUpperCase() === FOLDER_GUID) items.push({ type: 'folder', name, id: guid.toUpperCase(), parent: null });
    else items.push({ type: 'project', name, id: guid.toUpperCase(), parent: null, path: rp.resolve(dir, rel), lang: langOf(rel) });
  }
  const nested = /GlobalSection\(NestedProjects\)[^\n]*\n([\s\S]*?)EndGlobalSection/i.exec(text);
  if (nested) {
    for (const line of nested[1].split(/\r?\n/)) {
      const n = /\{([0-9A-F-]+)\}\s*=\s*\{([0-9A-F-]+)\}/i.exec(line);
      if (!n) continue;
      const child = items.find((i) => i.id === n[1].toUpperCase());
      if (child) child.parent = n[2].toUpperCase();
    }
  }
  const configs = [];
  const solutionConfigs = [];
  const cfg = /GlobalSection\(SolutionConfigurationPlatforms\)[^\n]*\n([\s\S]*?)EndGlobalSection/i.exec(text);
  if (cfg) for (const line of cfg[1].split(/\r?\n/)) {
    const c = /^\s*([^=|]+)\|([^=]+?)\s*=/.exec(line);
    if (!c) continue;
    if (!configs.includes(c[1].trim())) configs.push(c[1].trim());
    solutionConfigs.push(`${c[1].trim()}|${c[2].trim()}`);
  }
  // Configuration Manager: per project and solution configuration, the project's configuration|platform and Build / Deploy
  const byId = new Map(items.filter((i) => i.type === 'project').map((i) => [i.id, i]));
  for (const i of byId.values()) { i.cfgMap = {}; i.deps = []; }
  const pc = /GlobalSection\(ProjectConfigurationPlatforms\)[^\n]*\n([\s\S]*?)EndGlobalSection/i.exec(text);
  if (pc) for (const line of pc[1].split(/\r?\n/)) {
    const c = /^\s*\{([0-9A-Fa-f-]+)\}\.(.+?)\.(ActiveCfg|Build\.0|Deploy\.0)\s*=\s*(.+?)\s*$/.exec(line);
    const it = c && byId.get(c[1].toUpperCase());
    if (!it) continue;
    const e = it.cfgMap[c[2]] || (it.cfgMap[c[2]] = { cfg: '', plat: '', build: false, deploy: false });
    const [pcfg, pplat = ''] = c[4].split('|');
    if (c[3] === 'ActiveCfg') { e.cfg = pcfg; e.plat = pplat; } else if (c[3] === 'Build.0') e.build = true; else e.deploy = true;
    if (!e.cfg) { e.cfg = pcfg; e.plat = pplat; }
  }
  // Project Dependencies (build order without a project reference)
  const blockRe = /^Project\("\{[0-9A-F-]+\}"\)\s*=\s*"[^"]*",\s*"[^"]*",\s*"\{([0-9A-F-]+)\}"[^\n]*\n([\s\S]*?)^EndProject/gim;
  while ((m = blockRe.exec(text))) {
    const it = byId.get(m[1].toUpperCase());
    const dep = /ProjectSection\(ProjectDependencies\)[^\n]*\n([\s\S]*?)EndProjectSection/i.exec(m[2]);
    if (!it || !dep) continue;
    for (const d of dep[1].matchAll(/\{([0-9A-Fa-f-]+)\}\s*=/g)) { const t = byId.get(d[1].toUpperCase()); if (t) it.deps.push(t.path); }
  }
  return { items, configurations: configs.length ? configs : ['Debug', 'Release'], solutionConfigs: solutionConfigs.length ? solutionConfigs : ['Debug|Any CPU', 'Release|Any CPU'] };
}

// ---------------- .slnx (XML format, .NET 9+) ----------------
function parseSlnx(text, slnPath) {
  const dir = rp.dirname(slnPath);
  const items = [];
  const stack = []; // open <Folder> ids
  const configs = [];
  const platforms = [];
  const tagRe = /<(\/?)(Folder|Project|BuildType|Platform|Build|Deploy|BuildDependency)\b([^>]*?)(\/?)>/gi;
  const attr = (s, n) => { const a = new RegExp(`\\b${n}\\s*=\\s*"([^"]*)"`, 'i').exec(s); return a ? xmlUnescape(a[1]) : null; };
  let m;
  let proj = null; // the open <Project> (its configuration rules and build dependencies)
  while ((m = tagRe.exec(text))) {
    const [, closing, tag, attrs, selfClosing] = m;
    const t = tag.toLowerCase();
    if (!closing && proj && ['buildtype', 'platform', 'build', 'deploy'].includes(t)) { proj.rules.push({ kind: t, solution: attr(attrs, 'Solution') || '*|*', project: attr(attrs, 'Project') || '' }); continue; }
    if (!closing && proj && t === 'builddependency') { const d = attr(attrs, 'Project'); if (d) proj.depRels.push(d); continue; }
    if (t === 'buildtype') { const n = attr(attrs, 'Name'); if (n && !configs.includes(n)) configs.push(n); continue; }
    if (t === 'platform') { const n = attr(attrs, 'Name'); if (n && !platforms.includes(n)) platforms.push(n); continue; }
    if (t === 'build' || t === 'deploy' || t === 'builddependency') continue;
    if (closing) { if (t === 'folder') stack.pop(); if (t === 'project') proj = null; continue; }
    if (t === 'folder') {
      const full = attr(attrs, 'Name') || '/';
      const name = full.split('/').filter(Boolean).pop() || full;
      // a folder's parent is the folder whose name is its path prefix ("/src/" contains "/src/tests/")
      const parentPath = `/${full.split('/').filter(Boolean).slice(0, -1).join('/')}/`.replace('//', '/');
      const parent = items.find((i) => i.type === 'folder' && i.id === parentPath.toUpperCase());
      items.push({ type: 'folder', name, id: full.toUpperCase(), parent: parent ? parent.id : (stack.length ? stack[stack.length - 1] : null) });
      if (!selfClosing) stack.push(full.toUpperCase());
    } else if (t === 'project') {
      const rel = attr(attrs, 'Path');
      if (!rel) continue;
      const p = rp.resolve(dir, rel);
      const it = { type: 'project', name: path.basename(p).replace(/\.\w+$/, ''), id: rel.toUpperCase(), parent: stack.length ? stack[stack.length - 1] : null, path: p, lang: langOf(rel), rules: [], depRels: [] };
      items.push(it);
      if (!selfClosing) proj = it;
    }
  }
  const buildTypes = configs.length ? configs : ['Debug', 'Release'];
  const plats = platforms.length ? platforms : ['Any CPU'];
  const solutionConfigs = [];
  for (const b of buildTypes) for (const pl of plats) solutionConfigs.push(`${b}|${pl}`);
  for (const it of items.filter((i) => i.type === 'project')) {
    it.cfgMap = slnxMap(it.rules, solutionConfigs);
    it.deps = it.depRels.map((r) => rp.resolve(dir, r));
    delete it.rules; delete it.depRels;
  }
  return { items, configurations: buildTypes, solutionConfigs };
}
// .slnx rules ("Release|*", "*|x64", "Debug|Any CPU"; later rules win) -> the same per-configuration map as a .sln
const slnxMatch = (pattern, sc) => {
  const [pb, pp = '*'] = pattern.split('|');
  const [b, pl] = sc.split('|');
  return (pb === '*' || pb.toLowerCase() === b.toLowerCase()) && (pp === '*' || pp.toLowerCase() === pl.toLowerCase());
};
function slnxMap(rules, solutionConfigs) {
  const map = {};
  for (const sc of solutionConfigs) {
    const [b] = sc.split('|');
    const e = { cfg: b, plat: 'Any CPU', build: true, deploy: false };
    for (const r of rules) {
      if (!slnxMatch(r.solution, sc)) continue;
      if (r.kind === 'buildtype') e.cfg = r.project;
      else if (r.kind === 'platform') e.plat = r.project;
      else if (r.kind === 'build') e.build = !/^false$/i.test(r.project);
      else if (r.kind === 'deploy') e.deploy = !/^false$/i.test(r.project);
    }
    map[sc] = e;
  }
  return map;
}

// ---------------- project files ----------------
function parseProject(text, projPath) {
  const tag = (n) => { const m = new RegExp(`<${n}>([^<]*)</${n}>`, 'i').exec(text); return m ? m[1].trim() : ''; };
  const sdkM = /<Project\b[^>]*\bSdk\s*=\s*"([^"]+)"/i.exec(text);
  const sdk = sdkM ? sdkM[1] : '';
  const frameworks = (tag('TargetFrameworks') || tag('TargetFramework')).split(';').map((s) => s.trim()).filter(Boolean);
  const outputType = tag('OutputType') || (/Microsoft\.NET\.Sdk\.(Web|Worker)/i.test(sdk) ? 'Exe' : 'Library');
  const packages = [];
  const pkgRe = /<PackageReference\b([^>]*?)(?:\/>|>([\s\S]*?)<\/PackageReference>)/gi;
  let m;
  while ((m = pkgRe.exec(text))) {
    const id = /\bInclude\s*=\s*"([^"]+)"/i.exec(m[1]);
    if (!id) continue;
    const vAttr = /\bVersion\s*=\s*"([^"]+)"/i.exec(m[1]);
    const vEl = m[2] && /<Version>([^<]+)<\/Version>/i.exec(m[2]);
    packages.push({ id: id[1], version: vAttr ? vAttr[1] : vEl ? vEl[1].trim() : '' });
  }
  const refs = [];
  const refRe = /<ProjectReference\b[^>]*\bInclude\s*=\s*"([^"]+)"/gi;
  while ((m = refRe.exec(text))) refs.push(rp.resolve(rp.dirname(projPath), m[1]));
  const isTest = /<IsTestProject>\s*true/i.test(text) || packages.some((p) => /^Microsoft\.NET\.Test\.Sdk$/i.test(p.id));
  const kind = isTest ? 'test'
    : /Sdk\.Web/i.test(sdk) ? 'web'
    : /<UseWPF>\s*true/i.test(text) ? 'wpf'
    : /<UseWindowsForms>\s*true/i.test(text) ? 'winforms'
    : /<UseMaui>\s*true/i.test(text) ? 'maui'
    : /Sdk\.Worker/i.test(sdk) ? 'worker'
    : /^(Exe|WinExe)$/i.test(outputType) ? 'console' : 'library';
  // items taken out of the default globs (Exclude From Project): <Compile Remove="x" />
  const removes = [];
  const rmRe = /<(Compile|None|Content|EmbeddedResource)\b[^>]*\bRemove\s*=\s*"([^"]+)"/gi;
  while ((m = rmRe.exec(text))) for (const pat of xmlUnescape(m[2]).split(';').map((x) => x.trim()).filter(Boolean)) removes.push({ type: m[1], pattern: pat.replace(/\//g, '\\') });
  return {
    removes, userSecretsId: tag('UserSecretsId') || null,
    path: projPath, name: tag('AssemblyName') || path.basename(projPath).replace(/\.\w+$/, ''),
    rootNamespace: tag('RootNamespace') || path.basename(projPath).replace(/\.\w+$/, '').replace(/[^\w.]/g, '_'),
    sdk, frameworks, outputType, kind, packages, references: refs, lang: langOf(projPath),
    sharedRefs: sharedImports(text, projPath).map(projitemsToShproj),
    runnable: /^(Exe|WinExe)$/i.test(outputType) && !isTest
  };
}


// ---------------- Shared projects (.shproj + .projitems), as Visual Studio makes them ----------------
// A shared project is not built itself: projects that reference it import its .projitems
// (<Import Project="..\Shared\Shared.projitems" Label="Shared" />) and compile its items as their own.
const SHARED_GUID = 'D954291E-2A0B-460D-934E-DC6B0785DB48';
const THIS_DIR = '$(MSBuildThisFileDirectory)';
// items of a .projitems: [{ type, rel }] (rel: relative to the .projitems folder, backslashes)
function parseProjitems(text) {
  const out = [];
  const re = /<(\w+)\b[^>]*?\bInclude\s*=\s*"([^"]+)"[^>]*?\/?>/g;
  let m;
  while ((m = re.exec(text))) {
    if (/^(Import|Project|PropertyGroup|ItemGroup)$/i.test(m[1])) continue;
    const inc = xmlUnescape(m[2]);
    out.push({ type: m[1], rel: (inc.startsWith(THIS_DIR) ? inc.slice(THIS_DIR.length) : inc).replace(/\//g, '\\') });
  }
  return out;
}
// the .projitems a .shproj imports (Label="Shared"), resolved
function sharedImports(text, fromPath) {
  const out = [];
  const re = /<Import\b[^>]*\bProject\s*=\s*"([^"]+\.projitems)"[^>]*>/gi;
  let m;
  while ((m = re.exec(text))) if (/\bLabel\s*=\s*"Shared"/i.test(m[0])) out.push(rp.resolve(rp.dirname(fromPath), xmlUnescape(m[1]).replace(/\\/g, '/')));
  return out;
}
const projitemsToShproj = (pi) => pi.replace(/\.projitems$/i, '.shproj');
async function sharedProjectInfo(shproj, text) {
  const pi = sharedImports(text, shproj)[0] || shproj.replace(/\.shproj$/i, '.projitems');
  const piText = await rp.read(pi).catch(() => '');
  const ns = (/<Import_RootNamespace>([^<]*)<\/Import_RootNamespace>/i.exec(piText) || [])[1];
  const name = path.basename(shproj.replace(/\\/g, '/')).replace(/\.shproj$/i, '');
  return {
    path: shproj, name, kind: 'shared', lang: /CodeSharing\.VisualBasic/i.test(text) ? 'vb' : 'csharp', shared: true, projitems: pi,
    items: parseProjitems(piText), rootNamespace: (ns || name).trim(), frameworks: [], packages: [], references: [], sharedRefs: [], removes: [], runnable: false, sdk: '', outputType: ''
  };
}
// adds (or removes) one item of a shared project; a folder removes everything under it
function setSharedItem(text, rel, include, type) {
  const eol = eolOf(text);
  rel = rel.replace(/\//g, '\\');
  const has = parseProjitems(text).some((i) => i.rel.toLowerCase() === rel.toLowerCase());
  if (include) {
    if (has) return text;
    const t = type || (/\.(cs|vb)$/i.test(rel) ? 'Compile' : /\.resx$/i.test(rel) ? 'EmbeddedResource' : 'None');
    const line = `    <${t} Include="${xmlEscape(THIS_DIR + rel)}" />`;
    // into the ItemGroup that has items already, else the last ItemGroup without a Label, else a new one
    const groups = [...text.matchAll(/<ItemGroup\b([^>]*)>([\s\S]*?)<\/ItemGroup>/gi)].filter((g) => !/\bLabel\s*=/i.test(g[1]));
    const g = groups.find((x) => /Include\s*=/.test(x[2])) || groups[groups.length - 1];
    if (g) {
      const close = g.index + g[0].lastIndexOf('</ItemGroup>');
      const ls = text.lastIndexOf('\n', close - 1) + 1;
      return text.slice(0, ls) + line + eol + text.slice(ls);
    }
    const close = text.lastIndexOf('</Project>');
    return `${text.slice(0, close)}  <ItemGroup>${eol}${line}${eol}  </ItemGroup>${eol}${text.slice(close)}`;
  }
  const low = rel.toLowerCase();
  return text.replace(/[ \t]*<(\w+)\b[^>]*?\bInclude\s*=\s*"([^"]+)"[^>]*?(?:\/>|>[\s\S]*?<\/\1>)[ \t]*\r?\n/g, (all, tag, inc) => {
    if (/^(Import|Project)$/i.test(tag)) return all;
    const i = xmlUnescape(inc);
    const r = (i.startsWith(THIS_DIR) ? i.slice(THIS_DIR.length) : i).replace(/\//g, '\\').toLowerCase();
    return r === low || r.startsWith(`${low}\\`) ? '' : all;
  });
}
// a project's reference to a shared project (Visual Studio's Add > Shared Project Reference)
function setSharedReference(text, projPath, projitems, add) {
  const eol = eolOf(text);
  const rel = rp.relative(rp.dirname(projPath), projitems).replace(/\//g, '\\');
  const target = projitems.replace(/\\/g, '/').toLowerCase();
  const has = sharedImports(text, projPath).some((x) => x.replace(/\\/g, '/').toLowerCase() === target);
  if (add) {
    if (has) return text;
    const close = text.lastIndexOf('</Project>');
    if (close < 0) throw new Error('not an MSBuild project file');
    const ls = text.lastIndexOf('\n', close - 1) + 1;
    return `${text.slice(0, ls).replace(/\s*$/, '')}${eol}${eol}  <Import Project="${xmlEscape(rel)}" Label="Shared" />${eol}${eol}${text.slice(ls)}`;
  }
  return text.replace(/(\r?\n)?[ \t]*<Import\b[^>]*\bProject\s*=\s*"([^"]+\.projitems)"[^>]*\/>[ \t]*(?=\r?\n)/gi, (all, _nl, p) => (/\bLabel\s*=\s*"Shared"/i.test(all) && rp.resolve(rp.dirname(projPath), xmlUnescape(p).replace(/\\/g, '/')).replace(/\\/g, '/').toLowerCase() === target ? '' : all))
    .replace(new RegExp(`(${eol}){3,}`, 'g'), `${eol}${eol}`);
}
// a new shared project: Name/Name.shproj + Name/Name.projitems (Visual Studio's "Shared Project" template)
function sharedProjectFiles(name, guid, lang = 'csharp', eol = '\r\n') {
  const lg = lang === 'vb' ? 'VisualBasic' : 'CSharp';
  const shproj = ['<?xml version="1.0" encoding="utf-8"?>', '<Project ToolsVersion="15.0" DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
    '  <PropertyGroup Label="Globals">', `    <ProjectGuid>{${guid}}</ProjectGuid>`, '    <MinimumVisualStudioVersion>14.0</MinimumVisualStudioVersion>', '  </PropertyGroup>',
    '  <Import Project="$(MSBuildExtensionsPath)\\$(MSBuildToolsVersion)\\Microsoft.Common.props" Condition="Exists(\'$(MSBuildExtensionsPath)\\$(MSBuildToolsVersion)\\Microsoft.Common.props\')" />',
    '  <Import Project="$(MSBuildExtensionsPath32)\\Microsoft\\VisualStudio\\v$(VisualStudioVersion)\\CodeSharing\\Microsoft.CodeSharing.Common.Default.props" />',
    '  <Import Project="$(MSBuildExtensionsPath32)\\Microsoft\\VisualStudio\\v$(VisualStudioVersion)\\CodeSharing\\Microsoft.CodeSharing.Common.props" />',
    '  <PropertyGroup />', `  <Import Project="${xmlEscape(name)}.projitems" Label="Shared" />`,
    `  <Import Project="$(MSBuildExtensionsPath32)\\Microsoft\\VisualStudio\\v$(VisualStudioVersion)\\CodeSharing\\Microsoft.CodeSharing.${lg}.targets" />`, '</Project>', ''].join(eol);
  const projitems = ['<?xml version="1.0" encoding="utf-8"?>', '<Project xmlns="http://schemas.microsoft.com/developer/msbuild/2003">', '  <PropertyGroup>',
    '    <MSBuildAllProjects Condition="\'$(MSBuildVersion)\' == \'\' Or \'$(MSBuildVersion)\' &lt; \'16.0\'">$(MSBuildAllProjects);$(MSBuildThisFileFullPath)</MSBuildAllProjects>',
    '    <HasSharedItems>true</HasSharedItems>', `    <SharedGUID>${guid.toLowerCase()}</SharedGUID>`, '  </PropertyGroup>', '  <PropertyGroup Label="Configuration">',
    `    <Import_RootNamespace>${xmlEscape(name.replace(/[^\w.]/g, '_'))}</Import_RootNamespace>`, '  </PropertyGroup>', '  <ItemGroup>', '  </ItemGroup>', '</Project>', ''].join(eol);
  return { shproj, projitems };
}
// a project entry added to a .sln (shared projects have no configuration rows) / .slnx
function addProjectToSln(text, typeGuid, name, rel, guid) {
  const eol = eolOf(text);
  const entry = `Project("{${typeGuid}}") = "${name}", "${rel.replace(/\//g, '\\')}", "{${guid.toUpperCase()}}"${eol}EndProject${eol}`;
  const i = text.search(/^Global\s*$/m);
  return i < 0 ? text + entry : text.slice(0, i) + entry + text.slice(i);
}
function addProjectToSlnx(text, rel) {
  const eol = eolOf(text);
  const close = text.lastIndexOf('</Solution>');
  if (close < 0) throw new Error('not a .slnx solution');
  const ls = text.lastIndexOf('\n', close - 1) + 1;
  return `${text.slice(0, ls)}  <Project Path="${xmlEscape(rel.replace(/\\/g, '/'))}" />${eol}${text.slice(ls)}`;
}
async function newSharedProject(slnPath, dir, name, lang) {
  const guid = require('crypto').randomUUID().toUpperCase();
  const folder = rp.resolve(dir, name);
  const shproj = rp.resolve(folder, `${name}.shproj`);
  if (await rp.exists(shproj)) throw new Error(`${name}.shproj already exists`);
  const slnText = slnPath ? await rp.read(slnPath) : '';
  const f = sharedProjectFiles(name, guid, lang, slnText ? eolOf(slnText) : '\r\n');
  await rp.write(shproj, f.shproj);
  await rp.write(rp.resolve(folder, `${name}.projitems`), f.projitems);
  if (slnPath) {
    const rel = rp.relative(rp.dirname(slnPath), shproj);
    await rp.write(slnPath, /\.slnx$/i.test(slnPath) ? addProjectToSlnx(slnText, rel) : addProjectToSln(slnText, SHARED_GUID, name, rel, guid));
  }
  return { ok: true, path: shproj };
}

async function projectInfo(projPath) {
  try {
    const text = await rp.read(projPath);
    if (/\.shproj$/i.test(projPath)) return await sharedProjectInfo(projPath, text);
    return parseProject(text, projPath);
  }
  catch (e) { return { path: projPath, name: path.basename(projPath).replace(/\.\w+$/, ''), error: `Project file not found or unreadable (${e.code || e.message})`, frameworks: [], packages: [], references: [], kind: 'missing', lang: langOf(projPath), runnable: false }; }
}

// a solution filter (.slnf, Visual Studio 16.7+): { "solution": { "path": "..\\Shop.sln", "projects": ["src\\Api\\Api.csproj"] } }
function parseSlnf(text, slnfPath) {
  const j = JSON.parse(text.replace(/^\uFEFF/, ''));
  const sol = j && j.solution;
  if (!sol || typeof sol.path !== 'string') throw new Error('not a solution filter (no "solution.path")');
  const slnPath = rp.resolve(rp.dirname(slnfPath), sol.path);
  return { slnPath, projects: (sol.projects || []).map((rel) => rp.resolve(rp.dirname(slnPath), rel)) };
}
function slnfText(slnfPath, slnPath, projectPaths) {
  const slnDir = rp.dirname(slnPath);
  return `${JSON.stringify({ solution: { path: rp.relative(rp.dirname(slnfPath), slnPath), projects: projectPaths.map((p) => rp.relative(slnDir, p)) } }, null, 2)}\n`;
}

async function loadSolution(slnPath) {
  if (/\.slnf$/i.test(slnPath)) {
    const f = parseSlnf(await rp.read(slnPath), slnPath);
    const m = await loadSolution(f.slnPath);
    return { ...m, filterPath: slnPath, filterName: path.basename(slnPath).replace(/\.slnf$/i, ''), filter: f.projects };
  }
  const text = await rp.read(slnPath);
  const format = /\.slnx$/i.test(slnPath) ? 'slnx' : 'sln';
  const parsed = format === 'slnx' ? parseSlnx(text, slnPath) : parseSln(text, slnPath);
  for (const it of parsed.items) if (it.type === 'project') it.info = await projectInfo(it.path);
  return { path: slnPath, name: path.basename(slnPath).replace(/\.slnx?$/i, ''), format, ...parsed };
}

async function findSolutions(root) {
  if (remote.isRemote(root)) { const r = remote.parseUri(root).path; const l = await remote.findFiles(root, ['*.sln', '*.slnx'], 1).catch(() => []); return l.sort((a, b) => (rp.dirname(a).endsWith(r) ? 0 : 1) - (rp.dirname(b).endsWith(r) ? 0 : 1) || a.localeCompare(b)); }
  const out = [];
  async function walk(dir, depth) {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isFile() && /\.slnx?$/i.test(e.name)) out.push(path.join(dir, e.name));
      else if (e.isDirectory() && depth > 0 && !/^(node_modules|bin|obj|\.git|\.vs)$/i.test(e.name)) await walk(path.join(dir, e.name), depth - 1);
    }
  }
  await walk(root, 1);
  // solutions in the folder itself first, then by name
  return out.sort((a, b) => (path.dirname(a) === root ? 0 : 1) - (path.dirname(b) === root ? 0 : 1) || a.localeCompare(b));
}

// ---------------- dotnet CLI helpers ----------------
function run(cmd, cwd) {
  if (remote.isRemote(cwd)) return remote.runCapture(cwd, cmd, { DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_CLI_UI_LANGUAGE: 'en' }).catch((e) => ({ ok: false, code: -1, stdout: '', stderr: e.message }));
  return new Promise((resolve) => exec(cmd, { cwd, windowsHide: true, timeout: 600000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_CLI_UI_LANGUAGE: 'en' } },
    (err, stdout, stderr) => resolve({ ok: !err, code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: stdout || '', stderr: stderr || (err && !stdout ? err.message : '') })));
}

let sdkCache = null;
async function sdks() {
  if (sdkCache) return sdkCache;
  const r = await run('dotnet --list-sdks');
  if (!r.ok) return { installed: false, versions: [], frameworks: [] };
  const versions = r.stdout.split(/\r?\n/).map((l) => (/^(\d+\.\d+\.\d+\S*)/.exec(l.trim()) || [])[1]).filter(Boolean);
  const majors = [...new Set(versions.map((v) => +v.split('.')[0]))].filter((n) => n >= 6).sort((a, b) => b - a);
  sdkCache = { installed: true, versions, frameworks: majors.map((n) => `net${n}.0`) };
  return sdkCache;
}

let templateCache = null;
async function templates() {
  if (templateCache) return templateCache;
  const r = await run('dotnet new list');
  // the table's "Short Name" column; several names can share a row ("webapp,razor")
  const names = new Set();
  for (const line of r.stdout.split(/\r?\n/)) {
    const cols = line.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
    if (cols.length >= 3 && !/^-+$/.test(cols[1])) for (const n of cols[1].split(',')) names.add(n.trim().toLowerCase());
  }
  templateCache = { ok: r.ok, names: [...names] };
  return templateCache;
}

// ---------------- NuGet (v3 protocol) ----------------
const feedCache = new Map();
async function fetchJson(url) {
  const { net } = require('electron');
  const res = await net.fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}
async function feed() {
  const s = await settings.read();
  const source = s.nugetSource || 'https://api.nuget.org/v3/index.json';
  if (feedCache.has(source)) return feedCache.get(source);
  const index = await fetchJson(source);
  const find = (type) => { const r = (index.resources || []).find((x) => String(x['@type']).startsWith(type)); return r ? r['@id'] : null; };
  const f = { source, search: find('SearchQueryService'), flat: find('PackageBaseAddress') };
  if (!f.search || !f.flat) throw new Error('This NuGet source does not support search');
  feedCache.set(source, f);
  return f;
}
async function nugetSearch(query, prerelease, skip = 0) {
  const f = await feed();
  const url = `${f.search}?q=${encodeURIComponent(query || '')}&skip=${skip}&take=25&prerelease=${!!prerelease}&semVerLevel=2.0.0`;
  const r = await fetchJson(url);
  return (r.data || []).map((p) => ({
    id: p.id, version: p.version, description: p.description || p.summary || '', authors: [].concat(p.authors || []).join(', '),
    downloads: p.totalDownloads || 0, verified: !!p.verified, iconUrl: p.iconUrl || '', projectUrl: p.projectUrl || '',
    versions: (p.versions || []).map((v) => v.version).reverse()
  }));
}
async function nugetVersions(id) {
  const f = await feed();
  const r = await fetchJson(`${f.flat}${id.toLowerCase()}/index.json`);
  return (r.versions || []).slice().reverse(); // newest first
}

// newest stable version (or newest prerelease if allowed)
function newest(versions, prerelease) {
  const list = prerelease ? versions : versions.filter((v) => !v.includes('-'));
  return list.slice().sort(compareVersions).pop() || null;
}
function compareVersions(a, b) {
  const [pa, ra] = a.split('-'); const [pb, rb] = b.split('-');
  const na = pa.split('.').map(Number); const nb = pb.split('.').map(Number);
  for (let i = 0; i < Math.max(na.length, nb.length); i++) { const d = (na[i] || 0) - (nb[i] || 0); if (d) return d; }
  if (ra && !rb) return -1; if (!ra && rb) return 1;
  return (ra || '').localeCompare(rb || '');
}

// ---------------- editing project files (Properties, Exclude / Include, User Secrets) ----------------
const lineIndent = (text, at) => { const ls = text.lastIndexOf('\n', at - 1) + 1; return /^[ \t]*/.exec(text.slice(ls))[0]; };
const eolOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');
// Per-configuration values (Properties ▸ Build with a configuration chosen) live in PropertyGroups with a Condition,
// written the way Visual Studio writes them: Condition="'$(Configuration)|$(Platform)'=='Debug|AnyCPU'".
// cfg: null = the unconditional groups; { config, platform } = the groups for that configuration (platform defaults to AnyCPU).
const normPlat = (p) => String(p || 'AnyCPU').replace(/\s+/g, '').toLowerCase();
function conditionFor(cond, cfg) {
  const c = xmlUnescape(cond).replace(/\s+/g, '');
  let m = /^'\$\(Configuration\)\|\$\(Platform\)'=='([^'|]*)\|([^']*)'$/i.exec(c);
  if (m) return m[1].toLowerCase() === cfg.config.toLowerCase() && normPlat(m[2]) === normPlat(cfg.platform);
  m = /^'\$\(Configuration\)'=='([^']*)'$/i.exec(c);
  return !!m && m[1].toLowerCase() === cfg.config.toLowerCase();
}
// [{ start, end (of </PropertyGroup>), open (after the start tag), inner }]
function propertyGroups(text, cfg) {
  const out = [];
  const re = /<PropertyGroup\b([^>]*)>([\s\S]*?)<\/PropertyGroup>/gi;
  let m;
  while ((m = re.exec(text))) {
    const cond = /\bCondition\s*=\s*"([^"]*)"/i.exec(m[1]);
    if (cfg ? cond && conditionFor(cond[1], cfg) : !cond) out.push({ start: m.index, end: m.index + m[0].length - '</PropertyGroup>'.length, open: m.index + m[0].indexOf('>') + 1, inner: m[2] });
  }
  return out;
}
const plainPropertyGroups = (text) => propertyGroups(text, null);
// reads simple properties from the matching PropertyGroups (the last one wins, like MSBuild)
function readProps(text, names, cfg = null) {
  const out = {};
  for (const g of propertyGroups(text, cfg)) for (const n of names) { const m = new RegExp(`<${n}>([^<]*)</${n}>`, 'i').exec(g.inner); if (m) out[n] = xmlUnescape(m[1].trim()); }
  return out;
}
// sets (or removes, for '' / null) properties, keeping the file's formatting; new ones go to the first matching PropertyGroup
// (for a configuration with none: a new group after the last unconditional one). An emptied configuration group is removed.
function setProps(text, props, cfg = null) {
  const eol = eolOf(text);
  for (const [name, raw] of Object.entries(props)) {
    const value = raw == null ? '' : String(raw).trim();
    const groups = propertyGroups(text, cfg);
    let done = false;
    for (let gi = groups.length - 1; gi >= 0 && !done; gi--) {
      const g = groups[gi];
      const re = new RegExp(`([ \\t]*)<${name}>[^<]*</${name}>[ \\t]*(\\r?\\n)?`, 'i');
      const seg = text.slice(g.open, g.end);
      const m = re.exec(seg);
      if (!m) continue;
      const at = g.open + m.index;
      text = value ? text.slice(0, at) + `${m[1]}<${name}>${xmlEscape(value)}</${name}>${m[2] || ''}` + text.slice(at + m[0].length) : text.slice(0, at) + text.slice(at + m[0].length);
      done = true;
    }
    if (done || !value) continue;
    if (groups.length) {
      const g = groups[0];
      const closeIndent = lineIndent(text, g.end);
      const inner = /\n([ \t]+)</.exec(g.inner);
      const ind = inner ? inner[1] : `${closeIndent}  `;
      // insert before the line holding </PropertyGroup>
      const ls = text.lastIndexOf('\n', g.end - 1) + 1;
      const before = /^[ \t]*$/.test(text.slice(ls, g.end)) ? ls : g.end;
      text = text.slice(0, before) + (before === g.end ? eol : '') + `${ind}<${name}>${xmlEscape(value)}</${name}>${eol}` + (before === g.end ? closeIndent : '') + text.slice(before);
    } else if (cfg) {
      const plat = String(cfg.platform || 'AnyCPU').replace(/\s+/g, '');
      const groupXml = `  <PropertyGroup Condition="'$(Configuration)|$(Platform)'=='${xmlEscape(cfg.config)}|${xmlEscape(plat)}'">${eol}    <${name}>${xmlEscape(value)}</${name}>${eol}  </PropertyGroup>`;
      const last = text.lastIndexOf('</PropertyGroup>');
      if (last >= 0) {
        const at = last + '</PropertyGroup>'.length;
        text = text.slice(0, at) + `${eol}${eol}${groupXml}` + text.slice(at);
      } else {
        const p = /<Project\b[^>]*>/i.exec(text);
        if (!p) throw new Error('not an MSBuild project file');
        const at = p.index + p[0].length;
        text = text.slice(0, at) + `${eol}${eol}${groupXml}` + text.slice(at);
      }
    } else {
      const p = /<Project\b[^>]*>/i.exec(text);
      if (!p) throw new Error('not an MSBuild project file');
      const at = p.index + p[0].length;
      text = text.slice(0, at) + `${eol}${eol}  <PropertyGroup>${eol}    <${name}>${xmlEscape(value)}</${name}>${eol}  </PropertyGroup>` + text.slice(at);
    }
  }
  if (cfg) {
    // a configuration group left empty goes away (with the blank line before it)
    text = text.replace(/(\r?\n)?[ \t]*\r?\n[ \t]*<PropertyGroup\b([^>]*)>\s*<\/PropertyGroup>[ \t]*/gi, (all, _nl, attrs) => {
      const c = /\bCondition\s*=\s*"([^"]*)"/i.exec(attrs);
      return c && conditionFor(c[1], cfg) ? '' : all;
    });
  }
  return text;
}
// the configurations a project file mentions in its conditions (besides Debug / Release)
function projectConfigs(text) {
  const out = new Set();
  const re = /'\$\(Configuration\)(?:\|\$\(Platform\))?'\s*==\s*'([^'|]+)/gi;
  let m;
  while ((m = re.exec(xmlUnescape(text)))) out.add(m[1]);
  return [...out];
}

// ---------------- Signing: a new strong name key (.snk), like Visual Studio's "New..." ----------------
// The .snk format is a Windows CryptoAPI PRIVATEKEYBLOB of an RSA key (little-endian numbers).
function snkBlob(bits = 1024) {
  const { generateKeyPairSync } = require('crypto');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: bits, publicExponent: 65537 });
  const jwk = privateKey.export({ format: 'jwk' });
  const le = (b64, len) => {
    const be = Buffer.from(b64, 'base64url');
    const out = Buffer.alloc(len);
    for (let i = 0; i < be.length && i < len; i++) out[i] = be[be.length - 1 - i];
    return out;
  };
  const head = Buffer.alloc(20);
  head.writeUInt8(0x07, 0); // PRIVATEKEYBLOB
  head.writeUInt8(0x02, 1); // version
  head.writeUInt16LE(0, 2);
  head.writeUInt32LE(0x00002400, 4); // CALG_RSA_SIGN
  head.write('RSA2', 8, 'ascii');
  head.writeUInt32LE(bits, 12);
  head.writeUInt32LE(Buffer.from(jwk.e, 'base64url').readUIntBE(0, Buffer.from(jwk.e, 'base64url').length), 16);
  const n = bits / 8;
  const h = bits / 16;
  return Buffer.concat([head, le(jwk.n, n), le(jwk.p, h), le(jwk.q, h), le(jwk.dp, h), le(jwk.dq, h), le(jwk.qi, h), le(jwk.d, n)]);
}

// ---------------- Resources: assembly resources (Properties/Resources.resx) with a strongly typed class ----------------
const RESX_EMPTY = (eol) => ['<?xml version="1.0" encoding="utf-8"?>', '<root>',
  '  <resheader name="resmimetype">', '    <value>text/microsoft-resx</value>', '  </resheader>',
  '  <resheader name="version">', '    <value>2.0</value>', '  </resheader>',
  '  <resheader name="reader">', '    <value>System.Resources.ResXResourceReader, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value>', '  </resheader>',
  '  <resheader name="writer">', '    <value>System.Resources.ResXResourceWriter, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value>', '  </resheader>',
  '</root>', ''].join(eol);
// SDK projects generate the class at build time (Generator MSBuild:Compile + StronglyTyped* metadata): no Designer file to keep in sync
function addResourcesItem(text, rel, ns, lang) {
  if (new RegExp(`<EmbeddedResource\\b[^>]*\\b(?:Update|Include)\\s*=\\s*"${rel.replace(/[\\.]/g, (c) => `\\${c}`)}"`, 'i').test(text)) return text;
  const eol = eolOf(text);
  const item = [`  <ItemGroup>`, `    <EmbeddedResource Update="${xmlEscape(rel)}">`, '      <Generator>MSBuild:Compile</Generator>',
    `      <StronglyTypedFileName>$(IntermediateOutputPath)\\${xmlEscape(rel.replace(/\.resx$/i, `.Designer.${lang === 'VB' ? 'vb' : 'cs'}`).split('\\').pop())}</StronglyTypedFileName>`,
    `      <StronglyTypedLanguage>${lang}</StronglyTypedLanguage>`, `      <StronglyTypedNamespace>${xmlEscape(ns)}</StronglyTypedNamespace>`,
    `      <StronglyTypedClassName>${xmlEscape(rel.split('\\').pop().replace(/\.resx$/i, ''))}</StronglyTypedClassName>`, '    </EmbeddedResource>', '  </ItemGroup>'].join(eol);
  const close = text.lastIndexOf('</Project>');
  if (close < 0) throw new Error('not an MSBuild project file');
  const ls = text.lastIndexOf('\n', close - 1) + 1;
  return `${text.slice(0, ls).replace(/\s*$/, '')}${eol}${eol}${item}${eol}${eol}${text.slice(ls)}`;
}
async function addResources(projPath) {
  const dir = rp.dirname(projPath);
  const resx = rp.resolve(dir, 'Properties\\Resources.resx');
  let text = await rp.read(projPath);
  const eol = eolOf(text);
  const exists = await rp.exists(resx);
  if (!exists) await rp.write(resx, RESX_EMPTY(eol));
  const props = readProps(text, ['RootNamespace', 'AssemblyName']);
  const base = props.RootNamespace || props.AssemblyName || path.basename(projPath.replace(/\\/g, '/')).replace(/\.\w+proj$/i, '');
  const lang = /\.vbproj$/i.test(projPath) ? 'VB' : 'CSharp';
  const out = /\.(cs|vb)proj$/i.test(projPath) ? addResourcesItem(text, 'Properties\\Resources.resx', lang === 'VB' ? base : `${base}.Properties`, lang) : text;
  if (out !== text) await rp.write(projPath, out);
  return { ok: true, path: resx, created: !exists, changed: out !== text };
}

// the item types Visual Studio writes for Exclude From Project
function removeTypesFor(rel, isDir, sdk) {
  if (isDir) return ['Compile', 'Content', 'EmbeddedResource', 'None'];
  const e = path.extname(rel).toLowerCase();
  if (e === '.cs' || e === '.fs' || e === '.vb') return ['Compile'];
  if (e === '.resx') return ['EmbeddedResource'];
  if (/Sdk\.(Web|Razor|BlazorWebAssembly)/i.test(sdk || '') && (/^wwwroot[\\/]/i.test(rel) || ['.json', '.config', '.cshtml', '.razor'].includes(e))) return ['Content'];
  return ['None'];
}
// Exclude From Project: <Compile Remove="Folder\Old.cs" /> (folders: Folder\**) in an ItemGroup of their own
function excludeItem(text, rel, isDir, sdk) {
  rel = rel.replace(/\//g, '\\').replace(/\\+$/, '');
  const pattern = isDir ? `${rel}\\**` : rel;
  const types = removeTypesFor(rel, isDir, sdk);
  const eol = eolOf(text);
  const have = parseProject(text, 'x.csproj').removes;
  const lines = types.filter((t) => !have.some((r) => r.type.toLowerCase() === t.toLowerCase() && r.pattern.toLowerCase() === pattern.toLowerCase())).map((t) => `    <${t} Remove="${xmlEscape(pattern)}" />`);
  if (!lines.length) return text;
  const end = text.search(/<\/Project>\s*$/i);
  if (end < 0) throw new Error('not an MSBuild project file');
  // the last ItemGroup holding only Remove items (one Exclude after another, as Visual Studio groups them)
  const groups = [...text.slice(0, end).matchAll(/<ItemGroup>([\s\S]*?)<\/ItemGroup>/gi)];
  const last = groups[groups.length - 1];
  if (last && /^\s*$/.test(text.slice(last.index + last[0].length, end)) && last[1].trim() && last[1].split(/\r?\n/).every((l) => !l.trim() || /^\s*<(Compile|None|Content|EmbeddedResource)\s+Remove="[^"]*"\s*\/>\s*$/i.test(l))) {
    const at = last.index + last[0].length - '</ItemGroup>'.length;
    const ls = text.lastIndexOf('\n', at - 1) + 1;
    return `${text.slice(0, ls)}${lines.join(eol)}${eol}${text.slice(ls)}`;
  }
  const pre = text.slice(0, end).replace(/\s*$/, '');
  // the whitespace before </Project> stays as it was, so Include In Project gives back the same file
  const ws = text.slice(pre.length, end) || eol;
  return `${pre}${eol}${eol}  <ItemGroup>${eol}${lines.join(eol)}${eol}  </ItemGroup>${ws}${text.slice(end)}`;
}
// Include In Project: drops the Remove items that cover the file / folder, and ItemGroups left empty
function includeItem(text, rel, isDir) {
  rel = rel.replace(/\//g, '\\').replace(/\\+$/, '');
  const targets = new Set([rel.toLowerCase(), `${rel}\\**`.toLowerCase(), `${rel}\\**\\*`.toLowerCase()]);
  const covers = (pat) => { const p = pat.replace(/\//g, '\\').toLowerCase(); return targets.has(p) || (isDir && p.startsWith(`${rel.toLowerCase()}\\`)); };
  text = text.replace(/[ \t]*<(Compile|None|Content|EmbeddedResource)\b([^>]*?)\bRemove\s*=\s*"([^"]+)"([^>]*?)\/>[ \t]*\r?\n?/gi, (all, type, a, pats, b) => {
    const keep = xmlUnescape(pats).split(';').map((x) => x.trim()).filter((x) => x && !covers(x));
    if (keep.length === xmlUnescape(pats).split(';').filter((x) => x.trim()).length) return all;
    return keep.length ? all.replace(/\bRemove\s*=\s*"[^"]+"/i, `Remove="${xmlEscape(keep.join(';'))}"`) : '';
  });
  return text.replace(/\r?\n[ \t]*\r?\n[ \t]*<ItemGroup>\s*<\/ItemGroup>[ \t]*/gi, '').replace(/[ \t]*<ItemGroup>\s*<\/ItemGroup>[ \t]*\r?\n?/gi, '');
}
// ---------------- renaming a project (file, solution entry, references in the other projects) ----------------
function renameInSln(text, oldRel, newRel, oldName, newName) {
  return text.replace(/^(Project\("\{[0-9A-F-]+\}"\)\s*=\s*")([^"]*)(",\s*")([^"]*)(")/gim, (all, a, name, b, rel, c) => (rel.toLowerCase() === oldRel.toLowerCase() ? `${a}${name === oldName ? newName : name}${b}${newRel}${c}` : all));
}
function renameInSlnx(text, oldRel, newRel) {
  const o = oldRel.replace(/\\/g, '/').toLowerCase();
  return text.replace(/(<Project\b[^>]*\bPath\s*=\s*")([^"]*)(")/gi, (all, a, rel, c) => (xmlUnescape(rel).replace(/\\/g, '/').toLowerCase() === o ? `${a}${xmlEscape(rel.includes('\\') ? newRel : newRel.replace(/\\/g, '/'))}${c}` : all));
}
function renameReferences(text, oldFile, newFile) {
  return text.replace(/(<ProjectReference\b[^>]*\bInclude\s*=\s*")([^"]*)(")/gi, (all, a, inc, c) => {
    const parts = inc.split(/([\\/])/);
    if (parts[parts.length - 1].toLowerCase() !== oldFile.toLowerCase()) return all;
    parts[parts.length - 1] = newFile;
    return `${a}${parts.join('')}${c}`;
  });
}
async function renameProject(slnPath, projPath, newName, others) {
  newName = String(newName || '').trim();
  if (!/^[\w][\w.-]*$/.test(newName)) return { error: `"${newName}" is not a valid project name` };
  const extn = path.extname(projPath);
  const oldName = path.basename(projPath, extn);
  const dir = rp.dirname(projPath);
  const newPath = remote.isRemote(projPath) ? `${dir}/${newName}${extn}` : path.join(dir, newName + extn);
  if (await rp.exists(newPath)) return { error: `${newName}${extn} already exists` };
  await rp.rename(projPath, newPath);
  const changed = [];
  if (slnPath) {
    const sd = rp.dirname(slnPath);
    const text = await rp.read(slnPath);
    const oldRel = rp.relative(sd, projPath); const newRel = rp.relative(sd, newPath);
    const out = /\.slnx$/i.test(slnPath) ? renameInSlnx(text, oldRel, newRel) : renameInSln(text, oldRel, newRel, oldName, newName);
    if (out !== text) { await rp.write(slnPath, out); changed.push(slnPath); }
  }
  for (const o of others || []) {
    let text; try { text = await rp.read(o); } catch { continue; }
    const out = renameReferences(text, `${oldName}${extn}`, `${newName}${extn}`);
    if (out !== text) { await rp.write(o, out); changed.push(o); }
  }
  return { ok: true, path: newPath, changed };
}

// ---------------- User Secrets: <UserSecretsId> + secrets.json where the .NET configuration reads it ----------------
async function userSecrets(projPath) {
  let text = await rp.read(projPath);
  let id = readProps(text, ['UserSecretsId']).UserSecretsId;
  let created = false;
  if (!id) {
    id = require('crypto').randomUUID();
    text = setProps(text, { UserSecretsId: id });
    await rp.write(projPath, text);
    created = true;
  }
  let file;
  if (remote.isRemote(projPath)) file = `${remote.parseUri(projPath).prefix}${remote.homeOf(projPath)}/.microsoft/usersecrets/${id}/secrets.json`;
  else if (process.platform === 'win32') file = path.join(process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming'), 'Microsoft', 'UserSecrets', id, 'secrets.json');
  else file = path.join(require('os').homedir(), '.microsoft', 'usersecrets', id, 'secrets.json');
  if (!(await rp.exists(file))) await rp.write(file, '{\n}\n');
  return { id, file, created };
}

// ---------------- Configuration Manager / Project Dependencies: writing them back ----------------
// cm = { solutionConfigs: ['Debug|Any CPU', ...], projects: { <project path>: { map: { 'Debug|Any CPU': { cfg, plat, build, deploy } }, deps: [<project path>] } } }
function slnProjects(text, slnPath) {
  const out = [];
  const re = /^Project\("\{([0-9A-F-]+)\}"\)\s*=\s*"([^"]*)",\s*"([^"]*)",\s*"\{([0-9A-F-]+)\}"/gim;
  let m;
  while ((m = re.exec(text))) if (m[1].toUpperCase() !== FOLDER_GUID) out.push({ guid: m[4].toUpperCase(), path: rp.resolve(rp.dirname(slnPath), m[3]) });
  return out;
}
const samePathKey = (p) => String(p).replace(/\\/g, '/').toLowerCase();
function setGlobalSection(text, name, when, lines, eol) {
  const body = lines.map((l) => `\t\t${l}${eol}`).join('');
  const re = new RegExp(`(\\t?GlobalSection\\(${name}\\)[^\\r\\n]*\\r?\\n)[\\s\\S]*?(\\t?EndGlobalSection)`, 'i');
  if (re.test(text)) return text.replace(re, (all, head, end) => (lines.length ? `${head}${body}${end}` : '\u0000DROP\u0000')).replace(/[ \t]*\u0000DROP\u0000[ \t]*\r?\n?/, '');
  if (!lines.length) return text;
  const section = `\tGlobalSection(${name}) = ${when}${eol}${body}\tEndGlobalSection${eol}`;
  if (!/^Global\s*$/m.test(text)) return `${text.replace(/\s*$/, '')}${eol}Global${eol}${section}EndGlobal${eol}`;
  // SolutionConfigurationPlatforms goes first in Global; ProjectConfigurationPlatforms after it (or after SolutionProperties)
  if (name === 'SolutionConfigurationPlatforms') return text.replace(/^(Global[ \t]*\r?\n)/m, `$1${section}`);
  const after = /\tGlobalSection\((SolutionConfigurationPlatforms)\)[\s\S]*?EndGlobalSection[ \t]*\r?\n/i.exec(text);
  return after ? text.slice(0, after.index + after[0].length) + section + text.slice(after.index + after[0].length) : text.replace(/^(Global[ \t]*\r?\n)/m, `$1${section}`);
}
function writeSlnConfig(text, slnPath, cm) {
  const eol = eolOf(text);
  const projs = slnProjects(text, slnPath);
  const find = (p) => cm.projects[Object.keys(cm.projects).find((k) => samePathKey(k) === samePathKey(p))];
  text = setGlobalSection(text, 'SolutionConfigurationPlatforms', 'preSolution', cm.solutionConfigs.map((sc) => `${sc} = ${sc}`), eol);
  const lines = [];
  for (const p of projs) {
    const pm = find(p.path);
    if (!pm || !pm.map) continue;
    for (const sc of cm.solutionConfigs) {
      const e = pm.map[sc];
      if (!e) continue;
      const v = `${e.cfg}|${e.plat || 'Any CPU'}`;
      lines.push(`{${p.guid}}.${sc}.ActiveCfg = ${v}`);
      if (e.build) lines.push(`{${p.guid}}.${sc}.Build.0 = ${v}`);
      if (e.deploy) lines.push(`{${p.guid}}.${sc}.Deploy.0 = ${v}`);
    }
  }
  text = setGlobalSection(text, 'ProjectConfigurationPlatforms', 'postSolution', lines, eol);
  // dependencies: ProjectSection(ProjectDependencies) inside each Project block
  return text.replace(/^(Project\("\{[0-9A-F-]+\}"\)\s*=\s*"[^"]*",\s*"[^"]*",\s*"\{([0-9A-F-]+)\}"[^\r\n]*\r?\n)([\s\S]*?)^(EndProject)/gim, (all, head, guid, body, end) => {
    const me = projs.find((x) => x.guid === guid.toUpperCase());
    const pm = me && find(me.path);
    if (!pm || !pm.deps) return all;
    const rest = body.replace(/\tProjectSection\(ProjectDependencies\)[\s\S]*?EndProjectSection[ \t]*\r?\n/i, '');
    const guids = pm.deps.map((d) => (projs.find((x) => samePathKey(x.path) === samePathKey(d)) || {}).guid).filter(Boolean);
    const sec = guids.length ? `\tProjectSection(ProjectDependencies) = postProject${eol}${guids.map((g) => `\t\t{${g}} = {${g}}${eol}`).join('')}\tEndProjectSection${eol}` : '';
    return `${head}${sec}${rest}${end}`;
  });
}
// .slnx: <Configurations> + per project <BuildType/Platform/Build/Deploy Solution=".." Project=".."/> rules (compacted with *)
// and <BuildDependency Project=".."/>, like `dotnet sln migrate` / Visual Studio write them
function slnxRules(map, solutionConfigs) {
  const bts = [...new Set(solutionConfigs.map((s) => s.split('|')[0]))];
  const pls = [...new Set(solutionConfigs.map((s) => s.split('|')[1]))];
  const rules = [];
  const add = (kind, valueOf, dflt) => {
    const diff = solutionConfigs.filter((sc) => map[sc] && valueOf(map[sc], sc) !== dflt(sc));
    if (!diff.length) return;
    const val = (sc) => valueOf(map[sc], sc);
    const done = new Set();
    // the same value for every solution configuration
    const vals = new Set(diff.map(val));
    if (diff.length === solutionConfigs.length && vals.size === 1) { rules.push({ kind, solution: null, project: val(diff[0]) }); return; }
    for (const b of bts) { // "Release|*"
      const row = pls.map((pl) => `${b}|${pl}`).filter((sc) => solutionConfigs.includes(sc));
      if (row.length > 1 && row.every((sc) => diff.includes(sc) && val(sc) === val(row[0]))) { rules.push({ kind, solution: `${b}|*`, project: val(row[0]) }); row.forEach((sc) => done.add(sc)); }
    }
    for (const pl of pls) { // "*|x64"
      const col = bts.map((b) => `${b}|${pl}`).filter((sc) => solutionConfigs.includes(sc) && !done.has(sc));
      const full = bts.map((b) => `${b}|${pl}`).filter((sc) => solutionConfigs.includes(sc));
      if (full.length > 1 && col.length === full.length && col.every((sc) => diff.includes(sc) && val(sc) === val(col[0]))) { rules.push({ kind, solution: `*|${pl}`, project: val(col[0]) }); col.forEach((sc) => done.add(sc)); }
    }
    for (const sc of diff) if (!done.has(sc)) rules.push({ kind, solution: sc, project: val(sc) });
  };
  add('BuildType', (e) => e.cfg, (sc) => sc.split('|')[0]);
  add('Platform', (e) => e.plat || 'Any CPU', () => 'Any CPU');
  add('Build', (e) => (e.build ? 'true' : 'false'), () => 'true');
  add('Deploy', (e) => (e.deploy ? 'true' : 'false'), () => 'false');
  return rules;
}
function writeSlnxConfig(text, slnPath, cm) {
  const dir = rp.dirname(slnPath);
  const eol = eolOf(text);
  const bts = [...new Set(cm.solutionConfigs.map((s) => s.split('|')[0]))];
  const pls = [...new Set(cm.solutionConfigs.map((s) => s.split('|')[1]))];
  const find = (p) => cm.projects[Object.keys(cm.projects).find((k) => samePathKey(k) === samePathKey(p))];
  // <Configurations>: only what differs from the defaults (Debug, Release / Any CPU)
  const cfgLines = [];
  if (bts.join('|') !== 'Debug|Release') bts.forEach((b) => cfgLines.push(`<BuildType Name="${xmlEscape(b)}" />`));
  if (pls.join('|') !== 'Any CPU') pls.forEach((pl) => cfgLines.push(`<Platform Name="${xmlEscape(pl)}" />`));
  text = text.replace(/[ \t]*<Configurations\s*\/>[ \t]*\r?\n?|[ \t]*<Configurations>[\s\S]*?<\/Configurations>[ \t]*\r?\n?/i, '');
  if (cfgLines.length) text = text.replace(/(<Solution\b[^>]*>[ \t]*\r?\n?)/i, `$1  <Configurations>${eol}${cfgLines.map((l) => `    ${l}${eol}`).join('')}  </Configurations>${eol}`);
  // each project: its rules and dependencies, other children kept
  return text.replace(/([ \t]*)<Project\b([^>]*?)(\/>|>([\s\S]*?)<\/Project>)/gi, (all, ind, attrs, tail, inner) => {
    const rel = (/\bPath\s*=\s*"([^"]*)"/i.exec(attrs) || [])[1];
    if (!rel) return all;
    const pm = find(rp.resolve(dir, xmlUnescape(rel)));
    if (!pm) return all;
    const kept = (inner || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^<(BuildType|Platform|Build|Deploy|BuildDependency)\b/i.test(l));
    const rules = pm.map ? slnxRules(pm.map, cm.solutionConfigs) : [];
    const lines = [
      ...(pm.deps || []).map((d) => `<BuildDependency Project="${xmlEscape(rp.relative(dir, d).replace(/\\/g, '/'))}" />`),
      ...rules.map((r) => `<${r.kind}${r.solution ? ` Solution="${xmlEscape(r.solution)}"` : ''} Project="${xmlEscape(r.project)}" />`),
      ...kept
    ];
    if (!lines.length) return `${ind}<Project${attrs.replace(/\s+$/, '')} />`;
    return `${ind}<Project${attrs.replace(/\s+$/, '')}>${eol}${lines.map((l) => `${ind}  ${l}${eol}`).join('')}${ind}</Project>`;
  });
}
async function saveSolutionConfig(slnPath, cm) {
  const text = await rp.read(slnPath);
  const out = /\.slnx$/i.test(slnPath) ? writeSlnxConfig(text, slnPath, cm) : writeSlnConfig(text.replace(/^\uFEFF/, ''), slnPath, cm);
  const final = /\.slnx$/i.test(slnPath) || !text.startsWith('\uFEFF') ? out : `\uFEFF${out}`;
  if (final !== text) await rp.write(slnPath, final);
  return { ok: true, changed: final !== text };
}

const PROPERTY_NAMES = ['AssemblyName', 'RootNamespace', 'TargetFramework', 'TargetFrameworks', 'OutputType', 'StartupObject', 'ApplicationIcon',
  'Nullable', 'ImplicitUsings', 'LangVersion', 'TreatWarningsAsErrors', 'WarningLevel', 'NoWarn', 'DefineConstants', 'AllowUnsafeBlocks', 'GenerateDocumentationFile', 'Optimize',
  'PackageId', 'Version', 'Authors', 'Company', 'Product', 'Description', 'Copyright', 'PackageTags', 'PackageLicenseExpression', 'PackageProjectUrl', 'RepositoryUrl', 'GeneratePackageOnBuild',
  'UserSecretsId', 'InvariantGlobalization', 'PublishAot', 'SignAssembly', 'AssemblyOriginatorKeyFile', 'DelaySign', 'PublicSign', 'NeutralLanguage', 'SatelliteResourceLanguages',
  'DebugType', 'DebugSymbols', 'PlatformTarget', 'Prefer32Bit', 'CheckForOverflowUnderflow', 'Deterministic', 'OutputPath',
  'RunAnalyzersDuringBuild', 'RunAnalyzersDuringLiveAnalysis', 'EnableNETAnalyzers', 'AnalysisLevel', 'AnalysisMode', 'EnforceCodeStyleInBuild', 'CodeAnalysisTreatWarningsAsErrors'];

const q = (p) => `"${p}"`;
module.exports = {
  parseSln, parseSlnx, parseProject, compareVersions, newest, parseSlnf, slnfText, readProps, setProps, propertyGroups, projectConfigs, snkBlob, addResourcesItem, excludeItem, includeItem, removeTypesFor,
  renameInSln, renameInSlnx, renameReferences, renameProject, userSecrets, PROPERTY_NAMES,
  writeSlnConfig, writeSlnxConfig, slnxRules, slnxMap, saveSolutionConfig,
  parseProjitems, sharedImports, setSharedItem, setSharedReference, sharedProjectFiles, addProjectToSln, addProjectToSlnx, SHARED_GUID,
  register({ ipcMain }) {
    ipcMain.handle('sln:find', (_e, root) => findSolutions(root));
    ipcMain.handle('sln:load', async (_e, p) => { try { return await loadSolution(p); } catch (e) { return { error: e.message }; } });
    ipcMain.handle('proj:info', (_e, p) => projectInfo(p));
    // configs: [{ config, platform }] whose own values are read too (perConfig keyed "Debug|AnyCPU")
    ipcMain.handle('proj:props', async (_e, p, configs) => {
      try {
        const t = await rp.read(p);
        const perConfig = {};
        for (const c of configs || []) perConfig[`${c.config}|${String(c.platform || 'AnyCPU').replace(/\s+/g, '')}`] = readProps(t, PROPERTY_NAMES, c);
        return { props: readProps(t, PROPERTY_NAMES), perConfig, configs: projectConfigs(t), sdk: (/<Project\b[^>]*\bSdk\s*=\s*"([^"]+)"/i.exec(t) || [])[1] || '' };
      } catch (e) { return { error: e.message }; }
    });
    ipcMain.handle('proj:setProps', async (_e, p, props, cfg) => { try { const t = await rp.read(p); const out = setProps(t, props, cfg || null); if (out !== t) await rp.write(p, out); return { ok: true, changed: out !== t }; } catch (e) { return { error: e.message }; } });
    ipcMain.handle('proj:newKey', async (_e, file) => { try { await rp.writeBuffer(file, snkBlob()); return { ok: true, path: file }; } catch (e) { return { error: e.message }; } });
    ipcMain.handle('proj:addResources', async (_e, p) => { try { return await addResources(p); } catch (e) { return { error: e.message }; } });
    // shared projects: an item in / out of the .projitems, a reference from a project, a new shared project
    ipcMain.handle('proj:sharedItem', async (_e, projitems, rel, include) => { try { const t = await rp.read(projitems); const out = setSharedItem(t, rel, include); if (out !== t) await rp.write(projitems, out); return { ok: true, changed: out !== t }; } catch (e) { return { error: e.message }; } });
    ipcMain.handle('proj:sharedRef', async (_e, p, projitems, add) => { try { const t = await rp.read(p); const out = setSharedReference(t, p, projitems, add); if (out !== t) await rp.write(p, out); return { ok: true, changed: out !== t }; } catch (e) { return { error: e.message }; } });
    ipcMain.handle('sln:newShared', async (_e, sln, dir, name, lang) => { try { return await newSharedProject(sln, dir, name, lang); } catch (e) { return { error: e.message }; } });
    ipcMain.handle('proj:exclude', async (_e, p, rel, isDir, include) => {
      try { const t = await rp.read(p); const sdk = (/<Project\b[^>]*\bSdk\s*=\s*"([^"]+)"/i.exec(t) || [])[1]; const out = include ? includeItem(t, rel, isDir) : excludeItem(t, rel, isDir, sdk); if (out !== t) await rp.write(p, out); return { ok: true, changed: out !== t }; } catch (e) { return { error: e.message }; }
    });
    ipcMain.handle('proj:rename', async (_e, sln, p, name, others) => { try { return await renameProject(sln, p, name, others); } catch (e) { return { error: e.message }; } });
    ipcMain.handle('proj:userSecrets', async (_e, p) => { try { return await userSecrets(p); } catch (e) { return { error: e.message }; } });
    ipcMain.handle('sln:saveConfig', async (_e, slnPath, cm) => { try { return await saveSolutionConfig(slnPath, cm); } catch (e) { return { error: e.message }; } });
    ipcMain.handle('sln:writeFilter', async (_e, slnfPath, slnPath, projectPaths) => { try { await rp.write(slnfPath, slnfText(slnfPath, slnPath, projectPaths)); return { ok: true }; } catch (e) { return { error: e.message }; } });
    ipcMain.handle('dotnet:sdks', () => sdks());
    ipcMain.handle('dotnet:templates', () => templates());
    ipcMain.handle('dotnet:run', (_e, cmd, cwd) => run(cmd, cwd));
    ipcMain.handle('sln:addProject', (_e, sln, proj, folder) => run(`dotnet sln ${q(sln)} add ${q(proj)}${folder ? ` --solution-folder ${q(folder)}` : ''}`, rp.dirname(sln)));
    ipcMain.handle('sln:removeProject', (_e, sln, proj) => run(`dotnet sln ${q(sln)} remove ${q(proj)}`, rp.dirname(sln)));
    ipcMain.handle('proj:addRef', (_e, proj, target) => run(`dotnet add ${q(proj)} reference ${q(target)}`, rp.dirname(proj)));
    ipcMain.handle('proj:removeRef', (_e, proj, target) => run(`dotnet remove ${q(proj)} reference ${q(target)}`, rp.dirname(proj)));
    ipcMain.handle('nuget:search', async (_e, query, pre, skip) => { try { return { items: await nugetSearch(query, pre, skip) }; } catch (e) { return { error: e.message }; } });
    ipcMain.handle('nuget:versions', async (_e, id) => { try { return { versions: await nugetVersions(id) }; } catch (e) { return { error: e.message }; } });
    ipcMain.handle('nuget:latest', async (_e, ids, pre) => {
      const out = {};
      await Promise.all(ids.map(async (id) => { try { out[id] = newest(await nugetVersions(id), pre); } catch { out[id] = null; } }));
      return out;
    });
    ipcMain.handle('nuget:install', (_e, proj, id, version) => run(`dotnet add ${q(proj)} package ${id}${version ? ` --version ${version}` : ''}`, rp.dirname(proj)));
    ipcMain.handle('nuget:uninstall', (_e, proj, id) => run(`dotnet remove ${q(proj)} package ${id}`, rp.dirname(proj)));
    ipcMain.handle('nuget:resetFeed', () => { feedCache.clear(); return true; });
    ipcMain.handle('fs:exists', (_e, p) => (remote.isRemote(p) ? remote.stat(p).then(() => true, () => false) : fs.existsSync(p)));
    // Visual Studio's default location for new projects
    ipcMain.handle('app:projectsDir', () => path.join(require('os').homedir(), 'source', 'repos'));
    ipcMain.handle('app:openExternal', (_e, url) => { if (/^https?:\/\//i.test(url)) require('electron').shell.openExternal(url); });
  }
};
