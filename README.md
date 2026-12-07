# Q-Perps

[qperps.app](https://qperps.app) · program `4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK` (Solana mainnet)

Post-quantum perpetuals on Solana. SOL, BTC and ETH perps against USDC, up to 5x, settled at the on-chain Pyth price.

Today's Solana wallets are protected by ed25519, and a large enough quantum computer breaks ed25519. Q-Perps keeps
trader funds on a **Q account**: a program address with no ed25519 key at all. Money leaves it only with a
hash-based one-time signature (WOTS over SHA-256), which quantum computers do not break. Every withdrawal uses a fresh
key, so a signature is never reused.

The everyday wallet (Phantom, Solflare, any wallet-standard wallet) is only a **trading key**. It can open and close
positions within limits the owner sets (max position size, daily loss), and it can never withdraw. A stolen or
quantum-cracked wallet can at most trade inside those limits; it cannot move the money out.

## How it works

| Piece | What it does |
|---|---|
| Q account | Keyless PDA per trader. Holds collateral, the current WOTS public key hash and the trading key limits |
| Trading key | A normal wallet bound to the Q account by a WOTS-signed message. Opens and closes positions, nothing else |
| Withdrawals | Two steps: upload and verify a WOTS signature (commit), then pay out (execute). The key rotates to the next one |
| Pool | One USDC pool is the counterparty for all markets. It pays trader profit and takes trader losses |
| Oracle | Pyth push oracle, fully verified on-chain, max age 75 s on mainnet. SOL also cross-checked with the Orca SOL/USDC pool (1%) |
| Liquidations | Below 10% equity, run by the keeper bot (`apps/worker`); anyone can call `liquidate` |
| Fees | 0.1% on open and close: half buys back and burns the ticker, half goes to the pool. Ticker holders trade fee-free |
| Borrow fee | 0.001% + 0.01% x side utilization per hour, of size, accrued per second |

Risk limits are constants in the program (`programs/q_perps/src/constants.rs`): initial margin 20% (5x), maintenance
10%, one position up to 2% of the pool, open interest per side up to 50% of the pool across all markets. No fee switch.
The only runtime switch is close-only, signed by the team WOTS key. During the beta the program stays upgradeable
by the team.

## User flow

1. Open the terminal at `/trade` and connect a wallet
2. **Create Q account**: the browser generates a seed and downloads the seed file. It is the only way to withdraw: keep it safe
3. **Bind trading key**: the connected wallet becomes the trading key, with limits
4. **Deposit USDC** to the Q account
5. Pick a market (SOL, BTC or ETH-USDC), long or short, size and leverage, **Open**: one wallet signature
6. Watch PnL, borrow fee and liquidation price in the table and on the chart. **Close**: one signature
7. **Withdraw**: load the seed file, the browser signs the withdrawal with the next WOTS key, USDC arrives in the wallet

**Paper mode** (Live / Paper switch in the top bar): the same terminal with $10,000 of simulated USDC, live Pyth
prices and the same rules. No wallet, nothing is sent on chain, state lives in the browser.

## Repository

| Path | What |
|---|---|
| `programs/q_perps` | Anchor program: accounts, WOTS verification, trading, pool, liquidations, buyback and burn |
| `packages/wots` | WOTS key derivation, signing and verification in TypeScript, seed file format |
| `packages/qperps-sdk` | Client: PDAs, account decoding, instruction builders, WOTS flows, Pyth helpers. LiteSVM tests of the program |
| `apps/web` | Landing (`/`) and trading terminal (`/trade`): React 19, Vite, TanStack Query, lightweight-charts |
| `apps/api` | NestJS: cached market state, positions, Pyth Hermes update proxy (the key stays on the server) |
| `apps/worker` | Liquidation bot: scans positions per market, refreshes the oracle, liquidates |
| `scripts` | Devnet USDC mint, market init, pool withdrawal, throttled program buffer upload |

## Run locally

```sh
bun install
bun run dev:api      # http://localhost:3000
bun run dev:web      # http://localhost:5173, /api proxied to :3000
bun run dev:worker   # liquidation bot
```

Checks before a push:

```sh
bun run typecheck
bun run lint
bun run test         # vitest + WOTS tests + program tests (needs the default build, see below)
```

## Program build and deploy

```sh
# tests and mainnet: size-optimized release build (463 KB)
cargo build-sbf --manifest-path programs/q_perps/Cargo.toml --sbf-out-dir target/deploy
# devnet: skips the Orca check, accepts Pyth prices up to 90 s old
anchor build -- --features devnet
```

Deploy through a buffer (works around public RPC rate limits):

```sh
bun scripts/write-buffer.ts target/deploy/q_perps.so <buffer.json> <deployer.json>
solana program deploy --buffer <buffer> --program-id <program.json> --keypair <deployer.json> \
  --upgrade-authority <deployer.json> --url <cluster>
```

Then `bun run devnet:init` creates the market, the SOL, BTC and ETH asset markets and seeds the pool (idempotent).

## Team pool liquidity

The pool is withdrawn only with the team WOTS key (`POOL_OWNER_SEED_JSON`), in the same two steps as a trader
withdrawal. Trader collateral sits in a separate vault and is never touched.

```sh
DRY_RUN=1 bun run pool:withdraw              # show pool, reserved and withdrawable amounts
AMOUNT_USDC=100 bun run pool:withdraw        # withdraw 100 USDC to the deployer wallet
RECIPIENT=<wallet> bun run pool:withdraw     # withdraw everything free right now to <wallet>
```

What stays locked: 2x the larger side's open interest, so open positions stay covered. With no open positions the
whole pool can be withdrawn.

To free the whole pool, switch the market to close-only with the same team key: new positions are refused, closing,
liquidations, deposits and withdrawals keep working, so open interest only shrinks.

```sh
CLOSE_ONLY=on bun run pool:close-only     # pause new positions
CLOSE_ONLY=off bun run pool:close-only    # reopen the market
```

## Environment

Copy `.env.example` to `.env` (never committed). Only `VITE_*` reaches the browser and holds no secrets.

| Variable | Used by | What |
|---|---|---|
| `VITE_PROGRAM_ID`, `VITE_CLUSTER`, `VITE_USDC_MINT` | web | Program, cluster, collateral mint |
| `SOLANA_RPC_URL`, `HELIUS_API_KEY` | api, worker, scripts | Server RPC (Helius) |
| `PYTH_API_KEY` | api, worker | Pyth Hermes price updates |
| `DEPLOYER_KEYPAIR_JSON`, `PROGRAM_KEYPAIR` | scripts | Deployer and upgrade authority, program id keypair |
| `POOL_OWNER_SEED_JSON` | scripts | Team WOTS seed: the only way to withdraw pool liquidity |
| `BOT_KEYPAIR_JSON` | worker | Liquidation bot fee payer |
| `USDC_MINT`, `TEST_USDC_MINT_AUTHORITY_JSON` | scripts | Collateral mint; devnet test USDC authority |
| `TOKEN_ADDRESS` | web, program | Ticker mint for buyback, burn and holder discount; empty until launch |

## Status

- Mainnet: program `4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK`, SOL-USD market live with a small USDC pool and
  beta limits (per-account cap, 2x in the terminal)
- Devnet: same program id, SOL, BTC and ETH markets with test USDC
- Paper mode at [qperps.app/trade](https://qperps.app/trade): every market at live prices, no wallet needed
