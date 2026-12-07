// Phase 35: debugging on a remote machine over SSH — DAP path mapping, the debugger command, ps sampling, the
// polling watcher's snapshot parsing; plus a guard: no main-process file declares the same top-level function twice
// (the later one silently replaces the first: Phase 35's ps sampler was hidden that way)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const rm = require('../main/remote');
const diag = require('../main/diagnostics');

test('DAP messages from the remote debugger: absolute paths get the ssh:// prefix, nothing else changes', () => {
  const msg = { type: 'response', command: 'stackTrace', body: { stackFrames: [
    { id: 1, name: 'Price', line: 8, source: { name: 'Program.cs', path: '/home/kh/app/Program.cs' } },
    { id: 2, name: '[External Code]', line: 0, source: { name: 'x', path: 'relative/thing.cs' } }
  ] }, message: '/not/a/path/field' };
  const out = rm.mapPathsIn(JSON.parse(JSON.stringify(msg)), 'ssh://kh@box:22');
  assert.strictEqual(out.body.stackFrames[0].source.path, 'ssh://kh@box:22/home/kh/app/Program.cs');
  assert.strictEqual(out.body.stackFrames[1].source.path, 'relative/thing.cs');
  assert.strictEqual(out.message, '/not/a/path/field');
  // and out: breakpoints / launch set on ssh:// paths reach the debugger as remote paths
  const req = JSON.stringify({ command: 'setBreakpoints', arguments: { source: { path: 'ssh://kh@box:22/home/kh/app/Program.cs' } } });
  assert.strictEqual(JSON.parse(rm.toRemotePaths(req)).arguments.source.path, '/home/kh/app/Program.cs');
});

test('the remote debugger runs in its own process group and reports its pid on stderr', () => {
  const c = rm.debuggerCommand("/home/k h/.nova-ide/netcoredbg/netcoredbg");
  assert.match(c, /^if setsid -w true >\/dev\/null 2>&1; then exec setsid -w sh -c /);
  assert.ok(c.includes('@@NOVAPID $$') && c.includes('>&2') && c.includes('--interpreter=vscode'));
  assert.ok(c.includes(`'\\''/home/k h/.nova-ide/netcoredbg/netcoredbg'\\''`), c);
});

test('ps over SSH: rows, the program and its children', () => {
  const rows = diag.parsePsTimes('    1     0  1000     5 systemd\n  200     1 50000    12 netcoredbg\n  210   200 90000    30 dotnet\n  211   210  4000     0 child proc\n  300     1   100     0 other\nbad line\n');
  assert.deepStrictEqual(rows.map((r) => r.pid), [1, 200, 210, 211, 300]);
  assert.strictEqual(rows[2].rss, 90000 * 1024);
  assert.strictEqual(rows[3].name, 'child proc');
  assert.deepStrictEqual(diag.psSubtree(rows, 200).map((r) => r.pid).sort(), [200, 210, 211]);
  assert.deepStrictEqual(diag.psSubtree(rows, 999), []);
});

test('no main-process file declares a top-level function twice', () => {
  const dir = path.join(__dirname, '..', 'main');
  const files = ['../main.js', ...fs.readdirSync(dir).filter((f) => f.endsWith('.js')), ...fs.readdirSync(path.join(dir, 'lsp')).map((f) => `lsp/${f}`)];
  const dups = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const seen = new Map();
    for (const m of text.matchAll(/^(?:async )?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/gm)) seen.set(m[1], (seen.get(m[1]) || 0) + 1);
    for (const [name, n] of seen) if (n > 1) dups.push(`${f}: ${name} (${n}x)`);
  }
  assert.deepStrictEqual(dups, []);
});
