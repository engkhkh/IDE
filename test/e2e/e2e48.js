// Phase 48: local AI and more providers in AI Chat (Detect local AI, models, ollama pull, chat with a local model);
// AI Coding Agents (Claude Code, Codex, Gemini CLI, Aider... in the terminal, local models, Connect to Nova (MCP),
// Send to AI Agent, Open in Antigravity); PostgreSQL tools (Explain / Explain Analyze, Activity Monitor with Cancel,
// Dashboard with VACUUM and extensions, New Database, Back Up / Restore).
// Needs: PostgreSQL 16 client + server binaries (a server on 127.0.0.1:5433 is started in /tmp/pg48 if none answers),
// ports 11434 and 1234 free (stand-in Ollama and LM Studio).
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http'); const { execSync, spawn } = require('child_process');
const W = process.argv[2], APP = process.env.NOVA_APP || path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const sh = (c) => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (e) { return `EXIT ${e.status} ${e.stderr || ''}`; } };
const psql = (sql, db = 'postgres') => sh(`PGPASSWORD=novapass psql -h 127.0.0.1 -p 5433 -U postgres -d ${db} -tAqc "${sql}"`);

function mockAi(port, kind) {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (kind === 'ollama' && req.url === '/api/tags') return res.end(JSON.stringify({ models: (srv.models || ['qwen2.5-coder:7b']).map((n) => ({ name: n, size: 4.7e9, details: { parameter_size: '7.6B' } })) }));
      if (kind === 'ollama' && req.url === '/api/pull') {
        const m = JSON.parse(body).model;
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        res.write(`${JSON.stringify({ status: 'pulling manifest' })}\n`);
        let n = 0;
        const t = setInterval(() => { n += 25; res.write(`${JSON.stringify({ status: `pulling ${m}`, total: 100, completed: n })}\n`); if (n >= 100) { clearInterval(t); srv.models = [...(srv.models || ['qwen2.5-coder:7b']), m]; res.end(`${JSON.stringify({ status: 'success' })}\n`); } }, 150);
        return undefined;
      }
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: kind === 'ollama' ? 'qwen2.5-coder:7b' : 'qwen/qwen3-coder-30b' }] }));
      if (req.url === '/v1/chat/completions') {
        const j = JSON.parse(body);
        srv.last = j;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `Local answer from ${kind} (${j.model}): ` } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'the code never left this computer.' }, finish_reason: 'stop' }] })}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r(srv)));
}

