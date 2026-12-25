// Phase 45: debugging Java (jdb adapter), PHP (Xdebug adapter, console and php -S), Ruby (rdbg), Go and Rust (GDB);
// building and running Go, Rust and Ruby; their errors in the Error List
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const get = (url) => new Promise((res) => { http.get(url, (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => res(b)); }).on('error', (e) => res(`ERR ${e.message}`)); });

(async () => {
  const D = path.join(W, 'p45');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  const ud = path.join(W, 'ud45-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false, hotReloadBrowser: false }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  await page.evaluate(() => { window.confirm = () => true; });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  const out = (mark) => page.evaluate((m) => $('#panel-output').textContent.split(m).pop(), mark);
  const create = async (tpl, name) => {
    await page.evaluate(() => commands.newLanguageProject());
    await page.waitForSelector('.nat-dlg', { timeout: 10000 });
    await page.click(`.nat-tpls .dlg-item[data-tpl="${tpl}"]`);
    const ins = await page.$$('.nat-dlg .np-row input');
    await ins[0].fill(name);
    await ins[1].fill(D);
    await page.click('#natCreate');
    await page.waitForFunction((d) => state.root === d && state.project && state.project.type !== 'folder' && state.active, path.join(D, name), { timeout: 30000 }).catch(() => {});
    await wait(500);
  };
  // Build / Ctrl+F5 and wait for the end of the process
  const run = async (mark, cmd = 'runNoDebug', timeout = 240000) => {
    await page.evaluate(([m, c]) => { log(`${m}\n`); commands[c](); }, [mark, cmd]);
    await page.waitForFunction((m) => { const t = $('#panel-output').textContent.split(m).pop(); return !state.runId && /finished with exit code|Build failed|not found|No |no run target/.test(t); }, mark, { timeout }).catch(() => {});
    await wait(300);
    return out(mark);
  };
  const brief = (o, re) => (o.match(re) || [o.slice(-300)]).join(' / ');
  const debugTo = async (file, line) => {
    await page.evaluate(([f, l]) => { openFile(f); toggleBreakpoint(f, l); }, [file, line]);
    await page.evaluate(() => { log('@@DBG\n'); commands.debugStart(); });
    await page.waitForFunction((l) => DBG.stopped && DBG.frames[0] && DBG.frames[0].line === l, line, { timeout: 180000 }).catch(() => {});
    const stopped = await page.evaluate((l) => !!(DBG.stopped && DBG.frames[0] && DBG.frames[0].line === l), line);
    const frame = await page.evaluate(() => DBG.frames[0] && `${baseName(DBG.frames[0].source && DBG.frames[0].source.path || '')}:${DBG.frames[0].line} ${DBG.frames[0].name}`);
    return { stopped, frame };
  };
  const finishDebug = async () => {
    await page.evaluate(() => commands.debugStart());
    await page.waitForFunction(() => !DBG.root, null, { timeout: 60000 }).catch(() => {});
    await page.evaluate((f) => { for (const b of [...(state.breakpoints || [])]) {} }, null);
    return page.evaluate(() => !DBG.root);
  };


  const evalIn = (e) => page.evaluate(async (x) => { try { const r = await evaluate(x); return r && (r.result || r.value); } catch (err) { return `ERR ${err.message}`; } }, e);
  const stack = () => page.evaluate(() => (DBG.frames || []).map((f) => `${f.name}@${baseName((f.source && f.source.path) || '')}:${f.line}`).join(' | '));
  const stepOver = async (line) => { await page.evaluate(() => commands.debugStepOver()); await page.waitForFunction((l) => DBG.stopped && DBG.frames[0] && DBG.frames[0].line === l, line, { timeout: 30000 }).catch(() => {}); return page.evaluate((l) => !!(DBG.stopped && DBG.frames[0] && DBG.frames[0].line === l), line); };
  const clearBps = () => page.evaluate(() => { for (const e of [...DBG.bps.values()]) for (const b of [...e.items]) toggleBreakpoint(e.path, b.line); });

  // ---------- tools ----------
  await page.evaluate(() => log('@@T\n'));
  const tools = await page.evaluate(() => commands.checkLanguageTools());
  const found = tools.filter((t) => t.ok).map((t) => t.name);
  ok('Check Language Tools: jdb, Xdebug, go, cargo, rustc, ruby, rdbg found; dlv not (Go falls back to GDB)', ['jdb', 'xdebug', 'go', 'cargo', 'rustc', 'ruby', 'rdbg'].every((n) => found.includes(n)) && !found.includes('dlv'), found.join(','));

  // ---------- Java (jdb) ----------
  await create('java', 'DbgJava');
  const JM = path.join(D, 'DbgJava', 'src', 'app', 'Main.java');
  fs.writeFileSync(JM, 'package app;\n\npublic class Main {\n    static int twice(int x) {\n        int y = x * 2;\n        return y;\n    }\n\n    public static void main(String[] args) {\n        int[] values = {1, 2, 3};\n        String name = "nova";\n        int r = twice(21);\n        System.out.println("java result=" + r + " " + name + values.length);\n    }\n}\n');
  await page.evaluate(async (f) => { const t = state.tabs.find((x) => samePath(x.path, f)); if (t) { t.model.setValue(await api.readFile(f)); await saveTab(t); } }, JM);
  let d = await debugTo(JM, 5);
  ok('Java F5: builds with javac -g, starts the JVM with JDWP and stops at the breakpoint (jdb adapter)', d.stopped && /Main\.java:5/.test(d.frame || ''), d.frame);
  ok('…call stack: Main.twice ← Main.main with sources', /Main\.twice@Main\.java:5 \| Main\.main@Main\.java:12/.test(await stack()), await stack());
  ok('…evaluate x * 2 = 42', /^42$/.test(String(await evalIn('x * 2'))), String(await evalIn('x * 2')));
  ok('…step over to line 6: y = 42', await stepOver(6) && /^42$/.test(String(await evalIn('y'))));
  let o = '';
  await finishDebug();
  await page.waitForFunction(() => /java result=42 nova3/.test($('#panel-output').textContent.split('@@DBG').pop()), null, { timeout: 15000 }).catch(() => {});
  ok('…continue: the program finishes (its output in the Output window)', /java result=42 nova3/.test(await out('@@DBG')) && await page.evaluate(() => !DBG.root));
  await clearBps();

  // ---------- PHP (Xdebug) ----------
  await create('php', 'DbgPhp');
  const PM = path.join(D, 'DbgPhp', 'main.php');
  d = await debugTo(PM, 7);
  ok('PHP F5: php with Xdebug (step debugging), stops in greet() at line 7', d.stopped && /main\.php:7/.test(d.frame || ''), d.frame);
  ok('…evaluate $name and an expression', /DbgPhp/.test(String(await evalIn('$name'))) && /^11$/.test(String(await evalIn('strlen($name) + 5'))), `${await evalIn('$name')} / ${await evalIn('strlen($name) + 5')}`);
  await finishDebug();
  await page.waitForFunction(() => /Hello from DbgPhp!/.test($('#panel-output').textContent.split('@@DBG').pop()), null, { timeout: 15000 }).catch(() => {});
  ok('…continue: "Hello from DbgPhp!"', /Hello from DbgPhp!/.test(await out('@@DBG')));
  await clearBps();
  await create('phpweb', 'DbgWeb');
  const IX = path.join(D, 'DbgWeb', 'public', 'index.php');
  await page.evaluate(([f, l]) => { openFile(f); toggleBreakpoint(f, l); }, [IX, 2]);
  await page.evaluate(() => { log('@@WEB\n'); commands.debugStart(); });
  await page.waitForFunction(() => /Development Server .* started/i.test($('#panel-output').textContent.split('@@WEB').pop()) || (window.DBG && DBG.root && DBG.root.state === 'running'), null, { timeout: 30000 }).catch(() => {});
  await wait(1500);
  const pageP = get('http://localhost:8000/?name=Debugger');
  await page.waitForFunction(() => DBG.stopped && DBG.frames[0] && DBG.frames[0].line === 2, null, { timeout: 30000 }).catch(() => {});
  ok('PHP web site F5: php -S with Xdebug; a browser request stops at the breakpoint in public/index.php', await page.evaluate(() => !!(DBG.stopped && DBG.frames[0] && /index\.php/.test(DBG.frames[0].source.path))), await stack());
  ok('…$_GET["name"] in the request', /Debugger/.test(String(await evalIn('$_GET["name"]'))), String(await evalIn('$_GET["name"]')));
  await page.evaluate(() => commands.debugStart());
  const body = await Promise.race([pageP, new Promise((r) => setTimeout(() => r('TIMEOUT'), 15000))]);
  ok('…continue: the page is served', /<h1>Hello, Debugger!<\/h1>/.test(body), body.slice(0, 100));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 20000 }).catch(() => {});
  ok('…Stop Debugging ends php -S', await page.evaluate(() => !DBG.root) && /ERR/.test(await get('http://localhost:8000/')));
  await clearBps();

  // ---------- Ruby ----------
  await create('ruby', 'DbgRuby');
  const RM = path.join(D, 'DbgRuby', 'main.rb');
  o = await run('@@R1');
  ok('Ruby Script: Ctrl+F5 runs ruby main.rb', /> ruby "main\.rb"/.test(o) && /Hello from DbgRuby!/.test(o), brief(o, /> [^\n]*|Hello[^\n]*/g));
  fs.writeFileSync(path.join(D, 'DbgRuby', 'bad.rb'), 'def x(\n  1\nend\nend\n');
  o = await run('@@R2', 'build');
  const rerr = await page.evaluate(() => state.errors.map((e) => `${baseName(e.file)}:${e.line}:${e.sev}`));
  ok('…Build = ruby -wc; the syntax error goes to the Error List (bad.rb)', rerr.some((e) => /^bad\.rb:\d+:error$/.test(e)), rerr.join(','));
  fs.unlinkSync(path.join(D, 'DbgRuby', 'bad.rb'));
  d = await debugTo(RM, 2);
  ok('Ruby F5: rdbg stops at the breakpoint in greet', d.stopped && /main\.rb:2/.test(d.frame || ''), d.frame);
  ok('…evaluate name.upcase', /DBGRUBY/.test(String(await evalIn('name.upcase'))), String(await evalIn('name.upcase')));
  await finishDebug();
  await page.waitForFunction(() => /Hello from DbgRuby!/.test($('#panel-output').textContent.split('@@DBG').pop()), null, { timeout: 15000 }).catch(() => {});
  ok('…continue: the script finishes', /Hello from DbgRuby!/.test(await out('@@DBG')) && await page.evaluate(() => !DBG.root), (await out('@@DBG')).slice(-300).replace(/\n/g, '⏎'));
  await clearBps();

  // ---------- Go ----------
  await create('go', 'DbgGo');
  const GM = path.join(D, 'DbgGo', 'main.go');
  o = await run('@@G1');
  ok('Go Console App: Ctrl+F5 builds with -gcflags "all=-N -l" into build/Debug and runs it', /go build -gcflags="all=-N -l" -o "build[\\/]Debug[\\/]dbggo" \./.test(o) && /Hello from DbgGo!/.test(o), brief(o, /> [^\n]*|Hello[^\n]*/g));
  fs.writeFileSync(path.join(D, 'DbgGo', 'bad.go'), 'package main\n\nfunc bad() int {\n\treturn undefinedThing\n}\n');
  o = await run('@@G2', 'build');
  const gerr = await page.evaluate(() => state.errors.map((e) => `${baseName(e.file)}:${e.line}:${e.sev}`));
  ok('…a Go compile error goes to the Error List (bad.go:4)', gerr.includes('bad.go:4:error'), `${gerr.join(',')} | ${brief(o, /bad\.go[^\n]*/g)}`);
  fs.unlinkSync(path.join(D, 'DbgGo', 'bad.go'));
  d = await debugTo(GM, 6);
  ok('Go F5 (no Delve here: GDB): stops in greet at main.go:6', d.stopped && /main\.go:6/.test(d.frame || ''), d.frame);
  await finishDebug();
  await page.waitForFunction(() => /Hello from DbgGo!/.test($('#panel-output').textContent.split('@@DBG').pop()), null, { timeout: 15000 }).catch(() => {});
  ok('…continue: the program finishes', /Hello from DbgGo!/.test(await out('@@DBG')));
  await clearBps();

  // ---------- Rust ----------
  await create('rust', 'DbgRust');
  const RS = path.join(D, 'DbgRust', 'src', 'main.rs');
  o = await run('@@S1');
  ok('Rust Console App: Ctrl+F5 runs cargo run', /> cargo run/.test(o) && /Hello from DbgRust!/.test(o), brief(o, /> [^\n]*|Hello[^\n]*|error[^\n]*/g));
  fs.writeFileSync(RS, fs.readFileSync(RS, 'utf8').replace('println!("{}", message);', 'println!("{}", messag);'));
  o = await run('@@S2', 'build');
  const serr = await page.evaluate(() => state.errors.map((e) => `${baseName(e.file)}:${e.line}:${e.code}`));
  ok('…a rustc error goes to the Error List (main.rs:7, E0425)', serr.includes('main.rs:7:E0425'), `${serr.join(',')} | ${brief(o, /error[^\n]*|-->[^\n]*/g)}`);
  fs.writeFileSync(RS, fs.readFileSync(RS, 'utf8').replace('println!("{}", messag);', 'println!("{}", message);'));
  d = await debugTo(RS, 7);
  ok('Rust F5: cargo build, GDB stops at main.rs:7', d.stopped && /main\.rs:7/.test(d.frame || ''), d.frame);
  ok('…evaluate message (a String, with Rust\'s pretty printers)', /Hello from DbgRust!/.test(String(await evalIn('message'))), String(await evalIn('message')));
  await clearBps(); // println! puts several locations on line 7
  await finishDebug();
  await page.waitForFunction(() => /Hello from DbgRust!\n/.test($('#panel-output').textContent.split('@@DBG').pop()), null, { timeout: 15000 }).catch(() => {});
  ok('…continue: the program finishes', /Hello from DbgRust!\n/.test(await out('@@DBG')), (await out('@@DBG')).slice(-300).replace(/\n/g, '⏎'));

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 15000))]);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
