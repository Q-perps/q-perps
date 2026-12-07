//! Every risk parameter lives here, in code. There is no instruction that can change any of them.

use anchor_lang::prelude::*;

// ---------- PDA seeds ----------
pub const MARKET_SEED: &[u8] = b"market";
pub const ASSET_SEED: &[u8] = b"asset";
pub const POOL_OWNER_SEED: &[u8] = b"pool_owner";
pub const ACCOUNT_SEED: &[u8] = b"account";
pub const POSITION_SEED: &[u8] = b"position";
pub const SIG_BUFFER_SEED: &[u8] = b"sigbuf";
pub const COLLATERAL_VAULT_SEED: &[u8] = b"collateral_vault";
pub const POOL_VAULT_SEED: &[u8] = b"pool_vault";
pub const BUYBACK_VAULT_SEED: &[u8] = b"buyback_vault";
pub const BURN_VAULT_SEED: &[u8] = b"burn_vault";

// ---------- WOTS (n = 32 bytes, w = 16) ----------
pub const WOTS_N: usize = 32;
pub const WOTS_W: u8 = 16;
pub const WOTS_LEN1: usize = 64; // 256 bits / 4 bits per digit
pub const WOTS_LEN2: usize = 3; // checksum <= 64 * 15 = 960 < 16^3
pub const WOTS_LEN: usize = WOTS_LEN1 + WOTS_LEN2; // 67 chains
pub const WOTS_SIG_LEN: usize = WOTS_LEN * WOTS_N; // 2144 bytes

/// Intent domains. Each WOTS-gated action signs a different domain, so a signature for one action can
/// never be replayed as another.
pub const DOMAIN_WITHDRAW: &[u8] = b"QPERPS_WITHDRAW_V1";
pub const DOMAIN_POOL_WITHDRAW: &[u8] = b"QPERPS_POOL_WITHDRAW_V1";
pub const DOMAIN_TRADING_KEY: &[u8] = b"QPERPS_TRADING_KEY_V1";
pub const DOMAIN_CLOSE_ONLY: &[u8] = b"QPERPS_CLOSE_ONLY_V1";
/// `Market::close_only` value that pauses new positions (anything else = open; v1 left a timestamp there).
pub const CLOSE_ONLY_ON: i64 = 1;

/// A signed intent can not be valid for longer than this (seconds).
pub const MAX_INTENT_TTL: i64 = 24 * 60 * 60;

// ---------- Units ----------
/// USD amounts and prices use 6 decimals (same as USDC): 1_000_000 = $1.
pub const USD_DECIMALS: u32 = 6;
pub const BPS: u64 = 10_000;
/// Borrow-rate index precision: 1e9 = 100%.
pub const RATE_PRECISION: u128 = 1_000_000_000;
pub const SECONDS_PER_HOUR: u128 = 3_600;
pub const SECONDS_PER_DAY: i64 = 86_400;

// ---------- Risk parameters ----------
/// Initial margin 20% of size = max leverage 5x (every market).
pub const INITIAL_MARGIN_BPS: u64 = 2_000;
/// Liquidation when equity < 10% of size.
pub const MAINTENANCE_MARGIN_BPS: u64 = 1_000;
/// Open interest cap per side, summed over all assets: 50% of the pool.
pub const MAX_SIDE_OI_BPS: u64 = 5_000;
/// Platform fee 0.1% of size on open and on close.
pub const FEE_BPS: u64 = 10;
/// Share of platform fees that goes to the $TICKER buyback vault (the rest goes to the pool).
pub const BUYBACK_SHARE_BPS: u64 = 5_000;
/// Smallest position, $1.
pub const MIN_POSITION_USD: u64 = 1_000_000;
/// Holders of >= 0.1% of the ticker supply pay no platform fee.
pub const FEE_EXEMPT_SUPPLY_BPS: u64 = 10;

