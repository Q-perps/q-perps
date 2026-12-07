use anchor_lang::prelude::*;

use crate::constants::*;

/// Global market: the shared USDC pool, vaults and fees for every asset. Singleton PDA `["market"]`. It is also the
/// token authority of every vault. Per-asset state (oracle, OI, borrow index) lives in `AssetMarket`.
#[account]
#[derive(InitSpace)]
pub struct Market {
    /// Key that ran `initialize` (the upgrade authority at deploy time). Its only power: `set_token`, once.
    pub deployer: Pubkey,
    pub usdc_mint: Pubkey,
    /// Pyth PriceUpdateV2 account for SOL/USD (the sponsored push-feed account).
    pub oracle: Pubkey,
    /// $TICKER mint. Default until `set_token`; then frozen forever.
    pub ticker_mint: Pubkey,
    pub ticker_set: bool,
    pub bump: u8,
    /// Bumps of the collateral, pool and buyback vaults.
    pub vault_bumps: [u8; 3],
    /// Total open interest per side across all assets, USD (6 decimals). The 50%-of-pool cap applies to this sum.
    pub long_oi: u64,
    pub short_oi: u64,
    /// v1 (SOL-only) borrow indexes. Unused since multi-asset: each `AssetMarket` keeps its own. Kept so the
    /// account layout of the live market does not change.
    pub legacy_cum_borrow_long: u128,
    pub legacy_cum_borrow_short: u128,
    /// Close-only switch, in the slot of the v1 `last_borrow_update` (same layout). `CLOSE_ONLY_ON` (1): new positions
    /// are refused, closing, liquidations and withdrawals keep working. Any other value: open. Set only by the team
    /// WOTS key (`set_close_only`).
    pub close_only: i64,
    /// USDC owed to traders (free collateral + collateral locked in positions). Equals the collateral vault balance.
    pub collateral_liability: u64,
    pub total_fees_buyback: u64,
    pub total_fees_pool: u64,
    pub total_burned: u64,
    /// Most one account can hold open across all its positions (both sides), USD (6 decimals). Set once at
    /// `initialize`, nothing can change it.
    pub max_account_size_usd: u64,
    /// Most a position can win, in bps of its size (10_000 = profit at most 100% of size). Set once at `initialize`.
    pub max_profit_bps: u64,
    /// Assets open for trading: ids below this (1 = SOL only). The other asset accounts exist for pool accounting.
    pub live_assets: u8,
    /// Oldest Pyth price accepted, seconds. Set once at `initialize`.
    pub max_price_age: i64,
}

/// One perp market (SOL, BTC or ETH) on the shared pool. PDA `["asset", [id]]`, created once per id by the deployer
/// with the feed and oracle account fixed in code (`ASSETS`), so creating it grants no power over prices.
#[account]
#[derive(InitSpace)]
pub struct AssetMarket {
    pub id: u8,
    pub feed_id: [u8; 32],
    /// Pyth push-oracle PriceUpdateV2 account (shard 0) for this feed.
    pub oracle: Pubkey,
    /// Open interest of this asset per side, USD (6 decimals). Drives this asset's borrow rate.
    pub long_oi: u64,
    pub short_oi: u64,
    /// Cumulative borrow-fee index per side (RATE_PRECISION = 100% of size).
    pub cum_borrow_long: u128,
    pub cum_borrow_short: u128,
    pub last_borrow_update: i64,
    pub bump: u8,
}

/// One-time-signature key state, shared by trader accounts and the pool owner.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct WotsKey {
    /// sha256(concat of the 67 WOTS chain ends) of the key that signs the next intent.
    pub pk_hash: [u8; 32],
    /// Number of intents signed so far = index of the current key.
    pub nonce: u64,
}

/// Committed but not yet executed withdrawal.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct PendingWithdraw {
    pub active: bool,
    pub amount: u64,
    /// USDC token account that receives the funds.
    pub recipient: Pubkey,
    pub expiry: i64,
}

/// The team's pool liquidity owner. Singleton PDA `["pool_owner"]`, gated by WOTS only.
#[account]
#[derive(InitSpace)]
pub struct PoolOwner {
    pub key: WotsKey,
    pub pending: PendingWithdraw,
    pub bump: u8,
}

/// Keyless trader account. PDA `["account", first_pk_hash]`, so a seed file alone finds it again.
#[account]
#[derive(InitSpace)]
pub struct TraderAccount {
    pub first_pk_hash: [u8; 32],
    pub key: WotsKey,
    /// Free collateral (USDC, 6 decimals). Collateral locked in positions is stored on each position.
    pub collateral: u64,
    pub pending: PendingWithdraw,
    /// Trading key (an ordinary wallet). Can open/close positions, can never withdraw. Default = none.
    pub trading_key: Pubkey,
    /// User limits for the trading key. 0 = no user limit (protocol limits still apply).
    pub max_position_size: u64,
    pub daily_loss_limit: u64,
    pub loss_today: u64,
    pub day_start: i64,
    pub frozen: bool,
    pub position_seq: u64,
    pub open_positions: u32,
    pub bump: u8,
    /// Sum of the sizes of this account's open positions (USD 6 dp), checked against `Market::max_account_size_usd`.
    pub open_size: u64,
}

impl TraderAccount {
    /// Rolls the daily-loss window and records a realized loss. Freezes trading when the limit is passed.
    pub fn record_loss(&mut self, loss: u64, now: i64) {
        let today = now - now.rem_euclid(SECONDS_PER_DAY);
        if today != self.day_start {
            self.day_start = today;
            self.loss_today = 0;
        }
        self.loss_today = self.loss_today.saturating_add(loss);
        if self.daily_loss_limit > 0 && self.loss_today > self.daily_loss_limit {
            self.frozen = true;
        }
    }
}

pub const SIDE_LONG: u8 = 0;
pub const SIDE_SHORT: u8 = 1;

/// Isolated-margin position. PDA `["position", account, seq]`.
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub account: Pubkey,
    pub seq: u64,
    pub side: u8,
    /// Notional, USD (6 decimals).
    pub size_usd: u64,
    /// Locked collateral, USDC.
    pub collateral: u64,
    /// Entry price, USD per unit of the asset (6 decimals).
    pub entry_price: u64,
    pub entry_borrow_index: u128,
    pub opened_at: i64,
    /// Who paid the rent; gets it back on close or liquidation.
    pub payer: Pubkey,
    pub bump: u8,
    /// `AssetMarket` id: 0 SOL, 1 BTC, 2 ETH.
    pub asset: u8,
}

/// Holds a WOTS signature while it is uploaded in chunks (it does not fit in one transaction).
/// PDA `["sigbuf", wots_owner, authority]`. Consumed (closed) by the commit that verifies it.
#[account(zero_copy)]
pub struct SigBuffer {
    /// The TraderAccount or PoolOwner the signature is for.
    pub wots_owner: Pubkey,
    /// Who created the buffer: the only key that can write chunks, gets the rent back.
    pub authority: Pubkey,
    pub sig: [u8; WOTS_SIG_LEN],
}

pub const SIG_BUFFER_SPACE: usize = 8 + 32 + 32 + WOTS_SIG_LEN;
