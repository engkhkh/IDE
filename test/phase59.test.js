// Phase 59: SQL Server Agent jobs and the XEvent Profiler — msdb dates / durations / schedules, job rows, the new job
// script (steps, schedules, one transaction), Script Job As CREATE, the Extended Events session SQL per template and
// filters, the ring_buffer XML parsed into rows; then the SQL Nova sends, run through main/dbserver against the
// stand-in of test/mssql-standin.js (no SQL Server can run here): create, list, start, history, stop, enable, delete;
// a profiler session that sees the queries and not its own polling.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ctx = { console };
vm.createContext(ctx);
vm.runInContext(`${fs.readFileSync(path.join(__dirname, '..', 'renderer', 'mstools.js'), 'utf8')}\nthis.L = { msAgentTime, msAgentDuration, msScheduleText, msJobRow, msJobScript, msJobScriptFrom, msJobAction, msXeCreateSql, msXeReadSql, msXeDropSql, msXeParse, msXeRow, MS_JOBS_SQL, msStepsSql, msSchedulesSql, msHistorySql, MS_XE_SESSIONS_SQL, MS_AGENT_SQL };`, ctx);
const L = ctx.L;
const J = (x) => JSON.parse(JSON.stringify(x));

test('msdb dates, durations, schedules, job rows', () => {
  assert.strictEqual(L.msAgentTime(20261227, 93005), '2026-12-27 09:30:05');
  assert.strictEqual(L.msAgentTime(20261227, 5), '2026-12-27 00:00:05');
  assert.strictEqual(L.msAgentTime(0, 0), '');
  assert.strictEqual(L.msAgentDuration(10203), '1:02:03');
  assert.strictEqual(L.msAgentDuration(125), '1:25');
  assert.strictEqual(L.msAgentDuration(null), '');
  assert.strictEqual(L.msScheduleText({ freq_type: 4, freq_interval: 1, freq_subday_type: 1, active_start_time: 20000 }), 'Daily at 02:00');
  assert.strictEqual(L.msScheduleText({ freq_type: 8, freq_interval: 2 | 8 | 32, freq_recurrence_factor: 1, freq_subday_type: 1, active_start_time: 233000 }), 'Weekly on Mon, Wed, Fri at 23:30');
  assert.strictEqual(L.msScheduleText({ freq_type: 4, freq_interval: 1, freq_subday_type: 4, freq_subday_interval: 15, active_start_time: 0 }), 'Daily, every 15 minutes from 00:00');
  assert.strictEqual(L.msScheduleText({ freq_type: 1, active_start_date: 20270105, active_start_time: 64500 }), 'Once on 2027-01-05 06:45');
  assert.strictEqual(L.msScheduleText({ freq_type: 64 }), 'When SQL Server Agent starts');
  const cols = ['job_id', 'name', 'enabled', 'category', 'owner', 'description', 'run_status', 'run_date', 'run_time', 'run_duration', 'running', 'next_run', 'steps'];
  assert.deepStrictEqual(J(L.msJobRow(cols, ['6F9619FF-8B86-D011-B42D-00C04FC964FF', 'Backup', 1, 'Database Maintenance', 'sa', '', 0, 20261226, 230000, 312, 0, 20261227230000, 2])),
    { id: '6F9619FF-8B86-D011-B42D-00C04FC964FF', name: 'Backup', enabled: true, category: 'Database Maintenance', owner: 'sa', description: '', steps: 2, running: false, lastRun: '2026-12-26 23:00:00', outcome: 'Failed', duration: '3:12', nextRun: '2026-12-27 23:00:00' });
  assert.strictEqual(L.msJobRow(cols, ['6F9619FF-8B86-D011-B42D-00C04FC964FF', 'X', 0, '', '', '', null, null, null, null, 1, null, 1]).outcome, 'Never run');
  assert.throws(() => L.msJobAction("x'; DROP TABLE t; --", 'start'), /Not a job id/);
  assert.strictEqual(L.msJobAction('6F9619FF-8B86-D011-B42D-00C04FC964FF', 'start', "it's"), "EXEC msdb.dbo.sp_start_job @job_id = '6F9619FF-8B86-D011-B42D-00C04FC964FF', @step_name = N'it''s'");
});

