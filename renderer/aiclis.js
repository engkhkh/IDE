// Nova IDE - AI Coding Agents (Tools ▸ AI ▸ Coding Agents): Claude Code, Codex, Gemini CLI, Qwen Code, Copilot CLI,
// OpenCode, Aider, Cursor CLI, Amp, Goose run in Nova's terminal in the project folder — also with a local model where
// the agent supports one — and can use the IDE through Nova's MCP server ("Connect to Nova"). Agentic editors
// (Antigravity, Cursor, VS Code, Windsurf, Kiro, Zed) open the folder. "Send to AI Agent" mentions the file / selection.
'use strict';

const AGT = { info: null, last: null, terms: new Map() };

async function agtDetect() { AGT.info = await api.aiclis.detect(); return AGT.info; }
// the local model to give an agent: the AI settings when they name a local server, else Ollama
async function agtLocalModel() {
  const s = await api.ai.status();
  if (s.local) return { baseUrl: s.baseUrl, model: s.model || ((await api.ai.models(s.provider, s.baseUrl)).models || [])[0]?.id || '' };
  const m = await api.ai.models('ollama', 'http://localhost:11434/v1').catch(() => ({}));
  return { baseUrl: 'http://localhost:11434/v1', model: (m.models && m.models[0] && m.models[0].id) || 'qwen2.5-coder' };
}
async function agtStart(id, { local = false, prompt } = {}) {
  if (!state.root) { status('Open a folder first: the agent works in the project folder'); return null; }
  const opts = { prompt };
  if (local) Object.assign(opts, { local: true }, await agtLocalModel());
  const l = await api.aiclis.launch(id, opts);
  if (l.error) { status(l.error); return null; }
  const t = await newTerminal(state.root, { env: { ...l.env, NOVA_MCP_URL: typeof agUrl === 'function' ? agUrl() : '' }, agentPath: true, title: `${l.name}${local ? ' (local)' : ''}` });
  if (!t) return null;
  renderTermSelect();
  AGT.terms.set(t.id, id);
  AGT.last = t;
  // the shell's prompt first, then the agent
  setTimeout(() => api.term.write(t.id, `${l.command}\r`), 400);
  status(`${l.name} started in the terminal${local ? ` with ${opts.model}` : ''}`);
  return { terminal: t.id, command: l.command };
}
async function agtInstall(a) {
  const t = await newTerminal(state.root || undefined, { agentPath: true, title: `Install ${a.name}` });
  if (!t) return null;
  renderTermSelect();
  setTimeout(() => api.term.write(t.id, `${a.install}\r`), 400);
  status(`Installing ${a.name}: see the terminal, then ⟳ Refresh`);
  return t.id;
}
async function agtConnect(id) {
  if (!state.root) { status('Open a folder first'); return { error: 'no folder' }; }
  if (!state.settings.mcpServer) {
    await updateSetting({ mcpServer: true });
    for (let i = 0; i < 40 && !(AG.status && AG.status.running); i++) await new Promise((r) => setTimeout(r, 100));
  }
  const r = await api.aiclis.connect(id, state.root, agUrl());
  status(r.error ? r.error : `${(AGT.info.agents.find((a) => a.id === id) || {}).name} can use Nova: ${r.file}${r.shared ? ' (commit it to share with the team)' : ''}`);
  return r;
}
// the active file (and selection) as a mention in the agent's terminal: "@src/app.js (lines 10-20) "
async function agtSend() {
  const a = state.active;
  if (!a) return status('Open a file first');
  let t = AGT.last && terminals.includes(AGT.last) && !AGT.last.exited ? AGT.last : null;
  if (!t) { status('Start an AI agent first (Tools ▸ AI ▸ Coding Agents)'); agtWindow(); return null; }
  const rel = state.root && a.path.startsWith(state.root) ? a.path.slice(state.root.length + 1).replace(/\\/g, '/') : a.path;
  const sel = editor.getSelection();
  const text = `@${rel}${sel && !sel.isEmpty() ? ` (lines ${sel.startLineNumber}-${sel.endLineNumber})` : ''} `;
  api.term.write(t.id, text);
  revealTerminalPanel();
  selectTerminal(t);
  t.term.focus();
  return text;
}

