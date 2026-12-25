// Nova IDE - Redis (and Valkey, KeyDB, Azure Cache for Redis) for the Database Explorer (ioredis). redis://user@host:6379/0:
// the keys (SCAN, up to 2000) with their type, size and time to live; commands as in redis-cli, one per line —
// GET k, HGETALL h, LRANGE l 0 -1, ZRANGE z 0 -1 WITHSCORES, SET k v EX 60 — with replies in the grid.
'use strict';

function client(c, password) {
  const Redis = require('ioredis');
  return new Redis({
    host: c.host || 'localhost', port: c.port || 6379, username: c.user || undefined, password: password || undefined, db: Number(c.database || 0) || 0,
    tls: c.tls ? { rejectUnauthorized: !c.trust } : undefined, lazyConnect: true, connectTimeout: 15000, maxRetriesPerRequest: 1, enableOfflineQueue: false, retryStrategy: () => null
  });
}
async function open(c, pw) { const r = client(c, pw); await r.connect(); return r; }
async function version(c, pw) {
  const r = await open(c, pw);
  try { const info = await r.info('server'); const v = /redis_version:([^\r\n]+)/.exec(info); const valkey = /valkey_version:([^\r\n]+)/.exec(info); return valkey ? `Valkey ${valkey[1]}` : `Redis ${v ? v[1] : '?'}`; } finally { r.disconnect(); }
}

