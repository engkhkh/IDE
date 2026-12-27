// Nova IDE - SQL Server tools in the Database Explorer (like SSMS): the 🗄 menu for SQL Server connections —
// SQL Server Agent (jobs: status, last / next run, outcome; Start / Stop / Enable / Delete; steps, schedules, history;
// New Job with T-SQL steps and a schedule; Script Job As CREATE; Job Activity Monitor), the XEvent Profiler (a live
// Extended Events session on a ring_buffer target — Standard, T-SQL, Errors, Deadlocks, Long queries — with
// database / login / application / duration filters, pause, clear, the full text of a row, export) and the Extended
// Events sessions of the server (start / stop / drop / watch live).
// SQL Server can't run in Nova's test machines: these are tested against a stand-in of msdb / XE (test/mssql-standin.js).
'use strict';

const MST = { jobsTimer: null, xeTimer: null };
const mstIsMs = (c = DBX.current) => !!c && dbxIsServer(c) && dbxKind(c) === 'mssql';
const msN = (s) => `N'${String(s == null ? '' : s).replace(/'/g, "''")}'`;
const msBr = (s) => `[${String(s).replace(/]/g, ']]')}]`;
// the database of a connection URL (mssql://user@host:1433/Shop?...)
const mstDb = (conn) => { try { return decodeURIComponent(new URL(String(conn).replace(/^[\w+]+:/, 'http:')).pathname.slice(1)) || 'master'; } catch { return 'master'; } };
const msGuid = (s) => { if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s))) throw new Error(`Not a job id: ${s}`); return `'${s}'`; };

