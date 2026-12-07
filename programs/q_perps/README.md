# q_perps (Anchor 1.2.2)

SOL-PERP against a USDC pool, Pyth price, keyless accounts, WOTS-gated withdrawals. No admin key, no pause, no fee
switch: every parameter is a constant in `src/constants.rs`.

Program id: `4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK` (keypair `target/deploy/q_perps-keypair.json`, gitignored:
back it up, the id depends on it).

## Build and test

```sh
anchor build                         # mainnet build (Orca DEX cross-check on); tests run against this .so
anchor build -- --features devnet    # devnet build (DEX check skipped)
cargo test -p q-perps --lib          # Rust unit tests (math)
bun run --cwd packages/wots test     # WOTS unit tests
bun run --cwd packages/qperps-sdk test   # end-to-end on LiteSVM (needs target/deploy/q_perps.so)
bun run --cwd packages/qperps-sdk sync-idl  # after changing the program: copy IDL + TS type into the SDK
```

## Accounts (PDAs)

| PDA | Seeds | What |
|---|---|---|
| `Market` | `market` | config, OI per side, borrow indexes, token authority of all vaults |
| `PoolOwner` | `pool_owner` | team WOTS key (pk hash + nonce) and pending pool withdrawal |
| `TraderAccount` | `account`, first pk hash | WOTS key, free collateral, pending withdrawal, trading key + limits |
| `Position` | `position`, account, seq u64 | isolated margin position |
| `SigBuffer` | `sigbuf`, wots owner, authority | 2144-byte signature upload, closed by the commit |
| vaults | `collateral_vault`, `pool_vault`, `buyback_vault`, `burn_vault` | token accounts owned by `Market` |

## WOTS

SHA-256, n = 32, w = 16: 64 message chains + 3 checksum chains, signature 67 x 32 = 2144 bytes. Public key commitment
`pk_hash = sha256(H^15(sk_0) || .. || H^15(sk_66))`. Intent (what gets signed):

```
sha256(domain || program_id || target_pda || nonce u64le || fields || expiry i64le (unix s) || next_pk_hash)
withdraw / pool:  domain QPERPS_WITHDRAW_V1 / QPERPS_POOL_WITHDRAW_V1, fields = amount u64le || recipient token account
trading key:      domain QPERPS_TRADING_KEY_V1, fields = trading_key || max_position_size u64le || daily_loss_limit u64le
```

Flow: `init_sig_buffer` + chunk 0, chunk 1, chunk 2 + commit (3 txs), then `execute_withdraw` (anyone). The commit
verifies and immediately rotates the key (`pk_hash = next_pk_hash`, `nonce += 1`), so a revealed one-time key can
never sign twice, even if the execute never lands. Intents expire (max TTL 24h).

Verification cost (LiteSVM, measured): ~60k to ~79k CU per commit (~70k average, ~122 CU per sha256 call, ~500
calls on average, worst case ~1006). Clients set a 400k CU limit on the commit transaction.

## Risk

Leverage up to 2x (initial margin 50%), liquidation below 10% equity, OI per side up to 50% of the pool, one
position up to 2% of the pool, fee 0.1% on open and close (50% buyback vault, 50% pool), holders of >= 0.1% of
the ticker supply pay no fee, borrow fee per hour `0.001% + 0.01% * utilization` of size via a cumulative index per
side (charged per second, pro rata). Pyth: fully verified update, feed id SOL/USD, at most 10 s old, confidence at
most 1%. New positions are refused when Pyth and the Orca SOL/USDC whirlpool differ by more than 1% (mainnet build).
Closing is always allowed.

## Ops: revoke the upgrade authority after audit (irreversible)

```sh
solana program set-upgrade-authority 4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK --final \
  --keypair <upgrade-authority.json> --url mainnet-beta
solana program show 4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK --url mainnet-beta   # Authority: none
```

Run `initialize` (and `set_token` once the ticker exists) before revoking: `initialize` checks the caller is the
upgrade authority.

## TODO

- Buyback route: USDC fees pile up in `buyback_vault`. The USDC -> $TICKER swap into `burn_vault` is added after the
  token launches, as a permissionless instruction with an on-chain price bound, never an admin key. `burn_ticker`
  (permissionless) already burns whatever the burn vault holds.
