//! Pure perps math: borrow index, PnL and settlement. No account access, unit-tested below.

use crate::constants::*;
use crate::state::{AssetMarket, Market, Position, SIDE_LONG};

/// Utilization of one side = side OI / (pool * 50%), capped at 100%. RATE_PRECISION units.
pub fn utilization(side_oi: u64, pool: u64) -> u128 {
    if side_oi == 0 {
        return 0;
    }
    let cap = (pool as u128) * (MAX_SIDE_OI_BPS as u128) / (BPS as u128);
    if cap == 0 {
        return RATE_PRECISION;
    }
    ((side_oi as u128) * RATE_PRECISION / cap).min(RATE_PRECISION)
}

/// Borrow fee per hour (fraction of size, RATE_PRECISION units) = 0.001% + 0.01% * utilization.
pub fn borrow_rate_per_hour(side_oi: u64, pool: u64) -> u128 {
    BORROW_BASE_RATE_PER_HOUR + BORROW_SLOPE_RATE_PER_HOUR * utilization(side_oi, pool) / RATE_PRECISION
}

impl AssetMarket {
    /// Brings both cumulative borrow indexes up to `now` (Jupiter Perps style). Called on every interaction that
    /// touches positions, before OI or pool balance change, so each interval accrues at the rate it actually had.
    /// The hourly rate is charged pro rata per second.
    pub fn accrue_borrow(&mut self, pool: u64, now: i64) {
        let dt = now.saturating_sub(self.last_borrow_update);
        if dt <= 0 {
            return;
        }
        let dt = dt as u128;
        self.cum_borrow_long += borrow_rate_per_hour(self.long_oi, pool) * dt / SECONDS_PER_HOUR;
        self.cum_borrow_short += borrow_rate_per_hour(self.short_oi, pool) * dt / SECONDS_PER_HOUR;
        self.last_borrow_update = now;
    }

    pub fn borrow_index(&self, side: u8) -> u128 {
        if side == SIDE_LONG {
            self.cum_borrow_long
        } else {
            self.cum_borrow_short
        }
    }

    pub fn side_oi_mut(&mut self, side: u8) -> &mut u64 {
        if side == SIDE_LONG {
            &mut self.long_oi
        } else {
            &mut self.short_oi
        }
    }
}

impl Market {
    /// Total OI of one side across all assets.
    pub fn side_oi_mut(&mut self, side: u8) -> &mut u64 {
        if side == SIDE_LONG {
            &mut self.long_oi
        } else {
            &mut self.short_oi
        }
    }
}

pub fn fee(size: u64, exempt: bool) -> u64 {
    if exempt {
        0
    } else {
        ((size as u128) * (FEE_BPS as u128) / (BPS as u128)) as u64
    }
}

/// Splits a fee into (buyback, pool).
pub fn split_fee(fee: u64) -> (u64, u64) {
    let buyback = ((fee as u128) * (BUYBACK_SHARE_BPS as u128) / (BPS as u128)) as u64;
    (buyback, fee - buyback)
}

/// Signed PnL in USD (6 decimals): size * (exit - entry) / entry, sign flipped for shorts.
pub fn pnl(side: u8, size: u64, entry: u64, exit: u64) -> i128 {
    let delta = exit as i128 - entry as i128;
    let raw = (size as i128) * delta / (entry as i128);
    if side == SIDE_LONG {
        raw
    } else {
        -raw
    }
}

pub fn borrow_fee(size: u64, entry_index: u128, index_now: u128) -> u64 {
    let d = index_now.saturating_sub(entry_index);
    ((size as u128) * d / RATE_PRECISION).min(u64::MAX as u128) as u64
}

/// Equity = collateral + PnL - borrow fee.
pub fn equity(pos: &Position, price: u64, index_now: u128) -> i128 {
    pos.collateral as i128 + pnl(pos.side, pos.size_usd, pos.entry_price, price)
        - borrow_fee(pos.size_usd, pos.entry_borrow_index, index_now) as i128
}

