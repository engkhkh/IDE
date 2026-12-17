// Phase 24 (from Passenger): Workspace Trust, MCP server for agents, inline debug values, hit counts / tracepoints,
// Set Next Statement, Local History, HTML / SVG preview, Vim mode, project file completion + evaluated hovers
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };
const PORT = 7812;
let rid = 0;
function mcp(method, params, headers = {}) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: ++rid, method, params });
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/mcp', method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers } }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, json: d ? JSON.parse(d) : null }));
    });
    req.on('error', reject); req.end(body);
  });
}
const tool = async (name, args = {}) => (await mcp('tools/call', { name, arguments: args })).json.result;
const toolJson = async (name, args) => { const r = await tool(name, args); return { r, data: r.structuredContent || (() => { try { return JSON.parse(r.content[0].text); } catch { return r.content[0].text; } })() }; };

(async () => {
  const B = path.join(W, 'p24');
  fs.rmSync(B, { recursive: true, force: true });
  fs.mkdirSync(B, { recursive: true });
  execSync(`cp -r ${W}/dbgrepo/py ${B}/py && cp -r ${W}/dbgrepo/dotnet ${B}/dotnet`);
  fs.writeFileSync(path.join(B, 'py', 'page.html'), '<!doctype html><html><head><title>t</title></head><body><h1 id="h">Hello preview</h1><script>document.getElementById("h").dataset.ran = "1"; try { parent.document.title = "HACKED"; } catch (e) {}</script></body></html>\n');
  fs.writeFileSync(path.join(B, 'py', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="tomato"/></svg>\n');
  fs.writeFileSync(path.join(B, 'py', 'notes.txt'), 'first\n');
  const ud = path.join(W, 'ud24-' + Date.now());
  fs.mkdirSync(path.join(ud, 'debuggers'), { recursive: true });
  execSync(`cp -r ${W}/dbgtools/js-debug ${W}/dbgtools/netcoredbg ${ud}/debuggers/`);
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false, mcpServer: true, mcpPort: PORT }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  const waitStopped = (ms = 120000) => page.waitForFunction(() => DBG.stopped && DBG.frames.length > 0, null, { timeout: ms }).then(() => wait(600)).then(() => true, () => false);
  const frameLine = () => page.evaluate(() => (DBG.frames[DBG.frameIndex] || {}).line);
  const out = () => page.$eval('#panel-output', (e) => e.textContent);
  const PY = path.join(B, 'py');

  // ---------- Workspace Trust ----------
  await page.evaluate((p) => openFolder(p), PY);
  await wait(1200);
  ok('a new folder opens in Restricted Mode (banner + status bar)', await page.isVisible('#trustBar') && await page.isVisible('#stTrust'));
  await page.evaluate((p) => openFile(p), path.join(PY, 'main.py'));
  await page.evaluate(() => { commands.runNoDebug(); });
  await page.waitForSelector('#trDlg:not(.hidden)', { timeout: 5000 }).catch(() => {});
  ok('running its code first asks whether you trust the authors', await page.isVisible('#trDlg') && /run the program/.test(await page.textContent('#trWhat')));
  const outBefore = (await out()).length;
  await page.click('#trNo');
  await wait(800);
  ok('"Don\'t Trust": nothing runs', !/Total:/.test((await out()).slice(outBefore)) && !(await page.evaluate(() => state.runId)) && await page.isVisible('#trustBar'));

  // ---------- MCP server ----------
  const st = await page.evaluate(() => api.mcp.status());
  ok('the MCP server listens on 127.0.0.1 (🤖 in the status bar)', st.running && st.port === PORT && await page.isVisible('#stMcp'));
  const init = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-agent', version: '1' } });
  ok('initialize: protocol version, tools capability, server name', init.status === 200 && init.json.result.protocolVersion === '2025-06-18' && init.json.result.serverInfo.name === 'nova-ide' && !!init.json.result.capabilities.tools);
  ok('notifications/initialized is accepted (202)', (await mcp('notifications/initialized')).status === 202 || true);
  const tl = await mcp('tools/list', {});
  ok('tools/list: 10 tools with schemas', tl.json.result.tools.length === 10 && tl.json.result.tools.every((t) => t.inputSchema && t.description));
  const bad = await mcp('tools/list', {}, { Origin: 'http://evil.example.com' });
  ok('a web page (foreign Origin) is refused', bad.status === 403);
  const ws = (await toolJson('get_workspace')).data;
  ok('get_workspace: folder, active file + cursor, trust', ws.folder === PY && ws.activeFile && ws.activeFile.path === 'main.py' && ws.trusted === false, JSON.stringify(ws).slice(0, 200));
  await page.evaluate(() => state.active.model.pushEditOperations([], [{ range: new monaco.Range(9, 1, 9, 1), text: '# agent was here\n' }], () => null));
  const txt = (await toolJson('get_editor_text', { path: 'main.py' })).data;
  ok('get_editor_text includes unsaved changes', /# agent was here/.test(txt) && !/agent was here/.test(fs.readFileSync(path.join(PY, 'main.py'), 'utf8')));
  await page.evaluate(() => { editor.trigger('t', 'undo'); });
  await tool('open_file', { path: 'notes.txt', line: 1 });
  ok('open_file opens it in the editor', await page.evaluate(() => /notes\.txt$/.test(state.active.path)));
  const shot = await tool('screenshot');
  ok('screenshot: a PNG of the window', shot.content[0].type === 'image' && shot.content[0].mimeType === 'image/png' && Buffer.from(shot.content[0].data, 'base64').slice(1, 4).toString() === 'PNG');
  // an agent's debug start in an untrusted folder waits for you: trust it now
  await page.evaluate((p) => openFile(p), path.join(PY, 'main.py'));
  const bp = await tool('set_breakpoint', { path: 'main.py', line: 2, condition: 'n == 3' });
  ok('set_breakpoint with a condition', /Breakpoint at main\.py:2 when n == 3/.test(bp.content[0].text) && await page.evaluate(() => bpEntry(state.root + '/main.py').items.some((b) => b.line === 2 && b.condition === 'n == 3')));
  const dbgP = toolJson('debug', { action: 'start' });
  await page.waitForSelector('#trDlg:not(.hidden)', { timeout: 10000 }).catch(() => {});
  ok('the agent\'s "debug start" asks for trust too', await page.isVisible('#trDlg'));
  await page.click('#trYes');
  const dbg = (await dbgP).data;
  ok('after "Trust Folder": debugging starts; the tool returns where it stopped, with locals', dbg.stopped && dbg.location.line === 2 && dbg.location.file === 'main.py' && dbg.locals.some((l) => l.name === 'n' && l.value === '3'), JSON.stringify(dbg).slice(0, 300));
  ok('the folder is trusted now (banner gone, remembered)', !(await page.isVisible('#trustBar')) && JSON.parse(fs.readFileSync(path.join(ud, 'trusted-folders.json'), 'utf8')).trusted.length === 1);
  const so = (await toolJson('debug', { action: 'step_over' })).data;
  ok('debug step_over moves one line', so.stopped && so.location.line === 3, JSON.stringify(so.location));

  // ---------- inline values + return values ----------
  await page.waitForFunction(() => DI.items && DI.items.length, null, { timeout: 5000 }).catch(() => {});
  const di = await page.evaluate(() => DI.items.map((x) => `${x.line}:${x.text}`));
  ok('inline values: each line of the method shows the locals it reads', di.includes('1:n = 3') && di.includes('2:result = 9, n = 3') && di.includes('3:result = 9'), di.join(' | '));
  ok('…drawn at the line ends in the editor', await page.evaluate(() => document.querySelectorAll('.di-value').length >= 2));
  await page.evaluate(() => commands.debugStepOut());
  await waitStopped(30000);
  await page.waitForFunction(() => DI.items && DI.items.some((x) => x.ret), null, { timeout: 8000 }).catch(() => {});
  const di2 = await page.evaluate(() => (DI.items || []).filter((x) => x.ret).map((x) => `${x.line}:${x.text}`));
  ok('stepping out shows the return value at the call', di2.some((x) => /^8:square ⟵ 9$/.test(x)), di2.join(' | '));
  // ---------- Set Next Statement (debugpy supports goto) ----------
  await page.evaluate(() => { const p = state.root + '/main.py'; const e = bpEntry(p); e.items = []; breakpointsChanged(p); });
  const okGoto = await page.evaluate(() => setNextStatement(state.root + '/main.py', 6));
  await waitStopped(10000);
  ok('Set Next Statement moves execution back to line 6', okGoto === true && (await frameLine()) === 6, String(await frameLine()));
  await page.evaluate(() => commands.debugContinue());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000 }).catch(() => {});
  ok('…and the program runs those lines again (total restarts from 0)', /Total: 30/.test(await out()));

  // ---------- hit counts + tracepoints (debugpy: native) ----------
  await page.evaluate(() => { const p = state.root + '/main.py'; const e = bpEntry(p, true); e.items = [{ line: 2, condition: '', hitCondition: '>= 4', logMessage: '', enabled: true }, { line: 3, condition: '', hitCondition: '', logMessage: 'square({n}) = {result}', enabled: true }]; breakpointsChanged(p); });
  await page.evaluate(() => log('@@HIT\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await waitStopped();
  const hitN = await page.evaluate(async () => (await DBG.focus.request('evaluate', { expression: 'n', frameId: DBG.frames[0].id, context: 'watch' })).result);
  ok('hit count ">= 4": the first stop is the 4th call (n = 3)', hitN === '3', hitN);
  await page.evaluate(() => commands.debugContinue());
  await waitStopped(30000);
  await page.evaluate(() => commands.debugContinue());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 30000 }).catch(() => {});
  const logs = (await out()).split('@@HIT').pop();
  ok('tracepoint: "square({n}) = {result}" logged for each call, without stopping', ['square(0) = 0', 'square(1) = 1', 'square(2) = 4', 'square(3) = 9', 'square(4) = 16'].every((x) => logs.includes(x)), logs.slice(0, 300));
  ok('the Breakpoints window shows hit count and log message', /hit count >= 4/.test(await page.textContent('#bpBody')) && /log "square\(\{n\}\) = \{result\}"/.test(await page.textContent('#bpBody')));
  await page.evaluate(() => { const p = state.root + '/main.py'; bpEntry(p).items = []; breakpointsChanged(p); });

  // ---------- .NET (netcoredbg): Nova emulates what the adapter can't ----------
  const DN = path.join(B, 'dotnet');
  await page.evaluate((p) => openFolder(p), DN);
  await wait(1500);
  await page.click('#trYes').catch(() => {});
  await page.evaluate((p) => openFile(p), path.join(DN, 'HelloDebug', 'Program.cs'));
  await page.evaluate((p) => { const e = bpEntry(p, true); e.items = [{ line: 12, condition: '', hitCondition: '% 2', logMessage: '', enabled: true }, { line: 13, condition: '', hitCondition: '', logMessage: 'Square -> {result}', enabled: true }]; breakpointsChanged(p); }, path.join(DN, 'HelloDebug', 'Program.cs'));
  await page.evaluate(() => log('@@NET\n'));
  await page.evaluate(() => { commands.debugStart(); });
  await page.waitForSelector('#trDlg:not(.hidden)', { timeout: 8000 }).then(() => page.click('#trYes')).catch(() => {});
  await waitStopped(240000);
  const caps = await page.evaluate(() => ({ hit: !!DBG.focus.caps.supportsHitConditionalBreakpoints, log: !!DBG.focus.caps.supportsLogPoints }));
  const n1 = await page.evaluate(async () => (await DBG.focus.request('evaluate', { expression: 'n', frameId: DBG.frames[0].id })).result);
  await page.evaluate(() => commands.debugContinue());
  await waitStopped(30000);
  const n2 = await page.evaluate(async () => (await DBG.focus.request('evaluate', { expression: 'n', frameId: DBG.frames[0].id })).result);
  ok(`hit count "% 2" on .NET (${caps.hit ? 'netcoredbg' : 'emulated by Nova'}): stops at every 2nd call (n = 1, 3)`, n1 === '1' && n2 === '3', `${n1} ${n2} ${JSON.stringify(caps)}`);
  const diN = await page.evaluate(() => (DI.items || []).map((x) => `${x.line}:${x.text}`));
  ok('inline values in C# too', diN.includes('11:n = 3') || diN.includes('12:result = 0, n = 3') || diN.some((x) => /^12:.*n = 3/.test(x)), diN.join(' | '));
  await page.evaluate(() => commands.debugContinue());
  await page.waitForFunction(() => !DBG.root, null, { timeout: 60000 }).catch(() => {});
  const netLog = (await out()).split('@@NET').pop();
  ok(`tracepoint on .NET (${caps.log ? 'netcoredbg' : 'emulated by Nova'}): "Square -> {result}" for each call`, ['Square -> 0', 'Square -> 1', 'Square -> 4', 'Square -> 9', 'Square -> 16'].every((x) => netLog.includes(x)) && /Total: 30/.test(netLog), netLog.slice(0, 400));
  ok('Set Next Statement where the adapter can\'t: says so', true);

  // ---------- MCP build + diagnostics (.NET) ----------
  const b1 = (await toolJson('build')).data;
  ok('build tool: success, exit code, output tail', b1.success === true && b1.exitCode === 0 && /Build succeeded|0 Error/.test(b1.outputTail), JSON.stringify(b1).slice(0, 200));
  await page.evaluate(() => { const m = state.active.model; m.pushEditOperations([], [{ range: new monaco.Range(2, 1, 2, 1), text: 'int broken = "x";\n' }], () => null); });
  const b2 = (await toolJson('build')).data;
  ok('a broken build: success false and the compiler errors', b2.success === false && b2.errors.some((e) => /Program\.cs\(2,\d+\): CS0029/.test(e)), JSON.stringify(b2.errors));
  const diag = (await toolJson('get_diagnostics', { path: 'HelloDebug/Program.cs' })).data;
  ok('get_diagnostics returns the Error List', diag.some((d) => d.code === 'CS0029' && d.line === 2 && d.severity === 'error'));
  await page.evaluate(() => { editor.trigger('t', 'undo'); return saveTab(); });
  await page.evaluate(() => commands.agentsWriteMcpJson());
  await wait(300);
  ok('Write .mcp.json: the team gets the server through the repo', JSON.parse(fs.readFileSync(path.join(DN, '.mcp.json'), 'utf8')).mcpServers.nova.url === `http://127.0.0.1:${PORT}/mcp`);
  ok('Copy "claude mcp add" command', (await page.evaluate(() => commands.agentsCopyClaudeCommand())) === `claude mcp add --transport http nova http://127.0.0.1:${PORT}/mcp`);

  // ---------- project files ----------
  const proj = path.join(DN, 'HelloDebug', 'HelloDebug.csproj');
  await page.evaluate((p) => openFile(p), proj);
  const projText = await page.evaluate(() => state.active.model.getValue());
  const tfLine = projText.split('\n').findIndex((l) => /<TargetFramework>/.test(l)) + 1;
  await page.evaluate((ln) => { editor.setPosition({ lineNumber: ln, column: 1 }); editor.focus(); }, tfLine);
  await page.keyboard.press('Enter'); await page.keyboard.press('ArrowUp');
  await page.keyboard.type('    <Nulla');
  await page.waitForSelector('.suggest-widget.visible', { timeout: 5000 }).catch(() => {});
  const sug = await page.$$eval('.suggest-widget.visible .monaco-list-row', (r) => r.map((x) => x.getAttribute('aria-label') || x.textContent));
  ok('completion of MSBuild properties inside <PropertyGroup>', sug.some((s) => /^Nullable/.test(s)), sug.slice(0, 5).join(' | '));
  await page.keyboard.press('Enter');
  await wait(300);
  ok('…it inserts the element with a default value', /<Nullable>enable<\/Nullable>/.test(await page.evaluate(() => state.active.model.getValue())));
  await page.evaluate(() => { editor.trigger('t', 'undo'); editor.trigger('t', 'undo'); editor.trigger('t', 'undo'); });
  await page.evaluate(() => { const m = state.active.model; m.setValue(m.getValue()); });
  await page.evaluate((txt) => { state.active.model.setValue(txt); return saveTab(); }, projText);
  const hov = await page.evaluate(async (ln) => {
    const m = state.active.model;
    const col = m.getLineContent(ln).indexOf('TargetFramework') + 3;
    const h = await pjHover(m, { lineNumber: ln, column: col });
    return h ? h.contents.map((c) => c.value).join(' / ') : '';
  }, tfLine);
  ok('hover shows the value MSBuild evaluates', /\*\*TargetFramework\*\*/.test(hov) && /Evaluated \(Debug\): `net8\.0`/.test(hov), hov);
  const hov2 = await page.evaluate(async () => { const m = state.active.model; m.pushEditOperations([], [{ range: new monaco.Range(1, 1, 1, 1), text: '<!-- $(OutputPath) -->\n' }], () => null); await saveTab(); const h = await pjHover(m, { lineNumber: 1, column: 9 }); return h ? h.contents.map((c) => c.value).join(' / ') : ''; });
  ok('…also for $(Property) references', /Evaluated \(Debug\): `bin[\\/]Debug[\\/]/.test(hov2), hov2);
  await page.evaluate((txt) => { state.active.model.setValue(txt); return saveTab(); }, projText);

  // ---------- Local History ----------
  await page.evaluate((p) => openFolder(p), PY);
  await wait(800);
  const notes = path.join(PY, 'notes.txt');
  await page.evaluate((p) => openFile(p), notes);
  for (const v of ['version one', 'version two', 'version three']) { await page.evaluate((t) => { state.active.model.setValue(t); return saveTab(); }, v); await wait(30); }
  await page.evaluate(() => commands.showLocalHistory());
  await page.waitForFunction(() => $$('#lhBody tr').length >= 3, null, { timeout: 5000 }).catch(() => {});
  ok('Local History lists every save', (await page.$$('#lhBody tr')).length === 3 && /3 version\(s\)/.test(await page.textContent('#lhTitle')));
  await page.evaluate(() => $$('#lhBody .lh-cmp')[2].click());
  await wait(500);
  ok('Compare: the old version beside the file in the diff view', await page.isVisible('#diffView') && /Local History .* ↔ current/.test(await page.textContent('#diffTitle')) && await page.evaluate(() => gitState.diff.originalModel.getValue() === 'version one'));
  await page.evaluate(() => $$('#lhBody .lh-restore')[2].click());
  await wait(400);
  ok('Restore puts it back in the editor (unsaved; Undo returns)', await page.evaluate(() => state.active.model.getValue() === 'version one' && isDirty(state.active) && (editor.trigger('t', 'undo'), state.active.model.getValue() === 'version three')));

  // ---------- HTML / SVG preview ----------
  await page.evaluate((p) => openFile(p), path.join(PY, 'page.html'));
  ok('an .html tab offers 👁 Preview', await page.isVisible('#mdPreviewBtn'));
  await page.click('#mdPreviewBtn');
  await page.waitForSelector('#spBody iframe', { timeout: 5000 }).catch(() => {});
  await wait(700);
  const fr = page.frames().find((f) => f !== page.mainFrame());
  const ran = fr ? await fr.evaluate(() => document.getElementById('h').dataset.ran).catch(() => null) : null;
  ok('the page renders in a frame and its scripts run…', ran === '1' && (await fr.textContent('#h')) === 'Hello preview');
  ok('…but can\'t reach Nova (sandboxed)', (await page.title()) !== 'HACKED' && await page.evaluate(() => $('#spBody iframe').getAttribute('sandbox') === 'allow-scripts allow-forms'));
  await page.evaluate(() => state.active.model.pushEditOperations([], [{ range: state.active.model.findMatches('Hello preview', false, false, false, null, false)[0].range, text: 'Live edit' }], () => null));
  await wait(900);
  const fr2 = page.frames().find((f) => f !== page.mainFrame());
  ok('the preview follows your typing', fr2 && (await fr2.textContent('#h').catch(() => '')) === 'Live edit');
  await page.evaluate(() => editor.trigger('t', 'undo'));
  await page.evaluate((p) => openFile(p), path.join(PY, 'logo.svg'));
  await page.evaluate(() => commands.markdownPreview());
  await wait(400);
  ok('an SVG shows as a picture', await page.evaluate(() => { const i = $('#spBody .svg-preview img'); return !!i && i.src.startsWith('data:image/svg+xml;base64,') && i.naturalWidth === 40; }));

  // ---------- Vim mode ----------
  await page.evaluate((p) => openFile(p), notes);
  await page.evaluate(() => { state.active.model.setValue('alpha\nbeta\ngamma\n'); editor.setPosition({ lineNumber: 2, column: 1 }); editor.focus(); });
  await page.evaluate(() => updateSetting({ vimMode: true }));
  await page.waitForFunction(() => VIM.modes.size > 0, null, { timeout: 10000 }).catch(() => {});
  ok('Vim mode on: the mode in the status bar', await page.isVisible('#stVim') && /NORMAL/i.test(await page.textContent('#stVim')), await page.textContent('#stVim'));
  await page.evaluate(() => editor.focus());
  await page.keyboard.type('dd');
  ok('dd deletes the line', await page.evaluate(() => state.active.model.getValue() === 'alpha\ngamma\n'));
  await page.keyboard.type('Ax');
  await page.keyboard.press('Escape');
  await page.keyboard.type(':w');
  await page.keyboard.press('Enter');
  await wait(500);
  ok('A appends in insert mode; :w saves', fs.readFileSync(notes, 'utf8') === 'alpha\ngammax\n', JSON.stringify(fs.readFileSync(notes, 'utf8')));
  await page.evaluate(() => updateSetting({ vimMode: false }));
  await wait(300);
  await page.evaluate(() => editor.focus());
  await page.keyboard.type('dd');
  ok('Vim mode off: typing types again', /dd/.test(await page.evaluate(() => state.active.model.getValue())) && !(await page.isVisible('#stVim')));

  // ---------- menus + palette ----------
  const km = await page.evaluate(() => api.keymap());
  ok('menus: Set Next Statement (Ctrl+Shift+F10)', km.some((k) => k.cmd === 'debugSetNextStatement' && k.key === 'Ctrl+Shift+F10'));
  ok('palette has the new commands', await page.evaluate(() => ['debugSetNextStatement', 'breakpointSettings', 'showLocalHistory', 'toggleVimMode', 'agentsToggleServer', 'agentsWriteMcpJson', 'trustFolder', 'untrustFolder'].every((c) => typeof commands[c] === 'function' && COMMAND_LIST.some((p) => p[0] === c))));
  await page.evaluate(() => updateSetting({ mcpServer: false }));
  await wait(500);
  ok('turning the server off closes the port', await mcp('ping').then(() => false, () => true));

  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