/// Borrow fee per hour = 0.001% + 0.01% * utilization, of position size. In RATE_PRECISION units.
pub const BORROW_BASE_RATE_PER_HOUR: u128 = 10_000; // 0.001%
pub const BORROW_SLOPE_RATE_PER_HOUR: u128 = 100_000; // 0.01% at 100% utilization

// ---------- Oracle ----------
/// Pyth Solana Receiver program (owner of PriceUpdateV2 accounts), same on mainnet and devnet.
pub const PYTH_RECEIVER_PROGRAM: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
/// Pyth SOL/USD feed id.
pub const SOL_USD_FEED_ID: [u8; 32] = [
    0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb, 0xa4, 0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1, 0xda, 0x39, 0x2a, 0x0d, 0x2f,
    0x8e, 0xd0, 0xc6, 0xc7, 0xbc, 0x0f, 0x4c, 0xfa, 0xc8, 0xc2, 0x80, 0xb5, 0x6d,
];
// ---------- Markets ----------
pub const ASSET_SOL: u8 = 0;
pub const ASSET_BTC: u8 = 1;
pub const ASSET_ETH: u8 = 2;
pub const NUM_ASSETS: u8 = 3;

/// Pyth BTC/USD feed id.
pub const BTC_USD_FEED_ID: [u8; 32] = [
    0xe6, 0x2d, 0xf6, 0xc8, 0xb4, 0xa8, 0x5f, 0xe1, 0xa6, 0x7d, 0xb4, 0x4d, 0xc1, 0x2d, 0xe5, 0xdb, 0x33, 0x0f, 0x7a,
    0xc6, 0x6b, 0x72, 0xdc, 0x65, 0x8a, 0xfe, 0xdf, 0x0f, 0x4a, 0x41, 0x5b, 0x43,
];
/// Pyth ETH/USD feed id.
pub const ETH_USD_FEED_ID: [u8; 32] = [
    0xff, 0x61, 0x49, 0x1a, 0x93, 0x11, 0x12, 0xdd, 0xf1, 0xbd, 0x81, 0x47, 0xcd, 0x1b, 0x64, 0x13, 0x75, 0xf7, 0x9f,
    0x58, 0x25, 0x12, 0x6d, 0x66, 0x54, 0x80, 0x87, 0x46, 0x34, 0xfd, 0x0a, 0xce,
];

/// Feed id and push-oracle account (shard 0, same address on mainnet and devnet) per asset id. Fixed in code:
/// `init_asset` copies them, nobody can point a market at another price account.
pub const ASSETS: [([u8; 32], Pubkey); 3] = [
    (SOL_USD_FEED_ID, pubkey!("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE")),
    (BTC_USD_FEED_ID, pubkey!("4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo")),
    (ETH_USD_FEED_ID, pubkey!("42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC")),
];

/// Upper bound for `Market::max_price_age` (seconds). The age itself is set once at `initialize`: 10 s when the team
/// pushes fresh Hermes updates with every trade, up to ~75 s when the market relies on Pyth's sponsored pusher alone
/// (mainnet SOL/USD: an update every 20-55 s; devnet: 25-60 s).
pub const MAX_PRICE_AGE_LIMIT: i64 = 120;
/// Reject Pyth prices whose confidence interval is wider than 1% of the price.
pub const MAX_CONF_BPS: u64 = 100;

// ---------- DEX cross-check (mainnet build) ----------
pub const WHIRLPOOL_PROGRAM: Pubkey = pubkey!("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc");
/// Orca Whirlpool SOL/USDC (mainnet).
pub const SOL_USDC_WHIRLPOOL: Pubkey = pubkey!("Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE");
pub const WSOL_MINT: Pubkey = pubkey!("So11111111111111111111111111111111111111112");
/// New positions are refused when Pyth and the DEX disagree by more than 1%.
pub const MAX_DEX_DEVIATION_BPS: u64 = 100;