test('the new job script: steps, schedules, one transaction; Script Job As CREATE', () => {
  const s = L.msJobScript({ name: "Nightly O'Brien", description: 'Clean up', steps: [{ name: 'Purge', database: 'Shop', command: "DELETE FROM dbo.Log WHERE At < DATEADD(day, -30, GETDATE()) AND Who = 'x';", onFail: 'next' }, { name: 'Stats', database: 'Shop', command: 'EXEC sp_updatestats;' }], schedule: { kind: 'weekly', time: '23:30', days: ['Mon', 'Fri'] } });
  assert.strictEqual(s, [
    'SET XACT_ABORT ON;', 'BEGIN TRY', '  BEGIN TRANSACTION;', '  DECLARE @job_id uniqueidentifier;',
    "  EXEC msdb.dbo.sp_add_job @job_name = N'Nightly O''Brien', @enabled = 1, @description = N'Clean up', @job_id = @job_id OUTPUT;",
    "  EXEC msdb.dbo.sp_add_jobstep @job_id = @job_id, @step_name = N'Purge', @subsystem = N'TSQL', @database_name = N'Shop', @command = N'DELETE FROM dbo.Log WHERE At < DATEADD(day, -30, GETDATE()) AND Who = ''x'';', @on_success_action = 3, @on_fail_action = 3;",
    "  EXEC msdb.dbo.sp_add_jobstep @job_id = @job_id, @step_name = N'Stats', @subsystem = N'TSQL', @database_name = N'Shop', @command = N'EXEC sp_updatestats;', @on_success_action = 1, @on_fail_action = 2;",
    "  EXEC msdb.dbo.sp_add_jobschedule @job_id = @job_id, @name = N'Nightly O''Brien schedule', @freq_type = 8, @freq_interval = 34, @freq_recurrence_factor = 1, @active_start_time = 233000;",
    "  EXEC msdb.dbo.sp_add_jobserver @job_id = @job_id, @server_name = N'(local)';", '  COMMIT TRANSACTION;', 'END TRY', 'BEGIN CATCH', '  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;', '  THROW;', 'END CATCH'].join('\n'));
  assert.match(L.msJobScript({ name: 'a', steps: [{ command: 'x' }], schedule: { kind: 'hours', every: 4, time: '00:15' } }), /@freq_type = 4, @freq_interval = 1, @freq_subday_type = 8, @freq_subday_interval = 4, @active_start_time = 1500;/);
  assert.match(L.msJobScript({ name: 'a', steps: [{ command: 'x' }], schedule: { kind: 'once', date: '2027-01-05', time: '06:45' } }), /@freq_type = 1, @active_start_date = 20270105, @active_start_time = 64500;/);
  assert.doesNotMatch(L.msJobScript({ name: 'a', steps: [{ command: 'x' }] }), /sp_add_jobschedule/);
  assert.throws(() => L.msJobScript({ name: ' ', steps: [{ command: 'x' }] }), /Give the job a name/);
  assert.throws(() => L.msJobScript({ name: 'a', steps: [] }), /Add a step/);
  assert.throws(() => L.msJobScript({ name: 'a', steps: [{ command: ' ' }] }), /Step 1 has no command/);
  assert.throws(() => L.msJobScript({ name: 'a', steps: [{ command: 'x' }], schedule: { kind: 'weekly', days: [] } }), /Choose the days/);
  assert.throws(() => L.msJobScript({ name: 'a', steps: [{ command: 'x' }], schedule: { kind: 'once' } }), /Give the date/);
  const from = L.msJobScriptFrom({ name: 'Backup', description: '', category: '[Uncategorized (Local)]', enabled: false }, [{ step_name: 'Full', database_name: 'master', command: "BACKUP DATABASE Shop TO DISK = N'x.bak'", on_success_action: 1, on_fail_action: 2 }], [{ name: 'Nightly', enabled: 1, freq_type: 4, freq_interval: 1, freq_subday_type: 1, freq_subday_interval: 0, freq_recurrence_factor: 0, active_start_date: 20260101, active_start_time: 230000 }]);
  assert.match(from, /^-- Job Backup \(scripted by Nova IDE\)\n/);
  assert.match(from, /@job_name = N'Backup', @enabled = 0, @job_id/);
  assert.match(from, /@command = N'BACKUP DATABASE Shop TO DISK = N''x\.bak''', @on_success_action = 1/);
  assert.match(from, /sp_add_jobschedule @job_id = @job_id, @name = N'Nightly', @enabled = 1, @freq_type = 4, @freq_interval = 1, @freq_subday_type = 1, @freq_subday_interval = 0, @freq_recurrence_factor = 0, @active_start_date = 20260101, @active_start_time = 230000;\n  EXEC msdb\.dbo\.sp_add_jobserver/);
});

