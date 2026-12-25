// Nova IDE - AI coding agents: the command-line agents (Claude Code, OpenAI Codex, Gemini CLI, Qwen Code, GitHub Copilot
// CLI, OpenCode, Aider, Cursor CLI...) run in Nova's terminal, and agentic editors (Antigravity, Cursor, VS Code,
// Windsurf, Zed, Kiro) open the folder. "Connect to Nova" writes each agent's MCP configuration so it can use the IDE
// (build, tests, Error List, debugger) through Nova's MCP server.
'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');

const isWin = process.platform === 'win32';
const home = os.homedir();

// mcp: where the agent reads MCP servers — project file (shared with the team) or the user's own config
const AGENTS = [
  { id: 'claude', name: 'Claude Code', by: 'Anthropic', cmd: 'claude', install: 'npm install -g @anthropic-ai/claude-code', site: 'https://docs.claude.com/en/docs/claude-code', mcp: { file: '.mcp.json', format: 'claude' } },
  { id: 'codex', name: 'Codex CLI', by: 'OpenAI', cmd: 'codex', install: 'npm install -g @openai/codex', site: 'https://github.com/openai/codex', mcp: { user: '.codex/config.toml', format: 'codex' }, local: { args: ['--oss'], note: 'gpt-oss and other models through Ollama (codex --oss)' } },
  { id: 'gemini', name: 'Gemini CLI', by: 'Google', cmd: 'gemini', install: 'npm install -g @google/gemini-cli', site: 'https://github.com/google-gemini/gemini-cli', mcp: { file: '.gemini/settings.json', format: 'gemini' } },
  { id: 'qwen', name: 'Qwen Code', by: 'Alibaba', cmd: 'qwen', install: 'npm install -g @qwen-code/qwen-code', site: 'https://github.com/QwenLM/qwen-code', mcp: { file: '.qwen/settings.json', format: 'gemini' }, local: { env: (m) => ({ OPENAI_BASE_URL: m.baseUrl, OPENAI_API_KEY: 'local', OPENAI_MODEL: m.model }), note: 'any OpenAI-compatible local server (Ollama, LM Studio...)' } },
  { id: 'copilot', name: 'GitHub Copilot CLI', by: 'GitHub', cmd: 'copilot', install: 'npm install -g @github/copilot', site: 'https://github.com/github/copilot-cli', mcp: { user: '.copilot/mcp-config.json', format: 'copilot' } },
  { id: 'opencode', name: 'OpenCode', by: 'SST', cmd: 'opencode', install: 'npm install -g opencode-ai', site: 'https://opencode.ai', mcp: { file: 'opencode.json', format: 'opencode' } },
  { id: 'aider', name: 'Aider', by: 'aider.chat', cmd: 'aider', install: 'python -m pip install aider-install && aider-install', site: 'https://aider.chat', local: { args: (m) => ['--model', `ollama_chat/${m.model}`], env: (m) => ({ OLLAMA_API_BASE: m.baseUrl.replace(/\/v1\/?$/, '') }), note: 'an Ollama model' } },
  { id: 'cursor-agent', name: 'Cursor CLI', by: 'Cursor', cmd: 'cursor-agent', install: isWin ? 'Cursor CLI: see cursor.com/cli' : 'curl https://cursor.com/install -fsS | bash', site: 'https://cursor.com/cli', mcp: { file: '.cursor/mcp.json', format: 'cursor' } },
  { id: 'amp', name: 'Amp', by: 'Sourcegraph', cmd: 'amp', install: 'npm install -g @sourcegraph/amp', site: 'https://ampcode.com' },
  { id: 'goose', name: 'Goose', by: 'Block', cmd: 'goose', install: isWin ? 'see block.github.io/goose' : 'curl -fsSL https://github.com/block/goose/releases/download/stable/download_cli.sh | bash', site: 'https://block.github.io/goose' }
];
// editors with their own agents: "Open Folder in ..."
const EDITORS = [
  { id: 'antigravity', name: 'Google Antigravity', cmd: 'antigravity', win: ['Programs\\Antigravity\\Antigravity.exe'], mac: 'Antigravity', site: 'https://antigravity.google' },
  { id: 'cursor', name: 'Cursor', cmd: 'cursor', win: ['Programs\\cursor\\Cursor.exe'], mac: 'Cursor', site: 'https://cursor.com' },
  { id: 'code', name: 'Visual Studio Code (Copilot)', cmd: 'code', win: ['Programs\\Microsoft VS Code\\Code.exe'], mac: 'Visual Studio Code', site: 'https://code.visualstudio.com' },
  { id: 'windsurf', name: 'Windsurf', cmd: 'windsurf', win: ['Programs\\Windsurf\\Windsurf.exe'], mac: 'Windsurf', site: 'https://windsurf.com' },
  { id: 'kiro', name: 'Kiro', cmd: 'kiro', win: ['Programs\\Kiro\\Kiro.exe'], mac: 'Kiro', site: 'https://kiro.dev' },
  { id: 'zed', name: 'Zed', cmd: 'zed', win: ['Programs\\Zed\\Zed.exe'], mac: 'Zed', site: 'https://zed.dev' }
];

