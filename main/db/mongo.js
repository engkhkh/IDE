// Nova IDE - MongoDB for the Database Explorer (the official driver; also Azure Cosmos DB for MongoDB, DocumentDB,
// FerretDB). mongodb://user@host:27017/db?authSource=admin: the database's collections with their fields (from a sample
// of documents), counts and indexes; queries written as in mongosh — db.orders.find({ total: { $gt: 10 } }).sort({ total: -1 }).limit(5),
// aggregate, countDocuments, distinct, insert / update / delete / replace, createIndex, show collections, use <db> —
// with documents in the grid; grid edits update, insert and delete documents by _id.
'use strict';
const vm = require('vm');

function driverUrl(c, password) {
  if (c.uri) return c.uri; // a full mongodb+srv:// URI as given
  const enc = encodeURIComponent;
  const auth = c.user ? `${enc(c.user)}${password ? `:${enc(password)}` : ''}@` : '';
  const q = new URLSearchParams();
  if (c.authSource) q.set('authSource', c.authSource);
  if (c.tls) q.set('tls', 'true');
  if (c.trust) q.set('tlsAllowInvalidCertificates', 'true');
  if (c.replicaSet) q.set('replicaSet', c.replicaSet);
  if (c.directConnection !== false) q.set('directConnection', 'true');
  return `${c.srv ? 'mongodb+srv' : 'mongodb'}://${auth}${c.host || 'localhost'}${c.srv ? '' : `:${c.port || 27017}`}/${enc(c.database || '')}${[...q].length ? `?${q}` : ''}`;
}
async function client(c, password) {
  const { MongoClient } = require('mongodb');
  const cl = new MongoClient(driverUrl(c, password), { serverSelectionTimeoutMS: 15000, appName: 'Nova IDE' });
  await cl.connect();
  return cl;
}
async function version(c, pw) {
  const cl = await client(c, pw);
  try { const b = await cl.db('admin').command({ buildInfo: 1 }); return `MongoDB ${b.version}${b.ferretdbVersion ? ` (FerretDB ${b.ferretdbVersion})` : ''}`; } finally { cl.close().catch(() => {}); }
}

