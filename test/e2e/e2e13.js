// Phase 13: work items (GitHub Issues + Azure Boards) against the local stand-in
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
  g(work, 'init', '-q', '-b', 'main'); g(work, 'config', `url.${bare}.insteadOf`, url); g(work, 'remote', 'add', 'origin', url);
  fs.writeFileSync(path.join(work, 'README.md'), '# Shop\n'); fs.writeFileSync(path.join(work, 'login.txt'), 'login v1\n');
  g(work, 'add', '.'); g(work, 'commit', '-qm', 'Initial commit'); g(work, 'push', '-q', '-u', 'origin', 'main');
  return { bare, work, g: (...a) => g(work, ...a), gb: (...a) => g(bare, ...a) };
}

(async () => {
  const GH = makeRepos(path.join(W, 'p13gh'), 'https://github.com/acme/shop.git');
  const AZ = makeRepos(path.join(W, 'p13az'), 'https://dev.azure.com/contoso/Shop/_git/shop');
  const forge = await startForge({ github: { owner: 'acme', repo: 'shop', bare: GH.bare }, azure: { org: 'contoso', project: 'Shop', repo: 'shop', bare: AZ.bare } });
  forge.ghCreateIssue({ title: 'Login fails', body: 'Login **fails** when the password has spaces.\n\n- open login\n- type `a b`', assignees: ['alice'], labels: ['bug'], author: 'carol' });
  forge.ghCreateIssue({ title: 'Add dark mode', author: 'bob', body: 'cc @alice' });
  forge.state.gh.comments[1] = [{ id: 1, user: { login: 'carol' }, body: 'Happens on Windows only', created_at: '2026-11-19T10:00:00Z' }];
  // a pull request that mentions #1
  GH.g('checkout', '-qb', 'wip'); fs.writeFileSync(path.join(GH.work, 'wip.txt'), 'wip\n'); GH.g('add', '.'); GH.g('commit', '-qm', 'WIP'); GH.g('push', '-q', 'origin', 'wip'); GH.g('checkout', '-q', 'main'); GH.g('branch', '-qD', 'wip');
  forge.ghCreate({ title: 'Work in progress', head: 'wip', base: 'main', author: 'bob' });
  forge.state.gh.timeline[1] = [{ event: 'cross-referenced', source: { issue: { number: 3, title: 'Work in progress', state: 'open', html_url: 'x', pull_request: {} } } }];
  forge.azCreateItem({ type: 'Bug', title: 'Crash on checkout', assignedTo: 'Alice Smith', description: '<div>The app <b>crashes</b> when the cart is empty.</div><ul><li>Open cart</li><li>Checkout</li></ul>', state: 'Active', tags: 'checkout; p1' });
  forge.azCreateItem({ type: 'Task', title: 'Update docs', createdBy: 'Bob' });

  const ud = path.join(W, 'ud13-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, githubApiUrl: forge.githubApiUrl, azureDevOpsUrl: forge.azureDevOpsUrl }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; window.alert = (m) => { window.__alert = m; }; });
  const wait = (ms) => page.waitForTimeout(ms);
  const idle = () => page.waitForFunction(() => !/Loading/.test($('#wiDetails').innerText + $('#wiList').innerText), null, { timeout: 20000, polling: 200 }).catch(() => {}).then(() => wait(300));
  const items = () => page.$$eval('#wiList .wi-item', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const details = () => page.textContent('#wiDetails');
  const menuPick = async (btn, label) => { await page.click(`.pr-actions button:text-is("${btn}")`); await page.click(`#ctxMenu div:text-is(${JSON.stringify(label)})`); };

  const gitMenu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'Git').submenu.items.map((i) => i.label));
  ok('Git menu: View Work Items, New Work Item', gitMenu.includes('View Work Items') && gitMenu.includes('New Work Item...'));

  // ---------- GitHub Issues ----------
  await page.evaluate((p) => openFolder(p), GH.work);
  await page.waitForFunction(() => gitState.status && gitState.status.repo, null, { timeout: 20000 });
  ok('sign in once, for pull requests and work items', (await page.evaluate((r) => api.pr.signIn('github', 'github.com', 'good-token', r), GH.work)).ok);
  await page.evaluate(() => commands.workItems());
  await page.waitForSelector('#wiView:not(.hidden)');
  await idle();
  ok('Work Items window for the repository', (await page.textContent('#wiTitle')) === 'Work Items · GitHub · acme/shop');
  const queries = await page.$$eval('#wiQuery option', (o) => o.map((x) => x.textContent));
  ok('GitHub queries', queries.join('|') === 'Assigned to me|Created by me|Mentioning me|All open|Recently closed', queries.join('|'));
  let it = await items();
  ok('Assigned to me: only my issue (no pull requests)', it.length === 1 && /#1 Login fails/.test(it[0]) && /Issue · Open · alice/.test(it[0]), it.join(' | '));
  let d = await details();
  ok('details: type, state, author, assignee, labels', /Login fails #1/.test(d) && /Issue/.test(d) && /Open/.test(d) && /Created by carol/.test(d) && /Assigned to\s*alice/i.test(d) && /bug/.test(d), d.replace(/\s+/g, ' ').slice(0, 160));
  ok('description (Markdown) + comments', await page.evaluate(() => { const m = document.querySelector('#wiDetails .pr-md'); return !!m.querySelector('b') && m.querySelectorAll('li').length === 2; }) && /carol commented/.test(d) && /Happens on Windows only/.test(d));
  ok('Development: the pull request that mentions it', /⇄ #3 Work in progress/.test(d));
  await page.selectOption('#wiQuery', 'open');
  await idle();
  it = await items();
  ok('All open: both issues, the pull request is not one', it.length === 2 && it.some((x) => /#2 Add dark mode/.test(x)), it.join(' | '));
  await page.fill('#wiSearch', 'dark');
  await page.waitForFunction(() => document.querySelectorAll('#wiList .wi-item').length === 1, null, { timeout: 10000, polling: 200 }).catch(() => {});
  ok('search', (await items()).length === 1 && /#2/.test((await items())[0]));
  await page.fill('#wiSearch', '');
  await page.waitForFunction(() => document.querySelectorAll('#wiList .wi-item').length === 2, null, { timeout: 10000, polling: 200 }).catch(() => {});
  await page.selectOption('#wiQuery', 'mentioned');
  await idle();
  ok('Mentioning me', (await items()).length === 1 && /#2 Add dark mode/.test((await items())[0]));
  await page.click('.pr-actions button:text-is("Assign to Me")');
  await page.waitForFunction(() => /Assigned to\s*alice/i.test($('#wiDetails').innerText), null, { timeout: 10000, polling: 200 }).catch(() => {});
  ok('Assign to Me', forge.state.gh.issues.find((i) => i.number === 2).assignees.includes('alice'));
  await page.selectOption('#wiQuery', 'mine');
  await idle();
  await page.click('#wiList .wi-item[data-id="1"]');
  await idle();
  await page.fill('#wiComment', 'I will take it');
  await page.click('#wiCommentBtn');
  await page.waitForFunction(() => /I will take it/.test($('#wiDetails').innerText), null, { timeout: 10000, polling: 200 }).catch(() => {});
  ok('Comment', /alice commented/.test(await details()) && /I will take it/.test(await details()));
  // Development link -> the pull request
  await page.click('.wi-link[data-kind="pr"]');
  await page.waitForFunction(() => PR.open && PR.selected === 3, null, { timeout: 10000, polling: 200 }).catch(() => {});
  ok('a linked pull request opens in Pull Requests', await page.evaluate(() => PR.open && PR.selected === 3 && !WI.open));
  await page.evaluate(() => showWorkItems({ select: 1 }));
  await idle();
  await page.screenshot({ path: path.join(W, 'p13-work-item.png') });
  // state
  await menuPick('State ▾', 'Closed');
  await page.waitForFunction(() => !/Loading/.test($('#wiList').innerText) && WI.list.every((i) => i.id !== 1), null, { timeout: 10000, polling: 200 }).catch(() => {});
  ok('State: Closed (leaves "Assigned to me")', forge.state.gh.issues.find((i) => i.number === 1).state === 'closed');
  await page.selectOption('#wiQuery', 'closed');
  await idle();
  ok('Recently closed shows it', /#1 Login fails/.test((await items()).join()) && /Closed/.test(await page.textContent('#wiDetails .pr-sub')));
  await menuPick('State ▾', 'Open');
  await page.waitForFunction(() => /Open/.test($('#wiDetails .pr-sub') ? $('#wiDetails .pr-sub').innerText : ''), null, { timeout: 10000, polling: 200 }).catch(() => {});
  ok('...and reopen', forge.state.gh.issues.find((i) => i.number === 1).state === 'open');

  // branch for the issue
  await page.evaluate(() => showWorkItems({ select: 1, query: 'mine' }));
  await idle();
  await page.click('.pr-actions button:text-is("Create Branch...")');
  await page.waitForSelector('#wiBranchName');
  const bn = await page.evaluate(() => ({ name: $('#wiBranchName').value, base: $('#wiBranchBase').value, checkout: $('#wiBranchCheckout').checked, tip: $('.dlg .dlg-desc') ? $('.dlg').innerText : '' }));
  ok('Create Branch: name from the issue, based on origin/main', bn.name === 'feature/1-login-fails' && bn.base === 'origin/main' && bn.checkout && /mention #1 in your commit messages/.test(bn.tip), JSON.stringify(bn));
  await page.click('#wiBranchCreate');
  await page.waitForFunction(() => gitState.status.branch === 'feature/1-login-fails', null, { timeout: 15000, polling: 200 }).catch(() => {});
  ok('...creates and checks it out', GH.g('rev-parse', '--abbrev-ref', 'HEAD') === 'feature/1-login-fails');

  // "#" in the commit message
  await page.evaluate(() => { hideWorkItems(); showSide('git'); });
  await wait(300);
  await page.click('#gitMsg');
  await page.keyboard.type('Fix login #');
  await page.waitForSelector('#wiSuggest .wi-sug', { timeout: 10000 }).catch(() => {});
  let sug = await page.$$eval('#wiSuggest .wi-sug', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  ok('typing # suggests work items', sug.length === 2 && sug.some((x) => /#1 Login fails/.test(x)) && sug.some((x) => /#2 Add dark mode/.test(x)), sug.join(' | '));
  await page.keyboard.type('dar');
  await wait(400);
  sug = await page.$$eval('#wiSuggest .wi-sug', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  ok('...filtered by what you type', sug.length === 1 && /#2/.test(sug[0]), sug.join(' | '));
  await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace');
  await page.keyboard.type('1');
  await wait(400);
  await page.keyboard.press('Enter');
  await wait(200);
  ok('Enter inserts the id', (await page.inputValue('#gitMsg')) === 'Fix login #1 ' && !(await page.$('#wiSuggest')), JSON.stringify(await page.inputValue('#gitMsg')));
  await page.fill('#gitMsg', '');
  await page.evaluate(() => showWorkItems({ select: 1 }));
  await idle();
  await menuPick('Add to Commit Message ▾', 'Fixes #1 (closes it when merged)');
  await wait(300);
  ok('Add to Commit Message: "Fixes #1"', (await page.inputValue('#gitMsg')) === 'Login fails\n\nFixes #1', JSON.stringify(await page.inputValue('#gitMsg')));

  // a commit that mentions #1 -> link in the history
  fs.writeFileSync(path.join(GH.work, 'login.txt'), 'login v2\n');
  GH.g('commit', '-qam', 'Allow spaces in passwords, see #1');
  await page.evaluate(() => refreshGit());
  await page.evaluate(() => showHistory());
  await page.waitForFunction(() => GH.open && document.querySelector('#ghDetails .wi-mention'), null, { timeout: 15000, polling: 200 }).catch(() => {});
  ok('#1 in a commit message is a link in the history', await page.evaluate(() => document.querySelector('#ghDetails .wi-mention') && document.querySelector('#ghDetails .wi-mention').textContent === '#1'));
  await page.click('#ghDetails .wi-mention');
  await page.waitForFunction(() => WI.open && WI.selected === 1 && !GH.open, null, { timeout: 10000, polling: 200 }).catch(() => {});
  ok('...which opens the work item', await page.evaluate(() => WI.open && WI.selected === 1 && !GH.open));
  // New Pull Request lists it
  await page.evaluate(() => { hideWorkItems(); commands.newPullRequest(); });
  await page.waitForSelector('#prNewBody', { timeout: 10000 });
  ok('New Pull Request: related work items in the description', /Related work items: #1/.test(await page.inputValue('#prNewBody')), JSON.stringify(await page.inputValue('#prNewBody')));
  await page.click('#prCreateBtn');
  await page.waitForFunction(() => PR.open && PR.selected === 5, null, { timeout: 20000, polling: 200 }).catch(() => {});
  await page.waitForFunction(() => document.querySelector('#prBody .wi-mention'), null, { timeout: 10000, polling: 200 }).catch(() => {});
  ok('#1 in a pull request description is a link', await page.evaluate(() => [...document.querySelectorAll('#prBody .wi-mention')].some((a) => a.textContent === '#1')));
  // #3 is a pull request: the link goes to Pull Requests
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'tmpLink'; d.textContent = 'see #3'; document.body.appendChild(d); wiLinkify(d); });
  await page.click('#tmpLink .wi-mention');
  await page.waitForFunction(() => PR.open && PR.selected === 3, null, { timeout: 10000, polling: 200 }).catch(() => {});
  ok('a #number that is a pull request opens the pull request', await page.evaluate(() => PR.open && PR.selected === 3));
  await page.evaluate(() => document.getElementById('tmpLink').remove());
  // new work item (GitHub: issue)
  await page.evaluate(() => commands.newWorkItem());
  await page.waitForSelector('#wiNewTitle');
  ok('New Work Item on GitHub: no type to pick (issues)', !(await page.$('#wiNewType:visible')) || (await page.$$eval('#wiNewType option', (o) => o.length)) === 1);
  await page.fill('#wiNewTitle', 'Remember me checkbox');
  await page.fill('#wiNewBody', 'Keep users signed in');
  await page.fill('#wiNewLabels', 'enhancement, ui');
  await page.click('#wiCreateBtn');
  await page.waitForFunction(() => WI.open && WI.selected === 6, null, { timeout: 15000, polling: 200 }).catch(() => {});
  await idle();
  const ni = forge.state.gh.issues.find((i) => i.number === 6);
  ok('New Work Item creates the issue (assigned to me, labels) and opens it', ni && ni.assignees.includes('alice') && ni.labels.join() === 'enhancement,ui' && /Remember me checkbox #6/.test(await details()));

  // ---------- Azure Boards ----------
  await page.evaluate((p) => openFolder(p), AZ.work);
  await page.waitForFunction((p) => gitState.status && gitState.status.root === p, AZ.work, { timeout: 20000, polling: 200 });
  ok('Azure DevOps sign-in', (await page.evaluate((r) => api.pr.signIn('azure', 'dev.azure.com', 'good-token', r), AZ.work)).ok);
  await page.evaluate(() => showWorkItems({ query: 'mine' }));
  await idle();
  ok('Azure Boards window', (await page.textContent('#wiTitle')) === 'Work Items · Azure Boards · contoso/Shop');
  it = await items();
  ok('Assigned to me (WIQL)', it.length === 1 && /#500 Crash on checkout/.test(it[0]) && /Bug · Active · Alice Smith/.test(it[0]), it.join(' | '));
  d = await details();
  ok('details: Bug, Active, tags, HTML description shown safely', /Bug/.test(d) && /Active/.test(d) && /checkout/.test(d) && /p1/.test(d) && await page.evaluate(() => { const m = document.querySelector('#wiDetails .pr-md'); return !!m.querySelector('b') && m.querySelectorAll('li').length === 2 && !m.querySelector('div div'); }));
  await page.click('.pr-actions button:text-is("State ▾")');
  const states = await page.$$eval('#ctxMenu div', (x) => x.map((y) => y.textContent));
  ok('State menu has the states of a Bug', states.join('|') === 'New|Resolved|Closed', states.join('|'));
  await page.click('#ctxMenu div:text-is("Resolved")');
  await page.waitForFunction(() => /Resolved/.test(($('#wiDetails .pr-sub') || {}).innerText || ''), null, { timeout: 10000, polling: 200 }).catch(() => {});
  ok('State: Resolved', forge.state.az.items.find((w) => w.id === 500).state === 'Resolved');
  // new work item with a type
  await page.evaluate(() => commands.newWorkItem());
  await page.waitForSelector('#wiNewType');
  const types = await page.$$eval('#wiNewType option', (o) => o.map((x) => x.value));
  ok('New Work Item: Azure types (no test types)', types.join('|') === 'Bug|Task|User Story' && (await page.inputValue('#wiNewType')) === 'Task', types.join('|'));
  await page.selectOption('#wiNewType', 'User Story');
  await page.fill('#wiNewTitle', 'Saved carts');
  await page.fill('#wiNewBody', 'As a shopper\nI want to save my cart');
  await page.click('#wiCreateBtn');
  await page.waitForFunction(() => WI.open && WI.selected === 502, null, { timeout: 15000, polling: 200 }).catch(() => {});
  await idle();
  const us = forge.state.az.items.find((w) => w.id === 502);
  ok('creates a User Story (state New, assigned to me, HTML description)', us && us.type === 'User Story' && us.state === 'New' && us.assignedTo === 'Alice Smith' && us.description === '<div>As a shopper<br>I want to save my cart</div>' && /Saved carts #502/.test(await details()));
  // branch linked to the work item
  await page.evaluate(() => showWorkItems({ select: 500, query: 'mine' }));
  await idle();
  await page.click('.pr-actions button:text-is("Create Branch...")');
  await page.waitForSelector('#wiBranchName');
  ok('Azure: the dialog says the branch will be linked', /linked to #500 in Azure Boards/.test(await page.textContent('.dlg')));
  await page.click('#wiBranchCreate');
  await page.waitForFunction(() => /⎇ feature\/500-crash-on-checkout/.test($('#wiDetails').innerText), null, { timeout: 15000, polling: 200 }).catch(() => {});
  ok('...branch created and shown under Development', AZ.g('rev-parse', '--abbrev-ref', 'HEAD') === 'feature/500-crash-on-checkout' && /⎇ feature\/500-crash-on-checkout/.test(await details()));
  // pull request links the work item
  fs.writeFileSync(path.join(AZ.work, 'cart.txt'), 'empty cart ok\n'); AZ.g('add', '.'); AZ.g('commit', '-qm', 'Handle empty carts');
  await page.evaluate(() => refreshGit());
  await page.evaluate(() => commands.newPullRequest());
  await page.waitForSelector('#prNewBody', { timeout: 10000 });
  ok('New Pull Request picks #500 from the branch name', /Related work items: #500/.test(await page.inputValue('#prNewBody')));
  await page.click('#prCreateBtn');
  await page.waitForFunction(() => PR.open && PR.selected === 100, null, { timeout: 20000, polling: 200 }).catch(() => {});
  ok('...and links it to the pull request in Azure DevOps', (forge.state.az.prs[0].workItemRefs || []).map((r) => r.id).join() === '500');
  await page.evaluate(() => showWorkItems({ select: 500, query: 'open' }));
  await page.waitForFunction(() => /⇄ #100/.test($('#wiDetails').innerText), null, { timeout: 15000, polling: 200 }).catch(() => {});
  ok('the work item shows the pull request under Development', /⇄ #100/.test(await details()));

  console.log(errors.length ? `PAGE ERRORS:\n${errors.join('\n')}` : 'PAGE ERRORS: none');
  await app.close();
  await forge.close();
})().catch((e) => { console.log(`TEST CRASHED at "${step}": ${e.message}`); process.exit(1); });
