#!/usr/bin/env bash
# Deploys the devnet operator to a Linux host with Node 22 and systemd.
#   deploy/deploy.sh <user@host> <ssh-key> [--keys] [--user] [--port N]
# --keys also copies oracle, keeper, funder and bot keypairs from ../../.keys (devnet-only keys;
# never the upgrade-authority wallet). operator.env on the host is created once and then left alone.
# --user installs a systemd *user* service (no sudo; needs `loginctl enable-linger`), using
# ~/.local/bin/node if present. --port sets PORT in a newly created operator.env (default 8787).
set -euo pipefail
HOST=${1:?user@host}
KEY=${2:?ssh key path}
shift 2
COPY_KEYS=0 USER_MODE=0 PORT=8787
while (($#)); do
  case "$1" in
    --keys) COPY_KEYS=1 ;;
    --user) USER_MODE=1 ;;
    --port) PORT=${2:?--port N}; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
HERE=$(cd "$(dirname "$0")/.." && pwd)
SSH=(ssh -i "$KEY" -o ConnectTimeout=20)
SCP=(scp -i "$KEY" -q)

cd "$HERE"
./node_modules/.bin/esbuild scripts/operator.ts --bundle --platform=node --target=node22 --outfile=dist/operator.cjs --log-level=warning
"${SSH[@]}" "$HOST" 'mkdir -p ~/shroud/keys/bots ~/shroud/data && chmod 700 ~/shroud/keys'
"${SCP[@]}" dist/operator.cjs "$HOST:shroud/operator.cjs"
"${SCP[@]}" deploy/shroud-operator.service "$HOST:shroud/shroud-operator.service"

if ((COPY_KEYS)); then
  K="$HERE/../../.keys"
  "${SCP[@]}" "$K/oracle.json" "$K/keeper.json" "$K/funder.json" "$HOST:shroud/keys/"
  "${SCP[@]}" "$K"/bots/*.json "$HOST:shroud/keys/bots/"
  "${SSH[@]}" "$HOST" 'chmod 600 ~/shroud/keys/*.json ~/shroud/keys/bots/*.json'
fi

"${SSH[@]}" "$HOST" "USER_MODE=$USER_MODE PORT=$PORT bash -s" <<'REMOTE'
set -euo pipefail
cd ~/shroud
NODE=$(command -v node || true)
[[ -x ~/.local/bin/node ]] && NODE=~/.local/bin/node
[[ -n "$NODE" ]] || { echo "Node 22 not found on host" >&2; exit 1; }
if [[ ! -f operator.env ]]; then
  cat > operator.env <<ENV
ROLES=relayer,keeper,bots,api
RPC_URL=https://api.devnet.solana.com
# Optional: used when RPC_URL rate-limits (429) or is down, e.g. a Helius devnet URL.
RPC_FALLBACK_URL=
PACE=2
BOTS=16
PORT=$PORT
KEYS_DIR=$HOME/shroud/keys
DATA_DIR=$HOME/shroud/data
ADMIN_KEYPAIR=$HOME/shroud/keys/funder.json
BOT_CHECKS_PER_HOUR=90
CLUSTER_OFFSET=456
ENV
  chmod 600 operator.env
fi
# The unit template uses /home/opc and /usr/bin/node; point it at this host.
sed -e "s#/home/opc#$HOME#g" -e "s#/usr/bin/node#$NODE#" shroud-operator.service > shroud-operator.local.service
if ((USER_MODE)); then
  sed -i -e '/^User=/d' -e 's/^WantedBy=multi-user.target/WantedBy=default.target/' shroud-operator.local.service
  mkdir -p ~/.config/systemd/user
  cp shroud-operator.local.service ~/.config/systemd/user/shroud-operator.service
  systemctl --user daemon-reload
  systemctl --user enable shroud-operator >/dev/null 2>&1
  systemctl --user restart shroud-operator
  sleep 4
  systemctl --user --no-pager --lines=8 status shroud-operator | tail -8
else
  sed -i "s#^User=.*#User=$(id -un)#" shroud-operator.local.service
  sudo cp shroud-operator.local.service /etc/systemd/system/shroud-operator.service
  sudo systemctl daemon-reload
  sudo systemctl enable shroud-operator >/dev/null 2>&1
  sudo systemctl restart shroud-operator
  sleep 4
  systemctl --no-pager --lines=8 status shroud-operator | tail -8
fi
REMOTE