// ---------------- SQL Server Agent: SQL and values ----------------
const MS_AGENT_SQL = "SELECT TOP 1 status_desc FROM sys.dm_server_services WHERE servicename LIKE N'SQL Server Agent%'";
const MS_JOBS_SQL = `SELECT CONVERT(nvarchar(36), j.job_id) AS job_id, j.name, j.enabled, ISNULL(c.name, N'') AS category, ISNULL(SUSER_SNAME(j.owner_sid), N'') AS owner, ISNULL(j.description, N'') AS description,
  h.run_status, h.run_date, h.run_time, h.run_duration,
  CASE WHEN EXISTS (SELECT 1 FROM msdb.dbo.sysjobactivity a WHERE a.job_id = j.job_id AND a.start_execution_date IS NOT NULL AND a.stop_execution_date IS NULL
    AND a.session_id = (SELECT MAX(session_id) FROM msdb.dbo.syssessions)) THEN 1 ELSE 0 END AS running,
  (SELECT MIN(CAST(s.next_run_date AS bigint) * 1000000 + s.next_run_time) FROM msdb.dbo.sysjobschedules s WHERE s.job_id = j.job_id AND s.next_run_date > 0) AS next_run,
  (SELECT COUNT(*) FROM msdb.dbo.sysjobsteps st WHERE st.job_id = j.job_id) AS steps
FROM msdb.dbo.sysjobs j
LEFT JOIN msdb.dbo.syscategories c ON c.category_id = j.category_id
OUTER APPLY (SELECT TOP 1 x.run_status, x.run_date, x.run_time, x.run_duration FROM msdb.dbo.sysjobhistory x WHERE x.job_id = j.job_id AND x.step_id = 0 ORDER BY x.instance_id DESC) h
ORDER BY j.name`;
const msStepsSql = (id) => `SELECT step_id, step_name, subsystem, ISNULL(database_name, N'') AS database_name, command, on_success_action, on_fail_action FROM msdb.dbo.sysjobsteps WHERE job_id = ${msGuid(id)} ORDER BY step_id`;
const msSchedulesSql = (id) => `SELECT s.name, s.enabled, s.freq_type, s.freq_interval, s.freq_subday_type, s.freq_subday_interval, s.freq_recurrence_factor, s.active_start_date, s.active_start_time, js.next_run_date, js.next_run_time
FROM msdb.dbo.sysjobschedules js JOIN msdb.dbo.sysschedules s ON s.schedule_id = js.schedule_id WHERE js.job_id = ${msGuid(id)} ORDER BY s.name`;
const msHistorySql = (id) => `SELECT TOP 200 instance_id, step_id, step_name, run_status, run_date, run_time, run_duration, message FROM msdb.dbo.sysjobhistory WHERE job_id = ${msGuid(id)} ORDER BY instance_id DESC`;
const msJobAction = (id, what, extra) => ({
  start: `EXEC msdb.dbo.sp_start_job @job_id = ${msGuid(id)}${extra ? `, @step_name = ${msN(extra)}` : ''}`,
  stop: `EXEC msdb.dbo.sp_stop_job @job_id = ${msGuid(id)}`,
  enable: `EXEC msdb.dbo.sp_update_job @job_id = ${msGuid(id)}, @enabled = 1`,
  disable: `EXEC msdb.dbo.sp_update_job @job_id = ${msGuid(id)}, @enabled = 0`,
  delete: `EXEC msdb.dbo.sp_delete_job @job_id = ${msGuid(id)}, @delete_unused_schedule = 1`
}[what]);
const MS_RUN_STATUS = { 0: 'Failed', 1: 'Succeeded', 2: 'Retry', 3: 'Canceled', 4: 'In progress' };
const pad2 = (n) => String(n).padStart(2, '0');
// msdb dates are ints: run_date 20261227, run_time 93005 (09:30:05), run_duration 10203 (1 h 2 min 3 s)
function msAgentTime(date, time) {
  if (!date) return '';
  const d = String(date), t = String(time || 0).padStart(6, '0');
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)} ${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}`;
}
function msAgentDuration(n) {
  if (n == null || n === '') return '';
  const v = Number(n), hh = Math.floor(v / 10000), mm = Math.floor(v / 100) % 100, ss = v % 100;
  return hh ? `${hh}:${pad2(mm)}:${pad2(ss)}` : `${mm}:${pad2(ss)}`;
}
const MS_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function msScheduleText(s) {
  const at = (t) => { const x = String(t || 0).padStart(6, '0'); return `${x.slice(0, 2)}:${x.slice(2, 4)}`; };
  let when;
  switch (Number(s.freq_type)) {
    case 1: when = `Once on ${msAgentTime(s.active_start_date, s.active_start_time).slice(0, 16)}`; break;
    case 4: when = Number(s.freq_interval) > 1 ? `Every ${s.freq_interval} days` : 'Daily'; break;
    case 8: when = `Weekly on ${MS_DAYS.filter((_, i) => Number(s.freq_interval) & (1 << i)).join(', ')}${Number(s.freq_recurrence_factor) > 1 ? ` (every ${s.freq_recurrence_factor} weeks)` : ''}`; break;
    case 16: when = `Monthly on day ${s.freq_interval}`; break;
    case 64: return 'When SQL Server Agent starts';
    case 128: return 'When the CPU is idle';
    default: when = `freq_type ${s.freq_type}`;
  }
  const sub = Number(s.freq_subday_type);
  if (sub === 2 || sub === 4 || sub === 8) return `${when}, every ${s.freq_subday_interval} ${{ 2: 'seconds', 4: 'minutes', 8: 'hours' }[sub]} from ${at(s.active_start_time)}`;
  return Number(s.freq_type) === 1 ? when : `${when} at ${at(s.active_start_time)}`;
}
function msJobRow(cols, row) {
  const o = Object.fromEntries(cols.map((c, i) => [c, row[i]]));
  const next = o.next_run ? String(o.next_run) : '';
  return {
    id: o.job_id, name: o.name, enabled: !!Number(o.enabled), category: o.category, owner: o.owner, description: o.description, steps: Number(o.steps || 0),
    running: !!Number(o.running),
    lastRun: msAgentTime(o.run_date, o.run_time), outcome: o.run_status == null ? 'Never run' : MS_RUN_STATUS[o.run_status] || String(o.run_status), duration: msAgentDuration(o.run_duration),
    nextRun: next ? msAgentTime(next.slice(0, 8), next.slice(8)) : ''
  };
}
// the script of a new job: steps (T-SQL), a schedule, on this server — one transaction
function msJobScript(j) {
  if (!j.name || !String(j.name).trim()) throw new Error('Give the job a name');
  if (!j.steps || !j.steps.length) throw new Error('Add a step');
  const L = ['SET XACT_ABORT ON;', 'BEGIN TRY', '  BEGIN TRANSACTION;', '  DECLARE @job_id uniqueidentifier;',
    `  EXEC msdb.dbo.sp_add_job @job_name = ${msN(j.name.trim())}, @enabled = ${j.enabled === false ? 0 : 1}${j.description ? `, @description = ${msN(j.description)}` : ''}${j.category ? `, @category_name = ${msN(j.category)}` : ''}, @job_id = @job_id OUTPUT;`];
  j.steps.forEach((s, i) => {
    if (!String(s.command || '').trim()) throw new Error(`Step ${i + 1} has no command`);
    const last = i === j.steps.length - 1;
    L.push(`  EXEC msdb.dbo.sp_add_jobstep @job_id = @job_id, @step_name = ${msN(s.name || `Step ${i + 1}`)}, @subsystem = N'TSQL', @database_name = ${msN(s.database || 'master')}, @command = ${msN(s.command)}, @on_success_action = ${last || s.onSuccess === 'quit' ? 1 : 3}, @on_fail_action = ${s.onFail === 'next' && !last ? 3 : 2}${s.retries ? `, @retry_attempts = ${Number(s.retries) | 0}, @retry_interval = 1` : ''};`);
  });
  const sc = j.schedule || { kind: 'none' };
  if (sc.kind && sc.kind !== 'none') {
    const [hh, mm] = String(sc.time || '00:00').split(':').map((x) => Number(x) || 0);
    const time = hh * 10000 + mm * 100;
    const name = msN(sc.name || `${j.name.trim()} schedule`);
    let args;
    if (sc.kind === 'once') { const d = String(sc.date || '').replace(/-/g, ''); if (!/^\d{8}$/.test(d)) throw new Error('Give the date to run it on'); args = `@freq_type = 1, @active_start_date = ${d}, @active_start_time = ${time}`; }
    else if (sc.kind === 'daily') args = `@freq_type = 4, @freq_interval = 1, @active_start_time = ${time}`;
    else if (sc.kind === 'weekly') { const mask = (sc.days || []).reduce((m, d) => m | (1 << MS_DAYS.indexOf(d)), 0); if (!mask) throw new Error('Choose the days of the week'); args = `@freq_type = 8, @freq_interval = ${mask}, @freq_recurrence_factor = 1, @active_start_time = ${time}`; }
    else if (sc.kind === 'hours' || sc.kind === 'minutes') { const n = Math.max(1, Number(sc.every) || 1); args = `@freq_type = 4, @freq_interval = 1, @freq_subday_type = ${sc.kind === 'hours' ? 8 : 4}, @freq_subday_interval = ${n}, @active_start_time = ${time}`; }
    else if (sc.kind === 'startup') args = '@freq_type = 64';
    else throw new Error(`Unknown schedule: ${sc.kind}`);
    L.push(`  EXEC msdb.dbo.sp_add_jobschedule @job_id = @job_id, @name = ${name}, ${args};`);
  }
  L.push("  EXEC msdb.dbo.sp_add_jobserver @job_id = @job_id, @server_name = N'(local)';", '  COMMIT TRANSACTION;', 'END TRY', 'BEGIN CATCH', '  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;', '  THROW;', 'END CATCH');
  return L.join('\n');
}
// Script Job As CREATE: from what msdb says about a job
function msJobScriptFrom(job, steps, schedules) {
  const act = (n) => (Number(n) === 3 ? 'next' : 'quit');
  const head = `-- Job ${job.name} (scripted by Nova IDE)\n`;
  const j = { name: job.name, description: job.description, category: job.category && job.category !== '[Uncategorized (Local)]' ? job.category : '', enabled: job.enabled, steps: steps.map((s) => ({ name: s.step_name, database: s.database_name, command: s.command, onSuccess: act(s.on_success_action), onFail: Number(s.on_fail_action) === 3 ? 'next' : 'quit' })), schedule: { kind: 'none' } };
  let script = msJobScript(j);
  if (schedules.length) {
    const extra = schedules.map((s) => `  EXEC msdb.dbo.sp_add_jobschedule @job_id = @job_id, @name = ${msN(s.name)}, @enabled = ${Number(s.enabled) ? 1 : 0}, @freq_type = ${s.freq_type}, @freq_interval = ${s.freq_interval}, @freq_subday_type = ${s.freq_subday_type}, @freq_subday_interval = ${s.freq_subday_interval}, @freq_recurrence_factor = ${s.freq_recurrence_factor}, @active_start_date = ${s.active_start_date}, @active_start_time = ${s.active_start_time};`);
    script = script.replace("  EXEC msdb.dbo.sp_add_jobserver", `${extra.join('\n')}\n  EXEC msdb.dbo.sp_add_jobserver`);
  }
  return head + script;
}

// ---------------- Extended Events: SQL and parsing ----------------
const XE_MARK = '/*nova-xe*/';
const XE_ACTIONS = 'sqlserver.client_app_name, sqlserver.client_hostname, sqlserver.database_name, sqlserver.session_id, sqlserver.username';
const XE_TEMPLATES = {
  standard: { label: 'Standard (batches, RPCs, logins)', events: ['sql_batch_completed', 'rpc_completed', 'login', 'logout', 'attention'] },
  tsql: { label: 'T-SQL (statements)', events: ['sql_batch_starting', 'sql_statement_completed', 'sp_statement_completed', 'rpc_starting'] },
  errors: { label: 'Errors and attentions', events: ['error_reported', 'attention'] },
  deadlocks: { label: 'Deadlocks', events: ['xml_deadlock_report'] },
  slow: { label: 'Long queries (duration filter)', events: ['sql_batch_completed', 'rpc_completed'] }
};
const XE_HAS_DURATION = new Set(['sql_batch_completed', 'rpc_completed', 'sql_statement_completed', 'sp_statement_completed']);
function msXeCreateSql(name, template, f = {}) {
  const t = XE_TEMPLATES[template];
  if (!t) throw new Error(`Unknown template: ${template}`);
  const s = msBr(name);
  const events = t.events.map((ev) => {
    const w = [`NOT [sqlserver].[like_i_sql_unicode_string]([sqlserver].[sql_text], N'%${XE_MARK}%')`];
    if (ev === 'xml_deadlock_report') w.length = 0;
    if (f.database && ev !== 'xml_deadlock_report') w.push(`[sqlserver].[database_name] = ${msN(f.database)}`);
    if (f.login && ev !== 'xml_deadlock_report') w.push(`[sqlserver].[username] = ${msN(f.login)}`);
    if (f.app && ev !== 'xml_deadlock_report') w.push(`[sqlserver].[like_i_sql_unicode_string]([sqlserver].[client_app_name], ${msN(`%${f.app}%`)})`);
    const ms = Number(f.minDurationMs || (template === 'slow' ? 1000 : 0));
    if (ms > 0 && XE_HAS_DURATION.has(ev)) w.push(`[duration] >= ${Math.round(ms * 1000)}`);
    if (ev === 'error_reported') w.push('[severity] >= 11');
    // the profiler reads the ring buffer through a new connection every second: leave Nova's own logins out
    if (ev === 'login' || ev === 'logout') w.push("[sqlserver].[client_app_name] <> N'Nova IDE'");
    return `ADD EVENT sqlserver.${ev} (\n    ACTION (${XE_ACTIONS})${w.length ? `\n    WHERE (${w.join(' AND ')})` : ''})`;
  });
  return `${XE_MARK} IF EXISTS (SELECT 1 FROM sys.server_event_sessions WHERE name = ${msN(name)}) DROP EVENT SESSION ${s} ON SERVER;
