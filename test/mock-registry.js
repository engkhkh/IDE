// Nova IDE tests - a small container registry (Docker Registry HTTP API v2 / OCI distribution) kept in memory:
// blob uploads (POST + PATCH + PUT, monolithic POST?digest, cross-repo mount), manifests by tag or digest,
// tags/list and _catalog, optional Basic auth. `docker push` / `docker pull` and the .NET SDK's container
// tooling talk to it over plain HTTP (localhost registries need no TLS). Not packaged.
// Usage: node mock-registry.js <port> [user:password]   ·   require: start({ port, auth }) -> { server, port, store }
'use strict';
const http = require('http');
const crypto = require('crypto');

function start({ port = 0, auth = null } = {}) {
  const store = { blobs: new Map(), manifests: new Map(), tags: new Map(), uploads: new Map(), log: [] };
  const sha = (buf) => `sha256:${crypto.createHash('sha256').update(buf).digest('hex')}`;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://x');
      store.log.push(`${req.method} ${url.pathname}`);
      const send = (code, headers = {}, data = '') => { res.writeHead(code, { 'Docker-Distribution-API-Version': 'registry/2.0', ...headers }); res.end(req.method === 'HEAD' ? undefined : data); };
      const err = (code, c, msg) => send(code, { 'Content-Type': 'application/json' }, JSON.stringify({ errors: [{ code: c, message: msg }] }));
      if (auth) {
        const h = req.headers.authorization || '';
        if (h !== `Basic ${Buffer.from(auth).toString('base64')}`) return send(401, { 'WWW-Authenticate': 'Basic realm="nova-test"', 'Content-Type': 'application/json' }, JSON.stringify({ errors: [{ code: 'UNAUTHORIZED', message: 'authentication required' }] }));
      }
      const p = url.pathname;
      if (p === '/v2/' || p === '/v2') return send(200, { 'Content-Type': 'application/json' }, '{}');
      if (p === '/v2/_catalog') return send(200, { 'Content-Type': 'application/json' }, JSON.stringify({ repositories: [...new Set([...store.tags.keys()].map((k) => k.split(':')[0]))].sort() }));
      let m = /^\/v2\/(.+)\/blobs\/uploads\/?([^/]*)$/.exec(p);
      if (m) {
        const [, name, id] = m;
        if (req.method === 'POST') {
          const mount = url.searchParams.get('mount');
          if (mount && store.blobs.has(mount)) return send(201, { Location: `/v2/${name}/blobs/${mount}`, 'Docker-Content-Digest': mount, 'Content-Length': '0' });
          const digest = url.searchParams.get('digest');
          if (digest) {
            if (sha(body) !== digest) return err(400, 'DIGEST_INVALID', 'digest mismatch');
            store.blobs.set(digest, body);
            return send(201, { Location: `/v2/${name}/blobs/${digest}`, 'Docker-Content-Digest': digest, 'Content-Length': '0' });
          }
          const uuid = crypto.randomUUID();
          store.uploads.set(uuid, []);
          return send(202, { Location: `/v2/${name}/blobs/uploads/${uuid}`, 'Docker-Upload-UUID': uuid, Range: '0-0', 'Content-Length': '0' });
        }
        const up = store.uploads.get(id);
        if (!up) return err(404, 'BLOB_UPLOAD_UNKNOWN', 'upload unknown');
        if (body.length) up.push(body);
        const size = up.reduce((a, b) => a + b.length, 0);
        if (req.method === 'PATCH') return send(202, { Location: `/v2/${name}/blobs/uploads/${id}`, 'Docker-Upload-UUID': id, Range: `0-${Math.max(0, size - 1)}`, 'Content-Length': '0' });
        if (req.method === 'PUT') {
          const all = Buffer.concat(up);
          const digest = url.searchParams.get('digest');
          if (sha(all) !== digest) return err(400, 'DIGEST_INVALID', 'digest mismatch');
          store.blobs.set(digest, all);
          store.uploads.delete(id);
          return send(201, { Location: `/v2/${name}/blobs/${digest}`, 'Docker-Content-Digest': digest, 'Content-Length': '0' });
        }
        if (req.method === 'DELETE') { store.uploads.delete(id); return send(204); }
        if (req.method === 'GET') return send(204, { Location: `/v2/${name}/blobs/uploads/${id}`, Range: `0-${Math.max(0, size - 1)}`, 'Docker-Upload-UUID': id });
      }
      m = /^\/v2\/(.+)\/blobs\/(sha256:[0-9a-f]{64})$/.exec(p);
      if (m) {
        const b = store.blobs.get(m[2]);
        if (!b) return err(404, 'BLOB_UNKNOWN', 'blob unknown');
        return send(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(b.length), 'Docker-Content-Digest': m[2] }, b);
      }
      m = /^\/v2\/(.+)\/manifests\/([^/]+)$/.exec(p);
      if (m) {
        const [, name, ref] = m;
        if (req.method === 'PUT') {
          const digest = sha(body);
          store.manifests.set(digest, { type: req.headers['content-type'] || 'application/vnd.docker.distribution.manifest.v2+json', body });
          if (!ref.startsWith('sha256:')) store.tags.set(`${name}:${ref}`, digest);
          return send(201, { Location: `/v2/${name}/manifests/${digest}`, 'Docker-Content-Digest': digest, 'Content-Length': '0' });
        }
        const digest = ref.startsWith('sha256:') ? ref : store.tags.get(`${name}:${ref}`);
        const man = digest && store.manifests.get(digest);
        if (!man) return err(404, 'MANIFEST_UNKNOWN', `manifest unknown: ${name}:${ref}`);
        return send(200, { 'Content-Type': man.type, 'Content-Length': String(man.body.length), 'Docker-Content-Digest': digest }, man.body);
      }
      m = /^\/v2\/(.+)\/tags\/list$/.exec(p);
      if (m) {
        const tags = [...store.tags.keys()].filter((k) => k.startsWith(`${m[1]}:`)).map((k) => k.slice(m[1].length + 1));
        if (!tags.length) return err(404, 'NAME_UNKNOWN', 'repository name not known');
        return send(200, { 'Content-Type': 'application/json' }, JSON.stringify({ name: m[1], tags }));
      }
      err(404, 'UNSUPPORTED', `${req.method} ${p}`);
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port, store })));
}

module.exports = { start };
if (require.main === module) {
  start({ port: process.argv[2] != null && process.argv[2] !== '' ? +process.argv[2] : 5000, auth: process.argv[3] || null }).then(({ port }) => console.log(`registry on http://localhost:${port}`));
}
