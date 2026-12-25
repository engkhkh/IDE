// Nova IDE - projects in other languages: C and C++ (loose sources, CMake, Make), Java (plain sources, Maven, Gradle),
// PHP, Python and assembly (NASM, GAS). Build / Rebuild / Clean / Run (Ctrl+F5) use the language's own tools;
// F5 debugs C, C++ and assembly with GDB (its Debug Adapter Protocol: gdb -i dap) and Python with debugpy.
// The project type comes from main.js (detectNative); File > New > Project in Another Language... makes one.
'use strict';

const NAT = { tools: null };
const NAT_TYPES = new Set(['cmake', 'make', 'maven', 'gradle', 'php', 'cpp', 'c', 'java', 'asm', 'python']);
const NAT_FILE_TYPES = { c: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', java: 'java', php: 'php', py: 'python', asm: 'asm', s: 'asm', nasm: 'asm' };
const natWin = () => /^[A-Za-z]:|\\/.test(state.root || (state.active && state.active.path) || '');
const natExe = (p) => (natWin() ? `${p}.exe` : p);
const natCfg = () => (($('#config') && $('#config').value) || 'Debug');
const natRel = (p) => (state.root && normPathKey(p).startsWith(normPathKey(state.root)) ? p.slice(state.root.length).replace(/^[\\/]+/, '') : p);
const natQ = (p) => quote(p);
const natPython = () => state.settings.pythonPath || (natWin() ? 'python' : 'python3');

// the kind of project this build is for: the folder's type, else (a loose folder) the active file's language
function natKind() {
  const p = state.project || {};
  if (NAT_TYPES.has(p.type)) {
    // a Python folder with the active file in another native language: that language
    if (p.type === 'python' && state.active && NAT_FILE_TYPES[ext(state.active.path)] && NAT_FILE_TYPES[ext(state.active.path)] !== 'python') return NAT_FILE_TYPES[ext(state.active.path)];
    return p.type;
  }
  if ((!p.type || p.type === 'folder') && state.active && state.active.path) return NAT_FILE_TYPES[ext(state.active.path)] || null;
  return null;
}
const natCompiled = (k) => ['c', 'cpp', 'asm', 'cmake', 'make'].includes(k);

// sources of the folder (fresh: files may have been added since it was opened)
async function natSources(re, depth = 6) {
  const out = [];
  const walk = async (d, n) => {
    for (const e of await api.readDir(d).catch(() => [])) {
      if (e.isDir) { if (n > 0 && !/^(build|bin|obj|out|target|node_modules|vendor|\.git|\.vs|\.idea|\.venv|venv|env|__pycache__|cmake-build-\w+)$/i.test(e.name)) await walk(e.path, n - 1); }
      else if (re.test(e.name)) out.push(e.path);
    }
  };
  if (state.root) await walk(state.root, depth);
  return out.sort();
}
async function natExists(p) { return !!((await api.ws.stat(p).catch(() => ({}))) || {}).exists; }
async function natRead(p) { return api.readFile(p).catch(() => ''); }

// ---------------- C / C++ ----------------
async function natCcCommand(kind, lang) {
  const cfg = natCfg();
  const s = state.settings;
  const cc = lang === 'cpp' ? (s.cppCompiler || 'g++') : (s.cCompiler || 'gcc');
  const files = await natSources(lang === 'cpp' ? /\.(c|cpp|cc|cxx|c\+\+)$/i : /\.c$/);
  if (!files.length) return { error: `No ${lang === 'cpp' ? 'C++' : 'C'} source files in the folder` };
  // one program from all the sources (a folder without a build system), like a Visual Studio project
  const mains = [];
  for (const f of files) if (/\bint\s+main\s*\(/.test(await natRead(f))) mains.push(f);
  let srcs = files;
  if (mains.length > 1) {
    // several programs: the active file's, else the first
    const pick = state.active && mains.find((m) => samePath(m, state.active.path)) || mains[0];
    srcs = files.filter((f) => !mains.includes(f) || f === pick);
    log(`Several files have a main(): building ${baseName(pick)} (open another one to build it)\n`, 'info');
  }
  const name = mains.length > 1 ? baseName(srcs.find((f) => mains.includes(f))).replace(/\.\w+$/, '') : baseName(state.root);
  const outDir = `${state.root}${sep()}build${sep()}${cfg}`;
  const exe = `${outDir}${sep()}${natExe(name.replace(/[^\w.-]/g, '_'))}`;
  if (kind === 'clean') return { command: natWin() ? `if exist ${natQ(natRel(outDir))} rmdir /s /q ${natQ(natRel(outDir))}` : `rm -rf ${natQ(natRel(outDir))}` };
  await api.createDir(outDir).catch(() => {});
  const inc = (await natExists(`${state.root}${sep()}include`)) ? ' -Iinclude' : '';
  const flags = cfg === 'Release' ? '-O2 -DNDEBUG' : '-g -O0';
  const std = lang === 'cpp' ? ` -std=${s.cppStandard || 'c++20'}` : ` -std=${s.cStandard || 'c17'}`;
  const extra = (lang === 'cpp' ? s.cppFlags : s.cFlags) || '';
  const build = `${cc}${std} ${flags} -Wall${inc}${extra ? ` ${extra}` : ''} ${srcs.map((f) => natQ(natRel(f))).join(' ')} -o ${natQ(natRel(exe))}`;
  return { command: kind === 'run' ? `${build} && ${natQ(exe)}` : build, exe, tool: cc };
}

// ---------------- assembly: NASM (.asm / .nasm), GAS (.s), MASM (ml64, with PROC / .code) ----------------
async function natAsmCommand(kind) {
  const cfg = natCfg();
  const files = await natSources(/\.(asm|s|nasm)$/i, 3);
  const file = state.active && /\.(asm|s|nasm)$/i.test(state.active.path) ? state.active.path : files[0];
  if (!file) return { error: 'No assembly source file (.asm, .s) in the folder' };
  const text = await natRead(file);
  const outDir = `${state.root || dirName(file)}${sep()}build${sep()}${cfg}`;
  const name = baseName(file).replace(/\.\w+$/, '');
  const exe = `${outDir}${sep()}${natExe(name)}`;
  if (kind === 'clean') return { command: natWin() ? `if exist ${natQ(natRel(outDir))} rmdir /s /q ${natQ(natRel(outDir))}` : `rm -rf ${natQ(natRel(outDir))}` };
  await api.createDir(outDir).catch(() => {});
  const src = natQ(natRel(file));
  const hasMain = /^\s*(global|\.globl|\.global|public)\s+_?main\b/im.test(text) || /^\s*_?main\s*(PROC|:)/im.test(text);
  let build;
  if (/\.s$/i.test(file)) build = `gcc -g ${src} -o ${natQ(natRel(exe))}${hasMain ? '' : ' -nostartfiles'}`;
  else if (/^\s*\.code\b|\bPROC\b/im.test(text) && !/^\s*section\s+\.text/im.test(text)) {
    const obj = `${outDir}${sep()}${name}.obj`;
    build = `ml64 /nologo /Zi /c /Fo${natQ(natRel(obj))} ${src} && link /nologo /DEBUG /SUBSYSTEM:CONSOLE /ENTRY:${hasMain ? 'main' : 'start'} ${natQ(natRel(obj))} kernel32.lib legacy_stdio_definitions.lib msvcrt.lib /OUT:${natQ(natRel(exe))}`;
  } else {
    const obj = `${outDir}${sep()}${name}.${natWin() ? 'obj' : 'o'}`;
    const asm = `nasm -f ${natWin() ? 'win64' : 'elf64'} -g${natWin() ? '' : ' -F dwarf'} ${src} -o ${natQ(natRel(obj))}`;
    // with main: the C runtime starts it (printf & co. work); with _start: no C runtime
    const link = hasMain ? `gcc -g${natWin() ? '' : ' -no-pie'} ${natQ(natRel(obj))} -o ${natQ(natRel(exe))}`
      : natWin() ? `gcc -g -nostartfiles -Wl,-e,_start ${natQ(natRel(obj))} -o ${natQ(natRel(exe))} -lkernel32` : `ld ${natQ(natRel(obj))} -o ${natQ(natRel(exe))}`;
    build = `${asm} && ${link}`;
  }
  return { command: kind === 'run' ? `${build} && ${natQ(exe)}` : build, exe, tool: build.split(' ')[0] };
}

// ---------------- CMake ----------------
async function natCmakeExe(dir, targets) {
  const want = (targets || []).map((t) => natExe(t).toLowerCase());
  let found = null;
  const walk = async (d, n) => {
    for (const e of await api.readDir(d).catch(() => [])) {
      if (found) return;
      if (e.isDir) { if (n > 0 && !/^(CMakeFiles|_deps|Testing)$/.test(e.name)) await walk(e.path, n - 1); }
      else if (want.includes(e.name.toLowerCase())) found = e.path;
    }
  };
  await walk(dir, 3);
  return found;
}
async function natCmakeCommand(kind) {
  const cfg = natCfg();
  const p = state.project;
  const bdir = `build${sep()}${cfg}`;
  const s = state.settings;
  let gen = s.cmakeGenerator ? ` -G ${natQ(s.cmakeGenerator)}` : '';
  if (!gen && natWin()) {
    // without Visual Studio, CMake on Windows needs Ninja or MinGW Makefiles
    if (NAT.ninja == null) NAT.ninja = (await api.capture('ninja --version', state.root)).ok;
    if (NAT.ninja) gen = ' -G Ninja';
  }
  const configure = `cmake -S . -B ${natQ(bdir)}${gen} -DCMAKE_BUILD_TYPE=${cfg} -DCMAKE_EXPORT_COMPILE_COMMANDS=ON`;
  if (kind === 'clean') return { command: `cmake --build ${natQ(bdir)} --config ${cfg} --target clean` };
  const build = `${configure} && cmake --build ${natQ(bdir)} --config ${cfg}${kind === 'rebuild' ? ' --clean-first' : ''}`;
  if (kind !== 'run') return { command: build, tool: 'cmake', afterBuild: async () => natCmakeExe(`${state.root}${sep()}${bdir}`, p.targets) };
  // run: build, then the (first) executable target
  return { command: build, tool: 'cmake', thenRun: async () => natCmakeExe(`${state.root}${sep()}${bdir}`, p.targets) };
}

// ---------------- Make ----------------
function natMakeCommand(kind) {
  const p = state.project;
  if (kind === 'clean') return p.hasClean ? { command: 'make clean' } : { error: 'The Makefile has no clean target' };
  if (kind === 'rebuild') return { command: p.hasClean ? 'make clean && make' : 'make -B' };
  if (kind === 'run') return p.hasRun ? { command: 'make run' } : { error: 'The Makefile has no run target: add one (run: all ⏎ <tab>./program) to start the program with Ctrl+F5' };
  return { command: 'make', tool: 'make' };
}

// ---------------- Java ----------------
// the class to run: the active file's if it has a main, else the first with one (package + file name)
async function natJavaMain(files) {
  const withMain = [];
  for (const f of files) { const t = await natRead(f); if (/\bstatic\s+void\s+main\s*\(/.test(t) || /^\s*void\s+main\s*\(\s*\)/m.test(t)) withMain.push([f, t]); }
  if (!withMain.length) return null;
  const [f, t] = (state.active && withMain.find(([x]) => samePath(x, state.active.path))) || withMain[0];
  const pkg = (/^\s*package\s+([\w.]+)\s*;/m.exec(t) || [])[1];
  return `${pkg ? `${pkg}.` : ''}${baseName(f).replace(/\.java$/i, '')}`;
}
async function natJavaCommand(kind) {
  const files = await natSources(/\.java$/i, 8);
  if (!files.length) return { error: 'No .java files in the folder' };
  const cls = `build${sep()}classes`;
  if (kind === 'clean') return { command: natWin() ? `if exist build rmdir /s /q build` : 'rm -rf build' };
  await api.createDir(`${state.root}${sep()}build`).catch(() => {});
  // the sources in an argument file: no command-line length limit
  await api.writeFile(`${state.root}${sep()}build${sep()}sources.txt`, `${files.map((f) => `"${natRel(f).replace(/\\/g, '/')}"`).join('\n')}\n`);
  const build = `javac -g -encoding UTF-8 -d ${natQ(cls)} @build${sep()}sources.txt`;
  if (kind !== 'run') return { command: build, tool: 'javac' };
  const main = await natJavaMain(files);
  if (!main) return { error: 'No class with a main method' };
  return { command: `${build} && java -cp ${natQ(cls)} ${main}`, tool: 'javac' };
}
async function natMavenCommand(kind) {
  const m = 'mvn -B -q';
  if (kind === 'clean') return { command: `${m} clean` };
  if (kind === 'rebuild') return { command: `${m} clean compile` };
  if (kind === 'build') return { command: `${m} compile`, tool: 'mvn' };
  const pom = await natRead(`${state.root}${sep()}pom.xml`);
  const main = await natJavaMain(await natSources(/\.java$/i, 10).then((l) => l.filter((f) => /[\\/]src[\\/]main[\\/]/.test(f))));
  if (!main) return { error: 'No class with a main method under src/main/java' };
  // with dependencies the exec plugin puts them on the class path; without, plain java is enough (and works offline)
  return { command: /<dependency>/.test(pom) ? `${m} compile exec:java -Dexec.mainClass=${main}` : `${m} compile && java -cp ${natQ(`target${sep()}classes`)} ${main}`, tool: 'mvn' };
}
async function natGradleCommand(kind) {
  const p = state.project;
  const g = p.wrapper ? (natWin() ? 'gradlew.bat' : './gradlew') : 'gradle';
  if (kind === 'clean') return { command: `${g} clean -q` };
  if (kind === 'rebuild') return { command: `${g} clean classes -q` };
  if (kind === 'build') return { command: `${g} classes -q`, tool: g };
  if (p.application) return { command: `${g} run -q`, tool: g };
  const main = await natJavaMain(await natSources(/\.java$/i, 10).then((l) => l.filter((f) => /[\\/]src[\\/]main[\\/]/.test(f))));
  if (!main) return { error: 'No class with a main method under src/main/java' };
  return { command: `${g} classes -q && java -cp ${natQ(`build${sep()}classes${sep()}java${sep()}main`)} ${main}`, tool: g };
}

// ---------------- PHP ----------------
async function natPhpCommand(kind) {
  const p = state.project || {};
  if (kind === 'clean') return { error: 'PHP has nothing to clean' };
  if (kind === 'build' || kind === 'rebuild') {
    // Build = syntax check of every file (php -l), stopping at the first error like a compiler
    const files = (await natSources(/\.php$/i, 8)).slice(0, 400);
    if (!files.length) return { error: 'No .php files in the folder' };
    return { command: files.map((f) => `php -l ${natQ(natRel(f))}`).join(' && '), tool: 'php' };
  }
  const file = state.active && /\.php$/i.test(state.active.path) ? state.active.path : null;
  // a web project (index.php): PHP's built-in server, the page opens in the browser
  if (p.web && (!file || /[\\/]index\.php$/i.test(file) || normPathKey(file).startsWith(normPathKey(`${state.root}${sep()}${p.web}`)))) {
    const port = state.settings.phpPort || 8000;
    NAT.openUrl = `http://localhost:${port}/${file && p.web !== '.' ? '' : file && !/index\.php$/i.test(file) ? natRel(file).replace(/\\/g, '/') : ''}`;
    return { command: `php -S localhost:${port} -t ${natQ(p.web)}`, tool: 'php', web: true };
  }
  const target = file || (await natSources(/^(main|index|app)\.php$/i, 2))[0];
  if (!target) return { error: 'Open the PHP file to run' };
  return { command: `php ${natQ(natRel(target))}`, tool: 'php' };
}

// ---------------- Python ----------------
async function natPythonCommand(kind) {
  const py = natPython();
  if (kind === 'clean') return { command: `${py} -c "import pathlib,shutil;[shutil.rmtree(p) for p in pathlib.Path('.').rglob('__pycache__')]"` };
  if (kind === 'build' || kind === 'rebuild') return { command: `${py} -m compileall -q${kind === 'rebuild' ? ' -f' : ''} -x "[\\\\/](\\.venv|venv|env|node_modules|build)[\\\\/]" .`, tool: py };
  const file = state.active && /\.py$/i.test(state.active.path) ? state.active.path : (await natSources(/^(main|app|__main__)\.py$/i, 1))[0];
  if (!file) return { error: 'Open the Python file to run' };
  return { command: `${py} ${natQ(natRel(file))}`, tool: py };
}

async function natCommand(kind) {
  const k = natKind();
  if (k === 'cpp' || k === 'c') return natCcCommand(kind, k);
  if (k === 'asm') return natAsmCommand(kind);
  if (k === 'cmake') return natCmakeCommand(kind);
  if (k === 'make') return natMakeCommand(kind);
  if (k === 'java') return natJavaCommand(kind);
  if (k === 'maven') return natMavenCommand(kind);
  if (k === 'gradle') return natGradleCommand(kind);
  if (k === 'php') return natPhpCommand(kind);
  if (k === 'python') return natPythonCommand(kind);
  return null;
}

// tools that are not installed: say what to install (cmd: exit 9009, sh: 127)
const NAT_INSTALL = {
  gcc: ['C/C++ compiler (GCC)', 'winget install BrechtSanders.WinLibs.POSIX.UCRT (or MSYS2: pacman -S mingw-w64-ucrt-x86_64-gcc), then add its bin folder to PATH', 'sudo apt install build-essential'],
  'g++': ['C++ compiler (G++)', 'winget install BrechtSanders.WinLibs.POSIX.UCRT (or MSYS2), then add its bin folder to PATH', 'sudo apt install build-essential'],
  cmake: ['CMake', 'winget install Kitware.CMake', 'sudo apt install cmake'],
  make: ['Make', 'MSYS2: pacman -S make (or use mingw32-make from WinLibs)', 'sudo apt install make'],
  javac: ['Java JDK', 'winget install Microsoft.OpenJDK.21', 'sudo apt install default-jdk'],
  java: ['Java JDK', 'winget install Microsoft.OpenJDK.21', 'sudo apt install default-jdk'],
  mvn: ['Maven', 'winget install Apache.Maven (needs a JDK)', 'sudo apt install maven'],
  gradle: ['Gradle', 'winget install Gradle.Gradle (or add the Gradle wrapper to the project)', 'sudo apt install gradle'],
  php: ['PHP', 'winget install PHP.PHP.8.3', 'sudo apt install php-cli'],
  python: ['Python', 'winget install Python.Python.3.12', 'sudo apt install python3'],
  python3: ['Python', 'winget install Python.Python.3.12', 'sudo apt install python3'],
  nasm: ['NASM', 'winget install NASM.NASM', 'sudo apt install nasm'],
  ml64: ['MASM (ml64)', 'Visual Studio Build Tools with "Desktop development with C++"; start Nova from a Developer Command Prompt', 'MASM is Windows-only'],
  gdb: ['GDB 14+', 'MSYS2: pacman -S mingw-w64-ucrt-x86_64-gdb', 'sudo apt install gdb']
};
function natHint(tool, code, outText) {
  const t = (tool || '').replace(/^\.\//, '').replace(/\.(bat|cmd|exe)$/i, '');
  const te = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const missing = code === 9009 || code === 127 || new RegExp(`'${te}' is not recognized|${te}: (command )?not found`, 'i').test(outText || '');
  if (!missing) return;
  const i = NAT_INSTALL[t] || NAT_INSTALL[t.split(/[\\/]/).pop()];
  if (i) log(`${i[0]} was not found. Install it: ${natWin() ? i[1] : i[2]} — then restart Nova (Tools > Check Language Tools lists what is installed).\n`, 'stderr');
}

// exec() for these projects: the command from natCommand (run = build + start for compiled languages)
const natExecBase = exec;
exec = async function (kind, commandOverride, env, cwdOverride) { // eslint-disable-line no-func-assign
  if (commandOverride || !['build', 'rebuild', 'clean', 'run'].includes(kind) || !natKind()) return natExecBase(kind, commandOverride, env, cwdOverride);
  if (state.runId) { status('A process is already running. Stop it first (Shift+F5).'); return null; }
  // the folder may have changed since it was opened (new CMakeLists.txt, sources...)
  if (state.root && NAT_TYPES.has((state.project || {}).type)) { const fresh = await api.detectProject(state.root).catch(() => null); if (fresh && NAT_TYPES.has(fresh.type)) state.project = fresh; }
  const c = await natCommand(kind);
  if (!c) return natExecBase(kind, commandOverride, env, cwdOverride);
  if (c.error) { log(`${c.error}\n`, 'stderr'); showPanel('output'); status(c.error); return null; }
  const outBefore = $('#panel-output').textContent.length;
  if (c.web && NAT.openUrl) NAT.pendingWeb = NAT.openUrl;
  let code = await natExecBase(c.thenRun ? 'build' : kind, c.command, env, cwdOverride);
  natHint(c.tool, code, $('#panel-output').textContent.slice(outBefore));
  if (code !== 0 || !c.thenRun) return code;
  const exe = await c.thenRun();
  if (!exe) { log('Built, but no executable target was found (add_executable in CMakeLists.txt)\n', 'stderr'); return 1; }
  return natExecBase('run', natQ(exe), env, cwdOverride);
};
// PHP's built-in server: open the page once it listens
api.on('proc:data', ({ id, data }) => {
  if (!NAT.pendingWeb || id !== state.runId) return;
  if (/Development Server .* started|Listening on http/i.test(data)) { const u = NAT.pendingWeb; NAT.pendingWeb = null; api.openExternal(u); log(`Opened ${u} in the browser\n`, 'info'); status(`Opened ${u}`); }
});

// ---------------- F5: GDB for C / C++ / assembly ----------------
const natResolveBase = resolveLaunchConfig;
resolveLaunchConfig = async function (opts) { // eslint-disable-line no-func-assign
  const k = natKind();
  if (!k || DBG.nextLaunch || !state.root || await natExists(`${state.root}${sep()}.nova${sep()}launch.json`)) return natResolveBase(opts);
  if (natCompiled(k)) {
    if (k === 'make') return { error: 'Debugging a Make project needs .nova/launch.json ({ "type": "gdb", "program": "${workspaceFolder}/yourprogram" })' };
    return {
      name: baseName(state.root),
      preLaunch: async () => {
        const c = await natCommand('build');
        if (!c || c.error) return { error: (c && c.error) || 'Nothing to build' };
        const code = await natExecBase('build', c.command);
        natHint(c.tool, code, '');
        if (code !== 0) return { error: code === null ? 'Build could not start.' : 'Build failed. Fix the errors and try again.' };
        const exe = c.exe || (c.afterBuild && await c.afterBuild());
        if (!exe) return { error: 'Built, but no executable target was found' };
        return { patch: { program: exe } };
      },
      config: { type: 'gdb', request: 'launch', program: '', args: [], cwd: state.root, stopAtBeginningOfMainSubprogram: !!opts.stopAtEntry }
    };
  }
  if (['java', 'maven', 'gradle', 'php'].includes(k)) {
    status(`Debugging ${k === 'php' ? 'PHP' : 'Java'} is not supported yet: started without debugging (Ctrl+F5)`);
    setTimeout(() => commands.runNoDebug(), 0);
    return { error: `Debugging ${k === 'php' ? 'PHP' : 'Java'} is not supported yet: the program was started without the debugger.` };
  }
  return natResolveBase(opts);
};
TYPE_ALIASES.gdb = 'gdb';
TYPE_ALIASES.cppdbg = 'gdb';
TYPE_ALIASES.cppvsdbg = 'gdb';

// ---------------- Error List: javac, NASM, PHP, Python ----------------
ERR_PATTERNS.push(
  // javac / NASM / GAS: file:line: error: message (no column)
  /^\s*(.+?\.(?:java|asm|nasm|s|inc)):(\d+):()\s*(error|warning)()\s*:\s*(.+)$/i
);
const natParseBase = parseErrors;
parseErrors = function (text) { // eslint-disable-line no-func-assign
  natParseBase(text);
  let changed = false;
  for (const line of String(text).split(/\r?\n/)) {
    // PHP: "PHP Parse error:  syntax error, unexpected ... in /x/a.php on line 3"
    let m = /^(?:PHP )?(Parse error|Fatal error|Warning|Deprecated):\s*(.+?) in (.+?\.php) on line (\d+)/.exec(line);
    if (m) { changed = natAddError(m[3], +m[4], 1, /error/i.test(m[1]) ? 'error' : 'warning', 'PHP', m[2]) || changed; continue; }
    // Python (compileall / traceback): File "x.py", line 3 … SyntaxError: msg
    m = /^\s*File "(.+?\.py)", line (\d+)/.exec(line);
    if (m) { NAT.pyAt = { file: m[1], line: +m[2] }; continue; }
    m = /^(\w*Error): (.+)$/.exec(line);
    if (m && NAT.pyAt) { changed = natAddError(NAT.pyAt.file, NAT.pyAt.line, 1, 'error', m[1], m[2]) || changed; NAT.pyAt = null; }
  }
  if (changed) renderErrors();
};
function natAddError(file, ln, col, sev, code, msg) {
  const key = `${file}|${ln}|${col}|${code}|${msg}`;
  if (state.errors.some((e) => e.key === key)) return false;
  state.errors.push({ key, file: file.trim(), line: ln, col: col || 1, sev, code, msg });
  return true;
}

// ---------------- Check Language Tools ----------------
async function natCheckTools() {
  const tools = [['gcc', 'gcc --version'], ['g++', 'g++ --version'], ['clang', 'clang --version'], ['cmake', 'cmake --version'], ['make', 'make --version'], ['gdb', 'gdb --version'],
    ['javac', 'javac -version'], ['java', 'java -version'], ['mvn', 'mvn -v'], ['gradle', 'gradle --version'], ['php', 'php --version'], [natPython(), `${natPython()} --version`], ['nasm', 'nasm -v'], ['ml64', 'ml64 /?']];
  showPanel('output');
  log('Language tools on this computer:\n', 'info');
  const res = [];
  for (const [name, cmd] of tools) {
    const r = await api.capture(cmd, state.root || undefined);
    const text = `${r.stdout || ''}\n${r.stderr || ''}`.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !/^Picked up JAVA_TOOL_OPTIONS/.test(x))[0] || '';
    const okTool = r.ok || (name === 'ml64' && /Microsoft/.test(text));
    res.push({ name, ok: okTool, version: okTool ? text.slice(0, 80) : '' });
    const i = NAT_INSTALL[name] || NAT_INSTALL[name.replace(/3$/, '')];
    log(`  ${okTool ? '✓' : '✗'} ${name.padEnd(8)} ${okTool ? text.slice(0, 80) : `not found${i ? ` — ${natWin() ? i[1] : i[2]}` : ''}`}\n`, okTool ? null : 'stderr');
  }
  status(`Language tools: ${res.filter((x) => x.ok).length} of ${res.length} found (see Output)`);
  return res;
}

// ---------------- New Project in Another Language ----------------
const NAT_TEMPLATES = [
  { id: 'c', name: 'C Console App', desc: 'A C program (main.c) built with GCC; debug with GDB', lang: 'C', main: 'main.c', files: (n) => ({ 'main.c': `#include <stdio.h>\n\nint main(void)\n{\n    printf("Hello from ${n}!\\n");\n    return 0;\n}\n` }) },
  { id: 'cpp', name: 'C++ Console App', desc: 'A C++ program (main.cpp) built with G++ (C++20); debug with GDB', lang: 'C++', main: 'main.cpp', files: (n) => ({ 'main.cpp': `#include <iostream>\n#include <string>\n\nint main()\n{\n    std::string name = "${n}";\n    std::cout << "Hello from " << name << "!" << std::endl;\n    return 0;\n}\n` }) },
  { id: 'cmake', name: 'C++ CMake Project', desc: 'CMakeLists.txt + src/main.cpp: configure and build with CMake', lang: 'C++', main: 'src/main.cpp', files: (n) => ({ 'CMakeLists.txt': `cmake_minimum_required(VERSION 3.16)\nproject(${n} LANGUAGES CXX)\n\nset(CMAKE_CXX_STANDARD 20)\nset(CMAKE_CXX_STANDARD_REQUIRED ON)\n\nadd_executable(${n} src/main.cpp)\n`, 'src/main.cpp': `#include <iostream>\n\nint main()\n{\n    std::cout << "Hello from ${n} (CMake)!" << std::endl;\n    return 0;\n}\n` }) },
  { id: 'make', name: 'C Makefile Project', desc: 'Makefile + main.c: make, make run, make clean', lang: 'C', main: 'main.c', files: (n) => ({ Makefile: `CC ?= gcc\nCFLAGS ?= -g -O0 -Wall\nTARGET = ${n}\n\nall: $(TARGET)\n\n$(TARGET): main.c\n\t$(CC) $(CFLAGS) main.c -o $(TARGET)\n\nrun: all\n\t./$(TARGET)\n\nclean:\n\trm -f $(TARGET) $(TARGET).exe\n\n.PHONY: all run clean\n`, 'main.c': `#include <stdio.h>\n\nint main(void)\n{\n    printf("Hello from ${n} (make)!\\n");\n    return 0;\n}\n` }) },
  { id: 'java', name: 'Java Console App', desc: 'src/app/Main.java compiled with javac and run with java', lang: 'Java', main: 'src/app/Main.java', files: (n) => ({ 'src/app/Main.java': `package app;\n\npublic class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from ${n}!");\n    }\n}\n` }) },
  { id: 'maven', name: 'Java Maven Project', desc: 'pom.xml + src/main/java (Maven downloads its plugins the first time)', lang: 'Java', main: 'src/main/java/app/Main.java', files: (n) => ({ 'pom.xml': `<?xml version="1.0" encoding="UTF-8"?>\n<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>app</groupId>\n  <artifactId>${n.toLowerCase()}</artifactId>\n  <version>1.0-SNAPSHOT</version>\n  <properties>\n    <maven.compiler.release>17</maven.compiler.release>\n    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>\n  </properties>\n</project>\n`, 'src/main/java/app/Main.java': `package app;\n\npublic class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from ${n} (Maven)!");\n    }\n}\n` }) },
  { id: 'php', name: 'PHP Console App', desc: 'main.php run with the PHP CLI', lang: 'PHP', main: 'main.php', files: (n) => ({ 'main.php': `<?php\n\ndeclare(strict_types=1);\n\nfunction greet(string $name): string\n{\n    return "Hello from {$name}!";\n}\n\necho greet('${n}') . PHP_EOL;\n` }) },
  { id: 'phpweb', name: 'PHP Web Site', desc: 'public/index.php served by PHP\'s built-in server (Ctrl+F5 opens the browser)', lang: 'PHP', main: 'public/index.php', files: (n) => ({ 'public/index.php': `<?php\n$name = htmlspecialchars($_GET['name'] ?? 'world');\n?>\n<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"><title>${n}</title></head>\n<body>\n  <h1>Hello, <?= $name ?>!</h1>\n  <p>${n} — PHP <?= PHP_VERSION ?></p>\n</body>\n</html>\n` }) },
  { id: 'python', name: 'Python App', desc: 'main.py + requirements.txt; debug with debugpy', lang: 'Python', main: 'main.py', files: (n) => ({ 'main.py': `def main() -> None:\n    print("Hello from ${n}!")\n\n\nif __name__ == "__main__":\n    main()\n`, 'requirements.txt': '' }) },
  { id: 'nasm', name: 'Assembly (NASM x64)', desc: 'main.asm assembled with NASM and linked with GCC (printf); debug with GDB', lang: 'Assembly', main: 'main.asm', files: (n, win) => ({ 'main.asm': win
    ? `; ${n}: x64 Windows (NASM), linked with gcc\n        global  main\n        extern  printf\n\n        section .data\nmsg:    db      "Hello from ${n} (assembly)!", 10, 0\n\n        section .text\nmain:\n        sub     rsp, 40             ; shadow space + alignment\n        lea     rcx, [rel msg]\n        call    printf\n        xor     eax, eax\n        add     rsp, 40\n        ret\n`
    : `; ${n}: x86-64 Linux (NASM), linked with gcc\n        global  main\n        extern  printf\n\n        section .data\nmsg:    db      "Hello from ${n} (assembly)!", 10, 0\n\n        section .text\nmain:\n        push    rbp                 ; align the stack\n        lea     rdi, [rel msg]\n        xor     eax, eax\n        call    printf\n        xor     eax, eax\n        pop     rbp\n        ret\n\n        section .note.GNU-stack noalloc noexec nowrite progbits\n` }) }
];
function natNewProject() {
  let tpl = NAT_TEMPLATES[0];
  const list = h('div', { class: 'dlg-list tpl-list nat-tpls' });
  const nameIn = h('input', { class: 'dlg-input', spellcheck: false, value: 'HelloApp' });
  const locIn = h('input', { class: 'dlg-input', spellcheck: false });
  const browse = h('button', {}, '...');
  const err = h('div', { class: 'np-err' });
  api.projectsDir().then((d) => { if (!locIn.value) locIn.value = load('lastProjectsDir', null) || d; });
  browse.onclick = async () => { const d = await api.openFolderDialog(); if (d) locIn.value = d; };
  const draw = () => {
    list.innerHTML = '';
    for (const t of NAT_TEMPLATES) {
      const row = h('div', { class: `dlg-item tpl${t === tpl ? ' sel' : ''}` }, h('div', { class: 'tpl-name' }, t.name), h('div', { class: 'dlg-desc' }, t.desc), h('div', { class: 'tpl-tags' }, h('span', {}, t.lang)));
      row.dataset.tpl = t.id;
      row.onclick = () => { tpl = t; draw(); };
      row.ondblclick = () => { tpl = t; create(); };
      list.appendChild(row);
    }
  };
  draw();
  const row = (label, ...el) => h('label', { class: 'np-row' }, h('span', {}, label), h('div', { class: 'np-field' }, ...el));
  const dlg = makeDialog({
    title: 'New Project in Another Language', cls: 'dlg-wide nat-dlg',
    body: h('div', {}, list, row('Project name', nameIn), row('Location', locIn, browse), err),
    buttons: ['spacer', { label: 'Create', primary: true, id: 'natCreate', onClick: () => create() }, { label: 'Cancel', onClick: (close) => close() }]
  });
  async function create() {
    const n = nameIn.value.trim();
    if (!/^[A-Za-z_][\w-]*$/.test(n)) { err.textContent = 'The name can contain letters, digits, "_" and "-", and must start with a letter.'; return; }
    const loc = locIn.value.trim().replace(/[\\/]+$/, '');
    const s = loc.includes('\\') ? '\\' : '/';
    const dir = `${loc}${s}${n}`;
    if (await api.exists(dir)) { err.textContent = `The folder "${dir}" already exists.`; return; }
    const win = loc.includes('\\') || /^[A-Za-z]:/.test(loc);
    for (const [rel, text] of Object.entries(tpl.files(n, win))) {
      const f = `${dir}${s}${rel.replace(/\//g, s)}`;
      await api.createDir(f.slice(0, f.lastIndexOf(s))).catch(() => {});
      await api.writeFile(f, text);
    }
    await api.writeFile(`${dir}${s}.gitignore`, 'build/\nout/\ntarget/\n__pycache__/\n*.o\n*.obj\n*.exe\n.vs/\n');
    store('lastProjectsDir', loc);
    dlg.close();
    await openFolder(dir);
    await openFile(`${dir}${s}${tpl.main.replace(/\//g, s)}`);
    log(`Created ${tpl.name} "${n}" in ${dir}. Build: Ctrl+Shift+B, run: Ctrl+F5${['c', 'cpp', 'cmake', 'nasm', 'python'].includes(tpl.id) ? ', debug: F5' : ''}.\n`, 'info');
    status(`Created ${n} (${tpl.name})`);
  }
}

Object.assign(commands, {
  newLanguageProject: () => natNewProject(),
  checkLanguageTools: () => natCheckTools()
});

// ---------------- syntax colouring: assembly (NASM / GAS / MASM), CMake ----------------
bus.on('ready', () => {
  const L = monacoRef.languages;
  if (!L.getLanguages().some((l) => l.id === 'asm')) {
    L.register({ id: 'asm', extensions: ['.asm', '.s', '.nasm', '.inc'], aliases: ['Assembly', 'asm'] });
    L.setMonarchTokensProvider('asm', {
      ignoreCase: true,
      registers: /\b(r[abcd]x|r[sd]i|r[sb]p|r(8|9|1[0-5])[dwb]?|e[abcd]x|e[sd]i|e[sb]p|[abcd][xlh]|[sd]il?|[sb]pl?|xmm\d+|ymm\d+|zmm\d+|rip|[cdefgs]s)\b/,
      tokenizer: {
        root: [
          [/[;#].*$/, 'comment'],
          [/\/\/.*$/, 'comment'],
          [/"([^"\\]|\\.)*"|'([^'\\]|\\.)*'|`([^`\\]|\\.)*`/, 'string'],
          [/^\s*[A-Za-z_.$?@][\w.$?@]*:/, 'type.identifier'],
          [/\b(section|segment|global|globl|extern|bits|default|rel|db|dw|dd|dq|dt|resb|resw|resd|resq|times|equ|align|proc|endp|end|byte|word|dword|qword|ptr|offset|public)\b/, 'keyword'],
          [/\.[A-Za-z_]\w*/, 'keyword'],
          [/%?\b(r[abcd]x|r[sd]i|r[sb]p|r(?:8|9|1[0-5])[dwb]?|e[abcd]x|e[sd]i|e[sb]p|[abcd][xlh]|[sd]il?|[sb]pl?|xmm\d+|ymm\d+|rip)\b/, 'variable.predefined'],
          [/\b0x[0-9a-f]+\b|\b[0-9][0-9a-f]*h\b|\b\d+\b/, 'number'],
          [/^\s*[A-Za-z]\w*/, 'keyword.control'],
          [/[\[\](),+\-*:]/, 'delimiter']
        ]
      }
    });
    L.setLanguageConfiguration('asm', { comments: { lineComment: ';' }, brackets: [['[', ']'], ['(', ')']] });
  }
  if (!L.getLanguages().some((l) => l.id === 'cmake')) {
    L.register({ id: 'cmake', extensions: ['.cmake'], filenames: ['CMakeLists.txt'], aliases: ['CMake'] });
    L.setMonarchTokensProvider('cmake', {
      ignoreCase: true,
      tokenizer: { root: [[/#.*$/, 'comment'], [/"([^"\\]|\\.)*"/, 'string'], [/\$\{[^}]*\}/, 'variable'], [/\b[A-Za-z_]\w*(?=\s*\()/, 'keyword'], [/\b[A-Z_][A-Z0-9_]+\b/, 'constant'], [/\d+(\.\d+)*/, 'number']] }
    });
    L.setLanguageConfiguration('cmake', { comments: { lineComment: '#' }, brackets: [['(', ')']] });
  }
});
