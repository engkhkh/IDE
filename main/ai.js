// Nova IDE - AI assistant: chat with a model about your code, streamed into the AI Chat window.
// Providers: Anthropic (Claude, Messages API), any OpenAI-compatible endpoint (OpenAI, Azure OpenAI's /v1,
// LM Studio, vLLM...) and Ollama on this machine (its OpenAI-compatible /v1). Bring your own key: it is kept
// encrypted with the OS (Electron safeStorage), never in settings.json.
'use strict';

const fsp = require('fs/promises');
const path = require('path');

let app = null;
const running = new Map(); // id -> AbortController
// cloud providers need a key; local ones (on this computer or your network) don't. Every provider but Anthropic speaks
// the OpenAI chat-completions protocol (Gemini through Google's OpenAI-compatible endpoint).
const DEFAULTS = {
  anthropic: { label: 'Claude (Anthropic API)', short: 'Claude (Anthropic)', name: 'Anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-5', env: ['ANTHROPIC_API_KEY'] },
  openai: { label: 'OpenAI (or another OpenAI-compatible API)', short: 'OpenAI-compatible', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1', env: ['OPENAI_API_KEY'] },
  gemini: { label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', env: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] },
  openrouter: { label: 'OpenRouter (many models)', baseUrl: 'https://openrouter.ai/api/v1', model: 'openrouter/auto', env: ['OPENROUTER_API_KEY'] },
  mistral: { label: 'Mistral (Codestral)', baseUrl: 'https://api.mistral.ai/v1', model: 'codestral-latest', env: ['MISTRAL_API_KEY'] },
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', env: ['DEEPSEEK_API_KEY'] },
  groq: { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', env: ['GROQ_API_KEY'] },
  xai: { label: 'xAI (Grok)', baseUrl: 'https://api.x.ai/v1', model: 'grok-code-fast-1', env: ['XAI_API_KEY'] },
  ollama: { label: 'Ollama', local: true, baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5-coder' },
  lmstudio: { label: 'LM Studio', local: true, baseUrl: 'http://localhost:1234/v1', model: '' },
  llamacpp: { label: 'llama.cpp server', local: true, baseUrl: 'http://localhost:8080/v1', model: '' },
  jan: { label: 'Jan', local: true, baseUrl: 'http://localhost:1337/v1', model: '' },
  vllm: { label: 'vLLM', local: true, baseUrl: 'http://localhost:8000/v1', model: '' },
  localai: { label: 'Other local server (OpenAI-compatible)', local: true, baseUrl: 'http://localhost:8080/v1', model: '' }
};
const isLocal = (p) => !!(DEFAULTS[p] && DEFAULTS[p].local);
const ollamaRoot = (u) => String(u).replace(/\/+$/, '').replace(/\/v1$/, '');

const keyFile = () => path.join(app.getPath('userData'), 'ai-keys.json');
function safe() { try { const { safeStorage } = require('electron'); return safeStorage && safeStorage.isEncryptionAvailable() ? safeStorage : null; } catch { return null; } }
async function readKeys() { try { return JSON.parse(await fsp.readFile(keyFile(), 'utf8')); } catch { return {}; } }
async function setKey(provider, key) {
  const all = await readKeys();
  if (!key) delete all[provider];
  else { const s = safe(); all[provider] = s ? { enc: 'safe', data: s.encryptString(key).toString('base64') } : { enc: 'b64', data: Buffer.from(key).toString('base64') }; }
  await fsp.mkdir(path.dirname(keyFile()), { recursive: true });
  await fsp.writeFile(keyFile(), JSON.stringify(all, null, 2));
  return true;
}
async function getKey(provider) {
  const a = (await readKeys())[provider];
  if (a) {
    try {
      if (a.enc === 'safe') { const s = safe(); if (s) return s.decryptString(Buffer.from(a.data, 'base64')); }
      if (a.enc === 'b64') return Buffer.from(a.data, 'base64').toString();
    } catch {}
  }
  for (const v of (DEFAULTS[provider] && DEFAULTS[provider].env) || []) if (process.env[v]) return process.env[v];
  return null;
}

function config(settings) {
  const provider = DEFAULTS[settings.aiProvider] ? settings.aiProvider : 'anthropic';
  return { provider, baseUrl: (settings.aiBaseUrl || DEFAULTS[provider].baseUrl).replace(/\/+$/, ''), model: settings.aiModel || DEFAULTS[provider].model, maxTokens: settings.aiMaxTokens || 4096 };
}

// the request for each protocol: { url, headers, body }
function buildRequest(cfg, key, system, messages) {
  if (cfg.provider === 'anthropic') {
    return {
      url: `${cfg.baseUrl}/v1/messages`,
      headers: { 'content-type': 'application/json', 'x-api-key': key || '', 'anthropic-version': '2023-06-01' },
      body: { model: cfg.model, max_tokens: cfg.maxTokens, system, messages, stream: true }
    };
  }
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;
  return { url: `${cfg.baseUrl}/chat/completions`, headers, body: { model: cfg.model, messages: [{ role: 'system', content: system }, ...messages], stream: true } };
}
// one Server-Sent Events "data:" payload -> { text } | { error } | { done }
function parseEvent(provider, data) {
  if (data === '[DONE]') return { done: true };
  let j;
  try { j = JSON.parse(data); } catch { return {}; }
  if (j.error) return { error: j.error.message || JSON.stringify(j.error) };
  if (provider === 'anthropic') {
    if (j.type === 'content_block_delta' && j.delta && j.delta.type === 'text_delta') return { text: j.delta.text };
    if (j.type === 'message_stop') return { done: true };
    return {};
  }
  const c = j.choices && j.choices[0];
  if (c && c.delta && typeof c.delta.content === 'string') return { text: c.delta.content, done: !!c.finish_reason };
  if (c && c.finish_reason) return { done: true };
  return {};
}

// a cloud provider without a key: what to do (null when fine)
function keyProblem(cfg, key) {
  if (key || isLocal(cfg.provider)) return null;
  if (cfg.provider === 'openai' && !/api\.openai\.com/.test(cfg.baseUrl)) return null; // a self-hosted OpenAI-compatible server
  const d = DEFAULTS[cfg.provider];
  return `No ${d.name || d.label.replace(/ \(.*$/, '')} API key: AI Chat > ⚙ > enter your key${d.env ? ` (or set ${d.env.join(' or ')})` : ''}`;
}
// a local server with no model chosen: its first model
async function withModel(cfg, key) {
  if (cfg.model) return cfg;
  const m = await listModels(cfg.provider, cfg.baseUrl, key).catch(() => ({}));
  return m.models && m.models.length ? { ...cfg, model: m.models[0].id } : cfg;
}
// the models a server offers: Ollama's /api/tags (with sizes), else the OpenAI-style /models (Anthropic: /v1/models)
async function listModels(provider, baseUrl, key) {
  const base = String(baseUrl || DEFAULTS[provider].baseUrl).replace(/\/+$/, '');
  const sig = AbortSignal.timeout(provider && isLocal(provider) ? 4000 : 15000);
  if (provider === 'ollama') {
    const r = await fetch(`${ollamaRoot(base)}/api/tags`, { signal: sig });
    if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
    const j = await r.json();
    return { models: (j.models || []).map((m) => ({ id: m.name, size: m.size, family: m.details && m.details.family, params: m.details && m.details.parameter_size })) };
  }
  const headers = provider === 'anthropic' ? { 'x-api-key': key || '', 'anthropic-version': '2023-06-01' } : key ? { authorization: `Bearer ${key}` } : {};
  const r = await fetch(provider === 'anthropic' ? `${base}/v1/models` : `${base}/models`, { headers, signal: sig });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
  const j = await r.json();
  return { models: (j.data || j.models || []).map((m) => ({ id: String(m.id || m.name || '').replace(/^models\//, '') })).filter((m) => m.id) };
}
// local AI servers answering on their usual ports
async function detectLocal() {
  const seen = new Set();
  const out = [];
  await Promise.all(Object.entries(DEFAULTS).filter(([, d]) => d.local).map(async ([provider, d]) => {
    if (seen.has(d.baseUrl) && provider === 'localai') return;
    try {
      const m = await listModels(provider, d.baseUrl, null);
      out.push({ provider, label: d.label, baseUrl: d.baseUrl, models: m.models });
    } catch { /* not running */ }
  }));
  // one server on 8080 is llama.cpp or "other": list it once
  const filtered = out.filter((x) => !(x.provider === 'localai' && out.some((y) => y.provider === 'llamacpp')));
  return filtered.sort((a, b) => Object.keys(DEFAULTS).indexOf(a.provider) - Object.keys(DEFAULTS).indexOf(b.provider));
}
// ollama pull <model>, with progress
async function ollamaPull(baseUrl, model, onProgress, signal) {
  const r = await fetch(`${ollamaRoot(baseUrl || DEFAULTS.ollama.baseUrl)}/api/pull`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, stream: true }), signal });
  if (!r.ok) return { error: `${r.status} ${r.statusText}: ${(await r.text()).slice(0, 200)}` };
  const dec = new TextDecoder();
  let buf = '';
  let last = {};
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try { last = JSON.parse(line); } catch { continue; }
      if (last.error) return { error: last.error };
      onProgress(last);
    }
  }
  return last.status === 'success' ? { ok: true } : { error: last.status || 'pull did not finish' };
}

async function chat(id, req, settings, onText) {
  let cfg = config(settings);
  const key = await getKey(cfg.provider);
  const kp = keyProblem(cfg, key);
  if (kp) return { error: kp };
  cfg = await withModel(cfg, key);
  const r = buildRequest(cfg, key, req.system, req.messages);
  const ctl = new AbortController();
  running.set(id, ctl);
  let res;
  try {
    res = await fetch(r.url, { method: 'POST', headers: r.headers, body: JSON.stringify(r.body), signal: ctl.signal });
  } catch (e) {
    running.delete(id);
    if (e.name === 'AbortError') return { stopped: true };
    return { error: isLocal(cfg.provider) ? `Could not reach ${DEFAULTS[cfg.provider].label} at ${cfg.baseUrl} (is it running? AI Chat ▸ ⚙ ▸ Detect finds local servers)` : `Could not reach ${cfg.baseUrl}: ${e.cause ? e.cause.message || e.cause.code : e.message}` };
  }
  if (!res.ok) {
    running.delete(id);
    let msg = `${res.status} ${res.statusText}`;
    try { const j = JSON.parse(await res.text()); msg += `: ${(j.error && (j.error.message || j.error)) || JSON.stringify(j)}`; } catch {}
    return { error: msg };
  }
  const decoder = new TextDecoder();
  let buf = '';
  let full = '';
  try {
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, '');
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const ev = parseEvent(cfg.provider, line.slice(5).trim());
        if (ev.error) { running.delete(id); return { error: ev.error, text: full }; }
        if (ev.text) { full += ev.text; onText(ev.text); }
      }
    }
  } catch (e) {
    running.delete(id);
    if (e.name === 'AbortError') return { stopped: true, text: full };
    return { error: e.message, text: full };
  }
  running.delete(id);
  return { text: full, model: cfg.model, provider: cfg.provider };
}

// ---------------- one non-streamed turn with tools (agent mode) and short completions ----------------
// messages in Nova's own form: { role: 'user', content } | { role: 'assistant', content, toolCalls: [{ id, name, input }] }
// | { role: 'tool', results: [{ id, name, content, isError }] }  ->  the provider's form
function toProvider(provider, messages) {
  if (provider === 'anthropic') {
    return messages.map((m) => {
      if (m.role === 'tool') return { role: 'user', content: m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, ...(r.isError ? { is_error: true } : {}) })) };
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length) return { role: 'assistant', content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...m.toolCalls.map((t) => ({ type: 'tool_use', id: t.id, name: t.name, input: t.input }))] };
      return { role: m.role, content: m.content };
    });
  }
  const out = [];
  for (const m of messages) {
    if (m.role === 'tool') for (const r of m.results) out.push({ role: 'tool', tool_call_id: r.id, content: r.content });
    else if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length) out.push({ role: 'assistant', content: m.content || null, tool_calls: m.toolCalls.map((t) => ({ id: t.id, type: 'function', function: { name: t.name, arguments: JSON.stringify(t.input) } })) });
    else out.push({ role: m.role, content: m.content });
  }
  return out;
}
function turnRequest(cfg, key, system, messages, tools, maxTokens) {
  const r = buildRequest(cfg, key, system, toProvider(cfg.provider, messages));
  delete r.body.stream;
  if (maxTokens) r.body.max_tokens = maxTokens;
  if (tools && tools.length) {
    r.body.tools = cfg.provider === 'anthropic'
      ? tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }))
      : tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
  }
  return r;
}
function fromProvider(provider, j) {
  if (provider === 'anthropic') {
    const content = j.content || [];
    return { text: content.filter((c) => c.type === 'text').map((c) => c.text).join(''), toolCalls: content.filter((c) => c.type === 'tool_use').map((c) => ({ id: c.id, name: c.name, input: c.input || {} })), stop: j.stop_reason };
  }
  const msg = (j.choices && j.choices[0] && j.choices[0].message) || {};
  return {
    text: msg.content || '',
    toolCalls: (msg.tool_calls || []).map((t) => { let input = {}; try { input = JSON.parse(t.function.arguments || '{}'); } catch {} return { id: t.id, name: t.function.name, input }; }),
    stop: j.choices && j.choices[0] && j.choices[0].finish_reason
  };
}
async function turn(id, req, settings) {
  let cfg = { ...config(settings), ...(req.model ? { model: req.model } : {}) };
  const key = await getKey(cfg.provider);
  const kp = keyProblem(cfg, key);
  if (kp) return { error: kp };
  cfg = await withModel(cfg, key);
  const r = turnRequest(cfg, key, req.system, req.messages, req.tools, req.maxTokens);
  const ctl = new AbortController();
  if (id != null) running.set(id, ctl);
  try {
    const res = await fetch(r.url, { method: 'POST', headers: r.headers, body: JSON.stringify(r.body), signal: ctl.signal });
    const text = await res.text();
    if (!res.ok) { let msg = `${res.status} ${res.statusText}`; try { const j = JSON.parse(text); msg += `: ${(j.error && (j.error.message || j.error)) || text}`; } catch {} return { error: msg }; }
    return fromProvider(cfg.provider, JSON.parse(text));
  } catch (e) {
    if (e.name === 'AbortError') return { stopped: true };
    return { error: `Could not reach ${cfg.baseUrl}: ${e.cause ? e.cause.message || e.cause.code : e.message}` };
  } finally { if (id != null) running.delete(id); }
}

