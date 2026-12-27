// Phase 52: Agent Manager — agents in their own git worktrees and branches, plan → approve → implement → walkthrough,
// commands asked / allowed, several agents at once, follow-ups, apply / merge / discard; tools stay inside the worktree.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova52-'));
const settingsMod = require('../main/settings');
settingsMod.read = async () => ({ aiProvider: 'localai', aiBaseUrl: 'http://127.0.0.1:18652/v1', aiModel: 'agent-model' });
const M = require('../main/agentmgr');
const handlers = {};
const events = [];
M.register({ ipcMain: { handle: (n, f) => { handlers[n] = f; } }, send: (ch, p) => events.push(p), broadcast: (ch, p) => events.push(p) });
const call = (n, ...a) => handlers[`agents:${n}`]({}, ...a);

function repo() {
  const root = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const w = (f, t) => fs.writeFileSync(path.join(root, f), t);
  w('calc.js', 'const add = (a, b) => a + b;\nmodule.exports = { add };\n');
  w('test.js', "const assert = require('assert');\nconst calc = require('./calc');\nassert.strictEqual(calc.add(1, 2), 3);\nconsole.log('ok');\n");
  w('README.md', '# Calc\n');
  execSync('git init -q && git -c user.name=t -c user.email=t@t add -A && git -c user.name=t -c user.email=t@t commit -qm init', { cwd: root });
  return root;
}
const until = async (id, pred, ms = 20000) => { const end = Date.now() + ms; for (;;) { const a = (await call('list', events.find((e) => e.id === id).root)).find((x) => x.id === id); if (pred(a)) return a; if (Date.now() > end) throw new Error(`timeout: ${a.status} ${a.error || ''}`); await new Promise((r) => setTimeout(r, 100)); } };

let ai;
test.before(async () => { ai = await require('./agent-mock').start(18652); });
test.after(() => ai.close());

test('tools stay inside the worktree', async () => {
  const a = { worktree: fs.mkdtempSync(path.join(tmp, 'wt-')) };
  fs.writeFileSync(path.join(a.worktree, 'x.txt'), 'one\ntwo\n');
  assert.match(await M.RUN.read_file(a, { path: 'x.txt' }), /^x\.txt \(lines 1-2 of 2\)\n {4}1 {2}one\n {4}2 {2}two$/);
  await assert.rejects(M.RUN.read_file(a, { path: '../outside.txt' }), /outside the project/);
  await assert.rejects(M.RUN.edit_file(a, { path: 'x.txt', old_text: 'zzz', new_text: 'q' }), /was not found/);
  assert.strictEqual(await M.RUN.edit_file(a, { path: 'x.txt', old_text: 'two', new_text: 'TWO' }), 'Edited x.txt');
  assert.strictEqual(await M.RUN.edit_file(a, { path: 'sub/new.txt', old_text: '', new_text: 'n' }), 'Created sub/new.txt');
  assert.match(await M.RUN.search(a, { query: 'TWO' }), /^x\.txt:2: TWO$/);
  assert.match(await M.RUN.run_command(a, { command: 'echo hi && exit 3' }), /^exit code 3\nhi/);
});

