// Phase 51: VS Code gaps — Test Explorer for Jest / Vitest / pytest, notebooks (kernel and nbformat), Git file log
// for the Timeline.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execSync, spawn } = require('child_process');
const O = require('../main/othertests');

const has = (c) => { try { execSync(c, { stdio: 'ignore', timeout: 20000 }); return true; } catch { return false; } };
const JS = process.env.NOVA_JS_CACHE || '/home/claude/work/jscache/node_modules';
const hasJest = fs.existsSync(path.join(JS, '.bin', 'jest'));
const hasVitest = fs.existsSync(path.join(JS, '.bin', 'vitest'));
const hasPytest = has('python3 -m pytest --version');

test('JS test files: describe / it / test with nesting, skip and each', () => {
  const src = "describe('cart', () => {\n  it('adds', () => {});\n  describe(\"totals\", () => {\n    test.each([1, 2])('rounds %i', () => {});\n    it.skip('tax', () => {});\n  });\n  test(`last`, () => {});\n});\ntest('free', () => {});\n";
  const t = O.scanJs(src, '/r/src/cart.spec.ts', '/r');
  assert.deepStrictEqual(t.map((x) => [x.fqn, x.line, x.skip, x.data]), [
    ['src/cart.spec.ts::cart › adds', 2, null, false], ['src/cart.spec.ts::cart › totals › rounds %i', 4, null, true], ['src/cart.spec.ts::cart › totals › tax', 5, 'skip', false],
    ['src/cart.spec.ts::cart › last', 7, null, false], ['src/cart.spec.ts::free', 9, null, false]]);
  assert.strictEqual(t[0].namespace, 'src');
  assert.strictEqual(t[0].className, 'src/cart.spec.ts');
  assert.deepStrictEqual(O.pyTest('tests/unit/test_a.py::TestX::test_y[2-3]', '/r'), { fqn: 'tests/unit/test_a.py::TestX::test_y[2-3]', className: 'tests/unit/test_a.py::TestX', namespace: 'tests/unit', method: 'test_y[2-3]', file: path.join('/r', 'tests', 'unit', 'test_a.py'), line: null, data: true });
  assert.strictEqual(O.kindOf('/r/vitest.tests'), 'vitest');
  assert.strictEqual(O.kindOf('/r/App.csproj'), null);
  const p = O.plan('/r/jest.tests', ['src/a.test.js::math › adds (1+1)', 'src/b.test.js::x'], '/tmp/d');
  assert.deepStrictEqual(p.args.slice(-4), ['-t', '(adds \\(1\\+1\\)|x)', 'src/a.test.js', 'src/b.test.js']);
  assert.deepStrictEqual(O.plan('/r/pytest.tests', ['t.py::a'], '/tmp/d').args.slice(-2), ['-q', 't.py::a']);
});

function project(kind) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `nova51-${kind}-`));
  const w = (rel, t) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  if (kind === 'pytest') {
    w('pytest.ini', '[pytest]\n');
    w('tests/test_calc.py', 'import pytest\n\ndef test_ok():\n    assert 1 + 1 == 2\n\ndef test_bad():\n    assert [1, 2] == [1, 3]\n\n@pytest.mark.parametrize("n", [1, 2])\ndef test_param(n):\n    assert n > 0\n\nclass TestCalc:\n    def test_method(self):\n        assert True\n\n@pytest.mark.skip(reason="not yet")\ndef test_skip():\n    pass\n');
  } else {
    w('package.json', JSON.stringify({ name: 'p', type: kind === 'vitest' ? 'module' : 'commonjs', devDependencies: { [kind]: '*' } }));
    fs.symlinkSync(JS, path.join(root, 'node_modules'));
    const imp = kind === 'vitest' ? "import { describe, it, test, expect } from 'vitest';\n" : '';
    w('src/math.test.js', `${imp}const add = (a, b) => a + b;\ndescribe('math', () => {\n  test('adds', () => { expect(add(1, 2)).toBe(3); });\n  it('fails', () => { expect(add(1, 1)).toBe(3); });\n  describe('nested', () => {\n    test.skip('later', () => {});\n  });\n});\ntest('top level', () => {});\n`);
  }
  return root;
}
async function runPlan(target, tests) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova51r-'));
  const p = O.plan(target, tests, dir);
  await new Promise((r) => spawn(p.cmd, p.args, { cwd: p.root, env: { ...process.env, CI: '1' }, stdio: 'ignore' }).on('close', r));
  return O.collect(p);
}
const summary = (rs) => rs.map((r) => `${r.fqn}=${r.outcome}`).sort();