CREATE EVENT SESSION ${s} ON SERVER
${events.join(',\n')}
ADD TARGET package0.ring_buffer (SET max_events_limit = 5000, max_memory = 8192)
WITH (MAX_DISPATCH_LATENCY = 1 SECONDS, EVENT_RETENTION_MODE = ALLOW_SINGLE_EVENT_LOSS, STARTUP_STATE = OFF);
ALTER EVENT SESSION ${s} ON SERVER STATE = START;`;
}
const msXeReadSql = (name) => `${XE_MARK} SELECT CAST(t.target_data AS nvarchar(max)) AS target_data FROM sys.dm_xe_session_targets t JOIN sys.dm_xe_sessions s ON s.address = t.event_session_address WHERE s.name = ${msN(name)} AND t.target_name = N'ring_buffer'`;
const msXeStateSql = (name, on) => `${XE_MARK} ALTER EVENT SESSION ${msBr(name)} ON SERVER STATE = ${on ? 'START' : 'STOP'}`;
const msXeDropSql = (name) => `${XE_MARK} IF EXISTS (SELECT 1 FROM sys.dm_xe_sessions WHERE name = ${msN(name)}) ALTER EVENT SESSION ${msBr(name)} ON SERVER STATE = STOP; IF EXISTS (SELECT 1 FROM sys.server_event_sessions WHERE name = ${msN(name)}) DROP EVENT SESSION ${msBr(name)} ON SERVER`;
const MS_XE_SESSIONS_SQL = `${XE_MARK} SELECT s.name, CASE WHEN r.name IS NULL THEN 0 ELSE 1 END AS running, s.startup_state,
  (SELECT COUNT(*) FROM sys.server_event_session_events e WHERE e.event_session_id = s.event_session_id) AS events,
  ISNULL(STUFF((SELECT N', ' + t.name FROM sys.server_event_session_targets t WHERE t.event_session_id = s.event_session_id FOR XML PATH(N'')), 1, 2, N''), N'') AS targets
