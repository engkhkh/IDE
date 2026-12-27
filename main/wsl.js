// Nova IDE - WSL launch profiles (Phase 54), as Visual Studio writes them in launchSettings.json
// ("commandName": "WSL2", "distributionName"): the project is built on Windows, then runs inside the WSL distribution
// with its dotnet (Ctrl+F5), or is debugged there (F5) by a Linux netcoredbg started through `wsl -d <distro> --`
// (DAP over its stdio). Windows paths are /mnt/<drive>/... inside WSL; the PDBs keep the Windows paths, so
// breakpoints and stack frames need no mapping.
'use strict';

const path = require('path');
const { spawn } = require('child_process');

const isWin = process.platform === 'win32';
const wslExe = (settings = {}) => settings.wslPath || process.env.NOVA_WSL || (isWin ? 'wsl.exe' : 'wsl');

// wsl.exe writes UTF-16LE when its output is not a console
function decode(buf) {
  if (!buf || !buf.length) return '';
  const zeros = buf.slice(0, 200).filter((b) => b === 0).length;
  return (zeros > 10 ? buf.toString('utf16le') : buf.toString('utf8')).replace(/^\uFEFF/, '').replace(/\0/g, '');
}
// "wsl --list --verbose":   NAME            STATE           VERSION / * Ubuntu-24.04    Running         2
function parseList(text) {
  const out = [];
  for (const l of String(text).split(/\r?\n/)) {
    const m = /^\s*(\*)?\s*(\S+)\s+(Running|Stopped|Installing|Uninstalling|Converting)\s+(\d)\s*$/i.exec(l);
    if (m) out.push({ name: m[2], default: !!m[1], state: m[3], version: +m[4] });
  }
  return out;
}
// C:\src\App → /mnt/c/src/App; \\wsl$\Ubuntu\home\me (or \\wsl.localhost\...) → /home/me; other paths stay
function toWsl(p) {
  if (!p) return p;
  let m = /^([A-Za-z]):[\\/]?(.*)$/.exec(p);
  if (m) return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`.replace(/\/+$/, '') || '/';
  m = /^\\\\wsl(?:\$|\.localhost)\\[^\\]+(\\.*)?$/i.exec(p);
  if (m) return (m[1] || '\\').replace(/\\/g, '/');
  return p.replace(/\\/g, '/');
}
function run(exe, args, { timeout = 30000, cwd } = {}) {
  return new Promise((resolve) => {
    let p;
    try { p = spawn(exe, args, { windowsHide: true, cwd }); } catch (e) { resolve({ ok: false, code: -1, stdout: '', stderr: e.message }); return; }
    const out = []; const err = [];
    const t = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, timeout);
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => err.push(d));
    p.on('error', (e) => { clearTimeout(t); resolve({ ok: false, code: -1, stdout: '', stderr: e.code === 'ENOENT' ? `${exe} was not found: WSL is not installed (wsl --install)` : e.message }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ ok: code === 0, code, stdout: decode(Buffer.concat(out)), stderr: decode(Buffer.concat(err)) }); });
  });
}
async function distros(settings) {
  const r = await run(wslExe(settings), ['--list', '--verbose']);
  const list = parseList(r.stdout);
  if (!list.length) return { error: (r.stderr || r.stdout).trim() || 'No WSL distribution is installed (wsl --install)', distros: [] };
  return { distros: list };
}
// the distribution a profile names, else the default one
async function pickDistro(settings, name) {
  const d = await distros(settings);
  if (d.error) return { error: d.error };
  if (name) { const f = d.distros.find((x) => x.name.toLowerCase() === name.toLowerCase()); return f ? { distro: f.name } : { error: `There is no WSL distribution named ${name} (installed: ${d.distros.map((x) => x.name).join(', ')})` }; }
  return { distro: (d.distros.find((x) => x.default) || d.distros[0]).name };
}
// dotnet inside the distribution: on the PATH, or ~/.dotnet (dotnet-install.sh)
async function dotnetIn(settings, distro) {
  const r = await run(wslExe(settings), ['-d', distro, '--', 'sh', '-lc', 'command -v dotnet || { [ -x "$HOME/.dotnet/dotnet" ] && echo "$HOME/.dotnet/dotnet"; }; echo "@@PATH=$PATH"'], { timeout: 60000 });
  const lines = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const pathLine = (lines.find((l) => l.startsWith('@@PATH=')) || '@@PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin').slice(7);
  const dotnet = lines.find((l) => !l.startsWith('@@PATH=') && /\/dotnet$/.test(l));
  return { dotnet: dotnet || null, path: pathLine, error: r.code === -1 ? r.stderr : null };
}
const INSTALL_HINT = (channel = '8.0') => `curl -sSL https://dot.net/v1/dotnet-install.sh | bash -s -- --channel ${channel}`;

module.exports = {
  wslExe, decode, parseList, toWsl, distros, pickDistro, dotnetIn, INSTALL_HINT,
  register({ ipcMain, app }) {
    const settings = async () => { try { return await require('./settings').read(); } catch { return {}; } };
    ipcMain.handle('wsl:distros', async () => distros(await settings()));
    // everything a run / debug in WSL needs: the distribution, its dotnet and PATH, the paths inside it, the debugger
    ipcMain.handle('wsl:prepare', async (_e, { targetPath, cwd, distributionName, debug, localDebugger }) => {
      const s = await settings();
      const d = await pickDistro(s, distributionName);
      if (d.error) return { error: d.error };
      const dn = await dotnetIn(s, d.distro);
      if (dn.error) return { error: dn.error };
      if (!dn.dotnet) return { error: `.NET is not installed in ${d.distro}. Install it there, e.g.: wsl -d ${d.distro} -- bash -c "${INSTALL_HINT()}"`, installHint: INSTALL_HINT(), distro: d.distro };
      const out = { ok: true, wsl: wslExe(s), distro: d.distro, dotnet: dn.dotnet, dotnetDir: path.posix.dirname(dn.dotnet), path: dn.path, program: toWsl(targetPath), cwd: toWsl(cwd) };
      if (debug) {
        try {
          const dir = await require('./containerdebug').linuxDebuggerDir({ localDebugger, debuggersDir: path.join(app.getPath('userData'), 'debuggers'), arch: 'amd64', onLog: () => {} });
          out.debugger = `${toWsl(dir)}/netcoredbg`;
        } catch (e) { return { error: e.message }; }
      }
      return out;
    });
  }
};
