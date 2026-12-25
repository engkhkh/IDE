// Phase 44: projects in other languages — C, C++ (loose / CMake / Make), Java, PHP (console, web), Python, assembly
// (NASM): New Project in Another Language, Build / Ctrl+F5, Error List, F5 with GDB, Check Language Tools
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const get = (url) => new Promise((res) => { http.get(url, (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => res(b)); }).on('error', (e) => res(`ERR ${e.message}`)); });

(async () => {
  const D = path.join(W, 'p44');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  const ud = path.join(W, 'ud44-' + Date.now());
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

  // ---------- Check Language Tools ----------
  await page.evaluate(() => log('@@T\n'));
  const tools = await page.evaluate(() => commands.checkLanguageTools());
  const found = tools.filter((t) => t.ok).map((t) => t.name);
  ok('Tools ▸ Check Language Tools: gcc, g++, cmake, make, gdb, javac, java, php, python, nasm found (ml64 not: Windows-only)', ['gcc', 'g++', 'cmake', 'make', 'gdb', 'javac', 'java', 'php', 'python3', 'nasm'].every((n) => found.includes(n)) && !found.includes('ml64') && /✗ ml64/.test(await out('@@T')), found.join(','));

  // ---------- C++ console ----------
  await create('cpp', 'HelloCpp');
  const CPP = path.join(D, 'HelloCpp');
  ok('New Project in Another Language ▸ C++ Console App: folder opened as a C++ project, main.cpp open (C++ colouring)', await page.evaluate(() => state.project.type === 'cpp' && /main\.cpp$/.test(state.active.path) && state.active.model.getLanguageId() === 'cpp') && fs.existsSync(path.join(CPP, '.gitignore')));
  let o = await run('@@C1');
  ok('Ctrl+F5: g++ -std=c++20 -g builds build/Debug/HelloCpp and runs it', /g\+\+ -std=c\+\+20 -g -O0 -Wall "main\.cpp" -o "build[\\/]Debug[\\/]HelloCpp"/.test(o) && /Hello from HelloCpp!/.test(o) && /exit code 0/.test(o), brief(o, /> [^\n]*|Hello[^\n]*|exit code \d+/g));
  // an error: in the Error List at its line
  fs.writeFileSync(path.join(CPP, 'helper.cpp'), 'int helper()\n{\n    return undefined_name;\n}\n');
  o = await run('@@C2', 'build');
  const errs = await page.evaluate(() => state.errors.map((e) => `${baseName(e.file)}:${e.line}:${e.sev}`));
  ok('Build with a second file: both compiled; the error goes to the Error List (helper.cpp:3)', /"helper\.cpp"/.test(o) && errs.includes('helper.cpp:3:error'), errs.join(','));
  fs.writeFileSync(path.join(CPP, 'helper.cpp'), 'int helper()\n{\n    return 41 + 1;\n}\n');
  const MAIN2 = ('#include <iostream>\n#include <string>\n\nint helper();\n\nint main()\n{\n    std::string name = "HelloCpp";\n    int answer = helper();\n    std::cout << "Hello from " << name << " " << answer << "!" << std::endl;\n    return 0;\n}\n');
  // edited in the open editor (and saved by the build), as a user would
  await page.evaluate(async (t) => { state.active.model.setValue(t); await saveTab(state.active); }, MAIN2);
  // F5: GDB (Debug Adapter Protocol) stops at a breakpoint
  const d1 = await debugTo(path.join(CPP, 'main.cpp'), 10);
  const vars = await page.evaluate(async () => { try { const r = await evaluate('answer'); return r && (r.result || r.value); } catch (e) { return String(e.message); } });
  ok('F5: builds with -g and GDB stops at the breakpoint in main.cpp (gdb -i dap)', d1.stopped && /main\.cpp:10/.test(d1.frame || ''), `${d1.frame}`);
  ok('…the debugger evaluates answer = 42', /\b42\b/.test(String(vars)), String(vars));
  const fin = await finishDebug();
  await page.waitForFunction(() => /Hello from HelloCpp 42!/.test($('#panel-output').textContent.split('@@DBG').pop()), null, { timeout: 10000 }).catch(() => {});
  const dout = await out('@@DBG');
  ok('…continue: the program finishes', fin && /Hello from HelloCpp 42!/.test(dout), `${fin} | ${dout.slice(-400).replace(/\n/g, '⏎')}`);
  await page.evaluate((f) => toggleBreakpoint(f, 10), path.join(CPP, 'main.cpp'));
  await page.selectOption('#config', 'Release');
  o = await run('@@C3');
  ok('Release: -O2 -DNDEBUG into build/Release', /-O2 -DNDEBUG/.test(o) && /build[\\/]Release[\\/]HelloCpp/.test(o) && /Hello from HelloCpp 42!/.test(o), brief(o, /> [^\n]*/g));
  await page.selectOption('#config', 'Debug');
  o = await run('@@C4', 'clean');
  ok('Clean removes build/Debug', !fs.existsSync(path.join(CPP, 'build', 'Debug')) && fs.existsSync(path.join(CPP, 'build', 'Release')));

  // ---------- C (loose) ----------
  await create('c', 'HelloC');
  o = await run('@@CC');
  ok('C Console App: gcc -std=c17 builds and runs it', /gcc -std=c17 -g -O0 -Wall "main\.c"/.test(o) && /Hello from HelloC!/.test(o), brief(o, /> [^\n]*|Hello[^\n]*/g));

  // ---------- CMake ----------
  await create('cmake', 'HelloCMake');
  ok('C++ CMake Project: detected as CMake with its target', await page.evaluate(() => state.project.type === 'cmake' && state.project.targets[0] === 'HelloCMake'));
  o = await run('@@CM');
  ok('Ctrl+F5: cmake configure + build (build/Debug), then runs the target', /cmake -S \. -B "build[\\/]Debug" -DCMAKE_BUILD_TYPE=Debug/.test(o) && /cmake --build "build[\\/]Debug" --config Debug/.test(o) && /Hello from HelloCMake \(CMake\)!/.test(o), brief(o, /> [^\n]*|Hello[^\n]*|exit code \d+/g));
  const d2 = await debugTo(path.join(D, 'HelloCMake', 'src', 'main.cpp'), 5);
  ok('F5 in the CMake project: GDB stops in src/main.cpp', d2.stopped, d2.frame);
  await finishDebug();
  await page.evaluate((f) => toggleBreakpoint(f, 5), path.join(D, 'HelloCMake', 'src', 'main.cpp'));

  // ---------- Make ----------
  await create('make', 'HelloMake');
  o = await run('@@MK');
  ok('C Makefile Project: Ctrl+F5 runs "make run"', /> make run/.test(o) && /Hello from HelloMake \(make\)!/.test(o), brief(o, /> [^\n]*|Hello[^\n]*/g));
  o = await run('@@MK2', 'clean');
  ok('…Clean runs "make clean"', /> make clean/.test(o) && !fs.existsSync(path.join(D, 'HelloMake', 'HelloMake')));

  // ---------- Java ----------
  await create('java', 'HelloJava');
  o = await run('@@J1');
  ok('Java Console App: javac -d build/classes @sources, then java -cp build/classes app.Main', /javac -g -encoding UTF-8 -d "build[\\/]classes" @build[\\/]sources\.txt && java -cp "build[\\/]classes" app\.Main/.test(o) && /Hello from HelloJava!/.test(o), brief(o, /> [^\n]*|Hello[^\n]*/g));
  fs.writeFileSync(path.join(D, 'HelloJava', 'src', 'app', 'Util.java'), 'package app;\n\nclass Util {\n    static int x() { return "no"; }\n}\n');
  o = await run('@@J2', 'build');
  const jerr = await page.evaluate(() => state.errors.map((e) => `${baseName(e.file)}:${e.line}:${e.sev}`));
  ok('…a javac error goes to the Error List (Util.java:4)', jerr.includes('Util.java:4:error'), jerr.join(','));
  fs.unlinkSync(path.join(D, 'HelloJava', 'src', 'app', 'Util.java'));

  // ---------- PHP ----------
  await create('php', 'HelloPhp');
  o = await run('@@P1');
  ok('PHP Console App: Ctrl+F5 runs php main.php', /> php "main\.php"/.test(o) && /Hello from HelloPhp!/.test(o), brief(o, /> [^\n]*|Hello[^\n]*/g));
  fs.writeFileSync(path.join(D, 'HelloPhp', 'broken.php'), '<?php\n$a = 1\necho $a;\n');
  o = await run('@@P2', 'build');
  const perr = await page.evaluate(() => state.errors.map((e) => `${baseName(e.file)}:${e.line}:${e.sev}`));
  ok('…Build = php -l on every file; the syntax error goes to the Error List (broken.php:3)', /php -l "broken\.php"/.test(o) && perr.includes('broken.php:3:error'), `${perr.join(',')} | ${brief(o, /PHP Parse error[^\n]*|> [^\n]*/g)}`);
  fs.unlinkSync(path.join(D, 'HelloPhp', 'broken.php'));
  await create('phpweb', 'HelloWeb');
  await page.evaluate(() => { log('@@W\n'); commands.runNoDebug(); });
  await page.waitForFunction(() => /Development Server .* started/i.test($('#panel-output').textContent.split('@@W').pop()), null, { timeout: 30000 }).catch(() => {});
  const html = await get('http://localhost:8000/?name=Nova');
  ok('PHP Web Site: Ctrl+F5 starts php -S localhost:8000 -t public, opens the browser; the page is served', /> php -S localhost:8000 -t "public"/.test(await out('@@W')) && /<h1>Hello, Nova!<\/h1>/.test(html) && /Opened http:\/\/localhost:8000\/ in the browser/.test(await out('@@W')), html.slice(0, 80));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => !state.runId, null, { timeout: 15000 }).catch(() => {});

  // ---------- Python ----------
  await create('python', 'HelloPy');
  o = await run('@@PY');
  ok('Python App: Ctrl+F5 runs python3 main.py', /> python3? "main\.py"/.test(o) && /Hello from HelloPy!/.test(o), brief(o, /> [^\n]*|Hello[^\n]*/g));
  fs.writeFileSync(path.join(D, 'HelloPy', 'bad.py'), 'def f(:\n    pass\n');
  o = await run('@@PY2', 'build');
  const pyerr = await page.evaluate(() => state.errors.map((e) => `${baseName(e.file)}:${e.line}:${e.code}`));
  ok('…Build = compileall; a SyntaxError goes to the Error List (bad.py:1)', pyerr.some((e) => /^bad\.py:1:SyntaxError$/.test(e)), `${pyerr.join(',')} | ${brief(o, /File[^\n]*|SyntaxError[^\n]*/g)}`);
  fs.unlinkSync(path.join(D, 'HelloPy', 'bad.py'));

  // ---------- Assembly (NASM) ----------
  await create('nasm', 'HelloAsm');
  ok('Assembly (NASM x64): main.asm opens with assembly colouring', await page.evaluate(() => state.project.type === 'asm' && state.active.model.getLanguageId() === 'asm'));
  o = await run('@@A1');
  ok('Ctrl+F5: nasm -f elf64 -g -F dwarf, linked with gcc, runs (printf)', /nasm -f elf64 -g -F dwarf "main\.asm" -o "build[\\/]Debug[\\/]main\.o" && gcc -g -no-pie/.test(o) && /Hello from HelloAsm \(assembly\)!/.test(o), brief(o, /> [^\n]*|Hello[^\n]*|exit code \d+/g));
  const asmLine = fs.readFileSync(path.join(D, 'HelloAsm', 'main.asm'), 'utf8').split('\n').findIndex((l) => /lea\s+rdi/.test(l)) + 1;
  const d3 = await debugTo(path.join(D, 'HelloAsm', 'main.asm'), asmLine);
  ok('F5 on assembly: GDB stops at the breakpoint in main.asm', d3.stopped && /main\.asm/.test(d3.frame || ''), d3.frame);
  const rdi = await page.evaluate(async () => { try { const r = await evaluate('$rsp'); return r && (r.result || r.value); } catch (e) { return String(e.message); } });
  ok('…registers can be evaluated ($rsp)', /0x[0-9a-f]+/.test(String(rdi)), String(rdi));
  await finishDebug();
  const asmErr = path.join(D, 'HelloAsm', 'main.asm');
  fs.writeFileSync(asmErr, fs.readFileSync(asmErr, 'utf8').replace('xor     eax, eax\n        call', 'movv    eax, 1\n        call'));
  await page.evaluate(([f, l]) => toggleBreakpoint(f, l), [asmErr, asmLine]);
  o = await run('@@A2', 'build');
  const aerr = await page.evaluate(() => state.errors.map((e) => `${baseName(e.file)}:${e.line}:${e.sev}`));
  ok('…a NASM error goes to the Error List', aerr.some((e) => /^main\.asm:\d+:error$/.test(e)), `${aerr.join(',')} | ${brief(o, /main\.asm:\d+:[^\n]*/g)}`);

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 15000))]);
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
