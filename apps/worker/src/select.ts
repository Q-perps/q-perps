// Pure selection logic of the liquidation bot (no I/O): which positions the program would liquidate at `price`.
import {
  BPS,
  MAINTENANCE_MARGIN_BPS,
  equity,
  isLiquidatable,
  projectedBorrowIndex,
  type BorrowState,
  type PositionState,
} from '@qperps/sdk';
import type { PublicKey } from '@solana/web3.js';

export interface Candidate {
  address: PublicKey;
  position: PositionState;
  /** Maintenance requirement minus equity (USD, 6 dp): larger = more underwater, liquidated first. */
  shortfall: bigint;
}

/**
 * Positions liquidatable at `price` (USD 6 dp) with the borrow index projected to `nowSecs`, the same way the
 * program accrues it inside `liquidate` (pool = pool vault balance). Most underwater first.
 */
export function selectLiquidatable(
  positions: { address: PublicKey; position: PositionState }[],
  market: BorrowState,
  pool: bigint,
  price: bigint,
  nowSecs: bigint,
): Candidate[] {
  if (price <= 0n) return [];
  const index = [projectedBorrowIndex(market, 0, pool, nowSecs), projectedBorrowIndex(market, 1, pool, nowSecs)];
  const out: Candidate[] = [];
  for (const { address, position } of positions) {
    const idx = index[position.side] as bigint;
    if (!isLiquidatable(position, price, idx)) continue;
    const maint = (position.sizeUsd * MAINTENANCE_MARGIN_BPS) / BPS;
    out.push({ address, position, shortfall: maint - equity(position, price, idx) });
  }
  return out.sort((a, b) => (b.shortfall > a.shortfall ? 1 : b.shortfall < a.shortfall ? -1 : 0));
}

/** Oracle cadence: refresh only with open positions, at most every `everyMs`, and only when stale. */
export function shouldRefreshOnCadence(a: {
  openPositions: number;
  stale: boolean;
  lastRefreshMs: number;
  nowMs: number;
  everyMs: number;
}): boolean {
  return a.everyMs > 0 && a.openPositions > 0 && a.stale && a.nowMs - a.lastRefreshMs >= a.everyMs;
}
