// Nova IDE - Node.js heap snapshots for Diagnostic Tools (the same views as the .NET heap: objects by
// constructor, inclusive size, Paths to Root, Referenced Types).
// Node programs that Nova starts (debugging, Performance Profiler) get a tiny agent through NODE_OPTIONS
// --require: it connects back to Nova over a local socket / named pipe and, when asked, writes a V8 heap
// snapshot (v8.writeHeapSnapshot) to a file Nova names. Nova reads the .heapsnapshot JSON and turns it into
// the object graph that heapgraph.js analyzes.
'use strict';

const net = require('net');
const os = require('os');
const path = require('path');
const fsp = require('fs/promises');
const fs = require('fs');

const AGENT = `// written by Nova IDE: lets Diagnostic Tools take heap snapshots of this Node program
(() => {
  const addr = process.env.NOVA_HEAP_AGENT;
  if (!addr || process.env.NOVA_HEAP_AGENT_PID === String(process.pid)) return;
  // child processes (npm -> node) get their own connection; the first one keeps the variable for itself
  let sock;
  try { sock = require('net').connect(addr); } catch { return; }
  sock.on('error', () => {});
  sock.unref();
  sock.write(JSON.stringify({ hello: true, pid: process.pid, ppid: process.ppid, argv: process.argv.slice(1, 3) }) + '\\n');
  let buf = '';
  sock.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.cmd === 'snapshot') {
        try { const f = require('v8').writeHeapSnapshot(m.file); sock.write(JSON.stringify({ id: m.id, file: f }) + '\\n'); }
        catch (e) { sock.write(JSON.stringify({ id: m.id, error: String(e && e.message || e) }) + '\\n'); }
      }
    }
  });
})();
`;

let server = null, address = null, agentFile = null;
const clients = new Map(); // pid -> { sock, ppid, argv, pending: Map(id -> resolve) }
let reqSeq = 0;

async function start() {
  if (server) return { address, agentFile };
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nova-heap-'));
  agentFile = path.join(dir, 'nova-heap-agent.js');
  await fsp.writeFile(agentFile, AGENT);
  address = process.platform === 'win32' ? `\\\\.\\pipe\\nova-heap-${process.pid}-${Date.now()}` : path.join(dir, 'agent.sock');
  server = net.createServer((sock) => {
    let buf = '', pid = null;
    sock.setEncoding('utf8');
    sock.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.hello) { pid = m.pid; clients.set(pid, { sock, ppid: m.ppid, argv: m.argv, pending: new Map() }); continue; }
        const c = pid != null && clients.get(pid);
        const p = c && c.pending.get(m.id);
        if (p) { c.pending.delete(m.id); p(m); }
      }
    });
    const gone = () => { if (pid != null && clients.get(pid) && clients.get(pid).sock === sock) { for (const p of clients.get(pid).pending.values()) p({ error: 'The program ended.' }); clients.delete(pid); } };
    sock.on('close', gone);
    sock.on('error', gone);
  });
  await new Promise((res, rej) => { server.once('error', rej); server.listen(address, res); });
  server.unref();
  return { address, agentFile };
}
const q = (s) => `"${s.replace(/"/g, '\\"')}"`;
// environment for a Node program Nova starts
async function env(base = process.env.NODE_OPTIONS) {
  const a = await start();
  return { NODE_OPTIONS: [base, `--require ${q(a.agentFile)}`].filter(Boolean).join(' '), NOVA_HEAP_AGENT: a.address };
}

// the connected program among these process ids: the deepest one (npm / node wrappers start the real program)
function clientFor(pids) {
  const set = new Set(pids || []);
  const mine = [...clients.entries()].filter(([pid]) => set.has(pid));
  if (!mine.length) return null;
  const child = mine.find(([pid]) => !mine.some(([, c]) => c.ppid === pid));
  return (child || mine[mine.length - 1]);
}
function ask(c, file, timeoutMs) {
  const id = ++reqSeq;
  return new Promise((resolve) => {
    const t = setTimeout(() => { c.pending.delete(id); resolve({ error: 'The program did not answer (is it paused in the debugger?).' }); }, timeoutMs);
    c.pending.set(id, (m) => { clearTimeout(t); resolve(m); });
    c.sock.write(JSON.stringify({ cmd: 'snapshot', id, file }) + '\n');
  });
}

