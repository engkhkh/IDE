// Nova IDE - user settings stored as JSON in the app's userData folder
const path = require('path');
const fs = require('fs/promises');

const DEFAULTS = {
  theme: 'dark',
  fontSize: 14,
  fontFamily: 'Cascadia Mono, Consolas, monospace',
  tabSize: 4,
  insertSpaces: true,
  wordWrap: 'off',
  minimap: true,
  lineNumbers: 'on',
  renderWhitespace: 'selection',
  autoSave: 'off',          // off | afterDelay | onFocusChange
  autoSaveDelay: 1000,
  formatOnSave: false,
  editorConfig: true,       // follow .editorconfig files (indent, line endings, trailing whitespace, final newline)
  aiProvider: 'anthropic',  // AI Chat: anthropic | openai (OpenAI-compatible) | ollama
  aiModel: '',              // empty: the provider's default
  aiBaseUrl: '',
  aiInlineCompletions: false, // grey AI suggestions while typing (Tab accepts)
  aiInlineModel: '',        // empty: the chat model
  aiNextEdit: false,        // AI next-edit suggestions after you change code (Tab goes there, Tab applies)
  aiNextEditFiles: true,    // …also in other files that use the changed names
  azureDeployPollMs: 2000,
  containerKeepRunning: false, // keep the development container after debugging (faster next start, like Visual Studio)  // how often Publish asks Azure how a zip deployment is going
  aiAgentMcp: true,         // agent mode also uses the tools of the MCP servers in .mcp.json / aiMcpServers
  aiMcpServers: {},         // your own MCP servers: { "name": { "command": "npx", "args": [...] } | { "type": "http", "url": "..." } }
  aiMcpConfirm: 'writes',   // ask before an MCP tool runs: always | writes (tools not marked read-only) | never
  nodeHeapAgent: true,      // Node programs Nova starts get the heap snapshot agent (Diagnostic Tools)
  dockerPath: 'docker',     // Containers window: the docker CLI (or podman)
  syncGistId: '',           // Settings Sync: the secret gist that holds the settings
  syncGithubHost: 'github.com',
  debugInlineValues: true,  // show locals' values at the end of the lines while paused
  gitSignCommits: false,    // git commit -S
  gitSigningFormat: 'ssh',  // ssh | openpgp | x509
  gitSigningKey: '',        // ssh: path of the public key; openpgp: key id; empty: git's own user.signingkey
  ilspyPath: 'ilspycmd',    // decompiler (dotnet tool install -g ilspycmd)
  efCommand: 'dotnet ef',   // EF Core tools (dotnet tool install -g dotnet-ef)
  openVsxUrl: 'https://open-vsx.org',
  workspaceTrust: true,     // Restricted Mode for folders you haven't trusted
  localHistory: true,       // keep a copy of every save for 5 days
  vimMode: false,
  mcpServer: false,         // MCP server for coding agents (Claude Code, Codex...)
  mcpPort: 7811,
  spellCheck: true,         // spelling in comments, strings and text files
  inlayHints: false,        // inline parameter name / type hints from the language server (VS: off until Alt+F1)
  taskListTokens: 'TODO, HACK, UNDONE, FIXME', // comment tokens listed in the Task List
  terminalShell: '',        // empty = auto (PowerShell on Windows)
  terminalFontSize: 13,
  explorerAutoRefresh: true,
  reloadChangedFiles: true,
  intellisense: true,       // language servers on/off
  lspServers: {},           // per-server overrides, e.g. { "csharp": { "command": "C:\\tools\\csharp-ls.exe", "args": [] }, "python": false }
  showIntelliSenseErrors: true, // list IntelliSense errors in the Error List (like VS "Build + IntelliSense")
  pythonPath: '',           // python.exe used for running/debugging Python (empty = auto-detect)
  debuggers: {},            // custom debugger paths, e.g. { "netcoredbg": "C:\\tools\\netcoredbg\\netcoredbg.exe" }
  breakOnUncaughtExceptions: true,
  diagShowOnDebug: true,    // open Diagnostic Tools when debugging starts (like Visual Studio)
  breakOnAsyncUserUnhandled: false, // .NET: break when an exception leaves an async method into its Task (VS doesn't)
  hotReloadBrowser: true,   // Hot Reload of a web app opens the browser (dotnet watch launchBrowser)
  nugetSource: 'https://api.nuget.org/v3/index.json', // package source used by Manage NuGet Packages (v3 feed)
  nugetPrerelease: false,
  updateUrl: '',            // where updates are published: a folder URL with latest.yml (electron-builder "generic")
  updateGithub: '',         // or "owner/repo" for GitHub Releases
  checkUpdatesOnStartup: true,
  gitInlineBlame: true,
  githubApiUrl: '',         // empty = api.github.com (or https://<host>/api/v3 for GitHub Enterprise)
  azureDevOpsUrl: '',       // empty = https://dev.azure.com (set it for Azure DevOps Server)     // show author + commit of the cursor line at the end of the line
  disabledExtensions: []
};

let file;
let cache = null;

async function read() {
  if (cache) return cache;
  try { cache = { ...DEFAULTS, ...JSON.parse(await fs.readFile(file, 'utf8')) }; }
  catch { cache = { ...DEFAULTS }; }
  return cache;
}

async function write(next) {
  cache = { ...DEFAULTS, ...next };
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(cache, null, 2), 'utf8');
  return cache;
}

module.exports = {
  DEFAULTS,
  read,
  write,
  register({ ipcMain, send, broadcast, app }) {
    file = path.join(app.getPath('userData'), 'settings.json');
    ipcMain.handle('settings:get', () => read());
    ipcMain.handle('settings:defaults', () => ({ ...DEFAULTS }));
    ipcMain.handle('settings:set', async (_e, next) => {
      const s = await write(next);
      (broadcast || send)('settings:changed', s); // every window
      return s;
    });
    ipcMain.handle('settings:path', () => file);
  }
};
