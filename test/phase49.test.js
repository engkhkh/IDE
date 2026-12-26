// Phase 49: more language servers (PHP, Java, Kotlin, Ruby, Bash, YAML, Dockerfile, Lua), SQL IntelliSense from the
// connection's schema, AI commit messages / reviews from the Git diff.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execSync } = require('child_process');

test('language servers: the new languages and their install commands', () => {
  const { SERVERS, serverFor } = require('../main/lsp/servers');
  const ids = SERVERS.map((s) => s.id);
  for (const id of ['php', 'java', 'kotlin', 'ruby', 'bash', 'yaml', 'dockerfile', 'lua']) assert.ok(ids.includes(id), id);
  assert.strictEqual(serverFor('php').def.id, 'php');
  assert.strictEqual(serverFor('shell').def.id, 'bash');
  assert.strictEqual(serverFor('dockerfile').def.install.command, 'npm install -g dockerfile-language-server-nodejs');
  assert.strictEqual(serverFor('yaml').def.install.command, 'npm install -g yaml-language-server');
  assert.strictEqual(serverFor('ruby').def.install.command, 'gem install ruby-lsp');
  assert.match(serverFor('java').def.missing, /jdtls/);
  // an npm server found in an npm folder that is not on PATH, run with that PATH (its shim needs node)
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nova49-'));
  const bin = path.join(home, '.local', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'intelephense'), '#!/bin/sh\n', { mode: 0o755 });
  const oldHome = process.env.HOME; const oldPath = process.env.PATH;
  process.env.HOME = home; process.env.PATH = '/usr/bin:/bin';
  try {
    delete require.cache[require.resolve('../main/aiclis')];
    const spec = SERVERS.find((s) => s.id === 'php').resolve();
    assert.strictEqual(spec.command, path.join(bin, 'intelephense'));
    assert.deepStrictEqual(spec.args, ['--stdio']);
    assert.ok(spec.env.PATH.split(path.delimiter).includes(bin));
  } finally { process.env.HOME = oldHome; process.env.PATH = oldPath; delete require.cache[require.resolve('../main/aiclis')]; }
});

// renderer/sqlsense.js in a vm context with a stand-in Monaco
function loadSqlSense(schema) {
  const K = { Field: 4, Struct: 21, Interface: 7, Function: 1, Keyword: 13 };
  const ctx = {
    bus: { on() {} }, DBX: { current: 'postgres://u@h/db', schema: null, queryConns: new Map() }, console,
    api: { db: { schema: async () => schema } }, lspPathOf: (u) => u.path, normPathKey: (p) => p, dbxKind: () => 'postgres', dbxLabel: (c) => c,
    monacoRef: { languages: { CompletionItemKind: K, CompletionItemInsertTextRule: { InsertAsSnippet: 4 } }, Range: function R(a, b, c, d) { Object.assign(this, { a, b, c, d }); }, MarkerSeverity: { Warning: 4 }, editor: { setModelMarkers: (m, o, list) => { ctx.markers = list; } } }
  };
  vm.createContext(ctx);
  vm.runInContext(`${fs.readFileSync(path.join(__dirname, '..', 'renderer', 'sqlsense.js'), 'utf8')}\nthis.sqs = { sqsRefs, sqsComplete, sqsHover, sqsCheck, sqsFind };`, ctx);
  return ctx;
}
function model(text) {
  const lines = text.split('\n');
  const offsetAt = (p) => lines.slice(0, p.lineNumber - 1).reduce((s, l) => s + l.length + 1, 0) + p.column - 1;
  const posAt = (o) => { let n = 0; for (let i = 0; i < lines.length; i++) { if (o <= n + lines[i].length) return { lineNumber: i + 1, column: o - n + 1 }; n += lines[i].length + 1; } return { lineNumber: lines.length, column: 1 }; };
  return {
    uri: { path: '/q.sql' }, getValue: () => text, getOffsetAt: offsetAt, getPositionAt: posAt, getLineContent: (n) => lines[n - 1], isDisposed: () => false, getLanguageId: () => 'sql',
    getWordUntilPosition: (p) => { const l = lines[p.lineNumber - 1].slice(0, p.column - 1); const m = /[\w$]*$/.exec(l); return { word: m[0], startColumn: p.column - m[0].length, endColumn: p.column }; },
    getWordAtPosition: (p) => { const l = lines[p.lineNumber - 1]; let a = p.column - 1; let b = a; while (a > 0 && /[\w$]/.test(l[a - 1])) a--; while (b < l.length && /[\w$]/.test(l[b])) b++; return a === b ? null : { word: l.slice(a, b), startColumn: a + 1, endColumn: b + 1 }; }
  };
}
const SCHEMA = { dialect: 'postgres', objects: [
  { name: 'customers', schema: 'public', type: 'table', rows: 500, columns: [{ name: 'id', type: 'integer', pk: true, notNull: true }, { name: 'name', type: 'text' }, { name: 'email', type: 'text' }] },
  { name: 'orders', schema: 'public', type: 'table', rows: 50000, columns: [{ name: 'id', type: 'integer', pk: true }, { name: 'customer_id', type: 'integer' }, { name: 'total', type: 'numeric(10,2)' }], foreignKeys: [{ from: 'customer_id', table: 'customers', to: 'id' }] },
  { name: 'sales.invoices', schema: 'sales', type: 'table', columns: [{ name: 'number', type: 'text' }] },
  { name: 'big_spenders', schema: 'public', type: 'view', columns: [{ name: 'name', type: 'text' }] },
  { name: 'refresh_totals', schema: 'public', type: 'procedure' }
] };

