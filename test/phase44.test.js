// Phase 44: C, C++, Java, PHP, Python and assembly projects (renderer/native.js, main.js detectNative, GDB adapter)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('main.js detects the language projects (build systems before loose sources)', async () => {
  const m = src('main.js');
  const fn = /async function detectNative\(root\) \{[\s\S]*?\n\}/.exec(m)[0];
  const fsp = require('fs/promises');
  const findFiles = async (dir, re, depth, out = []) => {
    for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth > 0) await findFiles(full, re, depth - 1, out); } else if (re.test(e.name)) out.push(full);
    }
    return out;
  };
  const exists = async (p) => { try { await fsp.access(p); return true; } catch { return false; } };
  const detectNative = new Function('fs', 'path', 'findFiles', 'exists', 'process', `${fn}; return detectNative;`)(fsp, path, findFiles, exists, process);
  const mk = async (files) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nat-')); for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t); } return detectNative(d); };
  const cm = await mk({ 'CMakeLists.txt': 'project(Demo LANGUAGES CXX)\nadd_executable(${PROJECT_NAME} main.cpp)\nadd_executable(tool tool.cpp)\n', 'main.cpp': '' });
  assert.deepStrictEqual([cm.type, cm.targets, cm.lang], ['cmake', ['Demo', 'tool'], 'cpp']);
  const mkf = await mk({ Makefile: 'all:\n\tcc x.c\nrun: all\n\t./a.out\n', 'x.c': '' });
  assert.deepStrictEqual([mkf.type, mkf.hasRun, mkf.hasClean], ['make', true, false]);
  assert.strictEqual((await mk({ 'pom.xml': '<project/>' })).type, 'maven');
  assert.deepStrictEqual(await mk({ 'build.gradle': "plugins { id 'application' }" }).then((x) => [x.type, x.application]), ['gradle', true]);
  assert.deepStrictEqual(await mk({ 'public/index.php': '<?php' }).then((x) => [x.type, x.web]), ['php', 'public']);
  assert.strictEqual((await mk({ 'a.py': '' })).type, 'python');
  assert.strictEqual((await mk({ 'src/a.cpp': '', 'b.c': '' })).type, 'cpp');
  assert.strictEqual((await mk({ 'b.c': '' })).type, 'c');
  assert.strictEqual((await mk({ 'src/app/Main.java': '' })).type, 'java');
  assert.strictEqual((await mk({ 'm.asm': '' })).type, 'asm');
  assert.strictEqual(await mk({ 'readme.md': '' }), null);
});

test('GDB debug adapter: gdb -i dap, GDB 14+, launch after configurationDone', () => {
  const d = src('main/dap.js');
  assert.match(d, /gdb: \{[\s\S]*?spec: \(exe\) => \(\{ kind: 'stdio', command: exe, args: \['-q', '-i', 'dap'\] \}\)/);
  assert.match(d, /return m && \+m\[1\] >= 14 \? exe : null;/);
  assert.match(src('renderer/debug.js'), /if \(s\.type === 'gdb'\) \{\n\s*await s\.initializedP;\n\s*await configureSession\(s\);\n\s*await s\.request\(request, config, 0\);/);
  const n = src('renderer/native.js');
  assert.match(n, /TYPE_ALIASES\.cppdbg = 'gdb';/);
  assert.match(n, /config: \{ type: 'gdb', request: 'launch', program: '', args: \[\], cwd: state\.root, stopAtBeginningOfMainSubprogram: !!opts\.stopAtEntry \}/);
});

test('build commands and templates', () => {
  const n = src('renderer/native.js');
  for (const id of ['c', 'cpp', 'cmake', 'make', 'java', 'maven', 'php', 'phpweb', 'python', 'nasm']) assert.match(n, new RegExp(`\\{ id: '${id}', name: `), id);
  assert.match(n, /cmake -S \. -B \$\{natQ\(bdir\)\}\$\{gen\} -DCMAKE_BUILD_TYPE=\$\{cfg\} -DCMAKE_EXPORT_COMPILE_COMMANDS=ON/);
  assert.match(n, /javac -g -encoding UTF-8 -d \$\{natQ\(cls\)\} @build\$\{sep\(\)\}sources\.txt/);
  assert.match(n, /nasm -f \$\{natWin\(\) \? 'win64' : 'elf64'\}/);
  assert.match(n, /php -S localhost:\$\{port\} -t/);
  // the Windows NASM template uses the Win64 calling convention (rcx + shadow space), Linux the System V one (rdi)
  const tpl = /\{ id: 'nasm'[\s\S]*?\}\) \}/.exec(n)[0];
  assert.match(tpl, /sub     rsp, 40[\s\S]*lea     rcx, \[rel msg\]/);
  assert.match(tpl, /lea     rdi, \[rel msg\]/);
  // a tool name with regex characters (g++) is escaped in the "not found" check
  assert.match(n, /const te = t\.replace\(/);
});

test('Error List patterns: javac / NASM, PHP, Python', () => {
  const n = src('renderer/native.js');
  const re = /^\s*(.+?\.(?:java|asm|nasm|s|inc)):(\d+):()\s*(error|warning)()\s*:\s*(.+)$/i;
  assert.ok(n.includes(re.source));
  assert.deepStrictEqual(re.exec('src/app/Util.java:4: error: incompatible types').slice(1, 7), ['src/app/Util.java', '4', '', 'error', '', 'incompatible types']);
  assert.strictEqual(re.exec('main.asm:12: error: parser: instruction expected')[2], '12');
  assert.match(n, /\(Parse error\|Fatal error\|Warning\|Deprecated\):\\s\*\(\.\+\?\) in \(\.\+\?\\\.php\) on line \(\\d\+\)/);
});
