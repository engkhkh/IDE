#!/bin/bash
# Nova IDE tests - start a real OpenSSH server for the remote-development tests (needs root and openssh-server).
# Usage: sshd-test.sh <dir> <port>   -> user novatest / password n0va-pass, plus <dir>/id_ed25519 (no passphrase)
#        and <dir>/id_ed25519_pp (passphrase "pp-secret") both authorized; prints the host key fingerprint.
set -e
DIR=${1:-/tmp/nova-sshd}; PORT=${2:-2222}
mkdir -p "$DIR" /run/sshd
id novatest >/dev/null 2>&1 || useradd -m -s /bin/bash novatest
echo 'novatest:n0va-pass' | chpasswd
[ -f "$DIR/host_ed25519" ] || ssh-keygen -q -t ed25519 -N '' -f "$DIR/host_ed25519"
[ -f "$DIR/id_ed25519" ] || ssh-keygen -q -t ed25519 -N '' -C nova-test -f "$DIR/id_ed25519"
[ -f "$DIR/id_ed25519_pp" ] || ssh-keygen -q -t ed25519 -N 'pp-secret' -C nova-test-pp -f "$DIR/id_ed25519_pp"
H=/home/novatest
mkdir -p $H/.ssh
cat "$DIR/id_ed25519.pub" "$DIR/id_ed25519_pp.pub" > $H/.ssh/authorized_keys
chown -R novatest:novatest $H/.ssh; chmod 700 $H/.ssh; chmod 600 $H/.ssh/authorized_keys
cat > "$DIR/sshd_config" <<EOF
Port $PORT
ListenAddress 127.0.0.1
HostKey $DIR/host_ed25519
PidFile $DIR/sshd.pid
PasswordAuthentication yes
KbdInteractiveAuthentication no
PubkeyAuthentication yes
UsePAM yes
PermitRootLogin no
AllowUsers novatest
Subsystem sftp internal-sftp
EOF
[ -f "$DIR/sshd.pid" ] && kill "$(cat "$DIR/sshd.pid")" 2>/dev/null || true
/usr/sbin/sshd -f "$DIR/sshd_config" -E "$DIR/sshd.log"
ssh-keygen -lf "$DIR/host_ed25519.pub" | awk '{print $2}'
