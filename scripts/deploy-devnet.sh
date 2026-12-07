#!/usr/bin/env bash
# Devnet bring-up of q_perps with keys from .env (no key files in the repo, nothing printed).
#
# SOL needed (devnet getMinimumBalanceForRentExemption, Dec 2026, for the 551,664-byte .so; mainnet rent is
# about 2x, see `solana rent <bytes> --url <cluster>`):
#   program data account (exact size)  ~1.42 SOL  (kept)
#   deploy buffer                      ~1.42 SOL  (temporary, refunded when the deploy finishes)
#   write transactions (~540 x 5000 lamports) ~0.003 SOL
#   => deployer needs ~2.9 SOL at peak, ~1.43 SOL spent. Ask for 3 SOL. Re-deploys (upgrades) need the buffer
#      again (~1.42 SOL temporary) and `solana program extend` if the .so grows past the data account.
#   devnet-mint.ts + devnet-init.ts: mint, ATAs, market, pool owner, 3 vaults: < 0.01 SOL
#   BOT_KEYPAIR_JSON: ~0.05 SOL (liquidations + oracle refreshes, ~0.008 SOL encoded-VAA rent in flight)
#   TEST_USDC_MINT_AUTHORITY_JSON: ~0.00076 SOL per new faucet wallet (its USDC account rent) + fee -> 0.1 SOL ~ 120 users
#
# Order:
#   DRY_RUN=1 scripts/deploy-devnet.sh   # print what would happen
#   scripts/deploy-devnet.sh             # build (devnet feature) + deploy
#   bun run devnet:mint                  # mock USDC, writes USDC_MINT / VITE_USDC_MINT, mints the pool seed
#   bun run devnet:init                  # initialize + deposit_pool 1,000,000 USDC
#
# Does NOT airdrop: fund the deployer first (solana airdrop or a devnet faucet).
set -euo pipefail
cd "$(dirname "$0")/.."

URL="${SOLANA_RPC_URL:-https://api.devnet.solana.com}"
DRY="${DRY_RUN:-0}"

# Read one KEY=value from .env without sourcing it (values are JSON, never echoed).
envval() { grep -E "^$1=" .env | head -n1 | cut -d= -f2-; }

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

if [ "$DRY" = "1" ]; then
  echo "[dry-run] anchor build -- --features devnet"
  SO=target/deploy/q_perps.so
  [ -f "$SO" ] && echo "[dry-run] .so $(wc -c < "$SO" | tr -d ' ') bytes, data account $(solana rent "$(( $(wc -c < "$SO") + 45 ))" --url "$URL" | grep -i rent)"
  echo "[dry-run] solana program deploy target/deploy/q_perps.so --program-id <PROGRAM_KEYPAIR> --keypair <DEPLOYER> --url $URL"
  exit 0
fi

anchor build -- --features devnet
# anchor build writes the IDL; keep the SDK in sync.
bun run --cwd packages/qperps-sdk sync-idl

solana program deploy target/deploy/q_perps.so \
  --program-id "$TMP/program.json" \
  --keypair "$TMP/deployer.json" \
  --upgrade-authority "$TMP/deployer.json" \
  --url "$URL"

solana program show "$PROGRAM_ID" --url "$URL"
