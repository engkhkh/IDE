const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
const ok = (name, cond, extra = '') => { step = name; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
(async () => {
  const P = path.join(W, 'p8run'); fs.rmSync(P, { recursive: true, force: true }); fs.mkdirSync(P, { recursive: true });
  execSync(`cp -r ${W}/testfw/TestDemoCov ${P}/TestDemo`);
  const T = path.join(P, 'TestDemo');
  const ud = path.join(W, 'ud8-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); });
  await page.evaluate(() => { window.confirm = () => true; window.alert = (m) => { window.__alert = m; }; });
  const wait = (ms) => page.waitForTimeout(ms);
  const shot = (n) => page.screenshot({ path: path.join(W, n) });
  const waitRun = (ms = 300000) => page.waitForFunction(() => !TX.runId && !TX.queue.length && TX.running.size === 0, null, { timeout: ms }).then(() => wait(800));
  const covRows = () => page.$$eval('#covBody tr', (r) => r.map((x) => [...x.children].map((c) => c.innerText.trim()).join(' | ')));
  const decoKinds = (file) => page.evaluate((f) => {
    const m = monaco.editor.getModels().find((x) => x.uri.fsPath === f);
    if (!m) return null;
    const out = {};
    for (const d of m.getAllDecorations()) { const k = /cov-(covered|partial|uncovered)/.exec(d.options.className || ''); if (k) out[d.range.startLineNumber] = k[1]; }
    return out;
  }, file);

  // 0) menu
  const menuLabels = await app.evaluate(({ Menu }) => { const t = Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'Test'); return t.submenu.items.map((i) => i.label); });
  ok('Test menu has the coverage commands', ['Analyze Code Coverage for All Tests', 'Analyze Code Coverage for Selected Tests', 'Code Coverage Results', 'Show Code Coverage Coloring', 'Import Coverage Results...', 'Clear Coverage Results'].every((l) => menuLabels.some((x) => x.startsWith(l))), menuLabels.filter((l) => /overage/.test(l)).length + ' items');

  // 1) no collector yet -> offer to add coverlet.collector
  await page.evaluate((p) => openFolder(p), T);
  await page.waitForFunction(() => TX.tests.length >= 10, null, { timeout: 60000 }).catch(() => {});
  ok('tests discovered', await page.evaluate(() => TX.tests.length), String(await page.evaluate(() => TX.tests.length)));
  await page.evaluate(() => commands.coverageAll());
  await wait(500);
  ok('coverage run starts', await page.evaluate(() => !!TX.runId || TX.running.size > 0 || TX.queue.length > 0));
  await waitRun();
  await page.waitForSelector('#covAddCollector', { timeout: 15000 }).catch(() => {});
  const dlgText = await page.$eval('.dlg-body', (e) => e.innerText).catch(() => '');
  ok('no collector: dialog offers to add coverlet.collector', /No coverage data was collected/.test(dlgText) && /coverlet\.collector/.test(dlgText), dlgText.replace(/\s+/g, ' ').slice(0, 90));
  const outText = await page.textContent('#panel-output');
  ok('run used Microsoft Code Coverage (cobertura) first', /--collect "Code Coverage;Format=cobertura"/.test(outText));

  // 2) add it -> re-run -> results
  await page.click('#covAddCollector');
  await page.waitForFunction(() => COV.data, null, { timeout: 400000 }).catch(() => {});
  await wait(800);
  const csproj = fs.readFileSync(path.join(T, 'Calc.Tests', 'Calc.Tests.csproj'), 'utf8');
  ok('coverlet.collector added to the test project', /coverlet\.collector/.test(csproj));
  ok('re-run used coverlet ("XPlat Code Coverage")', /--collect "XPlat Code Coverage"/.test(await page.textContent('#panel-output')));
  const totals = await page.evaluate(() => COV.data && COV.data.totals);
  ok('coverage totals match coverlet (14/22 lines, 5/10 branches)', totals && totals.covered === 14 && totals.total === 22 && totals.bc === 5 && totals.bt === 10, JSON.stringify(totals));
  ok('Code Coverage Results window is shown', await page.evaluate(() => $('#panel-coverage').classList.contains('active')));
  const sumText = await page.textContent('#covSummary');
  ok('summary: 63.6% lines, 50% branches', /63\.6% lines/.test(sumText) && /50% branches/.test(sumText), sumText.replace(/\s+/g, ' '));
  ok('status bar shows coverage', (await page.textContent('#stCov')) === 'Coverage 63.6%' && !(await page.evaluate(() => $('#stCov').classList.contains('hidden'))));
  let r = await covRows();
  ok('tree: module > namespaces > classes', r.some((x) => /^.*Calc \| 14 \| 8 \| 63\.6%/.test(x)) && r.some((x) => /Calc\.Extra \| 0 \| 4 \| 0%/.test(x)) && r.some((x) => /Calculator \| 14 \| 4/.test(x)), r.slice(0, 5).join(' || '));
  // expand Calculator
  await page.evaluate(() => { const row = [...document.querySelectorAll('#covBody tr')].find((x) => x.querySelector('.label').textContent === 'Calculator'); row.querySelector('.chev').click(); });
  await wait(300);
  r = await covRows();
  ok('methods with lines + branches (Grade 6/7, Clamp 0%)', r.some((x) => /Grade \| 6 \| 1 \| 85\.7% \| 75% \(3\/4\)/.test(x)) && r.some((x) => /Clamp \| 0 \| 3 \| 0% \| 0% \(0\/4\)/.test(x)) && r.some((x) => /AddLaterAsync \| 4 \| 0 \| 100%/.test(x)), r.filter((x) => /Grade|Clamp|AddLater/.test(x)).join(' || '));

  // 3) editor coloring
  const calc = path.join(T, 'Calc', 'Calculator.cs');
  await page.evaluate(() => { const row = [...document.querySelectorAll('#covBody tr')].find((x) => x.querySelector('.label').textContent === 'Clamp'); row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  await wait(1200);
  ok('double-click a method opens it', await page.evaluate(() => state.active && baseName(state.active.path) === 'Calculator.cs' && editor.getPosition().lineNumber === 19));
  let k = await decoKinds(calc);
  ok('lines colored: covered / partial / not covered', k && k[5] === 'covered' && k[13] === 'partial' && k[15] === 'uncovered' && k[20] === 'uncovered' && k[11] === 'covered', JSON.stringify(k));
  const domCounts = await page.evaluate(() => ({ c: document.querySelectorAll('.view-overlays .cov-covered').length, p: document.querySelectorAll('.view-overlays .cov-partial').length, u: document.querySelectorAll('.view-overlays .cov-uncovered').length, bars: document.querySelectorAll('.cov-bar').length }));
  ok('coloring is drawn in the editor (lines + gutter bars)', domCounts.c > 0 && domCounts.p > 0 && domCounts.u > 0 && domCounts.bars > 0, JSON.stringify(domCounts));
  await page.evaluate(() => editor.revealLineInCenter(12));
  await wait(400);
  await shot('p8-coverage.png');
  await page.evaluate(() => commands.coverageToggleColoring());
  await wait(300);
  k = await decoKinds(calc);
  ok('coloring can be turned off', k && Object.keys(k).length === 0);
  await page.evaluate(() => commands.coverageToggleColoring());
  await wait(300);
  ok('...and on again', Object.keys(await decoKinds(calc)).length === 18);
  // a file opened later is colored too
  await page.evaluate((p) => openFile(p), path.join(T, 'Calc', 'Unused.cs'));
  await wait(800);
  k = await decoKinds(path.join(T, 'Calc', 'Unused.cs'));
  ok('files opened afterwards are colored', k && Object.values(k).length === 4 && Object.values(k).every((x) => x === 'uncovered'), JSON.stringify(k));

  // 4) coverage for selected tests only (GradeTests class) from the Test Explorer
  await page.evaluate(() => { showSide('tests'); const t = allTests().find((x) => x.className === 'Calc.Tests.GradeTests'); TX.selected = { kind: 'class', key: `c:${t.project}|${t.className}`, project: t.project, className: t.className, tests: allTests().filter((x) => x.className === t.className) }; render(); });
  await page.click('#txCover');
  await page.waitForFunction(() => COV.data && COV.data.totals.covered < 14, null, { timeout: 300000 }).catch(() => {});
  await waitRun();
  const sel = await page.evaluate(() => { const calcNode = COV.data.tree[0].children.find((n) => n.name === 'Calc').children.find((n) => n.name === 'Calculator'); const m = (n) => calcNode.children.find((x) => x.name === n); return { total: COV.data.totals, add: m('Add').covered, grade: m('Grade').covered, sum: m('SumEven').covered }; });
  ok('Analyze Code Coverage for selected tests (GradeTests only)', sel.add === 0 && sel.grade === 6 && sel.sum === 1, JSON.stringify(sel));
  k = await decoKinds(calc);
  ok('editor coloring follows the new results', k[5] === 'uncovered' && k[13] === 'partial', `line5=${k[5]}`);

  // 5) edits mark results out of date
  await page.evaluate((p) => openFile(p), calc);
  await wait(500);
  await page.evaluate(() => { const m = editor.getModel(); m.applyEdits([{ range: new monaco.Range(1, 1, 1, 1), text: '// edited\n' }]); });
  await page.evaluate(() => saveActive ? saveActive() : commands.save());
  await wait(800);
  ok('saving a covered file marks results "out of date"', /out of date/.test(await page.textContent('#covSummary')));
  k = await decoKinds(calc);
  ok('coloring moves with the edit', k[6] === 'uncovered' && k[14] === 'partial', `line6=${k[6]} line14=${k[14]}`);

  // 6) import LCOV (Node/Jest) and coverage.py XML
  const js = path.join(T, 'web', 'math.js');
  fs.mkdirSync(path.dirname(js), { recursive: true });
  fs.writeFileSync(js, 'function add(a, b) {\n  return a > 0 ? a + b : b;\n}\n\nfunction sub(a, b) {\n  return a - b;\n}\nmodule.exports = { add, sub };\n');
  fs.writeFileSync(path.join(T, 'lcov.info'), `TN:\nSF:${js}\nFN:1,add\nFN:5,sub\nFNDA:2,add\nFNDA:0,sub\nDA:1,1\nDA:2,2\nDA:5,0\nDA:6,0\nDA:8,1\nBRDA:2,0,0,2\nBRDA:2,0,1,0\nend_of_record\n`);
  await page.evaluate((f) => importCoverage(f), path.join(T, 'lcov.info'));
  await wait(800);
  const imp = await page.evaluate(() => COV.data.totals);
  ok('Import LCOV (Jest / c8 / nyc)', imp.covered === 3 && imp.total === 5 && imp.bc === 1 && imp.bt === 2, JSON.stringify(imp));
  ok('imported results replace the stale flag + show the file name', /Imported lcov\.info/.test(await page.textContent('#covSummary')) && !/out of date/.test(await page.textContent('#covSummary')));
  await page.evaluate((p) => openFile(p), js);
  await wait(800);
  k = await decoKinds(js);
  ok('imported coverage colors a JavaScript file', k && k[2] === 'partial' && k[5] === 'uncovered' && k[1] === 'covered', JSON.stringify(k));
  fs.writeFileSync(path.join(T, 'coverage.xml'), `<?xml version="1.0" ?>\n<coverage version="7.6" line-rate="0.5"><sources><source>${path.join(T, 'web')}</source></sources><packages><package name="."><classes><class name="tool.py" filename="tool.py"><methods/><lines><line number="1" hits="1"/><line number="2" hits="0"/></lines></class></classes></package></packages></coverage>\n`);
  fs.writeFileSync(path.join(T, 'web', 'tool.py'), 'print(1)\nprint(2)\n');
  await page.evaluate((f) => importCoverage(f), path.join(T, 'coverage.xml'));
  await wait(600);
  r = await covRows();
  ok('Import coverage.py XML', r.some((x) => /tool\.py \| 1 \| 1 \| 50%/.test(x)), r.join(' || '));
  await page.evaluate(() => importCoverage(require ? null : null)).catch(() => {});
  await page.evaluate(() => { window.__alert = null; });
  fs.writeFileSync(path.join(T, 'bad.txt'), 'hello');
  await page.evaluate((f) => importCoverage(f), path.join(T, 'bad.txt'));
  ok('unsupported files get a clear message', /Not a coverage file/.test(await page.evaluate(() => window.__alert || '')));

  // 7) clear
  await page.click('#covClear');
  await wait(300);
  ok('Clear removes results, coloring and the status item', await page.evaluate(() => !COV.data && $('#stCov').classList.contains('hidden') && !monaco.editor.getModels().some((m) => m.getAllDecorations().some((d) => /cov-/.test(d.options.className || '')))));
  // Test Explorer still fine
  const c = await page.evaluate(() => { const t = allTests(); return { total: t.length, failed: t.filter((x) => statusOfFqn(x.fqn) === 'failed').length }; });
  ok('test results were recorded during coverage runs', c.total >= 11, JSON.stringify(c));

  const real = errors.filter((e) => !/Failed to load resource/.test(e));
  console.log(real.length ? `PAGE ERRORS:\n${real.join('\n')}` : 'PAGE ERRORS: none');
  await app.close();
})().catch((e) => { console.log(`TEST CRASHED at "${step}": ${e.message}`); process.exit(1); });
