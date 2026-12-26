// Nova IDE - notebook kernels: one Python process (main/adapters/nova_kernel.py) per open notebook keeps the variables;
// cells go in as JSON lines, outputs come back as 'notebook:out' events. Interrupt = SIGINT (Windows: restart).
'use strict';
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const isWin = process.platform === 'win32';
const kernels = new Map(); // key -> { proc, owner, buf, info }
const kernelScript = () => path.join(__dirname, 'adapters', 'nova_kernel.py').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
// the notebook folder's virtual environment, the python setting, else python3 / python
function pythonFor(dir, setting) {
  for (let d = dir; d && d !== path.dirname(d); d = path.dirname(d)) {
    for (const v of ['.venv', 'venv', 'env']) { const p = path.join(d, v, isWin ? 'Scripts' : 'bin', isWin ? 'python.exe' : 'python'); if (fs.existsSync(p)) return p; }
  }
  return setting || (isWin ? 'python' : 'python3');
}
function stop(key) {
  const k = kernels.get(key);
  if (!k) return;
  kernels.delete(key);
  try { k.proc.kill(); } catch { /* gone */ }
}
function start(key, dir, setting, send, owner) {
  stop(key);
  const python = pythonFor(dir, setting);
  return new Promise((resolve) => {
    let proc;
    try { proc = spawn(python, ['-u', kernelScript()], { cwd: dir, env: { ...process.env, PYTHONIOENCODING: 'utf-8', MPLBACKEND: 'Agg' }, windowsHide: true }); } catch (e) { resolve({ error: e.message }); return; }
    const k = { proc, owner, buf: '', info: null, python };
    kernels.set(key, k);
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };
    proc.stdout.on('data', (d) => {
      k.buf += d.toString();
      let nl;
      while ((nl = k.buf.indexOf('\n')) >= 0) {
        const line = k.buf.slice(0, nl); k.buf = k.buf.slice(nl + 1);
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg.type === 'ready') { k.info = { python: msg.python, executable: msg.executable }; done({ ok: true, ...k.info }); continue; }
        send('notebook:out', { key, ...msg });
      }
    });
    let err = '';
    proc.stderr.on('data', (d) => { err += d; });
    proc.on('error', (e) => { kernels.delete(key); done({ error: `${python}: ${e.message} — install Python 3 (python.org) or set "pythonPath" in settings` }); });
    proc.on('exit', (code) => {
      if (kernels.get(key) === k) kernels.delete(key);
      done({ error: err.trim() || `the kernel exited (${code})` });
      send('notebook:out', { key, type: 'exit', code });
    });
    setTimeout(() => done({ error: 'the kernel did not start in 20 s' }), 20000);
  });
}

module.exports = {
  pythonFor,
  register({ ipcMain, send, ownerId }) {
    ipcMain.handle('notebook:start', (e, key, dir, python) => start(key, dir, python, send, e.sender.id));
    ipcMain.handle('notebook:exec', (_e, key, id, code) => {
      const k = kernels.get(key);
      if (!k) return { error: 'No kernel: run the cell again to start one' };
      k.proc.stdin.write(`${JSON.stringify({ id, code })}\n`);
      return { ok: true };
    });
    ipcMain.handle('notebook:interrupt', (_e, key) => {
      const k = kernels.get(key);
      if (!k) return { ok: false };
      if (isWin) { stop(key); return { ok: true, restarted: true }; }
      try { k.proc.kill('SIGINT'); } catch { /* gone */ }
      return { ok: true };
    });
    ipcMain.handle('notebook:stop', (_e, key) => { stop(key); return { ok: true }; });
    void ownerId;
  },
  windowClosed(owner) { for (const [key, k] of [...kernels]) if (k.owner === owner) stop(key); },
  dispose() { for (const key of [...kernels.keys()]) stop(key); }
};
