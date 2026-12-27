// Nova IDE - Agent Manager (like Google Antigravity): several AI agents at once, each in its own git worktree and branch
// (nova/agent-<n>-<task>), so they never touch your working tree or each other. An agent first writes an implementation
// plan for you to approve (Plan mode) or starts at once; it reads, searches and edits files in its worktree and runs
// commands (ask / always / never); it ends with a walkthrough of what it did and commits to its branch. You review the
// changed files, send follow-ups, then Apply the changes to your working tree, Merge the branch, or Discard it.
// State: <git common dir>/nova-agents/agents.json (the list survives a restart; a running agent comes back stopped).
'use strict';
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const { execFile, spawn } = require('child_process');
const BR = require('./agentbrowser');

const agents = new Map(); // id -> agent
const isWin = process.platform === 'win32';
const git = (cwd, args, input) => new Promise((resolve) => {
  const p = execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LANG: 'en_US.UTF-8' } }, (err, stdout, stderr) => resolve({ ok: !err, stdout: stdout || '', stderr: stderr || '' }));
  if (input != null) { p.stdin.write(input); p.stdin.end(); }
});
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'task';
const SKIP = /(^|\/)(node_modules|\.git|bin|obj|dist|build|\.vs|\.venv|venv|__pycache__|\.next|coverage)(\/|$)/;

// ---------------- tools (inside the agent's worktree) ----------------
const TOOLS = [
  { name: 'list_files', description: 'List the project files (relative paths), optionally under a sub folder.', inputSchema: { type: 'object', properties: { path: { type: 'string' } } } },
  { name: 'read_file', description: 'Read a file with line numbers (start_line / end_line for big files).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, start_line: { type: 'integer' }, end_line: { type: 'integer' } }, required: ['path'] } },
  { name: 'search', description: 'Search the project text files for a text (or a regular expression). Returns path:line: text.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, regex: { type: 'boolean' } }, required: ['query'] } },
  { name: 'edit_file', description: 'Replace old_text with new_text in a file (old_text must appear exactly once). With old_text empty, create the file (it must not exist).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' } }, required: ['path', 'old_text', 'new_text'] } },
  { name: 'write_file', description: 'Write a whole file (creates or replaces it).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
  { name: 'delete_file', description: 'Delete a file.', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'run_command', description: 'Run a shell command in the project folder (build, tests, linters...). Returns the exit code and the output. background: true starts a server (npm run dev, python -m http.server...) and returns its first output once it is listening; it keeps running until you are done.', inputSchema: { type: 'object', properties: { command: { type: 'string' }, background: { type: 'boolean' } }, required: ['command'] } },
  ...BR.TOOLS
];
const READ_ONLY = new Set(['list_files', 'read_file', 'search', ...BR.READ_ONLY]);
const killTree = (p) => { try { isWin ? spawn('taskkill', ['/pid', String(p.pid), '/t', '/f'], { windowsHide: true }) : process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } };
// the servers an agent started in the background, and its browser: gone when it is done / stopped / discarded
function cleanup(a) {
  for (const p of a.bg || []) killTree(p);
  a.bg = [];
  BR.close(a.id);
}