test('plan → approve → implement in a worktree → walkthrough and commit; the main tree is untouched; apply', async () => {
  const root = repo();
  fs.writeFileSync(path.join(root, 'notes.txt'), 'my uncommitted note\n');
  const a0 = await call('create', root, { task: 'Add a multiply function to calc.js with a test', mode: 'plan', commands: 'ask' });
  assert.ok(!a0.error, a0.error);
  assert.match(a0.branch, /^nova\/agent-1-add-a-multiply-function-to-cal$/);
  assert.ok(fs.existsSync(path.join(a0.worktree, 'calc.js')), 'the worktree is there');
  assert.ok(fs.existsSync(path.join(a0.worktree, 'notes.txt')), 'uncommitted (untracked) files go along');
  let a = await until(a0.id, (x) => x.status === 'review-plan');
  assert.match(a.plan, /## Plan[\s\S]*multiply/);
  assert.deepStrictEqual(a.steps.filter((s) => s.kind === 'tool').map((s) => s.tool), ['read_file']);
  assert.ok(ai.calls.at(-1).tools.every((t) => ['list_files', 'read_file', 'search', 'browser_open', 'browser_read', 'browser_scroll', 'browser_screenshot'].includes(t.function.name)), 'planning: read-only tools');
  assert.match((await call('approvePlan', a.id, 'keep it small')).status, /working/);
  a = await until(a.id, (x) => x.status === 'waiting');
  assert.deepStrictEqual(a.pending, { tool: 'run_command', input: { command: 'node test.js' } });
  await call('answer', a.id, true);
  a = await until(a.id, (x) => x.status === 'done');
  assert.match(a.walkthrough, /Verified: `node test.js` → passed/);
  assert.deepStrictEqual(a.files.map((f) => `${f.status} ${f.path}`).sort(), ['M calc.js', 'M test.js']);
  assert.ok(a.commit);
  assert.match(execSync(`git log -1 --format=%s ${a.branch}`, { cwd: root }).toString(), /^Agent: Add a multiply function/);
  assert.strictEqual(fs.readFileSync(path.join(root, 'calc.js'), 'utf8'), 'const add = (a, b) => a + b;\nmodule.exports = { add };\n', 'your working tree is untouched');
  const d = await call('fileDiff', a.id, 'calc.js');
  assert.ok(!/multiply/.test(d.old) && /const multiply/.test(d.new));
  // follow-up continues on the same branch
  await call('followUp', a.id, 'Please also divide');
  a = await until(a.id, (x) => x.status === 'done' && /divide/.test(x.walkthrough));
  assert.match(fs.readFileSync(path.join(a.worktree, 'calc.js'), 'utf8'), /divide/);
  // apply: your working tree gets the changes, unstaged
  assert.strictEqual((await call('apply', a.id, 'apply')).status, 'merged');
  assert.match(fs.readFileSync(path.join(root, 'calc.js'), 'utf8'), /multiply[\s\S]*divide/);
  assert.match(execSync('git status --porcelain', { cwd: root }).toString(), / M calc\.js/);
  execSync('node test.js', { cwd: root });
  assert.strictEqual(fs.readFileSync(path.join(root, 'notes.txt'), 'utf8'), 'my uncommitted note\n');
});

test('two agents at once in separate worktrees; run without a plan; commands always allowed; merge and discard', async () => {
  const root = repo();
  const [x, y] = await Promise.all([
    call('create', root, { task: 'Add a multiply function to calc.js with a test', mode: 'run', commands: 'auto' }),
    call('create', root, { task: 'Write usage docs and link them from the README', mode: 'run', commands: 'auto' })
  ]);
  assert.notStrictEqual(x.worktree, y.worktree);
  const [ax, ay] = await Promise.all([until(x.id, (a) => a.status === 'done'), until(y.id, (a) => a.status === 'done')]);
  assert.ok(!ax.plan && !ay.plan, 'no plan in run mode');
  assert.deepStrictEqual(ay.files.map((f) => `${f.status} ${f.path}`).sort(), ['A docs/USAGE.md', 'M README.md']);
  assert.ok(!fs.existsSync(path.join(x.worktree, 'docs')), 'agent 1 does not see agent 2\'s files');
  assert.strictEqual((await call('apply', ay.id, 'merge')).status, 'merged');
  assert.match(execSync('git log -1 --format=%s', { cwd: root }).toString(), /^Merge nova\/agent-\d+-write-usage-docs/);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'USAGE.md')));
  assert.strictEqual((await call('discard', ax.id)).status, 'discarded');
  assert.ok(!fs.existsSync(ax.worktree));
  assert.ok(!execSync('git branch', { cwd: root }).toString().includes(ax.branch));
  // the list survives (agents.json)
  const list = await call('list', root);
  assert.deepStrictEqual(list.map((a) => a.status).sort(), ['discarded', 'merged']);
});

test('an agent cannot read outside its worktree; Stop ends a running command; commands can be denied', async () => {
  const root = repo();
  const e = await call('create', root, { task: 'escape the folder', mode: 'run', commands: 'auto' });
  const ae = await until(e.id, (a) => a.status === 'done');
  assert.match(ae.steps[0].result, /outside the project/);
  const s = await call('create', root, { task: 'something slow', mode: 'run', commands: 'auto' });
  await until(s.id, (a) => a.steps.length === 0 && a.status === 'working');
  await new Promise((r) => setTimeout(r, 800));
  const t0 = Date.now();
  assert.strictEqual((await call('stop', s.id)).status, 'stopped');
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(Date.now() - t0 < 5000);
  const n = await call('create', root, { task: 'Add a multiply function to calc.js with a test', mode: 'run', commands: 'ask' });
  await until(n.id, (a) => a.status === 'waiting');
  await call('answer', n.id, false);
  const an = await until(n.id, (a) => a.status === 'done');
  assert.ok(an.steps.some((st) => st.tool === 'run_command' && st.isError && /did not allow/.test(st.result)));
  assert.match(an.walkthrough, /FAILED/, 'the agent saw the command was not run');
  const nv = await call('create', root, { task: 'Add a multiply function to calc.js with a test', mode: 'run', commands: 'never' });
  await until(nv.id, (a) => a.status === 'done');
  assert.ok(!ai.calls.at(-1).tools.some((t) => t.function.name === 'run_command'), 'no run_command tool');
});
