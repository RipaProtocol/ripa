#!/usr/bin/env bash
# Launches the token from the dev wallet, its tax paid to the splitter, then binds the burn pot and the token's fee
# router to it. Run deploy.sh first, and put its addresses on the engine before this.
#
#   ./launch.sh                 a dry run
#   ./launch.sh --broadcast     sends it; forge asks for the dev wallet's key at its own prompt
#
# NAME, SYMBOL, LOGO, DESCRIPTION, WEBSITE, TWITTER describe the token; BUY_WEI is an opening buy inside the launch.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.foundry/bin:$PATH"
SEND=${1:-}
RPC_URL=${RPC_URL:-https://rpc.mainnet.chain.robinhood.com}
FILE=${FILE:-mainnet}
set -a; source "broadcast/$FILE.env"; set +a
KEY=(); [ "$SEND" = --broadcast ] && KEY=(--interactive 1 --broadcast --slow)
DEV=${DEV:?the dev wallet}
echo "1/4  chain $(cast chain-id --rpc-url "$RPC_URL"), dev wallet $DEV, splitter $RIPA_SPLITTER"
echo "2/4  launch"
SPLITTER=$RIPA_SPLITTER BURN_POT=$RIPA_BURN_POT TOKEN_ROUTER=$RIPA_TOKEN_ROUTER OUT=$FILE forge script script/Token.s.sol:Token --sig "launch()" --rpc-url "$RPC_URL" --sender "$DEV" ${KEY[@]+"${KEY[@]}"} | grep -E "token|Error" || true
[ "$SEND" = --broadcast ] || { echo "dry run done"; exit 0; }
set -a; source "broadcast/$FILE.env"; set +a
echo "3/4  token $RIPA_TOKEN"
echo "4/4  pot token $(cast call "$RIPA_BURN_POT" 'token()(address)' --rpc-url "$RPC_URL"), router token $(cast call "$RIPA_TOKEN_ROUTER" 'token()(address)' --rpc-url "$RPC_URL")"
