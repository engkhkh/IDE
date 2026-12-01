// A stand-in for an Azure App Service's Kudu (SCM) site, for tests (not packaged): POST /api/zipdeploy?isAsync=true
// with Basic auth -> 202 + Location; GET /api/deployments/<id> reports building, then success (status 4) or, when
// the zip has no .dll / the "fail" option is set, failure (status 3) with a log. The zip is read with yauzl.
'use strict';

const http = require('http');
const yauzl = require('yauzl');

function unzip(buf) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      const files = {};
      zip.readEntry();
      zip.on('entry', (e) => {
        zip.openReadStream(e, (er, s) => {
          if (er) return reject(er);
          const parts = [];
          s.on('data', (d) => parts.push(d));
          s.on('end', () => { files[e.fileName] = Buffer.concat(parts); zip.readEntry(); });
        });
      });
      zip.on('end', () => resolve(files));
      zip.on('error', reject);
    });
  });
}

function start({ user = '$nova-shop', password = 'kudu-secret', port = 0, fail = false } = {}) {
  const deployments = new Map();
  const received = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization || '';
    const ok = auth === `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
    const chunks = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', async () => {
      const u = new URL(req.url, 'http://x');
      if (!ok) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="site"' }); res.end('Unauthorized'); return; }
      if (req.method === 'POST' && u.pathname === '/api/zipdeploy') {
        let files;
        try { files = await unzip(Buffer.concat(chunks)); } catch (e) { res.writeHead(400); res.end(`bad zip: ${e.message}`); return; }
        const id = `dep${++n}`;
        received.push({ id, files, async: u.searchParams.get('isAsync'), type: req.headers['content-type'] });
        const bad = fail || !Object.keys(files).some((f) => /\.dll$/.test(f));
        deployments.set(id, { polls: 0, bad });
        res.writeHead(202, { Location: `http://127.0.0.1:${server.address().port}/api/deployments/${id}` });
        res.end();
        return;
      }
      const m = u.pathname.match(/^\/api\/deployments\/(\w+)(\/log)?$/);
      if (req.method === 'GET' && m && deployments.has(m[1])) {
        const d = deployments.get(m[1]);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (m[2]) { res.end(JSON.stringify([{ message: 'Extracting zip' }, { message: d.bad ? 'Error: the app could not start (no entry assembly found)' : 'Deployment successful.' }])); return; }
        d.polls++;
        if (d.polls < 2) res.end(JSON.stringify({ id: m[1], status: 1, status_text: 'Building and deploying', progress: 'Extracting the zip and copying files', complete: false }));
        else res.end(JSON.stringify({ id: m[1], status: d.bad ? 3 : 4, status_text: d.bad ? 'Deployment failed' : '', complete: true, log_url: `http://127.0.0.1:${server.address().port}/api/deployments/${m[1]}/log` }));
        return;
      }
      res.writeHead(404); res.end();
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port, received, deployments, close: () => server.close() })));
}

module.exports = { start, unzip };
if (require.main === module) start({ port: +process.argv[2] || 0 }).then((k) => console.log(`listening ${k.port}`));
