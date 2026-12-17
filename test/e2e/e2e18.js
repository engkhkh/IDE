// Phase 18: .NET heap snapshots - inclusive (retained) size, Paths to Root, Referenced Types
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p18', 'leak');
  fs.rmSync(path.join(W, 'p18'), { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(path.join(D, 'nuget.config'), '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>');
  fs.writeFileSync(path.join(D, 'leak.csproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
  const prog = path.join(D, 'Program.cs');
  fs.writeFileSync(prog, [
    'var orders = new List<Order>();',                                                   // 1
    'for (int i = 0; i < 10000; i++) orders.Add(new Order(i, new Customer($"c{i}")));',  // 2
    'Console.WriteLine("phase1");',                                                      // 3
    'while (File.Exists("hold.txt") && !File.Exists("go.txt")) Thread.Sleep(100);',      // 4
    'for (int i = 0; i < 5000; i++) Cache.Recent.Add(new Order(-i, new Customer("x")));', // 5: the "leak"
    'Console.WriteLine("phase2");',                                                      // 6
    'while (File.Exists("hold.txt")) Thread.Sleep(100);',                                // 7
    'Console.WriteLine(orders.Count + Cache.Recent.Count);',                             // 8
    '',                                                                                  // 9
    'record Customer(string Name);',                                                     // 10
    'record Order(int Id, Customer Who) { public byte[] Lines = new byte[64]; }',       // 11
    'static class Cache { public static List<Order> Recent = new(); }',                  // 12
    ''
  ].join('\n'));
  const hold = path.join(D, 'hold.txt'), go = path.join(D, 'go.txt');

  const ud = path.join(W, 'ud18-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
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
  const rows = (sel) => page.$$eval(`${sel} tr`, (r) => r.slice(1).map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const outHas = (re, ms = 120000) => page.waitForFunction((src) => new RegExp(src).test($('#panel-output').innerText.split('Run started').pop()), re.source, { timeout: ms, polling: 300 }).then(() => true, () => false);
  const snapshot = async () => {
    await page.evaluate(() => { DG.tab = 'memory'; dgRender(); });
    const n = await page.evaluate(() => DG.s.snapshots.length);
    await page.click('#dgSnapBtn2');
    await page.waitForFunction((k) => DG.s.snapshots.length === k + 1 && !DG.s.snapshots[k].heapPending, n, { timeout: 60000, polling: 200 }).catch(() => {});
    return page.evaluate((k) => { const h = DG.s.snapshots[k].heap; return h && { key: h.key, roots: h.roots, err: h.analysisError, order: h.types.find((t) => t.name === 'Order') }; }, n);
  };

  await page.evaluate((p) => openFolder(p), D);
  await page.waitForFunction(() => state.project && state.project.type === 'dotnet' && state.project.startup, null, { timeout: 30000 }).catch(() => {});
  await page.evaluate((p) => openFile(p), prog);
  fs.writeFileSync(hold, 'x');
  await page.evaluate(() => { pfStart({ cpu: true, alloc: false }); });
  ok('program reaches phase 1', await outHas(/phase1/, 240000));
  await page.waitForFunction(() => DG.s && DG.s.kind === 'profile' && !DG.s.ended && DG.s.samples.length > 1, null, { timeout: 30000, polling: 200 }).catch(() => {});
  const s1 = await snapshot();
  ok('snapshot 1 analyzed: object graph kept, roots found', s1 && s1.key && s1.roots > 0 && !s1.err && s1.order && s1.order.count === 10000, JSON.stringify(s1));
  ok('Order: inclusive size includes the Customers and byte arrays it alone holds', s1.order.inclusive > s1.order.bytes, `${s1.order.bytes} / ${s1.order.inclusive}`);
  fs.writeFileSync(go, 'x');
  ok('program reaches phase 2', await outHas(/phase2/));
  const s2 = await snapshot();
  ok('snapshot 2: 15,000 Orders', s2 && s2.order && s2.order.count === 15000, JSON.stringify(s2 && s2.order));

  await page.click('#dgSnapTable tr[data-snap="2"] .dg-heap-link');
  await page.waitForFunction(() => HS.open, null, { timeout: 5000 }).catch(() => {});
  const head = await page.$$eval('#hsTable th', (t) => t.map((x) => x.textContent.replace(/[▼▲]/g, '').trim()));
  ok('columns: Size and Inclusive Size, each with a diff', head.join('|') === 'Object Type|Count|Count Diff|Size|Size Diff|Inclusive Size|Inclusive Diff', head.join('|'));
  const top = await rows('#hsTable');
  ok('sorted by inclusive size', /^System\.Collections\.Generic\.List`1\[Order\]/.test(top[0]) || /^Order\[\]/.test(top[0]) || /^Order /.test(top[0]), top.slice(0, 3).join(' | '));
  ok('lower pane asks to select a type', /Select a type/.test(await page.textContent('#hsLowerBody')));

  // Paths to Root of Order: the local list (stack) and the static cache
  await page.click('#hsTable tr[data-type="Order"]');
  await page.waitForFunction(() => HS.paths, null, { timeout: 15000 }).catch(() => {});
  const flat = await page.evaluate(() => { const f = (n, d = 0) => [`${'.'.repeat(d)}${n.name}:${n.count}`, ...n.children.flatMap((c) => f(c, d + 1))]; return HS.paths ? f(HS.paths) : []; });
  ok('Paths to Root: Order (15,000)', flat[0] === 'Order:15000', flat.slice(0, 1).join(''));
  ok('... 10,000 through List<Order> to the stack (the local in Main)', flat.some((x) => /^\.\.System\.Collections\.Generic\.List`1\[Order\]:10000$/.test(x)) && flat.some((x) => /^\.\.\.\[Stack\]:10000$/.test(x)), flat.join(' '));
  ok('... 5,000 through List<Order> to the static field Cache.Recent (the leak)', flat.some((x) => /^\.\.\.\[Static variable Cache\.Recent\]:5000$/.test(x)), flat.join(' '));
  const shown = await rows('#hsPaths');
  ok('busiest path expanded down to its root', shown.length >= 4 && /^\[/.test(shown[shown.length - 1].replace(/^[▸▾ ]+/, '')), shown.join(' | '));
  await page.screenshot({ path: path.join(W, 'p18-paths.png') });

  // Referenced Types
  await page.click('#hsLowerTabs button[data-tab="refs"]');
  const refs = await rows('#hsRefs');
  ok('Referenced Types: Order -> Customer and Byte[]', refs.some((r) => /^▸ ?Customer 15,000 /.test(r)) && refs.some((r) => /^▸ ?System\.Byte\[\] 15,000 /.test(r)), refs.join(' | '));
  await page.click('#hsRefs tr[data-ref="r/Customer"] .chev');
  await page.waitForFunction(() => HS.refKids.has('r/Customer'), null, { timeout: 10000 }).catch(() => {});
  await wait(200);
  const refs2 = await rows('#hsRefs');
  ok('expand Customer: it references String', refs2.some((r) => /^▸ ?System\.String 15,000 /.test(r)), refs2.join(' | '));
  await page.screenshot({ path: path.join(W, 'p18-refs.png') });
  await page.dblclick('#hsRefs tr[data-ref="r/Customer"]');
  await wait(600);
  ok('double-click: goes to the type declaration', await page.evaluate(() => !HS.open && /Program\.cs$/.test(state.active.path) && editor.getPosition().lineNumber === 10));

  // compare: inclusive diff of the cache list
  await page.evaluate(() => hsShow(DG.s, 1));
  const listRow = (await rows('#hsTable')).find((r) => /^System\.Collections\.Generic\.List`1\[Order\]/.test(r)) || '';
  ok('inclusive diff shows the growth', /\+[\d.]+ (KB|MB)/.test(listRow), listRow);
  await page.click('#hsTable tr[data-type="System.Byte[]"]');
  await page.waitForFunction(() => HS.selected === 'System.Byte[]' && HS.paths, null, { timeout: 10000 }).catch(() => {});
  ok('selecting another type updates the pane', await page.evaluate(() => HS.paths && HS.paths.name === 'System.Byte[]' && HS.lowerTab === 'refs' && /System\.Byte\[\]/.test($('#hsLowerTitle').textContent)));
  await page.evaluate(() => hsHide());

  fs.rmSync(hold); fs.rmSync(go);
  await page.waitForFunction(() => DG.s.ended && PF.report && !PF.active, null, { timeout: 60000, polling: 300 }).catch(() => {});
  ok('snapshots still open after the program ended', await page.evaluate(async () => { hsShow(DG.s, 0); return HS.open; }));
  await page.click('#hsTable tr[data-type="Order"]');
  await page.click('#hsLowerTabs button[data-tab="paths"]');
  await page.waitForFunction(() => HS.paths, null, { timeout: 10000 }).catch(() => {});
  ok('... with Paths to Root (kept in the IDE)', await page.evaluate(() => HS.paths && HS.paths.count === 10000));
  await page.evaluate(() => { hsHide(); pfHideReport(); });

  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
