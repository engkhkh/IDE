const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
const ok = (name, cond, extra = '') => { step = name; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
(async () => {
  const R = path.join(W, 'p9repo');
  execSync(`bash ${W}/mkrepo9.sh ${R}`);
  const g = (cmd) => execSync(`git ${cmd}`, { cwd: R }).toString().trim();
  const ud = path.join(W, 'ud9-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 900); });
  await page.evaluate(() => { window.confirm = () => true; window.alert = (m) => { window.__alert = m; }; });
  const wait = (ms) => page.waitForTimeout(ms);
  const shot = (n) => page.screenshot({ path: path.join(W, n) });
  const rows = () => page.$$eval('#ghInner .gh-row', (r) => r.sort((a, b) => a.offsetTop - b.offsetTop).map((x) => ({ i: +x.dataset.i, msg: x.querySelector('.gh-subject').textContent, chips: [...x.querySelectorAll('.gh-chip')].map((c) => c.className.replace('gh-chip ', '') + ':' + c.textContent.trim()), author: x.querySelector('.gh-c-author').textContent, sel: x.classList.contains('selected') })));
  const clickRow = async (subject, opts = {}) => { const h = await page.$(`#ghInner .gh-row:has(.gh-subject:text-is(${JSON.stringify(subject)}))`); await h.click(opts); await wait(500); return h; };
  const detailsText = () => page.textContent('#ghDetails');
  const waitIdle = () => page.waitForFunction(() => !GH.loading, null, { timeout: 20000 }).then(() => wait(400));

  // 0) menu
  const gitMenu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'Git').submenu.items.map((i) => i.label));
  ok('Git menu has history + blame', ['Git Repository', 'View Branch History', 'View File History', 'Blame (Annotate)', 'Show Inline Blame'].every((l) => gitMenu.some((x) => x.startsWith(l))), gitMenu.filter((l) => /Hist|Blame|Repos/.test(l)).join(', '));

  await page.evaluate((p) => openFolder(p), R);
  await page.waitForFunction(() => gitState.status && gitState.status.repo, null, { timeout: 20000 });
  await wait(500);

  // 1) open with the VS chord Ctrl+0, Ctrl+R
  await page.click('#editorHost');
  await page.keyboard.press('Control+0');
  await page.keyboard.press('Control+r');
  await page.waitForFunction(() => GH.open && GH.commits.length, null, { timeout: 15000 }).catch(() => {});
  await waitIdle();
  ok('Ctrl+0, Ctrl+R opens the Git Repository window', await page.evaluate(() => !$('#historyView').classList.contains('hidden')));
  let r = await rows();
  ok('all 11 commits of all branches are listed', r.length === 11 && (await page.textContent('#ghStatus')) === '11 commits', `${r.length} rows, "${await page.textContent('#ghStatus')}"`);
  ok('newest first, with branch / remote / tag labels', r[0].msg === 'Add Mul' && r[0].chips.includes('branch current:main') && r[1].chips.includes('remote:origin/main') && r.find((x) => /Merge branch/.test(x.msg)).chips.includes('tag:🏷 v1.0') && r.find((x) => x.msg === 'Fix greeting punctuation').chips.some((c) => c === 'branch:bugfix/greeter'), JSON.stringify(r.slice(0, 2).map((x) => x.chips)));
  const graph = await page.evaluate(() => ({ dots: document.querySelectorAll('#ghInner .gh-graph circle').length, rings: [...document.querySelectorAll('#ghInner .gh-graph circle')].filter((c) => c.getAttribute('fill') === 'var(--bg)').length, curves: document.querySelectorAll('#ghInner .gh-graph path').length, maxLanes: Math.max(...GH.rows.map((x) => x.width)) }));
  ok('graph: a dot per commit, merge drawn as a ring, lanes + curves', graph.dots === 11 && graph.rings === 1 && graph.curves >= 2 && graph.maxLanes === 3, JSON.stringify(graph));
  ok('first commit selected with its details', r[0].sel && /Add Mul/.test(await detailsText()) && /Changes \(1\)/.test(await detailsText()) && /Calc\.cs/.test(await detailsText()) && /\+1/.test(await detailsText()), (await detailsText()).replace(/\s+/g, ' ').slice(0, 120));
  ok('author + email + date in details', /Alice Smith/.test(await detailsText()) && /alice@example\.com/.test(await detailsText()));

  // 2) merge commit: two parents, compared with the first parent
  await clickRow("Merge branch 'feature/login'");
  let dt = await detailsText();
  ok('merge commit: two parents, files vs first parent', /Parents:/.test(dt) && (await page.$$('#ghDetails .gh-parent')).length === 2 && /compared with the first parent/.test(dt) && /Login\.cs/.test(dt), dt.replace(/\s+/g, ' ').slice(0, 160));
  await page.click('#ghDetails .gh-parent >> nth=1');
  await wait(700);
  ok('clicking a parent jumps to it', /Login: handle null users/.test(await detailsText()) && (await rows()).find((x) => x.sel).msg === 'Login: handle null users');

  // 3) diff of a file in a commit (rename)
  await clickRow('Rename MathUtil to Calc');
  dt = await detailsText();
  ok('rename shown as R old → new', /src\/MathUtil\.cs →/.test(dt) && /Calc\.cs/.test(dt));
  await clickRow('Add Sub');
  await page.click('#ghDetails .gh-file');
  await page.waitForSelector('#diffView:not(.hidden)', { timeout: 5000 }).catch(() => {});
  await wait(800);
  const diff = await page.evaluate(() => { const d = gitState.diff; return d && { title: $('#diffTitle').textContent, a: d.originalModel.getValue(), b: d.modifiedModel.getValue(), changes: (d.diffEditor.getLineChanges() || []).length }; });
  ok('clicking a changed file opens the diff of that commit', diff && /src\/Calc\.cs/.test(diff.title) && !/Sub/.test(diff.a) && /Sub/.test(diff.b) && diff.changes === 1, diff && diff.title);
  await page.click('#diffClose');
  await wait(300);
  ok('closing the diff returns to the history', await page.evaluate(() => GH.open && !$('#historyView').classList.contains('hidden') && $('#diffView').classList.contains('hidden')));

  // 4) search
  await page.fill('#ghSearch', 'bob');
  await page.waitForFunction(() => GH.search === 'bob' && !GH.loading, null, { timeout: 10000 });
  await wait(500);
  r = await rows();
  ok('search by author', r.map((x) => x.msg).join('|') === 'Add Sub|Login: handle null users|WIP login', r.map((x) => x.msg).join('|'));
  await page.fill('#ghSearch', 'readme');
  await page.waitForFunction(() => GH.search === 'readme' && !GH.loading, null, { timeout: 10000 });
  await wait(500);
  ok('search by message', (await rows()).map((x) => x.msg).join('|') === 'Describe the app in README');
  const sha = g('rev-parse --short=7 HEAD~2');
  await page.fill('#ghSearch', sha);
  await page.waitForFunction((s) => GH.search === s && !GH.loading, sha, { timeout: 10000 });
  await wait(500);
  ok('search by commit ID', (await rows())[0].msg === 'Rename MathUtil to Calc', sha);
  await page.focus('#ghSearch'); await page.keyboard.press('Escape');
  await page.waitForFunction(() => GH.search === '' && GH.commits.length === 11 && !GH.loading, null, { timeout: 10000 }).catch(() => {});
  ok('Esc clears the search', (await rows()).length === 11);

  // 5) branch filter
  await page.click('#ghBranches .gh-ref:has(.label:text-is("feature/login"))');
  await page.waitForFunction(() => GH.ref === 'feature/login' && !GH.loading && GH.commits.length, null, { timeout: 10000 });
  await wait(400);
  r = await rows();
  ok('selecting a branch shows its history only', r.map((x) => x.msg).join('|') === 'Login: handle null users|WIP login|Add login check|Add MathUtil|Initial commit', r.map((x) => x.msg).join('|'));
  ok('branch list: local, remotes, tags; current marked', await page.evaluate(() => { const t = $('#ghBranches').innerText; return /BRANCHES/i.test(t) && /REMOTES/i.test(t) && /TAGS/i.test(t) && /origin\/main/.test(t) && /v1\.0/.test(t) && document.querySelector('#ghBranches .gh-ref.current .label').textContent === 'main'; }));
  await page.selectOption('#ghRef', 'all');
  await page.waitForFunction(() => GH.ref === 'all' && GH.commits.length === 11 && !GH.loading, null, { timeout: 10000 });
  await wait(300);
  // keyboard
  await page.focus('#ghList');
  await page.keyboard.press('Home'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  await wait(600);
  ok('arrow keys move through commits (details follow)', (await rows()).find((x) => x.sel).msg === 'Rename MathUtil to Calc' && /Rename MathUtil/.test(await detailsText()));
  await shot('p9-history.png');

  // 6) operations from the context menu
  const ctx = async (subject, label) => { await clickRow(subject, { button: 'right' }); await page.click(`#ctxMenu div:text-is(${JSON.stringify(label)})`); };
  await ctx('Fix greeting punctuation', 'New Branch...');
  await page.waitForSelector('#modal:not(.hidden)');
  await page.fill('#modalInput', 'hotfix');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => gitState.status.branch === 'hotfix' && !GH.loading, null, { timeout: 15000 }).catch(() => {});
  await wait(800);
  r = await rows();
  ok('New Branch at a commit (checked out)', g('rev-parse --abbrev-ref HEAD') === 'hotfix' && r.find((x) => x.msg === 'Fix greeting punctuation').chips.includes('branch current:hotfix'), r.find((x) => x.msg === 'Fix greeting punctuation').chips.join());
  await page.dblclick('#ghBranches .gh-ref:has(.label:text-is("main"))');
  await page.waitForFunction(() => gitState.status.branch === 'main' && !GH.loading, null, { timeout: 15000 }).catch(() => {});
  await wait(600);
  ok('double-click a branch checks it out', g('rev-parse --abbrev-ref HEAD') === 'main' && (await page.textContent('#stBranch')).includes('main'));
  await ctx('Fix greeting punctuation', 'Cherry-Pick');
  await page.waitForFunction(() => GH.commits.length === 13 && !GH.loading, null, { timeout: 15000 }).catch(() => {});
  await wait(500);
  r = await rows();
  ok('Cherry-Pick onto the current branch', r[0].msg === 'Fix greeting punctuation' && r[0].chips.includes('branch current:main') && /Hello, \{name\}!/.test(fs.readFileSync(path.join(R, 'src/Greeter.cs'), 'utf8')), r.slice(0, 2).map((x) => x.msg).join('|'));
  await page.click('#ghInner .gh-row >> nth=0', { button: 'right' });
  await page.click('#ctxMenu div:text-is("Revert")');
  await page.waitForFunction(() => GH.commits.length === 14 && !GH.loading, null, { timeout: 15000 }).catch(() => {});
  await wait(500);
  r = await rows();
  ok('Revert creates an undo commit', /^Revert "Fix greeting punctuation"/.test(r[0].msg) && !/Hello, \{name\}!/.test(fs.readFileSync(path.join(R, 'src/Greeter.cs'), 'utf8')), r[0].msg);
  await ctx('Add Mul', 'Reset > Keep Changes (--mixed)');
  await page.waitForFunction(() => GH.commits.length === 12 && !GH.loading, null, { timeout: 15000 }).catch(() => {});
  await wait(800);
  ok('Reset (keep changes) moves the branch; changes stay', (await rows())[0].msg === 'Add Mul' && g('status --porcelain') === '' && g('rev-parse --short HEAD') === g('rev-parse --short main'), `status="${g('status --porcelain')}"`);
  await ctx('Add Sub', 'New Tag...');
  await page.waitForSelector('#modal:not(.hidden)');
  await page.fill('#modalInput', 'v1.1');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => GH.refs && GH.refs.tags.some((t) => t.name === 'v1.1') && !GH.loading, null, { timeout: 15000 }).catch(() => {});
  await wait(500);
  ok('New Tag', g('tag') .split('\n').includes('v1.1') && (await rows()).find((x) => x.msg === 'Add Sub').chips.includes('tag:🏷 v1.1'));
  await ctx('Add Sub', 'Copy Commit ID');
  ok('Copy Commit ID', (await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')) === g('rev-parse main~1'));

  // 7) file history (follows the rename)
  await page.evaluate((p) => openFile(p), path.join(R, 'src', 'Calc.cs'));
  await wait(800);
  ok('opening a file hides the history', await page.evaluate(() => !GH.open && $('#historyView').classList.contains('hidden')));
  await page.evaluate(() => commands.gitFileHistory());
  await page.waitForFunction(() => GH.open && GH.file && !GH.loading && GH.commits.length, null, { timeout: 10000 });
  await wait(600);
  r = await rows();
  ok('View File History follows renames', r.map((x) => x.msg).join('|') === 'Add Mul|Add Sub|Rename MathUtil to Calc|Add MathUtil' && /History - src\/Calc\.cs/.test(await page.textContent('#ghTitle')), r.map((x) => x.msg).join('|'));
  ok('file history hides the branch list', await page.evaluate(() => getComputedStyle($('#ghBranches')).display === 'none'));
  await clickRow('Add MathUtil');
  await page.dblclick('#ghInner .gh-row:has(.gh-subject:text-is("Add MathUtil"))');
  await page.waitForSelector('#diffView:not(.hidden)', { timeout: 5000 }).catch(() => {});
  await wait(500);
  ok('double-click in file history shows that change', await page.evaluate(() => gitState.diff && /src\/MathUtil\.cs/.test($('#diffTitle').textContent) && gitState.diff.originalModel.getValue() === ''));
  await page.click('#diffClose');
  await page.click('#ghClose');

  // 8) blame
  await page.evaluate((p) => openFile(p), path.join(R, 'src', 'Calc.cs'));
  await wait(500);
  await page.evaluate(() => commands.gitBlame());
  await wait(1200);
  const ann = await page.evaluate(() => {
    const m = editor.getModel();
    const ds = m.getAllDecorations().filter((d) => d.options.before && /blame-ann/.test(d.options.before.inlineClassName || ''));
    return { n: ds.length, lines: m.getLineCount(), texts: ds.map((d) => d.options.before.content.trim()) };
  });
  ok('Blame (Annotate): an annotation on every line', ann.n === ann.lines && ann.n === 9, `${ann.n}/${ann.lines}`);
  ok('annotations show date + author where a change starts', /^2023-11-1\d Alice Smith$/.test(ann.texts[0]) && ann.texts[1] === '' && /Bob Jones/.test(ann.texts[5]) && /Alice Smith/.test(ann.texts[6]), JSON.stringify(ann.texts));
  const domAnn = await page.$$eval('.view-lines .blame-ann', (e) => e.length);
  ok('annotations are drawn in the editor', domAnn >= 9, String(domAnn));
  await page.evaluate(() => editor.revealLine(1));
  await shot('p9-blame.png');
  // click the annotation of line 6 (Sub, by Bob)
  const box = await page.evaluate(() => {
    const top = editor.getTopForLineNumber(6) - editor.getScrollTop();
    const lines = [...document.querySelectorAll('.monaco-editor .view-line')].filter((l) => Math.abs(parseFloat(l.style.top) - top) < 2);
    const span = lines[0] && lines[0].querySelector('.blame-ann');
    if (!span) return null;
    const r = span.getBoundingClientRect();
    return { x: r.left + 20, y: r.top + r.height / 2 };
  });
  if (box) { await page.mouse.move(box.x, box.y); await wait(200); await page.mouse.click(box.x, box.y); }
  await page.waitForFunction(() => GH.open && GH.selected && !GH.loading, null, { timeout: 10000 }).catch(() => {});
  await wait(800);
  ok('clicking an annotation opens that commit in the history', box && (await rows()).find((x) => x.sel) && (await rows()).find((x) => x.sel).msg === 'Add Sub', box ? '' : 'annotation not found');
  await page.click('#ghClose');
  await page.evaluate(() => activate(state.active));
  // unsaved edit -> "Uncommitted"
  await page.evaluate(() => editor.getModel().applyEdits([{ range: new monaco.Range(1, 1, 1, 1), text: '// new line\n' }]));
  await wait(1800);
  const ann2 = await page.evaluate(() => editor.getModel().getAllDecorations().filter((d) => d.options.before && /blame-ann/.test(d.options.before.inlineClassName || '')).map((d) => [d.range.startLineNumber, d.options.before.content.trim(), /blame-new/.test(d.options.before.inlineClassName)]).sort((a, b) => a[0] - b[0]));
  ok('unsaved lines show as "Uncommitted"', ann2.length === 10 && /^Uncommitted You/.test(ann2[0][1]) && ann2[0][2] && /Alice Smith/.test(ann2[1][1]), JSON.stringify(ann2.slice(0, 2)));
  await page.evaluate(() => commands.gitBlame());
  await wait(300);
  ok('Blame toggles off', await page.evaluate(() => !editor.getModel().getAllDecorations().some((d) => d.options.before && /blame-ann/.test(d.options.before.inlineClassName || ''))));

  // 9) inline blame of the cursor line
  await page.evaluate(() => { editor.setPosition({ lineNumber: 7, column: 3 }); editor.focus(); });
  await wait(1200);
  const inl = await page.evaluate(() => editor.getModel().getAllDecorations().filter((d) => d.options.after && /blame-inline/.test(d.options.after.inlineClassName || '')).map((d) => [d.range.startLineNumber, d.options.after.content.trim()]));
  ok('inline blame on the cursor line', inl.length === 1 && inl[0][0] === 7 && /^Bob Jones, .* ago • Add Sub$/.test(inl[0][1]), JSON.stringify(inl));
  ok('inline blame is drawn', await page.evaluate(() => document.querySelectorAll('.view-lines .blame-inline').length === 1));
  await page.evaluate(() => { editor.setPosition({ lineNumber: 1, column: 1 }); });
  await wait(600);
  const inl1 = await page.evaluate(() => editor.getModel().getAllDecorations().filter((d) => d.options.after && /blame-inline/.test(d.options.after.inlineClassName || '')).map((d) => d.options.after.content.trim()));
  ok('...says "not committed yet" for new lines', inl1.length === 1 && inl1[0] === 'You, not committed yet', JSON.stringify(inl1));
  await page.evaluate(() => commands.gitToggleInlineBlame());
  await wait(500);
  ok('inline blame can be turned off (setting)', await page.evaluate(() => state.settings.gitInlineBlame === false && !editor.getModel().getAllDecorations().some((d) => d.options.after && /blame-inline/.test(d.options.after.inlineClassName || ''))));
  await page.evaluate(() => commands.gitToggleInlineBlame());
  await page.evaluate(() => { editor.getModel().undo && editor.getModel().undo(); });

  // 10) Solution Explorer / Git Changes entry points
  const extras = await page.evaluate((p) => contextMenuExtras({ entry: { path: p, isDir: false, name: 'Calc.cs' } }, '').map((x) => x[0]), path.join(R, 'src', 'Calc.cs'));
  ok('file context menu: Git: View History / Git: Blame', extras.includes('Git: View History') && extras.includes('Git: Blame'), extras.join(', '));
  await page.evaluate(() => showSide('git'));
  await page.click('button[title^="View Branch History"]');
  await page.waitForFunction(() => GH.open && !GH.loading && GH.commits.length, null, { timeout: 10000 }).catch(() => {});
  ok('Git Changes has a history button', await page.evaluate(() => GH.open && !GH.file));
  await page.keyboard.press('Escape');

  const real = errors.filter((e) => !/Failed to load resource/.test(e));
  console.log(real.length ? `PAGE ERRORS:\n${real.join('\n')}` : 'PAGE ERRORS: none');
  await app.close();
})().catch((e) => { console.log(`TEST CRASHED at "${step}": ${e.message}`); process.exit(1); });
