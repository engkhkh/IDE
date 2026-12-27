// Test helper (Phase 52): a stand-in AI server (OpenAI chat completions with tool calls) that plays scripted agents:
// the task decides the script, the phase (PLANNING / IMPLEMENTING in the system prompt) and the number of tool
// results since the last user message decide the next move.
'use strict';
const http = require('http');

function call(name, input) { return { id: `call_${name}_${Math.random().toString(36).slice(2, 7)}`, type: 'function', function: { name, arguments: JSON.stringify(input) } }; }
function reply(content, toolCalls) { return { choices: [{ message: { role: 'assistant', content: content || null, ...(toolCalls ? { tool_calls: toolCalls } : {}) }, finish_reason: toolCalls ? 'tool_calls' : 'stop' }] }; }

function script(body) {
  const sys = (body.messages.find((m) => m.role === 'system') || {}).content || '';
  const msgs = body.messages.filter((m) => m.role !== 'system');
  const task = msgs[0].content;
  let lastUser = 0;
  msgs.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
  const after = msgs.slice(lastUser + 1);
  const results = after.filter((m) => m.role === 'tool');
  const last = results[results.length - 1];
  const planning = /PLANNING/.test(sys);
  const follow = msgs[lastUser].content;
  if (/multiply/i.test(task)) {
    if (planning) return results.length === 0 ? reply('Let me look at the code first.', [call('read_file', { path: 'calc.js' })]) : reply('## Plan\n\n1. Add `multiply(a, b)` to **calc.js** and export it.\n2. Add a check to **test.js**.\n3. Verify with `node test.js`.');
    if (/also divide/i.test(follow)) {
      if (results.length === 0) return reply(null, [call('edit_file', { path: 'calc.js', old_text: 'module.exports = { add, multiply };', new_text: 'const divide = (a, b) => a / b;\nmodule.exports = { add, multiply, divide };' })]);
      return reply('Added `divide` too.');
    }
    switch (results.length) {
      case 0: return reply(null, [call('edit_file', { path: 'calc.js', old_text: 'module.exports = { add };', new_text: 'const multiply = (a, b) => a * b;\nmodule.exports = { add, multiply };' })]);
      case 1: return reply(null, [call('edit_file', { path: 'test.js', old_text: "console.log('ok');", new_text: "assert.strictEqual(calc.multiply(6, 7), 42);\nconsole.log('ok');" })]);
      case 2: return reply('Now the tests.', [call('run_command', { command: 'node test.js' })]);
      default: return reply(`## Walkthrough\n\n- **calc.js**: added \`multiply\`.\n- **test.js**: checks 6 × 7 = 42.\n\nVerified: \`node test.js\` → ${/exit code 0/.test(last.content) ? 'passed' : 'FAILED'}.`);
    }
  }
  if (/readme/i.test(task)) {
    if (results.length === 0) return reply(null, [call('write_file', { path: 'docs/USAGE.md', content: '# Usage\n\nRun `node test.js`.\n' })]);
    if (results.length === 1) return reply(null, [call('edit_file', { path: 'README.md', old_text: '# Calc', new_text: '# Calc\n\nSee docs/USAGE.md.' })]);
    return reply('## Walkthrough\n\n- New **docs/USAGE.md**\n- **README.md** links to it.');
  }
  if (/sign in|login page/i.test(task)) {
    // Phase 58: the browser agent — start the server, open the page, sign in by element numbers, screenshot, report
    const port = (task.match(/port (\d+)/) || [])[1] || '18658';
    const page = [...results].reverse().find((r) => /Elements \(use the number/.test(r.content));
    const num = (re) => { const m = page && page.content.split('\n').find((l) => re.test(l)); return m ? Number(m.match(/^\[(\d+)\]/)[1]) : 0; };
    if (planning) return results.length === 0 ? reply(null, [call('browser_open', { url: `http://localhost:${port}/` })]) : reply(`## Plan\n\nOpen the page and sign in. The page said: ${/Sign in/.test(last.content) ? 'Sign in' : last.content.slice(0, 80)}`);
    switch (results.length) {
      case 0: return reply('Starting the server first.', [call('run_command', { command: 'node server.js', background: true })]);
      case 1: return reply(null, [call('browser_open', { url: /far away/.test(task) ? 'https://example.com/' : `localhost:${port}` })]);
      case 2: if (/far away/.test(task)) return reply(`Blocked: ${last.content.slice(0, 120)}`); return reply(null, [call('browser_type', { element: num(/name=user/), text: 'ann' })]);
      case 3: return reply(null, [call('browser_type', { element: num(/name=role/), text: 'Admin' })]);
      case 4: return reply(null, [call('browser_type', { element: num(/input\[password\]/), text: 'secret', submit: /enter/i.test(task) })]);
      case 5: return /enter/i.test(task) ? reply(null, [call('browser_screenshot', { caption: 'after Enter' })]) : reply(null, [call('browser_click', { element: num(/button.*"Sign in"/) })]);
      case 6: return reply(null, [call('browser_screenshot', { caption: 'Signed in' })]);
      default: return reply(`## Walkthrough\n\nSigned in on the page: ${/Welcome, ann \(Admin\)/.test(last.content) ? 'it says **Welcome, ann (Admin)** ✔' : `NOT signed in: ${last.content.slice(0, 200)}`}.`);
    }
  }
  if (/escape/i.test(task)) return results.length === 0 ? reply(null, [call('read_file', { path: '../../../etc/passwd' })]) : reply(`Done: ${last.content.slice(0, 60)}`);
  if (/slow/i.test(task)) return results.length === 0 ? reply(null, [call('run_command', { command: 'sleep 30' })]) : reply('Done.');
  return reply('Nothing to do.');
}

function start(port) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'agent-model' }] }));
      const body = JSON.parse(b);
      calls.push(body);
      setTimeout(() => res.end(JSON.stringify(script(body))), 60);
    });
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r({ srv, calls, close: () => srv.close() })));
}
module.exports = { start, script };