function inside(a, p) {
  const full = path.resolve(a.worktree, String(p || '.').replace(/^[\\/]+/, ''));
  if (full !== a.worktree && !full.startsWith(a.worktree + path.sep)) throw new Error(`${p} is outside the project`);
  return full;
}
async function walk(dir, base, out = []) {
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const rel = path.relative(base, path.join(dir, e.name)).split(path.sep).join('/');
    if (SKIP.test(rel)) continue;
    if (e.isDirectory()) await walk(path.join(dir, e.name), base, out); else out.push(rel);
    if (out.length > 5000) break;
  }
  return out;
}
const RUN = {
  async list_files(a, { path: p }) { const files = await walk(inside(a, p || '.'), a.worktree); return files.slice(0, 2000).join('\n') + (files.length > 2000 ? `\n... ${files.length - 2000} more` : ''); },
  async read_file(a, { path: p, start_line, end_line }) {
    const raw = await fsp.readFile(inside(a, p), 'utf8');
    const lines = raw.replace(/\r?\n$/, '').split(/\r?\n/);
    const from = Math.max(1, start_line || 1), to = Math.min(lines.length, end_line || (lines.length > 800 && !start_line ? 800 : lines.length));
    return `${p} (lines ${from}-${to} of ${lines.length})\n${lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(5)}  ${l}`).join('\n')}`;
  },
  async search(a, { query, regex }) {
    const re = regex ? new RegExp(query, 'i') : null;
    const out = [];
    for (const f of await walk(a.worktree, a.worktree)) {
      let text; try { const st = await fsp.stat(path.join(a.worktree, f)); if (st.size > 1e6) continue; text = await fsp.readFile(path.join(a.worktree, f), 'utf8'); } catch { continue; }
      if (/\u0000/.test(text.slice(0, 1000))) continue;
      text.split(/\r?\n/).forEach((l, i) => { if (out.length < 200 && (re ? re.test(l) : l.toLowerCase().includes(String(query).toLowerCase()))) out.push(`${f}:${i + 1}: ${l.trim().slice(0, 200)}`); });
    }
    return out.length ? out.join('\n') : 'No matches';
  },
  async edit_file(a, { path: p, old_text, new_text }) {
    const f = inside(a, p);
    if (!old_text) {
      if (fs.existsSync(f)) throw new Error(`${p} exists: give old_text to change it`);
      await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f, new_text);
      return `Created ${p}`;
    }
    const t = await fsp.readFile(f, 'utf8');
    const n = t.split(old_text).length - 1;
    if (n !== 1) throw new Error(n ? `old_text appears ${n} times in ${p}: include more lines` : `old_text was not found in ${p}`);
    await fsp.writeFile(f, t.replace(old_text, () => new_text));
    return `Edited ${p}`;
  },
  async write_file(a, { path: p, content }) { const f = inside(a, p); await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f, content); return `Wrote ${p} (${content.length} characters)`; },
  async delete_file(a, { path: p }) { await fsp.rm(inside(a, p)); return `Deleted ${p}`; },
  run_command(a, { command, background }) {
    if (background) {
      return new Promise((resolve) => {
        const p = spawn(command, { cwd: a.worktree, shell: true, windowsHide: true, env: { ...process.env, CI: '1', FORCE_COLOR: '0', BROWSER: 'none' }, detached: !isWin });
        (a.bg = a.bg || []).push(p);
        let out = '', done = false;
        const end = (why) => { if (done) return; done = true; clearTimeout(t); resolve(`${why}\n${out.length > 6000 ? `...${out.slice(-6000)}` : out}`); };
        const take = (d) => { out += d; if (out.length > 100000) out = out.slice(-50000); if (/listening|ready|started|running (at|on)|serving|local:\s|https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::\])/i.test(out)) setTimeout(() => end(`started in the background (pid ${p.pid}); it runs until you are done`), 300); };
        p.stdout.on('data', take); p.stderr.on('data', take);
        const t = setTimeout(() => end(`started in the background (pid ${p.pid}); no "listening" line after 20 seconds — output so far:`), 20000);
        p.on('close', (code) => { a.bg = (a.bg || []).filter((x) => x !== p); end(`exited with code ${code} (it did not keep running)`); });
        p.on('error', (e) => end(`could not run: ${e.message}`));
      });
    }
    return new Promise((resolve) => {
      const p = spawn(command, { cwd: a.worktree, shell: true, windowsHide: true, env: { ...process.env, CI: '1', FORCE_COLOR: '0' }, detached: !isWin });
      a.proc = p;
      let out = '';
      const take = (d) => { out += d; if (out.length > 200000) out = out.slice(-100000); };
      p.stdout.on('data', take); p.stderr.on('data', take);
      const timer = setTimeout(() => { try { isWin ? p.kill() : process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } out += '\n(stopped after 5 minutes)'; }, 300000);
      p.on('close', (code) => { clearTimeout(timer); a.proc = null; resolve(`exit code ${code}\n${out.length > 12000 ? `...${out.slice(-12000)}` : out}`); });
      p.on('error', (e) => { clearTimeout(timer); a.proc = null; resolve(`could not run: ${e.message}`); });
    });
  }
};
Object.assign(RUN, BR.makeRun(async (a) => { const s = await stateFile(a.root); return s && path.join(s.dir, 'shots'); }));

// ---------------- state ----------------
let sendFn = () => {};
const pub = (a) => ({
  id: a.id, n: a.n, task: a.task, status: a.status, mode: a.mode, commands: a.commands, root: a.root, worktree: a.worktree, branch: a.branch, base: a.base, created: a.created, updated: a.updated,
  browser: a.browser || 'local', head: a.head, snapshot: !!(a.head && a.base !== a.head), plan: a.plan, walkthrough: a.walkthrough, error: a.error, pending: a.pending ? { tool: a.pending.tool, input: a.pending.input } : null, steps: a.steps.slice(-400), files: a.files || [], commit: a.commit || null, model: a.model || '', followups: a.followups || []
});
function update(a, patch) {
  Object.assign(a, patch, { updated: Date.now() });
  sendFn('agents:update', pub(a));
  save(a.root).catch(() => {});
}
async function stateFile(root) {
  const r = await git(root, ['rev-parse', '--git-common-dir']);
  if (!r.ok) return null;
  const dir = path.resolve(root, r.stdout.trim(), 'nova-agents');
  return { dir, file: path.join(dir, 'agents.json') };
}
async function save(root) {
  const s = await stateFile(root);
  if (!s) return;
  await fsp.mkdir(s.dir, { recursive: true });
  const list = [...agents.values()].filter((a) => a.root === root).map((a) => ({ ...pub(a), messages: a.messages.slice(-200) }));
  await fsp.writeFile(s.file, JSON.stringify(list, null, 1));
}
async function load(root) {
  const s = await stateFile(root);
  if (!s) return [];
  let list = [];
  try { list = JSON.parse(await fsp.readFile(s.file, 'utf8')); } catch { /* none */ }
  for (const x of list) {
    if (agents.has(x.id)) continue;
    const a = { ...x, messages: x.messages || [], steps: x.steps || [], ctl: null };
    if (['planning', 'working', 'waiting'].includes(a.status)) a.status = 'stopped';
    if (!fs.existsSync(a.worktree) && !['merged', 'discarded'].includes(a.status)) a.status = 'discarded';
    agents.set(a.id, a);
  }
  return [...agents.values()].filter((a) => a.root === root).map(pub);
}

// ---------------- the agent loop ----------------
const SYSTEM = (a, phase) => [
  `You are a coding agent working in your own copy of the project (a git worktree on branch ${a.branch}); your changes do not touch the user's files until they apply them.`,
  'Use the tools to explore and change the code. Paths are relative to the project root. Keep changes focused on the task; follow the existing style.',
  phase === 'plan'
    ? 'PLANNING: do not change files and do not run commands yet. Explore what you need, then answer with an implementation plan in Markdown: a short summary, the files to change and how, and how you will verify it (tests / build commands). The user will review the plan.'
    : `IMPLEMENTING${a.plan ? ' the approved plan' : ''}. Make the changes, then verify them (build / run the tests with run_command when the project has them). When you are done, answer without a tool call with a walkthrough in Markdown: what you changed (by file), how you verified it, and anything the user should check.`,
  a.commands === 'never' ? 'run_command is not available: do not try to run commands.' : '',
  (a.browser || 'local') === 'off' ? '' : `You have a browser (browser_open, browser_read, browser_click, browser_type, browser_scroll, browser_screenshot) to check web pages yourself${(a.browser || 'local') === 'local' ? ' — local pages only (localhost and the project\'s HTML files)' : ''}: to test a web app, start its server with run_command background: true, open it, use it like a user would and check what you see. Elements are referred to by the numbers the page listing gives. Take a browser_screenshot of what proves the result, for the walkthrough.${phase === 'plan' ? ' While planning you may open, read and scroll pages, not click or type.' : ''}`
].filter(Boolean).join('\n');

