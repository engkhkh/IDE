// Nova IDE - the browser of the Agent Manager's agents (like Google Antigravity's browser subagent): each agent gets its
// own hidden browser window (its own session, no downloads, no pop-ups) that it can open pages in, read (the page text
// and a numbered list of the links, buttons and fields on it), click, type into, scroll and take screenshots of. Every
// browser step records a frame, so the steps and the walkthrough show what the agent saw. Which sites it may open is
// set per agent: localhost only (the default — for testing the app it is building), any site, or no browser.
'use strict';
const path = require('path');
const fsp = require('fs/promises');

// ---------------- pure helpers (unit-tested) ----------------
const LOCAL = /^(localhost|127(\.\d{1,3}){3}|\[::1\]|::1|0\.0\.0\.0|[a-z0-9-]+\.localhost)$/i;
function allowed(url, mode = 'local') {
  if (mode === 'off') return { ok: false, reason: 'The browser is off for this agent' };
  let u;
  try { u = new URL(url); } catch { return { ok: false, reason: `Not a URL: ${url}` }; }
  if (u.protocol === 'about:' && u.href === 'about:blank') return { ok: true };
  if (u.protocol === 'file:') return { ok: true };
  if (!/^https?:$/.test(u.protocol)) return { ok: false, reason: `${u.protocol} pages are not allowed` };
  if (mode === 'any') return { ok: true };
  if (LOCAL.test(u.hostname)) return { ok: true };
  return { ok: false, reason: `${u.hostname} is not localhost: this agent may only open local pages (set "Browser: any site" for it)` };
}
// "http://localhost:3000" / "localhost:3000/x" / "/login" (relative to the current page) / a path in the worktree
function resolveUrl(input, current, worktree) {
  const s = String(input || '').trim();
  if (!s) throw new Error('Give a url');
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^(localhost|127\.0\.0\.1):\d/i.test(s)) return s;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(s)) return `http://${s}`;
  if (current && /^https?:/.test(current) && (s.startsWith('/') || s.startsWith('?') || s.startsWith('#'))) return new URL(s, current).href;
  if (worktree) {
    const f = path.resolve(worktree, s.replace(/^\/+/, ''));
    const rel = path.relative(worktree, f);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`${s} is outside the project`);
    return require('url').pathToFileURL(f).href;
  }
  return s;
}
function describe(p) {
  const lines = [`Page: ${p.title || '(no title)'}`, `URL: ${p.url}`];
  if (p.status && p.status >= 400) lines.push(`HTTP status: ${p.status}`);
  lines.push('', 'Text:', p.text ? p.text : '(no text)');
  lines.push('', p.elements.length ? 'Elements (use the number with browser_click / browser_type):' : 'No links, buttons or fields.');
  for (const e of p.elements) {
    let d = `[${e.i}] ${e.tag}${e.type ? `[${e.type}]` : ''}`;
    if (e.label) d += ` "${e.label}"`;
    if (e.name) d += ` name=${e.name}`;
    if (e.value) d += ` value="${e.value}"`;
    if (e.checked) d += ' (checked)';
    if (e.disabled) d += ' (disabled)';
    if (e.href) d += ` → ${e.href}`;
    if (e.options) d += ` options: ${e.options.join(' | ')}`;
    lines.push(d);
  }
  if (p.more) lines.push(`… and ${p.more} more elements (scroll, or read again)`);
  if (p.console && p.console.length) lines.push('', 'Console errors:', ...p.console.map((c) => `  ${c}`));
  return lines.join('\n');
}

