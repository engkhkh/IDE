// Phase 51: VS Code gaps — Jupyter notebook editor (run cells, rich outputs, errors, Run All, Restart, Save as .ipynb),
// Test Explorer for Jest and pytest (discover, run all, failures with messages, run one), Timeline (Git commits + Local
// History, compare), Emmet. Needs python3 with pytest (matplotlib optional) and Jest in W/jscache/node_modules.
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = process.env.NOVA_APP || path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p51');
  fs.rmSync(D, { recursive: true, force: true });
  const P = path.join(D, 'proj');
  const w = (rel, t) => { const f = path.join(P, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); return f; };
  w('package.json', JSON.stringify({ name: 'p51', devDependencies: { jest: '^29.0.0' }, scripts: { test: 'jest' } }, null, 2));
  fs.symlinkSync(path.join(W, 'jscache', 'node_modules'), path.join(P, 'node_modules'));
  const JT = w('src/cart.test.js', "const total = (xs) => xs.reduce((a, b) => a + b, 0);\ndescribe('cart', () => {\n  test('sums', () => { expect(total([1, 2])).toBe(3); });\n  test('empty is zero', () => { expect(total([])).toBe(1); });\n});\n");
  w('pytest.ini', '[pytest]\n');
  w('tests/test_tax.py', 'def test_rate():\n    assert round(100 * 0.15) == 15\n\ndef test_wrong():\n    assert 2 * 2 == 5\n');
  const NBF = w('analysis.ipynb', JSON.stringify({ cells: [
    { cell_type: 'markdown', metadata: {}, source: ['# Sales\n', 'Numbers for **Q4**.'] },
    { cell_type: 'code', metadata: {}, source: ['sales = [120, 90, 150]\n', 'total = sum(sales)\n', 'total'], outputs: [], execution_count: null },
    { cell_type: 'code', metadata: {}, source: ['print("average", total / len(sales))'], outputs: [], execution_count: null },
    { cell_type: 'code', metadata: {}, source: ['class Table:\n', '    def _repr_html_(self):\n', '        return "<table><tr><th>Q</th><td>360</td></tr></table>"\n', 'Table()'], outputs: [], execution_count: null }
  ], metadata: {}, nbformat: 4, nbformat_minor: 5 }, null, 1));
  const NOTE = w('notes.txt', 'first line\n');
  execSync('git init -q && git -c user.name=Ann -c user.email=a@a add -A && git -c user.name=Ann -c user.email=a@a commit -qm "initial notes"', { cwd: P });
  fs.writeFileSync(NOTE, 'first line\nsecond line\n');
  execSync('git -c user.name=Ann -c user.email=a@a commit -qam "add the second line"', { cwd: P });

  const ud = path.join(W, 'ud51-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [P] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  await page.evaluate(() => { window.confirm = () => true; });
  const bw = await app.browserWindow(page); await bw.evaluate((x) => { x.show(); x.focus(); x.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  await page.waitForFunction((p) => state.root === p, P, { timeout: 30000 }).catch(() => {});

  // ---------- notebook ----------
  await page.evaluate((f) => openFile(f), NBF);
  await page.waitForSelector('#nbView:not(.hidden) .nb-cell', { timeout: 15000 }).catch(() => {});
  const cells = await page.evaluate(() => [...$$('#nbCells .nb-cell')].map((c) => c.className.replace(/nb-cell |nb-focus/g, '').trim()));
  ok('Notebook: opens as cells (Markdown rendered, code in editors)', JSON.stringify(cells) === '["nb-markdown","nb-code","nb-code","nb-code"]' && await page.evaluate(() => /<h1[^>]*>Sales<\/h1>/.test($('#nbCells .nb-md').innerHTML) && /<strong>Q4<\/strong>/.test($('#nbCells .nb-md').innerHTML)), cells.join(','));
  await page.click('#nbRunAll');
  await page.waitForFunction(() => NB.nb && NB.nb.cells.filter((c) => c.cell_type === 'code').every((c) => c.execution_count) && !NB.busy, null, { timeout: 60000 }).catch(() => {});
  const outs = await page.evaluate(() => [...$$('#nbCells .nb-code')].map((c) => ({ count: c.querySelector('.nb-count').textContent, out: c.querySelector('.nb-outputs').textContent.trim(), html: !!c.querySelector('iframe.nb-html') })));
  ok('Run All: [1] [2] [3], the last value, printed output, an HTML result', outs[0].count === '[1]' && outs[0].out === '360' && outs[1].out === 'average 120.0' && outs[2].html && outs[2].count === '[3]', JSON.stringify(outs));
  ok('…the kernel is Python, idle', await page.evaluate(() => /^Python 3\.\d+.* · idle$/.test($('#nbKernel').textContent)), await page.evaluate(() => $('#nbKernel').textContent));
  // a new cell with Shift+Enter, using the earlier variable; an error
  await page.click('#nbAddCode');
  await page.waitForFunction(() => $$('#nbCells .nb-cell').length === 5 && $$('#nbCells .nb-cell')[4]._editor, null, { timeout: 10000 });
  await page.evaluate(() => { const ed = $$('#nbCells .nb-cell')[4]._editor; ed.setValue('max(sales) - min(sales)'); ed.focus(); });
  await page.keyboard.press('Shift+Enter');
  await page.waitForFunction(() => NB.nb.cells[4].execution_count && !NB.busy, null, { timeout: 20000 }).catch(() => {});
  ok('Shift+Enter runs the cell (variables kept) and adds the next one', await page.evaluate(() => $$('#nbCells .nb-cell')[4].querySelector('.nb-outputs').textContent.trim() === '60' && NB.nb.cells.length === 6));
  await page.waitForFunction(() => $$('#nbCells .nb-cell')[5] && $$('#nbCells .nb-cell')[5]._editor, null, { timeout: 10000 });
  await page.evaluate(() => { const ed = $$('#nbCells .nb-cell')[5]._editor; ed.setValue('undefined_name + 1'); ed.focus(); });
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => NB.nb.cells[5].execution_count && !NB.busy, null, { timeout: 20000 }).catch(() => {});
  const err = await page.evaluate(() => { const e = $$('#nbCells .nb-cell')[5].querySelector('.nb-error'); return e ? e.textContent : ''; });
  ok('Ctrl+Enter: an error shows its traceback', /NameError: name 'undefined_name' is not defined/.test(err) && /<cell>", line 1/.test(err), err.slice(0, 120));
  // save: outputs in the .ipynb
  await page.keyboard.press('Control+s');
  await wait(800);
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(NBF, 'utf8')); } catch {}
  const c1 = saved.cells && saved.cells[1];
  ok('Ctrl+S saves an .ipynb with execution counts and outputs (nbformat 4.5)', c1 && c1.execution_count === 1 && c1.outputs[0].output_type === 'execute_result' && JSON.stringify(c1.outputs[0].data['text/plain']) === '["360"]' && saved.cells[2].outputs[0].output_type === 'stream' && saved.nbformat_minor === 5 && saved.cells.length === 6 && saved.cells[5].outputs[0].ename === 'NameError', c1 ? JSON.stringify(c1.outputs).slice(0, 120) : 'not saved');
  await page.click('#nbRestart');
  await page.waitForFunction(() => /idle/.test($('#nbKernel').textContent), null, { timeout: 20000 }).catch(() => {});
  await page.evaluate(() => nbRun([NB.nb.cells[2].id]));
  await page.waitForFunction(() => !NB.busy && NB.nb.cells[2].outputs.length, null, { timeout: 20000 }).catch(() => {});
  ok('Restart: variables are gone (the cell that needs "total" fails)', await page.evaluate(() => /NameError: name 'total'/.test($$('#nbCells .nb-cell')[2].querySelector('.nb-outputs').textContent)));
  await page.click('#nbJson');
  ok('View JSON shows the file; 📓 Notebook goes back', await page.evaluate(() => $('#nbView').classList.contains('hidden') && /"cell_type": "markdown"/.test(editor.getValue()) && !$('#nbBack').classList.contains('hidden')));
  await page.click('#nbBack');
  ok('…back in the notebook view', await page.evaluate(() => !$('#nbView').classList.contains('hidden')));

  // ---------- Test Explorer: Jest + pytest ----------
  await page.evaluate(() => { showSide('tests'); discover(); });
  await page.waitForFunction(() => TX.tests.length >= 4, null, { timeout: 60000 }).catch(() => {});
  const found = await page.evaluate(() => TX.tests.map((t) => `${baseName(t.project)}|${t.fqn}|${t.line}`).sort());
  ok('Test Explorer finds Jest tests (from the files) and pytest tests (pytest --collect-only)', JSON.stringify(found) === JSON.stringify(['jest.tests|src/cart.test.js::cart › empty is zero|4', 'jest.tests|src/cart.test.js::cart › sums|3', 'pytest.tests|tests/test_tax.py::test_rate|1', 'pytest.tests|tests/test_tax.py::test_wrong|4']), found.join(' ; '));
  ok('…the tree shows the frameworks as projects', await page.evaluate(() => /jest/.test($('#txTree').textContent) && /pytest/.test($('#txTree').textContent)));
  await page.evaluate(() => runNodes(allNodes()));
  await page.waitForFunction(() => !TX.runId && !TX.queue.length && TX.results.size >= 4, null, { timeout: 120000 }).catch(() => {});
  const st = await page.evaluate(() => TX.tests.map((t) => `${t.fqn}=${statusOfFqn(t.fqn)}`).sort());
  ok('Run All: passed and failed per test', JSON.stringify(st) === JSON.stringify(['src/cart.test.js::cart › empty is zero=failed', 'src/cart.test.js::cart › sums=passed', 'tests/test_tax.py::test_rate=passed', 'tests/test_tax.py::test_wrong=failed']), st.join(' ; '));
  await page.waitForFunction(() => TX.selected && TX.selected.test, null, { timeout: 5000 }).catch(() => {});
  const det = await page.evaluate(() => $('#txDetails').textContent);
  ok('…the first failure is selected with its message and source link', /Failed/.test(det) && /(Expected|toBe|assert 4 == 5)/.test(det) && /line \d/.test(det), det.slice(0, 160).replace(/\n/g, ' '));
  await page.evaluate(() => { const t = TX.tests.find((x) => /test_rate/.test(x.fqn)); TX.results.clear(); runNodes([{ kind: 'test', key: `t:${t.key}`, project: t.project, test: t, tests: [t] }]); });
  await page.waitForFunction(() => !TX.runId && !TX.queue.length && TX.results.size >= 1, null, { timeout: 60000 }).catch(() => {});
  ok('Run one test: only it runs', await page.evaluate(() => [...TX.results.keys()].join() === 'tests/test_tax.py::test_rate' && /pytest .*tests\/test_tax\.py::test_rate/.test($('#panel-output').textContent)), await page.evaluate(() => [...TX.results.keys()].join()));
  fs.writeFileSync(JT, fs.readFileSync(JT, 'utf8').replace("  test('empty is zero'", "  test('one item', () => { expect(total([5])).toBe(5); });\n  test('empty is zero'"));
  await page.evaluate((f) => openFile(f), JT);
  await page.waitForFunction((f) => state.active && state.active.path === f, JT, { timeout: 5000 });
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => TX.tests.some((t) => /one item/.test(t.fqn)), null, { timeout: 20000 }).catch(() => {});
  ok('Saving a test file finds its new tests', await page.evaluate(() => TX.tests.some((t) => t.fqn === 'src/cart.test.js::cart › one item')));

  // ---------- Timeline ----------
  await page.evaluate((f) => openFile(f), NOTE);
  await page.waitForFunction((f) => state.active && state.active.path === f, NOTE, { timeout: 5000 });
  await page.evaluate(() => { editor.getModel().setValue('first line\nsecond line\nthird line\n'); });
  await page.keyboard.press('Control+s');
  await wait(500);
  await page.evaluate(() => commands.showTimeline());
  await page.waitForFunction(() => $$('#tlnBody tr[data-kind]').length >= 3, null, { timeout: 10000 }).catch(() => {});
  const tl = await page.evaluate(() => [...$$('#tlnBody tr[data-kind]')].map((r) => `${r.dataset.kind}:${r.children[1].textContent}`));
  ok('Timeline: the save (Local History) and both commits, newest first', JSON.stringify(tl) === JSON.stringify(['local:File Saved', 'git:add the second line', 'git:initial notes']), tl.join(' | '));
  await page.click('#tlnBody tr[data-kind="git"]:last-child');
  await page.waitForFunction(() => !$('#diffView').classList.contains('hidden'), null, { timeout: 10000 }).catch(() => {});
  ok('…clicking a commit compares that version with the file', await page.evaluate(() => /initial notes ↔ current/.test($('#diffTitle').textContent) && gitState.diff && gitState.diff.originalModel.getValue() === 'first line\n'), await page.evaluate(() => $('#diffTitle').textContent));
  await wait(1000); // Monaco's diff editor finishes setting up (closing it at once throws inside Monaco)
  await page.evaluate(() => closeDiff());
  await page.uncheck('#tlnGit');
  ok('…Git commits can be hidden', await page.evaluate(() => [...$$('#tlnBody tr[data-kind]')].every((r) => r.dataset.kind === 'local')));

  // ---------- Emmet ----------
  const html = path.join(P, 'page.html');
  fs.writeFileSync(html, '');
  await page.evaluate((f) => openFile(f), html);
  await page.waitForFunction((f) => state.active && state.active.path === f, html, { timeout: 5000 });
  await page.evaluate(() => { editor.focus(); });
  await page.keyboard.type('ul>li.item*2');
  await wait(400);
  await page.keyboard.press('Tab');
  await wait(400);
  const em = await page.evaluate(() => editor.getValue());
  ok('Emmet: ul>li.item*2 + Tab expands', /<ul>\s*<li class="item"><\/li>\s*<li class="item"><\/li>\s*<\/ul>/.test(em), JSON.stringify(em));

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 15000))]);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