FROM sys.server_event_sessions s LEFT JOIN sys.dm_xe_sessions r ON r.name = s.name ORDER BY s.name`;
const xeDecode = (s) => String(s).replace(/&#x([0-9a-f]+);/gi, (_, x) => String.fromCodePoint(parseInt(x, 16))).replace(/&#(\d+);/g, (_, x) => String.fromCodePoint(+x)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
// the ring_buffer target's XML → events {name, timestamp, fields}
function msXeParse(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<event\b([^>]*)>([\s\S]*?)<\/event>/g)) {
    const attr = (n) => { const x = m[1].match(new RegExp(`\\b${n}="([^"]*)"`)); return x ? xeDecode(x[1]) : ''; };
    const fields = {};
    for (const d of m[2].matchAll(/<(data|action)\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/g)) {
      const text = d[3].match(/<text>([\s\S]*?)<\/text>/);
      const val = d[3].match(/<value>([\s\S]*?)<\/value>/);
      const v = text && text[1] ? text[1] : val ? val[1] : '';
      fields[d[2]] = d[2] === 'xml_report' ? v : xeDecode(v);
    }
    out.push({ name: attr('name'), timestamp: attr('timestamp'), fields });
  }
  return out;
}
function msXeRow(e) {
  const f = e.fields;
  const num = (k) => (f[k] === undefined || f[k] === '' ? null : Number(f[k]));
  const us = (k) => { const v = num(k); return v == null ? null : Math.round(v / 100) / 10; };
  let text = f.batch_text || f.statement || f.message || f.sql_text || '';
  if (e.name === 'rpc_completed' || e.name === 'rpc_starting') text = f.statement || (f.object_name ? `EXEC ${f.object_name}` : text);
  if (e.name === 'xml_deadlock_report') text = 'Deadlock graph (xml_report)';
  if (e.name === 'login' || e.name === 'logout') text = text || `${e.name} ${f.username || ''}`.trim();
  if (e.name === 'error_reported') text = `Msg ${f.error_number || ''}, Level ${f.severity || ''}: ${f.message || ''}`;
  return {
    event: e.name, time: e.timestamp ? e.timestamp.replace('T', ' ').replace(/Z$/, '') : '', duration: us('duration'), cpu: us('cpu_time'), reads: num('logical_reads'), writes: num('writes'), rows: num('row_count'),
    database: f.database_name || '', app: f.client_app_name || '', login: f.username || '', host: f.client_hostname || '', spid: num('session_id'), text, raw: f.xml_report || '',
    key: `${e.timestamp}|${f.session_id || ''}|${e.name}|${f.duration || ''}|${text.slice(0, 200)}`
  };
}

