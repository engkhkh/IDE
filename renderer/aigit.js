// Nova IDE - AI for Git (with whichever AI provider is set, local models included): ✨ Generate Commit Message from the
// staged changes (else all changes), in the repository's own style; AI Review of the changes, findings in the Error
// List (code "AI review") and a list to jump through.
'use strict';

const AIG = { busy: false };
const aigText = (r) => String(r && r.text || '').trim();

async function aigCommitMessage() {
  if (!state.root) return null;
  if (AIG.busy) return null;
  const s = gitState.status || {};
  const staged = !!(s.staged && s.staged.length);
  const d = await api.git.diffText(state.root, staged);
  if (!d.diff.trim()) { status('No changes to describe'); return null; }
  AIG.busy = true;
  const btn = $('#aigMsgBtn');
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  status('Writing a commit message...');
  try {
    const r = await api.ai.turn(null, {
      system: 'You write git commit messages. Output only the message: a subject line in the imperative mood of at most 72 characters, then (only when the change needs it) a blank line and a short body of "- " bullets saying what changed and why. Follow the style of the recent subjects (prefixes like "feat:" or ticket ids only if they use them). No code fences, no quotes.',
      messages: [{ role: 'user', content: `Recent commit subjects in this repository:\n${d.subjects.map((x) => `- ${x}`).join('\n') || '(none yet)'}\n\n${staged ? 'Staged changes' : 'Changes'}:\n${d.diff}` }]
    });
    if (r.error) { status(`AI: ${r.error}`); log(`Generate commit message: ${r.error}\n`, 'stderr'); return r; }
    const msg = aigText(r).replace(/^```\w*\n?|```$/g, '').replace(/^["']|["']$/g, '').trim();
    gitState.draft = msg;
    if ($('#gitMsg')) { $('#gitMsg').value = msg; $('#gitMsg').focus(); }
    status('Commit message written: check it, then Commit');
    return { message: msg };
  } finally {
    AIG.busy = false;
    if ($('#aigMsgBtn')) { $('#aigMsgBtn').disabled = false; $('#aigMsgBtn').textContent = '✨'; }
  }
}

// AI review: JSON findings with file / line / severity / message
async function aigReview() {
  if (!state.root) return null;
  const s = gitState.status || await api.git.status(state.root).catch(() => ({}));
  const staged = !!(s.staged && s.staged.length);
  const d = await api.git.diffText(state.root, staged, 80000);
  if (!d.diff.trim()) { status('No changes to review'); return null; }
  showPanel('output');
  log(`AI review of the ${staged ? 'staged ' : ''}changes...\n`, 'info');
  status('AI is reviewing the changes...');
  const r = await api.ai.turn(null, {
    system: 'You are a careful senior code reviewer. Review the diff for bugs, security problems, missing error handling, performance traps and unclear code. Report only real, specific problems in the changed lines. Answer with JSON only: {"summary": "one or two sentences", "findings": [{"file": "path as in the diff", "line": <line number in the new file>, "severity": "error" | "warning" | "info", "message": "the problem and the fix"}]}. An empty findings list is fine.',
    messages: [{ role: 'user', content: d.diff }]
  });
  if (r.error) { log(`AI review: ${r.error}\n`, 'stderr'); status(`AI: ${r.error}`); return r; }
  let j;
  try { j = JSON.parse(aigText(r).replace(/^```(?:json)?\s*|\s*```$/g, '').match(/\{[\s\S]*\}/)[0]); } catch { log(`AI review (not JSON):\n${aigText(r)}\n`); return { raw: aigText(r) }; }
  const findings = (j.findings || []).filter((f) => f && f.file && f.message);
  state.errors = state.errors.filter((e) => e.code !== 'AI review');
  const sepc = state.root.includes('\\') ? '\\' : '/';
  for (const f of findings) {
    const file = /^([A-Za-z]:|\/)/.test(f.file) ? f.file : `${state.root}${sepc}${String(f.file).replace(/^[ab]\//, '').replace(/\//g, sepc)}`;
    natAddError(file, Math.max(1, +f.line || 1), 1, ['error', 'warning', 'info'].includes(f.severity) ? f.severity : 'warning', 'AI review', f.message);
    log(`  ${f.severity || 'warning'} ${f.file}:${f.line || 1}: ${f.message}\n`);
  }
  renderErrors();
  log(`${j.summary || ''}\n${findings.length ? `${findings.length} finding(s) in the Error List (code "AI review")` : 'No problems found.'}\n`, 'info');
  if (findings.length) showPanel('errors');
  status(findings.length ? `AI review: ${findings.length} finding(s)` : 'AI review: no problems found');
  return { summary: j.summary, findings };
}

// the ✨ button next to Commit, and the review link
const aigRenderGitBase = renderGit;
renderGit = function (...a) { // eslint-disable-line no-func-assign
  const r = aigRenderGitBase.apply(this, a);
  const actions = document.querySelector('#side-git .git-actions');
  if (actions && !$('#aigMsgBtn')) {
    const b = h('button', { id: 'aigMsgBtn', title: 'Generate the commit message with AI (from the staged changes, else all changes)' }, '✨');
    b.onclick = () => aigCommitMessage();
    const rv = h('button', { id: 'aigReviewBtn', title: 'AI review of the changes (findings in the Error List)' }, '🔍 Review');
    rv.onclick = () => aigReview();
    actions.prepend(b);
    actions.append(rv);
  }
  return r;
};

Object.assign(commands, {
  aiCommitMessage: () => aigCommitMessage(),
  aiReviewChanges: () => aigReview()
});
