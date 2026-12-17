// Phase 14: Diagnostic Tools (debugging) + Performance Profiler (no debugger)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p14');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(path.join(D, 'dbg'), { recursive: true }); fs.mkdirSync(path.join(D, 'prof'), { recursive: true });
  // a program that grows memory, burns CPU, hits a breakpoint, then throws
  const app1 = path.join(D, 'dbg', 'app.js');
  fs.writeFileSync(app1, [
    "const keep = [];",
    "function burn(ms) { const end = Date.now() + ms; let x = 0; while (Date.now() < end) x += Math.sqrt(x + 1); return x; }",
    "function grow(mb) { for (let i = 0; i < mb; i++) keep.push(Buffer.alloc(1024 * 1024, 1)); }",
    "async function main() {",
    "  grow(20); burn(1500);",
    "  await new Promise((r) => setTimeout(r, 1000));",
    "  grow(60); burn(1500);",
    "  console.log('allocated', keep.length);", // line 8: breakpoint
    "  await new Promise((r) => setTimeout(r, 1500));",
    "  throw new Error('Boom: out of widgets');",
    "}",
    "main();",
    ""
  ].join('\n'));
  const prof = path.join(D, 'prof', 'work.js');
  fs.writeFileSync(prof, [
    "const keep = [];",
    "for (let i = 0; i < 50; i++) keep.push(Buffer.alloc(1024 * 1024, 2));",
    "const end = Date.now() + 3000; let x = 0; while (Date.now() < end) x += Math.sqrt(x + 1);",
    "setTimeout(() => { console.log('done', keep.length, x > 0); }, 1000);",
    ""
  ].join('\n'));

  const ud = path.join(W, 'ud14-' + Date.now());
  fs.mkdirSync(path.join(ud, 'debuggers'), { recursive: true });
  execSync(`cp -r ${W}/dbgtools/js-debug ${ud}/debuggers/`);
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false }));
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
  const waitStopped = (ms = 90000) => page.waitForFunction(() => DBG.stopped && DBG.frames.length > 0, null, { timeout: ms, polling: 200 }).then(() => wait(500)).then(() => true, () => false);
  const S = () => page.evaluate(() => { const s = DG.s; if (!s) return null; const st = dgStats(s); return { kind: s.kind, ended: !!s.ended, samples: s.samples.length, events: s.events.map((e) => `${e.kind}:${e.text}`), breaks: s.breaks, snaps: s.snapshots.length, memNow: st.memNow / 1048576, memPeak: st.memPeak / 1048576, cpuPeak: st.cpuPeak, cpuAvg: st.cpuAvg, names: s.names, error: s.error, exitCode: s.exitCode }; });

  const dbgMenu = await app.evaluate(({ Menu }) => { const d = Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'Debug'); const flat = []; const walk = (m) => m.items.forEach((i) => { flat.push(i.label); if (i.submenu) walk(i.submenu); }); walk(d.submenu); return flat; });
  ok('Debug menu: Performance Profiler..., Windows › Show Diagnostic Tools', dbgMenu.includes('Performance Profiler...') && dbgMenu.includes('Show Diagnostic Tools'));
  ok('Diagnostic Tools tab, empty state', await page.evaluate(() => { commands.showDiagnostics(); return $('#side-diag').classList.contains('active') && /Start debugging \(F5\)/.test($('#dgBody').innerText); }));
  await page.evaluate(() => showSide('explorer'));

  // ---------- debugging ----------
  await page.evaluate((p) => openFolder(p), path.join(D, 'dbg'));
  await page.evaluate((p) => openFile(p), app1);
  await wait(800);
  await page.evaluate(([f, l]) => toggleBreakpoint(f, l), [app1, 8]);
  await page.evaluate(() => commands.debugStart());
  await page.waitForFunction(() => DG.s && DG.s.kind === 'debug', null, { timeout: 30000 }).catch(() => {});
  ok('Diagnostic Tools opens when debugging starts', await page.evaluate(() => $('#side-diag').classList.contains('active') && !$('#diagDot').classList.contains('hidden')));
  await page.waitForFunction(() => DG.s && DG.s.samples.length >= 3 && DG.s.samples[DG.s.samples.length - 1].mem > 30 * 1048576, null, { timeout: 30000, polling: 250 }).catch(() => {});
  let s = await S();
  ok('samples arrive for the program (not the debug adapter)', s.samples >= 3 && !s.error && s.names && s.names.some((n) => /node/i.test(n)), `${s.samples} samples, ${s.names}, ${s.error || ''}`);
  const stopped = await waitStopped();
  ok('stopped at the breakpoint', stopped);
  s = await S();
  ok('memory grew past 80 MB', s.memNow > 80, `${s.memNow.toFixed(1)} MB`);
  ok('CPU spikes recorded', s.cpuPeak > 20, `peak ${s.cpuPeak.toFixed(1)}%`);
  ok('break period open', s.breaks.length === 1 && s.breaks[0][1] == null, JSON.stringify(s.breaks));
  ok('event: Breakpoint hit', s.events.some((e) => e === 'break:Breakpoint hit'), s.events.filter((e) => !/^output/.test(e)).join(' | '));
  ok('event: Process started (pid from the debugger)', s.events.some((e) => /^process:Process started: .*\(\d+\)/.test(e)));
  // summary numbers on screen
  const sum = await page.textContent('#dgBody');
  ok('Summary: events, memory, CPU', /Show Events \(\d+\)/.test(sum) && /1 break/.test(sum) && /Peak/.test(sum) && /% of all \d+ processors/.test(sum), sum.replace(/\s+/g, ' ').slice(0, 200));
  ok('header shows memory and CPU now', /MB$/.test(await page.textContent('#dgMemNow')) && /%$/.test(await page.textContent('#dgCpuNow')));
  // snapshots: one now, one after a moment
  await page.click('#dgSnapBtn');
  await wait(1200);
  await page.evaluate(() => commands.diagSnapshot());
  s = await S();
  ok('two memory snapshots', s.snaps === 2 && s.events.some((e) => /^process:Snapshot 2: /.test(e)));
  await page.click('#dgTabs button[data-tab="memory"]');
  const snapRows = await page.$$eval('#dgSnapTable tr', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  ok('Memory Usage tab: snapshot table with diff', snapRows.length === 3 && /^1 .* MB n\/a$/.test(snapRows[1]) && /^2 .* MB /.test(snapRows[2]), snapRows.join(' | '));
  // charts are drawn (non-empty canvas) and a hover shows the tooltip
  ok('charts drawn', await page.evaluate(() => ['#dgMem', '#dgCpu', '#dgEvents'].every((id) => { const c = $(id); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; return false; })));
  const box = await page.$eval('#dgMem', (c) => { const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  await page.mouse.move(box.x + box.w * 0.3, box.y + box.h / 2);
  await wait(200);
  const tip = await page.$eval('#dgTip', (e) => ({ shown: !e.classList.contains('hidden'), text: e.innerText }));
  ok('hover tooltip: time, memory, CPU', tip.shown && /Memory: .* MB/.test(tip.text) && /CPU: .*%/.test(tip.text), tip.text.replace(/\s+/g, ' '));
  await page.mouse.move(box.x - 50, box.y - 50);
  await page.screenshot({ path: path.join(W, 'p14-diagnostics.png') });

  // continue: the program throws (uncaught) -> exception break
  await page.evaluate(() => commands.debugStart());
  const exc = await waitStopped(30000);
  s = await S();
  ok('break period closed on continue', s.breaks.length >= 1 && s.breaks[0][1] != null, JSON.stringify(s.breaks));
  ok('event: Exception with the message, in red', exc && s.events.some((e) => /^exception:Exception: .*Boom: out of widgets/.test(e)), s.events.filter((e) => /exception/.test(e)).join(' | '));
  await page.click('#dgTabs button[data-tab="events"]');
  const evRows = await page.$$eval('#dgBody .dg-ev', (r) => r.map((x) => ({ cls: x.className, t: x.innerText.replace(/\s+/g, ' ') })));
  ok('Events tab lists them with location', evRows.some((r) => /ev-exception/.test(r.cls) && /app\.js:10/.test(r.t)) && evRows.some((r) => /Breakpoint hit/.test(r.t) && /app\.js:8/.test(r.t)), evRows.slice(0, 4).map((r) => r.t).join(' | '));
  ok('output lines recorded as events', s.events.some((e) => /^output:allocated 80/.test(e)));
  // clicking an event opens its location
  await page.evaluate(() => openFile(DG.s.events.find((e) => e.kind === 'break').file).then(() => {}));
  await page.click('#dgBody .dg-ev.ev-break');
  await wait(500);
  ok('click an event: goes to file:line', await page.evaluate(() => editor.getPosition().lineNumber === 8 && /app\.js$/.test(state.active.path)));
  await page.evaluate(() => commands.debugStart());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000, polling: 250 }).catch(() => {});
  await wait(500);
  s = await S();
  ok('session ends with the program; recording stops', s.ended && (await page.evaluate(() => $('#diagDot').classList.contains('hidden'))));
  ok('event: exit code', s.events.some((e) => /^process:The program exited with code 1/.test(e)), s.events.slice(-2).join(' | '));
  const nSamples = s.samples;
  await wait(1500);
  ok('no samples after the end', (await S()).samples === nSamples);
  await page.click('#dgTabs button[data-tab="cpu"]');
  const cpuRows = await page.$$eval('#dgCpuTable tr', (r) => r.length);
  ok('CPU Usage tab: busiest moments', cpuRows >= 4 && /Average/.test(await page.textContent('#dgBody')), `${cpuRows - 1} rows`);
  ok('average CPU leaves out paused time', s.cpuAvg > 5 && s.cpuAvg <= s.cpuPeak, `${s.cpuAvg.toFixed(1)}% avg, ${s.cpuPeak.toFixed(1)}% peak`);

  // ---------- setting: don't open on debug ----------
  await page.evaluate(async () => { state.settings.diagShowOnDebug = false; await api.settings.set(state.settings); showSide('explorer'); });
  await page.evaluate(() => DBG.bps.clear && DBG.bps.clear());
  await page.evaluate(() => { for (const f of [...(DBG.bps.keys ? DBG.bps.keys() : [])]) DBG.bps.delete(f); });
  await page.evaluate(() => commands.debugStart());
  await page.waitForFunction(() => DG.s && DG.s.kind === 'debug' && !DG.s.ended && DG.s.samples.length > 1, null, { timeout: 30000, polling: 250 }).catch(() => {});
  ok('setting off: still records, but does not open the window', await page.evaluate(() => !!(DG.s && DG.s.samples.length) && !$('#side-diag').classList.contains('active')));
  await page.evaluate(() => stopDebugging());
  await page.waitForFunction(() => !DBG.root && DG.s.ended, null, { timeout: 30000, polling: 250 }).catch(() => {});
  await page.evaluate(async () => { state.settings.diagShowOnDebug = true; await api.settings.set(state.settings); });

  // ---------- Performance Profiler: no debugger ----------
  await page.evaluate((p) => openFolder(p), path.join(D, 'prof'));
  await page.evaluate((p) => openFile(p), prof);
  await wait(800);
  await page.keyboard.press('Alt+F2');
  await page.waitForFunction(() => DG.s && DG.s.kind === 'profile', null, { timeout: 20000, polling: 200 }).catch(() => {});
  ok('Alt+F2: Performance Profiler starts the program without the debugger', await page.evaluate(() => DG.s && DG.s.kind === 'profile' && !DBG.root && !!state.runId && $('#side-diag').classList.contains('active') && !$('#dgStop').classList.contains('hidden')));
  await page.waitForFunction(() => DG.s.ended, null, { timeout: 30000, polling: 250 }).catch(() => {});
  s = await S();
  ok('profile ends with the program', s.ended && s.exitCode === 0, `exit ${s.exitCode}`);
  ok('report: memory ~50 MB+, CPU busy', s.memPeak > 50 && s.cpuPeak > 30 && s.samples >= 4, `${s.memPeak.toFixed(1)} MB peak, ${s.cpuPeak.toFixed(1)}% peak, ${s.samples} samples`);
  ok('no break periods without the debugger', s.breaks.length === 0);
  const rep = await page.textContent('#dgBody');
  ok('Summary is a performance report', /Performance report: work\.js/.test(rep) && /exit code 0/.test(rep), rep.replace(/\s+/g, ' ').slice(0, 120));
  ok('program output still in the Output window', /done 50 true/.test(await page.$eval('#panel-output', (e) => e.innerText)));
  await page.screenshot({ path: path.join(W, 'p14-profiler.png') });

  // stop button stops a profiled run
  fs.writeFileSync(prof, "setInterval(() => {}, 1000);\n");
  await page.evaluate((p) => openFile(p), prof);
  await page.evaluate(async () => { await api.fs && 0; });
  await wait(300);
  await page.evaluate(() => { editor.getModel().setValue('setInterval(() => {}, 1000);\n'); });
  await page.evaluate(() => commands.performanceProfiler());
  await page.waitForFunction(() => DG.s && DG.s.kind === 'profile' && !DG.s.ended && DG.s.samples.length > 1, null, { timeout: 20000, polling: 200 }).catch(() => {});
  await page.click('#dgStop');
  await page.waitForFunction(() => DG.s.ended && !state.runId, null, { timeout: 15000, polling: 200 }).catch(() => {});
  ok('Stop ends a profiled run', await page.evaluate(() => DG.s.ended && !state.runId));
  // new folder clears an ended report
  await page.evaluate((p) => openFolder(p), path.join(D, 'dbg'));
  await wait(500);
  ok('opening another folder clears the old report', await page.evaluate(() => !DG.s && /Start debugging/.test($('#dgBody').innerText)));

  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