(async () => {
  // ---------- PostgreSQL on 5433 ----------
  if (!/^1$/.test(psql('select 1'))) {
    sh('mkdir -p /tmp/pg48 && chown postgres /tmp/pg48');
    if (!fs.existsSync('/tmp/pg48/data')) sh('su postgres -s /bin/bash -c "echo novapass > /tmp/pg48/pw; /usr/lib/postgresql/16/bin/initdb -D /tmp/pg48/data -A md5 --pwfile=/tmp/pg48/pw -U postgres"');
    sh("su postgres -s /bin/bash -c \"/usr/lib/postgresql/16/bin/pg_ctl -D /tmp/pg48/data -o '-p 5433 -k /tmp/pg48' -l /tmp/pg48/log -w start\"");
  }
  psql('DROP DATABASE IF EXISTS shop48'); psql('DROP DATABASE IF EXISTS shop48copy'); psql('DROP DATABASE IF EXISTS reports48');
  psql('CREATE DATABASE shop48');
  psql("CREATE TABLE customers (id int primary key, name text); INSERT INTO customers SELECT g, 'c' || g FROM generate_series(0, 499) g; CREATE TABLE orders (id serial primary key, customer int references customers(id), total numeric(10,2)); INSERT INTO orders (customer, total) SELECT g % 500, g * 1.5 FROM generate_series(1, 50000) g; ANALYZE;", 'shop48');

  // ---------- stand-ins: Ollama, LM Studio, the agents' commands, Antigravity ----------
  const ollama = await mockAi(11434, 'ollama');
  const lmstudio = await mockAi(1234, 'lmstudio');
  const D = path.join(W, 'p48');
  fs.rmSync(D, { recursive: true, force: true });
  const HOME = path.join(D, 'home');
  const BIN = path.join(D, 'bin');
  const P = path.join(D, 'proj');
  for (const d of [HOME, BIN, path.join(P, 'src')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(P, 'src', 'app.js'), 'function add(a, b) {\n  return a + b;\n}\nmodule.exports = { add };\n');
  const agent = (name, ver) => fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${ver}"; exit 0; fi\necho "[${name}] args: $* | OLLAMA_API_BASE=$OLLAMA_API_BASE | NOVA_MCP_URL=$NOVA_MCP_URL"\nwhile read line; do echo "[${name}] got: $line"; done\n`, { mode: 0o755 });
  agent('claude', '2.1.0 (Claude Code)'); agent('codex', 'codex-cli 0.60.1'); agent('gemini', '0.21.3'); agent('aider', 'aider 0.86.1');
  fs.writeFileSync(path.join(BIN, 'antigravity'), `#!/bin/sh\necho "$@" > "${D}/antigravity-opened"\n`, { mode: 0o755 });

  const ud = path.join(W, 'ud48-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false, terminalShell: '/bin/sh' }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [P] }));
  const env = { ...process.env, NOVA_TRUST_ALL: '1', HOME, PATH: `${BIN}:${process.env.PATH}` };
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  await page.evaluate(() => { window.confirm = () => true; });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  const wait = (ms) => page.waitForTimeout(ms);
  await page.waitForFunction((p) => state.root === p, P, { timeout: 30000 }).catch(() => {});
  const termText = (title) => page.evaluate((t) => { const x = terminals.find((y) => y.title === t); if (!x) return ''; const b = x.term.buffer.active; const out = []; for (let i = 0; i < b.length; i++) out.push(b.getLine(i).translateToString(true)); return out.join('\n'); }, title);

  // ---------- AI Chat with local AI ----------
  await page.evaluate(() => commands.aiSettings());
  await page.waitForSelector('#aiDlg:not(.hidden)', { timeout: 10000 });
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'aidlg0.png') });
  const groups = await page.evaluate(() => [...$('#aiProvider').querySelectorAll('optgroup')].map((g) => `${g.label}: ${[...g.children].map((o) => o.value).join(',')}`));
  ok('AI provider list: cloud (Anthropic, OpenAI, Gemini, OpenRouter, Mistral, DeepSeek, Groq, xAI) and local (Ollama, LM Studio, llama.cpp, Jan, vLLM...)', /^Cloud.*anthropic,openai,gemini,openrouter,mistral,deepseek,groq,xai/.test(groups[0] || '') && /^Local.*ollama,lmstudio,llamacpp,jan,vllm/.test(groups[1] || ''), groups.join(' | '));
  await page.click('#aiDetect');
  await page.waitForFunction(() => /Found:/.test($('#aiDetectMsg').textContent), null, { timeout: 15000 }).catch(() => {});
  const det = await page.evaluate(() => ({ msg: $('#aiDetectMsg').textContent, p: $('#aiProvider').value, url: $('#aiUrl').value, model: $('#aiModelIn').value, key: $('#aiKeyRow').classList.contains('hidden'), pull: !$('#aiPullRow').classList.contains('hidden') }));
  ok('🔍 Detect local AI finds Ollama and LM Studio running, picks Ollama with its model; no API key asked', /Ollama \(1 model\).*LM Studio \(1 model\)/.test(det.msg) && det.p === 'ollama' && det.url === 'http://localhost:11434/v1' && det.model === 'qwen2.5-coder:7b' && det.key && det.pull, JSON.stringify(det));
  await page.waitForFunction(() => $$('#aiModelList option').length >= 1, null, { timeout: 10000 }).catch(() => {});
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'aidlg.png') });
  ok('…the model box suggests the server\'s models (with size)', await page.evaluate(() => [...$$('#aiModelList option')].some((o) => o.value === 'qwen2.5-coder:7b' && /7\.6B · 4\.7 GB/.test(o.textContent))));
  await page.fill('#aiPullName', 'deepseek-coder-v2:16b');
  await page.click('#aiPull');
  await page.waitForFunction(() => /Downloaded deepseek-coder-v2:16b/.test($('#aiModelsMsg').textContent), null, { timeout: 15000 }).catch(() => {});
  ok('…⤓ ollama pull downloads a model with progress, then selects it', await page.evaluate(() => /Downloaded/.test($('#aiModelsMsg').textContent) && $('#aiModelIn').value === 'deepseek-coder-v2:16b' && [...$$('#aiModelList option')].some((o) => o.value === 'deepseek-coder-v2:16b')), await page.evaluate(() => $('#aiModelsMsg').textContent));
  await page.selectOption('#aiProvider', 'lmstudio');
  await page.waitForFunction(() => $('#aiUrl').value === 'http://localhost:1234/v1' && /1 model/.test($('#aiModelsMsg').textContent), null, { timeout: 10000 }).catch(() => {});
  ok('…choosing LM Studio fills its address and lists its models', await page.evaluate(() => $('#aiModelIn').value === 'qwen/qwen3-coder-30b'), await page.evaluate(() => `${$('#aiUrl').value} ${$('#aiModelIn').value} ${$('#aiModelsMsg').textContent}`));
  await page.selectOption('#aiProvider', 'ollama');
  await page.waitForFunction(() => $('#aiUrl').value === 'http://localhost:11434/v1', null, { timeout: 5000 }).catch(() => {});
  await page.fill('#aiModelIn', 'deepseek-coder-v2:16b');
  await page.click('#aiDlgSave');
  await page.waitForFunction(() => state.settings.aiProvider === 'ollama' && state.settings.aiModel === 'deepseek-coder-v2:16b', null, { timeout: 5000 }).catch(() => {});
  ok('…Save: AI Chat uses Ollama with deepseek-coder-v2:16b', await page.evaluate(() => state.settings.aiProvider === 'ollama' && state.settings.aiModel === 'deepseek-coder-v2:16b'));
  await page.evaluate(() => { aiShow(); $('#aiInput').value = 'What does add do?'; });
  await page.evaluate(() => aiSend('What does add do?'));
  await page.waitForFunction(() => /never left this computer/.test($('#aiMessages').textContent), null, { timeout: 15000 }).catch(() => {});
  ok('AI Chat answers from the local model (streamed)', await page.evaluate(() => /Local answer from ollama \(deepseek-coder-v2:16b\)/.test($('#aiMessages').textContent)) && ollama.last && ollama.last.model === 'deepseek-coder-v2:16b');
  ok('…the chat header says local, no key needed', await page.evaluate(() => /Ollama \(local\)/.test($('#aiMessages').textContent) && !/no API key/.test($('#aiMessages').textContent)));

  // ---------- AI Coding Agents ----------
  await page.evaluate(() => commands.aiCodingAgents());
  await page.waitForSelector('.agt-table tr[data-agent="claude"]', { timeout: 20000 }).catch(() => {});
  const rows = await page.evaluate(() => Object.fromEntries([...$$('.agt-table tr[data-agent]')].map((r) => [r.dataset.agent, r.children[1].textContent])));
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'agents.png') });
  ok('Coding Agents: Claude Code, Codex, Gemini CLI, Aider found with versions; others show how to install', /2\.1\.0/.test(rows.claude) && /0\.60\.1/.test(rows.codex) && /0\.21\.3/.test(rows.gemini) && /0\.86\.1/.test(rows.aider) && /npm install -g @qwen-code\/qwen-code/.test(rows.qwen) && /npm install -g @github\/copilot/.test(rows.copilot), JSON.stringify(rows).slice(0, 300));
  ok('…Antigravity (and other agentic editors) can open the folder', await page.evaluate(() => { const b = $('.agt-editors [data-editor="antigravity"]'); return b && !b.disabled && $('.agt-editors [data-editor="windsurf"]').disabled; }));
  await page.click('.agt-editors [data-editor="antigravity"]');
  await wait(800);
  ok('…Open in Google Antigravity runs "antigravity <folder>"', (fs.existsSync(path.join(D, 'antigravity-opened')) ? fs.readFileSync(path.join(D, 'antigravity-opened'), 'utf8').trim() : '') === P);
  await page.click('.agt-table tr[data-agent="claude"] .agt-acts button:nth-child(2)'); // Connect to Nova
  await page.waitForFunction((f) => state.settings.mcpServer === true, null, { timeout: 10000 }).catch(() => {});
  await wait(800);
  let mcp = {};
  try { mcp = JSON.parse(fs.readFileSync(path.join(P, '.mcp.json'), 'utf8')); } catch {}
  ok('…🔌 Connect to Nova (Claude Code): turns on the MCP server and writes .mcp.json', mcp.mcpServers && mcp.mcpServers.nova && /^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(mcp.mcpServers.nova.url) && await page.evaluate(() => AG.status.running), JSON.stringify(mcp));
  await page.click('.agt-table tr[data-agent="gemini"] .agt-acts button:nth-child(2)');
  await page.click('.agt-table tr[data-agent="codex"] .agt-acts button:nth-child(3)');
  await wait(800);
  let gem = {};
  try { gem = JSON.parse(fs.readFileSync(path.join(P, '.gemini', 'settings.json'), 'utf8')); } catch {}
  const toml = fs.existsSync(path.join(HOME, '.codex', 'config.toml')) ? fs.readFileSync(path.join(HOME, '.codex', 'config.toml'), 'utf8') : '';
  ok('…Gemini CLI (.gemini/settings.json httpUrl) and Codex (~/.codex/config.toml [mcp_servers.nova])', gem.mcpServers && /\/mcp$/.test(gem.mcpServers.nova.httpUrl) && /\[mcp_servers\.nova\]\nurl = "http:\/\/127\.0\.0\.1:\d+\/mcp"/.test(toml), `${JSON.stringify(gem)} | ${toml}`);
  await page.click('.agt-table tr[data-agent="claude"] .agt-acts button:nth-child(1)'); // Start
  await page.waitForFunction(() => terminals.some((t) => t.title === 'Claude Code'), null, { timeout: 10000 }).catch(() => {});
  await page.waitForFunction(() => { const x = terminals.find((y) => y.title === 'Claude Code'); if (!x) return false; const b = x.term.buffer.active; for (let i = 0; i < b.length; i++) if (/\[claude\] args:/.test(b.getLine(i).translateToString(true))) return true; return false; }, null, { timeout: 15000 }).catch(() => {});
  let tt = await termText('Claude Code');
  ok('▶ Start: Claude Code runs in a terminal tab named after it, in the project folder, knowing Nova\'s MCP address', /\[claude\] args: {2}\|/.test(tt) && /NOVA_MCP_URL=http:\/\/127\.0\.0\.1:\d+\/mcp/.test(tt), tt.split('\n').filter((l) => /claude/.test(l)).slice(-2).join(' / '));
  await page.keyboard.press('Escape');
  // Send File / Selection to AI Agent
  await page.evaluate((f) => openFile(f), path.join(P, 'src', 'app.js'));
  await page.waitForFunction(() => state.active && /app\.js$/.test(state.active.path), null, { timeout: 5000 });
  await page.evaluate(() => { editor.setSelection(new monaco.Selection(1, 1, 3, 2)); });
  const sent = await page.evaluate(() => commands.aiSendToAgent());
  await page.evaluate(() => { const x = terminals.find((y) => y.title === 'Claude Code'); api.term.write(x.id, 'explain this\r'); });
  await page.waitForFunction(() => { const x = terminals.find((y) => y.title === 'Claude Code'); const b = x.term.buffer.active; for (let i = 0; i < b.length; i++) if (/got: @src\/app\.js/.test(b.getLine(i).translateToString(true))) return true; return false; }, null, { timeout: 10000 }).catch(() => {});
  tt = await termText('Claude Code');
  ok('Send File / Selection to AI Agent types "@src/app.js (lines 1-3)" into the agent', sent === '@src/app.js (lines 1-3) ' && /\[claude\] got: @src\/app\.js \(lines 1-3\) explain this/.test(tt), tt.split('\n').filter((l) => /got:/.test(l)).join(' / '));
  // local models for agents
  await page.evaluate(() => agtStart('codex', { local: true }));
  await page.waitForFunction(() => { const x = terminals.find((y) => y.title === 'Codex CLI (local)'); if (!x) return false; const b = x.term.buffer.active; for (let i = 0; i < b.length; i++) if (/\[codex\] args:/.test(b.getLine(i).translateToString(true))) return true; return false; }, null, { timeout: 15000 }).catch(() => {});
  tt = await termText('Codex CLI (local)');
  ok('▶ Local model: Codex starts with --oss (its Ollama mode)', /\[codex\] args: --oss \|/.test(tt), tt.split('\n').filter((l) => /codex/.test(l)).slice(-1).join(''));
  await page.evaluate(() => agtStart('aider', { local: true }));
  await page.waitForFunction(() => { const x = terminals.find((y) => y.title === 'Aider (local)'); if (!x) return false; const b = x.term.buffer.active; for (let i = 0; i < b.length; i++) if (/\[aider\] args:/.test(b.getLine(i).translateToString(true))) return true; return false; }, null, { timeout: 15000 }).catch(() => {});
  tt = await termText('Aider (local)');
  ok('…Aider uses the local model of AI Chat (ollama_chat/deepseek-coder-v2:16b, OLLAMA_API_BASE)', /\[aider\] args: --model ollama_chat\/deepseek-coder-v2:16b \| OLLAMA_API_BASE=http:\/\/localhost:11434 /.test(tt), tt.split('\n').filter((l) => /aider/.test(l)).slice(-1).join(''));
  ollama.close(); lmstudio.close();

  // ---------- PostgreSQL ----------
  const url = 'postgres://postgres@127.0.0.1:5433/shop48?ssl=disable';
  await page.evaluate(async (u) => { const r = await api.db.connect(u, 'novapass', 'session'); if (r.ok) await dbxRemember(u); showPanel('database'); $('#bottom').style.height = '430px'; }, url);
  await page.waitForFunction(() => DBX.schema && DBX.schema.objects && !$('#dbxExplain').classList.contains('hidden'), null, { timeout: 20000 }).catch(() => {});
  ok('PostgreSQL connection: 🐘 menu, 📊 Explain and ⏱ Analyze buttons appear', await page.evaluate(() => !$('#dbxPgMenu').classList.contains('hidden') && !$('#dbxExplain').classList.contains('hidden') && !$('#dbxExplainAnalyze').classList.contains('hidden')));
  await page.evaluate(() => { $('#dbxSql').value = 'SELECT c.name, sum(o.total) FROM orders o JOIN customers c ON c.id = o.customer WHERE o.total > 100 GROUP BY c.name ORDER BY 2 DESC LIMIT 5'; });
  await page.click('#dbxExplain');
  await page.waitForFunction(() => $('#dbxGrid').classList.contains('pgt-plan') && /Estimated execution plan/.test($('#dbxResultMsg').textContent), null, { timeout: 15000 }).catch(() => {});
  const plan = await page.evaluate(() => [...$$('#dbxGrid tbody tr')].map((r) => r.querySelector('.pgt-step').textContent.trim()));
  ok('📊 Explain: the estimated plan as a tree (Limit → Sort → Aggregate → Hash Join → Seq Scans)', plan[0] === 'Limit' && plan.some((x) => /↳ Hash Join/.test(x)) && plan.some((x) => /Seq Scan on orders o/.test(x)), plan.join(' | '));
  await page.click('#dbxExplainAnalyze');
  await page.waitForFunction(() => /Actual execution plan/.test($('#dbxResultMsg').textContent), null, { timeout: 15000 }).catch(() => {});
  const act = await page.evaluate(() => ({ msg: $('#dbxResultMsg').textContent, head: [...$$('#dbxGrid thead th')].map((x) => x.textContent), hot: $$('#dbxGrid tr.pgt-hot').length, seq: $$('#dbxGrid tr.pgt-seq').length }));
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'plan.png') });
  ok('⏱ Analyze: actual rows and times, the costliest step marked, the big Seq Scan flagged', /execution [\d.]+ ms/.test(act.msg) && act.head.includes('Rows (planned → actual)') && act.head.includes('% of time') && act.seq >= 1, JSON.stringify(act));
  await page.click('#dbxResultTabs button:nth-child(2)');
  const msgs = await page.evaluate(() => $('#dbxMessages').textContent);
  ok('…Messages: a hint (an index on the filtered column) and the text plan', /Hints:[\s\S]*Seq Scan on orders o[\s\S]*index/.test(msgs) && /Execution Time/.test(msgs), msgs.slice(0, 200));
  await page.evaluate(() => { $('#dbxSql').value = 'DELETE FROM orders WHERE total > 0'; });
  await page.keyboard.press('Escape');
  await page.focus('#dbxSql');
  await page.keyboard.press('Control+m');
  await page.waitForFunction(() => /Actual execution plan/.test($('#dbxResultMsg').textContent) && /Delete|ModifyTable/.test($('#dbxGrid').textContent), null, { timeout: 15000 }).catch(() => {});
  ok('Ctrl+M on a DELETE: measured, then rolled back (no row deleted)', psql('SELECT count(*) FROM orders', 'shop48') === '50000' && await page.evaluate(() => /ModifyTable|Delete/.test($('#dbxGrid').textContent)), psql('SELECT count(*) FROM orders', 'shop48'));

  // Activity Monitor
  const sleeper = spawn('psql', ['-h', '127.0.0.1', '-p', '5433', '-U', 'postgres', '-d', 'shop48', '-c', 'SELECT pg_sleep(60)'], { env: { ...process.env, PGPASSWORD: 'novapass', PGAPPNAME: 'report-job' } });
  let sleepErr = '';
  sleeper.stderr.on('data', (x) => { sleepErr += x; });
  await wait(700);
  await page.evaluate(() => commands.pgActivityMonitor());
  await page.waitForFunction(() => [...$$('.pgt-sessions tr[data-pid]')].some((r) => /report-job/.test(r.textContent)), null, { timeout: 10000 }).catch(() => {});
  const row = await page.evaluate(() => { const r = [...$$('.pgt-sessions tr[data-pid]')].find((x) => /report-job/.test(x.textContent)); return r ? r.textContent : ''; });
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'activity.png') });
  ok('Activity Monitor: the long query shows (application, state active, pg_sleep)', /report-job/.test(row) && /active/.test(row) && /pg_sleep\(60\)/.test(row), row.slice(0, 160));
  await page.evaluate(() => { const r = [...$$('.pgt-sessions tr[data-pid]')].find((x) => /report-job/.test(x.textContent)); r.querySelector('.pgt-acts button').click(); });
  await new Promise((r) => { sleeper.on('close', r); setTimeout(r, 8000); });
  ok('…Cancel stops it (pg_cancel_backend)', /canceling statement due to user request/.test(sleepErr), sleepErr.trim());
  await page.keyboard.press('Escape');

  // Dashboard
  await page.evaluate(() => commands.pgDashboard());
  await page.waitForSelector('.pgt-dash .pgt-tbl', { timeout: 15000 }).catch(() => {});
  const ov = await page.evaluate(() => $('.pgt-dash').textContent);
  ok('Dashboard ▸ Overview: server, database size, connections, cache hit ratio', /PostgreSQL 16/.test(ov) && /shop48 \(\d+ (MB|kB)\)/.test(ov) && /Cache hit ratio/.test(ov), ov.slice(0, 200));
  await page.click('.pgt-tabs [data-v="tables"]');
  const tbls = await page.evaluate(() => [...$$('.pgt-dash tbody tr')].map((r) => r.children[1].textContent));
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'dash.png') });
  ok('…Tables: by size with live / dead rows and scans', tbls[0] === 'orders' && tbls.includes('customers'), tbls.join(','));
  await page.click('.pgt-dash tbody tr:first-child [data-maint="vacuum"]');
  await page.waitForFunction(() => /Done\./.test(($('#pgtOut') || {}).textContent || ''), null, { timeout: 20000 }).catch(() => {});
  ok('…Vacuum on a table: VACUUM (VERBOSE, ANALYZE) with the server\'s report', await page.evaluate(() => /VACUUM \(VERBOSE, ANALYZE\) "public"\."orders"[\s\S]*vacuuming "shop48\.public\.orders"/.test($('#pgtOut').textContent)));
  await page.click('.pgt-tabs [data-v="extensions"]');
  await page.click('.pgt-dash [data-ext="pg_trgm"]');
  await page.waitForFunction(() => { const b = $('.pgt-dash [data-ext="pg_trgm"]'); return b && b.textContent === 'Remove'; }, null, { timeout: 10000 }).catch(() => {});
  ok('…Extensions: Install pg_trgm (CREATE EXTENSION)', psql("SELECT extversion FROM pg_extension WHERE extname = 'pg_trgm'", 'shop48').length > 0);
  await page.click('.pgt-tabs [data-v="databases"]');
  await page.click('#pgtNewDb');
  await page.fill('#pgtDbName', 'reports48');
  await page.click('#pgtDbCreate');
  await page.waitForFunction(() => [...$$('.pgt-dash tbody tr')].some((r) => r.dataset.name === 'reports48'), null, { timeout: 10000 }).catch(() => {});
  ok('…Databases ▸ New Database creates reports48', psql("SELECT 1 FROM pg_database WHERE datname = 'reports48'") === '1');
  for (const v of ['roles', 'sequences', 'settings', 'schemas']) await page.click(`.pgt-tabs [data-v="${v}"]`);
  ok('…Roles, Sequences, Settings, Schemas tabs', await page.evaluate(() => /public/.test($('.pgt-dash').textContent)));
  await page.keyboard.press('Escape');

  // Back up / restore
  const bk = path.join(D, 'shop48.backup');
  await page.evaluate(() => commands.pgBackup());
  await page.waitForSelector('#pgtBkFile', { timeout: 10000 });
  await page.fill('#pgtBkFile', bk);
  await page.click('#pgtBkGo');
  await page.waitForFunction(() => /Backup done/.test($('#panel-output').textContent), null, { timeout: 60000 }).catch(() => {});
  const outB = await page.evaluate(() => $('#panel-output').textContent);
  ok('Back Up (pg_dump, custom format): progress in Output, the file written', fs.existsSync(bk) && fs.statSync(bk).size > 10000 && /pg_dump: dumping contents of table "public\.orders"/.test(outB) && /Backup done/.test(outB), outB.split('Backup of').pop().slice(-300).replace(/\n/g, '⏎'));
  await page.evaluate(() => commands.pgRestore());
  await page.waitForSelector('#pgtRsFile', { timeout: 10000 });
  await page.fill('#pgtRsFile', bk);
  await page.selectOption('#pgtRsDb', '__new');
  await page.fill('#pgtRsNew', 'shop48copy');
  await page.click('#pgtRsGo');
  await page.waitForFunction(() => /Restore done|Restore finished/.test($('#panel-output').textContent), null, { timeout: 60000 }).catch(() => {});
  ok('Restore into a new database (pg_restore): shop48copy has the 50000 orders', psql('SELECT count(*) FROM orders', 'shop48copy') === '50000' && await page.evaluate(() => /Restore done \(pg_restore\) into shop48copy/.test($('#panel-output').textContent)), psql('SELECT count(*) FROM orders', 'shop48copy'));

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 15000))]);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log(`✗ crashed at "${step}": ${e.stack}`); process.exit(1); });
