// Phase 58: the browser agent in the Agent Manager, with Electron's real browser — the agent (the scripted stand-in AI
// of test/agent-mock.js) starts the project's server in the background, opens it in its own hidden browser, fills in
// a text field and a <select>, types the password, clicks Sign in (and, for a second agent, presses Enter), takes a
// screenshot; the steps show 🌐 with frames, the walkthrough has the browser recording and a player; a site that is
// not localhost is refused; the server and the browser are gone when the agent is done.
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = process.env.NOVA_APP || path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const SERVER = `const http = require('http');
const port = Number(process.env.PORT || 18664);
const page = (body) => '<!doctype html><html><head><title>Shop</title><style>body{font:16px sans-serif;margin:40px;background:#f4f6fb}h1{color:#0e639c}</style></head><body>' + body + '</body></html>';
http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
    res.setHeader('content-type', 'text/html');
    if (req.method === 'POST' && req.url === '/login') {
      const f = new URLSearchParams(b);
      if (f.get('password') === 'secret') return res.end(page('<h1>Welcome, ' + f.get('user') + ' (' + f.get('role') + ')</h1><a href="/">Sign out</a>'));
      res.statusCode = 401; return res.end(page('<h1>Wrong password</h1>'));
    }
    res.end(page('<h1>Sign in</h1><form method="post" action="/login"><p><label>User <input name="user"></label></p><p><select name="role"><option>Viewer</option><option>Admin</option></select></p><p><input type="password" name="password" placeholder="Password"></p><button>Sign in</button></form><script>document.querySelector("input[name=user]").addEventListener("input", () => { document.title = "Shop (typing)"; });</script>'));
  });
}).listen(port, '127.0.0.1', () => console.log('listening on http://localhost:' + port));
`;