test('Extended Events: the session SQL per template and filters; the ring_buffer XML into rows', () => {
  const s = L.msXeCreateSql('nova_profiler_x', 'standard', { database: 'Shop', login: "o'k", app: 'MyApp', minDurationMs: 250 });
  assert.match(s, /^\/\*nova-xe\*\/ IF EXISTS \(SELECT 1 FROM sys\.server_event_sessions WHERE name = N'nova_profiler_x'\) DROP EVENT SESSION \[nova_profiler_x\] ON SERVER;\nCREATE EVENT SESSION \[nova_profiler_x\] ON SERVER\n/);
  assert.match(s, /ADD EVENT sqlserver\.sql_batch_completed \(\n {4}ACTION \(sqlserver\.client_app_name, sqlserver\.client_hostname, sqlserver\.database_name, sqlserver\.session_id, sqlserver\.username\)\n {4}WHERE \(NOT \[sqlserver\]\.\[like_i_sql_unicode_string\]\(\[sqlserver\]\.\[sql_text\], N'%\/\*nova-xe\*\/%'\) AND \[sqlserver\]\.\[database_name\] = N'Shop' AND \[sqlserver\]\.\[username\] = N'o''k' AND \[sqlserver\]\.\[like_i_sql_unicode_string\]\(\[sqlserver\]\.\[client_app_name\], N'%MyApp%'\) AND \[duration\] >= 250000\)\)/);
  assert.match(s, /ADD EVENT sqlserver\.login \([^)]*\)\n {4}WHERE \([^\n]*AND \[sqlserver\]\.\[client_app_name\] <> N'Nova IDE'\)\)/);
  assert.doesNotMatch(s.match(/ADD EVENT sqlserver\.login[\s\S]*?\)\),?\n/)[0], /duration/);
  assert.match(s, /ADD TARGET package0\.ring_buffer \(SET max_events_limit = 5000, max_memory = 8192\)\nWITH \(MAX_DISPATCH_LATENCY = 1 SECONDS, EVENT_RETENTION_MODE = ALLOW_SINGLE_EVENT_LOSS, STARTUP_STATE = OFF\);\nALTER EVENT SESSION \[nova_profiler_x\] ON SERVER STATE = START;$/);
  assert.match(L.msXeCreateSql('d', 'deadlocks'), /ADD EVENT sqlserver\.xml_deadlock_report \(\n {4}ACTION \([^)]*\)\)\nADD TARGET/);
  assert.match(L.msXeCreateSql('e', 'errors'), /ADD EVENT sqlserver\.error_reported \([\s\S]*AND \[severity\] >= 11\)\)/);
  assert.match(L.msXeCreateSql('l', 'slow'), /\[duration\] >= 1000000/);
  assert.throws(() => L.msXeCreateSql('x', 'nope'), /Unknown template/);
  // a ring_buffer target as SQL Server returns it
  const xml = '<RingBufferTarget truncated="0" processingTime="0" totalEventsProcessed="3" eventCount="3" droppedCount="0" memoryUsed="2022">'
    + '<event name="sql_batch_completed" package="sqlserver" timestamp="2026-12-27T18:01:02.345Z"><data name="cpu_time"><type name="uint64" package="package0"></type><value>15000</value></data><data name="duration"><type name="uint64" package="package0"></type><value>23456</value></data><data name="logical_reads"><type name="uint64" package="package0"></type><value>42</value></data><data name="writes"><type name="uint64" package="package0"></type><value>0</value></data><data name="row_count"><type name="uint64" package="package0"></type><value>3</value></data><data name="result"><type name="rpc_return_code" package="sqlserver"></type><value>0</value><text>OK</text></data><data name="batch_text"><type name="unicode_string" package="package0"></type><value>SELECT * FROM t WHERE a &lt; 3 AND b = N\'x &amp; y\'&#x0D;\nORDER BY a</value></data><action name="username" package="sqlserver"><type name="unicode_string" package="package0"></type><value>sa</value></action><action name="session_id" package="sqlserver"><type name="uint16" package="package0"></type><value>57</value></action><action name="database_name" package="sqlserver"><type name="unicode_string" package="package0"></type><value>Shop</value></action><action name="client_app_name" package="sqlserver"><type name="unicode_string" package="package0"></type><value>Microsoft SQL Server Management Studio - Query</value></action></event>'
    + '<event name="error_reported" package="sqlserver" timestamp="2026-12-27T18:01:03.000Z"><data name="error_number"><type name="int32" package="package0"></type><value>8134</value></data><data name="severity"><type name="int32" package="package0"></type><value>16</value></data><data name="message"><type name="unicode_string" package="package0"></type><value>Divide by zero error encountered.</value></data></event>'
    + '<event name="xml_deadlock_report" package="sqlserver" timestamp="2026-12-27T18:01:04.000Z"><data name="xml_report"><type name="xml" package="package0"></type><value><deadlock><victim-list><victimProcess id="process1"/></victim-list></deadlock></value></data></event>'
    + '</RingBufferTarget>';
  const ev = J(L.msXeParse(xml));
  assert.strictEqual(ev.length, 3);
  assert.deepStrictEqual(ev[0].fields.result, 'OK');
  const r = J(L.msXeRow(ev[0]));
  delete r.key;
  assert.deepStrictEqual(r, { event: 'sql_batch_completed', time: '2026-12-27 18:01:02.345', duration: 23.5, cpu: 15, reads: 42, writes: 0, rows: 3, database: 'Shop', app: 'Microsoft SQL Server Management Studio - Query', login: 'sa', host: '', spid: 57, text: "SELECT * FROM t WHERE a < 3 AND b = N'x & y'\r\nORDER BY a", raw: '' });
  assert.strictEqual(L.msXeRow(ev[1]).text, 'Msg 8134, Level 16: Divide by zero error encountered.');
  const d = L.msXeRow(ev[2]);
  assert.strictEqual(d.text, 'Deadlock graph (xml_report)');
  assert.strictEqual(d.raw, '<deadlock><victim-list><victimProcess id="process1"/></victim-list></deadlock>');
  assert.deepStrictEqual(J(L.msXeParse('')), []);
});

