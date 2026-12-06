#!/bin/bash
# Builds a small local image with this machine's .NET runtime (ASP.NET Core included) for the container-debugging
# tests, without a registry: `docker import` of a root file system made of the runtime, the shared libraries it,
# netcoredbg (mounted at test time) and a few tools need. Usage: container-test-image.sh <netcoredbg> [tag]
set -euo pipefail
DBG=${1:?path to netcoredbg}
TAG=${2:-nova-test/aspnet:8.0}
DOTNET_DIR=$(dirname "$(readlink -f "$(command -v dotnet)")")
ROOT=$(mktemp -d)
trap 'rm -rf "$ROOT"' EXIT
mkdir -p "$ROOT/usr/lib/dotnet" "$ROOT/tmp" "$ROOT/etc" "$ROOT/bin" "$ROOT/usr/bin" "$ROOT/app"
chmod 1777 "$ROOT/tmp"
cp -a "$DOTNET_DIR/dotnet" "$DOTNET_DIR/host" "$ROOT/usr/lib/dotnet/"
mkdir -p "$ROOT/usr/lib/dotnet/shared"
cp -a "$DOTNET_DIR/shared/Microsoft.NETCore.App" "$DOTNET_DIR/shared/Microsoft.AspNetCore.App" "$ROOT/usr/lib/dotnet/shared/"
for t in dash tail cat ls sleep env; do cp -L "$(command -v $t)" "$ROOT/usr/bin/"; done
ln -s /usr/bin/dash "$ROOT/bin/sh"
ln -s /usr/lib/dotnet/dotnet "$ROOT/usr/bin/dotnet"
echo 'root:x:0:0:root:/root:/bin/sh' > "$ROOT/etc/passwd"
echo 'root:x:0:' > "$ROOT/etc/group"
echo '127.0.0.1 localhost' > "$ROOT/etc/hosts"
# every shared library the runtime, netcoredbg and the tools load
{
  for f in "$DOTNET_DIR/dotnet" "$DOTNET_DIR"/host/fxr/*/*.so "$DOTNET_DIR"/shared/*/*/*.so "$DBG" "$(dirname "$DBG")"/*.so "$ROOT"/usr/bin/*; do
    ldd "$f" 2>/dev/null | grep -o '/[^ ]*' || true
  done
  # loaded with dlopen: ICU is off (invariant), OpenSSL for TLS, libgcc_s for exceptions
  ls /usr/lib/x86_64-linux-gnu/libgcc_s.so.1 /usr/lib/x86_64-linux-gnu/libssl.so.3 /usr/lib/x86_64-linux-gnu/libcrypto.so.3 /usr/lib/x86_64-linux-gnu/libz.so.1 2>/dev/null || true
} | sort -u | while read -r lib; do
  [ -e "$lib" ] || continue
  mkdir -p "$ROOT$(dirname "$lib")"
  cp -L "$lib" "$ROOT$lib"
done
# the dynamic loader also under /lib64 and /lib (merged /usr)
mkdir -p "$ROOT/lib64"
[ -e /lib64/ld-linux-x86-64.so.2 ] && cp -L /lib64/ld-linux-x86-64.so.2 "$ROOT/lib64/"
[ -d "$ROOT/usr/lib/x86_64-linux-gnu" ] && mkdir -p "$ROOT/lib" && ln -sfn /usr/lib/x86_64-linux-gnu "$ROOT/lib/x86_64-linux-gnu"
tar -C "$ROOT" -c . | docker import \
  --change 'ENV PATH=/usr/lib/dotnet:/usr/bin:/bin' \
  --change 'ENV DOTNET_ROOT=/usr/lib/dotnet' \
  --change 'ENV DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1' \
  --change 'ENV ASPNETCORE_HTTP_PORTS=8080' \
  --change 'WORKDIR /app' \
  --change 'EXPOSE 8080' \
  - "$TAG" > /dev/null
docker run --rm --entrypoint dotnet "$TAG" --list-runtimes
