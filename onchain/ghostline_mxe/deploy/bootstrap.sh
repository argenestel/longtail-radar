#!/usr/bin/env bash
# One-time setup for a small (1 GB) Linux VM before deploy.sh:
#   - 2 GB swap file, so package installs or a busy operator cannot hang the machine;
#   - Node 22 from the official nodejs.org tarball (checksum verified), avoiding dnf's memory use;
#   - opens TCP 8787 in firewalld for the read-only API (the cloud firewall/security list must allow it too).
#   deploy/bootstrap.sh <user@host> <ssh-key>
set -euo pipefail
HOST=${1:?user@host}
KEY=${2:?ssh key path}
ssh -i "$KEY" -o ConnectTimeout=20 "$HOST" 'bash -s' <<'REMOTE'
set -euo pipefail
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null
  sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi
if ! command -v node >/dev/null || [[ "$(node -v)" != v22* ]]; then
  BASE=https://nodejs.org/dist/latest-v22.x
  cd /tmp
  curl -fsSL "$BASE/SHASUMS256.txt" -o node-SHASUMS256.txt
  NAME=$(grep -o 'node-v22[0-9.]*-linux-x64\.tar\.xz' node-SHASUMS256.txt | head -1)
  NAME=${NAME%.tar.xz}
  curl -fsSLO "$BASE/$NAME.tar.xz"
  grep " $NAME.tar.xz\$" node-SHASUMS256.txt | sha256sum -c -
  sudo tar -xJf "$NAME.tar.xz" -C /usr/local --strip-components=1 --exclude CHANGELOG.md --exclude README.md --exclude LICENSE
  sudo ln -sf /usr/local/bin/node /usr/bin/node
  rm -f "$NAME.tar.xz" node-SHASUMS256.txt
fi
if command -v firewall-cmd >/dev/null && sudo firewall-cmd --state >/dev/null 2>&1; then
  sudo firewall-cmd --quiet --permanent --add-port=8787/tcp && sudo firewall-cmd --quiet --reload
fi
echo "node $(node -v); $(free -m | awk '/Swap/ {print "swap " $2 " MB"}')"
REMOTE
