// Nova IDE - language server registry
// Bundled servers (no install needed): TypeScript/JavaScript, Python.
// External servers (used automatically when installed): C# (csharp-ls), Dart/Flutter, C/C++ (clangd), Go (gopls), Rust (rust-analyzer).
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');

const isWin = process.platform === 'win32';
const home = os.homedir();
const env = (k) => process.env[k] || '';

// In the installed app, packages live in app.asar; servers must run from the unpacked copy
// (see "asarUnpack" in package.json), because a separate Node process can't use the archive reliably.
const unpacked = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');

// Run a bundled Node-based server with Electron's own Node runtime (no separate Node install required)
function bundled(pkg, relBin) {
  try {
    const dir = unpacked(path.dirname(require.resolve(`${pkg}/package.json`)));
    const file = path.join(dir, relBin);
    if (!fs.existsSync(file)) return null;
    return { command: process.execPath, args: [file, '--stdio'], env: { ELECTRON_RUN_AS_NODE: '1' } };
  } catch { return null; }
}

// Find an executable on PATH or in well-known install folders
function findExecutable(name, extraDirs = []) {
  const exts = isWin ? (env('PATHEXT') || '.EXE;.CMD;.BAT;.COM').split(';').map((e) => e.toLowerCase()) : [''];
  const dirs = [...env('PATH').split(path.delimiter), ...extraDirs].filter(Boolean);
  for (const dir of dirs) {
    for (const ext of isWin ? ['', ...exts] : ['']) {
      const file = path.join(dir.replace(/^"|"$/g, ''), name + ext);
      try { if (fs.statSync(file).isFile() && (isWin ? ext !== '' || /\.(exe|cmd|bat|com)$/i.test(name) : true)) return file; } catch {}
    }
  }
  return null;
}

// .bat/.cmd files must go through the shell on Windows
function external(file, args) {
  if (!file) return null;
  if (isWin && /\.(bat|cmd)$/i.test(file)) return { command: `"${file}"`, args, shell: true };
  return { command: file, args };
}

// npm / gem / pip install command-line servers in folders a desktop-started app may not have on PATH
const toolDirs = () => { try { return require('../aiclis').searchPath().split(path.delimiter); } catch { return []; } };
const toolPath = () => { try { return require('../aiclis').searchPath(); } catch { return env('PATH'); } };
// a server installed with npm (its shim needs Node, found through the same PATH)
function npmServer(bin, args) {
  const f = findExecutable(bin, toolDirs());
  const spec = external(f, args);
  return spec ? { ...spec, env: { PATH: toolPath() } } : null;
}
const npmInstall = (pkg) => ({ label: `Install ${pkg}`, command: `npm install -g ${pkg}`, check: 'npm --version', checkHint: 'Install Node.js first (it includes npm): https://nodejs.org' });

