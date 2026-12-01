// Phase 29: Publish to Azure App Service (zip writer, .PublishSettings, zip deploy against test/mock-kudu.js,
// Azure .pubxml), next-edit symbols for other files, XLIFF text edits (1.2 and 2.0, inline placeholders)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const az = require('../main/azuredeploy');
const kudu = require('./mock-kudu');
const J = (x) => JSON.parse(JSON.stringify(x));
const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8');
const fnSrc = (file, name) => { const t = src(file); let i = t.indexOf(`function ${name}(`); if (i < 0) i = t.indexOf(`const ${name} =`); assert.ok(i >= 0, name); const end = t.indexOf('\n}\n', i); const line = t.indexOf(';\n', i); return t.slice(i, t.startsWith('const', i) && line < end ? line + 2 : end + 2); };

test('zip writer: CRC-32, deflate, folders, read back by a real unzipper', async () => {
  assert.strictEqual(az.crc32(Buffer.from('123456789')), 0xcbf43926);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-zip-'));
  fs.mkdirSync(path.join(dir, 'wwwroot', 'css'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'App.dll'), Buffer.from([0x4d, 0x5a, 0, 1, 2, 3, 255]));
  fs.writeFileSync(path.join(dir, 'appsettings.json'), JSON.stringify({ a: 'x'.repeat(5000) }));
  fs.writeFileSync(path.join(dir, 'wwwroot', 'css', 'site.css'), 'body { color: red }');
  fs.writeFileSync(path.join(dir, 'wwwroot', 'empty.txt'), '');
  const z = await az.zipDir(dir);
  assert.deepStrictEqual([z.files, z.zip.length < z.bytes], [4, true]);
  const files = await kudu.unzip(z.zip);
  assert.deepStrictEqual(Object.keys(files).sort(), ['App.dll', 'appsettings.json', 'wwwroot/css/site.css', 'wwwroot/empty.txt']);
  assert.deepStrictEqual([...files['App.dll']], [0x4d, 0x5a, 0, 1, 2, 3, 255]);
  assert.strictEqual(files['wwwroot/css/site.css'].toString(), 'body { color: red }');
  await assert.rejects(az.zipDir(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-empty-'))), /is empty/);
});

const SETTINGS = `<publishData>
  <publishProfile profileName="nova-shop - Web Deploy" publishMethod="MSDeploy" publishUrl="nova-shop.scm.azurewebsites.net:443" msdeploySite="nova-shop" userName="$nova-shop" userPWD="kudu&amp;secret" destinationAppUrl="https://nova-shop.azurewebsites.net" SQLServerDBConnectionString="" hostingProviderForumLink="" controlPanelLink="https://portal.azure.com" webSystem="WebSites"><databases /></publishProfile>
  <publishProfile profileName="nova-shop - FTP" publishMethod="FTP" publishUrl="ftps://waws-prod.ftp.azurewebsites.windows.net/site/wwwroot" ftpPassiveMode="True" userName="nova-shop\\$nova-shop" userPWD="kudu&amp;secret" destinationAppUrl="https://nova-shop.azurewebsites.net"><databases /></publishProfile>
  <publishProfile profileName="nova-shop - Zip Deploy" publishMethod="ZipDeploy" publishUrl="nova-shop.scm.azurewebsites.net:443" userName="$nova-shop" userPWD="kudu&amp;secret" destinationAppUrl="https://nova-shop.azurewebsites.net"><databases /></publishProfile>
</publishData>`;
test('.PublishSettings: the Zip Deploy profile (Web Deploy works too), entities, FTP-only refused', () => {
  assert.deepStrictEqual(az.parsePublishSettings(SETTINGS), { name: 'nova-shop', scmUrl: 'https://nova-shop.scm.azurewebsites.net', siteUrl: 'https://nova-shop.azurewebsites.net', user: '$nova-shop', password: 'kudu&secret', methods: ['MSDeploy', 'FTP', 'ZipDeploy'] });
  assert.strictEqual(az.parsePublishSettings(SETTINGS.replace(/<publishProfile profileName="nova-shop - Zip[\s\S]*?<\/publishProfile>/, '')).scmUrl, 'https://nova-shop.scm.azurewebsites.net');
  assert.throws(() => az.parsePublishSettings('<publishData><publishProfile publishMethod="FTP" publishUrl="ftps://x" /></publishData>'), /no Web Deploy \/ Zip Deploy profile/);
  assert.throws(() => az.parsePublishSettings('<root/>'), /not a publish settings file/);
});

test('zip deploy: upload, follow the deployment (progress), success / failure with the log / wrong password', async () => {
  const k = await kudu.start({ password: 'kudu&secret' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-dep-'));
  fs.writeFileSync(path.join(dir, 'Shop.dll'), 'MZ');
  fs.writeFileSync(path.join(dir, 'web.config'), '<configuration/>');
  const scmUrl = `http://127.0.0.1:${k.port}/`;
  try {
    const progress = [];
    const r = await az.deploy({ scmUrl, user: '$nova-shop', password: 'kudu&secret', dir, pollMs: 30, onProgress: (t) => progress.push(t) });
    assert.deepStrictEqual([r.ok, r.id, r.files], [true, 'dep1', 2]);
    assert.deepStrictEqual(progress.map((p) => p.replace(/\(.*\)/, '()')), ['Zipped 2 files ()', `Uploading to http://127.0.0.1:${k.port}/api/zipdeploy ...`, 'Extracting the zip and copying files']);
    assert.deepStrictEqual([Object.keys(k.received[0].files).sort().join(), k.received[0].async, k.received[0].type], ['Shop.dll,web.config', 'true', 'application/zip']);
    fs.unlinkSync(path.join(dir, 'Shop.dll'));
    const bad = await az.deploy({ scmUrl, user: '$nova-shop', password: 'kudu&secret', dir, pollMs: 30 });
    assert.strictEqual(bad.error, 'the deployment failed: Extracting zip | Error: the app could not start (no entry assembly found)');
    const denied = await az.deploy({ scmUrl, user: '$nova-shop', password: 'nope', dir, pollMs: 30 });
    assert.match(denied.error, /credentials were refused \(HTTP 401\).*SCM Basic Auth Publishing Credentials/);
    assert.match((await az.deploy({ scmUrl, user: '', password: '', dir })).error, /are needed/);
    assert.match((await az.deploy({ scmUrl: 'http://127.0.0.1:59998', user: 'u', password: 'p', dir })).error, /can't reach http:\/\/127\.0\.0\.1:59998: .*ECONNREFUSED/);
  } finally { k.close(); }
});

test('passwords per profile, not in the .pubxml', async () => {
  az.init({ app: { getPath: () => fs.mkdtempSync(path.join(os.tmpdir(), 'nova-azpw-')) } });
  await az.setPassword('/p/Properties/PublishProfiles/shop.pubxml', 's3cret');
  assert.strictEqual(await az.getPassword('/p/Properties/PublishProfiles/shop.pubxml'), 's3cret');
  await az.setPassword('/p/Properties/PublishProfiles/shop.pubxml', '');
  assert.strictEqual(await az.getPassword('/p/Properties/PublishProfiles/shop.pubxml'), null);
});

test('Azure App Service .pubxml: written like Visual Studio\'s, read back', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fnSrc('publish.js', 'pubParse')}\n${fnSrc('publish.js', 'pubEsc')}\n${fnSrc('publish.js', 'pubXml')}\nthis.parse = pubParse; this.xml = pubXml;`, ctx);
  const p = { target: 'azure', scmUrl: 'https://nova-shop.scm.azurewebsites.net', siteUrl: 'https://nova-shop.azurewebsites.net', user: '$nova-shop', launch: true, configuration: 'Release', framework: 'net8.0', runtime: '', selfContained: false };
  const x = ctx.xml(p);
  for (const t of ['<WebPublishMethod>ZipDeploy</WebPublishMethod>', '<PublishProvider>AzureWebSite</PublishProvider>', '<PublishUrl>https://nova-shop.scm.azurewebsites.net</PublishUrl>', '<UserName>$nova-shop</UserName>', '<SiteUrlToLaunchAfterPublish>https://nova-shop.azurewebsites.net</SiteUrlToLaunchAfterPublish>']) assert.ok(x.includes(t), t);
  assert.ok(!/Password|PWD>/i.test(x.replace(/_SavePWD/g, '')));
  const back = J(ctx.parse(x));
  assert.deepStrictEqual([back.target, back.scmUrl, back.siteUrl, back.user, back.launch, back.framework, back.publishDir], ['azure', p.scmUrl, p.siteUrl, p.user, true, 'net8.0', '']);
  assert.strictEqual(ctx.parse('<Project><PropertyGroup><PublishDir>bin\\x\\</PublishDir></PropertyGroup></Project>').target, 'folder');
});

test('next edit: the names an edit is about (declared, added, removed), for the search in other files', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${src('nextedit.js').match(/const NE_KEYWORDS = [^\n]+/)[0]}\n${fnSrc('nextedit.js', 'neSymbols')}\nthis.f = neSymbols;`, ctx);
  const f = (before, after) => J(ctx.f([{ before: [before], after: [after] }]));
  assert.deepStrictEqual(f('function area(w, h) {', 'function area(w, h, depth) {'), ['area', 'depth']);
  assert.deepStrictEqual(f('    public decimal Total(Order o)', '    public decimal TotalWithTax(Order o)'), ['TotalWithTax', 'Total']);
  assert.deepStrictEqual(f('const cfg = load();', 'const config = load();'), ['config', 'cfg']);
  assert.deepStrictEqual(f('x = 1', 'x = 2'), []);
});

test('XLIFF: text <-> XML with placeholders; targets set in 1.2 and 2.0 (state, new target, the rest untouched)', () => {
  const ctx = {};
  vm.createContext(ctx);
  const t = src('xliff.js');
  vm.runInContext(`${t.match(/const XL_INLINE = [^\n]+/)[0]}\n${t.match(/const xlEsc = [^\n]+/)[0]}\n${t.match(/const xlUnesc = [^\n]+/)[0]}\n${fnSrc('xliff.js', 'xlToText')}\n${fnSrc('xliff.js', 'xlToXml')}\n${t.match(/const xlTags = [^\n]+/)[0]}\n${t.match(/const xlRe = [^\n]+/)[0]}\n${fnSrc('xliff.js', 'xlSetTarget')}\nthis.toText = xlToText; this.toXml = xlToXml; this.tags = xlTags; this.set = xlSetTarget;`, ctx);
  assert.strictEqual(ctx.toText('Hello <x id="INTERPOLATION" equiv-text="{{ name }}"/> &amp; welcome &lt;3'), 'Hello <x id="INTERPOLATION" equiv-text="{{ name }}"/> & welcome <3');
  assert.strictEqual(ctx.toXml('Hallo <x id="INTERPOLATION" equiv-text="{{ name }}"/> & willkommen <3'), 'Hallo <x id="INTERPOLATION" equiv-text="{{ name }}"/> &amp; willkommen &lt;3');
  assert.deepStrictEqual(J(ctx.tags('a <ph id="1"/> b <x id="2"/>')), ['<ph id="1"/>', '<x id="2"/>']);
  const v1 = `<?xml version="1.0" encoding="UTF-8" ?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file source-language="en" target-language="de" datatype="plaintext" original="ng2.template">
    <body>
      <trans-unit id="greeting" datatype="html">
        <source>Hello <x id="INTERPOLATION" equiv-text="{{ name }}"/>!</source>
        <note priority="1" from="description">Shown on the home page</note>
      </trans-unit>
      <trans-unit id="save" datatype="html">
        <source>Save</source>
        <target state="new"/>
      </trans-unit>
    </body>
  </file>
</xliff>
`;
  let x = ctx.set(v1, false, 'greeting', 0, 'Hallo <x id="INTERPOLATION" equiv-text="{{ name }}"/> & Co!', 'translated');
  assert.ok(x.includes('        <source>Hello <x id="INTERPOLATION" equiv-text="{{ name }}"/>!</source>\n        <target state="translated">Hallo <x id="INTERPOLATION" equiv-text="{{ name }}"/> &amp; Co!</target>\n        <note priority="1"'), x);
  x = ctx.set(x, false, 'save', 0, 'Speichern', 'translated');
  assert.ok(x.includes('<target state="translated">Speichern</target>'));
  x = ctx.set(x, false, 'save', 0, 'Sichern', 'signed-off');
  assert.ok(x.includes('<target state="signed-off">Sichern</target>'));
  assert.strictEqual(x.replace(/\n\s*<target[^\n]*/g, ''), v1.replace(/\n\s*<target[^\n]*/g, ''), 'nothing else changed');
  const v2 = `<xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0" srcLang="en" trgLang="fr">
 <file id="f1">
  <unit id="cart.count">
   <notes><note category="meaning">cart</note></notes>
   <segment state="initial">
    <source><ph id="1" equiv="{0}"/> items</source>
   </segment>
   <segment>
    <source>in your cart</source>
    <target>dans le panier</target>
   </segment>
  </unit>
 </file>
</xliff>`;
  let y = ctx.set(v2, true, 'cart.count', 0, '<ph id="1" equiv="{0}"/> articles', 'translated');
  assert.ok(y.includes('<segment state="translated">\n    <source><ph id="1" equiv="{0}"/> items</source>\n    <target><ph id="1" equiv="{0}"/> articles</target>'), y);
  y = ctx.set(y, true, 'cart.count', 1, 'dans votre panier', 'reviewed');
  assert.ok(y.includes('<segment state="reviewed">\n    <source>in your cart</source>\n    <target>dans votre panier</target>'), y);
  assert.strictEqual(ctx.set(v2, true, 'nope', 0, 'x', 'translated'), v2);
});

test('.NET diagnostic sockets: a stale socket left for a reused pid does not hide the live one', { skip: process.platform === 'win32' }, async () => {
  const ep = require('../main/eventpipe');
  const net = require('net');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-diag-'));
  const old = process.env.TMPDIR;
  process.env.TMPDIR = dir;
  const pid = 424242;
  // the dead process's socket sorts last by name (what 0.28 picked) and is older
  const stale = path.join(dir, `dotnet-diagnostic-${pid}-999999-socket`);
  fs.writeFileSync(stale, '');
  fs.utimesSync(stale, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  const live = path.join(dir, `dotnet-diagnostic-${pid}-100000-socket`);
  const server = net.createServer((s) => s.end());
  await new Promise((r) => server.listen(live, r));
  try {
    assert.deepStrictEqual(await ep.listenAddresses(pid), [live, stale]);
    assert.deepStrictEqual(J(await ep.findDotnet([pid])), { pid, address: live });
    // newest-first order alone isn't trusted: a live socket that is older still wins over a dead newer one
    fs.utimesSync(stale, new Date(), new Date(Date.now() + 60000));
    assert.deepStrictEqual(J(await ep.findDotnet([pid])), { pid, address: live });
    assert.strictEqual(await ep.findDotnet([pid + 1]), null);
  } finally { server.close(); if (old === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = old; }
});