pub fn is_liquidatable(pos: &Position, price: u64, index_now: u128) -> bool {
    let maint = (pos.size_usd as i128) * (MAINTENANCE_MARGIN_BPS as i128) / (BPS as i128);
    equity(pos, price, index_now) < maint
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Settlement {
    pub pnl: i128,
    pub borrow_fee: u64,
    pub fee: u64,
    /// Paid out to free collateral.
    pub to_user: u64,
    /// Collateral vault -> pool vault (losses, borrow fee, pool share of fee).
    pub pool_in: u64,
    /// Pool vault -> collateral vault (profit, capped by the pool).
    pub pool_out: u64,
    /// Collateral vault -> buyback vault.
    pub buyback_in: u64,
}

/// Close settlement. Payment order out of collateral + profit: loss, borrow fee, platform fee. The pool pays profit
/// up to its balance and absorbs bad debt (equity below zero).
pub fn settle_close(
    pos: &Position,
    price: u64,
    index_now: u128,
    exempt: bool,
    pool_balance: u64,
    max_profit_bps: u64,
) -> Settlement {
    // profit is capped at `max_profit_bps` of size (launch: 100%); losses are not capped
    let cap = (pos.size_usd as u128 * max_profit_bps as u128 / BPS as u128) as i128;
    let pnl = pnl(pos.side, pos.size_usd, pos.entry_price, price).min(cap);
    let borrow = borrow_fee(pos.size_usd, pos.entry_borrow_index, index_now);
    let fee = fee(pos.size_usd, exempt);
    let profit: u64 = if pnl > 0 { (pnl.min(pool_balance as i128)) as u64 } else { 0 };
    let loss: u128 = if pnl < 0 { (-pnl) as u128 } else { 0 };

    let mut avail = pos.collateral as u128 + profit as u128;
    let loss_paid = loss.min(avail);
    avail -= loss_paid;
    let borrow_paid = (borrow as u128).min(avail);
    avail -= borrow_paid;
    let fee_paid = (fee as u128).min(avail);
    avail -= fee_paid;
    let (buyback, fee_pool) = split_fee(fee_paid as u64);

    Settlement {
        pnl,
        borrow_fee: borrow_paid as u64,
        fee: fee_paid as u64,
        to_user: avail as u64,
        pool_in: (loss_paid + borrow_paid) as u64 + fee_pool,
        pool_out: profit,
        buyback_in: buyback,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::SIDE_SHORT;
    use anchor_lang::prelude::Pubkey;

    fn pos(side: u8, size: u64, collateral: u64, entry: u64) -> Position {
        Position {
            account: Pubkey::default(),
            seq: 0,
            side,
            size_usd: size,
            collateral,
            entry_price: entry,
            entry_borrow_index: 0,
            opened_at: 0,
            payer: Pubkey::default(),
            bump: 0,
            asset: 0,
        }
    }

    #[test]
    fn rates() {
        assert_eq!(borrow_rate_per_hour(0, 1_000), BORROW_BASE_RATE_PER_HOUR);
        // side OI = 50% of pool -> utilization 100%
        assert_eq!(utilization(500, 1_000), RATE_PRECISION);
        assert_eq!(borrow_rate_per_hour(500, 1_000), 110_000);
        assert_eq!(borrow_rate_per_hour(250, 1_000), 60_000);
        assert_eq!(utilization(10, 0), RATE_PRECISION);
    }

    #[test]
    fn close_with_profit_and_loss() {
        let p = pos(SIDE_LONG, 100_000_000, 50_000_000, 100_000_000); // $100 long @ $100, $50 collateral
        let s = settle_close(&p, 110_000_000, 0, false, u64::MAX, u64::MAX);
        assert_eq!(s.pnl, 10_000_000);
        assert_eq!(s.fee, 100_000);
        assert_eq!(s.to_user, 50_000_000 + 10_000_000 - 100_000);
        assert_eq!(s.pool_out, 10_000_000);
        assert_eq!(s.pool_in, 50_000);
        assert_eq!(s.buyback_in, 50_000);

        let short = pos(SIDE_SHORT, 100_000_000, 50_000_000, 100_000_000);
        let s = settle_close(&short, 110_000_000, 0, true, u64::MAX, u64::MAX);
        assert_eq!(s.pnl, -10_000_000);
        assert_eq!(s.to_user, 40_000_000);
        assert_eq!(s.pool_in, 10_000_000);
        // bad debt: pool absorbs it
        let s = settle_close(&short, 200_000_000, 0, false, u64::MAX, u64::MAX);
        assert_eq!(s.to_user, 0);
        assert_eq!(s.pool_in, 50_000_000);
        // profit capped by pool
        let s = settle_close(&p, 200_000_000, 0, true, 7, u64::MAX);
        assert_eq!(s.pool_out, 7);
        // profit capped at 100% of size: $30 long, price x3 -> pays $30, not $60
        let small = pos(SIDE_LONG, 30_000_000, 6_000_000, 100_000_000);
        let s = settle_close(&small, 300_000_000, 0, true, u64::MAX, 10_000);
        assert_eq!(s.pnl, 30_000_000);
        assert_eq!(s.pool_out, 30_000_000);
        assert_eq!(s.to_user, 36_000_000);
        // losses are not capped by it
        let s = settle_close(&small, 90_000_000, 0, true, u64::MAX, 10_000);
        assert_eq!(s.pnl, -3_000_000);
    }

    #[test]
    fn liquidation_threshold() {
        let p = pos(SIDE_LONG, 100_000_000, 50_000_000, 100_000_000);
        // equity at $60: 50 - 40 = 10 = maintenance -> not yet
        assert!(!is_liquidatable(&p, 60_000_000, 0));
        assert!(is_liquidatable(&p, 59_000_000, 0));
    }
}
