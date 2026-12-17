// Phase 11: several windows
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { spawn, execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
const BIN = EXE || path.join(APP, 'node_modules/electron/dist/electron');
let step = 'start';
const ok = (name, cond, extra = '') => { step = name; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
(async () => {
  const P = path.join(W, 'p11'); fs.rmSync(P, { recursive: true, force: true });
  const mk = (name, file, text) => { const d = path.join(P, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, file), text); return d; };
  const A = mk('alpha', 'a.ts', 'const a: number = "not a number";\nexport {};\n');
  const B = mk('beta', 'b.ts', 'const b: string = 42;\nexport {};\n');
  const C = mk('gamma', 'c.txt', 'gamma\n');
  const D = mk('delta', 'd.txt', 'delta\n');
  const ud = path.join(W, 'ud11-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: true, checkUpdatesOnStartup: false, gitInlineBlame: false }));
  const baseArgs = ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])];
  const launch = () => _electron.launch({ executablePath: BIN, args: baseArgs });
  let app = await launch();
  const errors = [];
  const watchPage = (pg, name) => {
    pg.on('pageerror', (e) => errors.push(`[${name}] pageerror after "${step}": ${e.message}`));
    pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`[${name}] console after "${step}": ${m.text().slice(0, 200)}`); });
  };
  const boot = async (pg, name) => {
    watchPage(pg, name);
    await pg.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor && typeof GH !== 'undefined', null, { timeout: 60000 });
    await pg.evaluate(() => { window.confirm = () => true; window.alert = () => {}; });
    return pg;
  };
  const p1 = await boot(await app.firstWindow(), 'w1');
  const wait = (ms) => p1.waitForTimeout(ms);
  const winIds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.webContents.id).sort((a, b) => a - b));
  const menuClick = (top, label, wcId) => app.evaluate(({ Menu, BrowserWindow, webContents }, [t, l, id]) => {
    const find = (items) => { for (const i of items) { if (i.label.replace(/\t.*$/, '') === l) return i; if (i.submenu) { const f = find(i.submenu.items); if (f) return f; } } return null; };
    const menu = Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === t);
    const item = find(menu.submenu.items);
    const bw = id ? BrowserWindow.fromWebContents(webContents.fromId(id)) : null;
    item.click({}, bw, bw && bw.webContents);
    return !!item;
  }, [top, label, wcId]);
  const windowMenu = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'Window').submenu.items.filter((i) => i.type === 'radio').map((i) => `${i.label}${i.checked ? '*' : ''}`));
  const idOf = (pg) => pg.evaluate(() => api.app.windowInfo().then((i) => i.id));

  // 0) menus
  const fileMenu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'File').submenu.items.map((i) => i.label));
  ok('File menu: New Window, Open Folder in New Window, Close Window', ['New Window', 'Open Folder in New Window...', 'Close Window'].every((l) => fileMenu.includes(l)), fileMenu.join(', '));
  ok('a Window menu', (await windowMenu()).length === 1);

  // 1) first window opens alpha; New Window from the menu opens an empty second window
  await p1.evaluate((p) => openFolder(p), A);
  await wait(500);
  ok('window title shows the folder', (await p1.title()) === 'alpha - Nova IDE', await p1.title());
  const id1 = await idOf(p1);
  const [p2raw] = await Promise.all([app.waitForEvent('window'), menuClick('File', 'New Window', id1)]);
  const p2 = await boot(p2raw, 'w2');
  await wait(800);
  const w2 = await p2.evaluate(async () => ({ root: state.root, info: await api.app.windowInfo(), welcome: getComputedStyle($('#welcome')).display !== 'none' }));
  ok('New Window opens a second, empty window (no session restore)', w2.root === null && w2.info.restore === false && w2.info.count === 2 && w2.welcome, JSON.stringify(w2));
  await p2.evaluate((p) => openFolder(p), B);
  await wait(600);
  const id2 = await idOf(p2);
  ok('each window has its own folder', (await p1.evaluate(() => state.root)) === A && (await p2.evaluate(() => state.root)) === B);
  await wait(300);
  let wm = await windowMenu();
  ok('Window menu lists both windows by folder', wm.length === 2 && wm.some((l) => /alpha/.test(l)) && wm.some((l) => /beta/.test(l)), wm.join(' | '));

  // 2) menu commands go to the window the menu was used in
  await menuClick('Help', 'About Nova IDE', id2);
  await wait(600);
  const dlg = await Promise.all([p1.evaluate(() => document.querySelectorAll('.dlg').length), p2.evaluate(() => document.querySelectorAll('.dlg').length)]);
  ok('a menu command runs only in its own window', dlg[0] === 0 && dlg[1] === 1, JSON.stringify(dlg));
  await p2.keyboard.press('Escape');
  await p2.evaluate(() => document.querySelectorAll('.dlg-backdrop, .dlg').forEach((d) => d.remove()));

  // 3) terminals, builds and file watching stay in their window
  const collect = (pg) => pg.evaluate(() => { window.__got = { term: '', proc: '', fs: [] }; api.on('term:data', (m) => { window.__got.term += m.data; }); api.on('proc:data', (m) => { window.__got.proc += m.data; }); api.on('fs:changed', (m) => { window.__got.fs.push(...m.paths); }); });
  await collect(p1); await collect(p2);
  await p1.evaluate(async () => { const t = await api.term.create({ cols: 80, rows: 10 }); window.__term = t.id; api.term.write(t.id, 'echo HELLO_FROM_ONE\n'); });
  await p2.evaluate(async () => { await api.run({ command: 'echo BUILD_IN_TWO', cwd: state.root }); });
  await wait(2500);
  const got1 = await p1.evaluate(() => window.__got), got2 = await p2.evaluate(() => window.__got);
  ok('terminal output only reaches its window', /HELLO_FROM_ONE/.test(got1.term) && !/HELLO_FROM_ONE/.test(got2.term), `w1=${/HELLO_FROM_ONE/.test(got1.term)} w2=${/HELLO_FROM_ONE/.test(got2.term)}`);
  ok('build/run output only reaches its window', /BUILD_IN_TWO/.test(got2.proc) && !/BUILD_IN_TWO/.test(got1.proc));
  fs.writeFileSync(path.join(A, 'new-in-alpha.txt'), 'x');
  fs.writeFileSync(path.join(B, 'new-in-beta.txt'), 'y');
  await wait(2000);
  const fs1 = await p1.evaluate(() => window.__got.fs.map((p) => p.split(/[\\/]/).pop())), fs2 = await p2.evaluate(() => window.__got.fs.map((p) => p.split(/[\\/]/).pop()));
  ok('both windows watch their own folder at the same time', fs1.includes('new-in-alpha.txt') && !fs1.includes('new-in-beta.txt') && fs2.includes('new-in-beta.txt') && !fs2.includes('new-in-alpha.txt'), `w1=${fs1} w2=${fs2}`);
  ok('...and their trees update', await p1.evaluate(() => /new-in-alpha\.txt/.test($('#tree').innerText) && !/new-in-beta/.test($('#tree').innerText)) && await p2.evaluate(() => /new-in-beta\.txt/.test($('#tree').innerText)));

  // 4) language servers per window
  await p1.evaluate((p) => openFile(p), path.join(A, 'a.ts'));
  await p2.evaluate((p) => openFile(p), path.join(B, 'b.ts'));
  const diag = (pg) => pg.evaluate(() => monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).map((m) => m.message));
  await p1.waitForFunction(() => monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).length > 0, null, { timeout: 60000 }).catch(() => {});
  await p2.waitForFunction(() => monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).length > 0, null, { timeout: 60000 }).catch(() => {});
  const d1 = await diag(p1), d2 = await diag(p2);
  ok('IntelliSense works in both windows (own errors)', d1.some((m) => /'string' is not assignable to type 'number'/.test(m)) && d2.some((m) => /'number' is not assignable to type 'string'/.test(m)), `${d1[0]} / ${d2[0]}`);
  const running = await Promise.all([p1.evaluate(() => api.lsp.running()), p2.evaluate(() => api.lsp.running())]);
  ok('each window has its own language server', running[0].length === 1 && running[1].length === 1 && running[0][0].root === A && running[1][0].root === B, JSON.stringify(running.map((r) => r.map((x) => x.root))));
  // window 1 switches folders: that must not stop window 2's server
  await p1.evaluate((p) => openFolder(p), D);
  await wait(1500);
  await p2.evaluate(() => { const m = editor.getModel(); m.setValue('const b: string = "fixed";\nexport {};\n'); });
  await p2.waitForFunction(() => monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).length === 0, null, { timeout: 30000 }).catch(() => {});
  ok("opening another folder in window 1 leaves window 2's server running", (await diag(p2)).length === 0 && (await p2.evaluate(() => api.lsp.running())).length === 1, JSON.stringify(await diag(p2)));
  await p2.evaluate(() => saveTab());
  await p1.evaluate((p) => openFolder(p), A);
  await wait(800);

  // 5) settings apply to every window
  await p1.evaluate(async () => { const s = await api.settings.get(); await api.settings.set({ ...s, fontSize: 17 }); });
  await p2.waitForFunction(() => state.settings.fontSize === 17, null, { timeout: 5000 }).catch(() => {});
  ok('a settings change reaches all windows', await p2.evaluate(() => state.settings.fontSize === 17 && editor.getOption(monaco.editor.EditorOption.fontSize) === 17));

  // 6) a folder that is open already: its window comes to the front instead
  const r = await p2.evaluate((p) => openFolder(p), A);
  ok('opening a folder that another window has: that window is used', r === false && (await p2.evaluate(() => state.root)) === B && /alpha is open in another window/.test(await p2.textContent('#status')), await p2.textContent('#status'));

  // 7) starting Nova IDE again with a path: new window (or the window that has it)
  const second = (p) => new Promise((res) => { const c = spawn(BIN, [...baseArgs, p], { stdio: 'ignore' }); const t = setTimeout(() => { c.kill(); res('timeout'); }, 30000); c.on('exit', (code) => { clearTimeout(t); res(code); }); });
  const [p3raw, code] = await Promise.all([app.waitForEvent('window', { timeout: 30000 }), second(C)]);
  const p3 = await boot(p3raw, 'w3');
  await p3.waitForFunction((d) => state.root === d, C, { timeout: 20000 }).catch(() => {});
  ok('a second start opens its path in a new window', code === 0 && (await p3.evaluate(() => state.root)) === C && (await winIds()).length === 3, `exit=${code}`);
  const before = (await winIds()).length;
  const code2 = await second(A);
  await wait(1500);
  ok('...but a path that is already open goes to its window', code2 === 0 && (await winIds()).length === before);
  // keyboard: Ctrl+Alt+Shift+N
  const [p4raw] = await Promise.all([app.waitForEvent('window', { timeout: 15000 }), (async () => { await p1.click('#editorHost'); await p1.keyboard.press('Control+Alt+Shift+N'); })()]);
  const p4 = await boot(p4raw, 'w4');
  ok('Ctrl+Alt+Shift+N opens a new window', (await winIds()).length === 4 && (await p4.evaluate(() => state.root)) === null);
  await p4.evaluate(() => api.app.command('closeWindow'));
  await wait(1200);
  ok('Close Window closes only that window', (await winIds()).length === 3);

  // 8) closing a window stops what it started
  const id3 = await idOf(p3);
  await p3.evaluate(async () => { const t = await api.term.create({ cols: 80, rows: 10 }); api.term.write(t.id, 'sleep 4321\n'); });
  await wait(1500);
  const running3 = execSync('ps -eo args').toString().split('\n').filter((l) => /^sleep 4321/.test(l)).length;
  await menuClick('File', 'Close Window', id3);
  await wait(2500);
  const left3 = execSync('ps -eo args').toString().split('\n').filter((l) => /^sleep 4321/.test(l)).length;
  ok('closing a window stops its terminals', running3 === 1 && left3 === 0, `before=${running3} after=${left3}`);
  wm = await windowMenu();
  ok('Window menu follows', wm.length === 2 && !wm.some((l) => /gamma/.test(l)), wm.join(' | '));
  ok('the other windows keep working', /HELLO_AGAIN/.test(await p1.evaluate(async () => { api.term.write(window.__term, 'echo HELLO_AGAIN\n'); await new Promise((r2) => setTimeout(r2, 1200)); return window.__got.term; })));

  // 9) quitting remembers the windows; the next start opens them again (with their tabs)
  await p1.evaluate((p) => openFile(p), path.join(A, 'a.ts'));
  await wait(300);
  await app.evaluate(({ app: a }) => a.quit());
  await new Promise((r2) => { const t = setTimeout(r2, 20000); app.process().on('exit', () => { clearTimeout(t); r2(); }); });
  const session = JSON.parse(fs.readFileSync(path.join(ud, 'windows.json'), 'utf8'));
  ok('quitting saves the open windows', JSON.stringify(session.folders.sort()) === JSON.stringify([A, B].sort()), JSON.stringify(session));
  app = await launch();
  await wait(4000);
  const pages = app.windows();
  for (const [i, pg] of pages.entries()) await boot(pg, `r${i}`);
  await Promise.all(pages.map((pg) => pg.waitForFunction(() => state.root, null, { timeout: 20000 }).catch(() => {})));
  await pages[0].waitForTimeout(1500);
  const roots = await Promise.all(pages.map((pg) => pg.evaluate(() => ({ root: state.root, tabs: state.tabs.map((t) => t.path.split(/[\\/]/).pop()) }))));
  const ra = roots.find((x) => x.root === A), rb = roots.find((x) => x.root === B);
  ok('the next start reopens both windows', pages.length === 2 && ra && rb, JSON.stringify(roots));
  ok('...with their open files', ra && ra.tabs.includes('a.ts') && rb && rb.tabs.includes('b.ts'), JSON.stringify(roots));

  console.log(errors.length ? `PAGE ERRORS:\n${errors.join('\n')}` : 'PAGE ERRORS: none');
  await app.close();
})().catch((e) => { console.log(`TEST CRASHED at "${step}": ${e.message}`); process.exit(1); });
