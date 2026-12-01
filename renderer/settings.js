// Nova IDE - settings: apply to the UI/editor + Tools > Options dialog
'use strict';

const SETTINGS_SCHEMA = [
  { group: 'Environment' },
  { key: 'theme', label: 'Color theme (Tools > Color Themes for more)', type: 'select', options: [['dark', 'Dark'], ['light', 'Light'], ['hc-dark', 'High Contrast Dark'], ['hc-light', 'High Contrast Light']] },
  { group: 'Text Editor' },
  { key: 'fontFamily', label: 'Font family', type: 'text' },
  { key: 'fontSize', label: 'Font size', type: 'number', min: 8, max: 40 },
  { key: 'tabSize', label: 'Tab size', type: 'number', min: 1, max: 8 },
  { key: 'insertSpaces', label: 'Insert spaces instead of tabs', type: 'bool' },
  { key: 'wordWrap', label: 'Word wrap', type: 'select', options: [['off', 'Off'], ['on', 'On'], ['bounded', 'Bounded']] },
  { key: 'lineNumbers', label: 'Line numbers', type: 'select', options: [['on', 'On'], ['relative', 'Relative'], ['off', 'Off']] },
  { key: 'minimap', label: 'Show minimap', type: 'bool' },
  { key: 'renderWhitespace', label: 'Render whitespace', type: 'select', options: [['none', 'None'], ['selection', 'Selection'], ['all', 'All']] },
  { key: 'formatOnSave', label: 'Format document on save', type: 'bool' },
  { key: 'dockerPath', label: 'Containers: docker command (docker, podman, or a full path)', type: 'text', placeholder: 'docker' },
  { key: 'debugInlineValues', label: 'Debugging: show values at the end of the lines while paused', type: 'bool' },
  { key: 'aiInlineCompletions', label: 'AI: inline completions while typing (Tab accepts; uses your AI Chat provider)', type: 'bool' },
  { key: 'aiInlineModel', label: 'AI: model for inline completions (empty: the chat model; a small fast one is best)', type: 'text' },
  { key: 'aiNextEdit', label: 'AI: next-edit suggestions after you change code (Tab goes there, Tab applies, Esc dismisses)', type: 'bool' },
  { key: 'aiNextEditFiles', label: 'AI: next-edit suggestions may also be in other files that use the changed names', type: 'bool' },
  { key: 'aiAgentMcp', label: 'AI: agent mode uses the tools of MCP servers (.mcp.json, your aiMcpServers)', type: 'bool' },
  { key: 'aiMcpConfirm', label: 'AI: ask before the agent runs an MCP tool', type: 'select', options: [['writes', 'Unless the tool is read-only'], ['always', 'Always'], ['never', 'Never']] },
  { key: 'nodeHeapAgent', label: 'Diagnostic Tools: heap snapshots of Node programs (adds a small agent through NODE_OPTIONS)', type: 'bool' },
  { key: 'gitSignCommits', label: 'Git: sign commits', type: 'bool' },
  { key: 'gitSigningFormat', label: 'Git: signing key type', type: 'select', options: [['ssh', 'SSH key'], ['openpgp', 'GPG (OpenPGP)'], ['x509', 'X.509 (gpgsm)']] },
  { key: 'gitSigningKey', label: 'Git: signing key (SSH: path of the .pub file; GPG: key id; empty: git config user.signingkey)', type: 'text' },
  { key: 'ilspyPath', label: 'Decompiler command (ilspycmd)', type: 'text', placeholder: 'ilspycmd' },
  { key: 'efCommand', label: 'EF Core tools command', type: 'text', placeholder: 'dotnet ef' },
  { key: 'openVsxUrl', label: 'Open VSX address (color themes)', type: 'text', placeholder: 'https://open-vsx.org' },
  { key: 'vimMode', label: 'Vim mode (normal / insert / visual, :w)', type: 'bool' },
  { key: 'localHistory', label: 'Local History: keep every save for 5 days', type: 'bool' },
  { key: 'workspaceTrust', label: 'Workspace Trust: ask before running code of a new folder', type: 'bool' },
  { key: 'mcpServer', label: 'Agents: MCP server for Claude Code, Codex... (127.0.0.1 only)', type: 'bool' },
  { key: 'mcpPort', label: 'Agents: MCP server port', type: 'number' },
  { key: 'spellCheck', label: 'Check spelling in comments, strings and text files', type: 'bool' },
  { key: 'editorConfig', label: 'Follow .editorconfig files (indentation, line endings, whitespace)', type: 'bool' },
  { key: 'taskListTokens', label: 'Task List comment tokens', type: 'text', placeholder: 'TODO, HACK, UNDONE, FIXME' },
  { group: 'IntelliSense' },
  { key: 'intellisense', label: 'Enable IntelliSense (language servers)', type: 'bool' },
  { key: 'showIntelliSenseErrors', label: 'Show IntelliSense errors in the Error List', type: 'bool' },
  { key: 'inlayHints', label: 'Show inline hints (parameter names, types) — Alt+F1 toggles', type: 'bool' },
  { group: 'Files' },
  { key: 'autoSave', label: 'Auto save', type: 'select', options: [['off', 'Off'], ['afterDelay', 'After delay'], ['onFocusChange', 'When editor loses focus']] },
  { key: 'autoSaveDelay', label: 'Auto save delay (ms)', type: 'number', min: 200, max: 60000 },
  { key: 'explorerAutoRefresh', label: 'Refresh Solution Explorer when files change on disk', type: 'bool' },
  { key: 'reloadChangedFiles', label: 'Reload open files changed outside the IDE (if unmodified)', type: 'bool' },
  { group: 'Debugging' },
  { key: 'diagShowOnDebug', label: 'Show Diagnostic Tools when debugging starts', type: 'bool' },
  { key: 'hotReloadBrowser', label: 'Open the browser for web apps (launchSettings.json launchBrowser)', type: 'bool' },
  { key: 'breakOnAsyncUserUnhandled', label: '.NET: break on exceptions an async method passes to its Task (Visual Studio does not)', type: 'bool' },
  { group: 'Git' },
  { key: 'gitInlineBlame', label: 'Show who last changed the current line (inline blame)', type: 'bool' },
  { group: 'Terminal' },
  { key: 'terminalShell', label: 'Shell (empty = PowerShell)', type: 'text', placeholder: 'e.g. cmd.exe, pwsh.exe, C:\\Program Files\\Git\\bin\\bash.exe' },
  { key: 'terminalFontSize', label: 'Terminal font size', type: 'number', min: 8, max: 32 }
];

