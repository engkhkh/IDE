#!/usr/bin/env node
// A stand-in wsl.exe for tests: distributions from NOVA_WSL_DISTROS ("Ubuntu-24.04*,Debian", * = default), the list
// written in UTF-16LE like the real one, every call appended to NOVA_WSL_LOG, and "-d <name> [--cd <dir>] -- <cmd>"
// running the command here (the test's paths are Linux paths already), with WSL_DISTRO_NAME set like WSL does.
'use strict';
const fs = require('fs');
const { spawnSync } = require('child_process');
const a = process.argv.slice(2);
if (process.env.NOVA_WSL_LOG) fs.appendFileSync(process.env.NOVA_WSL_LOG, `${JSON.stringify(a)}\n`);
const distros = (process.env.NOVA_WSL_DISTROS != null ? process.env.NOVA_WSL_DISTROS : 'Ubuntu-24.04*,Debian').split(',').map((x) => ({ name: x.replace('*', ''), def: x.endsWith('*') }));
const u16 = (s) => process.stdout.write(Buffer.from(s, 'utf16le'));
if (a.includes('--list') || a.includes('-l')) {
  if (!distros.length || !distros[0].name) { u16('Windows Subsystem for Linux has no installed distributions.\r\n'); process.exit(1); }
  u16(`  NAME            STATE           VERSION\r\n${distros.map((d) => `${d.def ? '*' : ' '} ${d.name.padEnd(16)}${d.def ? 'Running' : 'Stopped'}         2`).join('\r\n')}\r\n`);
  process.exit(0);
}
let i = 0, distro = (distros.find((d) => d.def) || distros[0] || {}).name, cwd = process.cwd();
while (i < a.length && a[i] !== '--' && a[i] !== '-e' && a[i] !== '--exec') {
  if (a[i] === '-d' || a[i] === '--distribution') distro = a[++i];
  else if (a[i] === '--cd') cwd = a[++i];
  i++;
}
if (!distros.some((d) => d.name === distro)) { u16('There is no distribution with the supplied name.\r\nError code: Wsl/Service/WSL_E_DISTRO_NOT_FOUND\r\n'); process.exit(1); }
const cmd = a.slice(i + 1);
if (!cmd.length) { console.error('no command'); process.exit(1); }
const r = spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit', cwd, env: { ...process.env, WSL_DISTRO_NAME: distro } });
process.exit(r.status == null ? 1 : r.status);
