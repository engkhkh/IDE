// Nova IDE - Publish to Azure App Service: the site's publish settings (.PublishSettings, "Download publish
// profile" in the Azure portal) give the deployment (Kudu / SCM) address and credentials; Nova builds with
// `dotnet publish -o`, zips the output and POSTs it to <scm>/api/zipdeploy?isAsync=true, then follows the
// deployment until Kudu reports it complete (status 4 = success, 3 = failed) — what Visual Studio's "Zip Deploy" does.
// Passwords are kept per profile, encrypted with safeStorage (never in the .pubxml).
'use strict';

const zlib = require('zlib');
const path = require('path');
const fsp = require('fs/promises');

// ---------------- zip (deflate, CRC-32, DOS times) ----------------
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function dosTime(d) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}
// entries: [{ name: 'a/b.dll', data: Buffer, mtime: Date }]
function zipBuffers(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name.replace(/\\/g, '/'), 'utf8');
    const raw = e.data;
    const deflated = zlib.deflateRawSync(raw, { level: 6 });
    const store = deflated.length >= raw.length;
    const body = store ? raw : deflated;
    const crc = crc32(raw);
    const { time, date } = dosTime(e.mtime || new Date());
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(store ? 0 : 8, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(store ? 0 : 8, 10);
    ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += lh.length + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
async function zipDir(dir) {
  const entries = [];
  const walk = async (d, rel) => {
    for (const e of await fsp.readdir(d, { withFileTypes: true })) {
      const full = path.join(d, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(full, r);
      else if (e.isFile()) { const st = await fsp.stat(full); entries.push({ name: r, data: await fsp.readFile(full), mtime: st.mtime }); }
    }
  };
  await walk(dir, '');
  if (!entries.length) throw new Error(`nothing to deploy: ${dir} is empty`);
  return { zip: zipBuffers(entries), files: entries.length, bytes: entries.reduce((n, e) => n + e.data.length, 0) };
}

// ---------------- .PublishSettings ----------------
const unxml = (s) => String(s).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function parsePublishSettings(xml) {
  const profiles = [];
  for (const m of String(xml).matchAll(/<publishProfile\b([^>]*?)\/?>/g)) {
    const a = {};
    for (const x of m[1].matchAll(/([\w:]+)="([^"]*)"/g)) a[x[1]] = unxml(x[2]);
    profiles.push(a);
  }
  if (!profiles.length) throw new Error('not a publish settings file (no <publishProfile>)');
  // Zip Deploy uses the same SCM host and credentials as Web Deploy
  const p = profiles.find((x) => x.publishMethod === 'ZipDeploy') || profiles.find((x) => x.publishMethod === 'MSDeploy');
  if (!p) throw new Error('no Web Deploy / Zip Deploy profile in the file (FTP only?)');
  const host = p.publishUrl.replace(/^https?:\/\//, '').replace(/:443$/, '').replace(/\/.*$/, '');
  return {
    name: (p.msdeploySite || p.profileName.replace(/\s*-\s*(Web Deploy|Zip Deploy)$/i, '')).replace(/[^\w.-]/g, '_'),
    scmUrl: `https://${host}`, siteUrl: p.destinationAppUrl || '', user: p.userName, password: p.userPWD,
    methods: profiles.map((x) => x.publishMethod)
  };
}

// ---------------- credentials ----------------
let secretsFile = null, safe = null, loaded = false;
const secrets = new Map();
async function loadSecrets() {
  if (loaded) return; loaded = true;
  if (!secretsFile) return;
  try { for (const [k, v] of Object.entries(JSON.parse(await fsp.readFile(secretsFile, 'utf8')))) secrets.set(k, v); } catch {}
}
async function setPassword(key, pw) {
  await loadSecrets();
  if (pw == null || pw === '') secrets.delete(key);
  else secrets.set(key, safe && safe.isEncryptionAvailable() ? { enc: safe.encryptString(pw).toString('base64') } : { b64: Buffer.from(pw).toString('base64') });
  if (secretsFile) await fsp.writeFile(secretsFile, JSON.stringify(Object.fromEntries(secrets)));
}
async function getPassword(key) {
  await loadSecrets();
  const v = secrets.get(key);
  if (!v) return null;
  try { return v.enc ? safe.decryptString(Buffer.from(v.enc, 'base64')) : Buffer.from(v.b64, 'base64').toString(); } catch { return null; }
}

// ---------------- zip deploy ----------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function deploy({ scmUrl, user, password, dir, onProgress = () => {}, pollMs = 2000, timeoutMs = 15 * 60000 }) {
  if (!scmUrl || !user || !password) return { error: 'the deployment address, user name and password are needed (import the publish settings from the Azure portal)' };
  const started = Date.now();
  const auth = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  const scm = scmUrl.replace(/\/+$/, '');
  let z;
  try { z = await zipDir(dir); } catch (e) { return { error: e.message }; }
  onProgress(`Zipped ${z.files} files (${(z.zip.length / 1048576).toFixed(1)} MB)`);
  onProgress(`Uploading to ${scm}/api/zipdeploy ...`);
  let res;
  try {
    res = await fetch(`${scm}/api/zipdeploy?isAsync=true`, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/zip', 'User-Agent': 'NovaIDE' }, body: z.zip });
  } catch (e) { return { error: `can't reach ${scm}: ${e.cause ? e.cause.message || e.cause.code : e.message}` }; }
  if (res.status === 401 || res.status === 403) return { error: `the deployment credentials were refused (HTTP ${res.status}). If they are right, basic authentication may be off for the app: turn on "SCM Basic Auth Publishing Credentials" in the Azure portal, then download the publish profile again.` };
  if (res.status !== 202 && res.status !== 200) return { error: `zip deploy failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}` };
  const where = res.headers.get('location') || `${scm}/api/deployments/latest`;
  await res.text().catch(() => {});
  // follow the deployment
  let last = '';
  while (Date.now() - started < timeoutMs) {
    await sleep(pollMs);
    let d;
    try {
      const r = await fetch(where, { headers: { Authorization: auth, Accept: 'application/json' } });
      if (!r.ok) { if (r.status === 404 || r.status === 202) continue; return { error: `deployment status: HTTP ${r.status}` }; }
      d = await r.json();
    } catch (e) { return { error: `deployment status: ${e.message}` }; }
    const text = d.progress || d.status_text || '';
    if (text && text !== last) { onProgress(text); last = text; }
    if (d.complete || d.status === 3 || d.status === 4) {
      if (d.status === 4) return { ok: true, id: d.id, files: z.files, bytes: z.zip.length, ms: Date.now() - started };
      // failed: the deployment log says why
      let why = d.status_text || 'failed';
      try {
        const lr = await fetch(d.log_url || `${scm}/api/deployments/${d.id}/log`, { headers: { Authorization: auth, Accept: 'application/json' } });
        if (lr.ok) { const log = await lr.json(); const msgs = (Array.isArray(log) ? log : []).map((x) => x.message).filter(Boolean); if (msgs.length) why = msgs.slice(-3).join(' | '); }
      } catch {}
      return { error: `the deployment failed: ${why}`, id: d.id };
    }
  }
  return { error: 'the deployment did not finish in time (it may still be running: see the Deployment Center in the Azure portal)' };
}

module.exports = {
  crc32, zipBuffers, zipDir, parsePublishSettings, deploy, setPassword, getPassword,
  init({ app, safeStorage }) { safe = safeStorage || null; secretsFile = path.join(app.getPath('userData'), 'publish-secrets.json'); loaded = false; secrets.clear(); },
  register({ ipcMain, app, send }) {
    try { module.exports.init({ app, safeStorage: require('electron').safeStorage }); } catch { /* unit tests */ }
    ipcMain.handle('azure:parseSettings', async (_e, file) => { try { return parsePublishSettings(await fsp.readFile(file, 'utf8')); } catch (e) { return { error: e.message }; } });
    ipcMain.handle('azure:setPassword', (_e, key, pw) => setPassword(key, pw).then(() => true));
    ipcMain.handle('azure:hasPassword', async (_e, key) => !!(await getPassword(key)));
    ipcMain.handle('azure:deploy', async (_e, o) => {
      const password = o.password || await getPassword(o.key);
      return deploy({ ...o, password, onProgress: (text) => send('azure:progress', { key: o.key, text }) });
    });
  }
};
