#!/bin/bash
# Build the Windows installer on Linux (build-installer.bat does it on Windows).
# npm installs only this machine's native terminal binary (@lydell/node-pty-linux-x64), so without this step the
# Windows installer has no Windows terminal module and Nova's terminal falls back to its basic mode there (the case
# from 0.21 to 0.33). This adds @lydell/node-pty-win32-x64 (the version @lydell/node-pty wants), builds, and checks
# that the installer contains conpty.node. Needs wine (+ wine32:i386) and 7z.
set -euo pipefail
cd "$(dirname "$0")/.."
V=$(node -p "require('./node_modules/@lydell/node-pty/package.json').version")
T=$(mktemp -d)
(cd "$T" && npm pack "@lydell/node-pty-win32-x64@$V" >/dev/null)
rm -rf node_modules/@lydell/node-pty-win32-x64
mkdir -p node_modules/@lydell/node-pty-win32-x64
tar xzf "$T"/*.tgz -C node_modules/@lydell/node-pty-win32-x64 --strip-components=1
rm -rf "$T"
mkdir -p "/run/user/$(id -u)" && chmod 700 "/run/user/$(id -u)"
npx electron-builder --win --x64 --publish never
APPV=$(node -p "require('./package.json').version")
EXE="dist/NovaIDE-Setup-$APPV.exe"
C=$(mktemp -d)
(cd "$C" && 7z x -y "$OLDPWD/$EXE" '$PLUGINSDIR/app-64.7z' >/dev/null && 7z l '$PLUGINSDIR/app-64.7z') > "$C/list.txt"
if grep -q 'node-pty-win32-x64.prebuilds.win32-x64.conpty\.node' "$C/list.txt"; then
  echo "OK: $EXE contains the Windows terminal module (node-pty-win32-x64 $V)"
else
  echo "ERROR: $EXE has no node-pty-win32-x64/prebuilds/win32-x64/conpty.node" >&2; rm -rf "$C"; exit 1
fi
rm -rf "$C"
