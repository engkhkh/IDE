// Phase 26: AI agent mode (tool calling: list / read / edit / build), AI inline completions, Publish (folder profiles)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const B = path.join(W, 'p26');
  fs.rmSync(B, { recursive: true, force: true });
  fs.mkdirSync(B, { recursive: true });
  execSync(`cp -r ${W}/dbgrepo/dotnet ${B}/app && cp ${W}/dbgrepo/nuget.config ${B}/`);
  const PROG = path.join(B, 'app', 'HelloDebug', 'Program.cs');
  fs.writeFileSync(PROG, fs.readFileSync(PROG, 'utf8').replace('int result = n * n;', 'int result = n + n;'));

  // ---- the model: scripted tool calls (Anthropic Messages API, OpenAI chat completions) ----
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const j = JSON.parse(body || '{}');
      calls.push({ url: req.url, body: j });
      const send = (o, delay = 0) => setTimeout(() => { if (!res.destroyed) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); } }, delay);
      if (req.url === '/v1/messages') {
        if (/You complete code at the cursor/.test(j.system || '')) return send({ content: [{ type: 'text', text: '```csharp\nn * n;\n```' }], stop_reason: 'end_turn' }, 50);
        const msgs = j.messages;
        const task = typeof msgs[0].content === 'string' ? msgs[0].content : '';
        const done = msgs.filter((m) => Array.isArray(m.content) && m.content.some((c) => c.type === 'tool_result')).length;
        const use = (id, name, input, text) => send({ content: [...(text ? [{ type: 'text', text }] : []), { type: 'tool_use', id, name, input }], stop_reason: 'tool_use' }, /slowly/.test(task) ? 1500 : 0);
        if (/slowly/.test(task)) return use(`s${done}`, 'list_files', {});
        const script = [
          () => use('t0', 'list_files', {}, 'Let me look at the project.'),
          () => use('t1', 'read_file', { path: 'HelloDebug/Program.cs' }),
          () => use('t2', 'edit_file', { path: 'HelloDebug/Program.cs', old_text: 'int result = n - n;', new_text: 'x' }),
          () => use('t3', 'edit_file', { path: 'HelloDebug/Program.cs', old_text: 'int result = n + n;', new_text: 'int result = n * n;' }),
          () => use('t4', 'build', {}),
          () => send({ content: [{ type: 'text', text: 'Fixed **Square**: it added `n + n` instead of multiplying. The build succeeds.' }], stop_reason: 'end_turn' })
        ];
        return (script[done] || script[5])();
      }
      if (req.url === '/v1/chat/completions') {
        const hasTool = j.messages.some((m) => m.role === 'tool');
        if (!hasTool) return send({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'search', arguments: '{"query":"static int Square"}' } }] }, finish_reason: 'tool_calls' }] });
        return send({ choices: [{ message: { content: 'Square is in HelloDebug/Program.cs.' }, finish_reason: 'stop' }] });
      }
      res.writeHead(404); res.end();
    });
  });
  await new Promise((r) => server.listen(5794, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:5794';

  const ud = path.join(W, 'ud26-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false, aiBaseUrl: BASE }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1', ANTHROPIC_API_KEY: 'sk-test' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  await page.evaluate((p) => openFolder(p), path.join(B, 'app'));
  await wait(2000);

  // ---------- agent mode ----------
  await page.evaluate(() => commands.aiAgent());
  ok('AI: Agent opens the chat with 🤖 Agent switched on', await page.isVisible('#side-ai') && await page.isChecked('#aiAgentMode') && /Give the agent a task/.test(await page.getAttribute('#aiInput', 'placeholder')));
  await page.uncheck('#aiUseContext');
  await page.fill('#aiInput', 'Square returns the wrong value: fix it');
  await page.press('#aiInput', 'Enter');
  await page.waitForFunction(() => !AI.busy && /The build succeeds/.test(($$('.agx-box').length ? [...$$('.agx-box')].pop().textContent : '')), null, { timeout: 180000 }).catch(() => {});
  const steps = await page.$$eval('.agx-step summary', (r) => r.map((x) => x.textContent));
  ok('the agent works step by step: list, read, a failed edit, the edit, build — each shown', steps.length === 5 && /list files/.test(steps[0]) && /read file HelloDebug\/Program\.cs/.test(steps[1]) && /edit file .* — failed/.test(steps[2]) && /edit file HelloDebug\/Program\.cs$/.test(steps[3]) && /build/.test(steps[4]), steps.join(' | '));
  const turns = calls.filter((c) => c.url === '/v1/messages' && !/complete code/.test(c.body.system));
  const t1 = turns[0] ? turns[0].body : {};
  ok('the model gets the tools, the task and agent instructions (Messages API, not streamed)', t1.tools && t1.tools.map((t) => t.name).join() === 'list_files,read_file,search,edit_file,build,run_tests,get_diagnostics' && /agent mode/.test(t1.system) && !t1.stream && t1.messages[0].content === 'Square returns the wrong value: fix it');
  const res = (i) => { const m = turns[i] && turns[i].body.messages.slice(-1)[0]; return m && Array.isArray(m.content) ? m.content[0] : {}; };
  ok('tool results go back: the file list, the numbered file text', /HelloDebug\/Program\.cs/.test(res(1).content) && /12 {2}\s*int result = n \+ n;/.test(res(2).content), String(res(2).content).slice(0, 200));
  ok('a failed edit is reported to the model as an error (and it tries again)', res(3).is_error === true && /old_text was not found/.test(res(3).content));
  const r5 = res(5);
  ok('build result: success after the fix', /"success": true/.test(r5.content), String(r5.content).slice(0, 200));
  ok('the fix is in the file (build saved it)', /int result = n \* n;/.test(fs.readFileSync(PROG, 'utf8')));
  const fin = await page.evaluate(() => { const b = [...$$('.agx-box')].pop(); return { text: b.querySelector('.agx-final').innerHTML, files: [...b.querySelectorAll('.agx-files a')].map((a) => a.textContent) }; });
  ok('the summary (Markdown) and the changed files', /<strong>Square<\/strong>/.test(fin.text) && fin.files.join() === 'HelloDebug/Program.cs', JSON.stringify(fin));
  ok('one Undo in the editor takes the agent\'s edit back', await page.evaluate(() => { const t = findTab(state.root + '/HelloDebug/Program.cs'); const m = t.model; activate(t); editor.trigger('t', 'undo'); const v = m.getValue(); editor.trigger('t', 'redo'); return /n \+ n/.test(v); }));
  // stop
  await page.fill('#aiInput', 'do it slowly');
  await page.press('#aiInput', 'Enter');
  await page.waitForFunction(() => $$('.agx-step').length >= 6, null, { timeout: 20000 }).catch(() => {});
  await page.click('#aiStop');
  await page.waitForFunction(() => !AI.busy, null, { timeout: 10000 }).catch(() => {});
  ok('■ Stop ends the agent', await page.evaluate(() => /\(stopped\)/.test([...$$('.agx-box')].pop().textContent)) && await page.isVisible('#aiSend'));
  // normal chat still works with the switch off
  await page.uncheck('#aiAgentMode');
  ok('with the switch off, Send is the normal chat again', await page.evaluate(() => !$('#aiAgentMode').checked && /Ask about your code/.test($('#aiInput').placeholder)));
  // OpenAI-compatible agent
  await page.evaluate((b) => updateSetting({ aiProvider: 'openai', aiBaseUrl: `${b}/v1`, aiModel: 'gpt-test' }), BASE);
  await page.check('#aiAgentMode');
  await page.fill('#aiInput', 'where is Square?');
  await page.press('#aiInput', 'Enter');
  await page.waitForFunction(() => !AI.busy && /Square is in HelloDebug/.test([...$$('.agx-box')].pop().textContent), null, { timeout: 20000 }).catch(() => {});
  const oc = calls.filter((c) => c.url === '/v1/chat/completions');
  ok('OpenAI-compatible agent: function tools, tool messages, the answer', oc.length === 2 && oc[0].body.tools[0].type === 'function' && oc[1].body.messages.some((m) => m.role === 'tool' && /Program\.cs:10/.test(m.content)) && /Square is in HelloDebug/.test(await page.evaluate(() => [...$$('.agx-box')].pop().textContent)));
  await page.evaluate((b) => updateSetting({ aiProvider: 'anthropic', aiBaseUrl: b, aiModel: '' }), BASE);
  await page.uncheck('#aiAgentMode');

  // ---------- inline completions ----------
  ok('✨ AI in the status bar shows completions are off', await page.evaluate(() => $('#stAiComplete').classList.contains('off')));
  await page.click('#stAiComplete');
  await wait(200);
  ok('clicking it turns them on', await page.evaluate(() => state.settings.aiInlineCompletions === true && !$('#stAiComplete').classList.contains('off')));
  await page.evaluate((p) => openFile(p), PROG);
  await page.evaluate(() => { const m = state.active.model; m.pushEditOperations([], [{ range: new monaco.Range(12, 1, 12, 100), text: '    int result = ' }], () => null); editor.setPosition({ lineNumber: 12, column: 18 }); editor.focus(); });
  await page.keyboard.type(' ');
  await page.keyboard.press('Backspace');
  await page.waitForSelector('.ghost-text, .ghost-text-decoration', { timeout: 8000 }).catch(() => {});
  const ghost = await page.evaluate(() => [...document.querySelectorAll('.ghost-text-decoration, .ghost-text')].map((e) => e.textContent).join(''));
  ok('typing shows the model\'s completion as grey text', /n \* n;/.test(ghost), ghost);
  const req = calls.filter((c) => /complete code/.test(c.body.system || '')).pop();
  ok('the request carries the code around the cursor', req && /int result = <CURSOR>/.test(req.body.messages[0].content) && /return result;/.test(req.body.messages[0].content) && req.body.max_tokens === 256);
  await page.keyboard.press('Tab');
  await wait(300);
  ok('Tab accepts it', await page.evaluate(() => state.active.model.getLineContent(12) === '    int result = n * n;'), await page.evaluate(() => state.active.model.getLineContent(12)));
  await page.evaluate(() => saveTab());
  await page.click('#stAiComplete');

  // ---------- Publish ----------
  await page.evaluate(() => commands.publish());
  await page.waitForSelector('#pubDlg:not(.hidden)', { timeout: 8000 }).catch(() => {});
  const pd = await page.evaluate(() => ({ title: $('#pubTitle').textContent, prof: $('#pubProfile').value, name: $('#pubName').value, tfm: $('#pubFramework').value, folder: $('#pubFolder').value, single: $('#pubSingle').disabled, mode: $('#pubMode').disabled }));
  ok('Publish: a new folder profile with Visual Studio\'s defaults (portable: runtime-only options off)', pd.title === 'Publish HelloDebug' && pd.prof === '' && pd.name === 'FolderProfile' && pd.tfm === 'net8.0' && pd.folder === 'bin\\Release\\net8.0\\publish\\' && pd.single && pd.mode, JSON.stringify(pd));
  await page.selectOption('#pubRuntime', 'linux-x64');
  await page.selectOption('#pubMode', 'self');
  ok('a runtime enables single file / ReadyToRun; self-contained enables trimming', await page.evaluate(() => !$('#pubSingle').disabled && !$('#pubR2R').disabled && !$('#pubTrim').disabled && /Includes the \.NET runtime for linux-x64/.test($('#pubHint').textContent)));
  await page.fill('#pubName', 'LinuxSelfContained');
  await page.check('#pubSingle');
  await page.check('#pubTrim');
  await page.click('#pubSave');
  await wait(800);
  const px = path.join(B, 'app', 'HelloDebug', 'Properties', 'PublishProfiles', 'LinuxSelfContained.pubxml');
  const pxText = fs.existsSync(px) ? fs.readFileSync(px, 'utf8') : '';
  ok('Save Profile writes Properties/PublishProfiles/<Name>.pubxml', /<RuntimeIdentifier>linux-x64<\/RuntimeIdentifier>/.test(pxText) && /<SelfContained>true/.test(pxText) && /<PublishSingleFile>true/.test(pxText) && /<PublishTrimmed>true/.test(pxText) && /<PublishProtocol>FileSystem/.test(pxText));
  ok('…and lists it in the profile box', await page.evaluate(() => [...$('#pubProfile').options].some((o) => o.value === 'LinuxSelfContained')));
  await page.selectOption('#pubProfile', '');
  await page.fill('#pubName', 'Portable');
  await page.fill('#pubFolder', 'bin\\Release\\portable\\');
  await page.evaluate(() => log('@@PUB\n'));
  await page.click('#pubGo');
  await page.waitForFunction(() => /Publish (succeeded|failed)/.test($('#panel-output').textContent.split('@@PUB').pop()), null, { timeout: 240000 }).catch(() => {});
  const pubOut = await page.evaluate(() => $('#panel-output').textContent.split('@@PUB').pop());
  ok('Publish runs dotnet publish -p:PublishProfile=Portable; the app is in the folder', /dotnet publish ".*HelloDebug\.csproj" -p:PublishProfile=Portable/.test(pubOut) && /Publish succeeded/.test(pubOut) && fs.existsSync(path.join(B, 'app', 'HelloDebug', 'bin', 'Release', 'portable', 'HelloDebug.dll')), pubOut.slice(-500));
  ok('Release build in the profile, Portable.pubxml saved', fs.existsSync(path.join(B, 'app', 'HelloDebug', 'Properties', 'PublishProfiles', 'Portable.pubxml')) && /<Configuration>Release/.test(fs.readFileSync(path.join(B, 'app', 'HelloDebug', 'Properties', 'PublishProfiles', 'Portable.pubxml'), 'utf8')));
  ok('the Solution Explorer project menu has Publish...', await page.evaluate(() => typeof pubOpen === 'function') && /label: 'Publish\.\.\.', run: \(\) => pubOpen\(p\.path\)/.test(fs.readFileSync(path.join(APP, 'renderer', 'solution.js'), 'utf8')));
  ok('palette has the new commands', await page.evaluate(() => ['aiAgent', 'toggleAiCompletions', 'aiCompleteNow', 'publish'].every((c) => typeof commands[c] === 'function' && COMMAND_LIST.some((p) => p[0] === c))));
  await page.evaluate(() => commands.aiChat());
  await page.screenshot({ path: path.join(W, 'p26.png') });
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  server.close();
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