function editorOptionsFrom(s) {
  return {
    fontSize: s.fontSize, fontFamily: s.fontFamily, wordWrap: s.wordWrap,
    lineNumbers: s.lineNumbers, minimap: { enabled: !!s.minimap }, renderWhitespace: s.renderWhitespace
  };
}

function applySettings(s) {
  state.settings = s;
  state.theme = s.theme;
  state.fontSize = s.fontSize;
  document.body.className = `theme-${s.theme === 'light' ? 'light' : 'dark'}`;
  if (monacoRef) monacoRef.editor.setTheme(s.theme === 'light' ? 'vs' : 'vs-dark');
  if (editor) editor.updateOptions(editorOptionsFrom(s));
  for (const t of state.tabs) t.model.updateOptions({ tabSize: s.tabSize, insertSpaces: s.insertSpaces });
  setupAutoSave(s);
  bus.emit('settings', s);
}

async function updateSetting(patch) {
  const next = await api.settings.set({ ...state.settings, ...patch });
  applySettings(next);
  return next;
}
api.on('settings:changed', (s) => applySettings(s));

// New tabs pick up tab size / spaces
bus.on('tabOpened', (tab) => tab.model.updateOptions({ tabSize: state.settings.tabSize, insertSpaces: state.settings.insertSpaces }));

// ---------- Auto save ----------
let autoSaveTimer = null;
let autoSaveSub = null;
let blurSub = null;
function setupAutoSave(s) {
  if (autoSaveSub) { autoSaveSub.dispose(); autoSaveSub = null; }
  if (blurSub) { blurSub.dispose(); blurSub = null; }
  if (!editor) return;
  if (s.autoSave === 'afterDelay') {
    autoSaveSub = editor.onDidChangeModelContent(() => {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = setTimeout(() => { if (state.active && isDirty(state.active)) saveTab(state.active); }, s.autoSaveDelay || 1000);
    });
  } else if (s.autoSave === 'onFocusChange') {
    blurSub = editor.onDidBlurEditorWidget(() => { if (state.active && isDirty(state.active)) saveTab(state.active); });
  }
}

// ---------- Options dialog ----------
async function openSettingsDialog() {
  const dlg = $('#settingsDlg');
  const form = $('#settingsForm');
  const current = { ...state.settings };
  form.innerHTML = '';
  for (const f of SETTINGS_SCHEMA) {
    if (f.group) { const h = document.createElement('div'); h.className = 'settings-group'; h.textContent = f.group; form.appendChild(h); continue; }
    const row = document.createElement('label');
    row.className = 'settings-row';
    const lab = document.createElement('span');
    lab.textContent = f.label;
    let input;
    if (f.type === 'select') {
      input = document.createElement('select');
      for (const [v, t] of f.options) { const o = document.createElement('option'); o.value = v; o.textContent = t; input.appendChild(o); }
      input.value = current[f.key];
    } else if (f.type === 'bool') {
      input = document.createElement('input'); input.type = 'checkbox'; input.checked = !!current[f.key];
    } else {
      input = document.createElement('input');
      input.type = f.type === 'number' ? 'number' : 'text';
      if (f.min != null) input.min = f.min;
      if (f.max != null) input.max = f.max;
      if (f.placeholder) input.placeholder = f.placeholder;
      input.value = current[f.key] ?? '';
      input.spellcheck = false;
    }
    input.dataset.key = f.key;
    input.dataset.type = f.type;
    row.append(lab, input);
    form.appendChild(row);
  }
  dlg.classList.remove('hidden');

  const close = () => dlg.classList.add('hidden');
  $('#settingsClose').onclick = close;
  $('#settingsCancel').onclick = close;
  $('#settingsOk').onclick = async () => {
    const patch = {};
    form.querySelectorAll('[data-key]').forEach((el) => {
      const t = el.dataset.type;
      let v = t === 'bool' ? el.checked : el.value;
      if (t === 'number') { v = Number(v); const f = SETTINGS_SCHEMA.find((x) => x.key === el.dataset.key); if (!Number.isFinite(v)) v = current[el.dataset.key]; v = Math.min(f.max ?? v, Math.max(f.min ?? v, v)); }
      patch[el.dataset.key] = v;
    });
    await updateSetting(patch);
    close();
    status('Options saved');
  };
  $('#settingsReset').onclick = async () => { await api.settings.set(await api.settings.defaults()); close(); };
  $('#settingsJson').onclick = async () => {
    close();
    await api.settings.set(state.settings); // make sure the file exists
    openFile(await api.settings.path());
  };
}

// Saving settings.json from the editor applies it immediately
bus.on('saved', async (tab) => {
  if (tab.path !== await api.settings.path()) return;
  try { await api.settings.set(JSON.parse(tab.model.getValue())); status('Settings applied'); }
  catch (e) { log(`settings.json: ${e.message}\n`, 'stderr'); showPanel('output'); }
});

commands.settings = openSettingsDialog;