async function loop(a, phase) {
  const AI = require('./ai');
  const settings = await require('./settings').read().catch(() => ({}));
  const tools = TOOLS.filter((t) => (phase === 'plan' ? READ_ONLY.has(t.name) : t.name !== 'run_command' || a.commands !== 'never') && (!t.name.startsWith('browser_') || (a.browser || 'local') !== 'off'));
  const ctl = { stopped: false };
  a.ctl = ctl;
  for (let step = 0; step < 60; step++) {
    if (ctl.stopped) return;
    const r = await AI.turn(`agent:${a.id}`, { system: SYSTEM(a, phase), messages: a.messages, tools, maxTokens: 8000 }, settings);
    if (ctl.stopped || r.stopped) return;
    if (r.error) { update(a, { status: 'failed', error: r.error }); return; }
    a.messages.push({ role: 'assistant', content: r.text || '', toolCalls: r.toolCalls });
    if (r.text && r.toolCalls.length) a.steps.push({ kind: 'say', text: r.text, at: Date.now() });
    if (!r.toolCalls.length) {
      if (phase === 'plan') update(a, { status: 'review-plan', plan: r.text || '(no plan)' });
      else await finish(a, r.text || '');
      return;
    }
    const results = [];
    for (const call of r.toolCalls) {
      let content, isError = false, shot = null, url = null;
      try {
        if (!RUN[call.name] || !tools.some((t) => t.name === call.name)) throw new Error(`The tool ${call.name} is not available${phase === 'plan' ? ' while planning' : ''}`);
        if (call.name === 'run_command' && a.commands === 'ask') {
          const ok = await new Promise((resolve) => { a.pending = { tool: call.name, input: call.input, resolve }; update(a, { status: 'waiting' }); });
          a.pending = null;
          if (ctl.stopped) return;
          update(a, { status: 'working' });
          if (!ok) throw new Error('The user did not allow this command');
        }
        const out = await RUN[call.name](a, call.input || {});
        if (out && typeof out === 'object') { content = String(out.content); shot = out.shot || null; url = out.url || null; } else content = String(out);
      } catch (e) { content = `Error: ${e.message}`; isError = true; }
      a.steps.push({ kind: 'tool', tool: call.name, input: call.input || {}, result: content.slice(0, 4000), isError, at: Date.now(), ...(shot ? { shot } : {}), ...(url ? { url } : {}) });
      results.push({ id: call.id, name: call.name, content: content.slice(0, 30000), isError });
      update(a, {});
    }
    a.messages.push({ role: 'tool', results });
  }
  update(a, { status: 'failed', error: 'Stopped after 60 steps' });
  cleanup(a);
}
async function changedFiles(a) {
  const r = await git(a.worktree, ['diff', '--name-status', '--find-renames', a.base]);
  const u = await git(a.worktree, ['ls-files', '--others', '--exclude-standard']);
  const files = r.stdout.split('\n').filter(Boolean).map((l) => { const [st, ...p] = l.split('\t'); return { status: st[0], path: p[p.length - 1] }; });
  for (const f of u.stdout.split('\n').filter(Boolean)) if (!files.some((x) => x.path === f)) files.push({ status: 'A', path: f });
  return files;
}
async function finish(a, walkthrough) {
  cleanup(a);
  const files = await changedFiles(a);
  let commit = null;
  if (files.length) {
    await git(a.worktree, ['add', '-A']);
    const c = await git(a.worktree, ['-c', 'user.name=Nova Agent', '-c', 'user.email=agent@nova.local', 'commit', '-q', '-m', `Agent: ${a.task.split('\n')[0].slice(0, 70)}`, '-m', walkthrough.slice(0, 4000)]);
    if (c.ok) commit = (await git(a.worktree, ['rev-parse', 'HEAD'])).stdout.trim();
  }
  update(a, { status: 'done', walkthrough, files, commit });
}
async function start(a, phase) {
  update(a, { status: phase === 'plan' ? 'planning' : 'working', error: null });
  try { await loop(a, phase); } catch (e) { cleanup(a); update(a, { status: 'failed', error: e.message }); }
  if (a.status === 'review-plan') BR.close(a.id);
}