test('pytest: discovery with lines, a run with results, a run of chosen tests', { skip: !hasPytest && 'no pytest' }, async () => {
  const root = project('pytest');
  const [g] = await O.scan(root);
  assert.strictEqual(g.kind, 'pytest');
  assert.deepStrictEqual(g.tests.map((t) => `${t.fqn}@${t.line}`), ['tests/test_calc.py::test_ok@3', 'tests/test_calc.py::test_bad@6', 'tests/test_calc.py::test_param[1]@10', 'tests/test_calc.py::test_param[2]@10', 'tests/test_calc.py::TestCalc::test_method@14', 'tests/test_calc.py::test_skip@18']);
  const rs = await runPlan(g.project, []);
  assert.deepStrictEqual(summary(rs), ['tests/test_calc.py::TestCalc::test_method=passed', 'tests/test_calc.py::test_bad=failed', 'tests/test_calc.py::test_ok=passed', 'tests/test_calc.py::test_param[1]=passed', 'tests/test_calc.py::test_param[2]=passed', 'tests/test_calc.py::test_skip=skipped']);
  const bad = rs.find((r) => r.fqn.endsWith('test_bad'));
  assert.match(bad.message, /assert \[1, 2\] == \[1, 3\]/);
  assert.match(bad.stack, /test_calc\.py:7/);
  assert.strictEqual(rs.find((r) => r.fqn.endsWith('test_skip')).message, 'not yet');
  const one = await runPlan(g.project, ['tests/test_calc.py::test_ok', 'tests/test_calc.py::TestCalc::test_method']);
  assert.deepStrictEqual(summary(one), ['tests/test_calc.py::TestCalc::test_method=passed', 'tests/test_calc.py::test_ok=passed']);
});
for (const kind of ['jest', 'vitest']) {
  test(`${kind}: discovery from the test files, results from the JSON report, -t filter`, { skip: !(kind === 'jest' ? hasJest : hasVitest) && `no ${kind}` }, async () => {
    const root = project(kind);
    const [g] = await O.scan(root);
    assert.strictEqual(g.kind, kind);
    assert.deepStrictEqual(g.tests.map((t) => t.fqn), ['src/math.test.js::math › adds', 'src/math.test.js::math › fails', 'src/math.test.js::math › nested › later', 'src/math.test.js::top level']);
    const rs = await runPlan(g.project, []);
    assert.deepStrictEqual(summary(rs), ['src/math.test.js::math › adds=passed', 'src/math.test.js::math › fails=failed', 'src/math.test.js::math › nested › later=skipped', 'src/math.test.js::top level=passed']);
    assert.match(rs.find((r) => /fails/.test(r.fqn)).message, /toBe|expected/i);
    assert.ok(!/\x1b\[/.test(rs.find((r) => /fails/.test(r.fqn)).stack), 'no color codes');
    const one = await runPlan(g.project, ['src/math.test.js::math › adds']);
    assert.deepStrictEqual(summary(one).filter((x) => /=passed|=failed/.test(x)), ['src/math.test.js::math › adds=passed']);
  });
}

test('notebook kernel: variables between cells, last value, errors, stdout, figures, interrupt', { skip: !has('python3 --version') && 'no python' }, async () => {
  const handlers = {};
  const events = [];
  require('../main/notebook').register({ ipcMain: { handle: (n, f) => { handlers[n] = f; } }, send: (ch, m) => events.push(m) });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova51nb-'));
  const r = await handlers['notebook:start']({ sender: { id: 1 } }, 'k1', dir, '');
  assert.ok(r.ok && /^3\./.test(r.python), JSON.stringify(r));
  const exec = async (id, code) => { await handlers['notebook:exec']({}, 'k1', id, code); for (let i = 0; i < 100 && !events.some((e) => e.id === id && e.type === 'done'); i++) await new Promise((res) => setTimeout(res, 100)); return events.filter((e) => e.id === id); };
  let out = await exec('a', 'x = 20\nx * 2 + 2');
  assert.deepStrictEqual(out.map((e) => e.type), ['display', 'done']);
  assert.strictEqual(out[0].data['text/plain'], '42');
  assert.strictEqual(out[0].result, true);
  out = await exec('b', 'print("hi", x)\nraise ValueError("bad value")');
  assert.strictEqual(out.filter((e) => e.type === 'stream').map((e) => e.text).join(''), 'hi 20\n');
  const err = out.find((e) => e.type === 'error');
  assert.strictEqual(err.ename, 'ValueError');
  assert.ok(err.traceback.some((l) => /<cell>", line 2/.test(l)) && !err.traceback.some((l) => /nova_kernel/.test(l)));
  out = await exec('c', 'class T:\n    def _repr_html_(self):\n        return "<b>bold</b>"\nT()');
  assert.strictEqual(out[0].data['text/html'], '<b>bold</b>');
  if (has('python3 -c "import matplotlib"')) {
    out = await exec('d', 'import matplotlib.pyplot as plt\nplt.plot([1, 2, 3])\nNone');
    assert.ok(out.some((e) => e.type === 'display' && /^iVBOR/.test(e.data['image/png'] || '')), 'a PNG figure');
  }
  // interrupt a long cell
  const p = handlers['notebook:exec']({}, 'k1', 'e', 'import time\nwhile True: time.sleep(0.05)');
  await p; await new Promise((res) => setTimeout(res, 500));
  if (process.platform !== 'win32') {
    await handlers['notebook:interrupt']({}, 'k1');
    for (let i = 0; i < 50 && !events.some((e) => e.id === 'e' && e.type === 'done'); i++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(events.some((e) => e.id === 'e' && e.type === 'error' && e.ename === 'KeyboardInterrupt'));
    out = await exec('f', 'x');
    assert.strictEqual(out[0].data['text/plain'], '20', 'variables survive an interrupt');
  }
  await handlers['notebook:stop']({}, 'k1');
});

test('nbformat: parse fills ids / kernelspec; serialize keeps sources as lines and outputs', () => {
  const ctx = { bus: { on() {} }, commands: {}, api: { on() {} }, activate() {}, closeTab() {}, console };
  vm.createContext(ctx);
  vm.runInContext(`${fs.readFileSync(path.join(__dirname, '..', 'renderer', 'notebook.js'), 'utf8')}\nthis.N = { nbParse, nbSerialize, nbOutputOf, nbAddOutput, nbLines };`, ctx);
  const { N } = ctx;
  const p = N.nbParse(JSON.stringify({ cells: [{ cell_type: 'code', source: 'a = 1\nprint(a)\n', outputs: [] }, { cell_type: 'markdown', source: ['# T'] }], metadata: {}, nbformat: 4, nbformat_minor: 2 }));
  assert.ok(p.nb.cells[0].id && p.nb.cells[1].id);
  assert.strictEqual(p.nb.metadata.kernelspec.name, 'python3');
  const cell = p.nb.cells[0];
  N.nbAddOutput(cell, N.nbOutputOf({ type: 'stream', name: 'stdout', text: 'hi ' }));
  N.nbAddOutput(cell, N.nbOutputOf({ type: 'stream', name: 'stdout', text: 'there\n' }));
  N.nbAddOutput(cell, N.nbOutputOf({ type: 'display', result: true, data: { 'text/plain': '1\n2', 'image/png': 'iVBOR' } }));
  cell.execution_count = 3;
  const j = JSON.parse(N.nbSerialize(p.nb));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(j.cells[0].source)), ['a = 1\n', 'print(a)\n']);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(j.cells[0].outputs[0])), { output_type: 'stream', name: 'stdout', text: ['hi there\n'] });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(j.cells[0].outputs[1].data)), { 'text/plain': ['1\n', '2'], 'image/png': 'iVBOR' });
  assert.strictEqual(j.cells[0].execution_count, 3);
  assert.strictEqual(j.nbformat_minor, 5);
  assert.ok(!('outputs' in j.cells[1]));
  assert.match(N.nbParse('{bad').error, /Not valid notebook JSON/);
});

test('git:fileLog follows renames', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'nova51git-'));
  const g = (c) => execSync(`git -c user.name=Ann -c user.email=a@a ${c}`, { cwd: repo, stdio: 'pipe' });
  g('init -q'); fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n'); g('add .'); g('commit -qm "first"');
  g('mv a.txt b.txt'); g('commit -qm "rename"');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'two\n'); g('commit -qam "second"');
  const handlers = {};
  require('../main/git').register({ ipcMain: { handle: (n, f) => { handlers[n] = f; } }, send() {}, broadcast() {} });
  const log = await handlers['git:fileLog']({}, repo, path.join(repo, 'b.txt'));
  assert.deepStrictEqual(log.map((c) => [c.subject, c.path, c.author]), [['second', 'b.txt', 'Ann'], ['rename', 'b.txt', 'Ann'], ['first', 'a.txt', 'Ann']]);
  assert.ok(log[0].at > 1e12);
  assert.strictEqual(await handlers['git:show']({}, repo, path.join(repo, 'a.txt'), log[2].hash), 'one\n');
});
