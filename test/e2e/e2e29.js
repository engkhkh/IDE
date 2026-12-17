// Phase 29: Publish to Azure App Service (zip deploy to a Kudu stand-in), next-edit suggestions in other files,
// XLIFF editor (1.2 / 2.0, placeholders, AI translation)
const { _electron } = require('playwright');
const path = require('path'); const fs = require('fs'); const http = require('http'); const { execSync } = require('child_process');
const W = process.argv[2], APP = path.join(W, 'nova');
const EXE = process.env.NOVA_EXE;
let step = 'start';
let fails = 0;
const ok = (name, cond, extra = '') => { step = name; if (!cond) fails++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const kudu = await require(path.join(APP, 'test', 'mock-kudu.js')).start({ port: 5798, password: 'kudu&secret' });

  // the model: next edit in another file, translations
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const j = JSON.parse(body || '{}');
      calls.push(j);
      const send = (text) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ content: [{ type: 'text', text }], stop_reason: 'end_turn' })); };
      if (/NEXT edit/.test(j.system || '')) return send('{"file": "report.js", "start_line": 3, "end_line": 3, "new_text": "  return area(w, h, 1) * 2;", "reason": "area() needs the new depth"}');
      if (/You translate user-interface strings/.test(j.system || '')) {
        const keys = JSON.parse(j.messages[0].content);
        const out = {};
        for (const [k, v] of Object.entries(keys)) out[k] = k === 'greeting' ? 'Hallo <x id="INTERPOLATION" equiv-text="{{ name }}"/>!' : k === 'bye' ? 'Tschüss' : v;
        return send(`Here you go:\n${JSON.stringify(out)}`);
      }
      send('');
    });
  });
  await new Promise((r) => server.listen(5799, '127.0.0.1', r));

  const D = path.join(W, 'p29');
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(D, { recursive: true });
  execSync(`cp -r ${W}/dbgrepo/dotnet ${D}/app && cp ${W}/dbgrepo/nuget.config ${D}/`);
  fs.writeFileSync(path.join(D, 'nova-shop.PublishSettings'), `<publishData><publishProfile profileName="nova-shop - Web Deploy" publishMethod="MSDeploy" publishUrl="nova-shop.scm.azurewebsites.net:443" msdeploySite="nova-shop" userName="$nova-shop" userPWD="kudu&amp;secret" destinationAppUrl="https://nova-shop.azurewebsites.net" controlPanelLink="https://portal.azure.com" webSystem="WebSites"><databases /></publishProfile><publishProfile profileName="nova-shop - Zip Deploy" publishMethod="ZipDeploy" publishUrl="nova-shop.scm.azurewebsites.net:443" userName="$nova-shop" userPWD="kudu&amp;secret" destinationAppUrl="https://nova-shop.azurewebsites.net"><databases /></publishProfile></publishData>`);
  fs.writeFileSync(path.join(D, 'geo.js'), 'function area(w, h) {\n  return w * h;\n}\nmodule.exports = { area };\n');
  fs.writeFileSync(path.join(D, 'report.js'), "const { area } = require('./geo');\nfunction doubled(w, h) {\n  return area(w, h) * 2;\n}\nconsole.log(doubled(2, 3));\n");
  const XLF = path.join(D, 'messages.de.xlf');
  fs.writeFileSync(XLF, `<?xml version="1.0" encoding="UTF-8" ?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file source-language="en" target-language="de" datatype="plaintext" original="ng2.template">
    <body>
      <trans-unit id="greeting" datatype="html">
        <source>Hello <x id="INTERPOLATION" equiv-text="{{ name }}"/>!</source>
        <note priority="1" from="description">Shown on the home page</note>
      </trans-unit>
      <trans-unit id="save" datatype="html">
        <source>Save &amp; close</source>
        <target state="new"/>
      </trans-unit>
      <trans-unit id="title" datatype="html">
        <source>Orders</source>
        <target state="final">Bestellungen</target>
      </trans-unit>
      <trans-unit id="bye" datatype="html">
        <source>Goodbye</source>
      </trans-unit>
    </body>
  </file>
</xliff>
`);
  fs.writeFileSync(path.join(D, 'cart.fr.xlf'), `<xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0" srcLang="en" trgLang="fr">
 <file id="f1">
  <unit id="cart.count">
   <notes><note category="meaning">cart</note></notes>
   <segment state="initial"><source><ph id="1" equiv="{0}"/> items</source></segment>
   <segment state="final"><source>in your cart</source><target>dans votre panier</target></segment>
  </unit>
 </file>
</xliff>
`);

  const ud = path.join(W, 'ud29-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ intellisense: false, checkUpdatesOnStartup: false, gitInlineBlame: false, spellCheck: false, aiBaseUrl: 'http://127.0.0.1:5799', azureDeployPollMs: 200 }));
  fs.writeFileSync(path.join(ud, 'windows.json'), JSON.stringify({ folders: [] }));
  const app = await _electron.launch({ executablePath: EXE || path.join(APP, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', `--user-data-dir=${ud}`, ...(EXE ? [] : [APP])], env: { ...process.env, NOVA_TRUST_ALL: '1', ANTHROPIC_API_KEY: 'sk-test' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror after "${step}": ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console after "${step}": ${m.text().slice(0, 200)}`); });
  await page.waitForFunction(() => window.monaco && typeof editor !== 'undefined' && editor, null, { timeout: 60000 });
  const bw = await app.browserWindow(page); await bw.evaluate((w) => { w.show(); w.focus(); w.setSize(1500, 950); });
  await page.evaluate(() => { window.confirm = () => true; });
  await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); }; });
  const wait = (ms) => page.waitForTimeout(ms);
  await page.evaluate((p) => openFolder(p), D);
  await wait(2000);

  // ================= Publish to Azure App Service =================
  const PROJ = path.join(D, 'app', 'HelloDebug', 'HelloDebug.csproj');
  await page.evaluate((p) => pubOpen(p), PROJ);
  await page.waitForSelector('#pubDlg:not(.hidden)', { timeout: 8000 }).catch(() => {});
  await page.selectOption('#pubTarget', 'azure');
  await wait(200);
  const vis = await page.evaluate(() => ({ folder: $('#pubFolder').closest('.rf-row').classList.contains('hidden'), scm: !$('#pubScm').closest('.rf-row').classList.contains('hidden'), name: $('#pubName').value, hint: $('#pubHint').textContent }));
  ok('Target: Azure App Service shows the site fields (no folder)', vis.folder && vis.scm && vis.name === 'AzureProfile' && /import the publish settings/.test(vis.hint), JSON.stringify(vis));
  const imp = await page.evaluate((f) => pubImport(f), path.join(D, 'nova-shop.PublishSettings'));
  const fields = await page.evaluate(() => ({ name: $('#pubName').value, scm: $('#pubScm').value, site: $('#pubSite').value, user: $('#pubUser').value, pass: $('#pubPass').value, hint: $('#pubHint').textContent }));
  ok('Import publish settings: site, deployment URL, user, password (Zip Deploy profile)', imp && fields.name === 'nova-shop' && fields.scm === 'https://nova-shop.scm.azurewebsites.net' && fields.site === 'https://nova-shop.azurewebsites.net' && fields.user === '$nova-shop' && fields.pass === 'kudu&secret' && /saved encrypted, not in the \.pubxml/.test(fields.hint), JSON.stringify(fields));
  // the stand-in Kudu runs on plain http on this machine
  await page.fill('#pubScm', 'http://127.0.0.1:5798');
  await page.click('#pubSave');
  await wait(800);
  const px = path.join(D, 'app', 'HelloDebug', 'Properties', 'PublishProfiles', 'nova-shop.pubxml');
  const pxText = fs.existsSync(px) ? fs.readFileSync(px, 'utf8') : '';
  ok('Save Profile: a Visual Studio Azure profile (ZipDeploy), no password in it', /<WebPublishMethod>ZipDeploy<\/WebPublishMethod>/.test(pxText) && /<PublishUrl>http:\/\/127\.0\.0\.1:5798<\/PublishUrl>/.test(pxText) && /<UserName>\$nova-shop<\/UserName>/.test(pxText) && !/kudu/.test(pxText), pxText.slice(0, 200));
  const sec = fs.existsSync(path.join(ud, 'publish-secrets.json')) ? fs.readFileSync(path.join(ud, 'publish-secrets.json'), 'utf8') : '';
  ok('…the password is kept by Nova, per profile', sec.includes('nova-shop.pubxml') && !sec.includes('kudu&secret'));
  const prof = await page.$$eval('#pubProfile option', (o) => o.map((x) => x.textContent));
  ok('the profile list says what each profile is', prof.includes('nova-shop (Azure App Service)'), prof.join(' | '));
  ok('a saved password is not shown again', await page.evaluate(() => $('#pubPass').value === '' && /saved — type to change/.test($('#pubPass').placeholder)));
  await page.evaluate(() => log('@@AZ1\n'));
  await page.click('#pubGo');
  await page.waitForFunction(() => /Deployed to|Deploy failed|Publish failed/.test($('#panel-output').textContent.split('@@AZ1').pop()), null, { timeout: 240000 }).catch(() => {});
  let out = await page.evaluate(() => $('#panel-output').textContent.split('@@AZ1').pop());
  ok('Publish: dotnet publish -o obj/nova-publish/<profile>', /dotnet publish ".*HelloDebug\.csproj" -c Release -f net8\.0 -o ".*obj[\\/]nova-publish[\\/]nova-shop"/.test(out), out.slice(0, 300));
  ok('…zipped, uploaded, followed until Azure (Kudu) reports success', /Zipped \d+ files/.test(out) && /Uploading to http:\/\/127\.0\.0\.1:5798\/api\/zipdeploy/.test(out) && /Extracting the zip and copying files/.test(out) && /====== Deployed to https:\/\/nova-shop\.azurewebsites\.net \(\d+ files, [\d.]+ s\) ======/.test(out), out.slice(-600));
  const got = kudu.received[0] ? Object.keys(kudu.received[0].files) : [];
  ok('the site received the published app (HelloDebug.dll, runtimeconfig)', got.includes('HelloDebug.dll') && got.includes('HelloDebug.runtimeconfig.json') && kudu.received[0].type === 'application/zip', got.join(', '));
  ok('Open the site after publishing', (await app.evaluate(() => global.__opened)).includes('https://nova-shop.azurewebsites.net'));
  // a wrong password: the build is fine, the deployment is refused with the fix
  await page.evaluate((p) => pubOpen(p), PROJ);
  await page.waitForSelector('#pubDlg:not(.hidden)', { timeout: 8000 }).catch(() => {});
  await page.selectOption('#pubProfile', 'nova-shop');
  await wait(300);
  await page.fill('#pubPass', 'wrong');
  await page.evaluate(() => log('@@AZ2\n'));
  await page.click('#pubGo');
  await page.waitForFunction(() => /Deployed to|Deploy failed|Publish failed/.test($('#panel-output').textContent.split('@@AZ2').pop()), null, { timeout: 240000 }).catch(() => {});
  out = await page.evaluate(() => $('#panel-output').textContent.split('@@AZ2').pop());
  ok('wrong credentials: the deployment is refused, with what to check', /====== Deploy failed: the deployment credentials were refused \(HTTP 401\)\..*SCM Basic Auth Publishing Credentials/.test(out) && kudu.received.length === 1, out.slice(-400));
  ok('palette / menus unchanged: Publish...', await page.evaluate(() => typeof commands.publish === 'function'));

  // ================= next edit in another file =================
  await page.evaluate(() => updateSetting({ aiNextEdit: true }));
  await page.evaluate((p) => openFile(p), path.join(D, 'geo.js'));
  await wait(600);
  await page.evaluate(() => { editor.setPosition({ lineNumber: 1, column: 19 }); editor.focus(); });
  await page.keyboard.type(', d');
  await page.waitForFunction(() => NE.sug, null, { timeout: 15000 }).catch(() => {});
  const ne = calls.filter((c) => /NEXT edit/.test(c.system || '')).pop();
  const prompt = ne ? ne.messages[0].content : '';
  ok('the model sees the other files that use the changed function', /Other files that use the changed names:\n=== report\.js ===\n/.test(prompt) && /\s3\| {3}return area\(w, h\) \* 2;/.test(prompt), prompt.slice(prompt.indexOf('Other files'), prompt.indexOf('Other files') + 300));
  const hint = await page.evaluate(() => (document.querySelector('.ne-hint') || {}).textContent);
  ok('a suggestion in another file: a hint names it', hint === '⇥ Tab: next edit in report.js:3 — area() needs the new depth', hint);
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => state.active && /report\.js$/.test(state.active.path) && NE.sug, null, { timeout: 8000 }).catch(() => {});
  ok('Tab opens that file at the line, with old → new', await page.evaluate(() => /report\.js$/.test(state.active.path) && editor.getPosition().lineNumber === 3 && document.querySelector('.ne-new').textContent === '  return area(w, h, 1) * 2;' && /Tab to accept/.test(document.querySelector('.ne-foot').textContent)));
  await page.keyboard.press('Tab');
  await wait(300);
  ok('Tab again applies it there (unsaved)', await page.evaluate(() => editor.getModel().getLineContent(3) === '  return area(w, h, 1) * 2;' && isDirty(state.active) && !NE.sug));
  await page.evaluate(() => updateSetting({ aiNextEdit: false }));

  // ================= XLIFF =================
  await page.evaluate((p) => openFile(p), XLF);
  await page.waitForSelector('#xliffView:not(.hidden) #xlBody tr', { timeout: 8000 }).catch(() => {});
  const rows = () => page.$$eval('#xlBody tr', (r) => r.map((x) => [x.dataset.key, x.querySelector('.xl-src').textContent, x.querySelector('.xl-target').value, x.querySelector('.xl-state').value].join('|')));
  let r = await rows();
  ok('.xlf opens in the XLIFF editor: ID, source (placeholders as tags, entities as text), target, state', r.join(' / ') === 'greeting|Hello <x id="INTERPOLATION" equiv-text="{{ name }}"/>!||new / save|Save & close||new / title|Orders|Bestellungen|final / bye|Goodbye||new', r.join(' / '));
  ok('languages, progress, version', await page.textContent('#xlMsg') === 'en → de · 1 of 4 translated · XLIFF 1.2' && await page.evaluate(() => $('#xlProgress').style.width === '25%'), await page.textContent('#xlMsg'));
  ok('notes column', await page.evaluate(() => $('#xlBody tr[data-key="greeting"] .xl-notes').textContent === 'description: Shown on the home page'));
  await page.fill('#xlBody tr[data-key="save"] .xl-target', 'Speichern & schließen');
  await page.press('#xlBody tr[data-key="save"] .xl-target', 'Tab');
  await wait(300);
  let xml = await page.evaluate(() => state.active.model.getValue());
  ok('editing a target: written into the XML (escaped), state → translated, unsaved', xml.includes('<target state="translated">Speichern &amp; schließen</target>') && await page.evaluate(() => isDirty(state.active)) && await page.textContent('#xlMsg') === 'en → de · 2 of 4 translated · XLIFF 1.2');
  await page.fill('#xlBody tr[data-key="greeting"] .xl-target', 'Hallo Freund!');
  await page.press('#xlBody tr[data-key="greeting"] .xl-target', 'Tab');
  await wait(300);
  ok('a target without the source\'s placeholder is refused (marked, not written)', await page.evaluate(() => $('#xlBody tr[data-key="greeting"] .xl-target').classList.contains('xl-bad') && !state.active.model.getValue().includes('Hallo Freund')));
  await page.fill('#xlBody tr[data-key="greeting"] .xl-target', '');
  await page.check('#xlUntranslated');
  r = await rows();
  ok('Untranslated only', r.map((x) => x.split('|')[0]).join() === 'greeting,bye', r.join(' / '));
  await page.click('#xlAi');
  await page.waitForFunction(() => /4 of 4 translated/.test($('#xlMsg').textContent), null, { timeout: 15000 }).catch(() => {});
  xml = await page.evaluate(() => state.active.model.getValue());
  ok('✨ Translate with AI: placeholders kept, marked for review, a new target added where there was none', xml.includes('<target state="needs-review-translation">Hallo <x id="INTERPOLATION" equiv-text="{{ name }}"/>!</target>') && /<source>Goodbye<\/source>\n\s+<target state="needs-review-translation">Tschüss<\/target>/.test(xml) && await page.textContent('#xlMsg') === 'en → de · 4 of 4 translated · XLIFF 1.2', await page.textContent('#xlMsg'));
  const tr = calls.filter((c) => /You translate/.test(c.system || '')).pop();
  ok('…only the untranslated ones were sent, from en to de', tr && /from en to de/.test(tr.system) && Object.keys(JSON.parse(tr.messages[0].content)).join() === 'greeting,bye');
  ok('one Undo takes the AI translations back', await page.evaluate(() => { const m = state.active.model; m.undo(); const v = !m.getValue().includes('Tschüss'); m.redo(); return v; }));
  await page.evaluate(() => saveTab());
  await wait(400);
  ok('saved to disk', fs.readFileSync(XLF, 'utf8').includes('Tschüss') && fs.readFileSync(XLF, 'utf8').includes('<note priority="1" from="description">Shown on the home page</note>'));
  await page.click('#xlCode');
  ok('View Code: the XML in the editor; ▦ XLIFF Editor goes back', await page.evaluate(() => $('#xliffView').classList.contains('hidden') && !$('#xlBackToGrid').classList.contains('hidden') && editor.getModel().getLanguageId() === 'xml'));
  await page.click('#xlBackToGrid');
  ok('…back to the grid', await page.evaluate(() => !$('#xliffView').classList.contains('hidden')));
  await page.evaluate((p) => openFile(p), path.join(D, 'cart.fr.xlf'));
  await page.uncheck('#xlUntranslated');
  await wait(500);
  r = await rows();
  ok('XLIFF 2.0: one row per segment, segment states, unit notes', r.join(' / ') === 'cart.count|<ph id="1" equiv="{0}"/> items||initial / cart.count#2|in your cart|dans votre panier|final' && await page.textContent('#xlMsg') === 'en → fr · 1 of 2 translated · XLIFF 2.0' && await page.evaluate(() => $('#xlBody tr .xl-notes').textContent === 'cart'), r.join(' / '));
  await page.fill('#xlBody tr[data-key="cart.count"] .xl-target', '<ph id="1" equiv="{0}"/> articles');
  await page.press('#xlBody tr[data-key="cart.count"] .xl-target', 'Tab');
  await wait(300);
  ok('2.0: the target goes into the segment, its state to translated', await page.evaluate(() => state.active.model.getValue().includes('<segment state="translated"><source><ph id="1" equiv="{0}"/> items</source>\n<target><ph id="1" equiv="{0}"/> articles</target></segment>') || /<segment state="translated"><source><ph id="1" equiv="\{0\}"\/> items<\/source>\s*<target><ph id="1" equiv="\{0\}"\/> articles<\/target><\/segment>/.test(state.active.model.getValue())));
  ok('palette: XLIFF commands', await page.evaluate(() => ['xliffTranslateAi', 'xliffViewDesigner'].every((c) => COMMAND_LIST.some((p) => p[0] === c))));
  await page.screenshot({ path: path.join(W, 'p29.png') });
  console.log('\nPAGE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(`FAILS: ${fails}`);
  server.close();
  kudu.close();
  await app.close();
})().catch((e) => { console.error('TEST CRASHED after', step, e); process.exit(1); });
