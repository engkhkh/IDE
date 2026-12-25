// Phase 45: Nova's own debug adapters (PHP / Xdebug, Java / jdb, Ruby / rdbg), Go / Rust / Ruby projects
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { PassThrough } = require('stream');
const { createServer } = require('../main/adapters/dapserver');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const frame = (o) => { const j = JSON.stringify(o); return `Content-Length: ${Buffer.byteLength(j)}\r\n\r\n${j}`; };
const read = (s) => s.read().toString().split(/Content-Length: \d+\r\n\r\n/).filter(Boolean).map((x) => JSON.parse(x));

test('dapserver: framing, responses (also errors), events, split and joined messages', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const dap = createServer({ initialize: () => ({ supportsConfigurationDoneRequest: true }), boom: () => { throw new Error('bad'); }, later: () => undefined }, input, output);
  const two = frame({ seq: 1, type: 'request', command: 'initialize', arguments: {} }) + frame({ seq: 2, type: 'request', command: 'boom' });
  input.write(two.slice(0, 20));
  input.write(two.slice(20));
  await new Promise((r) => setTimeout(r, 20));
  dap.event('stopped', { reason: 'breakpoint', threadId: 1 });
  const msgs = read(output);
  assert.deepStrictEqual(msgs.map((m) => [m.type, m.command || m.event, m.success]), [['response', 'initialize', true], ['response', 'boom', false], ['event', 'stopped', undefined]]);
  assert.strictEqual(msgs[1].message, 'bad');
  assert.strictEqual(msgs[0].request_seq, 1);
});

test('the adapters are registered, unpacked from app.asar, run with Electron as Node', () => {
  const d = src('main/dap.js');
  for (const [type, file] of [['php', 'php-xdebug.js'], ['java', 'java-jdb.js'], ['rdbg', 'ruby-rdbg.js']]) {
    assert.match(d, new RegExp(`${type}: \\{[\\s\\S]*?find: async \\(\\) => ownAdapter\\('${file}'\\)`), type);
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'main', 'adapters', file)), file);
  }
  assert.match(d, /replace\(\/app\\\.asar\(\[\\\\\/\]\)\/, 'app\.asar\.unpacked\$1'\)/);
  assert.match(d, /go: \{[\s\S]*?spec: \(exe\) => \(\{ kind: 'server', command: exe, args: \['dap', '--listen=127\.0\.0\.1:0'\] \}\)/);
  assert.ok(JSON.parse(src('package.json')).build.asarUnpack.includes('main/adapters/**'));
  // GDB: extra arguments (Rust pretty printers) only for gdb
  assert.match(d, /if \(Array\.isArray\(adapterArgs\) && adapterArgs\.length && type === 'gdb'\) spec\.args = \[\.\.\.adapterArgs\.map\(String\), \.\.\.spec\.args\];/);
});

test('PHP adapter: DBGp packets and properties', () => {
  const s = src('main/adapters/php-xdebug.js');
  assert.match(s, /-dxdebug\.mode=debug', '-dxdebug\.start_with_request=yes', `-dxdebug\.client_port=\$\{port\}`/);
  assert.match(s, /breakpoint_set', `-t \$\{type\} -f \$\{pathToFileURL\(file\)\.href\} -n \$\{b\.line\}`/);
  // the property parser (pulled out and run)
  const ctx = {};
  new Function('ctx', `${/const attrs = [^\n]*/.exec(s)[0]}\n${/function parseProps[\s\S]*?\n\}/.exec(s)[0]}\nctx.parse = parseProps;`)(ctx);
  const xml = '<property name="$items" fullname="$items" type="array" children="1" numchildren="2"><property name="a" fullname="$items[&quot;a&quot;]" type="int"><![CDATA[1]]></property><property name="b" fullname="$items[&quot;b&quot;]" type="string" encoding="base64"><![CDATA[bm92YQ==]]></property></property><property name="$r" fullname="$r" type="int"><![CDATA[42]]></property>';
  const p = ctx.parse(xml);
  assert.deepStrictEqual(p.map((x) => [x.name, x.type, x.children, x.kids.length]), [['$items', 'array', true, 2], ['$r', 'int', false, 0]]);
  assert.deepStrictEqual(p[0].kids.map((k) => [k.fullname, k.value]), [['$items["a"]', '1'], ['$items["b"]', 'nova']]);
  assert.strictEqual(p[1].value, '42');
});

test('Java adapter: jdb prompts, frames, locals and dumps', () => {
  const s = src('main/adapters/java-jdb.js');
  const PROMPT = /(?:^|\n)(?:> |[\w$.\-<> ]+\[\d+\] )$/;
  assert.ok(s.includes(PROMPT.source));
  for (const t of ['main[1] ', 'x\n> ', 'Thread-0[2] ']) assert.ok(PROMPT.test(t), t);
  assert.ok(!PROMPT.test('  [1] app.Main.main (Main.java:13)\n'));
  // the leading prompt is stripped from an answer, but not a frame line "  [1] ..."
  assert.strictEqual('  [1] app.Main.main (Main.java:13)\n'.replace(/^(?:> |[\w$.\-<>]+\[\d+\] )+/, ''), '  [1] app.Main.main (Main.java:13)\n');
  assert.strictEqual('main[1] Method arguments:\n'.replace(/^(?:> |[\w$.\-<>]+\[\d+\] )+/, ''), 'Method arguments:\n');
  assert.match(s, /-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127\.0\.0\.1:\$\{port\}/);
});

test('Go / Rust / Ruby: detection, commands, Error List', () => {
  const m = src('main.js');
  assert.match(m, /go\.mod[\s\S]*?type: 'go', label: 'Go', module: mod/);
  assert.match(m, /Cargo\.toml[\s\S]*?type: 'rust', label: 'Rust \(Cargo\)'/);
  assert.match(m, /Gemfile[\s\S]*?type: 'ruby', label: 'Ruby'/);
  const n = src('renderer/native.js');
  assert.match(n, /const flags = cfg === 'Release' \? '-ldflags="-s -w"' : '-gcflags="all=-N -l"';/);
  assert.match(n, /return \{ command: `cargo run\$\{r\}`, exe, tool: 'cargo' \};/);
  assert.match(n, /ruby -wc \$\{natQ\(natRel\(f\)\)\}/);
  for (const id of ['go', 'rust', 'ruby']) assert.match(n, new RegExp(`\\{ id: '${id}', name: `), id);
  const goRe = /^(\S+?\.go):(\d+):(\d+): (.+)$/;
  assert.deepStrictEqual(goRe.exec('./bad.go:4:9: undefined: undefinedThing').slice(1), ['./bad.go', '4', '9', 'undefined: undefinedThing']);
  const rbRe = /^(?:ruby: )?(\S+?\.rb):(\d+): (?:(warning): )?(.+?)(?: \(SyntaxError\))?$/;
  assert.deepStrictEqual(rbRe.exec('ruby: /p/bad.rb:2: syntax error, unexpected integer literal (SyntaxError)').slice(1, 5), ['/p/bad.rb', '2', undefined, 'syntax error, unexpected integer literal']);
  assert.ok(n.includes(rbRe.source));
  assert.match(n, /gdb_load_rust_pretty_printers\.py/);
});
