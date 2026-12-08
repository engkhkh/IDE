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
  const cfg = /GlobalSection\(SolutionConfigurationPlatforms\)[^\n]*\n([\s\S]*?)EndGlobalSection/i.exec(text);
  if (cfg) for (const line of cfg[1].split(/\r?\n/)) { const c = /^\s*([^=|]+)\|/.exec(line); if (c && !configs.includes(c[1].trim())) configs.push(c[1].trim()); }
  return { items, configurations: configs.length ? configs : ['Debug', 'Release'] };
}

// ---------------- .slnx (XML format, .NET 9+) ----------------
function parseSlnx(text, slnPath) {
  const dir = rp.dirname(slnPath);
  const items = [];
  const stack = []; // open <Folder> ids
  const configs = [];
  const tagRe = /<(\/?)(Folder|Project|BuildType)\b([^>]*?)(\/?)>/gi;
  const attr = (s, n) => { const a = new RegExp(`\\b${n}\\s*=\\s*"([^"]*)"`, 'i').exec(s); return a ? xmlUnescape(a[1]) : null; };
  let m;
  while ((m = tagRe.exec(text))) {
    const [, closing, tag, attrs, selfClosing] = m;
    const t = tag.toLowerCase();
    if (t === 'buildtype') { const n = attr(attrs, 'Name'); if (n && !configs.includes(n)) configs.push(n); continue; }
    if (closing) { if (t === 'folder') stack.pop(); continue; }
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
      items.push({ type: 'project', name: path.basename(p).replace(/\.\w+$/, ''), id: rel.toUpperCase(), parent: stack.length ? stack[stack.length - 1] : null, path: p, lang: langOf(rel) });
    }
  }
  return { items, configurations: configs.length ? configs : ['Debug', 'Release'] };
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
    runnable: /^(Exe|WinExe)$/i.test(outputType) && !isTest
  };
}

async function projectInfo(projPath) {
  try { return parseProject(await rp.read(projPath), projPath); }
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
// the PropertyGroups without a Condition: [{ start, end (of </PropertyGroup>), inner }]
function plainPropertyGroups(text) {
  const out = [];
  const re = /<PropertyGroup\b([^>]*)>([\s\S]*?)<\/PropertyGroup>/gi;
  let m;
  while ((m = re.exec(text))) if (!/\bCondition\s*=/i.test(m[1])) out.push({ start: m.index, end: m.index + m[0].length - '</PropertyGroup>'.length, open: m.index + m[0].indexOf('>') + 1, inner: m[2] });
  return out;
}
// reads simple properties from the unconditional PropertyGroups (the last one wins, like MSBuild)
function readProps(text, names) {
  const out = {};
  for (const g of plainPropertyGroups(text)) for (const n of names) { const m = new RegExp(`<${n}>([^<]*)</${n}>`, 'i').exec(g.inner); if (m) out[n] = xmlUnescape(m[1].trim()); }
  return out;
}
// sets (or removes, for '' / null) properties, keeping the file's formatting; new ones go to the first plain PropertyGroup
function setProps(text, props) {
  const eol = eolOf(text);
  for (const [name, raw] of Object.entries(props)) {
    const value = raw == null ? '' : String(raw).trim();
    const groups = plainPropertyGroups(text);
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
    } else {
      const p = /<Project\b[^>]*>/i.exec(text);
      if (!p) throw new Error('not an MSBuild project file');
      const at = p.index + p[0].length;
      text = text.slice(0, at) + `${eol}${eol}  <PropertyGroup>${eol}    <${name}>${xmlEscape(value)}</${name}>${eol}  </PropertyGroup>` + text.slice(at);
    }
  }
  return text;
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
  const pre = text.slice(0, end).replace(/\s*$/, '');
  return `${pre}${eol}${eol}  <ItemGroup>${eol}${lines.join(eol)}${eol}  </ItemGroup>${eol}${eol}${text.slice(end)}`;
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

const PROPERTY_NAMES = ['AssemblyName', 'RootNamespace', 'TargetFramework', 'TargetFrameworks', 'OutputType', 'StartupObject', 'ApplicationIcon',
  'Nullable', 'ImplicitUsings', 'LangVersion', 'TreatWarningsAsErrors', 'WarningLevel', 'NoWarn', 'DefineConstants', 'AllowUnsafeBlocks', 'GenerateDocumentationFile', 'Optimize',
  'PackageId', 'Version', 'Authors', 'Company', 'Product', 'Description', 'Copyright', 'PackageTags', 'PackageLicenseExpression', 'PackageProjectUrl', 'RepositoryUrl', 'GeneratePackageOnBuild',
  'UserSecretsId', 'InvariantGlobalization', 'PublishAot'];

const q = (p) => `"${p}"`;
module.exports = {
  parseSln, parseSlnx, parseProject, compareVersions, newest, parseSlnf, slnfText, readProps, setProps, excludeItem, includeItem, removeTypesFor,
  renameInSln, renameInSlnx, renameReferences, renameProject, userSecrets, PROPERTY_NAMES,
  register({ ipcMain }) {
    ipcMain.handle('sln:find', (_e, root) => findSolutions(root));
    ipcMain.handle('sln:load', async (_e, p) => { try { return await loadSolution(p); } catch (e) { return { error: e.message }; } });
    ipcMain.handle('proj:info', (_e, p) => projectInfo(p));
    ipcMain.handle('proj:props', async (_e, p) => { try { const t = await rp.read(p); return { props: readProps(t, PROPERTY_NAMES), sdk: (/<Project\b[^>]*\bSdk\s*=\s*"([^"]+)"/i.exec(t) || [])[1] || '' }; } catch (e) { return { error: e.message }; } });
    ipcMain.handle('proj:setProps', async (_e, p, props) => { try { const t = await rp.read(p); const out = setProps(t, props); if (out !== t) await rp.write(p, out); return { ok: true, changed: out !== t }; } catch (e) { return { error: e.message }; } });
    ipcMain.handle('proj:exclude', async (_e, p, rel, isDir, include) => {
      try { const t = await rp.read(p); const sdk = (/<Project\b[^>]*\bSdk\s*=\s*"([^"]+)"/i.exec(t) || [])[1]; const out = include ? includeItem(t, rel, isDir) : excludeItem(t, rel, isDir, sdk); if (out !== t) await rp.write(p, out); return { ok: true, changed: out !== t }; } catch (e) { return { error: e.message }; }
    });
    ipcMain.handle('proj:rename', async (_e, sln, p, name, others) => { try { return await renameProject(sln, p, name, others); } catch (e) { return { error: e.message }; } });
    ipcMain.handle('proj:userSecrets', async (_e, p) => { try { return await userSecrets(p); } catch (e) { return { error: e.message }; } });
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
