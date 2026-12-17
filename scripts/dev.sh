#!/usr/bin/env bash
# Runs Ripa on this machine. Ctrl-C stops everything it started.
#
#   scripts/dev.sh             the engine reading Robinhood Chain (read-only, no key, keeper simulating only) and the site
#   scripts/dev.sh fork        a local fork through the read-only proxy, the vault system deployed on it by anvil's own
#                              account, the engine and its keeper on the fork (sending to the fork only), and the site
#
# Ports: site 3500, engine 8790, anvil 8645, proxy 8601. RIPA_HISTORY_DAYS (4 here) sets how much history is read.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.foundry/bin:$PATH"
MODE=${1:-mainnet}
LOGS="$ROOT/.local-run"; mkdir -p "$LOGS"
pids=()
stop() { for p in "${pids[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null || true; done; }
trap stop EXIT INT TERM
up() { for _ in $(seq 1 240); do curl -s -o /dev/null "$1" && return 0; sleep 0.5; done; echo "$1 did not answer"; exit 1; }

(cd "$ROOT" && npm run build -w packages/sdk > "$LOGS/sdk.log" 2>&1)
ENGINE_ENV=(RIPA_HOST=127.0.0.1 PORT=8790 RIPA_HISTORY_DAYS=${RIPA_HISTORY_DAYS:-4} RIPA_DISCOVER=0)

if [ "$MODE" = fork ]; then
  echo "1/4  read-only proxy and anvil fork"
  nice -n 10 node "$ROOT/scripts/readonly-proxy.mjs" 8601 > "$LOGS/proxy.log" 2>&1 & pids+=($!)
  sleep 1
  nice -n 10 anvil --fork-url http://127.0.0.1:8601 --chain-id 4663 --port 8645 --silent > "$LOGS/anvil.log" 2>&1 & pids+=($!)
  for _ in $(seq 1 240); do cast chain-id --rpc-url http://127.0.0.1:8645 >/dev/null 2>&1 && break; sleep 0.5; done
  DEV=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266; GUARDIAN=0x70997970C51812dc3A010C7d01b50e0d17dc79C8; KEEPER=0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC
  for a in $DEV $GUARDIAN $KEEPER; do cast rpc anvil_setCode $a 0x --rpc-url http://127.0.0.1:8645 > /dev/null; done
  echo "2/4  the vault system on the fork"
  mkdir -p "$ROOT/contracts/broadcast"
  (cd "$ROOT/contracts" && GUARDIAN=$GUARDIAN OUT=dev nice -n 10 forge script script/Deploy.s.sol:Deploy --rpc-url http://127.0.0.1:8645 --unlocked --sender $DEV --broadcast --slow > "$LOGS/deploy.log" 2>&1)
  ENGINE_ENV+=(RIPA_RPC_URL=http://127.0.0.1:8645 RIPA_RPC_ONLY=1 RIPA_RPC_SPACING_MS=5 RIPA_ADDRESSES_FILE="$ROOT/contracts/broadcast/dev.env" RIPA_KEEPER_ACCOUNT=$KEEPER RIPA_DB_PATH="$ROOT/engine/data/fork.sqlite")
  echo "3/4  the engine on the fork, its keeper sending to the fork only"
else
  echo "1/2  the engine, reading Robinhood Chain (read-only)"
fi
(cd "$ROOT/engine" && env "${ENGINE_ENV[@]}" nice -n 10 npx tsx src/main.ts) > "$LOGS/engine.log" 2>&1 & pids+=($!)
up http://127.0.0.1:8790/healthz
echo "     the site (a production build)"
(cd "$ROOT/web" && ENGINE_URL=http://127.0.0.1:8790 NEXT_TELEMETRY_DISABLED=1 BUILD_CPUS=2 nice -n 10 npx next build > "$LOGS/web-build.log" 2>&1)
(cd "$ROOT/web" && ENGINE_URL=http://127.0.0.1:8790 NEXT_TELEMETRY_DISABLED=1 nice -n 10 npx next start -H 127.0.0.1 -p 3500) > "$LOGS/web.log" 2>&1 & pids+=($!)
up http://127.0.0.1:3500/own-risk
echo "ready: site http://127.0.0.1:3500, engine http://127.0.0.1:8790/api/status, logs in $LOGS"
wait