// the page script: numbers the visible links / buttons / fields (data-nova-el) and returns the text and the list
const COLLECT = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  document.querySelectorAll('[data-nova-el]').forEach((e) => e.removeAttribute('data-nova-el'));
  const q = 'a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=checkbox], [role=tab], [role=menuitem], [contenteditable=""], [contenteditable=true], summary, [onclick]';
  const els = [...document.querySelectorAll(q)].filter(vis);
  const out = []; let i = 0;
  const lab = (e) => { const id = e.id && document.querySelector('label[for="' + CSS.escape(e.id) + '"]'); const p = e.closest('label');
    return (e.getAttribute('aria-label') || (id && id.innerText) || (p && e.tagName !== 'SELECT' && p.innerText) || (e.tagName !== 'SELECT' && e.innerText) || e.getAttribute('title') || e.getAttribute('placeholder') || e.getAttribute('alt') || (e.tagName === 'INPUT' && /submit|button|reset/.test(e.type) ? e.value : '') || '').replace(/\\s+/g, ' ').trim().slice(0, 80); };
  for (const e of els) {
    if (i >= 150) break;
    e.setAttribute('data-nova-el', ++i);
    const t = e.tagName.toLowerCase();
    const o = { i, tag: t };
    if (t === 'input') o.type = e.type;
    o.label = lab(e);
    if (e.name) o.name = e.name;
    if ((t === 'input' && !/password|checkbox|radio|submit|button/.test(e.type)) || t === 'textarea') { if (e.value) o.value = String(e.value).slice(0, 80); }
    if (t === 'input' && e.type === 'password' && e.value) o.value = '•'.repeat(Math.min(8, e.value.length));
    if ((e.type === 'checkbox' || e.type === 'radio') && e.checked) o.checked = true;
    if (e.disabled) o.disabled = true;
    if (t === 'a') o.href = e.getAttribute('href');
    if (t === 'select') { o.options = [...e.options].slice(0, 20).map((x) => (x.selected ? '*' : '') + x.text.trim()); }
    out.push(o);
  }
  const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').trim();
  return { title: document.title, url: location.href, text: text.length > 6000 ? text.slice(0, 6000) + '\\n…(' + (text.length - 6000) + ' more characters: browser_scroll / browser_read)' : text, elements: out, more: Math.max(0, els.length - out.length) };
})()`;
const ELEMENT = (n) => `document.querySelector('[data-nova-el="${Number(n)}"]')`;

// ---------------- the Electron driver ----------------
function electronDriver(a, opts) {
  const { BrowserWindow, session } = require('electron');
  const part = `agent-browser-${a.id}`;
  const ses = session.fromPartition(part);
  ses.on('will-download', (e) => e.preventDefault());
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  const win = new BrowserWindow({ show: false, width: 1280, height: 800, title: `Agent ${a.n}'s browser`, autoHideMenuBar: true, webPreferences: { partition: part, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  const wc = win.webContents;
  const consoleErrors = [];
  let status = 0;
  wc.on('console-message', (_e, level, message) => { if (level >= 3) { consoleErrors.push(String(message).slice(0, 300)); if (consoleErrors.length > 20) consoleErrors.shift(); } });
  wc.on('did-navigate', (_e, _url, code) => { status = code; });
  const guard = (e, url) => { const ok = allowed(url, a.browser); if (!ok.ok) { e.preventDefault(); consoleErrors.push(`(blocked) ${ok.reason}`); } };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  wc.setWindowOpenHandler(({ url }) => { if (allowed(url, a.browser).ok) setImmediate(() => wc.loadURL(url).catch(() => {})); return { action: 'deny' }; });
  win.on('close', (e) => { if (!d.closing) { e.preventDefault(); win.hide(); } }); // the user closing the window it was shown in only hides it
  const settle = async (ms = 15000) => {
    await new Promise((r) => setTimeout(r, 250));
    const t0 = Date.now();
    while (wc.isLoading() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 150));
  };
  const d = {
    closing: false,
    win,
    url: () => wc.getURL(),
    async load(url) {
      status = 0;
      try { await wc.loadURL(url); } catch (e) { if (!/ERR_ABORTED/.test(e.message)) throw new Error(`Could not open ${url}: ${e.message.replace(/^.*?(ERR_[A-Z_]+).*$/s, '$1')}`); }
      await settle();
    },
    async collect() { const p = await wc.executeJavaScript(COLLECT, true); p.status = status; p.console = consoleErrors.splice(0); return p; },
    async run(js) { return wc.executeJavaScript(js, true); },
    async insertText(t) { await wc.insertText(t); },
    async key(code) { wc.sendInputEvent({ type: 'keyDown', keyCode: code }); if (code === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r' }); wc.sendInputEvent({ type: 'keyUp', keyCode: code }); },
    settle,
    async capture() { const img = await wc.capturePage(); const size = img.getSize(); if (!size.width) return null; return (size.width > 960 ? img.resize({ width: 960 }) : img).toJPEG(70); },
    show() { win.show(); win.focus(); },
    close() { d.closing = true; try { win.destroy(); } catch { /* gone */ } ses.clearStorageData().catch(() => {}); }
  };
  return d;
}
let factory = electronDriver;
const drivers = new Map(); // agent id -> driver
function driver(a) {
  let d = drivers.get(a.id);
  if (!d) { d = factory(a); drivers.set(a.id, d); }
  return d;
}
function close(id) { const d = drivers.get(id); if (d) { drivers.delete(id); try { d.close(); } catch { /* gone */ } } }
function show(id) { const d = drivers.get(id); if (!d) throw new Error('This agent has no browser open'); d.show(); return { ok: true }; }

async function frame(a, d, shotsDir) {
  if (!shotsDir) return null;
  const jpg = await d.capture().catch(() => null);
  if (!jpg) return null;
  const dir = path.join(shotsDir, a.id);
  await fsp.mkdir(dir, { recursive: true });
  a.shotN = (a.shotN || 0) + 1;
  const f = path.join(dir, `${String(a.shotN).padStart(3, '0')}.jpg`);
  await fsp.writeFile(f, jpg);
  return f;
}
async function find(d, n) {
  const ok = await d.run(`!!${ELEMENT(n)}`);
  if (!ok) throw new Error(`There is no element [${n}] on the page now: browser_read for the current numbers`);
}

// ---------------- the tools ----------------
const TOOLS = [
  { name: 'browser_open', description: 'Open a page in your browser: a URL (http://localhost:3000/login), or an HTML file of the project (path relative to the project root). Returns the page text and its numbered links, buttons and fields.', inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } },
  { name: 'browser_read', description: 'Read the current page again: its text and numbered elements (numbers change when the page changes).', inputSchema: { type: 'object', properties: {} } },
  { name: 'browser_click', description: 'Click an element of the page by its number from the last browser_open / browser_read. Returns the page after the click.', inputSchema: { type: 'object', properties: { element: { type: 'integer' } }, required: ['element'] } },
  { name: 'browser_type', description: 'Type text into a field by its number (its old text is replaced; for a <select> give the option text). submit: true presses Enter after it.', inputSchema: { type: 'object', properties: { element: { type: 'integer' }, text: { type: 'string' }, submit: { type: 'boolean' } }, required: ['element', 'text'] } },
  { name: 'browser_scroll', description: 'Scroll the page down or up (a screen at a time), or to the top / bottom.', inputSchema: { type: 'object', properties: { direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'] } } } },
  { name: 'browser_screenshot', description: 'Take a screenshot of the page for the walkthrough (the user sees it); returns what is on the page.', inputSchema: { type: 'object', properties: { caption: { type: 'string' } } } }
];
const READ_ONLY = new Set(['browser_open', 'browser_read', 'browser_scroll', 'browser_screenshot']);
function makeRun(shotsDirOf) {
  const after = async (a, d, note) => {
    const p = await d.collect();
    const shot = await frame(a, d, await shotsDirOf(a));
    return { content: (note ? `${note}\n\n` : '') + describe(p), shot, url: p.url, title: p.title };
  };
  return {
    async browser_open(a, { url }) {
      const d = driver(a);
      const target = resolveUrl(url, d.url(), a.worktree);
      const ok = allowed(target, a.browser);
      if (!ok.ok) throw new Error(ok.reason);
      await d.load(target);
      return after(a, d);
    },
    async browser_read(a) { const d = drivers.get(a.id); if (!d) throw new Error('No page is open: browser_open first'); return after(a, d); },
    async browser_click(a, { element }) {
      const d = drivers.get(a.id); if (!d) throw new Error('No page is open: browser_open first');
      await find(d, element);
      const what = await d.run(`(() => { const e = ${ELEMENT(element)}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const o = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
        e.dispatchEvent(new PointerEvent('pointerdown', o)); e.dispatchEvent(new MouseEvent('mousedown', o)); if (e.focus) e.focus(); e.dispatchEvent(new PointerEvent('pointerup', o)); e.dispatchEvent(new MouseEvent('mouseup', o)); e.click();
        return (e.innerText || e.value || e.getAttribute('aria-label') || e.tagName).trim().replace(/\\s+/g, ' ').slice(0, 60); })()`);
      await d.settle();
      return after(a, d, `Clicked [${element}] "${what}"`);
    },
    async browser_type(a, { element, text, submit }) {
      const d = drivers.get(a.id); if (!d) throw new Error('No page is open: browser_open first');
      await find(d, element);
      const kind = await d.run(`(() => { const e = ${ELEMENT(element)}; e.scrollIntoView({ block: 'center' }); e.focus();
        if (e.tagName === 'SELECT') return 'select'; if (e.isContentEditable) { document.getSelection().selectAllChildren(e); return 'editable'; }
        if (e.type === 'checkbox' || e.type === 'radio') return 'check'; if (e.select) e.select(); return 'field'; })()`);
      const t = String(text);
      if (kind === 'select') {
        const r = await d.run(`(() => { const e = ${ELEMENT(element)}; const want = ${JSON.stringify(t)}.toLowerCase(); const o = [...e.options].find((x) => x.text.trim().toLowerCase() === want || x.value.toLowerCase() === want) || [...e.options].find((x) => x.text.toLowerCase().includes(want));
          if (!o) return 'none'; e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return o.text; })()`);
        if (r === 'none') throw new Error(`[${element}] has no option "${t}"`);
      } else if (kind === 'check') {
        const want = /^(true|yes|on|1|check(ed)?)$/i.test(t.trim());
        await d.run(`(() => { const e = ${ELEMENT(element)}; if (e.checked !== ${want}) e.click(); })()`);
      } else {
        await d.insertText(t);
        // a page that ignores real typing (or a window that has no focus): set the value the way frameworks see it
        await d.run(`(() => { const e = ${ELEMENT(element)}; const want = ${JSON.stringify(t)}; if (e.isContentEditable) { if (e.innerText.trim() !== want.trim()) e.innerText = want; return; }
          if (e.value !== want) { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set; set.call(e, want); e.dispatchEvent(new Event('input', { bubbles: true })); }
          e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      }
      if (submit) {
        const before = d.url();
        await d.key('Enter');
        await d.settle();
        if (d.url() === before) await d.run(`(() => { const e = ${ELEMENT(element)}; const f = e && e.form; if (f && !f.dataset.novaSubmitted) { f.dataset.novaSubmitted = '1'; if (f.requestSubmit) f.requestSubmit(); else f.submit(); } })()`).catch(() => {});
        await d.settle();
      }
      return after(a, d, `Typed into [${element}]${submit ? ' and pressed Enter' : ''}`);
    },
    async browser_scroll(a, { direction = 'down' }) {
      const d = drivers.get(a.id); if (!d) throw new Error('No page is open: browser_open first');
      await d.run(`(() => { const h = innerHeight * 0.85; ${JSON.stringify(direction)} === 'top' ? scrollTo(0, 0) : ${JSON.stringify(direction)} === 'bottom' ? scrollTo(0, document.documentElement.scrollHeight) : scrollBy(0, ${direction === 'up' ? '-h' : 'h'}); })()`);
      await new Promise((r) => setTimeout(r, 200));
      return after(a, d, `Scrolled ${direction}`);
    },
    async browser_screenshot(a, { caption }) {
      const d = drivers.get(a.id); if (!d) throw new Error('No page is open: browser_open first');
      const r = await after(a, d, `Screenshot${caption ? `: ${caption}` : ''} (saved for the walkthrough)`);
      return r;
    }
  };
}

module.exports = { TOOLS, READ_ONLY, allowed, resolveUrl, describe, COLLECT, makeRun, close, show, drivers, setFactory(f) { factory = f || electronDriver; } };
