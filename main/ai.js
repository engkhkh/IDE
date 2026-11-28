// Nova IDE - AI assistant: chat with a model about your code, streamed into the AI Chat window.
// Providers: Anthropic (Claude, Messages API), any OpenAI-compatible endpoint (OpenAI, Azure OpenAI's /v1,
// LM Studio, vLLM...) and Ollama on this machine (its OpenAI-compatible /v1). Bring your own key: it is kept
// encrypted with the OS (Electron safeStorage), never in settings.json.
'use strict';

const fsp = require('fs/promises');
const path = require('path');

let app = null;
const running = new Map(); // id -> AbortController
const DEFAULTS = {
  anthropic: { baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-5' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1' },
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5-coder' }
};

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
  if (provider === 'anthropic') return process.env.ANTHROPIC_API_KEY || null;
  if (provider === 'openai') return process.env.OPENAI_API_KEY || null;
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

async function chat(id, req, settings, onText) {
  const cfg = config(settings);
  const key = cfg.provider === 'ollama' ? await getKey('ollama') : await getKey(cfg.provider);
  if (!key && cfg.provider === 'anthropic') return { error: 'No Anthropic API key: AI Chat > ⚙ > enter your key (or set ANTHROPIC_API_KEY)' };
  if (!key && cfg.provider === 'openai' && /api\.openai\.com/.test(cfg.baseUrl)) return { error: 'No OpenAI API key: AI Chat > ⚙ > enter your key (or set OPENAI_API_KEY)' };
  const r = buildRequest(cfg, key, req.system, req.messages);
  const ctl = new AbortController();
  running.set(id, ctl);
  let res;
  try {
    res = await fetch(r.url, { method: 'POST', headers: r.headers, body: JSON.stringify(r.body), signal: ctl.signal });
  } catch (e) {
    running.delete(id);
    if (e.name === 'AbortError') return { stopped: true };
    return { error: cfg.provider === 'ollama' ? `Could not reach Ollama at ${cfg.baseUrl} (is it running?)` : `Could not reach ${cfg.baseUrl}: ${e.cause ? e.cause.message || e.cause.code : e.message}` };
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
  const cfg = { ...config(settings), ...(req.model ? { model: req.model } : {}) };
  const key = await getKey(cfg.provider);
  if (!key && cfg.provider === 'anthropic') return { error: 'No Anthropic API key: AI Chat > ⚙ > enter your key (or set ANTHROPIC_API_KEY)' };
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
  buildRequest, parseEvent, config, DEFAULTS, toProvider, turnRequest, fromProvider,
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
      return { ...cfg, hasKey: !!(await getKey(cfg.provider)), defaults: DEFAULTS };
    });
  },
  dispose() { for (const c of running.values()) c.abort(); running.clear(); }
};