(async () => {
  const mock = await require(path.join(APP, 'test', 'agent-mock.js')).start(18663);
  const D = path.join(W, 'p58');
  fs.rmSync(D, { recursive: true, force: true });
  const P = path.join(D, 'shop');
  fs.mkdirSync(P, { recursive: true });
  fs.writeFileSync(path.join(P, 'server.js'), SERVER);
  execSync('git init -q -b main && git -c user.name=t -c user.email=t@t add -A && git -c user.name=t -c user.email=t@t commit -qm init', { cwd: P });
  const ud = path.join(W, 'ud58-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false, aiProvider: 'localai', aiBaseUrl: 'http://127.0.0.1:18663/v1', aiModel: 'agent-model' }));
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
  const waitStatus = (n, st, ms = 60000) => page.waitForFunction(([k, s]) => { const a = AGM.list.find((x) => x.n === k); return a && s.split('|').includes(a.status); }, [n, st], { timeout: ms }).then(() => true, () => false);
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()));

  await page.keyboard.press('Control+Alt+M');
  await page.waitForSelector('#agmView:not(.hidden)', { timeout: 10000 }).catch(() => {});
  ok('New agent: a Browser option (localhost only by default)', await page.evaluate(() => $('#agmBrowser').value === 'local' && [...$('#agmBrowser').options].map((o) => o.value).join() === 'local,any,off'));
  await page.selectOption('#agmMode', 'run');
  await page.selectOption('#agmCmds', 'auto');
  await page.fill('#agmTask', 'Check that you can sign in on the login page (port 18664)');
  await page.click('#agmStart');
  let sawWindow = false, sawWatch = false;
  for (let i = 0; i < 200; i++) {
    const a = await agent(1);
    if (!sawWindow) sawWindow = (await windows()).some((t) => /Agent 1's browser|Shop/.test(t));
    if (!sawWatch) sawWatch = await page.evaluate(() => !!$('#agmWatch'));
    if (a && ['done', 'failed'].includes(a.status)) break;
    await wait(100);
  }
  const a1 = await agent(1);
  ok('the agent works and finishes', a1.status === 'done', `${a1.status} ${a1.error || ''}`);
  ok('…in its own hidden browser window (and 🌐 Watch its browser while it works)', sawWindow && sawWatch, `window ${sawWindow}, watch ${sawWatch}`);
  const tools = a1.steps.filter((s) => s.kind === 'tool');
  ok('steps: server in the background, open, type ×3, click, screenshot — no errors', tools.map((s) => s.tool).join() === 'run_command,browser_open,browser_type,browser_type,browser_type,browser_click,browser_screenshot' && tools.every((s) => !s.isError), tools.map((s) => `${s.tool}${s.isError ? `: ${s.result.slice(0, 120)}` : ''}`).join(' | '));
  ok('…run_command background: the server is listening', /^started in the background \(pid \d+\)[^\n]*\nlistening on http:\/\/localhost:18664/.test(tools[0].result), tools[0].result.slice(0, 120));
  ok('…browser_open: the page text and its numbered elements', /^Page: Shop\nURL: http:\/\/localhost:18664\/\n\nText:\nSign in/.test(tools[1].result) && /\[1\] input\[text\] "User" name=user\n\[2\] select name=role options: \*Viewer \| Admin\n\[3\] input\[password\] "Password" name=password\n\[4\] button "Sign in"/.test(tools[1].result), tools[1].result);
  ok('…browser_type: real typing (the page saw input events), the <select> chosen', /value="ann"/.test(tools[2].result) && /Page: Shop \(typing\)/.test(tools[2].result) && /options: Viewer \| \*Admin/.test(tools[3].result) && /input\[password\] "Password" name=password value="••••••"/.test(tools[4].result), `${tools[2].result.split('\n').slice(0, 1)} / ${(tools[3].result.match(/options: .*/) || [''])[0]} / ${(tools[4].result.match(/input\[password\].*/) || [''])[0]}`);
  ok('…browser_click Sign in: the form is posted, the next page read', /^Clicked \[4\] "Sign in"\n\nPage: Shop\nURL: http:\/\/localhost:18664\/login\n\nText:\nWelcome, ann \(Admin\)/.test(tools[5].result), tools[5].result.slice(0, 200));
  ok('…the walkthrough says so', /Welcome, ann \(Admin\)<\/strong> ✔/.test(await page.evaluate(() => ($('#agmWalk') || {}).innerHTML || '')));
  // a real screenshot: a JPEG of the page, not empty
  const frame = await page.evaluate(async (s) => { const u = await api.agents.shot(AGM.sel, s); return typeof u === 'string' ? u : ''; }, tools[6].shot);
  const jpg = Buffer.from(frame.replace(/^data:image\/jpeg;base64,/, ''), 'base64');
  const dims = (() => { for (let i = 2; i < jpg.length - 9;) { if (jpg[i] !== 0xff) return null; const m = jpg[i + 1], len = jpg.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc2) return [jpg.readUInt16BE(i + 7), jpg.readUInt16BE(i + 5)]; i += 2 + len; } return null; })();
  ok('a frame per browser step: real screenshots of the page (JPEG, 960 wide)', tools.filter((s) => s.shot).length === 6 && jpg[0] === 0xff && jpg[1] === 0xd8 && dims && dims[0] === 960 && jpg.length > 5000, `${dims} ${jpg.length} bytes`);
  // the walkthrough tab: the recording strip and the player
  await page.waitForSelector('#agmStrip .agm-frame img[src^="data:image/jpeg"]', { timeout: 10000 }).catch(() => {});
  const strip = await page.evaluate(() => ({ n: $$('#agmStrip .agm-frame').length, imgs: [...$$('#agmStrip img')].filter((i) => i.naturalWidth > 0).length, key: $$('#agmStrip .agm-frame.key').length, cap: $$('#agmStrip .agm-cap')[5] && $$('#agmStrip .agm-cap')[5].textContent }));
  ok('Walkthrough: 🌐 Browser recording with the frames (the screenshot marked)', strip.n === 6 && strip.imgs === 6 && strip.key === 1 && strip.cap === '6. 📸 Signed in', JSON.stringify(strip));
  await page.click('#agmPlay');
  await page.waitForSelector('#agmBig', { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => $('#agmBig') && $('#agmBig').naturalWidth > 0, null, { timeout: 5000 }).catch(() => {});
  const cap1 = await page.evaluate(() => $('#agmBigCap').textContent);
  await page.click('#agmNext');
  const cap2 = await page.evaluate(() => $('#agmBigCap').textContent);
  ok('…▶ Play: the frames large, ← →', /^1 \/ 6 · browser_open localhost:18664 · http:\/\/localhost:18664\//.test(cap1) && /^2 \/ 6 · browser_type \[1\] "ann"/.test(cap2), `${cap1} | ${cap2}`);
  await page.click('#agmBigClose');
  await page.click('.agm-tabs [data-tab="steps"]');
  const st = await page.evaluate(() => [...$$('#agmBody .agm-step summary')].map((s) => s.textContent));
  ok('Steps: 🌐 for the browser steps, with thumbnails', /🔧 run_command node server\.js \(in the background\)/.test(st[0]) && /^🌐 browser_open localhost:18664/.test(st[1]) && /^🌐 browser_click \[4\]/.test(st[5]) && await page.evaluate(() => $$('#agmBody .agm-step.br .agm-thumb').length === 6), st.join(' | '));
  await wait(500);
  const left = await windows();
  let serverGone = false;
  try { await fetch('http://127.0.0.1:18664/'); } catch { serverGone = true; }
  ok('done: its browser window and its server are gone', !left.some((t) => /Agent 1's browser|Shop/.test(t)) && serverGone, `${left.join(',')} server gone: ${serverGone}`);

  // agent 2: Enter in the password field submits the form
  await page.fill('#agmTask', 'Sign in on the login page with Enter (port 18664)');
  await page.click('#agmStart');
  await waitStatus(2, 'done|failed');
  const a2 = await agent(2);
  const t2 = a2.steps.filter((s) => s.kind === 'tool');
  ok('browser_type submit: Enter posts the form', a2.status === 'done' && /^Typed into \[3\] and pressed Enter\n\nPage: Shop\nURL: http:\/\/localhost:18664\/login\n\nText:\nWelcome, ann \(Admin\)/.test(t2[4] && t2[4].result), (t2[4] || {}).result);

  // agent 3: localhost only — another site is refused
  await page.fill('#agmTask', 'Sign in on a site far away (port 18666)');
  await page.click('#agmStart');
  await waitStatus(3, 'done|failed');
  const t3 = (await agent(3)).steps.filter((s) => s.tool === 'browser_open');
  ok('localhost only: https://example.com is refused', t3.length === 1 && t3[0].isError && /^Error: example\.com is not localhost/.test(t3[0].result), t3[0] && t3[0].result);
  ok('PAGE ERRORS: none', errors.length === 0, errors.slice(0, 5).join(' | '));
  await app.close();
  mock.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