// redis-cli words: quotes and escapes
function words(line) {
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(line))) out.push(m[1] != null ? m[1].replace(/\\(.)/g, (x, ch) => ({ n: '\n', t: '\t', r: '\r' }[ch] || ch)) : m[2] != null ? m[2] : m[3]);
  return out;
}
const PAIRS = new Set(['HGETALL', 'CONFIG GET', 'XINFO', 'HRANDFIELD']);
const val = (v) => (v == null ? null : Buffer.isBuffer(v) ? v.toString() : Array.isArray(v) ? JSON.stringify(v.map(val)) : v);
// a reply -> one result set
function toResult(cmd, args, reply, limit) {
  const up = cmd.toUpperCase();
  if (reply == null) return { columns: ['(nil)'], rows: [[null]] };
  if (!Array.isArray(reply)) return { columns: ['value'], rows: [[val(reply)]] };
  const withScores = /^Z(REV)?RANGE(BYSCORE|BYLEX)?$/.test(up) && args.some((a) => /^withscores$/i.test(a));
  if (PAIRS.has(up) || (up === 'CONFIG' && /^get$/i.test(args[0] || '')) || withScores) {
    const rows = [];
    for (let i = 0; i + 1 < reply.length; i += 2) rows.push([val(reply[i]), val(reply[i + 1])]);
    return { columns: withScores ? ['member', 'score'] : ['field', 'value'], rows: rows.slice(0, limit), more: rows.length > limit };
  }
  if (up === 'SCAN' || up === 'HSCAN' || up === 'SSCAN' || up === 'ZSCAN') {
    const items = reply[1] || [];
    return { columns: up === 'HSCAN' || up === 'ZSCAN' ? ['field', 'value'] : ['key'], rows: up === 'HSCAN' || up === 'ZSCAN' ? items.reduce((a, x, i) => (i % 2 ? a : [...a, [val(x), val(items[i + 1])]]), []) : items.map((x) => [val(x)]), more: reply[0] !== '0', cursor: reply[0] };
  }
  if (up === 'XRANGE' || up === 'XREVRANGE') return { columns: ['id', 'fields'], rows: reply.slice(0, limit).map(([id, f]) => [id, JSON.stringify(Object.fromEntries(f.reduce((a, x, i) => (i % 2 ? a : [...a, [x, f[i + 1]]]), [])))]), more: reply.length > limit };
  return { columns: ['#', 'value'], rows: reply.slice(0, limit).map((x, i) => [i + 1, val(x)]), more: reply.length > limit };
}
async function query(c, pw, text, limit) {
  const started = Date.now();
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(#|\/\/|--)/.test(l));
  if (!lines.length) return { error: 'Nothing to run: type a command, e.g. GET mykey' };
  const r = await open(c, pw);
  const results = [];
  const messages = [];
  let changes = 0;
  try {
    for (const line of lines) {
      const [cmd, ...args] = words(line);
      if (/^(MONITOR|SUBSCRIBE|PSUBSCRIBE|SSUBSCRIBE)$/i.test(cmd)) { messages.push(`${cmd.toUpperCase()} streams forever: use redis-cli in a terminal`); continue; }
      let reply;
      try { reply = await r.call(cmd, ...args); } catch (e) { return { error: `${line}: ${e.message}`, results, messages, ms: Date.now() - started }; }
      if (/^(SET|DEL|UNLINK|HSET|HDEL|LPUSH|RPUSH|SADD|SREM|ZADD|ZREM|INCR|DECR|INCRBY|EXPIRE|PERSIST|RENAME|MSET|FLUSHDB|APPEND|LSET|LREM|XADD|SETEX|HMSET|HINCRBY|GETDEL)$/i.test(cmd)) {
        changes += typeof reply === 'number' ? reply : 1;
        messages.push(`${cmd.toUpperCase()}: ${Array.isArray(reply) ? JSON.stringify(reply) : reply}`);
      }
      results.push(toResult(cmd, args, reply, limit));
    }
    return { results, messages, changes, saved: false, ddl: changes > 0, ms: Date.now() - started };
  } finally { r.disconnect(); }
}
// the "schema": keys with type, size, TTL
const SIZE = { string: 'STRLEN', hash: 'HLEN', list: 'LLEN', set: 'SCARD', zset: 'ZCARD', stream: 'XLEN' };
const VIEW = { string: (k) => `GET ${k}`, hash: (k) => `HGETALL ${k}`, list: (k) => `LRANGE ${k} 0 199`, set: (k) => `SMEMBERS ${k}`, zset: (k) => `ZRANGE ${k} 0 199 WITHSCORES`, stream: (k) => `XRANGE ${k} - + COUNT 200`, ReJSON: (k) => `JSON.GET ${k}` };
const arg = (k) => (/^[^\s"']+$/.test(k) ? k : JSON.stringify(k));
async function schema(c, pw) {
  const r = await open(c, pw);
  try {
    const keys = [];
    let cursor = '0';
    do { const [next, batch] = await r.scan(cursor, 'COUNT', 500); cursor = next; keys.push(...batch); } while (cursor !== '0' && keys.length < 2000);
    keys.sort();
    const p = r.pipeline();
    for (const k of keys) { p.type(k); p.pttl(k); }
    const tr = await p.exec();
    const types = keys.map((k, i) => tr[i * 2][1]);
    const p2 = r.pipeline();
    keys.forEach((k, i) => { const cmd = SIZE[types[i]]; if (cmd) p2.call(cmd, k); else p2.echo('?'); });
    const sizes = (await p2.exec()).map((x) => x[1]);
    const total = await r.dbsize();
    const objects = keys.map((k, i) => {
      const ttl = tr[i * 2 + 1][1];
      const t = types[i];
      return { name: k, schema: null, type: 'key', keyType: t, rows: typeof sizes[i] === 'number' ? sizes[i] : null, ttl: ttl > 0 ? Math.round(ttl / 1000) : null, sql: `TYPE ${arg(k)}\nTTL ${arg(k)}`, selectTop: (VIEW[t] || ((x) => `TYPE ${x}`))(arg(k)), columns: [{ name: t, type: ttl > 0 ? `expires in ${Math.round(ttl / 1000)} s` : 'no expiry', notNull: false, default: null, pk: false }], foreignKeys: [], indexes: [] };
    });
    return { objects, routines: [], database: String(c.database || 0), dialect: 'redis', server: await version(c, pw), note: total > keys.length ? `${total} keys: the first ${keys.length} are listed (SCAN MATCH pattern* finds others)` : undefined };
  } finally { r.disconnect(); }
}

module.exports = { schema, query, version, words, toResult };
