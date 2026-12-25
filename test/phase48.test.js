// Phase 48: local AI (Ollama, LM Studio, llama.cpp, Jan, vLLM) and more cloud providers; command-line coding agents
// (Claude Code, Codex, Gemini CLI...) with "Connect to Nova" MCP configuration; PostgreSQL tools (plans, activity,
// dashboard, maintenance, backup / restore).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { execSync, spawn } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova48-'));
process.env.HOME = path.join(tmp, 'home'); // the agents' user configuration (~/.codex) goes here
fs.mkdirSync(process.env.HOME, { recursive: true });
const AI = require('../main/ai');
const CL = require('../main/aiclis');

const free = (port) => new Promise((r) => { const s = net.createServer().once('error', () => r(false)).once('listening', () => s.close(() => r(true))).listen(port, '127.0.0.1'); });
// a stand-in Ollama (native /api + OpenAI-compatible /v1) and LM Studio
function mockAi(port, kind) {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (kind === 'ollama' && req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b', size: 4.7e9, details: { family: 'qwen2', parameter_size: '7.6B' } }, { name: 'llama3.2:latest', size: 2e9, details: {} }] }));
      if (kind === 'ollama' && req.url === '/api/pull') {
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        const m = JSON.parse(body).model;
        res.write(`${JSON.stringify({ status: 'pulling manifest' })}\n`);
        res.write(`${JSON.stringify({ status: `pulling ${m}`, total: 100, completed: 50 })}\n`);
        return setTimeout(() => res.end(`${JSON.stringify({ status: 'success' })}\n`), 50);
      }
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: kind === 'ollama' ? 'qwen2.5-coder:7b' : 'qwen/qwen3-coder-30b' }, { id: 'text-embedding-nomic' }] }));
      if (req.url === '/v1/chat/completions') {
        const j = JSON.parse(body);
        if (!j.stream) return res.end(JSON.stringify({ choices: [{ message: { content: `${kind}:${j.model}` }, finish_reason: 'stop' }] }));
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `Hello from ${kind} ` } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: j.model }, finish_reason: 'stop' }] })}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r(srv)));
}

