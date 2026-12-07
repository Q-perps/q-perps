//! Price sources, parsed by hand (no pyth / orca crates: they lag behind Anchor 1.x).

use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::QPerpsError;

/// Pyth `PriceUpdateV2` (pyth-solana-receiver-sdk), Anchor account:
/// disc[8] | write_authority[32] | verification_level (borsh enum: 0 = Partial{u8}, 1 = Full) |
/// feed_id[32] | price i64 | conf u64 | exponent i32 | publish_time i64 | prev_publish_time i64 |
/// ema_price i64 | ema_conf u64 | posted_slot u64
pub const PRICE_UPDATE_V2_DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

pub struct OraclePrice {
    /// USD per unit of the asset, 6 decimals.
    pub price: u64,
    /// Pyth publish time of this price (unix seconds).
    pub publish_time: i64,
}

fn rd<const N: usize>(data: &[u8], off: usize) -> Result<[u8; N]> {
    data.get(off..off + N)
        .and_then(|s| s.try_into().ok())
        .ok_or_else(|| error!(QPerpsError::InvalidOracle))
}

/// Scales `value * 10^expo` to 6 decimals.
fn to_usd6(value: u64, expo: i32) -> Result<u64> {
    let shift = expo + USD_DECIMALS as i32;
    let v = value as u128;
    let out = if shift >= 0 {
        v.checked_mul(10u128.pow(shift as u32)).ok_or(QPerpsError::MathOverflow)?
    } else {
        v / 10u128.pow((-shift) as u32)
    };
    u64::try_from(out).map_err(|_| error!(QPerpsError::MathOverflow))
}

pub fn read_pyth(info: &AccountInfo, expected: &Pubkey, feed: &[u8; 32], now: i64, max_age: i64) -> Result<OraclePrice> {
    require_keys_eq!(info.key(), *expected, QPerpsError::InvalidOracle);
    require_keys_eq!(*info.owner, PYTH_RECEIVER_PROGRAM, QPerpsError::InvalidOracle);
    let data = info.try_borrow_data()?;
    require!(data.len() >= 8 && data[..8] == PRICE_UPDATE_V2_DISCRIMINATOR, QPerpsError::InvalidOracle);
    // Only fully verified (all guardian signatures) updates are accepted.
    require!(data.get(40) == Some(&1), QPerpsError::OracleNotVerified);
    let base = 41;
    let feed_id: [u8; 32] = rd(&data, base)?;
    require!(feed_id == *feed, QPerpsError::OracleFeedMismatch);
    let price = i64::from_le_bytes(rd(&data, base + 32)?);
    let conf = u64::from_le_bytes(rd(&data, base + 40)?);
    let expo = i32::from_le_bytes(rd(&data, base + 48)?);
    let publish_time = i64::from_le_bytes(rd(&data, base + 52)?);

    require!(price > 0, QPerpsError::InvalidPrice);
    require!(publish_time + max_age >= now, QPerpsError::StalePrice);
    let price = price as u64;
    require!(
        (conf as u128) * (BPS as u128) <= (price as u128) * (MAX_CONF_BPS as u128),
        QPerpsError::PriceUncertain
    );
    let price = to_usd6(price, expo)?;
    require!(price > 0, QPerpsError::InvalidPrice);
    Ok(OraclePrice { price, publish_time })
}

/// Orca Whirlpool account offsets: disc[8] whirlpools_config[32] bump[1] tick_spacing u16 fee_tier_index_seed[2]
/// fee_rate u16 protocol_fee_rate u16 liquidity u128 | sqrt_price u128 @65 | tick i32 | fees_owed_a u64 |
/// fees_owed_b u64 | token_mint_a @101 | token_vault_a @133 | fee_growth_global_a u128 | token_mint_b @181
const WP_SQRT_PRICE: usize = 65;
const WP_MINT_A: usize = 101;
const WP_MINT_B: usize = 181;
/// SOL has 9 decimals, USDC 6: USD per SOL = (sqrt_price / 2^64)^2 * 10^3.
const SOL_USDC_DECIMAL_SHIFT: u128 = 1_000;

/// SOL price in USD (6 decimals) from the Orca SOL/USDC whirlpool.
pub fn read_whirlpool(info: &AccountInfo, usdc_mint: &Pubkey) -> Result<u64> {
    require_keys_eq!(info.key(), SOL_USDC_WHIRLPOOL, QPerpsError::InvalidDexPool);
    require_keys_eq!(*info.owner, WHIRLPOOL_PROGRAM, QPerpsError::InvalidDexPool);
    let data = info.try_borrow_data()?;
    let mint_a = Pubkey::new_from_array(rd(&data, WP_MINT_A).map_err(|_| error!(QPerpsError::InvalidDexPool))?);
    let mint_b = Pubkey::new_from_array(rd(&data, WP_MINT_B).map_err(|_| error!(QPerpsError::InvalidDexPool))?);
    require_keys_eq!(mint_a, WSOL_MINT, QPerpsError::InvalidDexPool);
    require_keys_eq!(mint_b, *usdc_mint, QPerpsError::InvalidDexPool);
    let sqrt = u128::from_le_bytes(rd(&data, WP_SQRT_PRICE).map_err(|_| error!(QPerpsError::InvalidDexPool))?);
    // (sqrt >> 32)^2 = sqrt^2 / 2^64; then * 1e3 (decimals) * 1e6 (USD 6dp) / 2^64.
    let s = sqrt >> 32;
    let p = s
        .checked_mul(s)
        .and_then(|v| v.checked_mul(SOL_USDC_DECIMAL_SHIFT * 1_000_000))
        .ok_or(QPerpsError::MathOverflow)?
        >> 64;
    u64::try_from(p).map_err(|_| error!(QPerpsError::MathOverflow))
}

/// Refuses new positions when Pyth and the DEX disagree by more than 1%. The devnet build skips the check
/// (devnet pools do not trade at market prices).
#[allow(unused_variables)]
pub fn check_dex(dex: &AccountInfo, usdc_mint: &Pubkey, pyth_price: u64) -> Result<()> {
    #[cfg(not(feature = "devnet"))]
    {
        let dex_price = read_whirlpool(dex, usdc_mint)?;
        let diff = pyth_price.abs_diff(dex_price) as u128;
        require!(
            diff * (BPS as u128) <= (pyth_price as u128) * (MAX_DEX_DEVIATION_BPS as u128),
            QPerpsError::DexPriceDeviation
        );
    }
    Ok(())
}
