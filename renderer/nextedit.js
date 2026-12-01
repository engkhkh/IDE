// Nova IDE - AI next-edit suggestions (like Copilot NES / Cursor Tab): after you change something, the model
// looks at your recent edits and the code around them and proposes the edit that naturally follows — rename the
// other uses, update the matching call, fix the next line of the same pattern. The target lines are marked;
// Tab jumps there, Tab again applies it (one Undo step), Esc dismisses. Setting aiNextEdit (AI menu, palette).
'use strict';

const NE = { edits: [], snaps: new WeakMap(), timer: null, seq: 0, sug: null, decos: null, widget: null, hint: null, ctx: null };
const NE_SYSTEM = `You predict the developer's NEXT edit in the file, from the edits they just made.
Look for the edit that naturally follows: other uses of something just renamed, the matching call / declaration / test, the same change in the neighbouring lines or cases, a parameter just added that must be passed or documented.
Answer with ONLY a JSON object, no code fences:
{"start_line": <first line to replace>, "end_line": <last line to replace>, "new_text": "<the replacement text for those whole lines, without a trailing newline>", "reason": "<a few words>"}
Line numbers are the ones shown in the file. To add lines, replace an existing line and include it in new_text.
If there is no clear next edit, answer {"none": true}. Never repeat an edit that is already done; never touch the lines that were just edited unless they are incomplete.`;