// ---------------- commands ----------------
const creating = new Map(); // root -> promise: agents are numbered one after another
function create(root, opts) {
  const p = (creating.get(root) || Promise.resolve()).then(() => createOne(root, opts));
  creating.set(root, p.catch(() => {}));
  return p;
}
async function createOne(root, { task, mode = 'plan', commands = 'ask', includeUncommitted = true, browser = 'local' }) {
  if (!task || !task.trim()) return { error: 'Describe the task' };
  const top = await git(root, ['rev-parse', '--show-toplevel']);
  if (!top.ok) return { error: 'The Agent Manager needs a git repository (Git ▸ Create Repository first)' };
  const head = await git(root, ['rev-parse', 'HEAD']);
  if (!head.ok) return { error: 'The repository has no commit yet: commit once first' };
  await load(root);
  const n = Math.max(0, ...[...agents.values()].filter((x) => x.root === root).map((x) => x.n || 0)) + 1;
  const s = await stateFile(root);
  // your uncommitted changes go along (git stash create makes a commit without touching anything)
  let base = head.stdout.trim();
  if (includeUncommitted) { const st = await git(root, ['stash', 'create', `nova agent ${n}`]); if (st.ok && st.stdout.trim()) base = st.stdout.trim(); }
  const branch = `nova/agent-${n}-${slug(task)}`;
  const worktree = path.join(s.dir, `wt-${n}`);
  await fsp.mkdir(s.dir, { recursive: true });
  const w = await git(root, ['worktree', 'add', '-q', '-b', branch, worktree, base]);
  if (!w.ok) return { error: w.stderr.trim() || 'git worktree add failed' };
  // stash create leaves untracked files out: copy them along, in the agent's base commit (so they are not "its" changes)
  if (includeUncommitted) {
    const un = (await git(root, ['ls-files', '--others', '--exclude-standard'])).stdout.split('\n').filter(Boolean).slice(0, 500);
    for (const f of un) { try { await fsp.mkdir(path.dirname(path.join(worktree, f)), { recursive: true }); await fsp.copyFile(path.join(root, f), path.join(worktree, f)); } catch { /* skip */ } }
    if (un.length) {
      await git(worktree, ['add', '-A']);
      const c = await git(worktree, ['-c', 'user.name=Nova Agent', '-c', 'user.email=agent@nova.local', 'commit', '-q', '-m', 'Your uncommitted files (snapshot for the agent)']);
      if (c.ok) base = (await git(worktree, ['rev-parse', 'HEAD'])).stdout.trim();
    }
  }
  const a = { id: `${Date.now().toString(36)}${n}`, n, task: task.trim(), mode, commands, root, worktree, branch, base, browser: ['off', 'local', 'any'].includes(browser) ? browser : 'local', head: head.stdout.trim(), created: Date.now(), updated: Date.now(), status: 'starting', plan: null, walkthrough: null, error: null, steps: [], messages: [{ role: 'user', content: task.trim() }], pending: null };
  agents.set(a.id, a);
  start(a, mode === 'plan' ? 'plan' : 'work');
  return pub(a);
}
function get(id) { const a = agents.get(id); if (!a) throw new Error('No such agent'); return a; }
function approvePlan(id, comment) {
  const a = get(id);
  if (a.status !== 'review-plan') return { error: 'The agent is not waiting for a plan review' };
  a.messages.push({ role: 'user', content: `The plan is approved.${comment ? ` My comments: ${comment}` : ''} Implement it now.` });
  start(a, 'work');
  return pub(a);
}
function revisePlan(id, comment) {
  const a = get(id);
  if (a.status !== 'review-plan') return { error: 'The agent is not waiting for a plan review' };
  a.messages.push({ role: 'user', content: `Please revise the plan: ${comment}` });
  start(a, 'plan');
  return pub(a);
}
function followUp(id, text) {
  const a = get(id);
  if (!['done', 'failed', 'stopped'].includes(a.status)) return { error: 'The agent is busy' };
  a.followups = [...(a.followups || []), text];
  a.messages.push({ role: 'user', content: text });
  start(a, 'work');
  return pub(a);
}
function answer(id, allow) { const a = get(id); if (a.pending) a.pending.resolve(!!allow); return pub(a); }
function stop(id) {
  const a = get(id);
  if (a.ctl) a.ctl.stopped = true;
  try { require('./ai').abort(`agent:${a.id}`); } catch { /* */ }
  if (a.pending) a.pending.resolve(false);
  if (a.proc) { try { isWin ? a.proc.kill() : process.kill(-a.proc.pid, 'SIGKILL'); } catch { /* gone */ } }
  cleanup(a);
  update(a, { status: 'stopped' });
  return pub(a);
}
// the diff of one file: base version and the worktree version
async function fileDiff(id, file) {
  const a = get(id);
  const old = await git(a.worktree, ['show', `${a.base}:${file}`]);
  let neu = '';
  try { neu = await fsp.readFile(path.join(a.worktree, file), 'utf8'); } catch { /* deleted */ }
  return { old: old.ok ? old.stdout : '', new: neu, file };
}
async function files(id) { const a = get(id); const f = await changedFiles(a); update(a, { files: f }); return f; }
// Apply: the agent's changes into your working tree (uncommitted, for you to review); Merge: merge its branch
async function apply(id, how = 'apply') {
  const a = get(id);
  if (a.status !== 'done' && a.status !== 'stopped') return { error: 'Wait until the agent is done (or stop it)' };
  if (!a.commit) { const f = await changedFiles(a); if (f.length) await finish(a, a.walkthrough || '(stopped before the end)'); }
  if (!a.commit) return { error: 'The agent changed nothing' };
  if (how === 'merge') {
    if (a.head && a.base !== a.head) return { error: 'This agent started from your uncommitted changes: use Apply (Merge would commit those changes too)' };
    const m = await git(a.root, ['-c', 'user.name=Nova Agent', '-c', 'user.email=agent@nova.local', 'merge', '--no-ff', '-m', `Merge ${a.branch}`, a.branch]);
    if (!m.ok) return { error: (m.stderr || m.stdout).trim() };
  } else {
    const d = await git(a.root, ['diff', '--binary', a.base, a.commit]);
    const r = await git(a.root, ['apply', '--3way', '--whitespace=nowarn'], d.stdout);
    if (!r.ok) return { error: `The changes don't apply cleanly: ${r.stderr.trim()}` };
    // --3way stages what it applies: leave it unstaged for review, like any edit
    await git(a.root, ['reset', '-q']);
  }
  update(a, { status: 'merged' });
  return pub(a);
}
async function discard(id) {
  const a = get(id);
  if (a.ctl) a.ctl.stopped = true;
  cleanup(a);
  await git(a.root, ['worktree', 'remove', '--force', a.worktree]);
  await git(a.root, ['branch', '-D', a.branch]);
  update(a, { status: 'discarded' });
  return pub(a);
}
async function remove(id) {
  const a = get(id);
  if (!['merged', 'discarded'].includes(a.status)) await discard(id);
  await git(a.root, ['worktree', 'remove', '--force', a.worktree]).catch(() => {});
  agents.delete(id);
  const s = await stateFile(a.root);
  if (s) await fsp.rm(path.join(s.dir, 'shots', a.id), { recursive: true, force: true }).catch(() => {});
  await save(a.root);
  return { ok: true };
}