// ---------------- .heapsnapshot -> object graph ----------------
// V8 node types: hidden, array, string, object, code, closure, regexp, number, native, synthetic,
// concatenated string, sliced string, symbol, bigint, object shape. Grouped like the DevTools Summary view.
function groupName(type, name) {
  switch (type) {
    case 'object': case 'native': return name || '(anonymous)';
    case 'closure': return '(closure)';
    case 'string': case 'concatenated string': case 'sliced string': return '(string)';
    case 'array': return '(array)';
    case 'code': return '(compiled code)';
    case 'regexp': return 'RegExp';
    case 'number': case 'bigint': return '(number)';
    case 'symbol': return 'Symbol';
    default: return '(system)';
  }
}
function fromHeapSnapshot(snap) {
  const meta = snap.snapshot.meta;
  const nf = meta.node_fields, ef = meta.edge_fields;
  const NF = nf.length, EF = ef.length;
  const nTypes = meta.node_types[0], eTypes = meta.edge_types[0];
  const iType = nf.indexOf('type'), iName = nf.indexOf('name'), iId = nf.indexOf('id'), iSize = nf.indexOf('self_size'), iEc = nf.indexOf('edge_count');
  const jType = ef.indexOf('type'), jName = ef.indexOf('name_or_index'), jTo = ef.indexOf('to_node');
  const { nodes, edges, strings } = snap;
  const n = nodes.length / NF;
  const typeOf = (k) => nTypes[nodes[k * NF + iType]];
  const synthetic = new Uint8Array(n);
  for (let k = 0; k < n; k++) if (typeOf(k) === 'synthetic') synthetic[k] = 1;
  // type ids per group name
  const typeIds = new Map(), typeNames = new Map();
  const g = { addr: [], size: [], type: [], edgeCount: [], edges: [], roots: [], statics: [] };
  const firstEdge = new Int32Array(n + 1);
  for (let k = 0, e = 0; k < n; k++) { firstEdge[k] = e; e += nodes[k * NF + iEc] * EF; }
  firstEdge[n] = edges.length;
  const edgeTypeName = (e) => eTypes[edges[e + jType]];
  const skipEdge = (t) => t === 'weak' || t === 'shortcut';
  for (let k = 0; k < n; k++) {
    if (synthetic[k]) continue;
    const name = groupName(typeOf(k), strings[nodes[k * NF + iName]]);
    let tid = typeIds.get(name);
    if (tid == null) { tid = typeIds.size + 1; typeIds.set(name, tid); typeNames.set(tid, name); }
    g.addr.push(nodes[k * NF + iId]);
    g.size.push(nodes[k * NF + iSize]);
    g.type.push(tid);
    let c = 0;
    for (let e = firstEdge[k]; e < firstEdge[k + 1]; e += EF) {
      if (skipEdge(edgeTypeName(e))) continue;
      const to = edges[e + jTo] / NF;
      if (synthetic[to]) continue;
      g.edges.push(nodes[to * NF + iId]);
      c++;
    }
    g.edgeCount.push(c);
  }
  // roots: what the synthetic nodes ((root), (GC roots), (Global handles), ...) point at; the global object first
  const seen = new Set();
  const label = (k) => strings[nodes[k * NF + iName]] || '(root)';
  const walk = (k, depth, out) => {
    if (depth > 4) return;
    for (let e = firstEdge[k]; e < firstEdge[k + 1]; e += EF) {
      const to = edges[e + jTo] / NF;
      if (edgeTypeName(e) === 'weak') continue;
      if (synthetic[to]) { walk(to, depth + 1, out); continue; }
      const id = nodes[to * NF + iId];
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ addr: id, label: label(k).replace(/^\((.*)\)$/, '$1') });
    }
  };
  const rootsOut = [];
  // the global object: (root) -> shortcut edges -> "global / ..." objects
  for (let e = firstEdge[0]; e < firstEdge[1]; e += EF) {
    const to = edges[e + jTo] / NF;
    if (edgeTypeName(e) === 'shortcut' && !synthetic[to]) { const id = nodes[to * NF + iId]; if (!seen.has(id)) { seen.add(id); rootsOut.push({ addr: id, label: 'Global object' }); } }
  }
  walk(0, 0, rootsOut);
  g.roots = rootsOut;
  g.typeNames = typeNames;
  return g;
}

function summarize(graph) {
  const by = new Map();
  let objects = 0, bytes = 0;
  for (let i = 0; i < graph.addr.length; i++) {
    const name = graph.typeNames.get(graph.type[i]);
    const e = by.get(name) || { name, count: 0, bytes: 0 };
    e.count++; e.bytes += graph.size[i];
    by.set(name, e);
    objects++; bytes += graph.size[i];
  }
  return { objects, bytes, types: [...by.values()].sort((a, b) => b.bytes - a.bytes) };
}

async function snapshot(pids, { timeoutMs = 60000 } = {}) {
  const found = clientFor(pids);
  if (!found) return { error: clients.size ? 'The Node program is not connected to Nova (started outside Nova?).' : 'No Node program connected to Nova: start it with F5 or the Performance Profiler.' };
  const [pid, c] = found;
  const started = Date.now();
  const file = path.join(os.tmpdir(), `nova-${pid}-${Date.now()}.heapsnapshot`);
  const r = await ask(c, file, timeoutMs);
  if (r.error) return { error: r.error };
  try {
    const snap = JSON.parse(await fsp.readFile(r.file, 'utf8'));
    const graph = fromHeapSnapshot(snap);
    return { ...summarize(graph), graph, pid, ms: Date.now() - started, source: 'V8 heap snapshot' };
  } catch (e) {
    return { error: `Could not read the heap snapshot: ${e.message}` };
  } finally { fs.promises.unlink(r.file).catch(() => {}); }
}

module.exports = {
  AGENT, start, env, snapshot, fromHeapSnapshot, summarize, groupName, clientFor, _clients: clients,
  register({ ipcMain }) {
    ipcMain.handle('nodeheap:env', async () => { try { return await env(''); } catch (e) { return { error: e.message }; } });
  }
};
