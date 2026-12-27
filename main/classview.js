// Nova IDE - Class View (Phase 54), like Visual Studio's: the namespaces, types (classes, structs, interfaces,
// enums, records, delegates; nested ones too) and members (methods, constructors, properties, indexers, fields,
// constants, events, operators, enum members) of every C# project, read from its .cs files by a small declaration
// parser (comments, strings, attributes and method bodies are skipped), partial types merged.
'use strict';

const fsp = require('fs/promises');
const path = require('path');

// comments, strings and chars replaced by spaces (same length, newlines kept), so offsets and lines stay right
function blank(src) {
  const s = String(src);
  let out = '';
  let i = 0;
  const sp = (t) => t.replace(/[^\n]/g, ' ');
  while (i < s.length) {
    const c = s[i], n = s[i + 1];
    if (c === '/' && n === '/') { const j = s.indexOf('\n', i); const e = j < 0 ? s.length : j; out += sp(s.slice(i, e)); i = e; continue; }
    if (c === '/' && n === '*') { const j = s.indexOf('*/', i + 2); const e = j < 0 ? s.length : j + 2; out += sp(s.slice(i, e)); i = e; continue; }
    if (c === '#' && /(^|\n)[ \t]*$/.test(out.slice(-200))) { const j = s.indexOf('\n', i); const e = j < 0 ? s.length : j; out += sp(s.slice(i, e)); i = e; continue; }
    if (c === "'") { let j = i + 1; while (j < s.length && s[j] !== "'" && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1; out += sp(s.slice(i, j + 1)); i = j + 1; continue; }
    // raw strings """...""" (any number of quotes, $ prefixes)
    const raw = /^\$*("{3,})/.exec(s.slice(i, i + 12));
    if (raw && (c === '"' || c === '$')) { const q = raw[1]; const start = i + raw[0].length; const j = s.indexOf(q, start); const e = j < 0 ? s.length : j + q.length; out += sp(s.slice(i, e)); i = e; continue; }
    const pre = /^(\$@|@\$|\$|@)?"/.exec(s.slice(i, i + 3));
    if (pre && (c === '"' || ((c === '$' || c === '@') && pre[0].length > 1))) {
      const verbatim = /@/.test(pre[1] || '');
      const interp = /\$/.test(pre[1] || '');
      let j = i + pre[0].length, depth = 0;
      while (j < s.length) {
        const ch = s[j];
        if (interp && ch === '{') { if (s[j + 1] === '{' && !depth) { j += 2; continue; } depth++; j++; continue; }
        if (interp && ch === '}' && depth) { depth--; j++; continue; }
        if (depth) { if (ch === '"') { const k = s.indexOf('"', j + 1); j = k < 0 ? s.length : k + 1; continue; } j++; continue; }
        if (verbatim) { if (ch === '"') { if (s[j + 1] === '"') { j += 2; continue; } break; } j++; continue; }
        if (ch === '\\') { j += 2; continue; }
        if (ch === '"' || ch === '\n') break;
        j++;
      }
      out += sp(s.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const MODS = ['public', 'private', 'protected', 'internal', 'static', 'abstract', 'virtual', 'override', 'sealed', 'async', 'readonly', 'const', 'partial', 'extern', 'unsafe', 'new', 'volatile', 'required', 'file', 'fixed'];
function mods(header) {
  const words = header.trim().split(/\s+/);
  const m = new Set();
  for (const w of words) { if (MODS.includes(w)) m.add(w); else break; }
  const access = m.has('public') ? 'public' : m.has('protected') && m.has('internal') ? 'protected internal' : m.has('private') && m.has('protected') ? 'private protected' : m.has('protected') ? 'protected' : m.has('internal') ? 'internal' : m.has('private') ? 'private' : null;
  return { m, access };
}
const dropMods = (h) => { const w = stripAttrs(h).replace(/\s+/g, ' ').trim().split(' '); let k = 0; while (k < w.length && MODS.includes(w[k])) k++; return w.slice(k).join(' '); };
const stripAttrs = (h) => { let x = h; for (let k = 0; k < 20; k++) { const y = x.replace(/^\s*\[(?:[^[\]]|\[[^[\]]*\])*\]\s*/, ''); if (y === x) break; x = y; } return x; };
// "A<B, C>, I1" → ['A<B, C>', 'I1'] (commas inside <> and () kept)
function splitTop(s, sepc = ',') {
  const out = []; let depth = 0, cur = '';
  for (const ch of s) {
    if ('<([{'.includes(ch)) depth++;
    if ('>)]}'.includes(ch)) depth--;
    if (ch === sepc && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
const TYPE_RE = /(?:^|\s)(class|struct|interface|enum|record\s+struct|record\s+class|record|delegate)\s+/;
function parseType(header) {
  const h = stripAttrs(header).replace(/\s+/g, ' ').trim();
  const tm = TYPE_RE.exec(` ${h}`);
  if (!tm) return null;
  const before = ` ${h}`.slice(0, tm.index).trim();
  if (before && !before.split(' ').every((w) => MODS.includes(w))) return null;
  const kindWord = tm[1].replace(/\s+/g, ' ');
  let rest = ` ${h}`.slice(tm.index + tm[0].length);
  if (kindWord === 'delegate') {
    const m = /^(.+?)\s+(\w+)\s*(<[^>]*>)?\s*\(([^)]*)\)/.exec(rest);
    if (!m) return null;
    return { kind: 'delegate', name: m[2], generic: m[3] ? m[3].replace(/\s+/g, '') : '', bases: [], params: m[4].trim(), returns: m[1].trim(), ...mods(before) };
  }
  const m = /^(\w+)\s*(<[^>]*>)?\s*(\(([^)]*)\))?\s*(?::\s*(.+?))?\s*(\bwhere\b.*)?$/.exec(rest.trim());
  if (!m) return null;
  const kind = kindWord === 'record class' ? 'record' : kindWord;
  return { kind, name: m[1], generic: m[2] ? m[2].replace(/\s+/g, '') : '', params: m[4] != null ? m[4].trim() : null, bases: m[5] ? splitTop(m[5]).map((b) => b.replace(/\(.*\)$/, '').trim()).filter(Boolean) : [], ...mods(before) };
}
// a member header (text before "{", "=>" or ";") inside a type
function parseMember(header, typeName, typeKind) {
  let h = stripAttrs(header).replace(/\s+/g, ' ').trim();
  if (!h) return null;
  h = h.replace(/\s+where\s+\w+\s*:.*$/, '');
  const { m: md, access } = mods(h);
  const words = h.split(' ');
  let k = 0;
  while (k < words.length && MODS.includes(words[k])) k++;
  const body = words.slice(k).join(' ');
  const common = { access: access || (typeKind === 'interface' ? 'public' : 'private'), static: md.has('static') || md.has('const'), modifiers: [...md] };
  let m;
  if ((m = /^event\s+(.+?)\s+(\w+(?:\s*,\s*\w+)*)$/.exec(body))) return m[2].split(/\s*,\s*/).map((n) => ({ kind: 'event', name: n, type: m[1], signature: `${n} : ${m[1]}`, ...common }));
  if ((m = /^event\s+(.+?)\s+(\w+)$/.exec(body))) return { kind: 'event', name: m[2], type: m[1], signature: `${m[2]} : ${m[1]}`, ...common };
  if ((m = /^(?:(.+?)\s+)?operator\s*(\S+?)\s*\(([^)]*)\)$/.exec(body)) || (m = /^(implicit|explicit)\s+operator\s+(.+?)\s*\(([^)]*)\)$/.exec(body))) return { kind: 'operator', name: `operator ${m[2]}`, type: m[1] || m[2], signature: `operator ${m[2]}(${paramTypes(m[3])})`, ...common };
  if ((m = /^(.+?)\s+(?:[\w.<>]+\.)?this\s*\[([^\]]*)\]$/.exec(body))) return { kind: 'indexer', name: 'this[]', type: m[1], signature: `this[${paramTypes(m[2])}] : ${m[1]}`, ...common };
  if ((m = /^~(\w+)\s*\(\s*\)$/.exec(body))) return { kind: 'destructor', name: `~${m[1]}`, signature: `~${m[1]}()`, ...common };
  // constructor: Name(params) [: base(...)]
  if ((m = /^(\w+)\s*\(([^)]*)\)(\s*:\s*(base|this)\s*\(.*\))?$/.exec(body)) && m[1] === typeName) return { kind: 'ctor', name: m[1], signature: `${m[1]}(${paramTypes(m[2])})`, ...common };
  // method: Type Name<T>(params)
  if ((m = /^(.+?)\s+((?:[\w.<>]+\.)?\w+)\s*(<[^>()]*>)?\s*\(([^)]*)\)$/.exec(body)) && !/[=]/.test(m[1])) {
    const name = m[2].split('.').pop();
    return { kind: 'method', name, type: m[1], generic: m[3] ? m[3].replace(/\s+/g, '') : '', signature: `${name}${m[3] ? m[3].replace(/\s+/g, '') : ''}(${paramTypes(m[4])}) : ${m[1]}`, ...common };
  }
  // property (header before "{" or "=>"): Type Name
  return null;
}
function paramTypes(p) {
  return splitTop(p || '').map((x) => {
    const y = stripAttrs(x).replace(/\s*=.*$/, '').replace(/^(this|ref|out|in|params|scoped)\s+/g, (w) => w).trim();
    const parts = y.split(/\s+/);
    return parts.length > 1 ? parts.slice(0, -1).join(' ') : y;
  }).filter(Boolean).join(', ');
}
function fieldDecls(header, typeKind) {
  const h = stripAttrs(header).replace(/\s+/g, ' ').trim();
  const { m: md, access } = mods(h);
  const words = h.split(' ');
  let k = 0;
  while (k < words.length && MODS.includes(words[k])) k++;
  const body = words.slice(k).join(' ');
  const eq = splitTop(body, '=');
  const decl = body;
  // Type a = 1, b = 2  → split declarators at top-level commas, the type before the first name
  const m = /^([\w.<>,?[\]\s()]+?)\s+(\w+)\s*(=|,|$)/.exec(decl);
  if (!m || /^(return|throw|yield|await|using|var|goto|break|continue)$/.test(m[1])) return [];
  const type = m[1];
  if (/[=(]/.test(type)) return [];
  const names = splitTop(decl.slice(type.length)).map((d) => d.split('=')[0].trim()).filter((n) => /^\w+$/.test(n));
  void eq;
  const kind = md.has('const') ? 'const' : 'field';
  return names.map((n) => ({ kind, name: n, type, signature: `${n} : ${type}`, access: access || (typeKind === 'interface' ? 'public' : 'private'), static: md.has('static') || md.has('const'), modifiers: [...md] }));
}

function lineOf(text, idx) { let n = 1; for (let i = 0; i < idx; i++) if (text.charCodeAt(i) === 10) n++; return n; }

// one file → [{ fullName, namespace, name, kind, generic, bases, access, modifiers, line, parent, members: [...] }]
function parseCSharp(src, file = '') {
  const t = blank(src);
  const types = [];
  const stack = []; // { kind: 'ns'|'type'|'skip'|'init'|'prop', ... }
  let fileNs = '';
  let head = '', headStart = -1;
  const nsName = () => [fileNs, ...stack.filter((s) => s.kind === 'ns').map((s) => s.name)].filter(Boolean).join('.');
  const curType = () => { for (let i = stack.length - 1; i >= 0; i--) { if (stack[i].kind === 'type') return stack[i].type; if (stack[i].kind !== 'type') return null; } return null; };
  const inType = () => stack.length && stack[stack.length - 1].kind === 'type';
  const inSkip = () => stack.some((s) => s.kind === 'skip' || s.kind === 'init' || s.kind === 'prop');
  const nameLine = (name, from = headStart, upto) => {
    const seg = t.slice(from, upto == null ? from + head.length : upto);
    const re = new RegExp(`\\b${name.replace(/[^\w]/g, '')}\\b`);
    const i = seg.search(re);
    return lineOf(t, from + (i < 0 ? 0 : i));
  };
  const addType = (pt, line) => {
    const outer = curType();
    const ns = nsName();
    const fullName = `${outer ? outer.fullName : ns}${outer || ns ? '.' : ''}${pt.name}${pt.generic ? `\`${pt.generic.split(',').length}` : ''}`;
    const ty = { fullName, namespace: ns, name: pt.name, kind: pt.kind, generic: pt.generic, bases: pt.bases, access: pt.access || (outer ? 'private' : 'internal'), modifiers: [...(pt.m || [])], line, file, parent: outer ? outer.fullName : null, members: [] };
    if (pt.kind === 'delegate') { ty.signature = `${pt.name}${pt.generic}(${paramTypes(pt.params)}) : ${pt.returns}`; }
    // positional records: their parameters are properties
    if (pt.params && /record/.test(pt.kind)) for (const p of splitTop(pt.params)) { const w = stripAttrs(p).trim().split(/\s+/); if (w.length >= 2) ty.members.push({ kind: 'property', name: w[w.length - 1], type: w.slice(0, -1).join(' '), signature: `${w[w.length - 1]} : ${w.slice(0, -1).join(' ')}`, access: 'public', static: false, modifiers: [], line }); }
    types.push(ty);
    return ty;
  };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '{' || c === ';' || c === '}') {
      const header = head.trim();
      const top = stack[stack.length - 1];
      if (c === '{') {
        if (inSkip()) { stack.push({ kind: 'skip' }); head = ''; headStart = -1; continue; }
        let m;
        if ((m = /(?:^|\s)namespace\s+([\w.]+)$/.exec(header))) { stack.push({ kind: 'ns', name: m[1] }); }
        else {
          const pt = parseType(header);
          if (pt && pt.kind !== 'delegate') {
            const ty = addType(pt, nameLine(pt.name, headStart + Math.max(0, header.search(TYPE_RE))));
            stack.push({ kind: 'type', type: ty, enumText: pt.kind === 'enum' ? '' : null, enumStart: i + 1 });
          } else if (inType()) {
            const ty = top.type;
            if (ty.kind === 'enum') { stack.push({ kind: 'skip' }); }
            else {
              const pm = parseMember(header, ty.name, ty.kind);
              if (pm) { for (const x of [].concat(pm)) ty.members.push({ ...x, line: nameLine(x.name.replace(/^operator\s*/, 'operator').replace(/\[\]$/, ''), headStart) }); stack.push({ kind: 'skip' }); }
              else if (/=>?$|=\s*new\b.*$|\bnew\s*(\(\))?$|=$/.test(header) || /=\s*[^>]*$/.test(header) && !/^\s*[\w.<>,?[\]\s]+\s+\w+$/.test(header)) {
                stack.push({ kind: 'init', saved: head, savedStart: headStart });
              } else {
                // a property: Type Name { get; set; }
                const pr = /^()([\w.<>,?[\]\s()]+?)\s+((?:[\w.<>]+\.)?\w+)$/.exec(dropMods(header));
                if (pr && !/[=(]/.test(pr[2])) {
                  const { m: md, access } = mods(header);
                  const name = pr[3].split('.').pop();
                  ty.members.push({ kind: 'property', name, type: pr[2].trim(), signature: `${name} : ${pr[2].trim()}`, access: access || (ty.kind === 'interface' ? 'public' : 'private'), static: md.has('static'), modifiers: [...md], line: nameLine(name, headStart) });
                  stack.push({ kind: 'prop' });
                } else stack.push({ kind: 'skip' });
              }
            }
          } else stack.push({ kind: 'skip' });
        }
        head = ''; headStart = -1;
        continue;
      }
      if (c === '}') {
        const s = stack.pop();
        if (s && s.kind === 'type' && s.type.kind === 'enum') {
          const body = t.slice(s.enumStart, i);
          let off = s.enumStart;
          for (const part of body.split(',')) {
            const nm = /^\s*(?:\[[^\]]*\]\s*)*(\w+)/.exec(part);
            if (nm) s.type.members.push({ kind: 'enum-member', name: nm[1], signature: nm[1], access: 'public', static: true, modifiers: [], line: lineOf(t, off + part.indexOf(nm[1])) });
            off += part.length + 1;
          }
        }
        if (s && s.kind === 'init') { head = `${s.saved} {}`; headStart = s.savedStart; continue; }
        head = ''; headStart = -1;
        continue;
      }
      // ';'
      if (inSkip()) { head = ''; headStart = -1; continue; }
      let m;
      if ((m = /(?:^|\s)namespace\s+([\w.]+)$/.exec(header)) && !stack.some((x) => x.kind === 'ns')) fileNs = m[1];
      else if (header) {
        const pt = parseType(header);
        if (pt) addType(pt, nameLine(pt.name, headStart + Math.max(0, header.search(TYPE_RE))));
        else if (inType()) {
          const ty = top.type;
          // expression-bodied members (Name(...) => ...; Type Name => ...;) and declarations without a body
          const arrow = header.indexOf('=>');
          const sig = arrow >= 0 ? header.slice(0, arrow).trim() : header;
          const pm = parseMember(sig, ty.name, ty.kind);
          if (pm) for (const x of [].concat(pm)) ty.members.push({ ...x, line: nameLine(x.name.replace(/^operator\s*/, 'operator').replace(/\[\]$/, ''), headStart) });
          else if (arrow >= 0 && /^[^=]*\s\w+$/.test(sig.replace(/\s+/g, ' ')) && !/=/.test(sig)) {
            const pr = /^()([\w.<>,?[\]\s()]+?)\s+(\w+)$/.exec(dropMods(sig));
            if (pr) { const { m: md, access } = mods(sig); ty.members.push({ kind: 'property', name: pr[3], type: pr[2].trim(), signature: `${pr[3]} : ${pr[2].trim()}`, access: access || 'private', static: md.has('static'), modifiers: [...md], line: nameLine(pr[3], headStart) }); }
          } else for (const f of fieldDecls(header, ty.kind)) ty.members.push({ ...f, line: nameLine(f.name, headStart) });
        }
      }
      head = ''; headStart = -1;
      continue;
    }
    if (headStart < 0 && !/\s/.test(c)) headStart = i;
    if (headStart >= 0) head += c;
  }
  return types;
}

// the .cs files of a project (its folder, without bin / obj and folders of other projects)
async function projectFiles(projDir) {
  const out = [];
  const walk = async (dir, depth) => {
    if (depth > 14) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    if (depth > 0 && entries.some((e) => e.isFile() && /\.(cs|vb|fs)proj$/i.test(e.name))) return;
    for (const e of entries) {
      if (e.isDirectory()) { if (!/^(bin|obj|node_modules|\.git|\.vs|\.nova|TestResults)$/i.test(e.name)) await walk(path.join(dir, e.name), depth + 1); } else if (/\.cs$/i.test(e.name)) out.push(path.join(dir, e.name));
    }
  };
  await walk(projDir, 0);
  return out;
}
// partial types merged: one entry per full name with every file it is declared in
function merge(types) {
  const map = new Map();
  for (const ty of types) {
    const e = map.get(ty.fullName);
    if (!e) { map.set(ty.fullName, { ...ty, locations: [{ file: ty.file, line: ty.line }], members: [...ty.members.map((m) => ({ ...m, file: ty.file }))] }); continue; }
    e.locations.push({ file: ty.file, line: ty.line });
    e.bases = [...new Set([...e.bases, ...ty.bases])];
    if (e.access === 'internal' && ty.access !== 'internal') e.access = ty.access;
    e.members.push(...ty.members.map((m) => ({ ...m, file: ty.file })));
  }
  return [...map.values()];
}
async function projectClasses(projPath) {
  const files = await projectFiles(path.dirname(projPath));
  const all = [];
  for (const f of files) {
    try { all.push(...parseCSharp(await fsp.readFile(f, 'utf8'), f)); } catch { /* unreadable */ }
  }
  return { project: projPath, files: files.length, types: merge(all) };
}

module.exports = {
  blank, parseCSharp, parseType, parseMember, merge, projectClasses,
  register({ ipcMain }) {
    ipcMain.handle('classview:project', (_e, projPath) => projectClasses(projPath));
  }
};
