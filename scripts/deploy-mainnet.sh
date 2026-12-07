#!/usr/bin/env bash
# Mainnet launch of q_perps with keys from .env (no key files in the repo, nothing printed).
#
# SOL needed (mainnet rent, Dec 2026, 475,904-byte .so):
#   program data account   ~2.42 SOL  (kept)
#   deploy buffer          ~2.42 SOL  (temporary, refunded to the deployer when the deploy finishes)
#   write transactions     ~0.003 SOL
#   initialize + 3 asset accounts + vaults  ~0.02 SOL
#   => deployer needs ~4.9 SOL at peak, ~2.45 SOL spent; the refunded ~2.4 SOL goes back to the treasury (refund flow).
#   BOT_KEYPAIR_JSON (liquidations): ~0.05 SOL
#
# Order:
#   DRY_RUN=1 scripts/deploy-mainnet.sh     # print what would happen
#   CONFIRM_MAINNET=1 scripts/deploy-mainnet.sh
#   CONFIRM_MAINNET=1 bun run mainnet:init  # market with launch limits ($30, 100%, SOL), 3 asset accounts, pool 500 USDC
#
# The pool deposit comes from the deployer's USDC (EPjF...) token account: fund it with 500 USDC first.
# The deployer must hold enough SOL for the program buffer and fees.
set -euo pipefail
cd "$(dirname "$0")/.."

envval() { grep -E "^$1=" .env | head -n1 | cut -d= -f2-; }

HELIUS="$(envval HELIUS_API_KEY)"
URL="${MAINNET_RPC_URL:-${HELIUS:+https://mainnet.helius-rpc.com/?api-key=$HELIUS}}"
URL="${URL:-https://api.mainnet-beta.solana.com}"
DRY="${DRY_RUN:-0}"

GENESIS="$(solana genesis-hash --url "$URL")"
[ "$GENESIS" = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" ] || { echo "RPC is not mainnet"; exit 1; }
[ "$DRY" = "1" ] || [ "${CONFIRM_MAINNET:-0}" = "1" ] || { echo "mainnet: set CONFIRM_MAINNET=1 (or DRY_RUN=1)"; exit 1; }

TMP="$(mktemp -d)"
chmod 700 "$TMP"
trap 'rm -rf "$TMP"' EXIT
umask 077
envval PROGRAM_KEYPAIR > "$TMP/program.json"
envval DEPLOYER_KEYPAIR_JSON > "$TMP/deployer.json"
[ -s "$TMP/program.json" ] || { echo "PROGRAM_KEYPAIR missing in .env"; exit 1; }
[ -s "$TMP/deployer.json" ] || { echo "DEPLOYER_KEYPAIR_JSON missing in .env"; exit 1; }

PROGRAM_ID="$(solana-keygen pubkey "$TMP/program.json")"
DEPLOYER="$(solana-keygen pubkey "$TMP/deployer.json")"
DECLARED="$(grep -oE 'declare_id!\("[1-9A-HJ-NP-Za-km-z]+"\)' programs/q_perps/src/lib.rs | cut -d'"' -f2)"
echo "program  $PROGRAM_ID"
echo "deployer $DEPLOYER  balance $(solana balance "$DEPLOYER" --url "$URL")"
[ "$PROGRAM_ID" = "$DECLARED" ] || { echo "PROGRAM_KEYPAIR ($PROGRAM_ID) != declare_id ($DECLARED)"; exit 1; }

# mainnet build: no devnet feature (Orca SOL/USDC cross-check on every open)
anchor build
bun run --cwd packages/qperps-sdk sync-idl
SO=target/deploy/q_perps.so
echo ".so $(wc -c < "$SO" | tr -d ' ') bytes, $(solana rent "$(( $(wc -c < "$SO") + 45 ))" --url "$URL" | grep -i rent)"

if [ "$DRY" = "1" ]; then
  echo "[dry-run] solana program deploy $SO --program-id <PROGRAM_KEYPAIR> --keypair <DEPLOYER> --url mainnet"
  exit 0
fi

solana program deploy "$SO" \
  --program-id "$TMP/program.json" \
  --keypair "$TMP/deployer.json" \
  --upgrade-authority "$TMP/deployer.json" \
  --with-compute-unit-price 50000 \
  --max-sign-attempts 20 \
  --url "$URL"

solana program show "$PROGRAM_ID" --url "$URL"
