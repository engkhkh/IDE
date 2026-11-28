// Nova IDE - AI agent mode and inline completions.
// Agent (the "Agent" switch in AI Chat): the model works on the task with tools — list / read / search files, edit
// them (in the editor, unsaved: you review, save or Ctrl+Z), build, run tests, read the Error List — turn by turn
// until it answers without a tool call (at most 25 steps). Every step is shown in the chat; ■ Stop ends it.
// Inline completions (Options > AI, or the ✨ in the status bar): grey text at the cursor, Tab accepts.
'use strict';

const AGX = { steps: 25, changed: new Map(), stop: false };
const agxAbs = (p) => (!p ? state.root : /^([A-Za-z]:[\\/]|\/)/.test(p) ? p : `${state.root}${sep()}${String(p).replace(/^\.[\\/]/, '').replace(/[\\/]/g, sep())}`);
const agxRel = (p) => (state.root && p && p.startsWith(state.root) ? p.slice(state.root.length + 1).replace(/\\/g, '/') : p);

const AGX_TOOLS = [
  { name: 'list_files', description: 'List the files of the folder (or of a sub folder), relative paths. Build output, .git and node_modules are left out.', inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Sub folder, relative to the open folder' } } } },
  { name: 'read_file', description: 'Read a file as it is in the editor (with unsaved changes), with line numbers. Big files: give start_line / end_line.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, start_line: { type: 'integer' }, end_line: { type: 'integer' } }, required: ['path'] } },
  { name: 'search', description: 'Search the folder\'s text files for a text (or a regular expression). Returns file:line: text.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, regex: { type: 'boolean' }, file_types: { type: 'string', description: 'e.g. *.cs; *.json' } }, required: ['query'] } },
  { name: 'edit_file', description: 'Replace old_text with new_text in a file (old_text must appear exactly once; include enough lines to make it unique). With old_text empty, creates the file with new_text (it must not exist). The change goes into the editor, unsaved.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' } }, required: ['path', 'old_text', 'new_text'] } },
  { name: 'build', description: 'Save all files and build the solution / project. Returns success and the compiler errors.', inputSchema: { type: 'object', properties: {} } },
  { name: 'run_tests', description: 'Save all files and run the tests (optionally those whose name contains filter). Returns passed / failed with messages.', inputSchema: { type: 'object', properties: { filter: { type: 'string' } } } },
  { name: 'get_diagnostics', description: 'The Error List (build errors, warnings, IntelliSense problems), optionally for one file.', inputSchema: { type: 'object', properties: { path: { type: 'string' } } } }
];

