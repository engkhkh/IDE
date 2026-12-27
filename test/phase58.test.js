// Phase 58: the Agent Manager's browser agent (like Antigravity's) — which sites an agent may open (localhost only /
// any / none), URLs from what agents write, the page listing with numbered elements, servers started in the
// background, the browser tools in the agent loop (with a stand-in browser here; the real one is in e2e58), a frame
// recorded per browser step, planning limited to looking, and everything closed when the agent is done.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova58-'));
const settingsMod = require('../main/settings');
settingsMod.read = async () => ({ aiProvider: 'localai', aiBaseUrl: 'http://127.0.0.1:18657/v1', aiModel: 'agent-model' });
const M = require('../main/agentmgr');
const BR = require('../main/agentbrowser');
const handlers = {};
M.register({ ipcMain: { handle: (n, f) => { handlers[n] = f; } }, send: () => {}, broadcast: () => {} });
const call = (n, ...a) => handlers[`agents:${n}`]({}, ...a);

const SERVER = `const http = require('http');
const port = Number(process.env.PORT || 18658);
const page = (body) => '<!doctype html><html><head><title>Shop</title></head><body>' + body + '</body></html>';
http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
    res.setHeader('content-type', 'text/html');
    if (req.method === 'POST' && req.url === '/login') {
      const f = new URLSearchParams(b);
      if (f.get('password') === 'secret') return res.end(page('<h1>Welcome, ' + f.get('user') + ' (' + f.get('role') + ')</h1><a href="/">Sign out</a>'));
      res.statusCode = 401; return res.end(page('<h1>Wrong password</h1>'));
    }
    res.end(page('<h1>Sign in</h1><form method="post" action="/login"><label>User <input name="user"></label><select name="role"><option>Viewer</option><option>Admin</option></select><input type="password" name="password" placeholder="Password"><button>Sign in</button></form>'));
  });
}).listen(port, '127.0.0.1', () => console.log('listening on http://localhost:' + port));
`;
function repo() {
  const root = fs.mkdtempSync(path.join(tmp, 'repo-'));
  fs.writeFileSync(path.join(root, 'server.js'), SERVER);
  execSync('git init -q && git -c user.name=t -c user.email=t@t add -A && git -c user.name=t -c user.email=t@t commit -qm init', { cwd: root });
  return root;
}
const until = async (id, pred, ms = 30000) => { const end = Date.now() + ms; for (;;) { const a = M.get(id); if (pred(a)) return a; if (Date.now() > end) throw new Error(`timeout: ${a.status} ${a.error || ''}`); await new Promise((r) => setTimeout(r, 100)); } };