test('against the stand-in: a job created, listed, started (steps, history), stopped, disabled, deleted; the profiler', async () => {
  process.env.NOVA_TEST_MSSQL_STANDIN = path.join(__dirname, 'mssql-standin.js');
  const SI = require('./mssql-standin');
  SI.reset();
  const S = require('../main/dbserver');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova59-'));
  S.init({ app: { getPath: () => dir } });
  const url = 'mssql://sa@sql.test:1433/Shop?trust=true';
  const c = await S.connect(url, 'pw', 'session');
  assert.deepStrictEqual(c, { ok: true, server: 'SQL Server 16.0.4135.4' });
  const q = async (sql) => { const r = await S.query(url, sql, 5000); if (r.error) throw new Error(r.error); return r; };
  const rows = (r) => r.results[0].rows.map((x) => Object.fromEntries(r.results[0].columns.map((k, i) => [k, x[i]])));
  assert.strictEqual((await q(L.MS_AGENT_SQL)).results[0].rows[0][0], 'Running');
  await q(L.msJobScript({ name: 'Nightly', steps: [{ name: 'One', database: 'Shop', command: 'SELECT 1 AS a' }, { name: 'Two', database: 'Shop', command: 'SELECT 2 AS b' }], schedule: { kind: 'daily', time: '23:00' } }));
  await assert.rejects(q(L.msJobScript({ name: 'Nightly', steps: [{ command: 'x' }] })), /The specified @job_name \('Nightly'\) already exists/);
  await q(L.msJobScript({ name: 'Broken', steps: [{ name: 'Oops', command: 'SELECT 1/0' }, { name: 'Never', command: 'SELECT 3 AS c' }] }));
  let r = await q(L.MS_JOBS_SQL);
  let jobs = J(r.results[0].rows.map((x) => L.msJobRow(r.results[0].columns, x)));
  assert.deepStrictEqual(jobs.map((j) => [j.name, j.enabled, j.outcome, j.steps, !!j.nextRun]), [['Broken', true, 'Never run', 2, false], ['Nightly', true, 'Never run', 2, true]]);
  const [broken, nightly] = jobs;
  assert.match(nightly.nextRun, / 23:00:00$/);
  const sch = rows(await q(L.msSchedulesSql(nightly.id)));
  assert.strictEqual(L.msScheduleText(sch[0]), 'Daily at 23:00');
  assert.deepStrictEqual(rows(await q(L.msStepsSql(nightly.id))).map((s) => [s.step_name, s.on_success_action, s.on_fail_action]), [['One', 3, 2], ['Two', 1, 2]]);
  // a profiler session: sees the job steps and the queries, not its own polling nor Nova's logins
  const xe = 'nova_profiler_t';
  await q(L.msXeCreateSql(xe, 'standard', {}));
  await q(L.msJobAction(nightly.id, 'start'));
  await assert.rejects(q(L.msJobAction(nightly.id, 'start')), /refused because the job is already running/);
  r = await q(L.MS_JOBS_SQL);
  assert.strictEqual(L.msJobRow(r.results[0].columns, r.results[0].rows[1]).running, true);
  await q(L.msJobAction(broken.id, 'start'));
  await new Promise((res) => setTimeout(res, 2200));
  r = await q(L.MS_JOBS_SQL);
  jobs = J(r.results[0].rows.map((x) => L.msJobRow(r.results[0].columns, x)));
  assert.deepStrictEqual(jobs.map((j) => [j.name, j.running, j.outcome]), [['Broken', false, 'Failed'], ['Nightly', false, 'Succeeded']]);
  const hist = rows(await q(L.msHistorySql(nightly.id)));
  assert.deepStrictEqual(hist.map((h) => [h.step_id, h.step_name, h.run_status]), [[0, '(Job outcome)', 1], [2, 'Two', 1], [1, 'One', 1]]);
  assert.match(hist[0].message, /The job succeeded\. {2}The Job was invoked by User sa\. {2}The last step to run was step 2 \(Two\)\./);
  assert.deepStrictEqual(rows(await q(L.msHistorySql(broken.id))).map((h) => [h.step_id, h.run_status]), [[0, 0], [1, 0]], 'the step failed and the job quit');
  await assert.rejects(q(L.msJobAction(nightly.id, 'stop')), /refused because the job is not currently running/);
  await q(L.msJobAction(nightly.id, 'disable'));
  r = await q(L.MS_JOBS_SQL);
  assert.strictEqual(L.msJobRow(r.results[0].columns, r.results[0].rows[1]).enabled, false);
  await q('SELECT 42 AS answer');
  await assert.rejects(q('SELECT 1/0 AS x'), /Divide by zero/);
  const ring = (await q(L.msXeReadSql(xe))).results[0].rows[0][0];
  const ev = J(L.msXeParse(ring).map(L.msXeRow));
  const texts = ev.filter((e) => e.event === 'sql_batch_completed').map((e) => e.text);
  assert.ok(texts.includes('SELECT 1 AS a') && texts.includes('SELECT 2 AS b'), 'the job steps');
  assert.ok(ev.some((e) => e.event === 'sql_batch_completed' && e.app.startsWith('SQLAgent - TSQL JobStep') && e.login === 'NT SERVICE\\SQLSERVERAGENT'));
  assert.ok(texts.includes('SELECT 42 AS answer'));
  assert.ok(texts.some((t) => /sp_start_job/.test(t)), 'the Agent calls show (they are not the profiler\'s own)');
  assert.ok(!texts.some((t) => /nova-xe/.test(t)), 'the profiler\'s own polls are left out');
  assert.ok(!ev.some((e) => e.event === 'login'), 'Nova\'s logins are left out');
  assert.ok(!ev.some((e) => e.event === 'error_reported'), 'not in the Standard template');
  // sessions list, stop, drop
  assert.deepStrictEqual(rows(await q(L.MS_XE_SESSIONS_SQL)).map((s) => [s.name, s.running]), [['nova_profiler_t', 1], ['system_health', 1]]);
  await q(L.msXeDropSql(xe));
  assert.deepStrictEqual(rows(await q(L.MS_XE_SESSIONS_SQL)).map((s) => s.name), ['system_health']);
  await q(L.msJobAction(broken.id, 'delete'));
  r = await q(L.MS_JOBS_SQL);
  assert.deepStrictEqual(r.results[0].rows.map((x) => x[1]), ['Nightly']);
  delete process.env.NOVA_TEST_MSSQL_STANDIN;
  fs.rmSync(dir, { recursive: true, force: true });
});