test('providers: local ones need no key; cloud ones say which key and variable', () => {
  for (const p of ['ollama', 'lmstudio', 'llamacpp', 'jan', 'vllm']) assert.ok(AI.DEFAULTS[p].local, p);
  for (const p of ['gemini', 'openrouter', 'mistral', 'deepseek', 'groq', 'xai']) assert.ok(!AI.DEFAULTS[p].local && AI.DEFAULTS[p].env.length, p);
  assert.strictEqual(AI.keyProblem({ provider: 'lmstudio', baseUrl: 'http://localhost:1234/v1' }, null), null);
  assert.match(AI.keyProblem({ provider: 'gemini', baseUrl: AI.DEFAULTS.gemini.baseUrl }, null), /Google Gemini API key.*GEMINI_API_KEY or GOOGLE_API_KEY/);
  assert.strictEqual(AI.keyProblem({ provider: 'openai', baseUrl: 'http://my-server:9000/v1' }, null), null, 'a self-hosted OpenAI-compatible server');
  assert.strictEqual(AI.keyProblem({ provider: 'gemini' }, 'k'), null);
  // Gemini goes through the OpenAI protocol with a Bearer key
  const r = AI.buildRequest({ provider: 'gemini', baseUrl: AI.DEFAULTS.gemini.baseUrl, model: 'gemini-2.5-flash' }, 'KEY', 'sys', [{ role: 'user', content: 'hi' }]);
  assert.strictEqual(r.url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.strictEqual(r.headers.authorization, 'Bearer KEY');
});

test('models, local server detection, ollama pull, chat with the first model', async (t) => {
  const okO = await free(11434); const okL = await free(1234);
  if (!okO || !okL) return t.skip('ports 11434 / 1234 are in use');
  const o = await mockAi(11434, 'ollama');
  const l = await mockAi(1234, 'lmstudio');
  try {
    const m = await AI.listModels('ollama', 'http://localhost:11434/v1');
    assert.deepStrictEqual(m.models.map((x) => x.id), ['qwen2.5-coder:7b', 'llama3.2:latest']);
    assert.strictEqual(m.models[0].params, '7.6B');
    const lm = await AI.listModels('lmstudio', 'http://localhost:1234/v1');
    assert.strictEqual(lm.models[0].id, 'qwen/qwen3-coder-30b');
    const found = await AI.detectLocal();
    assert.deepStrictEqual(found.map((f) => f.provider), ['ollama', 'lmstudio']);
    // through the IPC handlers, as the app does (settings: LM Studio with no model chosen)
    const handlers = {};
    const sent = [];
    const userData = path.join(tmp, 'ud');
    fs.mkdirSync(userData, { recursive: true });
    const settingsMod = require('../main/settings');
    settingsMod.read = async () => ({ aiProvider: 'lmstudio', aiModel: '', aiBaseUrl: '' });
    AI.register({ ipcMain: { handle: (n, f) => { handlers[n] = f; } }, send: (ch, p) => sent.push([ch, p]), app: { getPath: () => userData } });
    const st = await handlers['ai:status']();
    assert.strictEqual(st.local, true);
    const c = await handlers['ai:chat']({}, 1, { system: 's', messages: [{ role: 'user', content: 'hi' }] });
    assert.strictEqual(c.text, 'Hello from lmstudio qwen/qwen3-coder-30b', 'the server\'s first model');
    const turn = await handlers['ai:turn']({}, 2, { system: 's', messages: [{ role: 'user', content: 'x' }] });
    assert.strictEqual(turn.text, 'lmstudio:qwen/qwen3-coder-30b');
    const p = await handlers['ai:pull']({}, 'http://localhost:11434/v1', 'deepseek-coder-v2');
    assert.deepStrictEqual(p, { ok: true });
    assert.ok(sent.some(([ch, x]) => ch === 'ai:pullProgress' && x.completed === 50 && x.model === 'deepseek-coder-v2'));
    const err = await handlers['ai:models']({}, 'vllm', 'http://localhost:8000/v1');
    assert.ok(err.error, 'vLLM is not running');
  } finally { o.close(); l.close(); }
});

test('coding agents: catalog, launch with a local model, MCP configuration per agent', async () => {
  for (const id of ['claude', 'codex', 'gemini', 'qwen', 'copilot', 'opencode', 'aider', 'cursor-agent']) assert.ok(CL.AGENTS.find((a) => a.id === id), id);
  assert.ok(CL.EDITORS.find((e) => e.id === 'antigravity'));
  assert.strictEqual(CL.launch('claude').command, 'claude');
  assert.strictEqual(CL.launch('codex', { local: true }).command, 'codex --oss');
  const ai = CL.launch('aider', { local: true, baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5-coder:7b' });
  assert.strictEqual(ai.command, 'aider --model ollama_chat/qwen2.5-coder:7b');
  assert.deepStrictEqual(ai.env, { OLLAMA_API_BASE: 'http://localhost:11434' });
  const qw = CL.launch('qwen', { local: true, baseUrl: 'http://localhost:1234/v1', model: 'qwen3' });
  assert.deepStrictEqual(qw.env, { OPENAI_BASE_URL: 'http://localhost:1234/v1', OPENAI_API_KEY: 'local', OPENAI_MODEL: 'qwen3' });
  assert.match(CL.launch('gemini', { prompt: "explain the build's errors" }).command, /^gemini (['"])explain the build('\\''|')s errors\1?/);
  const root = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(root, '.gemini'), { recursive: true });
  fs.writeFileSync(path.join(root, '.gemini', 'settings.json'), JSON.stringify({ theme: 'Dracula', mcpServers: { other: { command: 'x' } } }));
  const url = 'http://127.0.0.1:7811/mcp';
  for (const id of ['claude', 'gemini', 'qwen', 'opencode', 'cursor-agent', 'codex', 'copilot']) assert.ok((await CL.connect(id, root, url)).ok, id);
  const j = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepStrictEqual(j(path.join(root, '.mcp.json')).mcpServers.nova, { type: 'http', url });
  const g = j(path.join(root, '.gemini', 'settings.json'));
  assert.deepStrictEqual(g.mcpServers, { other: { command: 'x' }, nova: { httpUrl: url } });
  assert.strictEqual(g.theme, 'Dracula', 'other settings kept');
  assert.deepStrictEqual(j(path.join(root, '.qwen', 'settings.json')).mcpServers.nova, { httpUrl: url });
  assert.deepStrictEqual(j(path.join(root, 'opencode.json')).mcp.nova, { type: 'remote', url, enabled: true });
  assert.deepStrictEqual(j(path.join(root, '.cursor', 'mcp.json')).mcpServers.nova, { url });
  assert.deepStrictEqual(j(path.join(process.env.HOME, '.copilot', 'mcp-config.json')).mcpServers.nova, { type: 'http', url, tools: ['*'] });
  // codex: ~/.codex/config.toml, our table replaced, the rest kept
  const toml = path.join(process.env.HOME, '.codex', 'config.toml');
  fs.writeFileSync(toml, 'model = "gpt-5-codex"\n\n[mcp_servers.nova]\nurl = "http://old"\n\n[mcp_servers.other]\ncommand = "x"\n');
  await CL.connect('codex', root, url);
  const t = fs.readFileSync(toml, 'utf8');
  assert.match(t, /model = "gpt-5-codex"/);
  assert.match(t, /\[mcp_servers\.other\]\ncommand = "x"/);
  assert.strictEqual((t.match(/\[mcp_servers\.nova\]/g) || []).length, 1);
  assert.match(t, /\[mcp_servers\.nova\]\nurl = "http:\/\/127\.0\.0\.1:7811\/mcp"/);
  assert.ok((await CL.connect('aider', root, url)).error, 'Aider has no MCP');
});

test('coding agents: detection finds commands on PATH and in npm / pip folders', async () => {
  const bin = path.join(process.env.HOME, '.local', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'gemini'), '#!/bin/sh\necho "0.21.3"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'antigravity'), '#!/bin/sh\necho "$@" > "$HOME/opened"\n', { mode: 0o755 });
  const d = await CL.detect();
  const gem = d.agents.find((a) => a.id === 'gemini');
  assert.strictEqual(gem.path, path.join(bin, 'gemini'), '~/.local/bin is searched');
  assert.strictEqual(gem.version, '0.21.3');
  assert.ok(d.editors.find((e) => e.id === 'antigravity').path);
  assert.strictEqual(d.agents.find((a) => a.id === 'goose').path, null);
});

// ---------------- PostgreSQL ----------------
const PG = process.env.NOVA_PG_URL || 'postgres://postgres:novapass@127.0.0.1:5433/postgres?ssl=disable';
const pgUp = () => { try { execSync(`PGPASSWORD=novapass psql "${PG.replace('?ssl=disable', '')}" -tAc "select 1"`, { stdio: 'pipe', timeout: 5000 }); return true; } catch { return false; } };

test('flattenPlan: depth, self share, misestimates and big sequential scans', () => {
  const T = require('../main/db/pgtools');
  const nodes = T.flattenPlan({ 'Node Type': 'Hash Join', 'Join Type': 'Inner', 'Total Cost': 100, 'Startup Cost': 1, 'Plan Rows': 10, 'Actual Total Time': 50, 'Actual Rows': 5000, 'Actual Loops': 1,
    Plans: [{ 'Node Type': 'Seq Scan', 'Relation Name': 'orders', Alias: 'o', 'Total Cost': 80, 'Startup Cost': 0, 'Plan Rows': 20000, 'Actual Total Time': 40, 'Actual Rows': 20000, 'Actual Loops': 1, Filter: '(total > 100)', 'Rows Removed by Filter': 3 },
      { 'Node Type': 'Hash', 'Total Cost': 5, 'Startup Cost': 0, 'Plan Rows': 10, 'Actual Total Time': 2, 'Actual Rows': 10, 'Actual Loops': 1 }] });
  assert.deepStrictEqual(nodes.map((n) => [n.depth, n.type]), [[0, 'Hash Join'], [1, 'Seq Scan'], [1, 'Hash']]);
  assert.strictEqual(nodes[1].detail, 'on orders o');
  assert.strictEqual(nodes[1].pct, 80);
  assert.strictEqual(nodes[0].pct, 16);
  assert.ok(nodes[1].seqScanBig);
  assert.strictEqual(nodes[0].misestimate, 500);
  assert.strictEqual(nodes[1].removed, 3);
});

test('PostgreSQL tools against a server: explain (analyze rolled back), activity + cancel, dashboard, maintenance, backup / restore', { skip: !pgUp() && 'no PostgreSQL on 127.0.0.1:5433' }, async () => {
  const S = require('../main/dbserver');
  const psql = (sql, db = 'postgres') => execSync(`PGPASSWORD=novapass psql -h 127.0.0.1 -p 5433 -U postgres -d ${db} -tAqc "${sql}"`, { encoding: 'utf8' }).trim();
  psql('DROP DATABASE IF EXISTS t48'); psql('DROP DATABASE IF EXISTS t48r');
  psql('CREATE DATABASE t48');
  psql('CREATE TABLE items (id serial primary key, cat int, price numeric); INSERT INTO items (cat, price) SELECT g % 50, g FROM generate_series(1, 30000) g; ANALYZE items;', 't48');
  const url = PG.replace('/postgres?', '/t48?');
  const e = await S.pgTools(url, 'explain', { sql: 'SELECT cat, count(*) FROM items WHERE price > 10 GROUP BY cat;' });
  assert.ok(!e.error, e.error);
  assert.strictEqual(e.analyze, false);
  assert.ok(e.nodes.some((n) => n.type === 'Seq Scan' && n.detail === 'on items'));
  assert.ok(e.hints.some((x) => /Seq Scan on items .*index/.test(x)));
  const d = await S.pgTools(url, 'explain', { sql: 'DELETE FROM items', analyze: true });
  assert.strictEqual(d.nodes[0].type, 'ModifyTable');
  assert.ok(d.executionTime > 0);
  assert.strictEqual(psql('SELECT count(*) FROM items', 't48'), '30000', 'EXPLAIN ANALYZE was rolled back');
  assert.match((await S.pgTools(url, 'explain', { sql: 'SELECT 1; SELECT 2' })).error, /one statement/);
  // a long query shows in the Activity Monitor and can be cancelled
  const sleeper = spawn('psql', ['-h', '127.0.0.1', '-p', '5433', '-U', 'postgres', '-d', 't48', '-c', 'SELECT pg_sleep(30)'], { env: { ...process.env, PGPASSWORD: 'novapass', PGAPPNAME: 'sleeper48' } });
  let errOut = '';
  sleeper.stderr.on('data', (x) => { errOut += x; });
  await new Promise((r) => setTimeout(r, 800));
  const a = await S.pgTools(url, 'activity');
  const s = a.sessions.find((x) => x.application === 'sleeper48');
  assert.ok(s && s.state === 'active' && /pg_sleep/.test(s.query), JSON.stringify(a.sessions.map((x) => x.application)));
  assert.ok(a.sessions.some((x) => x.me));
  assert.deepStrictEqual(await S.pgTools(url, 'cancel', { pid: s.pid }), { ok: true });
  await new Promise((r) => sleeper.on('close', r));
  assert.match(errOut, /canceling statement due to user request/);
  const db = await S.pgTools(url, 'dashboard');
  assert.strictEqual(db.info.database, 't48');
  assert.ok(db.tables.some((x) => x.name === 'items' && Number(x.live_rows) === 30000));
  assert.ok(db.databases.some((x) => x.name === 't48'));
  assert.ok(db.extensions.some((x) => x.name === 'pg_trgm'));
  assert.ok(db.roles.some((x) => x.name === 'postgres' && x.superuser));
  assert.ok(db.sequences.some((x) => x.name === 'items_id_seq'));
  assert.ok(db.settings.some((x) => x.name === 'shared_buffers'));
  const v = await S.pgTools(url, 'maintenance', { action: 'vacuum', table: 'public.items' });
  assert.ok(v.ok && v.notices.some((n) => /vacuuming "t48.public.items"/.test(n)), JSON.stringify(v));
  assert.ok((await S.pgTools(url, 'extension', { name: 'pg_trgm' })).ok);
  assert.strictEqual(psql("SELECT count(*) FROM pg_extension WHERE extname = 'pg_trgm'", 't48'), '1');
  assert.match((await S.pgTools(url, 'createDatabase', { name: 'bad name;' })).error, /letters/);
  // backup (custom) -> restore into a new database; a plain .sql backup goes through psql
  const lines = [];
  const file = path.join(tmp, 't48.backup');
  const b = await S.pgTools(url, 'backup', { file, format: 'custom' }, {}, (l) => lines.push(l));
  assert.ok(b.ok && b.size > 1000, JSON.stringify(b));
  assert.ok(lines.some((l) => /pg_dump: (dumping contents of table|saving)/.test(l)), 'pg_dump --verbose lines reach the log');
  assert.ok((await S.pgTools(url, 'createDatabase', { name: 't48r' })).ok);
  const r = await S.pgTools(url, 'restore', { file, database: 't48r', noOwner: true }, {}, () => {});
  assert.ok(r.ok, JSON.stringify(r));
  assert.match(r.tool, /pg_restore$/);
  assert.strictEqual(psql('SELECT count(*) FROM items', 't48r'), '30000');
  const sql = path.join(tmp, 't48.sql');
  assert.ok((await S.pgTools(url, 'backup', { file: sql, format: 'plain', what: 'schema' }, {}, () => {})).ok);
  assert.match(fs.readFileSync(sql, 'utf8'), /CREATE TABLE public\.items/);
  psql('DROP DATABASE IF EXISTS t48s'); psql('CREATE DATABASE t48s');
  const rs = await S.pgTools(url, 'restore', { file: sql, database: 't48s' }, {}, () => {});
  assert.ok(rs.ok && /psql$/.test(rs.tool), JSON.stringify(rs));
  assert.strictEqual(psql("SELECT count(*) FROM information_schema.tables WHERE table_name = 'items'", 't48s'), '1');
  assert.match((await S.pgTools('mysql://x@127.0.0.1:3306/db', 'dashboard')).error, /PostgreSQL connections/);
});