const SERVERS = [
  {
    id: 'typescript',
    name: 'TypeScript/JavaScript',
    languages: ['typescript', 'javascript'],
    bundled: true,
    resolve: () => bundled('typescript-language-server', 'lib/cli.mjs'),
    initializationOptions: () => {
      let tsserverPath;
      try { tsserverPath = unpacked(require.resolve('typescript/lib/tsserver.js')); } catch {}
      return { hostInfo: 'nova-ide', tsserver: tsserverPath ? { path: tsserverPath } : undefined, preferences: {
        includeCompletionsForModuleExports: true, includeCompletionsWithInsertText: true,
        // inline hints (shown only while the "Inline hints" option is on)
        includeInlayParameterNameHints: 'literals', includeInlayParameterNameHintsWhenArgumentMatchesName: false,
        includeInlayFunctionParameterTypeHints: true, includeInlayVariableTypeHints: true, includeInlayVariableTypeHintsWhenTypeMatchesName: false,
        includeInlayPropertyDeclarationTypeHints: true, includeInlayFunctionLikeReturnTypeHints: true, includeInlayEnumMemberValueHints: true
      } };
    }
  },
  {
    id: 'python',
    name: 'Python (Pyright)',
    languages: ['python'],
    bundled: true,
    resolve: () => bundled('pyright', 'langserver.index.js'),
    settings: { python: { analysis: { autoSearchPaths: true, useLibraryCodeForTypes: true, diagnosticMode: 'openFilesOnly' } } }
  },
  {
    id: 'csharp',
    name: 'C# (csharp-ls)',
    languages: ['csharp'],
    resolve: () => {
      const f = findExecutable('csharp-ls', [path.join(home, '.dotnet', 'tools')]);
      return f ? external(f, []) : null;
    },
    missing: 'C# IntelliSense needs the csharp-ls language server.',
    install: { label: 'Install C# language server', command: 'dotnet tool install --global csharp-ls', check: 'dotnet --version', checkHint: 'Install the .NET SDK first: https://dotnet.microsoft.com/download' },
    settings: { csharp: {} }
  },
  {
    id: 'dart',
    name: 'Dart/Flutter',
    languages: ['dart'],
    resolve: () => {
      const f = findExecutable('dart', [
        'C:\\flutter\\bin', 'C:\\src\\flutter\\bin', path.join(home, 'flutter', 'bin'),
        path.join(home, 'fvm', 'default', 'bin'), path.join(env('LOCALAPPDATA'), 'flutter', 'bin'), 'C:\\tools\\dart-sdk\\bin'
      ]);
      return f ? external(f, ['language-server', '--protocol=lsp', '--client-id=nova-ide', '--client-version=0.3']) : null;
    },
    missing: 'Dart/Flutter IntelliSense needs the Dart or Flutter SDK on PATH.',
    initializationOptions: () => ({ onlyAnalyzeProjectsWithOpenFiles: true, closingLabels: false, outline: false, flutterOutline: false })
  },
  {
    id: 'clangd',
    name: 'C/C++ (clangd)',
    languages: ['c', 'cpp'],
    resolve: () => external(findExecutable('clangd', ['C:\\Program Files\\LLVM\\bin']), ['--background-index']),
    missing: 'C/C++ IntelliSense needs clangd (install LLVM).'
  },
  {
    id: 'go',
    name: 'Go (gopls)',
    languages: ['go'],
    resolve: () => external(findExecutable('gopls', [path.join(home, 'go', 'bin')]), []),
    missing: 'Go IntelliSense needs gopls: go install golang.org/x/tools/gopls@latest'
  },
  {
    id: 'rust',
    name: 'Rust (rust-analyzer)',
    languages: ['rust'],
    resolve: () => external(findExecutable('rust-analyzer', [path.join(home, '.cargo', 'bin')]), []),
    missing: 'Rust IntelliSense needs rust-analyzer: rustup component add rust-analyzer'
  },
  {
    id: 'php',
    name: 'PHP (Intelephense)',
    languages: ['php'],
    resolve: () => npmServer('intelephense', ['--stdio']),
    missing: 'PHP IntelliSense needs Intelephense.',
    install: npmInstall('intelephense'),
    initializationOptions: () => ({ storagePath: path.join(os.tmpdir(), 'nova-intelephense'), clearCache: false }),
    settings: { intelephense: { files: { maxSize: 5000000 }, diagnostics: { enable: true } } }
  },
  {
    id: 'java',
    name: 'Java (Eclipse JDT LS)',
    languages: ['java'],
    resolve: () => {
      const f = findExecutable('jdtls', [...toolDirs(), path.join(home, 'jdtls', 'bin'), path.join(home, '.local', 'share', 'jdtls', 'bin'), path.join(home, 'scoop', 'shims'), 'C:\\tools\\jdtls\\bin', '/opt/homebrew/bin']);
      // its workspace (index) per user, outside the project
      return f ? external(f, ['-data', path.join(os.tmpdir(), `nova-jdtls-${os.userInfo().username}`)]) : null;
    },
    missing: 'Java IntelliSense needs Eclipse JDT LS (jdtls) and a JDK 21+: winget / scoop install jdtls, brew install jdtls, or unzip it from download.eclipse.org/jdtls/milestones and add its bin folder to PATH.'
  },
  {
    id: 'kotlin',
    name: 'Kotlin',
    languages: ['kotlin'],
    resolve: () => external(findExecutable('kotlin-language-server', [...toolDirs(), path.join(home, 'kotlin-language-server', 'bin'), path.join(home, 'scoop', 'shims')]), []),
    missing: 'Kotlin IntelliSense needs kotlin-language-server (brew install kotlin-language-server, or unzip it from github.com/fwcd/kotlin-language-server/releases and add its bin folder to PATH).'
  },
  {
    id: 'ruby',
    name: 'Ruby (ruby-lsp)',
    languages: ['ruby'],
    resolve: () => { const f = findExecutable('ruby-lsp', [...toolDirs(), path.join(home, '.gem', 'bin'), path.join(home, '.local', 'share', 'gem', 'ruby', '3.2.0', 'bin')]); const spec = external(f, []); return spec ? { ...spec, env: { PATH: toolPath() } } : null; },
    missing: 'Ruby IntelliSense needs ruby-lsp.',
    install: { label: 'Install ruby-lsp', command: 'gem install ruby-lsp', check: 'gem --version', checkHint: 'Install Ruby first: https://www.ruby-lang.org' }
  },
  {
    id: 'bash',
    name: 'Bash',
    languages: ['shell'],
    resolve: () => npmServer('bash-language-server', ['start']),
    missing: 'Shell script IntelliSense needs bash-language-server.',
    install: npmInstall('bash-language-server')
  },
  {
    id: 'yaml',
    name: 'YAML',
    languages: ['yaml'],
    resolve: () => npmServer('yaml-language-server', ['--stdio']),
    missing: 'YAML IntelliSense (schemas for GitHub Actions, Docker Compose, Kubernetes...) needs yaml-language-server.',
    install: npmInstall('yaml-language-server'),
    // schemas from schemastore.org by file name (docker-compose.yml, .github/workflows/*.yml, ...)
    settings: { yaml: { validate: true, hover: true, completion: true, format: { enable: true }, schemaStore: { enable: true, url: 'https://www.schemastore.org/api/json/catalog.json' }, keyOrdering: false } }
  },
  {
    id: 'dockerfile',
    name: 'Dockerfile',
    languages: ['dockerfile'],
    resolve: () => npmServer('docker-langserver', ['--stdio']),
    missing: 'Dockerfile IntelliSense needs the Dockerfile language server.',
    install: npmInstall('dockerfile-language-server-nodejs')
  },
  {
    id: 'lua',
    name: 'Lua',
    languages: ['lua'],
    resolve: () => external(findExecutable('lua-language-server', [...toolDirs(), path.join(home, 'lua-language-server', 'bin')]), []),
    missing: 'Lua IntelliSense needs lua-language-server (winget / scoop / brew install lua-language-server).'
  }
];

/**
 * Pick the server for a Monaco language id, applying user overrides from settings.lspServers:
 *   "lspServers": { "csharp": { "command": "C:\\tools\\csharp-ls.exe", "args": [] }, "python": false }
 */
function serverFor(languageId, overrides = {}) {
  const def = SERVERS.find((s) => s.languages.includes(languageId));
  if (!def) return null;
  const o = overrides[def.id];
  if (o === false) return { def, disabled: true };
  if (o && o.command) return { def, spec: external(o.command, o.args || []) };
  return { def, spec: def.resolve() };
}

module.exports = { SERVERS, serverFor, findExecutable, unpacked };