// a browser frame of a step, for the steps / walkthrough (only files in the agents' shots folder)
async function shot(id, file) {
  const a = get(id);
  const s = await stateFile(a.root);
  const dir = path.join(s.dir, 'shots', a.id);
  const f = path.resolve(String(file));
  if (!f.startsWith(dir + path.sep)) throw new Error('Not a screenshot of this agent');
  return `data:image/jpeg;base64,${(await fsp.readFile(f)).toString('base64')}`;
}

module.exports = {
  TOOLS, RUN, BR, get: (id) => agents.get(id), create, approvePlan, followUp, answer, stop, remove,
  _setSend(f) { sendFn = f; },
  register({ ipcMain, broadcast, send }) {
    sendFn = (ch, p) => (broadcast || send)(ch, p);
    const h = (name, fn) => ipcMain.handle(`agents:${name}`, async (_e, ...args) => { try { return await fn(...args); } catch (e) { return { error: e.message }; } });
    h('list', (root) => load(root));
    h('create', (root, opts) => create(root, opts));
    h('approvePlan', approvePlan);
    h('revisePlan', revisePlan);
    h('followUp', followUp);
    h('answer', answer);
    h('stop', stop);
    h('files', files);
    h('fileDiff', fileDiff);
    h('apply', apply);
    h('discard', discard);
    h('remove', remove);
    h('shot', shot);
    h('showBrowser', (id) => BR.show(id));
  },
  dispose() { for (const a of agents.values()) { if (a.ctl) a.ctl.stopped = true; cleanup(a); } }
};