function agtWindow() {
  const body = h('div', { class: 'agt-body' }, h('div', { class: 'dlg-desc' }, 'Looking for agents...'));
  const draw = async () => {
    const info = await agtDetect();
    body.innerHTML = '';
    const mcpOn = !!state.settings.mcpServer;
    body.appendChild(h('div', { class: 'dlg-desc' }, `Agents run in the terminal in ${state.root || '(open a folder first)'}. "Connect to Nova" lets an agent build, run tests, read the Error List and debug through Nova (MCP server ${mcpOn ? `on at ${agUrl()}` : 'off: connecting turns it on'}).`));
    const tbl = h('table', { class: 'var-table agt-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Agent'), h('th', {}, 'Installed'), h('th', {}, ''))));
    const tb = h('tbody');
    for (const a of info.agents) {
      const acts = h('td', { class: 'agt-acts' });
      if (a.path) {
        const st = h('button', { class: 'primary', title: `Run ${a.cmd} in the terminal` }, '▶ Start');
        st.onclick = () => agtStart(a.id);
        acts.appendChild(st);
        if (a.local) { const lb = h('button', { title: `Use ${a.local.note}` }, '▶ Local model'); lb.onclick = () => agtStart(a.id, { local: true }); acts.appendChild(lb); }
        if (a.mcp) { const cb = h('button', { title: a.mcp.file ? `Writes ${a.mcp.file} in the folder` : `Adds Nova to ~/${a.mcp.user}` }, '🔌 Connect to Nova'); cb.onclick = async () => { await agtConnect(a.id); }; acts.appendChild(cb); }
      } else {
        const ib = h('button', { title: a.install }, '⤓ Install');
        ib.onclick = () => agtInstall(a);
        acts.appendChild(ib);
      }
      const site = h('a', { href: '#', class: 'agt-site', title: a.site }, '↗');
      site.onclick = (e) => { e.preventDefault(); api.openExternal(a.site); };
      acts.appendChild(site);
      tb.appendChild(h('tr', { 'data-agent': a.id }, h('td', {}, h('b', {}, a.name), h('span', { class: 'dlg-desc' }, ` · ${a.by}`)), h('td', { class: a.path ? 'agt-yes' : 'agt-no' }, a.path ? `✓ ${a.version || 'installed'}` : `✗ ${a.install}`), acts));
    }
    tbl.appendChild(tb);
    body.appendChild(tbl);
    body.appendChild(h('div', { class: 'and-sec' }, 'Open this folder in an agentic editor'));
    const row = h('div', { class: 'agt-editors' });
    for (const e of info.editors) {
      const b = h('button', { 'data-editor': e.id, title: e.path || `Not installed: ${e.site}` }, `${e.path ? '' : '✗ '}${e.name}`);
      b.disabled = !e.path || !state.root;
      b.onclick = async () => { const r = await api.aiclis.openIn(e.id, state.root); status(r.error || `Opened ${state.root} in ${e.name}`); };
      row.appendChild(b);
    }
    body.appendChild(row);
    body.appendChild(h('div', { class: 'dlg-desc' }, 'Tip: Tools ▸ AI ▸ Send File / Selection to AI Agent types "@file (lines a-b)" into the agent\'s terminal. Local models for Nova\'s own AI Chat: AI Chat ▸ ⚙ ▸ 🔍 Detect local AI.'));
  };
  draw();
  return makeDialog({ title: 'AI Coding Agents', cls: 'dlg-wide agt-dlg', body, buttons: [{ label: '⟳ Refresh', onClick: () => draw() }, 'spacer', { label: 'Close', primary: true, onClick: (close) => close() }] });
}

Object.assign(commands, {
  aiCodingAgents: () => agtWindow(),
  aiSendToAgent: () => agtSend(),
  aiStartClaudeCode: () => agtStart('claude'),
  aiStartCodex: () => agtStart('codex'),
  aiStartGemini: () => agtStart('gemini')
});
