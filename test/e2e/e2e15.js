// Phase 15: Performance Profiler - CPU usage by function, call tree, callers/callees, hot path, allocations, hot lines
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p15');
  fs.rmSync(D, { recursive: true, force: true });
  for (const d of ['node', 'py', 'dn']) fs.mkdirSync(path.join(D, d), { recursive: true });
  const nodeFile = path.join(D, 'node', 'work.js');
  fs.writeFileSync(nodeFile, [
    'const keep = [];',
    'function hot(n) { let x = 0; for (let i = 0; i < n; i++) x += Math.sqrt(i); return x; }',
    'function warm(n) { let x = 0; for (let i = 0; i < n; i++) x += i % 7; return x; }',
    'function make() { for (let i = 0; i < 150000; i++) keep.push({ id: i, name: "w" + i }); }',
    'let t = 0;',
    'for (let r = 0; r < 25; r++) { t += hot(2e6); t += warm(4e5); }',
    'make();',
    "console.log('profiled', t > 0, keep.length);",
    ''
  ].join('\n'));
  const pyFile = path.join(D, 'py', 'w.py');
  fs.writeFileSync(pyFile, 'def hot(n):\n    return sum(i * i for i in range(n))\n\ndef main():\n    for _ in range(5):\n        hot(150000)\n    print("py done")\n\nmain()\n');
  const DN = path.join(D, 'dn');
  fs.writeFileSync(path.join(DN, 'nuget.config'), '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>');
  fs.writeFileSync(path.join(DN, 'dn.csproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
  const dnProgram = path.join(DN, 'Program.cs');
  fs.writeFileSync(dnProgram, [
    'var keep = new List<Widget>();',
    'double x = 0;',
    'for (int r = 0; r < 120000; r++) x += Work.Spin(x);',
    'for (int i = 0; i < 100000; i++) keep.Add(new Widget(i));',
    'if (File.Exists("loop.txt")) while (true) x += Work.Spin(x);',
    'Console.WriteLine($"dotnet done {x > 0} {keep.Count}");',
    '',
    'record Widget(int Id) { public byte[] Data = new byte[100]; }',
    '',
    'static class Work',
    '{',
    '    public static double Spin(double v)',
    '    {',
    '        double s = 0;',
    '        for (int i = 0; i < 1000; i++) s += Math.Sqrt(v + i);',
    '        return s;',
    '    }',
    '}',
    ''
  ].join('\n'));

  const ud = path.join(W, 'ud15-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, diagShowOnDebug: true }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; localStorage.removeItem('nova.profilerOpts'); PF.opts = { cpu: true, alloc: false }; });
  const wait = (ms) => page.waitForTimeout(ms);
  const waitReport = (ms = 120000) => page.waitForFunction((at) => PF.report && PF.report.at > at && PF.open, await page.evaluate(() => (PF.report ? PF.report.at : 0)), { timeout: ms, polling: 300 }).then(() => true, () => false);
  const rows = (id) => page.$$eval(`#${id} tr`, (r) => r.slice(1).map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const menu = await app.evaluate(({ Menu }) => { const d = Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'Debug'); return d.submenu.items.map((i) => i.label); });
  ok('Debug menu: Open Last Performance Report', menu.includes('Open Last Performance Report'));

  // ---------- Node.js ----------
  await page.evaluate((p) => openFolder(p), path.join(D, 'node'));
  await page.evaluate((p) => openFile(p), nodeFile);
  await wait(800);
  await page.keyboard.press('Alt+F2');
  await page.waitForSelector('#pfDlg:not(.hidden)', { timeout: 5000 }).catch(() => {});
  ok('Alt+F2 opens the profiler options', await page.isVisible('#pfDlg') && /Node\.js: work\.js/.test(await page.textContent('#pfTarget')));
  ok('options: CPU on, allocations off by default', await page.evaluate(() => $('#pfCpu').checked && !$('#pfAlloc').checked && !$('#pfAlloc').disabled));
  await page.check('#pfAlloc');
  let p0 = page.evaluate(() => (PF.report ? PF.report.at : 0));
  await page.click('#pfStart');
  const startAt = await p0;
  const got = await page.waitForFunction((at) => PF.report && PF.report.at > at && PF.open, startAt, { timeout: 90000, polling: 300 }).then(() => true, () => false);
  ok('program runs, then the report opens', got && /profiled true 150000/.test(await page.$eval('#panel-output', (e) => e.innerText)));
  ok('the Diagnostic Tools charts recorded the run too', await page.evaluate(() => DG.s && DG.s.kind === 'profile' && DG.s.ended && DG.s.samples.length > 1 && DG.s.report === PF.report));
  let fr = await rows('pfFunctions');
  ok('Functions: hot() uses most self CPU', /^hot \(work\.js:2\)/.test(await page.evaluate(() => { const m = PF.model; const i = m.list.filter((k) => !m.fns[k].framework).sort((a, b) => m.fns[b].self - m.fns[a].self)[0]; return m.fns[i].name; })), fr.slice(0, 3).join(' | '));
  ok('Functions: ms and % columns', fr.some((r) => /^hot \(work\.js:2\) [\d,.]+ ms \d+\.\d% [\d,.]+ ms \d+\.\d% work\.js$/.test(r)), fr.find((r) => /^hot/.test(r)));
  ok('Just My Code: Node internals grouped as [External Code]', fr.some((r) => /^\[External Code\]/.test(r)) && !fr.some((r) => /loader:|run_main_module/.test(r)));
  await page.uncheck('#pfJmc');
  fr = await rows('pfFunctions');
  ok('Just My Code off: internals listed', fr.some((r) => /loader:/.test(r)) && !fr.some((r) => /^\[External Code\]/.test(r)));
  await page.check('#pfJmc');
  await page.fill('#pfSearch', 'warm');
  fr = await rows('pfFunctions');
  ok('search filters functions', fr.length === 1 && /^warm \(work\.js:3\)/.test(fr[0]), fr.join(' | '));
  await page.fill('#pfSearch', '');
  await page.click('#pfFunctions th:has-text("Total CPU")');
  fr = await rows('pfFunctions');
  ok('sort by Total CPU', /work\.js:1\)|\[External Code\]/.test(fr[0]) && !/^warm/.test(fr[0]), fr[0]);
  // call tree + hot path
  await page.click('#pfViews button[data-view="tree"]');
  const tree = await page.$$eval('#pfTree tr', (r) => r.slice(1).map((x) => ({ hot: x.classList.contains('pf-hotrow'), t: x.innerText.replace(/\s+/g, ' ').trim() })));
  const hotRows = tree.filter((r) => r.hot);
  ok('Call Tree: hot path expanded down to hot()', hotRows.length >= 2 && /🔥\s*hot \(work\.js:2\)/.test(hotRows[hotRows.length - 1].t), hotRows.map((r) => r.t.slice(0, 40)).join(' > '));
  // callers/callees
  await page.evaluate(() => { PF.selected = PF.model.fns.findIndex((f) => /^hot \(/.test(f.name)); PF.current = null; });
  await page.click('#pfViews button[data-view="callers"]');
  const cur = await page.textContent('#pfCurrent');
  const callers = await rows('pfCallers');
  const callees = await rows('pfCallees');
  ok('Caller/Callee: hot() called from the module code', /hot \(work\.js:2\)/.test(cur) && callers.some((r) => /\(anonymous\) \(work\.js:1\)/.test(r)), `${cur.slice(0, 60)} | callers: ${callers.join(', ')} | callees: ${callees.join(', ')}`);
  await page.click('#pfCallers tr:nth-child(2)');
  ok('click a caller: it becomes the current function', /\(anonymous\) \(work\.js:1\)/.test(await page.textContent('#pfCurrent')) && (await rows('pfCallees')).some((r) => /^hot/.test(r) && true) && (await rows('pfCallees')).some((r) => /^warm/.test(r)));
  // go to source
  await page.click('#pfViews button[data-view="functions"]');
  await page.dblclick('#pfFunctions tr:has-text("warm (work.js:3)")');
  await wait(600);
  ok('double-click: goes to the function in the editor', await page.evaluate(() => !PF.open && /work\.js$/.test(state.active.path) && editor.getPosition().lineNumber === 3));
  // hot lines
  await page.evaluate(() => commands.profilerReport());
  await page.click('#pfHints');
  await page.evaluate(() => commands.profilerReport && pfHideReport());
  await wait(500);
  const hint = await page.evaluate(() => [...document.querySelectorAll('#editor .pf-hint')].map((e) => e.textContent));
  ok('Hot Lines: time per line shown in the editor', hint.some((t) => /⏱ [\d,.]+ ms \(\d+\.\d%\)/.test(t)) && hint.some((t) => /function/.test(t) || /total/.test(t)), hint.slice(0, 3).join(' | '));
  ok('hottest line is the loop in hot()', await page.evaluate(() => { const ls = pfLinesFor(state.active.path); let best = null; for (const [l, e] of ls) if (e.ms && (!best || e.ms > best[1])) best = [l, e.ms]; return best && best[0] === 2; }));
  // allocations
  await page.evaluate(() => { commands.profilerReport(); });
  await page.click('#pfTabs button[data-tab="alloc"]');
  const al = await rows('pfAlloc');
  ok('Allocations: make() allocated the most', /^make \(work\.js:4\) [\d.]+ MB/.test(al[0] || ''), al.slice(0, 3).join(' | '));
  await page.keyboard.press('Escape');
  ok('Esc closes the report', await page.evaluate(() => !PF.open));
  // Diagnostic Tools summary
  await page.evaluate(() => { showSide('diag'); DG.tab = 'summary'; dgRender(); });
  const sum = await page.textContent('#dgProfileSummary');
  ok('Diagnostic Tools summary: top functions + allocations', /Top functions/.test(sum) && /hot \(work\.js:2\)/.test(sum) && /Most allocated/.test(sum), sum.replace(/\s+/g, ' ').slice(0, 160));
  await page.click('#dgProfileSummary a.pf-top');
  ok('click a top function: report at Caller/Callee', await page.evaluate(() => PF.open && PF.view === 'callers' && /hot \(/.test($('#pfCurrent').innerText)));
  await page.screenshot({ path: path.join(W, 'p15-callers.png') });
  await page.evaluate(() => { PF.view = 'tree'; pfRender(); });
  await page.screenshot({ path: path.join(W, 'p15-calltree.png') });
  await page.evaluate(() => pfHideReport());

  // ---------- Python ----------
  await page.evaluate((p) => openFolder(p), path.join(D, 'py'));
  await page.evaluate((p) => openFile(p), pyFile);
  await wait(500);
  await page.evaluate(() => commands.performanceProfiler());
  ok('Python: allocations not offered', await page.evaluate(() => $('#pfAlloc').disabled && /Python: w\.py/.test($('#pfTarget').textContent)));
  p0 = await page.evaluate(() => (PF.report ? PF.report.at : 0));
  await page.click('#pfStart');
  const gotPy = await page.waitForFunction((at) => PF.report && PF.report.at > at && PF.open, p0, { timeout: 60000, polling: 300 }).then(() => true, () => false);
  fr = gotPy ? await rows('pfFunctions') : [];
  ok('Python: functions with call counts (cProfile)', fr.some((r) => /^hot \(w\.py:1\) .* 5 w\.py$/.test(r)) && fr.some((r) => /^main \(w\.py:4\) .* 1 w\.py$/.test(r)), fr.slice(0, 4).join(' | '));
  ok('Python: no call tree (flat profile)', await page.evaluate(() => $('#pfViews button[data-view="tree"]').disabled));
  await page.evaluate(() => { PF.selected = PF.model.fns.findIndex((f) => f.name === 'hot (w.py:1)'); PF.current = null; });
  await page.click('#pfViews button[data-view="callers"]');
  ok('Python: callers of hot() = main()', (await rows('pfCallers')).some((r) => /^main \(w\.py:4\)/.test(r)));
  await page.evaluate(() => pfHideReport());

  // ---------- .NET ----------
  await page.evaluate((p) => openFolder(p), DN);
  await page.waitForFunction(() => state.project && state.project.type === 'dotnet' && state.project.startup, null, { timeout: 30000 }).catch(() => {});
  await page.evaluate((p) => openFile(p), dnProgram);
  await page.evaluate(() => commands.performanceProfiler());
  ok('.NET: target is the startup project', /\.NET project dn\.csproj/.test(await page.textContent('#pfTarget')));
  await page.check('#pfAlloc');
  p0 = await page.evaluate(() => (PF.report ? PF.report.at : 0));
  await page.click('#pfStart');
  const gotDn = await page.waitForFunction((at) => PF.report && PF.report.at > at && PF.open, p0, { timeout: 240000, polling: 500 }).then(() => true, () => false);
  const out = await page.$eval('#panel-output', (e) => e.innerText);
  ok('.NET: builds, then runs the program directly (no dotnet run)', gotDn && /Build started/.test(out) && /> dotnet ".*dn\.dll"/.test(out) && /dotnet done True 100000/.test(out), out.slice(-300).replace(/\s+/g, ' '));
  fr = gotDn ? await rows('pfFunctions') : [];
  ok('.NET: Work.Spin is the hot function (EventPipe samples)', await page.evaluate(() => { const m = PF.model; const mine = m.list.filter((k) => !m.fns[k].framework); return mine.length && m.fns[mine.sort((a, b) => m.fns[b].self - m.fns[a].self)[0]].name === 'Work.Spin(float64)'; }), fr.slice(0, 4).join(' | '));
  ok('.NET: framework code grouped as [External Code]', fr.some((r) => /^\[External Code\]/.test(r)) && !fr.some((r) => /^System\./.test(r)));
  await page.click('#pfViews button[data-view="tree"]');
  const dTree = await page.$$eval('#pfTree tr.pf-hotrow', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  ok('.NET: hot path Main > Work.Spin', dTree.length >= 2 && /Program\.<Main>\$/.test(dTree[0]) && dTree.some((t) => /Work\.Spin/.test(t)), dTree.map((t) => t.slice(0, 30)).join(' > '));
  await page.click('#pfViews button[data-view="functions"]');
  await page.dblclick('#pfFunctions tr:has-text("Work.Spin(float64)")');
  await page.waitForFunction(() => !PF.open, null, { timeout: 10000 }).catch(() => {});
  await wait(500);
  ok('.NET: Go to Source finds the method in the .cs file', await page.evaluate(() => /Program\.cs$/.test(state.active.path) && editor.getPosition().lineNumber === 12));
  await page.evaluate(() => commands.profilerReport());
  await page.click('#pfTabs button[data-tab="alloc"]');
  const dal = await rows('pfAlloc');
  ok('.NET allocations by type: Byte[] and Widget', dal.some((r) => /^▸?\s*System\.Byte\[\] [\d.]+ MB/.test(r)) && dal.some((r) => /^▸?\s*Widget [\d.]+ MB/.test(r)), dal.slice(0, 3).join(' | '));
  await page.click('#pfAlloc tr[data-name="Widget"] .chev');
  const sub = await page.$$eval('#pfAlloc tr.pf-sub', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  ok('.NET: who allocated Widget: Program.<Main>$', sub.some((t) => /allocated by Program\.<Main>\$/.test(t)), sub.join(' | '));
  await page.evaluate(() => pfHideReport());
  await page.screenshot({ path: path.join(W, 'p15-dotnet.png') });

  // Stop a long-running .NET program: the trace still ends cleanly with method names
  fs.writeFileSync(path.join(DN, 'loop.txt'), 'x');
  await page.evaluate(() => { PF.opts = { cpu: true, alloc: false }; pfStart({ cpu: true, alloc: false }); });
  await page.waitForFunction(() => DG.s && DG.s.kind === 'profile' && !DG.s.ended && DG.s.samples.length > 6 && PF.active, null, { timeout: 120000, polling: 300 }).catch(() => {});
  await wait(1500);
  p0 = await page.evaluate(() => PF.report.at);
  await page.evaluate(() => commands.stop());
  const gotStop = await page.waitForFunction((at) => PF.report && PF.report.at > at, p0, { timeout: 60000, polling: 300 }).then(() => true, () => false);
  ok('Stop while profiling .NET: report still has method names', gotStop && await page.evaluate(() => PF.model && PF.model.fns.some((f) => f.name === 'Work.Spin(float64)' && f.self > 100)), await page.evaluate(() => PF.report && JSON.stringify(PF.report.notes)));
  ok('the stopped program is gone', await page.evaluate(() => !state.runId));
  fs.rmSync(path.join(DN, 'loop.txt'));
  await page.evaluate(() => pfHideReport());

  // reopen the last report from the menu command
  await page.evaluate(() => commands.profilerReport());
  ok('Open Last Performance Report', await page.evaluate(() => PF.open && /dn/.test($('#pfTitle').textContent)));
  await page.evaluate(() => pfHideReport());

  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
