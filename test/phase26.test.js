// Phase 26: AI tool-calling turns (Anthropic / OpenAI forms), inline completion clean-up, .pubxml profiles
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ai = require('../main/ai');
const J = (x) => JSON.parse(JSON.stringify(x));
const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8');
const fnSrc = (file, name) => { const t = src(file); const i = t.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return t.slice(i, t.indexOf('\n}\n', i) + 2); };

const convo = [
  { role: 'user', content: 'fix Add' },
  { role: 'assistant', content: 'Reading.', toolCalls: [{ id: 't1', name: 'read_file', input: { path: 'Calc.cs' } }] },
  { role: 'tool', results: [{ id: 't1', name: 'read_file', content: '1 class Calc', isError: false }, { id: 't2', name: 'x', content: 'Error: no', isError: true }] }
];
const tools = [{ name: 'read_file', description: 'Read', inputSchema: { type: 'object', properties: { path: { type: 'string' } } } }];

test('AI agent turn: Anthropic tool_use / tool_result', () => {
  const r = ai.turnRequest(ai.config({ aiProvider: 'anthropic' }), 'k', 'sys', convo, tools, 500);
  assert.strictEqual(r.body.stream, undefined);
  assert.strictEqual(r.body.max_tokens, 500);
  assert.deepStrictEqual(r.body.tools, [{ name: 'read_file', description: 'Read', input_schema: tools[0].inputSchema }]);
  assert.deepStrictEqual(r.body.messages[1], { role: 'assistant', content: [{ type: 'text', text: 'Reading.' }, { type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'Calc.cs' } }] });
  assert.deepStrictEqual(r.body.messages[2], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '1 class Calc' }, { type: 'tool_result', tool_use_id: 't2', content: 'Error: no', is_error: true }] });
  assert.deepStrictEqual(ai.fromProvider('anthropic', { content: [{ type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 'x', name: 'search', input: { query: 'Add' } }], stop_reason: 'tool_use' }), { text: 'Let me look.', toolCalls: [{ id: 'x', name: 'search', input: { query: 'Add' } }], stop: 'tool_use' });
});

test('AI agent turn: OpenAI-compatible tool_calls / tool messages', () => {
  const r = ai.turnRequest(ai.config({ aiProvider: 'openai', aiBaseUrl: 'http://x/v1' }), 'k', 'sys', convo, tools);
  assert.deepStrictEqual(r.body.tools, [{ type: 'function', function: { name: 'read_file', description: 'Read', parameters: tools[0].inputSchema } }]);
  assert.deepStrictEqual(r.body.messages.map((m) => m.role), ['system', 'user', 'assistant', 'tool', 'tool']);
  assert.deepStrictEqual(r.body.messages[2].tool_calls, [{ id: 't1', type: 'function', function: { name: 'read_file', arguments: '{"path":"Calc.cs"}' } }]);
  assert.deepStrictEqual(r.body.messages[3], { role: 'tool', tool_call_id: 't1', content: '1 class Calc' });
  assert.deepStrictEqual(ai.fromProvider('openai', { choices: [{ message: { content: null, tool_calls: [{ id: 'c', function: { name: 'build', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }), { text: '', toolCalls: [{ id: 'c', name: 'build', input: {} }], stop: 'tool_calls' });
});

test('Inline completion text: fences off, no repeat of the rest of the line', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fnSrc('aiagent.js', 'aicClean')}; this.f = aicClean;`, ctx);
  const model = (line) => ({ getLineContent: () => line });
  assert.strictEqual(ctx.f('```csharp\nreturn a + b;\n```', model('    '), { lineNumber: 1, column: 5 }), 'return a + b;');
  assert.strictEqual(ctx.f('a + b);', model('Add(); '), { lineNumber: 1, column: 5 }), 'a + b');
  assert.strictEqual(ctx.f('   \n', model(''), { lineNumber: 1, column: 1 }), '');
});

test('Publish profiles: .pubxml written as Visual Studio does, read back', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fnSrc('publish.js', 'pubParse')}; const pubEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); ${fnSrc('publish.js', 'pubXml')}; this.f = { pubParse, pubXml };`, ctx);
  const p = { configuration: 'Release', framework: 'net8.0', publishDir: 'bin\\Release\\net8.0\\publish\\linux\\', runtime: 'linux-x64', selfContained: true, singleFile: true, readyToRun: false, trimmed: true, deleteExisting: true };
  const xml = ctx.f.pubXml(p);
  for (const l of ['<PublishProtocol>FileSystem</PublishProtocol>', '<_TargetId>Folder</_TargetId>', '<RuntimeIdentifier>linux-x64</RuntimeIdentifier>', '<SelfContained>true</SelfContained>', '<PublishSingleFile>true</PublishSingleFile>', '<PublishTrimmed>true</PublishTrimmed>', '<DeleteExistingFiles>true</DeleteExistingFiles>']) assert.ok(xml.includes(l), l);
  assert.deepStrictEqual(J(ctx.f.pubParse(xml)), { target: 'folder', scmUrl: '', siteUrl: '', user: '', launch: true, ...p }); // since 0.29: target fields (Azure App Service)
  const portable = ctx.f.pubXml({ ...p, runtime: '', selfContained: true, singleFile: true, trimmed: true });
  assert.ok(!/RuntimeIdentifier|PublishTrimmed/.test(portable) && /<SelfContained>false<\/SelfContained>/.test(portable) && /<PublishSingleFile>false/.test(portable), 'portable publish ignores runtime-only options');
});
