import { Keypair, PublicKey } from '@solana/web3.js';
import { RATE_PRECISION, USD, type BorrowState, type PositionState } from '@qperps/sdk';
import { describe, expect, it } from 'vitest';
import { selectLiquidatable, shouldRefreshOnCadence } from '../src/select.js';

const market = (over: Partial<BorrowState> = {}): BorrowState => ({
  longOi: 0n,
  shortOi: 0n,
  cumBorrowLong: 0n,
  cumBorrowShort: 0n,
  lastBorrowUpdate: 1_000n,
  ...over,
});

// $1000 size, $500 collateral (2x), entry $100. Maintenance = $100: long liquidates below ~$60, short above ~$140.
const pos = (side: 0 | 1, over: Partial<PositionState> = {}): { address: PublicKey; position: PositionState } => ({
  address: Keypair.generate().publicKey,
  position: {
    account: PublicKey.default,
    seq: 0n,
    side,
    sizeUsd: 1000n * USD,
    collateral: 500n * USD,
    entryPrice: 100n * USD,
    entryBorrowIndex: 0n,
    openedAt: 1_000n,
    asset: 0,
    payer: PublicKey.default,
    ...over,
  },
});

const pool = 1_000_000n * USD;

describe('selectLiquidatable', () => {
  it('picks longs below and shorts above the maintenance line', () => {
    const long = pos(0);
    const short = pos(1);
    const m = market();
    expect(selectLiquidatable([long, short], m, pool, 100n * USD, 1_000n)).toEqual([]);
    expect(selectLiquidatable([long, short], m, pool, 61n * USD, 1_000n)).toEqual([]);
    expect(selectLiquidatable([long, short], m, pool, 59n * USD, 1_000n).map((c) => c.address)).toEqual([long.address]);
    expect(selectLiquidatable([long, short], m, pool, 141n * USD, 1_000n).map((c) => c.address)).toEqual([
      short.address,
    ]);
  });

  it('counts accrued borrow fees, projected to now like the program', () => {
    const long = pos(0);
    // At $62 equity = 500 - 380 = $120 > $100: safe without fees.
    const m = market({ longOi: 1000n * USD, lastBorrowUpdate: 0n });
    expect(selectLiquidatable([long], m, pool, 62n * USD, 0n)).toEqual([]);
    // A borrow index 3% higher (fee $30) pushes equity to $90 < $100.
    const accrued = market({ cumBorrowLong: (RATE_PRECISION * 3n) / 100n, lastBorrowUpdate: 0n });
    expect(selectLiquidatable([long], accrued, pool, 62n * USD, 0n)).toHaveLength(1);
    // Projection: ~0.0011%/h at near-zero utilization over 3000 h ≈ 3.3% of size.
    const later = selectLiquidatable([long], m, pool, 62n * USD, 3000n * 3600n);
    expect(later).toHaveLength(1);
  });

  it('orders by shortfall, most underwater first, and ignores a zero price', () => {
    const a = pos(0, { collateral: 450n * USD });
    const b = pos(0, { collateral: 300n * USD });
    const got = selectLiquidatable([a, b], market(), pool, 50n * USD, 1_000n);
    expect(got.map((c) => c.address)).toEqual([b.address, a.address]);
    expect(got[0]!.shortfall).toBeGreaterThan(got[1]!.shortfall);
    expect(selectLiquidatable([a, b], market(), pool, 0n, 1_000n)).toEqual([]);
  });
});

describe('shouldRefreshOnCadence', () => {
  const base = { openPositions: 1, stale: true, lastRefreshMs: 0, nowMs: 60_000, everyMs: 30_000 };
  it('only with open positions, a stale account, after the interval, and when enabled', () => {
    expect(shouldRefreshOnCadence(base)).toBe(true);
    expect(shouldRefreshOnCadence({ ...base, openPositions: 0 })).toBe(false);
    expect(shouldRefreshOnCadence({ ...base, stale: false })).toBe(false);
    expect(shouldRefreshOnCadence({ ...base, lastRefreshMs: 40_000 })).toBe(false);
    expect(shouldRefreshOnCadence({ ...base, everyMs: 0 })).toBe(false);
  });
});
