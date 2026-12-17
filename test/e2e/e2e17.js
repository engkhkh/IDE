// Phase 17: .NET Hot Reload (dotnet watch): start, apply on save / Alt+F10, build errors, rude edit restart, stop
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const D = path.join(W, 'p17', 'hot');
  fs.rmSync(path.join(W, 'p17'), { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  fs.mkdirSync(path.join(W, 'p17', 'plain'));
  fs.writeFileSync(path.join(W, 'p17', 'plain', 'notes.txt'), 'nothing to run\n');
  fs.writeFileSync(path.join(D, 'nuget.config'), '<?xml version="1.0" encoding="utf-8"?><configuration><packageSources><clear /></packageSources></configuration>');
  fs.writeFileSync(path.join(D, 'hot.csproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
  const prog = path.join(D, 'Program.cs');
  const original = [
    'for (int i = 0; i < 2000; i++)',
    '{',
    '    Console.WriteLine(Greeter.Message(i));',
    '    Thread.Sleep(300);',
    '}',
    '',
    'static class Greeter',
    '{',
    '    public static string Message(int i) => $"hello {i}";',
    '}',
    ''
  ].join('\n');
  fs.writeFileSync(prog, original);
  execSync('dotnet build -nologo -v q', { cwd: D, stdio: 'ignore' });

  const ud = path.join(W, 'ud17-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  const wait = (ms) => page.waitForTimeout(ms);
  const runOut = () => page.evaluate(() => $('#panel-output').innerText.split('Run started').pop());
  const waitOut = (re, ms = 60000) => page.waitForFunction((src) => new RegExp(src).test($('#panel-output').innerText.split('Run started').pop()), re.source, { timeout: ms, polling: 250 }).then(() => true, () => false);
  const waitState = (st, ms = 60000) => page.waitForFunction((s) => HR.state === s, st, { timeout: ms, polling: 200 }).then(() => true, () => false);
  const setCode = (fn) => page.evaluate((src) => { const m = editor.getModel(); m.pushEditOperations([], [{ range: m.getFullModelRange(), text: new Function('t', src)(m.getValue()) }], () => null); }, fn);

  const menu = await app.evaluate(({ Menu }) => { const d = Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'Debug'); return d.submenu.items.map((i) => `${i.label}|${i.accelerator || ''}`); });
  ok('Debug menu: Start With Hot Reload, Apply Code Changes (Alt+F10)', menu.some((m) => /^Start With Hot Reload\|/.test(m)) && menu.some((m) => /^Apply Code Changes \(Hot Reload\)\|/.test(m)), menu.filter((m) => /Hot/.test(m)).join(', '));

  // no .NET project: a clear message
  await page.evaluate((p) => openFolder(p), path.join(W, 'p17', 'plain'));
  await wait(500);
  await page.evaluate(() => commands.hotReloadStart());
  ok('no .NET project: Hot Reload explains what it needs', await page.evaluate(() => /Hot Reload needs a \.NET/.test($('#stMsg').textContent) && HR.runId == null));

  await page.evaluate((p) => openFolder(p), D);
  await page.waitForFunction(() => state.project && state.project.type === 'dotnet' && state.project.startup, null, { timeout: 30000 }).catch(() => {});
  await page.evaluate((p) => openFile(p), prog);
  await wait(500);
  ok('🔥 toolbar button, not active yet', await page.evaluate(() => !$('#btnHotReload').classList.contains('active') && /Start With Hot Reload/.test($('#btnHotReload').title)));

  // start
  await page.keyboard.press('Alt+Shift+F5');
  const started = await waitState('ready', 120000);
  ok('Alt+Shift+F5: the app starts under dotnet watch', started && /dotnet watch --non-interactive --project ".*hot\.csproj" run/.test(await page.evaluate(() => $('#panel-output').innerText)), await page.evaluate(() => HR.state));
  ok('status bar: Hot Reload ready, button active', await page.evaluate(() => /Hot Reload: ready/.test($('#stHot').textContent) && $('#btnHotReload').classList.contains('active')));
  ok('the app prints its output', await waitOut(/hello \d+/));
  ok('Output has no terminal color codes', !(await page.evaluate(() => /\x1b\[/.test($('#panel-output').textContent))));

  // edit + Alt+F10 (save and apply)
  await setCode("return t.replace('hello {i}', 'HOT {i}')");
  ok('edited, not saved yet', await page.evaluate(() => isDirty(state.active)));
  await page.keyboard.press('Alt+F10');
  const applied = await waitState('applied', 60000);
  ok('Alt+F10 saves and applies the change', applied && await page.evaluate(() => !isDirty(state.active) && HR.applied === 1));
  ok('the running app uses the new code (no restart)', await waitOut(/HOT \d+/) && /hello \d+[\s\S]*HOT \d+/.test(await runOut()) && !/Started[\s\S]*Started/.test(await runOut()));

  // build error: Error List, the app keeps running
  await setCode("return t.replace('$\"HOT {i}\";', '$\"HOT {i}\" +;')");
  await page.keyboard.press('Control+s');
  const errState = await waitState('errors', 60000);
  const errs = await page.evaluate(() => state.errors.filter((e) => e.sev === 'error').map((e) => `${baseName(e.file)}:${e.line} ${e.code}`));
  ok('compile error: status shows it, Error List has it', errState && errs.some((e) => /^Program\.cs:9 CS\d+/.test(e)) && /build errors/.test(await page.textContent('#stHot')), errs.join(', '));
  const before = (await runOut()).match(/HOT (\d+)/g) || [];
  await wait(1200);
  const after = (await runOut()).match(/HOT (\d+)/g) || [];
  ok('the app keeps running the last good code', after.length > before.length);
  // fix it
  await setCode("return t.replace('$\"HOT {i}\" +;', '$\"FIXED {i}\";')");
  await page.keyboard.press('Control+s');
  const fixed = await waitState('applied', 60000);
  ok('fix: errors cleared, change applied', fixed && await page.evaluate(() => state.errors.filter((e) => e.sev === 'error').length === 0) && await waitOut(/FIXED \d+/));

  // rude edit: restart
  await setCode("return t.replace('static class Greeter', 'abstract class Greeter')");
  await page.keyboard.press('Control+s');
  const rude = await page.waitForFunction(() => HR.events.some((e) => e.kind === 'rude'), null, { timeout: 60000, polling: 200 }).then(() => true, () => false);
  ok('rude edit: reported', rude);
  const restarted = await page.waitForFunction(() => HR.state === 'ready' && HR.events.some((e) => e.text === 'App restarted'), null, { timeout: 120000, polling: 250 }).then(() => true, () => false);
  ok('rude edit: the app restarts with the change', restarted && /FIXED 0\b/.test((await runOut()).split(/rude edit/i).pop()));

  // status popup
  await page.click('#stHot');
  const items = await page.$$eval('#ctxMenu > div', (d) => d.map((x) => x.textContent));
  ok('status popup: actions + recent events', items.includes('Apply Code Changes (Alt+F10)') && items.some((x) => /Changes applied/.test(x)) && items.some((x) => /Rude edit/.test(x)), items.slice(0, 6).join(' | '));
  await page.keyboard.press('Escape');
  await page.mouse.click(700, 400);
  await page.screenshot({ path: path.join(W, 'p17-hotreload.png') });

  // stop: dotnet watch and the app end
  await page.evaluate(() => commands.stop());
  const stopped = await page.waitForFunction(() => HR.runId == null && !state.runId, null, { timeout: 30000, polling: 200 }).then(() => true, () => false);
  ok('Stop ends the Hot Reload session', stopped && await page.evaluate(() => /stopped/.test($('#stHot').textContent) && !$('#btnHotReload').classList.contains('active')));
  await wait(1500);
  let left = '';
  try { left = execSync(`pgrep -af "${D}|hot.dll|dotnet-watch" || true`).toString().trim(); } catch { /* */ }
  ok('no dotnet watch / app processes left', !left.split('\n').filter((l) => l && !/pgrep/.test(l)).length, left);
  // 🔥 button starts again when nothing runs
  await page.click('#btnHotReload');
  ok('🔥 button starts Hot Reload', await waitState('ready', 120000));
  await page.evaluate(() => commands.stop());
  await page.waitForFunction(() => HR.runId == null, null, { timeout: 30000, polling: 200 }).catch(() => {});
  fs.writeFileSync(prog, original);

  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
