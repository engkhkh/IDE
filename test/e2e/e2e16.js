// Phase 16: .NET source lines in the profiler (portable PDB) + managed heap snapshots (profiling and debugging)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p16', 'mem');
  fs.rmSync(path.join(W, 'p16'), { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(path.join(D, 'nuget.config'), '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>');
  fs.writeFileSync(path.join(D, 'mem.csproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
  const prog = path.join(D, 'Program.cs');
  fs.writeFileSync(prog, [
    'var keep = new List<Order>();',                                              // 1
    'double x = 0;',                                                              // 2
    'for (int r = 0; r < 100000; r++) x += Pricing.Compute(x);',                   // 3
    'for (int i = 0; i < 10000; i++) keep.Add(new Order(i, $"order {i}"));',     // 4
    'Console.WriteLine("phase1");',                                               // 5
    'while (File.Exists("hold.txt") && !File.Exists("go.txt")) Thread.Sleep(100);', // 6
    'for (int i = 0; i < 20000; i++) keep.Add(new Order(i, $"more {i}"));',      // 7
    'Console.WriteLine("phase2");',                                               // 8
    'while (File.Exists("hold.txt")) Thread.Sleep(100);',                         // 9
    'Console.WriteLine($"done {x > 0} {keep.Count}");',                           // 10
    '',                                                                           // 11
    'record Order(int Id, string Name);',                                         // 12
    '',                                                                           // 13
    'static class Pricing',                                                       // 14
    '{',                                                                          // 15
    '    public static double Compute(double v)',                                 // 16
    '    {',                                                                      // 17
    '        double s = 0;',                                                      // 18
    '        for (int i = 0; i < 1000; i++) s += Math.Sqrt(v + i);',              // 19
    '        return s;',                                                          // 20
    '    }',                                                                      // 21
    '}',                                                                          // 22
    ''
  ].join('\n'));
  const hold = path.join(D, 'hold.txt'), go = path.join(D, 'go.txt');

  const ud = path.join(W, 'ud16-' + Date.now());
  fs.mkdirSync(path.join(ud, 'debuggers'), { recursive: true });
  execSync(`cp -r ${W}/dbgtools/netcoredbg ${ud}/debuggers/`);
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, diagShowOnDebug: true }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  const rows = (id) => page.$$eval(`#${id} tr`, (r) => r.slice(1).map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const outHas = (re, ms = 120000) => page.waitForFunction((src) => new RegExp(src).test($('#panel-output').innerText), re.source, { timeout: ms, polling: 300 }).then(() => true, () => false);
  const snapshot = async () => {
    await page.evaluate(() => { DG.tab = 'memory'; dgRender(); });
    const n = await page.evaluate(() => DG.s.snapshots.length);
    await page.click('#dgSnapBtn2');
    await page.waitForFunction((k) => DG.s.snapshots.length === k + 1 && !DG.s.snapshots[k].heapPending, n, { timeout: 60000, polling: 200 }).catch(() => {});
    return page.evaluate((k) => { const sn = DG.s.snapshots[k]; return { heap: sn.heap && { objects: sn.heap.objects, bytes: sn.heap.bytes, order: (sn.heap.types.find((t) => t.name === 'Order') || {}).count }, err: sn.heapError }; }, n);
  };

  await page.evaluate((p) => openFolder(p), D);
  await page.waitForFunction(() => state.project && state.project.type === 'dotnet' && state.project.startup, null, { timeout: 30000 }).catch(() => {});
  await page.evaluate((p) => openFile(p), prog);

  // ---------- profiler: lines from the PDB ----------
  await page.evaluate(() => commands.performanceProfiler());
  await page.check('#pfCpu'); await page.check('#pfAlloc');
  let p0 = await page.evaluate(() => (PF.report ? PF.report.at : 0));
  await page.click('#pfStart');
  const got = await page.waitForFunction((at) => PF.report && PF.report.at > at && PF.open, p0, { timeout: 240000, polling: 500 }).then(() => true, () => false);
  ok('.NET profile report', got);
  const fn = await page.evaluate(() => { const f = PF.model.fns.find((x) => x.name === 'Pricing.Compute(float64)'); return f && { file: f.file, line: f.line }; });
  ok('functions carry their source file and line (from the PDB)', fn && /Program\.cs$/.test(fn.file) && fn.line === 17, JSON.stringify(fn));
  await page.dblclick('#pfFunctions tr:has-text("Pricing.Compute(float64)")');
  await page.waitForFunction(() => !PF.open, null, { timeout: 10000 }).catch(() => {});
  await wait(400);
  ok('Go to Source: the method in Program.cs', await page.evaluate(() => /Program\.cs$/.test(state.active.path) && editor.getPosition().lineNumber === 17));
  const lines = await page.evaluate(() => { const ls = pfLinesFor(state.active.path); return ls ? [...ls].map(([l, e]) => [l, Math.round(e.ms || 0)]) : null; });
  const hottest = lines && lines.filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1])[0];
  ok('.NET hot lines: the loop in Compute is the hottest line', hottest && hottest[0] === 19, JSON.stringify(lines));
  await page.evaluate(() => { commands.profilerReport(); });
  await page.click('#pfHints');
  await page.evaluate(() => pfHideReport());
  await wait(500);
  const hint = await page.evaluate(() => [...document.querySelectorAll('#editor .pf-hint')].map((e) => e.textContent.replace(/\s+/g, ' ')));
  ok('Hot Lines shown in the C# editor', hint.some((t) => /⏱ [\d,.]+ ms \(\d+\.\d%\)/.test(t)), hint.slice(0, 3).join(' | '));
  await page.screenshot({ path: path.join(W, 'p16-hotlines.png') });
  await page.evaluate(() => { PF.hints = false; pfApplyHintsAll(); commands.profilerReport(); });
  await page.click('#pfTabs button[data-tab="alloc"]');
  await page.click('#pfAlloc tr[data-name="Order"] .chev');
  const sub = await page.$$eval('#pfAlloc tr.pf-sub', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  ok('allocations: the allocating line (Main line 4)', sub.some((t) => /allocated by Program\.<Main>\$\(String\[\]\) line 4/.test(t)), sub.join(' | '));
  await page.dblclick('#pfAlloc tr.pf-sub:has-text("line 4")');
  await wait(500);
  ok('double-click: goes to the allocating line', await page.evaluate(() => !PF.open && editor.getPosition().lineNumber === 4));

  // ---------- heap snapshots while profiling ----------
  fs.writeFileSync(hold, 'x');
  await page.evaluate(() => { pfStart({ cpu: true, alloc: false }); });
  ok('program reaches phase 1', await outHas(/phase1/));
  await page.waitForFunction(() => DG.s && DG.s.kind === 'profile' && !DG.s.ended && DG.s.samples.length > 1, null, { timeout: 30000, polling: 200 }).catch(() => {});
  ok('Memory Usage tab has heap columns for .NET', await page.evaluate(() => { DG.tab = 'memory'; dgRender(); return /Objects \(Diff\)/.test($('#dgSnapTable').innerText) && /Heap Size/.test($('#dgSnapTable').innerText); }));
  const s1 = await snapshot();
  ok('snapshot 1: 10,000 Order objects', s1.heap && s1.heap.order === 10000, JSON.stringify(s1));
  // a new "phase2" line (the profiler run before printed one too)
  const ph2 = await page.evaluate(() => ($('#panel-output').innerText.match(/phase2/g) || []).length);
  fs.writeFileSync(go, 'x');
  ok('program reaches phase 2', await page.waitForFunction((k) => ($('#panel-output').innerText.match(/phase2/g) || []).length > k, ph2, { timeout: 120000, polling: 300 }).then(() => true, () => false));
  const s2 = await snapshot();
  ok('snapshot 2: 30,000 Order objects', s2.heap && s2.heap.order === 30000, JSON.stringify(s2));
  const row2 = (await rows('dgSnapTable'))[1] || '';
  ok('snapshot table: objects and heap size with diff', /\(\+[\d,]+\)/.test(row2) && /MB|KB/.test(row2), row2);
  await page.click('#dgSnapTable tr[data-snap="2"] .dg-heap-link');
  ok('heap view opens, compared with snapshot 1', await page.evaluate(() => HS.open && HS.index === 1 && HS.base === 0 && /Snapshot #2/.test($('#hsTitle').textContent)));
  const hr = await rows('hsTable');
  const order = hr.find((r) => /^Order /.test(r)) || '';
  ok('Order: 30,000 objects, +20,000 since snapshot 1', /^Order 30,000 \+20,000 /.test(order), order);
  ok('sorted by size; framework types listed', /^(System\.|Order)/.test(hr[0]) && hr.some((r) => /^System\.String /.test(r)), hr.slice(0, 3).join(' | '));
  await page.check('#hsMine');
  const mine = await rows('hsTable');
  ok('Hide framework types', mine.length >= 1 && mine.every((r) => !/^System\./.test(r)), mine.slice(0, 4).join(' | '));
  await page.uncheck('#hsMine');
  await page.selectOption('#hsBase', '-1');
  ok('compare with (none): no diff columns', !(await page.$('#hsTable th:has-text("Count Diff")')));
  await page.selectOption('#hsBase', '0');
  await page.fill('#hsSearch', 'order');
  const sr = await rows('hsTable');
  ok('search types', sr.length >= 1 && sr.every((r) => /order/i.test(r)), sr.join(' | '));
  await page.screenshot({ path: path.join(W, 'p16-heap.png') });
  await page.dblclick('#hsTable tr[data-type="Order"]');
  await wait(600);
  ok('double-click a type: goes to its declaration', await page.evaluate(() => !HS.open && /Program\.cs$/.test(state.active.path) && editor.getPosition().lineNumber === 12));
  fs.rmSync(hold);
  const ended = await page.waitForFunction(() => DG.s.ended, null, { timeout: 60000, polling: 300 }).then(() => true, () => false);
  ok('profiled program finishes; snapshots stay viewable', ended && await page.evaluate(() => { hsShow(DG.s, 1); const r = HS.open; hsHide(); return r; }));
  fs.rmSync(go);
  await page.waitForFunction(() => PF.report && !PF.active, null, { timeout: 60000, polling: 300 }).catch(() => {});
  await page.evaluate(() => { pfHideReport(); });

  // ---------- heap snapshots while debugging (F5) ----------
  fs.writeFileSync(hold, 'x');
  await page.evaluate(() => commands.debugStart());
  await page.waitForFunction(() => DG.s && DG.s.kind === 'debug' && DG.s.dotnet, null, { timeout: 120000, polling: 300 }).catch(() => {});
  ok('debugging .NET: Diagnostic Tools knows it is .NET', await page.evaluate(() => DG.s && DG.s.kind === 'debug' && DG.s.dotnet === true));
  const ph1 = await page.waitForFunction(() => /phase1/.test($('#panel-output').innerText.split('Debugging').pop() || ''), null, { timeout: 120000, polling: 300 }).then(() => true, () => false);
  await page.waitForFunction(() => DG.s.samples.length > 1, null, { timeout: 20000, polling: 200 }).catch(() => {});
  const d1 = await snapshot();
  ok('heap snapshot while debugging (running)', ph1 && d1.heap && d1.heap.order === 10000, JSON.stringify(d1));
  await page.evaluate(() => commands.debugPause());
  await page.waitForFunction(() => DBG.stopped, null, { timeout: 30000, polling: 200 }).catch(() => {});
  const d2 = await snapshot();
  ok('paused: process memory only, with the reason', !d2.heap && /paused in the debugger/.test(d2.err || ''), JSON.stringify(d2));
  await page.evaluate(() => { DG.tab = 'memory'; dgRender(); });
  ok('the reason is shown in the table', /No heap: paused/.test(await page.textContent('#dgSnapTable')));
  await page.evaluate(() => commands.debugStart()); // continue
  fs.writeFileSync(go, 'x');
  await page.waitForFunction(() => /phase2/.test($('#panel-output').innerText.split('Debugging').pop() || ''), null, { timeout: 60000, polling: 300 }).catch(() => {});
  const d3 = await snapshot();
  ok('snapshot after continuing: 30,000', d3.heap && d3.heap.order === 30000, JSON.stringify(d3));
  await page.click('#dgSnapTable tr[data-snap="3"] .dg-heap-link');
  ok('compared with the last snapshot that has a heap (#1)', await page.evaluate(() => HS.open && HS.base === 0));
  await page.evaluate(() => hsHide());
  fs.rmSync(hold); fs.rmSync(go);
  await page.evaluate(() => stopDebugging());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000, polling: 300 }).catch(() => {});

  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
