#!/usr/bin/env bash
# Deploys Ripa's contracts: the vault system (deployers, factory, fee router factory), then the token's fee router,
# burn pot and splitter, which must all exist before the token launches. Nothing is launched here (see launch.sh).
#
#   ./deploy.sh <dev wallet> <guardian>            a dry run only: prints what would be deployed and what it costs
#   ./deploy.sh <dev wallet> <guardian> --broadcast    sends it; forge asks for the dev wallet's key at its own prompt
#
# RPC_URL picks the node (the public node by default). NAME names the address file (broadcast/<NAME>.env, mainnet by
# default). The token's shares and the launchpad come from ../config/local.json, which only the owner's machine has.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.foundry/bin:$PATH"
DEV=${1:?the dev wallet, which deploys, receives the owner part and launches}
GUARDIAN=${2:?the guardian: may pause new deposits, nothing else}
SEND=${3:-}
RPC_URL=${RPC_URL:-https://rpc.mainnet.chain.robinhood.com}
NAME=${NAME:-mainnet}
[ -r ../config/local.json ] || { echo "config/local.json is missing (the launchpad and the token's shares)"; exit 1; }
LAUNCH=$(node -e 'console.log(require("../config/local.json").launchFactory)')
KEY=(); [ "$SEND" = --broadcast ] && KEY=(--interactive 1 --broadcast --slow)
mkdir -p broadcast

echo "1/4  chain $(cast chain-id --rpc-url "$RPC_URL"), dev wallet $DEV ($(cast balance "$DEV" --ether --rpc-url "$RPC_URL") ETH), guardian $GUARDIAN"
[ "$(cast chain-id --rpc-url "$RPC_URL")" = 4663 ] || { echo "not Robinhood Chain"; exit 1; }
echo "2/4  the vault system"
GUARDIAN=$GUARDIAN LAUNCH_FACTORY=$LAUNCH OUT=$NAME forge script script/Deploy.s.sol:Deploy --rpc-url "$RPC_URL" --sender "$DEV" ${KEY[@]+"${KEY[@]}"} | grep -E "factory|Estimated|Error" || true
[ "$SEND" = --broadcast ] || { echo "dry run done: run again with --broadcast to send"; exit 0; }
set -a; source "broadcast/$NAME.env"; set +a
echo "3/4  the token's router, burn pot and splitter"
ROUTER_FACTORY=$RIPA_ROUTER_FACTORY OUT=$NAME forge script script/Token.s.sol:Token --sig "deploy()" --rpc-url "$RPC_URL" --sender "$DEV" ${KEY[@]+"${KEY[@]}"} | grep -E "router|pot|splitter|Error" || true
echo "4/4  read back"
set -a; source "broadcast/$NAME.env"; set +a
echo "     factory     $RIPA_FACTORY ($(cast code "$RIPA_FACTORY" --rpc-url "$RPC_URL" | wc -c) bytes)"
echo "     burn pot    $RIPA_BURN_POT, splitter $(cast call "$RIPA_BURN_POT" 'splitter()(address)' --rpc-url "$RPC_URL")"
echo "     splitter    $RIPA_SPLITTER, router $(cast call "$RIPA_SPLITTER" 'router()(address)' --rpc-url "$RPC_URL")"
echo "     addresses in broadcast/$NAME.env: set them on the engine and redeploy it BEFORE launching (launch.sh)"
