// Test helper (Phase 59): a stand-in for a SQL Server with SQL Server Agent and Extended Events, for the tests of the
// 🗄 tools (SQL Server can't run on Nova's test machines). main/dbserver.js sends SQL Server queries here when
// NOVA_TEST_MSSQL_STANDIN names this file. It answers the statements Nova's tools send — msdb jobs / steps / schedules /
// history, sp_start_job / sp_stop_job / sp_update_job / sp_delete_job, a new job script (sp_add_job, sp_add_jobstep,
// sp_add_jobschedule, sp_add_jobserver), CREATE / ALTER / DROP EVENT SESSION, the ring_buffer target as XML and the
// sessions list — and a few plain queries (SELECT <values>, 1/0, WAITFOR DELAY). Jobs run on a timer (a step with
// 1/0, RAISERROR or THROW fails); every batch, login and logout goes to the running event sessions their predicates let
// through, as real XE events would. It checks the shape of what Nova sends, not T-SQL itself.
'use strict';

const systemHealth = () => ({ name: 'system_health', events: [{ name: 'error_reported', actions: true }, { name: 'xml_deadlock_report' }], running: true, buffer: [], targets: 'event_file, ring_buffer' });
const S = { jobs: [], sessions: new Map([['system_health', systemHealth()]]), history: 0, spid: 52, clock: Date.parse('2026-12-27T09:00:00Z'), log: [] };
const guid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }).toUpperCase();
const lit = (s) => (s == null ? null : /^N?'/.test(s) ? s.replace(/^N?'/, '').replace(/'$/, '').replace(/''/g, "'") : /^-?\d+$/.test(s) ? Number(s) : s);
// @name = value pairs of one EXEC
function params(stmt) {
  const o = {};
  for (const m of stmt.matchAll(/@(\w+)\s*=\s*(N?'(?:[^']|'')*'|[^,;\s]+)(\s+OUTPUT)?/gi)) o[m[1].toLowerCase()] = lit(m[2]);
  return o;
}
function execs(sql, proc) { return [...sql.matchAll(new RegExp(`EXEC\\s+msdb\\.dbo\\.${proc}\\b((?:N?'(?:[^']|'')*'|[^;'])*)`, 'gi'))].map((m) => params(m[1])); }
const set = (columns, rows) => ({ columns, rows, more: false });
const fail = (n, msg) => { const e = new Error(msg); e.number = n; throw e; };
const now = () => new Date(Date.now());
const agentDate = (d) => Number(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`);
const agentTime = (d) => d.getHours() * 10000 + d.getMinutes() * 100 + d.getSeconds();
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------------- Extended Events ----------------
function parseSession(sql) {
  const name = sql.match(/CREATE EVENT SESSION \[((?:[^\]]|\]\])+)\]/i)[1].replace(/]]/g, ']');
  const events = [];
  for (const m of sql.matchAll(/ADD EVENT (\w+)\.(\w+) \(([\s\S]*?)\)(?=,\nADD EVENT|\nADD TARGET)/g)) {
    const body = m[3];
    const p = { name: m[2] };
    const g = (re) => { const x = body.match(re); return x ? lit(x[1]) : undefined; };
    p.notText = /NOT \[sqlserver\]\.\[like_i_sql_unicode_string\]\(\[sqlserver\]\.\[sql_text\], N'%([^%]*)%'\)/.test(body) ? body.match(/\[sql_text\], N'%([^%]*)%'/)[1] : null;
    p.database = g(/\[sqlserver\]\.\[database_name\] = (N'(?:[^']|'')*')/);
    p.login = g(/\[sqlserver\]\.\[username\] = (N'(?:[^']|'')*')/);
    p.appLike = g(/\[client_app_name\], (N'(?:[^']|'')*')\)/);
    p.appNot = g(/\[sqlserver\]\.\[client_app_name\] <> (N'(?:[^']|'')*')/);
    p.minUs = g(/\[duration\] >= (\d+)/);
    p.severity = g(/\[severity\] >= (\d+)/);
    p.actions = /ACTION \(/.test(body);
    events.push(p);
  }
  if (!/ADD TARGET package0\.ring_buffer/.test(sql)) fail(25623, 'no ring_buffer target');
  return { name, events, running: false, buffer: [], targets: 'ring_buffer' };
}
function record(c, ev, fields) {
  for (const s of S.sessions.values()) {
    if (!s.running) continue;
    const p = s.events.find((e) => e.name === ev);
    if (!p) continue;
    const text = fields.batch_text || fields.statement || '';
    const app = c.app || 'Nova IDE';
    if (p.notText && text.toLowerCase().includes(p.notText.toLowerCase())) continue;
    if (p.database && p.database !== (c.database || 'master')) continue;
    if (p.login && p.login !== c.user) continue;
    if (p.appNot && p.appNot === app) continue;
    if (p.appLike && !app.toLowerCase().includes(p.appLike.replace(/%/g, '').toLowerCase())) continue;
    if (p.minUs && !(fields.duration >= p.minUs)) continue;
    if (p.severity && !(fields.severity >= p.severity)) continue;
    S.clock += 7;
    const actions = p.actions ? { client_app_name: app, client_hostname: 'NOVA-PC', database_name: c.database || 'master', session_id: c.spid || 53, username: c.user || 'sa' } : {};
    s.buffer.push({ name: ev, timestamp: new Date(Date.now() + (S.clock % 1000)).toISOString(), fields, actions });
    if (s.buffer.length > 5000) s.buffer.shift();
  }
}
function ringXml(s) {
  const ev = s.buffer.map((e) => {
    const d = Object.entries(e.fields).map(([k, v]) => k === 'result' ? `<data name="result"><type name="rpc_return_code" package="sqlserver"></type><value>${v}</value><text>${v === 0 ? 'OK' : 'Error'}</text></data>` : `<data name="${k}"><type name="${typeof v === 'number' ? 'uint64' : 'unicode_string'}" package="package0"></type><value>${xmlEsc(v)}</value></data>`).join('');
    const a = Object.entries(e.actions).map(([k, v]) => `<action name="${k}" package="sqlserver"><type name="${typeof v === 'number' ? 'uint16' : 'unicode_string'}" package="package0"></type><value>${xmlEsc(v)}</value></action>`).join('');
    return `<event name="${e.name}" package="sqlserver" timestamp="${e.timestamp}">${d}${a}</event>`;
  }).join('');
  return `<RingBufferTarget truncated="0" processingTime="0" totalEventsProcessed="${s.buffer.length}" eventCount="${s.buffer.length}" droppedCount="0" memoryUsed="${ev.length}">${ev}</RingBufferTarget>`;
}
function xe(sql) {
  const name = (re) => { const m = sql.match(re); return m ? m[1].replace(/]]/g, ']') : null; };
  if (/CREATE EVENT SESSION/i.test(sql)) {
    const s = parseSession(sql);
    S.sessions.delete(s.name);
    S.sessions.set(s.name, s);
    if (/ALTER EVENT SESSION \[(?:[^\]]|\]\])+\] ON SERVER STATE = START/i.test(sql)) s.running = true;
    return { results: [], changes: 0 };
  }
  if (/sys\.dm_xe_session_targets/i.test(sql)) {
    const s = S.sessions.get(name(/s\.name = N'((?:[^']|'')*)'/i).replace(/''/g, "'"));
    return { results: [set(['target_data'], s && s.running ? [[ringXml(s)]] : [])], changes: 0 };
  }
  if (/FROM sys\.server_event_sessions s LEFT JOIN/i.test(sql)) {
    const rows = [...S.sessions.values()].map((s) => [s.name, s.running ? 1 : 0, s.name === 'system_health' ? 1 : 0, s.events.length, s.targets]).sort((a, b) => a[0].localeCompare(b[0]));
    return { results: [set(['name', 'running', 'startup_state', 'events', 'targets'], rows.sort((a, b) => a[0].localeCompare(b[0])))], changes: 0 };
  }
  const n = name(/EVENT SESSION \[((?:[^\]]|\]\])+)\]/i);
  const s = S.sessions.get(n) || (n === 'system_health' ? null : null);
  if (/DROP EVENT SESSION/i.test(sql)) { if (s) S.sessions.delete(n); return { results: [], changes: 0 }; }
  if (/STATE = (START|STOP)/i.test(sql)) {
    const on = /STATE = START/i.test(sql);
    if (!s) fail(25602, `The event session '${n}' does not exist, or you do not have permission.`);
    if (/IF NOT EXISTS \(SELECT 1 FROM sys\.dm_xe_sessions/i.test(sql) && s.running) return { results: [], changes: 0 };
    if (on && s.running) fail(25705, `The event session '${n}' has already been started.`);
    if (!on && !s.running) fail(25704, `The event session '${n}' has not been started.`);
    s.running = on;
    if (on) s.buffer = [];
    return { results: [], changes: 0 };
  }
  return { results: [], changes: 0 };
}

// ---------------- SQL Server Agent ----------------
function job(id) { const j = S.jobs.find((x) => x.id.toLowerCase() === String(id).toLowerCase()); if (!j) fail(14262, `The specified @job_id ('${id}') does not exist.`); return j; }
function nextRun(sc) {
  if (!sc.enabled) return [0, 0];
  const d = now();
  const t = sc.active_start_time;
  const at = (day) => { const x = new Date(day); x.setHours(Math.floor(t / 10000), Math.floor(t / 100) % 100, t % 100, 0); return x; };
  let n;
  if (sc.freq_type === 1) { const s = String(sc.active_start_date); n = new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)); n.setHours(Math.floor(t / 10000), Math.floor(t / 100) % 100, 0, 0); if (n < d) return [0, 0]; }
  else if (sc.freq_type === 4 && sc.freq_subday_type > 1) { const step = sc.freq_subday_interval * (sc.freq_subday_type === 8 ? 3600e3 : sc.freq_subday_type === 4 ? 60e3 : 1e3); n = at(d); while (n <= d) n = new Date(+n + step); }
  else if (sc.freq_type === 4) { n = at(d); if (n <= d) n = new Date(+n + 86400e3); }
  else if (sc.freq_type === 8) { n = at(d); for (let i = 0; i < 8 && (n <= d || !(sc.freq_interval & (1 << n.getDay()))); i++) n = new Date(+n + 86400e3); }
  else return [0, 0];
  return [agentDate(n), agentTime(n)];
}
function addHistory(j, step, name, status, secs, message) {
  const d = now();
  j.history.push({ instance_id: ++S.history, step_id: step, step_name: name, run_status: status, run_date: agentDate(d), run_time: agentTime(d), run_duration: Math.floor(secs / 3600) * 10000 + Math.floor(secs / 60) % 60 * 100 + secs % 60, message });
}
function runJob(c, j, fromStep) {
  j.running = true;
  let i = Math.max(0, j.steps.findIndex((s) => s.step_name === fromStep));
  const started = Date.now();
  const tick = () => {
    if (!j.running) return;
    const st = j.steps[i];
    const bad = /1\s*\/\s*0|RAISERROR|THROW/i.test(st.command);
    record({ ...c, database: st.database_name, app: `SQLAgent - TSQL JobStep (Job 0x${j.id.replace(/-/g, '').slice(0, 16)} : Step ${st.step_id})`, user: 'NT SERVICE\\SQLSERVERAGENT' }, 'sql_batch_completed', { cpu_time: 1000, duration: 120000, physical_reads: 0, logical_reads: 12, writes: 0, row_count: 0, result: bad ? 2 : 0, batch_text: st.command });
    addHistory(j, st.step_id, st.step_name, bad ? 0 : 1, 1, bad ? 'Executed as user: NT SERVICE\\SQLSERVERAGENT. Divide by zero error encountered. [SQLSTATE 22012] (Error 8134).  The step failed.' : 'Executed as user: NT SERVICE\\SQLSERVERAGENT. The step succeeded.');
    const action = bad ? st.on_fail_action : st.on_success_action;
    if (action === 3 && i < j.steps.length - 1) { i++; setTimeout(tick, 400); return; }
    const ok = action === 1 || (action === 3 && !bad);
    j.running = false;
    addHistory(j, 0, '(Job outcome)', ok ? 1 : 0, Math.max(1, Math.round((Date.now() - started) / 1000)), `The job ${ok ? 'succeeded' : 'failed'}.  The Job was invoked by User ${c.user || 'sa'}.  The last step to run was step ${st.step_id} (${st.step_name}).`);
  };
  setTimeout(tick, 800);
}
function agent(c, sql) {
  if (/sp_add_job\b/i.test(sql)) {
    const [jp] = execs(sql, 'sp_add_job');
    if (!jp.job_name) fail(14234, "The specified '@job_name' is invalid");
    if (S.jobs.some((x) => x.name === jp.job_name)) fail(14261, `The specified @job_name ('${jp.job_name}') already exists.`);
    if (!/BEGIN TRANSACTION/.test(sql) || !/COMMIT TRANSACTION/.test(sql) || !/ROLLBACK/.test(sql)) fail(50000, 'stand-in: the new job script should be one transaction');
    const j = { id: guid(), name: jp.job_name, enabled: jp.enabled !== 0, description: jp.description || '', category: jp.category_name || '[Uncategorized (Local)]', owner: c.user || 'sa', steps: [], schedules: [], history: [], running: false, server: false };
    execs(sql, 'sp_add_jobstep').forEach((s, i) => {
      if (s.subsystem !== 'TSQL') fail(14234, `The specified '@subsystem' is invalid (valid values are returned by sp_enum_sqlagent_subsystems).`);
      j.steps.push({ step_id: i + 1, step_name: s.step_name, subsystem: 'TSQL', database_name: s.database_name, command: s.command, on_success_action: s.on_success_action || 1, on_fail_action: s.on_fail_action || 2 });
    });
    for (const s of execs(sql, 'sp_add_jobschedule')) {
      const sc = { name: s.name, enabled: s.enabled === 0 ? 0 : 1, freq_type: s.freq_type, freq_interval: s.freq_interval || 0, freq_subday_type: s.freq_subday_type || 1, freq_subday_interval: s.freq_subday_interval || 0, freq_recurrence_factor: s.freq_recurrence_factor || 0, active_start_date: s.active_start_date || agentDate(now()), active_start_time: s.active_start_time || 0 };
      if (sc.freq_type === 8 && !(sc.freq_interval > 0 && sc.freq_interval < 128)) fail(14266, "The specified '@freq_interval' is invalid.");
      if (sc.freq_type === 8 && !sc.freq_recurrence_factor) fail(14266, "The specified '@freq_recurrence_factor' is invalid.");
      j.schedules.push(sc);
    }
    if (execs(sql, 'sp_add_jobserver').some((p) => p.server_name === '(local)')) j.server = true;
    S.jobs.push(j);
    return { results: [], changes: 0 };
  }
  if (/sp_start_job/i.test(sql)) {
    const p = execs(sql, 'sp_start_job')[0];
    const j = job(lit(p.job_id));
    if (!j.server) fail(14256, `Cannot start job '${j.name}' (ID ${j.id}) because it does not have any job server or servers defined. Associate the job with a job server by calling sp_add_jobserver.`);
    if (j.running) fail(22022, `SQLServerAgent Error: Request to run job ${j.name} (from User ${c.user || 'sa'}) refused because the job is already running from a request by User ${c.user || 'sa'}.`);
    if (p.step_name && !j.steps.some((s) => s.step_name === p.step_name)) fail(14262, `The specified @step_name ('${p.step_name}') does not exist.`);
    runJob(c, j, p.step_name);
    return { results: [], changes: 0 };
  }
  if (/sp_stop_job/i.test(sql)) {
    const j = job(lit(execs(sql, 'sp_stop_job')[0].job_id));
    if (!j.running) fail(22022, `SQLServerAgent Error: Request to stop job ${j.name} (from User ${c.user || 'sa'}) refused because the job is not currently running.`);
    j.running = false;
    addHistory(j, 0, '(Job outcome)', 3, 1, `The job was stopped prior to completion by User ${c.user || 'sa'}.  The Job was invoked by User ${c.user || 'sa'}.`);
    return { results: [], changes: 0 };
  }
  if (/sp_update_job/i.test(sql)) { const p = execs(sql, 'sp_update_job')[0]; job(lit(p.job_id)).enabled = p.enabled === 1; return { results: [], changes: 0 }; }
  if (/sp_delete_job/i.test(sql)) { const j = job(lit(execs(sql, 'sp_delete_job')[0].job_id)); S.jobs = S.jobs.filter((x) => x !== j); return { results: [], changes: 0 }; }
  const idOf = () => (sql.match(/job_id = '([0-9A-F-]{36})'/i) || [])[1];
  if (/FROM msdb\.dbo\.sysjobs j/i.test(sql)) {
    const cols = ['job_id', 'name', 'enabled', 'category', 'owner', 'description', 'run_status', 'run_date', 'run_time', 'run_duration', 'running', 'next_run', 'steps'];
    const rows = [...S.jobs].sort((a, b) => a.name.localeCompare(b.name)).map((j) => {
      const h = [...j.history].reverse().find((x) => x.step_id === 0);
      const nx = j.schedules.map(nextRun).filter((x) => x[0]).map((x) => x[0] * 1000000 + x[1]).sort()[0] || null;
      return [j.id, j.name, j.enabled ? 1 : 0, j.category, j.owner, j.description, h ? h.run_status : null, h ? h.run_date : null, h ? h.run_time : null, h ? h.run_duration : null, j.running ? 1 : 0, nx, j.steps.length];
    });
    return { results: [set(cols, rows)], changes: 0 };
  }
  if (/FROM msdb\.dbo\.sysjobsteps WHERE job_id/i.test(sql)) {
    const j = job(idOf());
    return { results: [set(['step_id', 'step_name', 'subsystem', 'database_name', 'command', 'on_success_action', 'on_fail_action'], j.steps.map((s) => [s.step_id, s.step_name, s.subsystem, s.database_name, s.command, s.on_success_action, s.on_fail_action]))], changes: 0 };
  }
  if (/FROM msdb\.dbo\.sysjobschedules js/i.test(sql)) {
    const j = job(idOf());
    return { results: [set(['name', 'enabled', 'freq_type', 'freq_interval', 'freq_subday_type', 'freq_subday_interval', 'freq_recurrence_factor', 'active_start_date', 'active_start_time', 'next_run_date', 'next_run_time'], j.schedules.map((s) => [s.name, s.enabled, s.freq_type, s.freq_interval, s.freq_subday_type, s.freq_subday_interval, s.freq_recurrence_factor, s.active_start_date, s.active_start_time, ...nextRun(s)]))], changes: 0 };
  }
  if (/FROM msdb\.dbo\.sysjobhistory WHERE job_id/i.test(sql)) {
    const j = job(idOf());
    return { results: [set(['instance_id', 'step_id', 'step_name', 'run_status', 'run_date', 'run_time', 'run_duration', 'message'], [...j.history].reverse().slice(0, 200).map((x) => [x.instance_id, x.step_id, x.step_name, x.run_status, x.run_date, x.run_time, x.run_duration, x.message]))], changes: 0 };
  }
  return null;
}

// ---------------- plain queries ----------------
async function plain(c, sql) {
  const t0 = Date.now();
  let result = { results: [], changes: 0 }, err = null;
  try {
    const w = sql.match(/WAITFOR DELAY '00:00:(\d+(?:\.\d+)?)'/i);
    if (w) await new Promise((r) => setTimeout(r, Number(w[1]) * 1000));
    if (/\b1\s*\/\s*0\b/.test(sql)) fail(8134, 'Divide by zero error encountered.');
    const sel = sql.trim().match(/^SELECT\s+((?:-?\d+|N?'(?:[^']|'')*')\s+AS\s+\w+(?:\s*,\s*(?:-?\d+|N?'(?:[^']|'')*')\s+AS\s+\w+)*)\s*;?$/i);
    if (sel) {
      const parts = [...sel[1].matchAll(/(-?\d+|N?'(?:[^']|'')*')\s+AS\s+(\w+)/gi)];
      result = { results: [set(parts.map((p) => p[2]), [parts.map((p) => lit(p[1]))])], changes: 0 };
    } else if (/sys\.dm_server_services/i.test(sql)) result = { results: [set(['status_desc'], [['Running']])], changes: 0 };
    else if (/SERVERPROPERTY\('ProductVersion'\)/i.test(sql)) result = { results: [set([''], [['16.0.4135.4']])], changes: 0 };
  } catch (e) { err = e; }
  batch(c, sql, result, err, Math.max(150, (Date.now() - t0) * 1000));
  if (err) throw err;
  return result;
}
// what a batch leaves in the running sessions (every batch: the profiler's own are filtered by its predicate)
function batch(c, sql, result, err, us) {
  const rows = result && result.results[0] ? result.results[0].rows.length : 0;
  if (err) record(c, 'error_reported', { error_number: err.number || 50000, severity: 16, state: 1, user_defined: 0, category: 2, destination: 'USER', is_intercepted: 0, message: err.message });
  record(c, 'sql_batch_starting', { batch_text: sql });
  record(c, 'sql_statement_completed', { duration: us, cpu_time: Math.round(us / 3), logical_reads: 2, writes: 0, row_count: rows, statement: sql });
  record(c, 'sql_batch_completed', { cpu_time: Math.round(us / 3), duration: us, physical_reads: 0, logical_reads: 2, writes: 0, row_count: rows, result: err ? 2 : 0, batch_text: sql });
}

async function run(c, pw, sql, limit) {
  S.log.push(sql);
  c = { ...c, spid: ++S.spid > 120 ? (S.spid = 53) : S.spid };
  await new Promise((r) => setTimeout(r, 5));
  record(c, 'login', { is_cached: 0, is_dac: 0, database_id: 1, options_text: '' });
  try {
    let out;
    if (/EVENT SESSION|dm_xe_session|server_event_sessions/i.test(sql) || /msdb\.dbo\./i.test(sql)) {
      try { out = /EVENT SESSION|dm_xe_session|server_event_sessions/i.test(sql) ? xe(sql) : agent(c, sql) || { results: [], changes: 0 }; } catch (e) { batch(c, sql, null, e, 900); throw e; }
      batch(c, sql, out, null, 900);
    } else out = await plain(c, sql);
    for (const r of out.results) if (r.rows.length > limit) { r.rows = r.rows.slice(0, limit); r.more = true; }
    return out;
  } finally {
    record(c, 'logout', { cpu_time: 0, duration: 1000, reads: 0, writes: 0 });
  }
}
module.exports = { run, state: S, reset() { S.jobs = []; S.sessions.clear(); S.sessions.set('system_health', systemHealth()); S.log = []; } };