// npm / pip / bun install agents in folders an app started from the desktop may not have on PATH
function searchPath() {
  const extra = isWin
    ? [path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'), path.join(home, '.local', 'bin'), path.join(home, '.bun', 'bin'), path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Scripts')]
    : [path.join(home, '.npm-global', 'bin'), path.join(home, '.local', 'bin'), path.join(home, '.bun', 'bin'), path.join(home, '.volta', 'bin'), path.join(home, '.claude', 'local'), '/usr/local/bin', '/opt/homebrew/bin', path.join(home, '.cargo', 'bin')];
  // nvm: the newest node's bin
  try { const v = fs.readdirSync(path.join(home, '.nvm', 'versions', 'node')).sort().reverse()[0]; if (v) extra.push(path.join(home, '.nvm', 'versions', 'node', v, 'bin')); } catch { /* none */ }
  const cur = (process.env.PATH || '').split(path.delimiter);
  return [...cur, ...extra.filter((d) => !cur.includes(d))].join(path.delimiter);
}
function which(cmd, PATH = searchPath()) {
  const exts = isWin ? ['.cmd', '.exe', '.bat', '.ps1', ''] : [''];
  for (const d of PATH.split(path.delimiter)) {
    if (!d) continue;
    for (const e of exts) { const f = path.join(d, cmd + e); try { if (fs.statSync(f).isFile()) return f; } catch { /* next */ } }
  }
  return null;
}
const version = (file) => new Promise((resolve) => {
  const cmdShim = isWin && /\.(cmd|bat)$/i.test(file);
  execFile(cmdShim ? `"${file}"` : file, ['--version'], { timeout: 15000, windowsHide: true, shell: cmdShim, env: { ...process.env, PATH: searchPath(), NO_COLOR: '1', CI: '1' } }, (err, stdout, stderr) => {
    const t = `${stdout || ''}\n${stderr || ''}`.split(/\r?\n/).map((x) => x.trim()).find((x) => /\d+\.\d+/.test(x));
    resolve(t ? t.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 60) : (err ? null : 'installed'));
  });
});

async function detect() {
  const PATH = searchPath();
  const agents = await Promise.all(AGENTS.map(async (a) => {
    const file = which(a.cmd, PATH);
    return { ...a, local: a.local ? { note: a.local.note } : null, path: file, version: file ? await version(file) : null };
  }));
  const editors = EDITORS.map((e) => {
    let file = which(e.cmd, PATH);
    if (!file && isWin) file = (e.win || []).map((p) => path.join(process.env.LOCALAPPDATA || '', p)).find((p) => fs.existsSync(p)) || null;
    if (!file && process.platform === 'darwin' && fs.existsSync(`/Applications/${e.mac}.app`)) file = `/Applications/${e.mac}.app`;
    return { ...e, path: file };
  });
  return { agents, editors, PATH };
}

// the command line and environment that start an agent in Nova's terminal (local model: through Ollama / a local server)
function launch(id, opts = {}) {
  const a = AGENTS.find((x) => x.id === id);
  if (!a) return { error: `Unknown agent ${id}` };
  let args = [];
  let env = {};
  if (opts.local && a.local) {
    const m = { baseUrl: opts.baseUrl || 'http://localhost:11434/v1', model: opts.model || 'qwen2.5-coder' };
    args = typeof a.local.args === 'function' ? a.local.args(m) : (a.local.args || []);
    env = a.local.env ? a.local.env(m) : {};
  }
  if (opts.prompt) args = [...args, opts.prompt];
  const q = (s) => (/^[\w./:@=-]+$/.test(s) ? s : isWin ? `"${s.replace(/"/g, '""')}"` : `'${s.replace(/'/g, "'\\''")}'`);
  return { command: [a.cmd, ...args].map((x, i) => (i ? q(x) : x)).join(' '), env, name: a.name };
}

