const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
const ok = (name, cond, extra = '') => { step = name; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
(async () => {
  const R = path.join(W, 'p10repo');
  execSync(`bash ${W}/mkrepo10.sh ${R}`);
  const g = (cmd) => { try { return execSync(`git ${cmd}`, { cwd: R, stdio: 'pipe' }).toString().trim(); } catch (e) { return (e.stdout || '').toString().trim(); } };
  const rd = (f) => fs.readFileSync(path.join(R, f), 'utf8');
  const ud = path.join(W, 'ud10-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; window.alert = (m) => { window.__alert = m; }; });
  const wait = (ms) => page.waitForTimeout(ms);
  const shot = (n) => page.screenshot({ path: path.join(W, n) });
  const refresh = async () => { await page.evaluate(() => refreshGit()); await wait(400); };
  const conflictRow = (name) => page.locator('.git-conflicts .git-file', { has: page.locator(`.git-name:text-is("${name}")`) });
  const menu = async (label) => { await page.click(`#ctxMenu div:text-is(${JSON.stringify(label)})`); await wait(600); };

  const gitMenu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'Git').submenu.items.map((i) => i.label));
  ok('Git menu: merge, conflicts, stash commands', ['Merge Branch into Current...', 'Resolve Conflicts', 'Continue Merge / Rebase', 'Abort Merge / Rebase', 'Stash All', 'Stash All and Keep Staged', 'Stash All (Include Untracked)'].every((l) => gitMenu.includes(l)));

  await page.evaluate((p) => openFolder(p), R);
  await page.waitForFunction(() => gitState.status && gitState.status.repo, null, { timeout: 20000 });
  await page.evaluate(() => showSide('git'));
  await wait(400);

  // 1) merge with conflicts
  await page.evaluate(() => commands.gitMergeBranch());
  await page.waitForSelector('#modal:not(.hidden)');
  await page.fill('#modalInput', 'feature/discount');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => gitState.status && gitState.status.op && (gitState.status.conflicts || []).length === 3, null, { timeout: 15000 }).catch(() => {});
  await wait(500);
  const banner = await page.textContent('.git-op-banner').catch(() => '');
  ok('merge stops with 3 conflicts; banner explains it', /Merging 'feature\/discount' into 'main'/.test(banner) && /3 files have conflicts/.test(banner), banner.replace(/\s+/g, ' ').slice(0, 120));
  const rowsText = await page.$$eval('.git-conflicts .git-file', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ')));
  ok('Merge Changes list with the kind of conflict', rowsText.length === 3 && rowsText.some((t) => /Order\.cs.*Both modified/.test(t)) && rowsText.some((t) => /Legacy\.cs.*Deleted by us/.test(t)) && rowsText.some((t) => /NOTES\.md.*Both added/.test(t)), rowsText.join(' | '));
  ok('status bar shows MERGING ⚠3', /MERGING ⚠3/.test(await page.textContent('#stBranch')));
  ok('Commit is blocked while conflicts remain', await page.evaluate(() => [...document.querySelectorAll('#gitPanel .git-actions button.primary')].every((b) => b.disabled)) && await page.evaluate(() => $('.git-op-actions button:nth-child(2)').disabled));

  // 2) in-editor conflict markers: CodeLens actions + Mark as Resolved
  await page.evaluate((p) => openFile(p), path.join(R, 'NOTES.md'));
  await wait(1200);
  const lens = await page.$$eval('.codelens-decoration a', (a) => a.map((x) => x.textContent));
  ok('conflict markers get CodeLens actions', ['Accept Current Change', 'Accept Incoming Change', 'Accept Both Changes', 'Open Merge Editor'].every((l) => lens.includes(l)), lens.join(', '));
  ok('marker blocks are colored', await page.evaluate(() => { const ds = editor.getModel().getAllDecorations().map((d) => d.options.className); return ds.includes('mk-ours') && ds.includes('mk-theirs') && ds.includes('mk-sep'); }));
  await page.click('.codelens-decoration a:text-is("Accept Both Changes")');
  await wait(500);
  ok('Accept Both Changes', await page.evaluate(() => editor.getModel().getValue()) === 'Main notes\nFeature notes\n', JSON.stringify(await page.evaluate(() => editor.getModel().getValue())));
  await conflictRow('NOTES.md').click({ button: 'right' });
  await menu('Mark as Resolved');
  await page.waitForFunction(() => gitState.status.conflicts.length === 2, null, { timeout: 10000 }).catch(() => {});
  ok('Mark as Resolved saves + stages the file', rd('NOTES.md') === 'Main notes\nFeature notes\n' && /^M  NOTES\.md$/m.test(g('status --porcelain')), g('status --porcelain').replace(/\n/g, ' '));

  // 3) the merge editor
  await conflictRow('Order.cs').click();
  await page.waitForSelector('#mergeView:not(.hidden)', { timeout: 10000 });
  await wait(800);
  const panes = await page.evaluate(() => ({ inc: MG.editors.inc.getValue(), cur: MG.editors.cur.getValue(), res: MG.editors.res.getValue(), titles: [$('#mgIncomingTitle').textContent, $('#mgCurrentTitle').textContent, $('#mgResultTitle').textContent], count: $('#mgCount').textContent }));
  ok('merge editor: Incoming / Current / Result', /0\.9m/.test(panes.inc) && !/Math\.Round/.test(panes.inc) && /Math\.Round/.test(panes.cur) && !/0\.9m/.test(panes.cur) && /return Price \* Quantity;/.test(panes.res) && panes.titles.join('|') === 'Incoming: feature/discount|Current: main|Result: src/Order.cs', panes.titles.join('|'));
  ok('auto-merged changes are already in all panes', /using System;/.test(panes.res) && /Price <= 0/.test(panes.res) && /using System;/.test(panes.inc));
  ok('conflict count', panes.count === '2 of 2 conflicts unresolved', panes.count);
  const zones = await page.evaluate(() => ({ inc: document.querySelectorAll('#mgIncoming .mg-zone-inc').length, cur: document.querySelectorAll('#mgCurrent .mg-zone-cur').length, res: document.querySelectorAll('#mgResult .mg-zone-res').length, pads: document.querySelectorAll('#mergeView .mg-pad').length }));
  ok('a checkbox row per conflict in each input + padding to align the panes', zones.inc === 2 && zones.cur === 2 && zones.res === 2 && zones.pads >= 1, JSON.stringify(zones));
  const aligned = await page.evaluate(() => { const top = (ed, n) => ed.getTopForLineNumber(n); return [top(MG.editors.inc, MG.conflicts[1].incStart), top(MG.editors.cur, MG.conflicts[1].curStart)]; });
  ok('the two inputs line up at each conflict', aligned[0] === aligned[1], JSON.stringify(aligned));
  const clickZone = async (pane, i) => { await page.locator(`#${pane} .mg-zone[data-conflict="${i}"]`).dispatchEvent('mousedown'); await wait(300); };
  await clickZone('mgIncoming', 0);
  let res = await page.evaluate(() => MG.editors.res.getValue());
  ok('☑ Take Incoming puts the incoming lines in the result', /var total = Price \* Quantity;\n        return total \* 0\.9m;/.test(res) && !/return Price \* Quantity;/.test(res) && (await page.textContent('#mgCount')) === '1 of 2 conflicts unresolved');
  await clickZone('mgCurrent', 0);
  res = await page.evaluate(() => MG.editors.res.getValue());
  ok('checking both sides keeps both (in the order clicked)', /return total \* 0\.9m; \/\/ 10% discount\n        return Math\.Round\(Price \* Quantity, 2\);/.test(res));
  await clickZone('mgIncoming', 0);
  res = await page.evaluate(() => MG.editors.res.getValue());
  ok('unchecking removes that side again', /\{\n        return Math\.Round\(Price \* Quantity, 2\);\n    \}/.test(res) && !/0\.9m/.test(res));
  ok('checkbox state is drawn', await page.evaluate(() => document.querySelector('#mgCurrent .mg-zone[data-conflict="0"] .mg-check').textContent === '☑' && document.querySelector('#mgIncoming .mg-zone[data-conflict="0"] .mg-check').textContent === '☐'));
  // conflict 2: fix it by typing in the result
  await page.click('#mgNext');
  await wait(300);
  await page.evaluate(() => { const ed = MG.editors.res; const r = ed.getModel().getDecorationRange(MG.resultDecos[1]); ed.executeEdits('test', [{ range: new monaco.Range(r.startLineNumber, 1, r.startLineNumber + 1, 1), text: '        return $"Order of {Quantity}: {Total()}";\n' }]); });
  await wait(700);
  ok('typing inside a conflict resolves it', (await page.textContent('#mgCount')) === 'All 2 conflicts resolved' && await page.evaluate(() => MG.conflicts[1].edited != null), await page.textContent('#mgCount'));
  await shot('p10-merge-editor.png');
  const expected = await page.evaluate(() => MG.editors.res.getValue());
  await page.click('#mgAccept');
  // next conflict: Legacy.cs (deleted by us) -> dialog
  await page.waitForSelector('#mgDelete', { timeout: 10000 }).catch(() => {});
  ok('Accept Merge writes the result + stages it', rd('src/Order.cs') === expected && /^M  src\/Order\.cs$/m.test(g('status --porcelain')) && !/<{7}/.test(rd('src/Order.cs')));
  const dlg = await page.textContent('.dlg-body').catch(() => '');
  ok('next conflict opens: delete/modify asks keep or delete', /Legacy\.cs was deleted in main \(current\) and changed in feature\/discount \(incoming\)/.test(dlg), dlg.replace(/\s+/g, ' '));
  await page.click('#mgDelete');
  await page.waitForFunction(() => gitState.status.conflicts.length === 0, null, { timeout: 10000 }).catch(() => {});
  await wait(500);
  ok('Delete File resolves it', !fs.existsSync(path.join(R, 'src/Legacy.cs')) && !/Legacy/.test(g('status --porcelain')));
  const banner2 = await page.textContent('.git-op-banner');
  ok('banner: all resolved, Commit Merge enabled', /All conflicts resolved/.test(banner2) && await page.evaluate(() => !$('.git-op-actions button.primary').disabled && $('.git-op-actions button.primary').textContent === 'Commit Merge'));
  ok('commit message prefilled with the merge message', (await page.inputValue('#gitMsg')) === "Merge branch 'feature/discount'");
  await page.click('.git-op-actions button.primary');
  await page.waitForFunction(() => !gitState.status.op, null, { timeout: 10000 }).catch(() => {});
  await wait(400);
  ok('Commit Merge finishes the merge (2 parents)', g('log -1 --format=%p').split(' ').length === 2 && /^Merge branch 'feature\/discount'/.test(g('log -1 --format=%s')) && g('status --porcelain') === '' && !(await page.$('.git-op-banner')));

  // 4) abort
  execSync('git checkout -q -b clash HEAD~1 && printf "Clash notes\\n" > NOTES.md && git commit -qam clash && git checkout -q main', { cwd: R });
  g('merge clash');
  await refresh();
  ok('a merge started outside Nova IDE is detected', await page.evaluate(() => gitState.status.op && gitState.status.op.kind === 'merge' && gitState.status.conflicts.length === 1));
  await page.click('.git-op-actions button:text-is("Abort Merge")');
  await page.waitForFunction(() => !gitState.status.op, null, { timeout: 10000 }).catch(() => {});
  ok('Abort Merge restores the files', rd('NOTES.md') === 'Main notes\nFeature notes\n' && g('status --porcelain') === '');

  // 5) rebase conflict: Take Incoming + Continue
  execSync('git checkout -q -b rb HEAD~2 && printf "Rebase notes\\n" > README.md && git commit -qam "rb readme" && git checkout -q main && printf "# Shop main\\n" > README.md && git commit -qam "main readme" && git checkout -q rb', { cwd: R });
  g('rebase main');
  await refresh();
  const rb = await page.evaluate(() => ({ op: gitState.status.op, banner: $('.git-op-banner') && $('.git-op-banner').innerText }));
  ok('rebase conflict: banner with Skip + Abort', rb.op && rb.op.kind === 'rebase' && /Rebasing 'rb' onto 'main'/.test(rb.banner) && /Skip/.test(rb.banner) && /Abort Rebase/.test(rb.banner), (rb.banner || '').replace(/\s+/g, ' ').slice(0, 100));
  await conflictRow('README.md').click({ button: 'right' });
  const items = await page.$$eval('#ctxMenu div', (d) => d.map((x) => x.textContent));
  ok('conflict menu offers Take Incoming / Take Current', items.some((x) => x.startsWith('Take Incoming')) && items.some((x) => x.startsWith('Take Current')), items.join(' | '));
  await page.click('#ctxMenu div:text-matches("^Take Incoming")');
  await page.waitForFunction(() => gitState.status.conflicts.length === 0, null, { timeout: 10000 }).catch(() => {});
  await page.click('.git-op-actions button:text-is("Continue")');
  await page.waitForFunction(() => !gitState.status.op, null, { timeout: 15000 }).catch(() => {});
  await wait(400);
  ok('Continue finishes the rebase', g('rev-parse --abbrev-ref HEAD') === 'rb' && rd('README.md') === 'Rebase notes\n' && g('log -2 --format=%s').split('\n').join('|') === 'rb readme|main readme', g('log -2 --format=%s').replace(/\n/g, '|'));
  g('checkout -q main');
  await refresh();

  // 6) stashes
  await page.evaluate((p) => openFile(p), path.join(R, 'README.md'));
  await wait(400);
  fs.writeFileSync(path.join(R, 'README.md'), '# Shop\n\nwork in progress\n');
  fs.writeFileSync(path.join(R, 'todo.txt'), 'todo\n');
  await refresh();
  await page.fill('#gitMsg', 'half-done readme');
  await page.click('.git-stash-btn');
  await menu('Stash All (Include Untracked)');
  await page.waitForFunction(() => STASH.list.length === 1, null, { timeout: 10000 }).catch(() => {});
  await wait(500);
  const sl = await page.$$eval('.git-stashes .git-stash', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ')));
  ok('Stash (include untracked) uses the message box text', sl.length === 1 && /half-done readme/.test(sl[0]) && /stash@\{0\} · main/.test(sl[0]) && g('status --porcelain') === '' && !fs.existsSync(path.join(R, 'todo.txt')), sl.join(' | '));
  ok('open, unchanged tabs reload after stashing', await page.evaluate(() => state.tabs.find((t) => /README\.md$/.test(t.path)).model.getValue()) === '# Shop main\n');
  await page.click('.git-stashes .git-stash');
  await page.waitForSelector('.git-stash-file', { timeout: 5000 }).catch(() => {});
  const sf = await page.$$eval('.git-stash-file', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ')));
  ok('expanding a stash lists its files (incl. untracked)', sf.length === 2 && /M README\.md/.test(sf.join()) && /U todo\.txt/.test(sf.join()), sf.join(' | '));
  await page.click('.git-stash-file >> nth=0');
  await page.waitForSelector('#diffView:not(.hidden)', { timeout: 5000 }).catch(() => {});
  ok('clicking a stashed file shows its diff', await page.evaluate(() => gitState.diff && /work in progress/.test(gitState.diff.modifiedModel.getValue()) && /stash@\{0\}/.test($('#diffTitle').textContent)));
  await page.click('#diffClose');
  await page.click('.git-stashes .git-stash', { button: 'right' });
  await menu('Pop (apply and delete)');
  await page.waitForFunction(() => STASH.list.length === 0, null, { timeout: 10000 }).catch(() => {});
  await wait(500);
  ok('Pop brings the changes back and removes the stash', rd('README.md') === '# Shop\n\nwork in progress\n' && fs.existsSync(path.join(R, 'todo.txt')) && (await page.$$('.git-stashes .git-stash')).length === 0);
  // keep staged
  g('add README.md');
  fs.writeFileSync(path.join(R, 'NOTES.md'), 'changed notes\n');
  await refresh();
  await page.fill('#gitMsg', '');
  await page.click('.git-stash-btn');
  await menu('Stash All and Keep Staged');
  await page.waitForFunction(() => STASH.list.length === 1, null, { timeout: 10000 }).catch(() => {});
  await wait(400);
  ok('Stash All and Keep Staged', /^M  README\.md$/m.test(g('status --porcelain')) && rd('NOTES.md') === 'Main notes\nFeature notes\n', g('status --porcelain').replace(/\n/g, ' '));
  await page.click('.git-stashes .git-stash', { button: 'right' });
  await menu('Drop (delete)');
  await page.waitForFunction(() => STASH.list.length === 0, null, { timeout: 10000 }).catch(() => {});
  ok('Drop deletes a stash', g('stash list') === '');
  await shot('p10-stash.png');

  const real = errors.filter((e) => !/Failed to load resource/.test(e));
  console.log(real.length ? `PAGE ERRORS:\n${real.join('\n')}` : 'PAGE ERRORS: none');
  await app.close();
})().catch((e) => { console.log(`TEST CRASHED at "${step}": ${e.message}`); process.exit(1); });