const eq = (a, b, m) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, m);
test('SQL IntelliSense: tables after FROM / JOIN, columns after alias., columns of the statement\'s tables', async () => {
  const { sqs } = loadSqlSense(SCHEMA);
  eq(sqs.sqsRefs('SELECT * FROM orders o JOIN customers AS c ON c.id = o.customer_id WHERE 1'), [{ table: 'orders', alias: 'o' }, { table: 'customers', alias: 'c' }]);
  eq(sqs.sqsRefs('select * from orders, customers c'), [{ table: 'orders', alias: null }, { table: 'customers', alias: 'c' }]);
  const at = async (text) => { const i = text.indexOf('|'); const t = text.replace('|', ''); const m = model(t); return (await sqs.sqsComplete(m, m.getPositionAt(i))).suggestions; };
  let s = await at('SELECT * FROM |');
  eq(s.filter((x) => x.kind === 21 || x.kind === 7).map((x) => x.label).sort(), ['big_spenders', 'customers', 'orders', 'sales.invoices']);
  assert.ok(!s.some((x) => x.kind === 13), 'no keywords where a table goes');
  s = await at('SELECT o.| FROM orders o JOIN customers c ON c.id = o.customer_id');
  eq(s.map((x) => x.label), ['id', 'customer_id', 'total']);
  assert.match(s[2].detail, /numeric/);
  s = await at('SELECT c.na| FROM orders o JOIN customers c ON c.id = o.customer_id;');
  eq(s.map((x) => x.label), ['id', 'name', 'email']);
  s = await at('SELECT * FROM sales.|');
  eq(s.map((x) => x.label), ['invoices']);
  s = await at('SELECT | FROM orders WHERE total > 10');
  const labels = s.map((x) => x.label);
  assert.ok(labels.includes('customer_id') && labels.includes('total'), 'the statement\'s columns');
  assert.ok(labels.includes('DATE_TRUNC') && labels.includes('COUNT') && labels.includes('GROUP BY'), 'functions and keywords');
  assert.ok(labels.includes('refresh_totals'));
  assert.ok(s.find((x) => x.label === 'customer_id').sortText < s.find((x) => x.label === 'COUNT').sortText);
});

test('SQL IntelliSense: hovers and unknown-table markers', async () => {
  const ctx = loadSqlSense(SCHEMA);
  const t = 'WITH recent AS (SELECT * FROM orders) SELECT o.total FROM recent r JOIN customers c ON true JOIN ordrs o ON true;';
  const m = model(t);
  const h1 = await ctx.sqs.sqsHover(m, m.getPositionAt(t.indexOf('customers c') + 2));
  assert.match(h1.contents[0].value, /\*\*customers\*\* \(table, 500 rows\)/);
  assert.match(h1.contents[1].value, /🔑 id \| `integer`/);
  const t2 = 'SELECT o.total FROM orders o';
  const m2 = model(t2);
  const h2 = await ctx.sqs.sqsHover(m2, m2.getPositionAt(t2.indexOf('total') + 1));
  assert.match(h2.contents[0].value, /\*\*orders\.total\*\* `numeric\(10,2\)`/);
  const h3 = await ctx.sqs.sqsHover(model('SELECT * FROM orders'), { lineNumber: 1, column: 17 });
  assert.match(h3.contents[2].value, /customer_id → customers\.id/);
  await ctx.sqs.sqsCheck(m);
  eq(ctx.markers.map((x) => x.message), ['ordrs: no such table or view in postgres://u@h/db'], 'the CTE "recent" is not flagged');
  await ctx.sqs.sqsCheck(model("SELECT 'from nowhere' FROM orders -- join missing\n"));
  eq(ctx.markers, [], 'strings and comments are ignored');
});

test('git:diffText: staged or all changes with new files, recent subjects, size limit', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'nova49git-'));
  const g = (c) => execSync(`git -c user.name=t -c user.email=t@t ${c}`, { cwd: repo, stdio: 'pipe' }).toString();
  g('init -q'); fs.writeFileSync(path.join(repo, 'a.js'), 'let a = 1;\n'); g('add .'); g('commit -qm "feat: first"');
  fs.writeFileSync(path.join(repo, 'a.js'), 'let a = 2;\n'); fs.writeFileSync(path.join(repo, 'new.txt'), 'hello\n');
  const handlers = {};
  require('../main/git').register({ ipcMain: { handle: (n, f) => { handlers[n] = f; } }, send() {}, broadcast() {} });
  let d = await handlers['git:diffText']({}, repo, false);
  assert.match(d.diff, /-let a = 1;\n\+let a = 2;/);
  assert.match(d.diff, /\+\+\+ b\/new\.txt\n\+hello/);
  assert.deepStrictEqual(d.subjects, ['feat: first']);
  g('add a.js');
  d = await handlers['git:diffText']({}, repo, true);
  assert.match(d.diff, /a\.js/);
  assert.ok(!/new\.txt/.test(d.diff), 'staged only');
  d = await handlers['git:diffText']({}, repo, false, 40);
  assert.ok(d.truncated && /diff cut at 40/.test(d.diff));
});