// ---------------- MCP configuration for each agent ----------------
async function readJson(f) { try { return JSON.parse(await fsp.readFile(f, 'utf8')); } catch { return {}; } }
async function writeJson(f, j) { await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f, `${JSON.stringify(j, null, 2)}\n`); }
async function connect(id, root, url) {
  const a = AGENTS.find((x) => x.id === id);
  if (!a || !a.mcp) return { error: `${a ? a.name : id} has no MCP configuration Nova can write` };
  const m = a.mcp;
  const file = m.file ? path.join(root, m.file) : path.join(home, m.user);
  if (m.file && !root) return { error: 'Open a folder first' };
  if (m.format === 'claude') { const j = await readJson(file); j.mcpServers = { ...(j.mcpServers || {}), nova: { type: 'http', url } }; await writeJson(file, j); }
  else if (m.format === 'gemini') { const j = await readJson(file); j.mcpServers = { ...(j.mcpServers || {}), nova: { httpUrl: url } }; await writeJson(file, j); }
  else if (m.format === 'cursor') { const j = await readJson(file); j.mcpServers = { ...(j.mcpServers || {}), nova: { url } }; await writeJson(file, j); }
  else if (m.format === 'copilot') { const j = await readJson(file); j.mcpServers = { ...(j.mcpServers || {}), nova: { type: 'http', url, tools: ['*'] } }; await writeJson(file, j); }
  else if (m.format === 'opencode') { const j = await readJson(file); if (!j.$schema) j.$schema = 'https://opencode.ai/config.json'; j.mcp = { ...(j.mcp || {}), nova: { type: 'remote', url, enabled: true } }; await writeJson(file, j); }
  else if (m.format === 'codex') {
    // ~/.codex/config.toml: replace our own [mcp_servers.nova] table, keep everything else
    let t = '';
    try { t = await fsp.readFile(file, 'utf8'); } catch { /* new */ }
    t = t.replace(/\n?\[mcp_servers\.nova\][^[]*/g, '').replace(/\s+$/, '');
    t = `${t ? `${t}\n\n` : ''}[mcp_servers.nova]\nurl = "${url}"\n`;
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, t);
  }
  return { ok: true, file, shared: !!m.file };
}

// open the folder in an agentic editor
function openIn(id, folder) {
  const e = EDITORS.find((x) => x.id === id);
  if (!e) return { error: `Unknown editor ${id}` };
  const found = which(e.cmd) || (isWin ? (e.win || []).map((p) => path.join(process.env.LOCALAPPDATA || '', p)).find((p) => fs.existsSync(p)) : null);
  try {
    if (!found && process.platform === 'darwin' && fs.existsSync(`/Applications/${e.mac}.app`)) spawn('open', ['-a', e.mac, folder], { detached: true, stdio: 'ignore' }).unref();
    else if (found) {
      const shim = isWin && /\.(cmd|bat)$/i.test(found);
      spawn(shim ? `"${found}"` : found, [shim ? `"${folder}"` : folder], { detached: true, stdio: 'ignore', shell: shim, env: { ...process.env, PATH: searchPath() } }).unref();
    } else return { error: `${e.name} is not installed (${e.site})` };
    return { ok: true };
  } catch (err) { return { error: err.message }; }
}

module.exports = {
  AGENTS, EDITORS, which, searchPath, launch, connect, detect,
  register({ ipcMain }) {
    ipcMain.handle('aiclis:detect', () => detect());
    ipcMain.handle('aiclis:launch', (_e, id, opts) => launch(id, opts));
    ipcMain.handle('aiclis:connect', (_e, id, root, url) => connect(id, root, url).catch((e) => ({ error: e.message })));
    ipcMain.handle('aiclis:openIn', (_e, id, folder) => openIn(id, folder));
  }
};
