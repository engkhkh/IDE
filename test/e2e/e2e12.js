// Phase 12: pull requests against a local GitHub / Azure DevOps stand-in (real git repos behind it)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execFileSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
const { startForge } = require(path.join(APP, 'test', 'mock-forge.js'));
let step = 'start';
const ok = (name, cond, extra = '') => { step = name; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const env = { ...process.env, GIT_AUTHOR_NAME: 'Alice Smith', GIT_AUTHOR_EMAIL: 'alice@example.com', GIT_COMMITTER_NAME: 'Alice Smith', GIT_COMMITTER_EMAIL: 'alice@example.com' };

function makeRepos(dir, url) {
  const bare = path.join(dir, 'server.git'), work = path.join(dir, 'shop');
  const g = (cwd, ...a) => execFileSync('git', a, { cwd, env }).toString().trim();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  g(work, 'init', '-q', '-b', 'main');
  g(work, 'config', `url.${bare}.insteadOf`, url);
  g(work, 'remote', 'add', 'origin', url);
  fs.writeFileSync(path.join(work, 'README.md'), '# Shop\n');
  fs.writeFileSync(path.join(work, 'app.txt'), 'one\ntwo\n');
  g(work, 'add', '.'); g(work, 'commit', '-qm', 'Initial commit'); g(work, 'push', '-q', '-u', 'origin', 'main');
  // someone else's work, already on the server
  g(work, 'checkout', '-qb', 'contrib'); fs.writeFileSync(path.join(work, 'contrib.txt'), 'contributed line\n'); g(work, 'add', '.'); g(work, 'commit', '-qm', 'Contribution'); g(work, 'push', '-q', 'origin', 'contrib');
  g(work, 'checkout', '-qb', 'feature/login', 'main'); fs.writeFileSync(path.join(work, 'login.txt'), 'login\n'); g(work, 'add', '.'); g(work, 'commit', '-qm', 'Add login'); g(work, 'push', '-q', '-u', 'origin', 'feature/login');
  g(work, 'checkout', '-q', 'main'); g(work, 'branch', '-qD', 'contrib');
  return { bare, work, g: (...a) => g(work, ...a), gb: (...a) => g(bare, ...a) };
}

(async () => {
  const GH = makeRepos(path.join(W, 'p12gh'), 'https://github.com/acme/shop.git');
  const AZ = makeRepos(path.join(W, 'p12az'), 'https://dev.azure.com/contoso/Shop/_git/shop');
  const forge = await startForge({ github: { owner: 'acme', repo: 'shop', bare: GH.bare }, azure: { org: 'contoso', project: 'Shop', repo: 'shop', bare: AZ.bare } });
  // a pull request from a fork, with checks, a reviewer, labels, comments and a markdown description
  const [, seeded] = forge.ghCreate({ title: 'Contribution', head: 'contrib', base: 'main', author: 'bob', fork: 'bob/shop', requested: ['carol'], labels: [{ name: 'enhancement', color: '84b6eb' }],
    body: 'Adds **one** line.\n\n- first point\n- uses `contrib.txt`\n\nSee [the docs](https://example.com/docs).\n\n<img src=x onerror="window.__xss=1">' });
  forge.state.gh.statuses[seeded.head.sha] = [{ context: 'ci/build', state: 'success', description: 'Build passed' }];
  forge.state.gh.runs[seeded.head.sha] = [{ name: 'unit tests', status: 'completed', conclusion: 'failure', html_url: 'https://example.com/run/1' }];
  forge.state.gh.comments[1] = [{ id: 1, user: { login: 'carol' }, body: 'Can you add a test?', created_at: '2026-11-19T10:00:00Z' }];
  forge.state.gh.codeComments[1] = [{ path: 'contrib.txt', line: 1, body: 'Typo here?', user: { login: 'carol' }, created_at: '2026-11-19T11:00:00Z' }];

  const ud = path.join(W, 'ud12-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, githubApiUrl: forge.githubApiUrl, azureDevOpsUrl: forge.azureDevOpsUrl }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', PATH: process.env.PATH } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; window.alert = (m) => { window.__alert = m; }; });
  const wait = (ms) => page.waitForTimeout(ms);
  const details = () => page.textContent('#prDetails');
  const items = () => page.$$eval('#prList .pr-item', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const idle = () => page.waitForFunction(() => !/Loading|Fetching/.test($('#prDetails').innerText + $('#prList').innerText), null, { timeout: 20000 }).catch(() => {}).then(() => wait(300));

  const gitMenu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'Git').submenu.items.map((i) => i.label));
  ok('Git menu: View Pull Requests, New Pull Request, Accounts', ['View Pull Requests', 'New Pull Request...', 'Accounts...'].every((l) => gitMenu.includes(l)));

  // 1) not signed in -> sign in
  await page.evaluate((p) => openFolder(p), GH.work);
  await page.waitForFunction(() => gitState.status && gitState.status.repo, null, { timeout: 20000 });
  await page.evaluate(() => commands.pullRequests());
  await page.waitForSelector('#prSignIn', { timeout: 15000 }).catch(() => {});
  ok('not signed in: the window asks to sign in', /Sign in to GitHub/.test(await page.textContent('#prList')), (await page.textContent('#prList')).slice(0, 80));
  ok('the window names the repository', (await page.textContent('#prTitle')) === 'Pull Requests · GitHub · acme/shop');
  await page.click('#prSignIn');
  await page.waitForSelector('.pr-acc[data-provider="github"]');
  ok('Accounts: GitHub marked as used by this repository', await page.$eval('.pr-acc[data-provider="github"]', (e) => e.classList.contains('here') && /Not signed in/.test(e.innerText)));
  await page.fill('.pr-acc[data-provider="github"] .pr-token', 'wrong-token');
  await page.click('.pr-acc[data-provider="github"] button.primary');
  await page.waitForFunction(() => /✖/.test(document.querySelector('.pr-acc[data-provider="github"] .pr-acc-msg').textContent), null, { timeout: 10000 }).catch(() => {});
  ok('a wrong token is refused', /✖ Not signed in/.test(await page.textContent('.pr-acc[data-provider="github"] .pr-acc-msg')));
  await page.fill('.pr-acc[data-provider="github"] .pr-token', 'good-token');
  await page.click('.pr-acc[data-provider="github"] button.primary');
  await page.waitForFunction(() => /✔/.test(document.querySelector('.pr-acc[data-provider="github"] .pr-acc-msg').textContent), null, { timeout: 10000 }).catch(() => {});
  ok('a good token signs in (as alice)', /✔ Signed in as alice/.test(await page.textContent('.pr-acc[data-provider="github"] .pr-acc-msg')));
  const acc = fs.readFileSync(path.join(ud, 'accounts.json'), 'utf8');
  ok('the token is not stored as plain text', !acc.includes('good-token') && /github\|github\.com/.test(acc));
  await page.click('.dlg button.primary');

  // 2) list + details
  await page.waitForFunction(() => document.querySelectorAll('#prList .pr-item').length === 1, null, { timeout: 15000 }).catch(() => {});
  await idle();
  ok('the list shows the open pull request', (await items()).length === 1 && /#1 Contribution/.test((await items())[0]) && /bob · contrib → main/.test((await items())[0]), (await items()).join(' | '));
  let d = await details();
  ok('details: who, from where, into what', /Contribution #1/.test(d) && /bob wants to merge contrib into main/.test(d) && /from bob\/shop/.test(d), d.replace(/\s+/g, ' ').slice(0, 140));
  ok('checks: one passed, one failed', /Some checks failed \(2\)/.test(d) && /ci\/build — Build passed/.test(d) && /unit tests/.test(d));
  ok('reviewers + labels', /carol · Review pending/.test(d) && /enhancement/.test(d));
  const md = await page.evaluate(() => { const m = document.querySelector('#prBody .pr-md'); return { b: !!m.querySelector('b'), li: m.querySelectorAll('li').length, code: !!m.querySelector('code'), a: !!m.querySelector('a[data-href="https://example.com/docs"]'), img: !!m.querySelector('img'), xss: !!window.__xss }; });
  ok('the description is rendered Markdown', md.b && md.li === 2 && md.code && md.a, JSON.stringify(md));
  ok('...and HTML in it stays text (no script can run)', !md.img && !md.xss);
  ok('conversation: comment + code comment', /carol commented/.test(d) && /Can you add a test\?/.test(d) && /commented on contrib\.txt:1/.test(d) && /Typo here\?/.test(d));
  // files + diff
  await page.click('#prTabs button[data-tab="files"]');
  await page.waitForSelector('.pr-file', { timeout: 20000 }).catch(() => {});
  const fileRows = await page.$$eval('.pr-file', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  ok('Files: fetched with git, with +/- counts', fileRows.length === 1 && /^A contrib\.txt.*\+1 −0$/.test(fileRows[0]) && /Files \(1\)/.test(await page.textContent('#prTabs')), fileRows.join(' | '));
  await page.click('.pr-file');
  await page.waitForSelector('#diffView:not(.hidden)', { timeout: 5000 }).catch(() => {});
  ok('clicking a file shows its diff', await page.evaluate(() => gitState.diff && gitState.diff.modifiedModel.getValue() === 'contributed line\n' && gitState.diff.originalModel.getValue() === '' && /#1 Contribution/.test($('#diffTitle').textContent)));
  await page.click('#diffClose');
  await page.click('#prTabs button[data-tab="commits"]');
  await wait(300);
  ok('Commits tab', /Contribution · Alice Smith/.test(await page.textContent('#prBody')) && /Commits \(1\)/.test(await page.textContent('#prTabs')));
  // comment + approve
  await page.click('#prTabs button[data-tab="overview"]');
  await page.fill('#prComment', 'Thanks, **merging** soon');
  await page.focus('#prComment');
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => /merging/.test($('#prBody').innerText), null, { timeout: 10000 }).catch(() => {});
  ok('Comment (Ctrl+Enter) posts and shows up', (forge.state.gh.comments[1] || []).some((c) => c.body === 'Thanks, **merging** soon') && await page.evaluate(() => [...document.querySelectorAll('#prBody .pr-md b')].some((b) => b.textContent === 'merging')));
  await page.click('.pr-actions button:text-is("Review ▾")');
  await page.click('#ctxMenu div:text-is("Approve")');
  await page.waitForFunction(() => /alice · Approved/.test($('#prDetails').innerText), null, { timeout: 10000 }).catch(() => {});
  ok('Approve: shows as approved review', /alice · Approved/.test(await details()) && /alice approved/.test(await details()));
  // checkout (fork -> pr/1)
  await page.click('.pr-actions button:text-is("Checkout")');
  await page.waitForFunction(() => gitState.status.branch === 'pr/1', null, { timeout: 15000 }).catch(() => {});
  ok('Checkout of a fork pull request: branch pr/1 with its files', GH.g('rev-parse', '--abbrev-ref', 'HEAD') === 'pr/1' && fs.existsSync(path.join(GH.work, 'contrib.txt')));
  await shot();
  async function shot() { await page.screenshot({ path: path.join(W, 'p12-pull-request.png') }); }

  // 3) create a pull request from a branch that is not pushed yet
  GH.g('checkout', '-q', '-b', 'feature/search', 'main');
  fs.writeFileSync(path.join(GH.work, 'search.txt'), 'search\n');
  GH.g('add', '.'); GH.g('commit', '-qm', 'Add search', '-m', 'Searches products by name.');
  await page.evaluate(() => refreshGit());
  await wait(800);
  await page.evaluate(() => commands.newPullRequest());
  await page.waitForSelector('#prNewTitle', { timeout: 10000 });
  const form = await page.evaluate(() => ({ title: $('#prNewTitle').value, body: $('#prNewBody').value, target: $('#prNewTarget').value, note: (document.querySelector('.pr-note') || {}).textContent || '' }));
  ok('New Pull Request: title/description from the commit, target main', form.title === 'Add search' && form.body === 'Searches products by name.' && form.target === 'main', JSON.stringify(form));
  ok('...and says the branch will be pushed first', /feature\/search is not on origin yet: it will be pushed first/.test(form.note));
  await page.click('#prCreateBtn');
  await page.waitForFunction(() => PR.open && PR.selected === 2 && /Add search #2/.test($('#prDetails').innerText), null, { timeout: 20000 }).catch(() => {});
  ok('Create pushes the branch and opens the new pull request', GH.gb('rev-parse', 'refs/heads/feature/search') === GH.g('rev-parse', 'HEAD') && /Add search #2/.test(await details()) && /alice wants to merge feature\/search into main/.test(await details()));
  await page.waitForFunction(() => !$('#stPr').classList.contains('hidden'), null, { timeout: 10000 }).catch(() => {});
  ok('status bar shows the pull request of the current branch', (await page.textContent('#stPr')) === '⇄ #2');
  // merge (squash)
  await page.click('.pr-actions button:text-is("Merge ▾")');
  await page.click('#ctxMenu div:text-is("Squash and Merge")');
  await page.waitForFunction(() => /Merged/.test($('#prDetails .pr-sub').innerText), null, { timeout: 20000 }).catch(() => {});
  await wait(800);
  ok('Squash and Merge: merged on the server, fetched locally', GH.gb('log', '-1', '--format=%s', 'main') === 'Add search (#2)' && GH.g('log', '-1', '--format=%s', 'origin/main') === 'Add search (#2)' && /Merged/.test(await page.textContent('#prDetails .pr-sub')));
  await page.waitForFunction(() => $('#stPr').classList.contains('hidden'), null, { timeout: 10000 }).catch(() => {});
  ok('...and the status bar item goes away', await page.evaluate(() => $('#stPr').classList.contains('hidden')));
  // close + reopen #1
  await page.selectOption('#prFilter', 'open');
  await idle();
  await page.click('#prList .pr-item[data-n="1"]');
  await idle();
  await page.click('.pr-actions button:text-is("Close")');
  await page.waitForFunction(() => PR.filter === 'all' && /Closed/.test($('#prDetails .pr-sub').innerText), null, { timeout: 10000 }).catch(() => {});
  ok('Close', forge.state.gh.prs.find((p) => p.number === 1).state === 'closed' && /Closed/.test(await page.textContent('#prDetails .pr-sub')));
  await page.click('.pr-actions button:text-is("Reopen")');
  await page.waitForFunction(() => /Open/.test($('#prDetails .pr-sub').innerText), null, { timeout: 10000 }).catch(() => {});
  ok('Reopen', forge.state.gh.prs.find((p) => p.number === 1).state === 'open');
  const all = await items();
  ok('filter All shows open + merged', all.length === 2 && all.some((x) => /#2 Add search/.test(x)), all.join(' | '));
  // "Create a Pull Request" link in Git Changes after pushing a branch
  await page.click('#prClose');
  GH.g('checkout', '-q', '-b', 'feature/cart', 'origin/main');
  fs.writeFileSync(path.join(GH.work, 'cart.txt'), 'cart\n'); GH.g('add', '.'); GH.g('commit', '-qm', 'Add cart'); GH.g('push', '-q', '-u', 'origin', 'feature/cart');
  await page.evaluate(() => { showSide('git'); refreshGit(); });
  await page.waitForSelector('#gitCreatePr', { timeout: 15000 }).catch(() => {});
  ok('Git Changes offers "Create a Pull Request" for a pushed branch', !!(await page.$('#gitCreatePr')));
  await page.click('#gitCreatePr');
  await page.waitForSelector('#prNewTitle', { timeout: 10000 }).catch(() => {});
  ok('...which opens the dialog (nothing to push)', (await page.inputValue('#prNewTitle')) === 'Add cart' && !(await page.$('.pr-note')));
  await page.click('.dlg button:text-is("Cancel")');

  // 4) Azure DevOps
  await page.evaluate((p) => openFolder(p), AZ.work);
  await page.waitForFunction((p) => gitState.status && gitState.status.root === p, AZ.work, { timeout: 20000 });
  await page.evaluate(() => commands.gitAccounts());
  await page.waitForSelector('.pr-acc[data-provider="azure"]');
  ok('Accounts: Azure DevOps marked for this repository', await page.$eval('.pr-acc[data-provider="azure"]', (e) => e.classList.contains('here')));
  await page.fill('.pr-acc[data-provider="azure"] .pr-token', 'good-token');
  await page.click('.pr-acc[data-provider="azure"] button.primary');
  await page.waitForFunction(() => /✔/.test(document.querySelector('.pr-acc[data-provider="azure"] .pr-acc-msg').textContent), null, { timeout: 10000 }).catch(() => {});
  ok('Azure DevOps sign-in (PAT)', /✔ Signed in as Alice Smith/.test(await page.textContent('.pr-acc[data-provider="azure"] .pr-acc-msg')));
  await page.click('.dlg button.primary');
  AZ.g('checkout', '-q', 'feature/login');
  await page.evaluate(() => refreshGit());
  await wait(600);
  await page.evaluate(() => commands.newPullRequest());
  await page.waitForSelector('#prNewTitle', { timeout: 10000 });
  await page.check('#prNewDraft');
  await page.click('#prCreateBtn');
  await page.waitForFunction(() => PR.open && PR.selected === 100, null, { timeout: 20000 }).catch(() => {});
  await idle();
  d = await details();
  ok('Azure DevOps: create a draft pull request', /Add login #100/.test(d) && /Draft/.test(await page.textContent('#prDetails .pr-sub')) && (await page.textContent('#prTitle')) === 'Pull Requests · Azure DevOps · contoso/Shop/shop', d.replace(/\s+/g, ' ').slice(0, 100));
  await page.click('.pr-actions button:text-is("Review ▾")');
  await page.click('#ctxMenu div:text-is("Approve")');
  await page.waitForFunction(() => /Alice Smith · Approved/.test($('#prDetails').innerText), null, { timeout: 10000 }).catch(() => {});
  ok('Azure DevOps: approve (vote)', /Alice Smith · Approved/.test(await details()));
  await page.click('.pr-actions button:text-is("Merge ▾")');
  await page.click('#ctxMenu div:text-is("Create a Merge Commit")');
  await page.waitForFunction(() => /Merged/.test($('#prDetails .pr-sub').innerText), null, { timeout: 20000 }).catch(() => {});
  ok('Azure DevOps: complete (merge commit)', /^Merged PR 100: Add login$/.test(AZ.gb('log', '-1', '--format=%s', 'main')) && AZ.gb('log', '-1', '--format=%p', 'main').split(' ').length === 2);

  console.log(errors.length ? `PAGE ERRORS:\n${errors.join('\n')}` : 'PAGE ERRORS: none');
  await app.close();
  await forge.close();
})().catch((e) => { console.log(`TEST CRASHED at "${step}": ${e.message}`); process.exit(1); });
