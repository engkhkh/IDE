// Phase 22: document groups (split editor), split terminal, spell checker, Endpoints Explorer
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p22', 'Shop');
  fs.rmSync(path.join(W, 'p22'), { recursive: true, force: true });
  const mk = (rel, text) => { fs.mkdirSync(path.dirname(path.join(D, rel)), { recursive: true }); fs.writeFileSync(path.join(D, rel), text); };
  const PORT = 5798;
  mk('Shop.Api/Shop.Api.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>\n');
  mk('Shop.Api/Properties/launchSettings.json', JSON.stringify({ profiles: { http: { commandName: 'Project', applicationUrl: `http://localhost:${PORT}` } } }, null, 2));
  mk('Shop.Api/Program.cs', [
    'var builder = WebApplication.CreateBuilder(args);', 'var app = builder.Build();',
    '// Calculate the totl of every order', 'var orders = app.MapGroup("/api/orders");',
    'orders.MapGet("/", () => Results.Ok());', 'orders.MapGet("/{id:int}", (int id) => new { id, item = "Helo wrld" });',
    'orders.MapPost("/", (Order o) => o);', 'app.MapControllers();', 'app.Run();', 'record Order(int Id, string GetOrderTotl);', ''
  ].join('\n'));
  mk('Shop.Api/Controllers/StockController.cs', [
    'namespace Shop.Api.Controllers;', '[ApiController]', '[Route("api/[controller]")]', 'public class StockController : ControllerBase', '{',
    '    [HttpGet("{sku}")]', '    public int Get(string sku) => 1;', '    [HttpDelete("{sku}")]', '    public void Remove(string sku) { }', '}', ''
  ].join('\n'));
  mk('notes.md', '# Notes\n\nThis paragrph has one mistake.\n\n```cs\nvar zzqx = 1;\n```\n');
  mk('b.txt', 'second file\n');

  const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ path: req.url, method: req.method })); });
  await new Promise((r) => server.listen(PORT, r));

  const ud = path.join(W, 'ud22-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  const P = (rel) => path.join(D, rel);
  await page.evaluate((p) => openFolder(p), D);
  await wait(1200);

  // ---------- document groups ----------
  await page.evaluate((p) => openFile(p), P('b.txt'));
  await page.evaluate((p) => openFile(p), P('notes.md'));
  await page.evaluate(() => editor.focus());
  await page.keyboard.press('Control+Alt+Backslash');
  await page.waitForSelector('#svPane:not(.hidden)', { timeout: 3000 }).catch(() => {});
  const g = await page.evaluate(() => ({ same: SV.editor.getModel() === state.active.model, tabs: [...$$('#sv-tabs .tab .name')].map((x) => x.textContent), mainRight: $('#editor').getBoundingClientRect().right, paneLeft: $('#svPane').getBoundingClientRect().left }));
  ok('Ctrl+Alt+\\ opens a second document group with the same document, side by side', g.same && g.tabs.join() === 'notes.md' && Math.abs(g.mainRight - g.paneLeft) < 4, JSON.stringify(g));
  await page.evaluate(() => { SV.editor.setPosition({ lineNumber: 1, column: 8 }); SV.editor.focus(); });
  await page.keyboard.type(' Book');
  ok('typing in the second group changes the document in both', await page.evaluate(() => state.active.model.getLineContent(1) === '# Notes Book' && SV.focused));
  await page.evaluate((p) => openFile(p), P('b.txt'));
  await page.evaluate(() => SV.editor.focus());
  await page.keyboard.press('Control+S');
  await wait(400);
  ok('Ctrl+S in the second group saves its document (not the main group\'s)', /^# Notes Book/.test(fs.readFileSync(P('notes.md'), 'utf8')) && await page.evaluate(() => /b\.txt$/.test(state.active.path)));
  await page.keyboard.press('Control+Alt+PageDown');
  ok('Ctrl+Alt+PageDown switches between the groups', await page.evaluate(() => !SV.focused && editor.hasTextFocus()));
  await page.evaluate(() => commands.splitEditor());
  ok('splitting again adds the main document as a tab of the group', await page.evaluate(() => SV.tabs.length === 2 && SV.active.path.endsWith('b.txt')));
  await page.evaluate(() => [...$$('#sv-tabs .tab')].find((t) => /notes/.test(t.textContent)).click());
  ok('clicking a group tab shows that document', await page.evaluate(() => SV.editor.getModel() === findTab(state.root + '/notes.md').model));
  await page.evaluate(() => closeTab(findTab(state.root + '/notes.md')));
  ok('closing a document leaves the group too', await page.evaluate(() => SV.tabs.length === 1 && SV.active.path.endsWith('b.txt')));
  await page.click('#svClose');
  ok('✕ closes the group', await page.evaluate(() => $('#svPane').classList.contains('hidden') && !SV.tabs.length) && (await page.evaluate(() => $('#editor').getBoundingClientRect().width)) > 900);

  // ---------- split terminal ----------
  await page.evaluate(() => commands.showTerminal());
  await page.waitForFunction(() => terminals.length >= 1, null, { timeout: 15000 }).catch(() => {});
  await wait(800);
  await page.click('#btnSplitTerm');
  await page.waitForFunction(() => terminals.length >= 2, null, { timeout: 15000 }).catch(() => {});
  await wait(800);
  const tl = await page.evaluate(() => { const [a, b] = terminals.slice(-2).map((t) => t.el.getBoundingClientRect()); return { group: terminals[terminals.length - 1].group === terminals[terminals.length - 2].group, both: terminals.slice(-2).every((t) => t.el.classList.contains('active')), aR: a.right, bL: b.left, aW: a.width, label: $('#termSelect').selectedOptions[0].textContent }; });
  ok('◫ splits the terminal: both side by side in one group', tl.group && tl.both && tl.aR <= tl.bL + 2 && tl.aW > 100 && /split 2\/2/.test(tl.label), JSON.stringify(tl));
  await page.evaluate(() => activeTerm.term.focus());
  await page.keyboard.type('echo SPLIT$((40+2))\n');
  await page.waitForFunction(() => { const b = activeTerm.term.buffer.active; let s = ''; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(); return /SPLIT42/.test(s); }, null, { timeout: 10000 }).catch(() => {});
  ok('the split terminal is a working shell', await page.evaluate(() => { const b = activeTerm.term.buffer.active; let s = ''; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(); return /SPLIT42/.test(s); }));
  await page.evaluate(() => terminals[terminals.length - 2].el.querySelector('textarea').focus());
  ok('clicking into the other half makes it the active terminal', await page.evaluate(() => activeTerm === terminals[terminals.length - 2]));
  await page.evaluate(() => commands.newTerminal());
  await page.waitForFunction(() => terminals.length >= 3, null, { timeout: 15000 }).catch(() => {});
  await wait(500);
  ok('a new (not split) terminal gets the whole panel', await page.evaluate(() => terminals.filter((t) => t.el.classList.contains('active')).length === 1));

  // ---------- spell checker ----------
  await page.evaluate((p) => openFile(p), P('Shop.Api/Program.cs'));
  await page.waitForFunction(() => monaco.editor.getModelMarkers({ owner: 'spell' }).some((m) => /totl/.test(m.message)), null, { timeout: 10000 }).catch(() => {});
  const marks = await page.evaluate(() => monaco.editor.getModelMarkers({ owner: 'spell', resource: state.active.model.uri }).map((m) => state.active.model.getValueInRange(m)).sort());
  ok('spelling: comments and prose strings are checked, code is not', JSON.stringify(marks) === JSON.stringify(['Helo', 'totl', 'wrld']), marks.join(','));
  await page.evaluate(() => { editor.setPosition({ lineNumber: 3, column: 22 }); editor.focus(); });
  await page.keyboard.press('Control+Period');
  await page.waitForSelector('.action-widget', { timeout: 5000 }).catch(() => {});
  const acts = await page.$$eval('.action-widget .action-label', (r) => r.map((x) => x.textContent));
  ok('Ctrl+. offers corrections, Ignore and Add to dictionary', acts.some((a) => a === 'Change to "total"') && acts.some((a) => /^Ignore "totl"/.test(a)) && acts.some((a) => /^Add "totl" to dictionary/.test(a)), acts.join(' | '));
  await page.locator('.action-widget .action-label', { hasText: 'Change to "total"' }).first().click();
  await wait(800);
  ok('choosing one fixes the word and the underline goes', await page.evaluate(() => /the total of/.test(state.active.model.getLineContent(3)) && !monaco.editor.getModelMarkers({ owner: 'spell', resource: state.active.model.uri }).some((m) => /totl/.test(m.message))));
  await page.evaluate(() => api.spell.add('wrld'));
  await page.evaluate(() => scRecheckAll());
  await wait(500);
  ok('a word added to the dictionary is no longer flagged', await page.evaluate(() => !monaco.editor.getModelMarkers({ owner: 'spell', resource: state.active.model.uri }).some((m) => /wrld/.test(m.message))) && /wrld/.test(fs.readFileSync(path.join(ud, 'exclusion.dic'), 'utf8')));
  ok('spelling marks stay out of the Error List', await page.evaluate(() => !/Helo/.test($('#panel-errors').textContent)));
  await page.evaluate((p) => openFile(p), P('Shop.Api/Program.cs'));
  await page.evaluate(() => editor.trigger('t', 'undo'));
  await page.evaluate((p) => openFile(p), P('README-missing.md').replace('README-missing.md', 'notes.md'));
  await page.waitForFunction(() => monaco.editor.getModelMarkers({ owner: 'spell', resource: state.active.model.uri }).length > 0, null, { timeout: 8000 }).catch(() => {});
  const mdMarks = await page.evaluate(() => monaco.editor.getModelMarkers({ owner: 'spell', resource: state.active.model.uri }).map((m) => state.active.model.getValueInRange(m)));
  ok('text files: every word, but not code blocks', JSON.stringify(mdMarks) === JSON.stringify(['paragrph']), mdMarks.join(','));
  await page.evaluate(() => commands.toggleSpellCheck());
  await wait(300);
  ok('Toggle Spell Checker turns it off', await page.evaluate(() => monaco.editor.getModelMarkers({ owner: 'spell' }).length === 0));
  await page.evaluate(() => commands.toggleSpellCheck());

  // ---------- Endpoints Explorer ----------
  await page.evaluate(() => commands.showEndpoints());
  await page.waitForFunction(() => $$('#epTree .ep-row').length >= 5, null, { timeout: 15000 }).catch(() => {});
  const rows = await page.$$eval('#epTree .ep-row', (r) => r.map((x) => `${x.children[0].textContent} ${x.children[1].textContent}`));
  const proj = await page.textContent('#epTree .ep-proj');
  ok('Endpoints Explorer: minimal APIs and controller actions of the project', JSON.stringify(rows) === JSON.stringify(['GET /api/orders', 'POST /api/orders', 'GET /api/orders/{id:int}', 'GET /api/Stock/{sku}', 'DELETE /api/Stock/{sku}']) && proj === `Shop.Api  (http://localhost:${PORT})`, `${proj} | ${rows.join(' | ')}`);
  await page.fill('#epFilter', 'stock');
  ok('filter', (await page.$$('#epTree .ep-row')).length === 2);
  await page.fill('#epFilter', '');
  await page.evaluate(() => { const r = [...$$('#epTree .ep-row')].find((x) => /Stock/.test(x.textContent) && /DELETE/.test(x.textContent)); r.dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true })); });
  await wait(500);
  ok('double-click goes to the action', await page.evaluate(() => /StockController\.cs$/.test(state.active.path) && editor.getPosition().lineNumber === 8));
  await page.evaluate(() => [...$$('#epTree .ep-row')].find((x) => /\{id:int\}/.test(x.textContent)).querySelector('.ep-gen').click());
  await page.waitForFunction(() => state.active && /Shop\.Api\.http$/.test(state.active.path), null, { timeout: 8000 }).catch(() => {});
  await wait(400);
  const httpText = fs.existsSync(P('Shop.Api/Shop.Api.http')) ? fs.readFileSync(P('Shop.Api/Shop.Api.http'), 'utf8') : '';
  ok('Generate Request creates Shop.Api.http with the host variable and the request', httpText === `@Shop_Api_HostAddress = http://localhost:${PORT}\n\nGET {{Shop_Api_HostAddress}}/api/orders/{id}\nAccept: application/json\n`, JSON.stringify(httpText));
  await page.evaluate(() => [...$$('#epTree .ep-row')].find((x) => /POST/.test(x.textContent)).querySelector('.ep-gen').click());
  await wait(800);
  const httpText2 = fs.readFileSync(P('Shop.Api/Shop.Api.http'), 'utf8');
  ok('a second one is added after ###, a POST with a JSON body', /\n###\n\nPOST \{\{Shop_Api_HostAddress\}\}\/api\/orders\/\nAccept: application\/json\nContent-Type: application\/json\n\n\{\n {2}\n\}\n$/.test(httpText2) && (httpText2.match(/@Shop_Api_HostAddress/g) || []).length === 1, JSON.stringify(httpText2));
  ok('the cursor is on the new request', await page.evaluate(() => /^POST /.test(state.active.model.getLineContent(editor.getPosition().lineNumber))));
  await page.evaluate(() => { editor.setPosition({ lineNumber: 3, column: 1 }); editor.focus(); });
  await page.evaluate(() => state.active.model.pushEditOperations([], [{ range: new monaco.Range(3, 1, 3, 100), text: 'GET {{Shop_Api_HostAddress}}/api/orders/7' }], () => null));
  await page.keyboard.press('Control+Alt+S');
  await page.waitForFunction(() => /200/.test(($('.hc-status') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
  ok('…and ▷ Send reaches the running app', /"path": "\/api\/orders\/7"/.test(await page.evaluate(() => ($('.hc-view[data-v="body"]') || {}).textContent.replace(/ /g, ' '))));

  // ---------- menus + palette ----------
  const km = await page.evaluate(() => api.keymap());
  ok('menus: split editor (Ctrl+Alt+\\), switch group, split terminal (Ctrl+Shift+5)', ['splitEditor:Ctrl+Alt+\\', 'focusOtherGroup:Ctrl+Alt+PageDown', 'splitTerminal:Ctrl+Shift+5'].every((x) => km.some((k) => `${k.cmd}:${k.key}` === x)));
  ok('palette has the new commands', await page.evaluate(() => ['splitEditor', 'closeSplit', 'splitTerminal', 'toggleSpellCheck', 'showEndpoints'].every((c) => typeof commands[c] === 'function' && COMMAND_LIST.some((p) => p[0] === c))));
  await page.evaluate(() => commands.splitEditor());
  await page.evaluate(() => commands.showEndpoints());
  await page.screenshot({ path: path.join(W, 'p22.png') });

  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  server.close();
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
