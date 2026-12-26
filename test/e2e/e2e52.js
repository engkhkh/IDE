// Phase 52: Agent Manager — start agents from the view, plan review (approve), command OK, walkthrough, changed files
// with a diff, two agents at once in separate worktrees, follow-up, Apply to the working tree, Merge, Discard, status bar.
// Uses the scripted stand-in AI of test/agent-mock.js on port 18653.
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = process.env.NOVA_APP || path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const mock = await require(path.join(APP, 'test', 'agent-mock.js')).start(18653);
  const D = path.join(W, 'p52');
  fs.rmSync(D, { recursive: true, force: true });
  const P = path.join(D, 'calc');
  fs.mkdirSync(P, { recursive: true });
  const w = (f, t) => fs.writeFileSync(path.join(P, f), t);
  w('calc.js', 'const add = (a, b) => a + b;\nmodule.exports = { add };\n');
  w('test.js', "const assert = require('assert');\nconst calc = require('./calc');\nassert.strictEqual(calc.add(1, 2), 3);\nconsole.log('ok');\n");
  w('README.md', '# Calc\n');
  execSync('git init -q -b main && git -c user.name=t -c user.email=t@t add -A && git -c user.name=t -c user.email=t@t commit -qm init', { cwd: P });

  const ud = path.join(W, 'ud52-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false, aiProvider: 'localai', aiBaseUrl: 'http://127.0.0.1:18653/v1', aiModel: 'agent-model' }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [P] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  await page.evaluate(() => { window.confirm = () => true; });
  const bw = await app.browserWindow(page); await bw.evaluate((x) => { x.show(); x.focus(); x.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  await page.waitForFunction((p) => state.root === p, P, { timeout: 30000 }).catch(() => {});
  const agent = (n) => page.evaluate((k) => AGM.list.find((a) => a.n === k), n);
  const waitStatus = (n, st, ms = 30000) => page.waitForFunction(([k, s]) => { const a = AGM.list.find((x) => x.n === k); return a && s.split('|').includes(a.status); }, [n, st], { timeout: ms }).then(() => true, () => false);

  // ---------- agent 1: plan first, ask before commands ----------
  await page.keyboard.press('Control+Alt+M');
  await page.waitForSelector('#agmView:not(.hidden)', { timeout: 10000 }).catch(() => {});
  ok('Ctrl+Alt+M opens the Agent Manager', await page.evaluate(() => !$('#agmView').classList.contains('hidden')));
  await page.fill('#agmTask', 'Add a multiply function to calc.js with a test');
  await page.click('#agmStart');
  ok('…Start Agent: agent 1 plans in its own worktree and branch', await waitStatus(1, 'planning|review-plan') && /^nova\/agent-1-/.test((await agent(1)).branch) && fs.existsSync((await agent(1)).worktree), JSON.stringify(await agent(1)).slice(0, 160));
  ok('…the plan arrives for review (rendered Markdown)', await waitStatus(1, 'review-plan') && await page.evaluate(() => /<h2[^>]*>Plan<\/h2>/.test(($('#agmPlan') || {}).innerHTML || '') && !!$('#agmApprove')));
  ok('…the status bar says 1 to review', await page.evaluate(() => /1 to review/.test($('#agmStatus').textContent)), await page.evaluate(() => $('#agmStatus').textContent));
  await page.fill('#agmComment', 'keep it small');
  await page.click('#agmApprove');
  ok('Approve: it implements, then asks before running "node test.js"', await waitStatus(1, 'waiting') && await page.evaluate(() => /node test\.js/.test($('.agm-ask pre').textContent)));
  await page.click('#agmAllow');
  ok('…Allow: it runs the tests and finishes with a walkthrough', await waitStatus(1, 'done') && await page.evaluate(() => AGM.tab === 'walk' && /Verified: <code>node test\.js<\/code> → passed/.test($('#agmWalk').innerHTML)));
  ok('…your working tree is untouched', !/multiply/.test(fs.readFileSync(path.join(P, 'calc.js'), 'utf8')) && execSync('git status --porcelain', { cwd: P }).toString().trim() === '');
  await page.click('.agm-tabs [data-tab="files"]');
  const files = await page.evaluate(() => [...$$('#agmBody .agm-file')].map((f) => f.textContent.trim()));
  ok('Changes: the files it changed', JSON.stringify(files) === '["M calc.js","M test.js"]', files.join(','));
  await page.click('#agmBody .agm-file[data-file="calc.js"]');
  await page.waitForFunction(() => !$('#diffView').classList.contains('hidden'), null, { timeout: 10000 }).catch(() => {});
  ok('…a file opens as a diff against where the agent started', await page.evaluate(() => /Agent 1 .* vs where it started/.test($('#diffTitle').textContent) && /const multiply/.test(gitState.diff.modifiedModel.getValue()) && !/multiply/.test(gitState.diff.originalModel.getValue())));
  await wait(1000);
  await page.evaluate(() => closeDiff());
  await page.click('.agm-tabs [data-tab="steps"]');
  const steps = await page.evaluate(() => [...$$('#agmBody .agm-step summary')].map((s) => s.textContent));
  ok('Steps: every tool call with its input', steps.length === 4 && /read_file calc\.js/.test(steps[0]) && /run_command node test\.js/.test(steps[3]), steps.join(' | '));

  // ---------- agents 2 and 3 at once, no plan, commands allowed ----------
  await page.selectOption('#agmMode', 'run');
  await page.selectOption('#agmCmds', 'auto');
  await page.fill('#agmTask', 'Write usage docs and link them from the README');
  await page.click('#agmStart');
  await page.waitForFunction(() => AGM.list.some((x) => x.n === 2) && !$('#agmStart').disabled, null, { timeout: 15000 }).catch(() => {});
  await page.fill('#agmTask', 'Add a multiply function to calc.js with a test (second try)');
  await page.click('#agmStart');
  ok('Two more agents work at the same time, each in its own worktree', await waitStatus(2, 'done') && await waitStatus(3, 'done') && (await agent(2)).worktree !== (await agent(3)).worktree && !fs.existsSync(path.join((await agent(3)).worktree, 'docs')));
  ok('…the list shows all three', await page.evaluate(() => $$('#agmList .agm-item').length === 3));
  // follow-up on agent 1
  await page.click('#agmList .agm-item[data-agent="' + (await agent(1)).id + '"]');
  await page.click('.agm-tabs [data-tab="walk"]');
  await page.fill('#agmFollow', 'Please also divide');
  await page.click('#agmFollowGo');
  ok('Follow-up: agent 1 continues on its branch', await page.waitForFunction(() => { const a = AGM.list.find((x) => x.n === 1); return a.status === 'done' && /divide/.test(a.walkthrough); }, null, { timeout: 30000 }).then(() => true, () => false) && /divide/.test(fs.readFileSync(path.join((await agent(1)).worktree, 'calc.js'), 'utf8')));
  // apply agent 1, merge agent 2, discard agent 3
  await page.click('#agmApply');
  await page.waitForFunction(() => AGM.list.find((x) => x.n === 1).status === 'merged', null, { timeout: 15000 }).catch(() => {});
  const calc = fs.readFileSync(path.join(P, 'calc.js'), 'utf8');
  ok('Apply: the changes land in your working tree, uncommitted, and the tests pass', /multiply[\s\S]*divide/.test(calc) && / M calc\.js/.test(execSync('git status --porcelain', { cwd: P }).toString()) && /ok/.test(execSync('node test.js', { cwd: P }).toString()));
  execSync('git -c user.name=t -c user.email=t@t commit -qam "agent 1"', { cwd: P });
  await page.click('#agmList .agm-item[data-agent="' + (await agent(2)).id + '"]');
  await page.click('#agmMerge');
  await page.waitForFunction(() => AGM.list.find((x) => x.n === 2).status === 'merged', null, { timeout: 15000 }).catch(() => {});
  ok('Merge: agent 2\'s branch is merged', /^Merge nova\/agent-2-/.test(execSync('git log -1 --format=%s', { cwd: P }).toString()) && fs.existsSync(path.join(P, 'docs', 'USAGE.md')));
  await page.click('#agmList .agm-item[data-agent="' + (await agent(3)).id + '"]');
  const wt3 = (await agent(3)).worktree;
  await page.click('#agmDiscard');
  await page.waitForFunction(() => AGM.list.find((x) => x.n === 3).status === 'discarded', null, { timeout: 15000 }).catch(() => {});
  ok('Discard: agent 3\'s worktree and branch are gone', !fs.existsSync(wt3) && !/agent-3/.test(execSync('git branch', { cwd: P }).toString()));
  await page.keyboard.press('Escape');
  ok('Esc closes the view; the status bar has nothing left to review', await page.evaluate(() => $('#agmView').classList.contains('hidden') && $('#agmStatus').classList.contains('hidden')));

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  mock.close();
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 15000))]);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