module.exports = {
  buildRequest, parseEvent, config, DEFAULTS, listModels, detectLocal, keyProblem, toProvider, turnRequest, fromProvider, turn, abort: (id) => { const c = running.get(id); if (c) c.abort(); return !!c; },
  register({ ipcMain, send, app: a }) {
    app = a;
    const settings = () => require('./settings').read();
    ipcMain.handle('ai:chat', async (_e, id, req) => {
      const result = await chat(id, req, await settings(), (text) => send('ai:chunk', { id, text }));
      send('ai:done', { id, ...result });
      return result;
    });
    ipcMain.handle('ai:turn', async (_e, id, req) => turn(id, req, await settings()));
    ipcMain.handle('ai:stop', (_e, id) => { const c = running.get(id); if (c) c.abort(); return !!c; });
    ipcMain.handle('ai:setKey', (_e, provider, key) => setKey(provider, key));
    ipcMain.handle('ai:status', async () => {
      const cfg = config(await settings());
      return { ...cfg, local: isLocal(cfg.provider), hasKey: !!(await getKey(cfg.provider)), defaults: DEFAULTS };
    });
    ipcMain.handle('ai:models', async (_e, provider, baseUrl) => { try { return await listModels(provider, baseUrl, await getKey(provider)); } catch (e) { return { error: e.cause ? e.cause.code || e.cause.message : e.message }; } });
    ipcMain.handle('ai:detectLocal', () => detectLocal());
    ipcMain.handle('ai:pull', async (_e, baseUrl, model) => {
      const ctl = new AbortController();
      running.set(`pull:${model}`, ctl);
      try { return await ollamaPull(baseUrl, model, (p) => send('ai:pullProgress', { model, ...p }), ctl.signal); } catch (e) { return { error: e.cause ? e.cause.code || e.cause.message : e.message }; } finally { running.delete(`pull:${model}`); }
    });
  },
  dispose() { for (const c of running.values()) c.abort(); running.clear(); }
};