// ---------------- SQL Server Agent: the window ----------------
async function mstQ(conn, sql, limit = 5000) {
  const r = await api.db.query(conn, sql, limit);
  if (r.error) throw new Error(r.error);
  return r;
}
const mstRows = (set) => (set ? set.rows.map((r) => Object.fromEntries(set.columns.map((c, i) => [c, r[i]]))) : []);
function mstTable(cols, rows, extra, onRow) {
  const t = h('table', { class: 'var-table pgt-tbl mst-tbl' }, h('thead', {}, h('tr', {}, ...cols.map(([, l]) => h('th', {}, l)), ...(extra ? [h('th', {}, '')] : []))));
  const tb = h('tbody');
  for (const r of rows) {
    const tr = h('tr', { 'data-name': r.name || r.step_name || '', class: r.cls || '' }, ...cols.map(([k]) => h('td', { class: `c-${k}`, title: typeof r[k] === 'string' && r[k].length > 60 ? r[k] : '' }, r[k] == null ? '' : typeof r[k] === 'boolean' ? (r[k] ? '✓' : '') : String(r[k]).replace(/\s+/g, ' ').slice(0, 200))), ...(extra ? [h('td', { class: 'pgt-acts' }, ...extra(r))] : []));
    if (onRow) tr.onclick = (e) => { if (!e.target.closest('button')) onRow(r, tr); };
    tb.appendChild(tr);
  }
  t.appendChild(tb);
  return t;
}
function mstAgent(opts = {}) {
  const conn = DBX.current;
  if (!mstIsMs(conn)) { status('Choose a SQL Server connection first'); return null; }
  const svc = h('span', { id: 'mstAgentSvc', class: 'mst-svc' }, 'SQL Server Agent: …');
  const msg = h('span', { class: 'dlg-desc', id: 'mstJobsMsg' });
  const auto = h('input', { type: 'checkbox', id: 'mstAuto', checked: !!opts.monitor });
  const list = h('div', { class: 'mst-jobs', id: 'mstJobs' });
  const detail = h('div', { class: 'mst-detail', id: 'mstDetail' }, h('div', { class: 'dlg-desc' }, 'Pick a job for its steps, schedules and history.'));
  let jobs = [], sel = null, tab = 'history';
  const act = async (j, what, extra) => {
    if (what === 'delete' && !confirm(`Delete the job "${j.name}"? Its history goes too.`)) return;
    try { await mstQ(conn, msJobAction(j.id, what, extra)); status({ start: `Job "${j.name}" started`, stop: `Job "${j.name}" stopped`, enable: `Job "${j.name}" enabled`, disable: `Job "${j.name}" disabled`, delete: `Job "${j.name}" deleted` }[what]); }
    catch (e) { msg.textContent = e.message; return; }
    if (what === 'delete' && sel === j.id) sel = null;
    setTimeout(draw, 300);
  };
  const showDetail = async () => {
    const j = jobs.find((x) => x.id === sel);
    detail.innerHTML = '';
    if (!j) { detail.appendChild(h('div', { class: 'dlg-desc' }, 'Pick a job for its steps, schedules and history.')); return; }
    const tabs = h('div', { class: 'hc-tabs mst-tabs' });
    for (const [k, l] of [['history', 'History'], ['steps', `Steps (${j.steps})`], ['schedules', 'Schedules']]) { const b = h('button', { 'data-tab': k, class: tab === k ? 'active' : '' }, l); b.onclick = () => { tab = k; showDetail(); }; tabs.appendChild(b); }
    const body = h('div', { class: 'mst-dbody', id: 'mstDBody' }, h('div', { class: 'dlg-desc' }, 'Loading…'));
    detail.append(h('div', { class: 'mst-dhead' }, h('b', {}, j.name), j.description ? h('span', { class: 'dlg-desc' }, ` — ${j.description}`) : ''), tabs, body);
    try {
      if (tab === 'history') {
        const rows = mstRows((await mstQ(conn, msHistorySql(j.id))).results[0]).map((r) => ({ ...r, when: msAgentTime(r.run_date, r.run_time), outcome: MS_RUN_STATUS[r.run_status] || r.run_status, took: msAgentDuration(r.run_duration), step: r.step_id === 0 ? '(Job outcome)' : `${r.step_id}. ${r.step_name}`, cls: r.step_id === 0 ? `mst-job-${String(MS_RUN_STATUS[r.run_status] || '').toLowerCase()}` : 'mst-step' }));
        body.innerHTML = '';
        body.appendChild(rows.length ? mstTable([['when', 'Date'], ['step', 'Step'], ['outcome', 'Outcome'], ['took', 'Duration'], ['message', 'Message']], rows) : h('div', { class: 'dlg-desc' }, 'No history yet.'));
      } else if (tab === 'steps') {
        const rows = mstRows((await mstQ(conn, msStepsSql(j.id))).results[0]).map((r) => ({ ...r, ok: { 1: 'Quit (success)', 2: 'Quit (failure)', 3: 'Next step', 4: 'Go to step' }[r.on_success_action] || r.on_success_action, fail: { 1: 'Quit (success)', 2: 'Quit (failure)', 3: 'Next step', 4: 'Go to step' }[r.on_fail_action] || r.on_fail_action }));
        body.innerHTML = '';
        body.appendChild(mstTable([['step_id', '#'], ['step_name', 'Step'], ['subsystem', 'Type'], ['database_name', 'Database'], ['command', 'Command'], ['ok', 'On success'], ['fail', 'On failure']], rows, (r) => { const b = h('button', { title: 'Start the job at this step' }, '▶ From here'); b.onclick = () => act(j, 'start', r.step_name); const o = h('button', { title: 'Open the command in a query window' }, 'Open'); o.onclick = () => dbxNewQuery(r.command, `${j.name}_${r.step_name}`.replace(/[^\w]+/g, '_')); return [b, o]; }));
      } else {
        const rows = mstRows((await mstQ(conn, msSchedulesSql(j.id))).results[0]).map((r) => ({ ...r, when: msScheduleText(r), next: msAgentTime(r.next_run_date, r.next_run_time) }));
        body.innerHTML = '';
        body.appendChild(rows.length ? mstTable([['name', 'Schedule'], ['enabled', 'Enabled'], ['when', 'When'], ['next', 'Next run']], rows.map((r) => ({ ...r, enabled: !!Number(r.enabled) }))) : h('div', { class: 'dlg-desc' }, 'No schedule: the job runs when started.'));
      }
    } catch (e) { body.innerHTML = ''; body.appendChild(h('div', { class: 'np-err' }, e.message)); }
  };
  const draw = async () => {
    if (!document.body.contains(list)) { clearInterval(MST.jobsTimer); return; }
    try {
      const s = await api.db.query(conn, MS_AGENT_SQL, 1);
      const st = !s.error && s.results[0] && s.results[0].rows[0] ? String(s.results[0].rows[0][0]) : null;
      svc.textContent = `SQL Server Agent: ${st || (s.error ? 'unknown (no VIEW SERVER STATE permission?)' : 'not installed (SQL Server Express has no Agent)')}`;
      svc.className = `mst-svc ${st === 'Running' ? 'on' : 'off'}`;
      const r = await mstQ(conn, MS_JOBS_SQL);
      const set = r.results[0] || { columns: [], rows: [] };
      jobs = set.rows.map((row) => msJobRow(set.columns, row));
    } catch (e) { msg.textContent = /msdb|sysjobs/i.test(e.message) ? `${e.message} (the jobs are in msdb: this login needs SQLAgentReaderRole there)` : e.message; return; }
    msg.textContent = `${jobs.length} job${jobs.length === 1 ? '' : 's'}, ${jobs.filter((j) => j.running).length} running · ${new Date().toLocaleTimeString()}`;
    list.innerHTML = '';
    const rows = jobs.map((j) => ({ ...j, state: j.running ? '⏵ Running' : 'Idle', cls: `${j.running ? 'mst-running' : ''}${!j.enabled ? ' mst-disabled' : ''}${j.outcome === 'Failed' ? ' mst-failed' : ''}${j.id === sel ? ' sel' : ''}` }));
    list.appendChild(jobs.length ? mstTable([['name', 'Name'], ['enabled', 'Enabled'], ['state', 'Status'], ['outcome', 'Last outcome'], ['lastRun', 'Last run'], ['duration', 'Duration'], ['nextRun', 'Next run'], ['category', 'Category']], rows, (j) => {
      const go = h('button', { class: 'mst-start', title: 'Start Job' }, '▶'); go.disabled = j.running; go.onclick = () => act(j, 'start');
      const stop = h('button', { class: 'mst-stop', title: 'Stop Job' }, '■'); stop.disabled = !j.running; stop.onclick = () => act(j, 'stop');
      const en = h('button', { class: 'mst-enable', title: j.enabled ? 'Disable' : 'Enable' }, j.enabled ? 'Disable' : 'Enable'); en.onclick = () => act(j, j.enabled ? 'disable' : 'enable');
      const sc = h('button', { class: 'mst-script', title: 'Script Job As CREATE To a New Query Window' }, 'Script'); sc.onclick = () => mstScriptJob(conn, j);
      const del = h('button', { class: 'mst-delete', title: 'Delete' }, '🗑'); del.onclick = () => act(j, 'delete');
      return [go, stop, en, sc, del];
    }, (j, tr) => { sel = j.id; $$('#mstJobs tr.sel').forEach((x) => x.classList.remove('sel')); tr.classList.add('sel'); showDetail(); }) : h('div', { class: 'dlg-desc' }, 'No jobs. New Job... makes one.'));
    if (sel && jobs.some((j) => j.id === sel)) showDetail(); else if (sel) { sel = null; showDetail(); }
    // a job running: follow it to the end even without auto-refresh
    clearTimeout(MST.followTimer);
    if (!auto.checked && jobs.some((j) => j.running)) MST.followTimer = setTimeout(draw, 1500);
  };
  clearInterval(MST.jobsTimer);
  MST.jobsTimer = setInterval(() => { if (auto.checked) draw(); }, 3000);
  setTimeout(draw, 0); // once the window is on the page
  return makeDialog({ title: `${opts.monitor ? 'Job Activity Monitor' : 'SQL Server Agent'} — ${dbxLabel(conn)}`, cls: 'dlg-wide pgt-dlg mst-dlg', body: h('div', {}, h('div', { class: 'and-row' }, svc, h('label', {}, auto, ' Refresh every 3 s'), msg), list, detail),
    buttons: [{ label: '+ New Job...', id: 'mstNewJob', onClick: () => mstNewJob(conn, () => draw()) }, { label: '⟳ Refresh', id: 'mstRefresh', onClick: () => draw() }, 'spacer', { label: 'Close', primary: true, onClick: (close) => { clearInterval(MST.jobsTimer); close(); } }] });
}
async function mstScriptJob(conn, j) {
  try {
    const steps = mstRows((await mstQ(conn, msStepsSql(j.id))).results[0]);
    const scheds = mstRows((await mstQ(conn, msSchedulesSql(j.id))).results[0]);
    dbxNewQuery(msJobScriptFrom(j, steps, scheds), `job_${j.name}`.replace(/[^\w]+/g, '_'));
  } catch (e) { status(e.message); }
}
function mstNewJob(conn = DBX.current, after) {
  if (!mstIsMs(conn)) { status('Choose a SQL Server connection first'); return null; }
  const name = h('input', { id: 'mstJobName', class: 'dlg-input', placeholder: 'Nightly cleanup' });
  const desc = h('input', { id: 'mstJobDesc', class: 'dlg-input', placeholder: 'Description (optional)' });
  const enabled = h('input', { type: 'checkbox', id: 'mstJobEnabled', checked: true });
  const steps = h('div', { id: 'mstJobSteps', class: 'mst-steps' });
  const dbs = (DBX.databases || []).length ? DBX.databases : [mstDb(conn)];
  const addStep = (s = {}) => {
    const n = steps.children.length + 1;
    const row = h('div', { class: 'mst-steprow' },
      h('div', { class: 'and-row' }, h('b', {}, `Step ${n}`), h('input', { class: 'dlg-input mst-sname', placeholder: `Step ${n}`, value: s.name || '' }),
        h('label', {}, 'Database ', h('input', { class: 'dlg-input mst-sdb', list: 'mstDbList', value: s.database || mstDb(conn) })),
        h('label', {}, 'On failure ', h('select', { class: 'mst-sfail' }, h('option', { value: 'quit' }, 'Quit the job (failure)'), h('option', { value: 'next' }, 'Go to the next step')))),
      h('textarea', { class: 'dlg-input mst-scmd', rows: 3, placeholder: 'T-SQL: EXEC dbo.usp_cleanup; …', spellcheck: false }, s.command || ''));
    const rm = h('button', { class: 'mst-srm', title: 'Remove this step' }, '✕');
    rm.onclick = () => { row.remove(); [...steps.children].forEach((r, i) => { r.querySelector('b').textContent = `Step ${i + 1}`; }); };
    row.querySelector('.and-row').appendChild(rm);
    steps.appendChild(row);
  };
  addStep();
  const add = h('button', { id: 'mstAddStep' }, '+ Step');
  add.onclick = () => addStep();
  const kind = h('select', { id: 'mstSchedKind' }, ...[['none', 'No schedule (start it by hand)'], ['once', 'Once'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['hours', 'Every n hours'], ['minutes', 'Every n minutes'], ['startup', 'When SQL Server Agent starts']].map(([v, l]) => h('option', { value: v }, l)));
  const time = h('input', { type: 'time', id: 'mstSchedTime', value: '02:00' });
  const date = h('input', { type: 'date', id: 'mstSchedDate' });
  const every = h('input', { type: 'number', id: 'mstSchedEvery', min: 1, value: 1, style: 'width:60px' });
  const days = h('span', { id: 'mstSchedDays' }, ...MS_DAYS.map((d) => h('label', {}, h('input', { type: 'checkbox', value: d, checked: d === 'Mon' }), d)));
  const sync = () => { const k = kind.value; time.classList.toggle('hidden', ['none', 'startup'].includes(k)); date.classList.toggle('hidden', k !== 'once'); every.classList.toggle('hidden', !['hours', 'minutes'].includes(k)); days.classList.toggle('hidden', k !== 'weekly'); };
  kind.onchange = sync; sync();
  const err = h('div', { class: 'np-err hidden', id: 'mstJobErr' });
  const model = () => ({
    name: name.value, description: desc.value.trim(), enabled: enabled.checked,
    steps: [...steps.children].map((r, i) => ({ name: r.querySelector('.mst-sname').value.trim() || `Step ${i + 1}`, database: r.querySelector('.mst-sdb').value.trim() || 'master', command: r.querySelector('.mst-scmd').value, onFail: r.querySelector('.mst-sfail').value })),
    schedule: { kind: kind.value, time: time.value, date: date.value, every: every.value, days: [...days.querySelectorAll('input:checked')].map((x) => x.value) }
  });
  const script = () => { try { err.classList.add('hidden'); return msJobScript(model()); } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); return null; } };
  return makeDialog({ title: `New Job — ${dbxLabel(conn)}`, cls: 'dlg-wide mst-newjob', body: h('div', {},
    h('datalist', { id: 'mstDbList' }, ...dbs.map((d) => h('option', { value: d }))),
    h('div', { class: 'and-row' }, h('label', {}, 'Name ', name), h('label', {}, enabled, ' Enabled')), desc,
    h('div', { class: 'mst-sec' }, h('b', {}, 'Steps'), ' ', add), steps,
    h('div', { class: 'mst-sec' }, h('b', {}, 'Schedule')), h('div', { class: 'and-row' }, kind, date, time, every, days), err),
  buttons: [{ label: 'Script', id: 'mstJobScript', onClick: (close) => { const s = script(); if (s) { close(); dbxNewQuery(s, `new_job_${name.value}`.replace(/[^\w]+/g, '_')); } } }, 'spacer',
    { label: 'Create', primary: true, id: 'mstJobCreate', onClick: async (close) => { const s = script(); if (!s) return; try { await mstQ(conn, s); close(); status(`Job "${name.value.trim()}" created`); if (after) after(); } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); } } },
    { label: 'Cancel', onClick: (close) => close() }] });
}