// ---------------- values ----------------
// documents shown in the grid: ObjectId / Date / Decimal128 as mongosh writes them, sub-documents as JSON
function show(v) {
  if (v == null) return v === undefined ? null : null;
  if (typeof v !== 'object') return typeof v === 'bigint' ? v.toString() : v;
  const t = v._bsontype;
  if (t === 'ObjectId' || t === 'ObjectID') return `ObjectId("${v.toHexString()}")`;
  if (t === 'Decimal128') return `NumberDecimal("${v.toString()}")`;
  if (t === 'Long') return v.toString();
  if (t === 'Binary') return { blob: v.length() };
  if (v instanceof Date) return isNaN(v) ? String(v) : `ISODate("${v.toISOString()}")`;
  return JSON.stringify(v, (k, x) => (x && x._bsontype === 'ObjectId' ? `ObjectId("${x.toHexString()}")` : x));
}
// a grid value back to BSON: ObjectId("..."), ISODate("..."), JSON objects / arrays, numbers stay numbers
function parseValue(v) {
  if (typeof v !== 'string') return v;
  const { ObjectId } = require('mongodb');
  let m = /^ObjectId\("([0-9a-f]{24})"\)$/i.exec(v.trim());
  if (m) return new ObjectId(m[1]);
  m = /^ISODate\("([^"]+)"\)$/.exec(v.trim());
  if (m) return new Date(m[1]);
  if (/^[[{]/.test(v.trim())) { try { return JSON.parse(v); } catch { /* text */ } }
  return v;
}
// documents -> one result set (top-level fields as columns, _id first)
function toResult(docs, limit) {
  const list = docs.slice(0, limit);
  const cols = [];
  for (const d of list) for (const k of Object.keys(d && typeof d === 'object' ? d : { value: d })) if (!cols.includes(k)) cols.push(k);
  if (cols.includes('_id')) { cols.splice(cols.indexOf('_id'), 1); cols.unshift('_id'); }
  return { columns: cols, rows: list.map((d) => cols.map((k) => show(d && typeof d === 'object' ? d[k] : d))), more: docs.length > limit, documents: true };
}

// ---------------- mongosh-style statements ----------------
// The text runs in a sandbox where db.<collection>.<method>(...) only records what to do; Nova then runs the recorded
// calls with the driver, in order. ObjectId(), ISODate(), NumberLong(), NumberDecimal(), regular expressions work.
const CURSOR = ['sort', 'limit', 'skip', 'project', 'projection', 'hint', 'collation', 'batchSize', 'maxTimeMS', 'count', 'toArray', 'pretty', 'explain'];
function plan(text, startDb) {
  const { ObjectId, Decimal128, Long } = require('mongodb');
  const calls = [];
  const dbProxy = (dbName) => new Proxy({}, {
    get(_t, prop) {
      if (typeof prop !== 'string') return undefined;
      if (prop === 'getSiblingDB') return (n) => dbProxy(n);
      if (prop === 'getName') return () => dbName;
      if (prop === 'getCollection') return (n) => collProxy(dbName, n);
      const dbMethods = ['getCollectionNames', 'createCollection', 'runCommand', 'stats', 'dropDatabase', 'adminCommand', 'listDatabases'];
      if (dbMethods.includes(prop)) return (...args) => { const c = { db: dbName, method: prop, args }; calls.push(c); return c; };
      return collProxy(dbName, prop);
    }
  });
  const collProxy = (dbName, coll) => new Proxy({}, {
    get(_t, method) {
      if (typeof method !== 'string') return undefined;
      return (...args) => {
        const c = { db: dbName, coll, method, args, chain: [] };
        calls.push(c);
        const cursor = new Proxy({}, { get(_x, m) { if (typeof m !== 'string') return undefined; return (...a) => { if (CURSOR.includes(m)) c.chain.push([m, a]); return cursor; }; } });
        return cursor;
      };
    }
  });
  // mongosh shell commands: show dbs / collections, use <db>
  const src = String(text).split(/\r?\n/).map((l) => {
    let m;
    if ((m = /^\s*show\s+(dbs|databases)\s*;?\s*$/i.exec(l))) return 'db.listDatabases();';
    if ((m = /^\s*show\s+collections\s*;?\s*$/i.exec(l))) return 'db.getCollectionNames();';
    if ((m = /^\s*use\s+([\w.-]+)\s*;?\s*$/i.exec(l))) return `db = db.getSiblingDB(${JSON.stringify(m[1])});`;
    return l;
  }).join('\n');
  const sandbox = {
    db: dbProxy(startDb),
    ObjectId: (h) => new ObjectId(h), ISODate: (s) => (s ? new Date(s) : new Date()), Date, NumberLong: (n) => Long.fromString(String(n)), NumberInt: (n) => Number(n), NumberDecimal: (s) => Decimal128.fromString(String(s)),
    print: () => {}, printjson: () => {}, Math, JSON
  };
  vm.runInNewContext(src, sandbox, { timeout: 2000 });
  return calls;
}
async function runCall(cl, c, limit) {
  const d = cl.db(c.db);
  if (!c.coll) {
    if (c.method === 'listDatabases') { const r = await cl.db('admin').admin().listDatabases(); return toResult(r.databases.map((x) => ({ name: x.name, sizeOnDisk: x.sizeOnDisk, empty: x.empty })), limit); }
    if (c.method === 'getCollectionNames') return toResult((await d.listCollections({}, { nameOnly: true }).toArray()).map((x) => ({ name: x.name, type: x.type })), limit);
    if (c.method === 'createCollection') { await d.createCollection(...c.args); return { message: `created collection ${c.args[0]}`, ddl: true }; }
    if (c.method === 'dropDatabase') { await d.dropDatabase(); return { message: `dropped database ${c.db}`, ddl: true }; }
    if (c.method === 'stats') return toResult([await d.stats()], limit);
    if (c.method === 'adminCommand') return toResult([await cl.db('admin').command(c.args[0])], limit);
    return toResult([await d.command(c.args[0])], limit);
  }
  const col = d.collection(c.coll);
  const [a0, a1, a2] = c.args;
  switch (c.method) {
    case 'find': {
      let cur = col.find(a0 || {}, a1 ? { projection: a1 } : {});
      let lim = null, count = false, explain = false;
      for (const [m, a] of c.chain) {
        if (m === 'sort') cur = cur.sort(a[0]);
        else if (m === 'limit') lim = a[0];
        else if (m === 'skip') cur = cur.skip(a[0]);
        else if (m === 'project' || m === 'projection') cur = cur.project(a[0]);
        else if (m === 'hint') cur = cur.hint(a[0]);
        else if (m === 'collation') cur = cur.collation(a[0]);
        else if (m === 'maxTimeMS') cur = cur.maxTimeMS(a[0]);
        else if (m === 'count') count = true;
        else if (m === 'explain') explain = true;
      }
      if (count) return toResult([{ count: await col.countDocuments(a0 || {}) }], limit);
      if (explain) return toResult([await cur.explain()], limit);
      const docs = await cur.limit(Math.min(lim || limit + 1, limit + 1)).toArray();
      return { ...toResult(docs, lim ? Math.min(lim, limit) : limit), edit: { collection: c.coll, db: c.db } };
    }
    case 'findOne': { const doc = await col.findOne(a0 || {}, a1 ? { projection: a1 } : {}); return { ...toResult(doc ? [doc] : [], limit), edit: { collection: c.coll, db: c.db } }; }
    case 'aggregate': return toResult(await col.aggregate(a0 || [], a1 || {}).toArray(), limit);
    case 'countDocuments': case 'count': return toResult([{ count: await col.countDocuments(a0 || {}) }], limit);
    case 'estimatedDocumentCount': return toResult([{ count: await col.estimatedDocumentCount() }], limit);
    case 'distinct': return toResult((await col.distinct(a0, a1 || {})).map((v) => ({ [a0]: v })), limit);
    case 'insertOne': { const r = await col.insertOne(a0); return { message: `inserted 1 document (_id ${show(r.insertedId)})`, changes: 1 }; }
    case 'insertMany': { const r = await col.insertMany(a0); return { message: `inserted ${r.insertedCount} documents`, changes: r.insertedCount }; }
    case 'updateOne': case 'updateMany': { const r = await col[c.method](a0, a1, a2 || {}); return { message: `matched ${r.matchedCount}, modified ${r.modifiedCount}${r.upsertedCount ? `, upserted ${r.upsertedCount}` : ''}`, changes: r.modifiedCount + (r.upsertedCount || 0) }; }
    case 'replaceOne': { const r = await col.replaceOne(a0, a1, a2 || {}); return { message: `matched ${r.matchedCount}, modified ${r.modifiedCount}`, changes: r.modifiedCount }; }
    case 'deleteOne': case 'deleteMany': { const r = await col[c.method](a0 || {}); return { message: `deleted ${r.deletedCount} document${r.deletedCount === 1 ? '' : 's'}`, changes: r.deletedCount }; }
    case 'createIndex': { const n = await col.createIndex(a0, a1 || {}); return { message: `created index ${n}`, ddl: true }; }
    case 'dropIndex': { await col.dropIndex(a0); return { message: `dropped index ${a0}`, ddl: true }; }
    case 'getIndexes': case 'indexes': return toResult(await col.indexes(), limit);
    case 'drop': { await col.drop(); return { message: `dropped collection ${c.coll}`, ddl: true }; }
    case 'renameCollection': { await col.rename(a0); return { message: `renamed ${c.coll} to ${a0}`, ddl: true }; }
    case 'stats': return toResult([await d.command({ collStats: c.coll })], limit);
    default: throw new Error(`${c.method}() is not supported here: find, findOne, aggregate, countDocuments, distinct, insertOne/Many, updateOne/Many, replaceOne, deleteOne/Many, createIndex, dropIndex, getIndexes, drop`);
  }
}
async function query(c, pw, text, limit) {
  const started = Date.now();
  let calls;
  try { calls = plan(text, c.database || 'test'); } catch (e) { return { error: `Could not read the query: ${e.message}` }; }
  if (!calls.length) return { error: 'Nothing to run: write db.<collection>.find({...}) and so on' };
  const cl = await client(c, pw);
  try {
    const results = [];
    const messages = [];
    let changes = 0, ddl = false, edit = null;
    for (const [i, call] of calls.entries()) {
      let r;
      try { r = await runCall(cl, call, limit); } catch (e) { return { error: `${calls.length > 1 ? `Statement ${i + 1} (${call.coll ? `${call.coll}.` : ''}${call.method}): ` : ''}${e.message}`, results, messages, changes, ms: Date.now() - started }; }
      if (r.columns) { results.push({ columns: r.columns, rows: r.rows, more: r.more }); if (r.edit) edit = calls.length === 1 ? r.edit : null; }
      if (r.message) messages.push(r.message);
      changes += r.changes || 0;
      ddl = ddl || !!r.ddl;
    }
    return { results, messages, changes, ddl, saved: false, ms: Date.now() - started, edit };
  } catch (e) {
    return { error: e.message };
  } finally { cl.close().catch(() => {}); }
}

// ---------------- the explorer: collections, sampled fields, indexes ----------------
async function schema(c, pw) {
  const cl = await client(c, pw);
  try {
    const dbName = c.database || 'test';
    const d = cl.db(dbName);
    let databases = [];
    try { databases = (await cl.db('admin').admin().listDatabases()).databases.map((x) => x.name); } catch { /* no right to list */ }
    const colls = (await d.listCollections({}, { nameOnly: false }).toArray()).filter((x) => !/^system\./.test(x.name)).sort((a, b) => a.name.localeCompare(b.name));
    const objects = [];
    for (const x of colls) {
      const col = d.collection(x.name);
      const sample = await col.find({}).limit(50).toArray().catch(() => []);
      const fields = new Map();
      for (const doc of sample) for (const [k, v] of Object.entries(doc)) {
        const t = v === null ? 'null' : Array.isArray(v) ? 'array' : v instanceof Date ? 'date' : v && v._bsontype ? v._bsontype : typeof v;
        if (!fields.has(k)) fields.set(k, new Set());
        fields.get(k).add(t);
      }
      const idx = await col.indexes().catch(() => []);
      objects.push({
        name: x.name, schema: null, type: x.type === 'view' ? 'view' : 'collection', rows: await col.estimatedDocumentCount().catch(() => null),
        sql: `db.createCollection(${JSON.stringify(x.name)}${x.options && Object.keys(x.options).length ? `, ${JSON.stringify(x.options)}` : ''})`,
        selectTop: `db.${/^[A-Za-z_$][\w$]*$/.test(x.name) ? x.name : `getCollection(${JSON.stringify(x.name)})`}.find({}).limit(200)`,
        columns: [...fields].map(([k, t]) => ({ name: k, type: [...t].join(' | '), notNull: false, default: null, pk: k === '_id' })),
        foreignKeys: [],
        indexes: idx.filter((i) => i.name !== '_id_').map((i) => ({ name: `${i.name} ${JSON.stringify(i.key)}`, unique: !!i.unique }))
      });
    }
    return { objects, routines: [], databases, database: dbName, dialect: 'mongo', server: await version(c, pw) };
  } finally { cl.close().catch(() => {}); }
}

// grid edits: [{ op, table: { name: collection }, set, key: [['_id', 'ObjectId("...")']], values }]
async function apply(c, pw, ops, editError) {
  const cl = await client(c, pw);
  try {
    const d = cl.db(c.database || 'test');
    for (let i = 0; i < ops.length; i++) {
      const o = ops[i];
      const col = d.collection(o.table.name);
      const id = o.key && o.key.find(([k]) => k === '_id');
      try {
        if (o.op === 'insert') await col.insertOne(Object.fromEntries((o.values || []).filter(([k, v]) => !(k === '_id' && (v == null || v === ''))).map(([k, v]) => [k, parseValue(v)])));
        else {
          if (!id) return editError(i, o, 'no _id to find the document');
          const filter = { _id: parseValue(id[1]) };
          const r = o.op === 'update' ? await col.updateOne(filter, { $set: Object.fromEntries(o.set.map(([k, v]) => [k, parseValue(v)])) }) : await col.deleteOne(filter);
          const n = o.op === 'update' ? r.matchedCount : r.deletedCount;
          if (n !== 1) return editError(i, o, `${n} documents matched instead of 1 (changed or deleted meanwhile?)`);
        }
      } catch (e) { return editError(i, o, e.message); }
    }
    return { ok: true, count: ops.length };
  } finally { cl.close().catch(() => {}); }
}

module.exports = { schema, query, apply, version, plan, toResult, show, parseValue, driverUrl };
