// Nova IDE - Agent Manager view (Tools ▸ AI ▸ Agent Manager, Ctrl+Alt+M): start AI agents on tasks — each works in its
// own git worktree and branch, several at once — and review them like Antigravity: the implementation plan (Approve /
// Revise), the steps, the changed files (diff against where it started), the walkthrough; allow its commands, send
// follow-ups, then Apply to your working tree, Merge the branch, Open its folder, or Discard.
'use strict';

const AGM = { list: [], sel: null, tab: 'plan', open: false };
const AGM_STATUS = { starting: ['…', 'Starting'], planning: ['✎', 'Planning'], 'review-plan': ['👀', 'Plan ready for review'], working: ['⚙', 'Working'], waiting: ['✋', 'Needs your OK'], done: ['✔', 'Done — review'], failed: ['✖', 'Failed'], stopped: ['■', 'Stopped'], merged: ['⇲', 'Applied'], discarded: ['🗑', 'Discarded'] };
const agmAgo = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`; };

function agmView() {
  let v = $('#agmView');
  if (v) return v;
  v = h('section', { id: 'agmView', class: 'resx-view agm-view hidden' },
    h('div', { class: 'err-bar' }, h('b', {}, '🤖 Agent Manager'), h('span', { class: 'dlg-desc', id: 'agmSub' }), h('span', { class: 'tb-spacer' }), h('button', { id: 'agmClose', title: 'Close (Esc)' }, '✕')),
    h('div', { class: 'agm-main' },
      h('div', { class: 'agm-left' },
        h('div', { class: 'agm-new' },
          h('textarea', { id: 'agmTask', class: 'dlg-input', rows: 3, placeholder: 'Describe a task for a new agent…  (Ctrl+Enter starts it)', spellcheck: true }),
          h('div', { class: 'agm-opts' },
            h('select', { id: 'agmMode', title: 'Plan first: you approve a plan before it changes anything' }, h('option', { value: 'plan' }, 'Plan first'), h('option', { value: 'run' }, 'Start right away')),
            h('select', { id: 'agmCmds', title: 'Commands the agent runs (build, tests…)' }, h('option', { value: 'ask' }, 'Ask before commands'), h('option', { value: 'auto' }, 'Allow commands'), h('option', { value: 'never' }, 'No commands')),
            h('label', { title: 'Start from your working tree, uncommitted changes included' }, h('input', { type: 'checkbox', id: 'agmDirty', checked: true }), ' my changes'),
            h('button', { id: 'agmStart', class: 'primary' }, '▶ Start Agent'))),
        h('div', { id: 'agmList', class: 'agm-list' })),
      h('div', { class: 'agm-right', id: 'agmDetail' })));
  $('#resxView').after(v);
  $('#agmClose').onclick = () => agmHide();
  $('#agmStart').onclick = () => agmCreate();
  $('#agmTask').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); agmCreate(); } };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && AGM.open && !e.target.closest('textarea') && !document.querySelector('.modal.dlg') && $('#diffView').classList.contains('hidden')) agmHide(); });
  return v;
}
async function agmShow() {
  if (!state.root) { status('Open a folder (a git repository) first'); return; }
  agmView().classList.remove('hidden');
  AGM.open = true;
  AGM.list = await api.agents.list(state.root);
  if (AGM.list.error) { AGM.list = []; }
  if (!AGM.sel && AGM.list.length) AGM.sel = AGM.list[AGM.list.length - 1].id;
  agmRender();
  $('#agmTask').focus();
}
function agmHide() { $('#agmView') && $('#agmView').classList.add('hidden'); AGM.open = false; }
async function agmCreate() {
  const task = $('#agmTask').value.trim();
  if (!task) return null;
  $('#agmStart').disabled = true;
  const a = await api.agents.create(state.root, { task, mode: $('#agmMode').value, commands: $('#agmCmds').value, includeUncommitted: $('#agmDirty').checked });
  $('#agmStart').disabled = false;
  if (a.error) { status(a.error); $('#agmSub').textContent = a.error; return a; }
  $('#agmTask').value = '';
  agmUpsert(a);
  AGM.sel = a.id;
  AGM.tab = a.mode === 'plan' ? 'plan' : 'steps';
  agmRender();
  return a;
}
function agmUpsert(a) { const i = AGM.list.findIndex((x) => x.id === a.id); if (i >= 0) AGM.list[i] = a; else AGM.list.push(a); }
api.on('agents:update', (a) => {
  if (!state.root || a.root !== state.root) return;
  const prev = AGM.list.find((x) => x.id === a.id);
  agmUpsert(a);
  if (prev && prev.status !== a.status && ['review-plan', 'waiting', 'done', 'failed'].includes(a.status)) status(`Agent ${a.n}: ${AGM_STATUS[a.status][1]} — ${a.task.slice(0, 60)}`);
  agmStatusBar();
  if (AGM.open) { if (a.id === AGM.sel && prev && prev.status !== a.status && a.status === 'done') AGM.tab = 'walk'; if (a.id === AGM.sel && a.status === 'review-plan') AGM.tab = 'plan'; agmRender(); }
});
// the status bar: how many agents need you
function agmStatusBar() {
  let el = $('#agmStatus');
  if (!el) { el = h('span', { id: 'agmStatus', class: 'clickable hidden', title: 'Agent Manager' }); $('#xlBackToGrid').after(el); el.onclick = () => agmShow(); }
  const busy = AGM.list.filter((a) => ['starting', 'planning', 'working'].includes(a.status)).length;
  const need = AGM.list.filter((a) => ['review-plan', 'waiting', 'done'].includes(a.status)).length;
  el.textContent = `🤖 ${busy ? `${busy} working` : ''}${busy && need ? ' · ' : ''}${need ? `${need} to review` : ''}`;
  el.classList.toggle('hidden', !busy && !need);
}
function agmRender() {
  const list = $('#agmList');
  list.innerHTML = '';
  const shown = AGM.list.filter((a) => a.status !== 'discarded' || a.id === AGM.sel).slice().reverse();
  $('#agmSub').textContent = `${state.root} · ${AGM.list.filter((a) => ['starting', 'planning', 'working', 'waiting'].includes(a.status)).length} running`;
  for (const a of shown) {
    const [icon, label] = AGM_STATUS[a.status] || ['?', a.status];
    const row = h('div', { class: `agm-item${a.id === AGM.sel ? ' sel' : ''} agm-${a.status}`, 'data-agent': a.id },
      h('div', { class: 'agm-item-top' }, h('span', { class: 'agm-icon' }, icon), h('b', {}, `Agent ${a.n}`), h('span', { class: 'agm-st' }, label), h('span', { class: 'dlg-desc' }, agmAgo(a.updated))),
      h('div', { class: 'agm-task' }, a.task.split('\n')[0]),
      h('div', { class: 'dlg-desc agm-branch' }, `⎇ ${a.branch}${a.files && a.files.length ? ` · ${a.files.length} file(s)` : ''}`));
    row.onclick = () => { AGM.sel = a.id; agmRender(); };
    list.appendChild(row);
  }
  if (!shown.length) list.appendChild(h('div', { class: 'dlg-desc agm-empty' }, 'No agents yet. Each agent works in its own copy of the repository (a git worktree on its own branch), so several can work at once without touching your files.'));
  agmDetail();
}
function agmDetail() {
  const host = $('#agmDetail');
  host.innerHTML = '';
  const a = AGM.list.find((x) => x.id === AGM.sel);
  if (!a) { host.appendChild(h('div', { class: 'dlg-desc agm-empty' }, 'Start an agent, or pick one on the left.')); return; }
  const [icon, label] = AGM_STATUS[a.status] || ['?', a.status];
  const acts = h('div', { class: 'agm-acts' });
  const btn = (text, id, fn, cls) => { const b = h('button', { id, class: cls || '' }, text); b.onclick = fn; acts.appendChild(b); return b; };
  if (['starting', 'planning', 'working', 'waiting'].includes(a.status)) btn('■ Stop', 'agmStop', () => api.agents.stop(a.id));
  if (['done', 'stopped'].includes(a.status)) {
    btn('⇲ Apply to my working tree', 'agmApply', () => agmApply(a, 'apply'), 'primary');
    if (!a.snapshot) btn('⎇ Merge branch', 'agmMerge', () => agmApply(a, 'merge'));
  }
  if (!['discarded'].includes(a.status)) btn('📂 Open its folder', 'agmOpen', () => api.app.newWindow(a.worktree));
  if (!['merged', 'discarded'].includes(a.status)) btn('🗑 Discard', 'agmDiscard', async () => { if (confirm(`Discard agent ${a.n}? Its worktree and branch ${a.branch} are deleted.`)) agmUpsert(await api.agents.discard(a.id)), agmRender(); });
  if (['merged', 'discarded'].includes(a.status)) btn('Remove from list', 'agmRemove', async () => { await api.agents.remove(a.id); AGM.list = AGM.list.filter((x) => x.id !== a.id); AGM.sel = null; agmRender(); });
  host.append(
    h('div', { class: 'agm-head' }, h('span', { class: 'agm-icon big' }, icon), h('div', {}, h('div', { class: 'agm-title' }, `Agent ${a.n}: ${a.task.split('\n')[0]}`), h('div', { class: 'dlg-desc' }, `${label} · ⎇ ${a.branch} · ${a.mode === 'plan' ? 'plan first' : 'no plan'} · commands: ${a.commands}${a.snapshot ? ' · started from your uncommitted changes' : ''}`))),
    acts);
  if (a.error) host.appendChild(h('div', { class: 'np-err' }, a.error));
  // waiting for a command OK
  if (a.status === 'waiting' && a.pending) {
    const allow = h('button', { id: 'agmAllow', class: 'primary' }, 'Allow');
    const deny = h('button', { id: 'agmDeny' }, 'Deny');
    allow.onclick = () => api.agents.answer(a.id, true);
    deny.onclick = () => api.agents.answer(a.id, false);
    host.appendChild(h('div', { class: 'agm-ask' }, h('div', {}, '✋ The agent wants to run:'), h('pre', {}, a.pending.input.command || JSON.stringify(a.pending.input)), h('div', {}, allow, ' ', deny)));
  }
  const tabs = h('div', { class: 'hc-tabs agm-tabs' });
  for (const [k, l] of [['plan', 'Plan'], ['steps', `Steps (${a.steps.filter((s) => s.kind === 'tool').length})`], ['files', `Changes${a.files && a.files.length ? ` (${a.files.length})` : ''}`], ['walk', 'Walkthrough']]) {
    const b = h('button', { 'data-tab': k, class: AGM.tab === k ? 'active' : '' }, l);
    b.onclick = () => { AGM.tab = k; agmDetail(); };
    tabs.appendChild(b);
  }
  host.appendChild(tabs);
  const body = h('div', { class: 'agm-body', id: 'agmBody' });
  host.appendChild(body);
  if (AGM.tab === 'plan') {
    if (!a.plan) body.appendChild(h('div', { class: 'dlg-desc' }, a.mode === 'plan' ? (a.status === 'planning' ? 'The agent is exploring the code and writing its plan…' : 'No plan.') : 'This agent started without a plan.'));
    else { const md = h('div', { class: 'md-body agm-plan', id: 'agmPlan' }); md.innerHTML = mdRender(a.plan); body.appendChild(md); }
    if (a.status === 'review-plan') {
      const c = h('textarea', { id: 'agmComment', class: 'dlg-input', rows: 2, placeholder: 'Comments for the agent (optional)' });
      const ok = h('button', { id: 'agmApprove', class: 'primary' }, '✔ Approve and implement');
      const rv = h('button', { id: 'agmRevise' }, '↺ Revise the plan');
      ok.onclick = () => api.agents.approvePlan(a.id, c.value.trim());
      rv.onclick = () => { if (c.value.trim()) api.agents.revisePlan(a.id, c.value.trim()); else c.focus(); };
      body.appendChild(h('div', { class: 'agm-review' }, c, h('div', {}, ok, ' ', rv)));
    }
  } else if (AGM.tab === 'steps') {
    for (const s of a.steps) {
      if (s.kind === 'say') { const d = h('div', { class: 'agm-say md-body' }); d.innerHTML = mdRender(s.text); body.appendChild(d); continue; }
      const head = `${s.isError ? '⚠' : '🔧'} ${s.tool} ${s.input.path || s.input.command || s.input.query || ''}`;
      body.appendChild(h('details', { class: `agm-step${s.isError ? ' err' : ''}` }, h('summary', {}, head), h('pre', {}, s.result)));
    }
    if (!a.steps.length) body.appendChild(h('div', { class: 'dlg-desc' }, 'No steps yet.'));
  } else if (AGM.tab === 'files') {
    const files = a.files || [];
    const refresh = h('button', { id: 'agmFilesRefresh' }, '⟳ Refresh');
    refresh.onclick = async () => { const f = await api.agents.files(a.id); if (Array.isArray(f)) { a.files = f; agmDetail(); } };
    body.appendChild(refresh);
    for (const f of files) {
      const r = h('div', { class: 'agm-file', 'data-file': f.path }, h('span', { class: `agm-fst s-${f.status}` }, f.status), ` ${f.path}`);
      r.onclick = () => agmDiff(a, f.path);
      body.appendChild(r);
    }
    if (!files.length) body.appendChild(h('div', { class: 'dlg-desc' }, a.status === 'done' ? 'The agent changed nothing.' : 'Changes show here as the agent works (⟳ to refresh).'));
  } else if (AGM.tab === 'walk') {
    if (a.walkthrough) { const md = h('div', { class: 'md-body', id: 'agmWalk' }); md.innerHTML = mdRender(a.walkthrough); body.appendChild(md); } else body.appendChild(h('div', { class: 'dlg-desc' }, 'The walkthrough comes when the agent is done.'));
    if (['done', 'failed', 'stopped'].includes(a.status)) {
      const t = h('textarea', { id: 'agmFollow', class: 'dlg-input', rows: 2, placeholder: 'Ask for more changes (the agent continues on its branch)' });
      const go = h('button', { id: 'agmFollowGo' }, 'Send');
      go.onclick = () => { if (t.value.trim()) api.agents.followUp(a.id, t.value.trim()); };
      body.appendChild(h('div', { class: 'agm-review' }, t, go));
    }
  }
}
async function agmDiff(a, file) {
  const d = await api.agents.fileDiff(a.id, file);
  if (d.error) return status(d.error);
  closeDiff();
  const original = monacoRef.editor.createModel(d.old, langFor(file));
  const modified = monacoRef.editor.createModel(d.new, langFor(file));
  const diffEditor = monacoRef.editor.createDiffEditor($('#diffEditor'), { automaticLayout: true, readOnly: true, originalEditable: false, renderSideBySide: !gitState.inline, fontSize: state.settings.fontSize, minimap: { enabled: false } });
  diffEditor.setModel({ original, modified });
  gitState.diff = { diffEditor, originalModel: original, modifiedModel: modified, ownsModel: true, path: `${a.worktree}${sep()}${file}` };
  $('#diffTitle').textContent = `${file}  —  Agent ${a.n} (${a.branch}) vs where it started`;
  $('#diffView').classList.remove('hidden');
  return diffEditor;
}
async function agmApply(a, how) {
  const r = await api.agents.apply(a.id, how);
  if (r.error) { status(r.error); $('#agmSub').textContent = r.error; return r; }
  agmUpsert(r);
  agmRender();
  status(how === 'merge' ? `Merged ${a.branch}` : `Agent ${a.n}'s changes are in your working tree (not committed): review them in Git Changes`);
  if (typeof refreshGit === 'function') refreshGit();
  for (const t of state.tabs) if (t.path && !isDirty(t)) reloadTabFromDisk(t);
  return r;
}
bus.on('folder', async () => { AGM.list = []; AGM.sel = null; if (state.root) { const l = await api.agents.list(state.root).catch(() => []); AGM.list = Array.isArray(l) ? l : []; } agmStatusBar(); if (AGM.open) agmRender(); });
Object.assign(commands, { agentManager: () => agmShow(), newAgent: () => { agmShow(); } });