// ---------------- XEvent Profiler ----------------
const XE_COLS = [['event', 'Event'], ['time', 'Time (UTC)'], ['duration', 'Duration ms'], ['cpu', 'CPU ms'], ['reads', 'Reads'], ['writes', 'Writes'], ['rows', 'Rows'], ['database', 'Database'], ['login', 'Login'], ['app', 'Application'], ['spid', 'SPID'], ['text', 'Text']];
function mstProfiler(template = 'standard', watch = null) {
  const conn = DBX.current;
  if (!mstIsMs(conn)) { status('Choose a SQL Server connection first'); return null; }
  const own = !watch; // a session of ours (dropped when the window closes) or one of the server's we only watch
  const tpl = h('select', { id: 'xeTemplate' }, ...Object.entries(XE_TEMPLATES).map(([k, t]) => h('option', { value: k, selected: k === template }, t.label)));
  const fdb = h('input', { id: 'xeDb', class: 'dlg-input', placeholder: 'database', list: 'xeDbList', style: 'width:120px' });
  const flog = h('input', { id: 'xeLogin', class: 'dlg-input', placeholder: 'login', style: 'width:100px' });
  const fapp = h('input', { id: 'xeApp', class: 'dlg-input', placeholder: 'application contains', style: 'width:140px' });
  const fms = h('input', { id: 'xeMinMs', type: 'number', min: 0, placeholder: 'min ms', style: 'width:70px' });
  const find = h('input', { id: 'xeFind', class: 'dlg-input', placeholder: 'Find in the rows…', style: 'width:180px' });
  const startB = h('button', { id: 'xeStart', class: 'primary' }, '▶ Start');
  const pauseB = h('button', { id: 'xePause', disabled: true }, '⏸ Pause');
  const stopB = h('button', { id: 'xeStop', disabled: true }, '■ Stop');
  const clearB = h('button', { id: 'xeClear' }, 'Clear');
  const msg = h('span', { class: 'dlg-desc', id: 'xeMsg' });
  const grid = h('div', { class: 'xe-grid', id: 'xeGrid' });
  const text = h('pre', { class: 'xe-text', id: 'xeText' });
  const toQ = h('button', { id: 'xeToQuery', disabled: true }, 'Open in Query Window');
  const name = watch || `nova_profiler_${Math.random().toString(36).slice(2, 8)}`;
  const st = { rows: [], seen: new Set(), running: false, paused: false, sel: null, polling: false };
  const fmt = (v) => (v == null ? '' : String(v));
  const draw = () => {
    const q = find.value.trim().toLowerCase();
    const rows = q ? st.rows.filter((r) => XE_COLS.some(([k]) => fmt(r[k]).toLowerCase().includes(q))) : st.rows;
    grid.innerHTML = '';
    const t = h('table', { class: 'var-table xe-tbl' }, h('thead', {}, h('tr', {}, ...XE_COLS.map(([, l]) => h('th', {}, l)))));
    const tb = h('tbody');
    for (const r of rows.slice(-2000)) {
      const tr = h('tr', { class: `xe-${r.event}${r === st.sel ? ' sel' : ''}` }, ...XE_COLS.map(([k]) => h('td', { class: `c-${k}` }, fmt(r[k]).replace(/\s+/g, ' ').slice(0, 200))));
      tr.onclick = () => { st.sel = r; $$('#xeGrid tr.sel').forEach((x) => x.classList.remove('sel')); tr.classList.add('sel'); text.textContent = r.raw || r.text; toQ.disabled = !r.text || r.event === 'xml_deadlock_report' || r.event === 'login' || r.event === 'logout'; };
      tb.appendChild(tr);
    }
    t.appendChild(tb);
    grid.appendChild(t);
    msg.textContent = `${st.running ? (st.paused ? '⏸ paused' : '● live') : 'stopped'} · ${st.rows.length} event${st.rows.length === 1 ? '' : 's'}${q ? ` (${rows.length} shown)` : ''} · session ${name}`;
    if (!st.paused) grid.scrollTop = grid.scrollHeight;
  };
  const poll = async () => {
    if (!document.body.contains(grid)) { clearInterval(MST.xeTimer); if (own && st.running) api.db.query(conn, msXeDropSql(name), 1); return; }
    if (!st.running || st.paused || st.polling) return;
    st.polling = true;
    try {
      const r = await api.db.query(conn, msXeReadSql(name), 1);
      if (r.error) { msg.textContent = r.error; return; }
      const xml = r.results[0] && r.results[0].rows[0] ? r.results[0].rows[0][0] : '';
      if (!xml && !r.results[0].rows.length) { msg.textContent = `The session ${name} is not running (or has no ring_buffer target)`; return; }
      let added = 0;
      for (const e of msXeParse(xml)) { const row = msXeRow(e); if (st.seen.has(row.key)) continue; st.seen.add(row.key); st.rows.push(row); added++; }
      if (added) draw(); else msg.textContent = msg.textContent.replace(/· \d+ events?/, `· ${st.rows.length} event${st.rows.length === 1 ? '' : 's'}`);
    } finally { st.polling = false; }
  };
  const setButtons = () => { startB.disabled = st.running; pauseB.disabled = !st.running; stopB.disabled = !st.running; pauseB.textContent = st.paused ? '⏵ Resume' : '⏸ Pause'; for (const x of [tpl, fdb, flog, fapp, fms]) x.disabled = st.running || !own; };
  startB.onclick = async () => {
    msg.textContent = 'Starting…';
    const r = own ? await api.db.query(conn, msXeCreateSql(name, tpl.value, { database: fdb.value.trim(), login: flog.value.trim(), app: fapp.value.trim(), minDurationMs: Number(fms.value) || 0 }), 1)
      : await api.db.query(conn, `${XE_MARK} IF NOT EXISTS (SELECT 1 FROM sys.dm_xe_sessions WHERE name = ${msN(name)}) ALTER EVENT SESSION ${msBr(name)} ON SERVER STATE = START`, 1);
    if (r.error) { msg.textContent = /permission|ALTER ANY EVENT SESSION/i.test(r.error) ? `${r.error} (the profiler needs ALTER ANY EVENT SESSION; on SQL Server 2022: ALTER ANY EVENT SESSION, or the server role ##MS_ServerStateManager##)` : r.error; return; }
    st.running = true; st.paused = false; setButtons(); draw(); poll();
  };
  pauseB.onclick = () => { st.paused = !st.paused; setButtons(); draw(); if (!st.paused) poll(); };
  stopB.onclick = async () => { await poll(); st.running = false; setButtons(); await api.db.query(conn, own ? msXeDropSql(name) : msXeStateSql(name, false), 1); draw(); };
  clearB.onclick = () => { st.rows = []; st.sel = null; text.textContent = ''; draw(); };
  find.oninput = draw;
  toQ.onclick = () => { if (st.sel) dbxNewQuery(st.sel.text, `xe_${st.sel.event}`); };
  clearInterval(MST.xeTimer);
  MST.xeTimer = setInterval(poll, 1000);
  setButtons();
  draw();
  const csv = () => { const esc = (v) => { const s = fmt(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; return [XE_COLS.map(([, l]) => l).join(','), ...st.rows.map((r) => XE_COLS.map(([k]) => esc(r[k])).join(','))].join('\n'); };
  const d = makeDialog({ title: `${own ? 'XEvent Profiler' : `Watch Live Data: ${watch}`} — ${dbxLabel(conn)}`, cls: 'dlg-wide xe-dlg', body: h('div', {},
    h('datalist', { id: 'xeDbList' }, ...(DBX.databases || []).map((x) => h('option', { value: x }))),
    own ? h('div', { class: 'and-row' }, tpl, fdb, flog, fapp, fms) : '',
    h('div', { class: 'and-row' }, startB, pauseB, stopB, clearB, find, msg), grid, h('div', { class: 'and-row' }, toQ), text),
  buttons: [{ label: 'Export CSV', id: 'xeExport', onClick: async () => { const p = await api.saveAsDialog(`${state.root ? state.root + sep() : ''}${name}.csv`); if (p) { const r = await api.writeFile(p, csv()); status(r && r.error ? r.error : `Saved ${p}`); } } }, 'spacer',
    { label: 'Close', primary: true, id: 'xeClose', onClick: async (close) => { clearInterval(MST.xeTimer); if (own && st.running) await api.db.query(conn, msXeDropSql(name), 1); close(); } }] });
  if (watch) startB.onclick();
  return d;
}
function mstXeSessions() {
  const conn = DBX.current;
  if (!mstIsMs(conn)) { status('Choose a SQL Server connection first'); return null; }
  const body = h('div', { id: 'xeSessions' });
  const msg = h('span', { class: 'dlg-desc', id: 'xeSessMsg' });
  const draw = async () => {
    const r = await api.db.query(conn, MS_XE_SESSIONS_SQL, 1000);
    if (r.error) { msg.textContent = r.error; return; }
    const rows = mstRows(r.results[0]).map((s) => ({ ...s, state: Number(s.running) ? '● Running' : 'Stopped', cls: Number(s.running) ? 'mst-running' : '' }));
    msg.textContent = `${rows.length} sessions, ${rows.filter((s) => Number(s.running)).length} running`;
    body.innerHTML = '';
    const run = async (sql) => { const x = await api.db.query(conn, sql, 1); if (x.error) msg.textContent = x.error; draw(); };
    body.appendChild(mstTable([['name', 'Session'], ['state', 'State'], ['events', 'Events'], ['targets', 'Targets']], rows, (s) => {
      const on = !!Number(s.running);
      const t = h('button', { class: 'xe-toggle' }, on ? '■ Stop' : '▶ Start'); t.onclick = () => run(msXeStateSql(s.name, !on));
      const w = h('button', { class: 'xe-watch', title: 'Watch Live Data (ring_buffer target)' }, 'Watch'); w.disabled = !/ring_buffer/.test(s.targets); w.onclick = () => mstProfiler('standard', s.name);
      const del = h('button', { class: 'xe-drop' }, '🗑'); del.onclick = () => { if (confirm(`Drop the event session ${s.name}?`)) run(msXeDropSql(s.name)); };
      return [t, w, del];
    }));
  };
  draw();
  return makeDialog({ title: `Extended Events Sessions — ${dbxLabel(conn)}`, cls: 'dlg-wide pgt-dlg mst-dlg', body: h('div', {}, h('div', { class: 'and-row' }, msg), body),
    buttons: [{ label: '+ New Session (XEvent Profiler)...', onClick: (close) => { close(); mstProfiler(); } }, { label: '⟳ Refresh', id: 'xeSessRefresh', onClick: () => draw() }, 'spacer', { label: 'Close', primary: true, onClick: (close) => close() }] });
}

// ---------------- the 🗄 menu ----------------
function mstButtons() {
  if (!$('#dbxMsMenu')) {
    const b = h('button', { id: 'dbxMsMenu', title: 'SQL Server: Agent jobs, XEvent Profiler, Extended Events' }, '🗄 ▾');
    $('#dbxRefresh').after(b);
    b.onclick = (e) => {
      const r = b.getBoundingClientRect();
      popup(r.left, r.bottom, [
        { label: 'SQL Server Agent (Jobs)...', run: () => mstAgent() },
        { label: 'Job Activity Monitor', run: () => mstAgent({ monitor: true }) },
        { label: 'New Job...', run: () => mstNewJob() },
        '-',
        { label: 'XEvent Profiler: Standard...', run: () => mstProfiler('standard') },
        { label: 'XEvent Profiler: T-SQL...', run: () => mstProfiler('tsql') },
        { label: 'Extended Events Sessions...', run: () => mstXeSessions() }
      ]);
      e.stopPropagation();
    };
  }
  $('#dbxMsMenu').classList.toggle('hidden', !mstIsMs());
}
if (typeof dbxLoad === 'function') {
  const mstLoadBase = dbxLoad;
  dbxLoad = async function (...a) { const r = await mstLoadBase.apply(this, a); mstButtons(); return r; }; // eslint-disable-line no-func-assign
}
if (typeof bus !== 'undefined') bus.on('ready', () => mstButtons());
if (typeof commands !== 'undefined') Object.assign(commands, { msAgentJobs: () => mstAgent(), msJobActivity: () => mstAgent({ monitor: true }), msNewJob: () => mstNewJob(), msXeProfiler: () => mstProfiler('standard'), msXeSessions: () => mstXeSessions() });
