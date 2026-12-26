// Nova IDE - Test Explorer for JavaScript / TypeScript (Jest, Vitest) and Python (pytest): find the tests (pytest
// --collect-only; Jest / Vitest test files read for describe / it / test), run them with machine-readable reports
// (pytest JUnit XML, Jest / Vitest JSON) and turn the results into the Test Explorer's shape.
// A framework appears in the Test Explorer as a "project" <folder>/<jest|vitest|pytest>.tests.
'use strict';
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const { execFile } = require('child_process');

const isWin = process.platform === 'win32';
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.venv', 'venv', 'env', '__pycache__', '.tox', '.nova', 'out', '.next']);
const kindOf = (target) => (/[\\/](jest|vitest|pytest)\.tests$/.exec(target) || [])[1] || null;
const rel = (root, f) => path.relative(root, f).split(path.sep).join('/');
const stripAnsi = (s) => String(s || '').replace(/\x1b\[[0-9;]*m/g, '');

async function readJson(f) { try { return JSON.parse(await fsp.readFile(f, 'utf8')); } catch { return null; } }
function pythonCmd(root) {
  for (const v of ['.venv', 'venv', 'env']) { const p = path.join(root, v, isWin ? 'Scripts' : 'bin', isWin ? 'python.exe' : 'python'); if (fs.existsSync(p)) return p; }
  return isWin ? 'python' : 'python3';
}
const run = (cmd, args, cwd, timeout = 120000) => new Promise((resolve) => {
  execFile(cmd, args, { cwd, timeout, maxBuffer: 64 * 1024 * 1024, windowsHide: true, shell: isWin && /^(npx|npm)$/.test(cmd), env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' } }, (err, stdout, stderr) => resolve({ ok: !err, code: err ? err.code : 0, stdout: stdout || '', stderr: stderr || '' }));
});

// which frameworks the folder uses
async function detect(root) {
  const out = [];
  const pkg = await readJson(path.join(root, 'package.json'));
  if (pkg) {
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const script = (pkg.scripts && pkg.scripts.test) || '';
    if (deps.vitest || /\bvitest\b/.test(script)) out.push('vitest');
    else if (deps.jest || pkg.jest || /\bjest\b/.test(script)) out.push('jest');
  }
  const py = ['pytest.ini', 'conftest.py', 'tox.ini'].some((f) => fs.existsSync(path.join(root, f)))
    || /\[tool\.pytest/.test(await fsp.readFile(path.join(root, 'pyproject.toml'), 'utf8').catch(() => ''))
    || /\[tool:pytest\]/.test(await fsp.readFile(path.join(root, 'setup.cfg'), 'utf8').catch(() => ''))
    || (await testFiles(root, /^(test_.*|.*_test)\.py$/, 3)).length > 0;
  if (py) out.push('pytest');
  return out;
}
async function testFiles(root, re, maxDepth = 8) {
  const found = [];
  const walk = async (dir, depth) => {
    if (depth > maxDepth || found.length > 2000) return;
    for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory()) { if (!SKIP.has(e.name) && !e.name.startsWith('.')) await walk(path.join(dir, e.name), depth + 1); }
      else if (re.test(e.name) || (/[\\/]__tests__$/.test(dir) && /\.(m?[jt]sx?|cjs)$/.test(e.name) && re.source.includes('test'))) found.push(path.join(dir, e.name));
    }
  };
  await walk(root, 0);
  return found;
}

// ---------------- JavaScript: describe / it / test in the source ----------------
function scanJs(text, file, root) {
  const tests = [];
  const stack = [];
  const lines = text.split(/\r?\n/);
  const re = /^(\s*)(?:(describe|context|suite)|(it|test|specify))(?:\.(only|skip|todo|concurrent|each\s*\([^)]*\)|each`[^`]*`))?\s*\(\s*(['"`])((?:\\.|(?!\5).)*)\5/;
  lines.forEach((line, i) => {
    const m = re.exec(line);
    if (!m) return;
    const indent = m[1].replace(/\t/g, '  ').length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const name = m[6].replace(/\\(['"`])/g, '$1');
    if (m[2]) { stack.push({ name, indent }); return; }
    const r = rel(root, file);
    const titles = [...stack.map((s) => s.name), name];
    tests.push({ fqn: `${r}::${titles.join(' › ')}`, className: r, namespace: path.posix.dirname(r) === '.' ? '' : path.posix.dirname(r), method: titles.join(' › '), file, line: i + 1, skip: /skip|todo/.test(m[4] || '') ? (m[4] || '').replace(/\s.*$/, '') : null, data: /each/.test(m[4] || '') });
  });
  return tests;
}

// ---------------- pytest ----------------
function pyTest(nodeid, root) {
  // tests/test_math.py::TestCalc::test_add[1-2]
  const parts = nodeid.split('::');
  const file = parts[0];
  const cls = parts.length > 2 ? parts.slice(1, -1).join('::') : '';
  const name = parts[parts.length - 1];
  return { fqn: nodeid, className: cls ? `${file}::${cls}` : file, namespace: path.posix.dirname(file) === '.' ? '' : path.posix.dirname(file), method: name, file: path.join(root, ...file.split('/')), line: null, data: /\[/.test(name) };
}
async function scanPytest(root) {
  const r = await run(pythonCmd(root), ['-m', 'pytest', '--collect-only', '-q', '-p', 'no:cacheprovider'], root, 60000);
  const ids = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[^\s].*\.py::/.test(l));
  const tests = ids.map((id) => pyTest(id, root));
  // lines: "def test_x" (in its class when it has one)
  const cache = new Map();
  for (const t of tests) {
    if (!cache.has(t.file)) cache.set(t.file, (await fsp.readFile(t.file, 'utf8').catch(() => '')).split(/\r?\n/));
    const lines = cache.get(t.file);
    const fn = t.method.replace(/\[.*$/, '');
    const i = lines.findIndex((l) => new RegExp(`^\\s*(async\\s+)?def\\s+${fn.replace(/[^\w]/g, '')}\\s*\\(`).test(l));
    t.line = i >= 0 ? i + 1 : 1;
  }
  if (!r.ok && !tests.length) return { tests, error: (r.stderr || r.stdout).trim().split(/\r?\n/).slice(-3).join('\n') };
  return { tests };
}

async function scan(root) {
  const groups = [];
  for (const kind of await detect(root)) {
    const project = path.join(root, `${kind}.tests`);
    if (kind === 'pytest') { const r = await scanPytest(root); groups.push({ project, kind, tests: r.tests, error: r.error }); continue; }
    const files = await testFiles(root, /\.(test|spec)\.(m?[jt]sx?|cjs)$/);
    const tests = [];
    for (const f of files) tests.push(...scanJs(await fsp.readFile(f, 'utf8').catch(() => ''), f, root));
    groups.push({ project, kind, tests });
  }
  return groups;
}

// ---------------- running ----------------
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// the command for a run of all tests (tests = []) or of the given test fqns
function plan(target, tests, dir) {
  const kind = kindOf(target);
  const root = path.dirname(target);
  const out = path.join(dir, kind === 'pytest' ? 'results.xml' : 'results.json');
  if (kind === 'pytest') return { kind, root, out, cmd: pythonCmd(root), args: ['-m', 'pytest', '-p', 'no:cacheprovider', '-o', 'junit_family=xunit1', `--junitxml=${out}`, '-q', ...tests] };
  const files = [...new Set(tests.map((t) => t.split('::')[0]))];
  const names = [...new Set(tests.map((t) => t.split('::').slice(1).join('::').split(' › ').pop()))];
  const filter = names.length ? ['-t', `(${names.map(escRe).join('|')})`] : [];
  if (kind === 'vitest') return { kind, root, out, cmd: 'npx', args: ['vitest', 'run', '--reporter=json', `--outputFile=${out}`, ...filter, ...files] };
  return { kind, root, out, cmd: 'npx', args: ['jest', '--json', `--outputFile=${out}`, '--testLocationInResults', ...filter, ...files] };
}
// results in the Test Explorer's shape
async function collect(p) {
  const results = [];
  if (p.kind === 'pytest') {
    const xml = await fsp.readFile(p.out, 'utf8').catch(() => '');
    const dec = (s) => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#10;/g, '\n').replace(/&amp;/g, '&');
    for (const m of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
      const a = (n) => dec((new RegExp(`\\b${n}="([^"]*)"`).exec(m[1]) || [])[1] || '');
      const file = a('file').split(path.sep).join('/');
      const module = file.replace(/\.py$/, '').split('/').join('.');
      const clsDotted = a('classname');
      const cls = clsDotted.startsWith(`${module}.`) ? clsDotted.slice(module.length + 1).split('.').join('::') : '';
      const name = a('name');
      const body = m[2] || '';
      const fail = /<(failure|error)\b([^>]*)>([\s\S]*?)<\/\1>|<(failure|error)\b([^>]*)\/>/.exec(body);
      const skip = /<skipped\b([^>]*)/.exec(body);
      const msgOf = (attrs) => dec((/message="([^"]*)"/.exec(attrs || '') || [])[1] || '');
      const fqn = `${file}${cls ? `::${cls}` : ''}::${name}`;
      results.push({ fqn, name, className: cls ? `${file}::${cls}` : file, method: name, outcome: fail ? 'failed' : skip ? 'skipped' : 'passed', duration: Math.round(parseFloat(a('time') || '0') * 1000),
        message: fail ? msgOf(fail[2] || fail[5]) || dec(fail[3]).split('\n').pop() : skip ? msgOf(skip[1]) : '', stack: fail ? dec(fail[3] || '') : '', stdout: dec((/<system-out>([\s\S]*?)<\/system-out>/.exec(body) || [])[1] || ''), source: file });
    }
    return results;
  }
  const j = await readJson(p.out);
  for (const f of (j && j.testResults) || []) {
    const r = rel(p.root, f.name || f.testFilePath || '');
    for (const t of f.assertionResults || []) {
      const titles = [...(t.ancestorTitles || []), t.title];
      const msg = stripAnsi((t.failureMessages || []).join('\n'));
      results.push({ fqn: `${r}::${titles.join(' › ')}`, name: titles.join(' › '), className: r, method: titles.join(' › '), outcome: t.status === 'passed' ? 'passed' : t.status === 'failed' ? 'failed' : 'skipped', duration: Math.round(t.duration || 0),
        message: msg.split('\n').filter(Boolean).slice(0, 6).join('\n'), stack: msg, stdout: '', source: r });
    }
    // a file that failed to load (syntax error...): one failed entry for it
    if (!(f.assertionResults || []).length && f.status === 'failed' && f.message) results.push({ fqn: `${r}::(file)`, name: r, className: r, method: '(file)', outcome: 'failed', duration: 0, message: stripAnsi(f.message).split('\n').slice(0, 8).join('\n'), stack: stripAnsi(f.message), stdout: '', source: r });
  }
  return results;
}

module.exports = { kindOf, detect, scan, scanJs, pyTest, plan, collect };