// a stand-in browser: really fetches the pages (so the background server is really used) and parses the few elements
function fakeDriver(log) {
  return (a) => {
    let url = 'about:blank', html = '', fields = {}, status = 0;
    const parse = () => {
      const els = [];
      let i = 0;
      for (const m of html.matchAll(/<(input|select|button|a)\b([^>]*)>([^<]*)/g)) {
        const attr = (n) => ((m[2].match(new RegExp(`${n}="([^"]*)"`)) || [])[1]);
        const e = { i: ++i, tag: m[1] };
        if (m[1] === 'input') e.type = attr('type') || 'text';
        e.label = m[3].trim() || attr('placeholder') || (m[1] === 'input' && !attr('type') ? 'User' : '');
        if (attr('name')) e.name = attr('name');
        if (m[1] === 'a') e.href = attr('href');
        if (m[1] === 'select') e.options = [...html.slice(m.index).matchAll(/<option>([^<]*)/g)].slice(0, 2).map((x) => x[1]);
        els.push(e);
      }
      return els;
    };
    const get = async (u, body) => {
      const r = await fetch(u, body ? { method: 'POST', body: new URLSearchParams(body), headers: { 'content-type': 'application/x-www-form-urlencoded' } } : {});
      url = r.url; status = r.status; html = await r.text(); fields = {};
    };
    let focused = 0;
    const d = {
      url: () => url,
      async load(u) { log.push(`load ${u}`); if (u.startsWith('file:')) { url = u; html = fs.readFileSync(new URL(u), 'utf8'); return; } await get(u); },
      async collect() { return { title: (html.match(/<title>([^<]*)/) || [])[1] || '', url, status, text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), elements: parse(), more: 0, console: [] }; },
      async run(js) {
        const n = Number((js.match(/data-nova-el="(\d+)"/) || [])[1]);
        const e = parse()[n - 1];
        if (js.startsWith('!!')) return !!e;
        if (/requestSubmit/.test(js)) return null;
        if (/e\.click\(\);\n/.test(js) || /e\.click\(\); *\n? *return \(e\.innerText/.test(js)) { log.push(`click ${n}`); if (e.tag === 'button') await get(new URL('/login', url).href, fields); return e.label; }
        if (/return 'select'/.test(js)) { focused = n; return e.tag === 'select' ? 'select' : 'field'; }
        if (/const want = .*toLowerCase\(\); const o =/.test(js)) { const t = JSON.parse(js.match(/const want = ("(?:[^"\\]|\\.)*")/)[1]); fields[e.name] = t; return t; }
        if (/const want = /.test(js)) return null; // the value fallback: insertText already set it
        return null;
      },
      async insertText(t) { const e = parse()[focused - 1]; fields[e.name] = t; log.push(`type ${e.name}`); },
      async key(k) { log.push(`key ${k}`); if (k === 'Enter') await get(new URL('/login', url).href, fields); },
      async settle() {},
      async capture() { return Buffer.from([0xff, 0xd8, 0xff, 0xd9]); },
      show() {},
      close() { log.push('close'); }
    };
    return d;
  };
}

let ai;
test.before(async () => { ai = await require('./agent-mock').start(18657); });
test.after(() => ai.close());

test('which sites an agent may open; the URLs agents write; the page listing', () => {
  assert.ok(BR.allowed('http://localhost:3000/x', 'local').ok);
  assert.ok(BR.allowed('http://127.0.0.1:8080', 'local').ok);
  assert.ok(BR.allowed('http://app.localhost/', 'local').ok);
  assert.ok(BR.allowed('file:///tmp/x.html', 'local').ok);
  assert.match(BR.allowed('https://example.com/', 'local').reason, /example\.com is not localhost/);
  assert.ok(BR.allowed('https://example.com/', 'any').ok);
  assert.match(BR.allowed('http://localhost/', 'off').reason, /off/);
  assert.match(BR.allowed('javascript:alert(1)', 'any').reason, /javascript: pages are not allowed/);
  assert.match(BR.allowed('chrome://settings', 'any').reason, /not allowed/);
  const wt = path.join(tmp, 'wt');
  assert.strictEqual(BR.resolveUrl('localhost:3000/login', '', wt), 'http://localhost:3000/login');
  assert.strictEqual(BR.resolveUrl('http://x.test/a', '', wt), 'http://x.test/a');
  assert.strictEqual(BR.resolveUrl('/login?x=1', 'http://localhost:5173/home', wt), 'http://localhost:5173/login?x=1');
  assert.strictEqual(BR.resolveUrl('public/index.html', '', wt), require('url').pathToFileURL(path.join(wt, 'public', 'index.html')).href);
  assert.throws(() => BR.resolveUrl('../../etc/passwd', '', wt), /outside the project/);
  const text = BR.describe({ title: 'Shop', url: 'http://localhost:1/', status: 401, text: 'Sign in', elements: [{ i: 1, tag: 'input', type: 'text', label: 'User', name: 'user', value: 'ann' }, { i: 2, tag: 'select', name: 'role', options: ['*Viewer', 'Admin'] }, { i: 3, tag: 'a', label: 'Help', href: '/help' }, { i: 4, tag: 'button', label: 'Go', disabled: true }], more: 3, console: ['TypeError: x is undefined'] });
  assert.strictEqual(text, 'Page: Shop\nURL: http://localhost:1/\nHTTP status: 401\n\nText:\nSign in\n\nElements (use the number with browser_click / browser_type):\n[1] input[text] "User" name=user value="ann"\n[2] select name=role options: *Viewer | Admin\n[3] a "Help" → /help\n[4] button "Go" (disabled)\n… and 3 more elements (scroll, or read again)\n\nConsole errors:\n  TypeError: x is undefined');
});

test('a server started in the background keeps running until the agent is done', async () => {
  const root = repo();
  const a = { id: 'bgtest', worktree: root };
  const out = await M.RUN.run_command(a, { command: `PORT=18659 node server.js`, background: true });
  assert.match(out, /^started in the background \(pid \d+\); it runs until you are done\nlistening on http:\/\/localhost:18659/);
  assert.match(await (await fetch('http://127.0.0.1:18659/')).text(), /Sign in/);
  assert.match(await M.RUN.run_command(a, { command: 'echo bye; exit 4', background: true }), /^exited with code 4 \(it did not keep running\)\nbye/);
  for (const p of a.bg) process.kill(-p.pid, 'SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
  await assert.rejects(fetch('http://127.0.0.1:18659/'));
});

test('the browser agent: background server, open, type, choose, click, screenshot; frames; done closes it all', async () => {
  const log = [];
  BR.setFactory(fakeDriver(log));
  const root = repo();
  const a0 = await call('create', root, { task: 'Check that you can sign in on the login page (port 18658)', mode: 'run', commands: 'auto', browser: 'local' });
  assert.ok(!a0.error, a0.error);
  assert.strictEqual(a0.browser, 'local');
  const a = await until(a0.id, (x) => ['done', 'failed'].includes(x.status));
  assert.strictEqual(a.status, 'done', a.error);
  const tools = a.steps.filter((s) => s.kind === 'tool');
  assert.deepStrictEqual(tools.map((s) => s.tool), ['run_command', 'browser_open', 'browser_type', 'browser_type', 'browser_type', 'browser_click', 'browser_screenshot']);
  assert.ok(tools.every((s) => !s.isError), tools.filter((s) => s.isError).map((s) => s.result).join(' | '));
  assert.match(tools[1].result, /^Page: Shop\nURL: http:\/\/localhost:18658\/\n[\s\S]*\[1\] input\[text\] "User" name=user\n\[2\] select name=role options: Viewer \| Admin\n\[3\] input\[password\] "Password" name=password\n\[4\] button "Sign in"/);
  assert.match(tools[5].result, /^Clicked \[4\] "Sign in"\n\nPage: Shop[\s\S]*Welcome, ann \(Admin\)/);
  assert.match(a.walkthrough, /Welcome, ann \(Admin\)\*\* ✔/);
  const shots = tools.filter((s) => s.shot);
  assert.strictEqual(shots.length, 6, 'a frame for each browser step');
  assert.ok(shots.every((s) => fs.existsSync(s.shot) && s.url), 'saved, with the URL');
  assert.match(await call('shot', a.id, shots[0].shot), /^data:image\/jpeg;base64,\/9j\/2Q==$/);
  assert.match((await call('shot', a.id, path.join(root, 'server.js'))).error, /Not a screenshot/);
  assert.ok(log.includes('close'), 'the browser is closed when the agent is done');
  await new Promise((r) => setTimeout(r, 300));
  await assert.rejects(fetch('http://127.0.0.1:18658/'), 'the background server is stopped too');
  // the tools the model was offered: browser ones included
  assert.ok(ai.calls.at(-1).tools.some((t) => t.function.name === 'browser_click'));
  assert.match(ai.calls.at(-1).messages[0].content, /local pages only/);
  // remove: its frames go
  const dir = path.dirname(shots[0].shot);
  await call('discard', a.id); await call('remove', a.id);
  assert.ok(!fs.existsSync(dir));
});

test('localhost only: another site is refused; no browser: no browser tools; planning only looks', async () => {
  const log = [];
  BR.setFactory(fakeDriver(log));
  const root = repo();
  let a = await call('create', root, { task: 'Sign in on a site far away (port 18660)', mode: 'run', commands: 'auto' });
  a = await until(a.id, (x) => ['done', 'failed'].includes(x.status));
  const open = a.steps.find((s) => s.tool === 'browser_open');
  assert.ok(open.isError);
  assert.match(open.result, /^Error: example\.com is not localhost/);
  assert.ok(!log.some((l) => /example/.test(l)));
  const before = ai.calls.length;
  a = await call('create', root, { task: 'Sign in on the login page (port 18661)', mode: 'run', commands: 'auto', browser: 'off' });
  a = await until(a.id, (x) => ['done', 'failed'].includes(x.status));
  assert.ok(ai.calls.slice(before).every((c) => c.tools.every((t) => !t.function.name.startsWith('browser_'))));
  assert.ok(a.steps.some((s) => s.tool === 'browser_open' && /not available/.test(s.result)), 'a call anyway is refused');
  // planning: open / read / scroll / screenshot only
  const srv = http.createServer((q, r) => r.end('<title>P</title><h1>Sign in</h1>')).listen(18662, '127.0.0.1');
  a = await call('create', root, { task: 'Sign in on the login page (port 18662)', mode: 'plan', commands: 'auto' });
  a = await until(a.id, (x) => x.status === 'review-plan');
  assert.match(a.plan, /The page said: Sign in/);
  const names = ai.calls.at(-1).tools.map((t) => t.function.name).filter((n) => n.startsWith('browser_')).sort();
  assert.deepStrictEqual(names, ['browser_open', 'browser_read', 'browser_screenshot', 'browser_scroll']);
  assert.ok(log.includes('close'), 'closed while the plan waits for review');
  srv.close();
  BR.setFactory(null);
});