async function agxText(path) { const t = findTab(path); return t ? t.model.getValue() : api.readFile(path); }
const AGX_RUN = {
  async list_files({ path }) {
    const dir = agxAbs(path);
    const files = (await api.ws.listFiles(dir)).filter((f) => !/[\\/](bin|obj|node_modules|\.git|\.vs)[\\/]/.test(f));
    return files.slice(0, 1500).map(agxRel).join('\n') + (files.length > 1500 ? `\n... ${files.length - 1500} more` : '');
  },
  async read_file({ path, start_line, end_line }) {
    const lines = (await agxText(agxAbs(path))).split(/\r?\n/);
    const from = Math.max(1, start_line || 1), to = Math.min(lines.length, end_line || (lines.length > 800 && !start_line ? 800 : lines.length));
    return `${agxRel(agxAbs(path))} (lines ${from}-${to} of ${lines.length})\n${lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(5)}  ${l}`).join('\n')}`;
  },
  async search({ query, regex, file_types }) {
    const r = await api.searchInFiles(state.root, query, { regex: !!regex, include: file_types || '', limit: 200 });
    if (r && r.error) throw new Error(r.error);
    return r.length ? r.map((x) => `${agxRel(x.file)}:${x.line}: ${x.text}`).join('\n') : 'No matches';
  },
  async edit_file({ path, old_text, new_text }) {
    const p = agxAbs(path);
    let tab = findTab(p);
    if (!old_text) {
      if (tab || (await api.ws.stat(p)).exists) throw new Error(`${agxRel(p)} already exists: give old_text to change it`);
      await api.writeFile(p, '');
      await openFile(p);
      tab = findTab(p);
      tab.model.pushEditOperations([], [{ range: tab.model.getFullModelRange(), text: new_text }], () => null);
      AGX.changed.set(p, 'created');
      return `Created ${agxRel(p)} (${new_text.split('\n').length} lines, not saved yet)`;
    }
    if (!tab) { await openFile(p); tab = findTab(p); }
    const m = tab.model;
    const text = m.getValue();
    // models keep \n or \r\n: match the agent's \n text either way
    const eol = m.getEOL();
    const old = eol === '\r\n' ? old_text.replace(/\r?\n/g, '\r\n') : old_text;
    const first = text.indexOf(old);
    if (first < 0) throw new Error(`old_text was not found in ${agxRel(p)}: read the file again and copy the text exactly`);
    if (text.indexOf(old, first + 1) >= 0) throw new Error(`old_text appears more than once in ${agxRel(p)}: include more lines`);
    const start = m.getPositionAt(first), end = m.getPositionAt(first + old.length);
    m.pushStackElement();
    m.pushEditOperations([], [{ range: new monacoRef.Range(start.lineNumber, start.column, end.lineNumber, end.column), text: eol === '\r\n' ? new_text.replace(/\r?\n/g, '\r\n') : new_text }], () => null);
    m.pushStackElement();
    if (!AGX.changed.has(p)) AGX.changed.set(p, 'changed');
    return `Edited ${agxRel(p)} at line ${start.lineNumber} (not saved yet)`;
  },
  async build() { await saveAll(); return AG_TOOLS.build({}); },
  async run_tests({ filter }) { await saveAll(); return AG_TOOLS.run_tests({ filter }); },
  async get_diagnostics({ path }) { return AG_TOOLS.get_diagnostics({ path }); }
};

function agxStep(el, name, input, result, isError) {
  const d = document.createElement('details');
  d.className = `agx-step${isError ? ' agx-err' : ''}`;
  const arg = input.path || input.query || input.filter || '';
  d.innerHTML = '<summary></summary><pre></pre>';
  d.querySelector('summary').textContent = `${{ list_files: '📂', read_file: '📄', search: '🔎', edit_file: '✏️', build: '🔨', run_tests: '🧪', get_diagnostics: '⚠️' }[name] || '🔧'} ${name.replace(/_/g, ' ')}${arg ? ` ${arg}` : ''}${isError ? ' — failed' : ''}`;
  d.querySelector('pre').textContent = String(result).slice(0, 4000);
  el.appendChild(d);
  $('#aiMessages').scrollTop = $('#aiMessages').scrollHeight;
}
const agxSystem = () => `${aiSystem()}
You are in agent mode: do the user's task in their code with the tools, step by step. Read files before you edit them; make small, exact edits with edit_file; build (and run the tests when there are any) to check your work, and fix what fails. Edits stay unsaved in the editor until build/run_tests saves them. When the task is done, answer with a short summary of what you changed — without a tool call.
Paths are relative to the open folder: ${state.root || '(no folder)'}.`;

async function agxRun(task) {
  if (!state.root) { aiAddMessage('assistant', '').el.textContent = 'Agent mode works on a folder: open one first.'; return; }
  const user = aiAddMessage('user', task);
  user.shown = `🤖 ${task}`;
  aiRenderMessage(user);
  const box = aiAddMessage('assistant', '');
  box.el.classList.add('agx-box');
  box.el.innerHTML = '';
  const id = ++AI.seq;
  AI.busy = { id, reply: box, agent: true };
  AGX.stop = false;
  AGX.changed = new Map();
  aiButtons();
  const ctx = aiContext();
  const messages = [{ role: 'user', content: ctx ? `${task}\n\n${ctx}` : task }];
  let final = '';
  let error = null;
  for (let stepNo = 0; stepNo < AGX.steps && !AGX.stop; stepNo++) {
    const r = await api.ai.turn(id, { system: agxSystem(), messages, tools: AGX_TOOLS });
    if (r.stopped || AGX.stop) { error = '(stopped)'; break; }
    if (r.error) { error = r.error; break; }
    messages.push({ role: 'assistant', content: r.text || '', toolCalls: r.toolCalls });
    if (r.text && r.toolCalls.length) { const p = document.createElement('div'); p.className = 'agx-say'; p.innerHTML = mdRender(r.text); box.el.appendChild(p); }
    if (!r.toolCalls.length) { final = r.text || ''; break; }
    const results = [];
    for (const call of r.toolCalls) {
      let content, isError = false;
      try {
        const fn = AGX_RUN[call.name];
        if (!fn) throw new Error(`Unknown tool ${call.name}`);
        const out = await fn(call.input || {});
        content = typeof out === 'string' ? out : JSON.stringify(out, null, 2);
      } catch (e) { content = `Error: ${e.message}`; isError = true; }
      agxStep(box.el, call.name, call.input || {}, content, isError);
      results.push({ id: call.id, name: call.name, content: content.slice(0, 30000), isError });
    }
    messages.push({ role: 'tool', results });
    if (stepNo === AGX.steps - 1) error = `Stopped after ${AGX.steps} steps`;
  }
  const end = document.createElement('div');
  end.className = 'agx-final';
  end.innerHTML = mdRender(final || '');
  if (error) { const e = document.createElement('div'); e.className = 'ai-error'; e.textContent = error; end.appendChild(e); }
  if (AGX.changed.size) {
    const files = document.createElement('div');
    files.className = 'agx-files';
    files.innerHTML = '<b>Changed files</b> ';
    for (const [p, kind] of AGX.changed) { const a = document.createElement('a'); a.textContent = `${agxRel(p)}${kind === 'created' ? ' (new)' : ''}`; a.onclick = () => openFile(p); files.appendChild(a); }
    const save = document.createElement('button');
    save.textContent = 'Save All';
    save.onclick = () => saveAll().then(() => status('Saved'));
    files.appendChild(save);
    end.appendChild(files);
  }
  box.el.appendChild(end);
  AI.messages.push({ role: 'user', content: task }, { role: 'assistant', content: final || error || '' });
  AI.busy = null;
  aiButtons();
  $('#aiMessages').scrollTop = $('#aiMessages').scrollHeight;
  bus.emit('aiAgentDone', { final, error, changed: [...AGX.changed.keys()] });
  return { final, error };
}

// ---------------- inline completions ----------------
const AIC = { timer: null, seq: 0, last: null };
function aicPrompt(model, pos) {
  const full = model.getValue();
  const off = model.getOffsetAt(pos);
  const prefix = full.slice(Math.max(0, off - 3000), off), suffix = full.slice(off, off + 1000);
  const tab = state.tabs.find((t) => t.model === model);
  return {
    system: 'You complete code at the cursor. Answer with ONLY the text to insert at <CURSOR> — no explanations, no code fences, nothing that repeats the code before or after the cursor. Prefer finishing the current line or the current statement; at most 12 lines. If nothing fits, answer with nothing.',
    messages: [{ role: 'user', content: `File: ${tab ? baseName(tab.path) : 'untitled'} (${model.getLanguageId()})\n<CODE>${prefix}<CURSOR>${suffix}</CODE>` }],
    maxTokens: 256, model: state.settings.aiInlineModel || undefined
  };
}
function aicClean(text, model, pos) {
  let t = String(text || '').replace(/^```[\w+-]*\n?/, '').replace(/\n?```\s*$/, '');
  if (!t.trim()) return '';
  // drop what is already after the cursor on this line (models like to repeat it)
  const rest = model.getLineContent(pos.lineNumber).slice(pos.column - 1);
  if (rest.trim() && t.endsWith(rest.trim())) t = t.slice(0, t.length - rest.trim().length);
  return t.replace(/\s+$/, (m) => (m.includes('\n') ? '' : m));
}
function aicRegister() {
  monacoRef.languages.registerInlineCompletionsProvider({ pattern: '**' }, {
    async provideInlineCompletions(model, pos, context, token) {
      if (!state.settings.aiInlineCompletions || !state.tabs.some((t) => t.model === model)) return { items: [] };
      const seq = ++AIC.seq;
      // wait for a pause in the typing (Alt+\ asks at once)
      if (context.triggerKind !== monacoRef.languages.InlineCompletionTriggerKind.Explicit) await new Promise((r) => setTimeout(r, 350));
      if (token.isCancellationRequested || seq !== AIC.seq) return { items: [] };
      const r = await api.ai.turn(null, aicPrompt(model, pos));
      if (token.isCancellationRequested || r.error || !r.text) { if (r.error) status(`AI completion: ${r.error}`); return { items: [] }; }
      const text = aicClean(r.text, model, pos);
      AIC.last = text;
      return text ? { items: [{ insertText: text, range: new monacoRef.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column) }] } : { items: [] };
    },
    freeInlineCompletions() {}, disposeInlineCompletions() {}
  });
}
function aicStatus() { $('#stAiComplete').classList.toggle('off', !state.settings.aiInlineCompletions); $('#stAiComplete').title = `AI inline completions ${state.settings.aiInlineCompletions ? 'on' : 'off'} (click to switch; Alt+\\ asks now)`; }

Object.assign(commands, {
  aiAgent: () => { aiShow(); $('#aiAgentMode').checked = true; $('#aiAgentMode').dispatchEvent(new Event('change')); },
  toggleAiCompletions: () => updateSetting({ aiInlineCompletions: !state.settings.aiInlineCompletions }),
  aiCompleteNow: () => editor.trigger('ai', 'editor.action.inlineSuggest.trigger', {})
});
// Send in agent mode runs the agent
const agxSend = aiSend;
aiSend = function (prompt, shown) { // eslint-disable-line no-func-assign
  if ($('#aiAgentMode').checked && !shown) { const t = (prompt || '').trim(); if (t && !AI.busy) return agxRun(t); return; }
  return agxSend(prompt, shown);
};
bus.on('ready', () => {
  aicRegister();
  aicStatus();
  $('#stAiComplete').onclick = () => commands.toggleAiCompletions();
  $('#aiStop').addEventListener('click', () => { if (AI.busy && AI.busy.agent) AGX.stop = true; });
  editor.addCommand(monacoRef.KeyMod.Alt | monacoRef.KeyCode.Backslash, () => commands.aiCompleteNow());
  $('#aiAgentMode').onchange = (e) => { $('#aiInput').placeholder = e.target.checked ? 'Give the agent a task, e.g. "add a Subtract method and a test for it" (Enter starts)' : 'Ask about your code (Enter sends, Shift+Enter new line)'; };
});
bus.on('settings', () => { if ($('#stAiComplete')) aicStatus(); });