// ---------------- remembering the user's edits ----------------
function neSnap(model) { NE.snaps.set(model, model.getLinesContent()); }
function neRecord(model, e) {
  const before = NE.snaps.get(model);
  neSnap(model);
  if (!before) return;
  const tab = state.tabs.find((t) => t.model === model);
  if (!tab) return;
  for (const ch of e.changes) {
    const line = ch.range.startLineNumber;
    const oldLines = before.slice(line - 1, ch.range.endLineNumber);
    const newCount = ch.text.split('\n').length;
    const newLines = model.getLinesContent().slice(line - 1, line - 1 + newCount);
    const last = NE.edits[NE.edits.length - 1];
    // typing on one line is one edit: keep its first "before"
    if (last && last.path === tab.path && last.line === line && oldLines.length === 1 && newLines.length === 1 && last.after.length === 1) { last.after = newLines; continue; }
    NE.edits.push({ path: tab.path, line, before: oldLines, after: newLines });
  }
  while (NE.edits.length > 6) NE.edits.shift();
}
function nePrompt(model, tab, cursorLine) {
  const lines = model.getLinesContent();
  const from = Math.max(1, cursorLine - 80), to = Math.min(lines.length, cursorLine + 80);
  const edits = NE.edits.filter((x) => x.path === tab.path).slice(-5).map((x) => `line ${x.line}:\n- ${x.before.join('\n- ') || '(nothing)'}\n+ ${x.after.join('\n+ ') || '(nothing)'}`).join('\n');
  const body = lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(5)}| ${l}`).join('\n');
  return {
    system: NE_SYSTEM,
    messages: [{ role: 'user', content: `File: ${baseName(tab.path)} (${model.getLanguageId()})\nRecent edits (oldest first):\n${edits || '(none)'}\n\nThe file now (lines ${from}-${to}; cursor on line ${cursorLine}):\n${body}` }],
    maxTokens: 700, model: state.settings.aiInlineModel || undefined
  };
}
// the model's answer -> a suggestion that still fits the file, or null
function neParse(text, model) {
  let t = String(text || '').trim().replace(/^```\w*\n?/, '').replace(/\n?```$/, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  let j;
  try { j = JSON.parse(t.slice(a, b + 1)); } catch { return null; }
  if (!j || j.none || typeof j.new_text !== 'string') return null;
  const n = model.getLineCount();
  const start = +j.start_line, end = +(j.end_line == null ? j.start_line : j.end_line);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > n || end - start > 40) return null;
  const old = model.getLinesContent().slice(start - 1, end).join('\n');
  const newText = j.new_text.replace(/\r\n/g, '\n').replace(/\n$/, '');
  if (old === newText || old.replace(/\s+/g, '') === newText.replace(/\s+/g, '')) return null;
  return { start, end, old, newText, reason: String(j.reason || '').slice(0, 120) };
}

// ---------------- asking ----------------
function neSchedule() {
  clearTimeout(NE.timer);
  if (!state.settings.aiNextEdit) return;
  NE.timer = setTimeout(() => neRequest(), 900);
}
async function neRequest(force) {
  if (!state.settings.aiNextEdit && !force) return null;
  const tab = state.active;
  if (!tab || !tab.model || editor.getModel() !== tab.model) return null;
  const model = tab.model;
  const version = model.getAlternativeVersionId();
  const seq = ++NE.seq;
  const r = await api.ai.turn(null, nePrompt(model, tab, editor.getPosition().lineNumber));
  if (seq !== NE.seq || editor.getModel() !== model || model.getAlternativeVersionId() !== version) return null; // typed meanwhile
  if (r.error) { status(`AI next edit: ${r.error}`); return null; }
  const s = neParse(r.text, model);
  if (!s) return null;
  s.model = model; s.version = version;
  neShow(s);
  bus.emit('nextEditSuggested', s);
  return s;
}

// ---------------- showing ----------------
function neClear() {
  NE.sug = null;
  if (NE.decos) NE.decos.clear();
  if (NE.widget) { editor.removeContentWidget(NE.widget); NE.widget = null; }
  if (NE.hint) { editor.removeContentWidget(NE.hint); NE.hint = null; }
  if (NE.ctx) NE.ctx.set(false);
}
function neWidget(id, line, node, above) {
  return { getId: () => id, getDomNode: () => node, getPosition: () => ({ position: { lineNumber: line, column: 1 }, preference: [above ? monacoRef.editor.ContentWidgetPositionPreference.ABOVE : monacoRef.editor.ContentWidgetPositionPreference.BELOW] }) };
}
function neShow(s) {
  neClear();
  NE.sug = s;
  NE.decos = editor.createDecorationsCollection([{ range: new monacoRef.Range(s.start, 1, s.end, 1), options: { isWholeLine: true, className: 'ne-target', glyphMarginClassName: 'ne-glyph', overviewRuler: { color: '#a371f7', position: monacoRef.editor.OverviewRulerLane.Center } } }]);
  // the proposal, under the target lines
  const box = document.createElement('div');
  box.className = 'ne-box';
  const old = document.createElement('pre'); old.className = 'ne-old'; old.textContent = s.old;
  const neu = document.createElement('pre'); neu.className = 'ne-new'; neu.textContent = s.newText;
  const foot = document.createElement('div'); foot.className = 'ne-foot'; foot.textContent = `✨ Next edit${s.reason ? `: ${s.reason}` : ''} — Tab to ${neAtTarget() ? 'accept' : 'go there'}, Esc to dismiss`;
  box.append(old, neu, foot);
  NE.widget = neWidget('nova.nextEdit', s.end, box, false);
  editor.addContentWidget(NE.widget);
  // far away: a hint at the cursor
  if (!neAtTarget()) {
    const h = document.createElement('div');
    h.className = 'ne-hint';
    h.textContent = `⇥ Tab: next edit at line ${s.start}`;
    NE.hint = neWidget('nova.nextEditHint', editor.getPosition().lineNumber, h, true);
    editor.addContentWidget(NE.hint);
  }
  NE.ctx.set(true);
}
function neAtTarget() { const s = NE.sug; const l = editor.getPosition().lineNumber; return !!s && l >= s.start - 1 && l <= s.end + 1; }
// Tab: go to the suggestion, then apply it
function neTab() {
  const s = NE.sug;
  if (!s) return;
  if (s.model !== editor.getModel() || s.model.getAlternativeVersionId() !== s.version) { neClear(); return; }
  if (!neAtTarget()) {
    editor.setPosition({ lineNumber: s.start, column: s.model.getLineFirstNonWhitespaceColumn(s.start) || 1 });
    editor.revealLineInCenterIfOutsideViewport(s.start);
    neShow(s);
    return 'jumped';
  }
  const m = s.model;
  const range = new monacoRef.Range(s.start, 1, s.end, m.getLineMaxColumn(s.end));
  m.pushStackElement();
  m.pushEditOperations([], [{ range, text: s.newText }], () => null);
  m.pushStackElement();
  const lines = s.newText.split('\n');
  const endLine = s.start + lines.length - 1;
  editor.setPosition({ lineNumber: endLine, column: lines[lines.length - 1].length + 1 });
  neClear();
  status(`Next edit applied (line ${s.start})`);
  bus.emit('nextEditAccepted', s);
  return 'applied';
}

// ---------------- wiring ----------------
commands.toggleAiNextEdit = () => updateSetting({ aiNextEdit: !state.settings.aiNextEdit }).then(() => status(`AI next-edit suggestions ${state.settings.aiNextEdit ? 'on' : 'off'}`));
// switched off: drop what is shown or pending
const neApplySettings = applySettings;
applySettings = function (s) { neApplySettings(s); if (!s.aiNextEdit) { clearTimeout(NE.timer); NE.seq++; if (NE.sug) neClear(); } }; // eslint-disable-line no-func-assign
commands.aiNextEditNow = () => neRequest(true);
bus.on('ready', () => {
  NE.ctx = editor.createContextKey('novaNextEdit', false);
  editor.addCommand(monacoRef.KeyCode.Tab, () => neTab(), 'novaNextEdit && !inlineSuggestionVisible && !suggestWidgetVisible && !inSnippetMode');
  editor.addCommand(monacoRef.KeyCode.Escape, () => neClear(), 'novaNextEdit && !suggestWidgetVisible');
  editor.onDidChangeModel(() => { neClear(); const m = editor.getModel(); if (m && !NE.snaps.has(m)) neSnap(m); });
  editor.onDidChangeModelContent((e) => {
    const m = editor.getModel();
    if (!m) return;
    neRecord(m, e);
    if (NE.sug) neClear();
    if (!e.isUndoing && !e.isRedoing) neSchedule(); else clearTimeout(NE.timer);
  });
  const m = editor.getModel();
  if (m) neSnap(m);
});
