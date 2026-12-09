#!/usr/bin/env bash
# Runs the devnet operator in Docker on this machine, published by Tailscale Funnel.
#   deploy/docker/up.sh            build and (re)start
#   deploy/docker/up.sh logs       follow both containers' logs
#   deploy/docker/up.sh login      log the Tailscale sidecar in (once; waits for you to approve the link)
# State lives in $SHROUD_HOME (default ~/.local/share/shroud-op): keys (devnet keeper, oracle, funder
# and bots only; never the upgrade-authority wallet), data, operator.env and Tailscale state.
# Without TS_AUTHKEY, run `up.sh login` once first: the sidecar gives up on an unapproved login after 60 s.
# Run only one operator: stop any other copy (e.g. the Pi's) first.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
MXE=$(cd "$HERE/../.." && pwd)
REPO=$(cd "$MXE/../.." && pwd)
export SHROUD_HOME=${SHROUD_HOME:-$HOME/.local/share/shroud-op} SHROUD_UID=$(id -u) SHROUD_GID=$(id -g)
C=(docker compose -f "$HERE/compose.yaml")
if [[ "${1:-}" == logs ]]; then exec "${C[@]}" logs -f --tail 50; fi
if [[ "${1:-}" == login ]]; then
  mkdir -p "$SHROUD_HOME/tailscale"
  "${C[@]}" stop tailscale >/dev/null 2>&1 || true
  docker run -d --rm --name shroud-ts-login -v "$SHROUD_HOME/tailscale:/var/lib/tailscale" --entrypoint tailscaled \
    tailscale/tailscale:stable --tun=userspace-networking --statedir=/var/lib/tailscale --socket=/tmp/tailscaled.sock >/dev/null
  trap 'docker stop shroud-ts-login >/dev/null' EXIT
  sleep 3
  docker exec shroud-ts-login tailscale --socket /tmp/tailscaled.sock up --hostname=shroud-api --timeout=0
  exit
fi

mkdir -p "$SHROUD_HOME"/{keys/bots,data,tailscale}
chmod 700 "$SHROUD_HOME" "$SHROUD_HOME/keys"
K="$REPO/.keys"
for f in oracle keeper funder; do [[ -f "$SHROUD_HOME/keys/$f.json" ]] || install -m 600 "$K/$f.json" "$SHROUD_HOME/keys/"; done
for f in "$K"/bots/*.json; do [[ -f "$SHROUD_HOME/keys/bots/${f##*/}" ]] || install -m 600 "$f" "$SHROUD_HOME/keys/bots/"; done
if [[ ! -f "$SHROUD_HOME/operator.env" ]]; then
  FB=$(grep -s '^VITE_RPC_FALLBACK_URL=' "$REPO/app/.env.local" | cut -d= -f2- || true)
  TOKEN=$(cat "$HOME/.config/shroud/starter-proxy-token" 2>/dev/null || true)
  ( umask 077; cat > "$SHROUD_HOME/operator.env" <<ENV
ROLES=relayer,keeper,bots,api
RPC_URL=https://api.devnet.solana.com
RPC_FALLBACK_URL=$FB
PACE=3
BOTS=16
BOT_CHECKS_PER_HOUR=6
CLUSTER_OFFSET=456
STARTER_PROXY_TOKEN=$TOKEN
ENV
  )
fi
(cd "$MXE" && ./node_modules/.bin/esbuild scripts/operator.ts --bundle --platform=node --target=node22 --outfile=dist/operator.cjs --log-level=warning)
"${C[@]}" up -d --build
sleep 5
"${C[@]}" ps
curl -sf -m 5 http://127.0.0.1:8790/api/health && echo
