import { PublicKey } from '@solana/web3.js';
import * as sdk from '@qperps/sdk';
import { describe, expect, it } from 'vitest';
import {
  MAX_LEVERAGE,
  base58,
  borrowRatePerHour,
  cbToCandles,
  closeAt,
  collateralFor,
  decodePriceUpdate,
  equity,
  liquidationPrice,
  parseUsd,
  pctChange,
  pnl,
  previewOrder,
  projectedBorrowIndex,
  utilization,
  type OrderInput,
} from '../src/features/trade/calc.js';
import {
  fmtAge,
  fmtCompactUsd,
  fmtPct,
  fmtPrice,
  fmtSignedUsd,
  fmtUsd,
  shortHex,
} from '../src/features/trade/format.js';

const U = 1_000_000n;

describe('risk math mirrors the SDK (and so the program)', () => {
  const cases = [
    [0n, 100_000n * U],
    [10_000n * U, 100_000n * U],
    [49_999n * U, 100_000n * U],
    [60_000n * U, 100_000n * U],
    [5n * U, 0n],
  ] as const;
  it('utilization and borrow rate', () => {
    for (const [oi, pool] of cases) {
      expect(utilization(oi, pool)).toBe(sdk.utilization(oi, pool));
      expect(borrowRatePerHour(oi, pool)).toBe(sdk.borrowRatePerHour(oi, pool));
    }
    // 0.001% + 0.01% x utilization: empty pool side = base rate, full side = 0.011%
    expect(borrowRatePerHour(0n, 100n * U)).toBe(10_000n);
    expect(borrowRatePerHour(50n * U, 100n * U)).toBe(110_000n);
  });

  it('pnl, equity, liquidation price and projected index', () => {
    const p = {
      account: PublicKey.default,
      seq: 0n,
      side: 0 as const,
      sizeUsd: 500n * U,
      collateral: 250n * U,
      entryPrice: 63n * U,
      entryBorrowIndex: 1_000n,
      openedAt: 0n,
      payer: PublicKey.default,
      asset: 0,
    };
    for (const side of [0, 1] as const) {
      const pos = { ...p, side };
      for (const price of [50n * U, 63n * U, 70_123_456n]) {
        expect(pnl(side, pos.sizeUsd, pos.entryPrice, price)).toBe(sdk.pnl(side, pos.sizeUsd, pos.entryPrice, price));
        expect(equity(pos, price, 5_000n)).toBe(sdk.equity(pos, price, 5_000n));
      }
      expect(liquidationPrice(pos, 9_000_000n)).toBe(sdk.liquidationPrice(pos, 9_000_000n));
    }
    // live caps profit at 100% of size, losses are not capped; paper (no cap) pays the raw move
    expect(pnl(0, 30n * U, 63n * U, 200n * U, 10_000n)).toBe(30n * U);
    expect(pnl(0, 30n * U, 63n * U, 31_500_000n, 10_000n)).toBe(-15n * U);
    expect(pnl(0, 30n * U, 63n * U, 126n * U)).toBe(30n * U);
    expect(pnl(0, 30n * U, 63n * U, 189n * U)).toBe(60n * U);
    // 2x long at $63: liquidation at 10% equity -> 63 * (1 - 0.4) = 37.8
    expect(liquidationPrice({ ...p, entryBorrowIndex: 0n }, 0n)).toBe(37_800_000n);
    const m = {
      longOi: 20_000n * U,
      shortOi: 1_000n * U,
      cumBorrowLong: 123_456n,
      cumBorrowShort: 7n,
      lastBorrowUpdate: 1_000n,
    };
    for (const side of [0, 1] as const) {
      expect(projectedBorrowIndex(m, side, 100_000n * U, 4_600n)).toBe(
        sdk.projectedBorrowIndex(m, side, 100_000n * U, 4_600n),
      );
    }
  });
});

describe('order preview', () => {
  const base: OrderInput = {
    side: 'long',
    sizeUsd: 500n * U,
    collateral: 250n * U,
    price: 63n * U,
    market: { longOi: 0n, shortOi: 0n },
    asset: { longOi: 0n, shortOi: 0n },
    pool: 100_000n * U,
    feeExempt: false,
    account: { collateral: 400n * U, maxPositionSize: 0n, frozen: false, tradingKeyMatches: true },
    limit: { maxAccountSizeUsd: 2_000n * U, openSize: 0n },
  };
  it('computes fee, leverage, borrow and caps', () => {
    const p = previewOrder(base);
    expect(p.block).toBeNull();
    expect(p.fee).toBe(500_000n);
    expect(p.leverage).toBe(2);
    expect(p.liqPrice).toBe(37_800_000n);
    expect(p.accountRoom).toBe(2_000n * U);
    expect(previewOrder({ ...base, limit: { maxAccountSizeUsd: 2_000n * U, openSize: 1_800n * U } }).accountRoom).toBe(
      200n * U,
    );
    expect(previewOrder({ ...base, limit: null }).accountRoom).toBeNull();
    expect(p.oiRoom).toBe(50_000n * U);
    expect(previewOrder({ ...base, feeExempt: true }).fee).toBe(0n);
  });
  it('blocks with the first failing rule', () => {
    expect(previewOrder({ ...base, market: null }).block).toBe('Market not live');
    expect(previewOrder({ ...base, asset: null }).block).toBe('Market not live');
    expect(previewOrder({ ...base, account: null }).block).toBe('No Q account');
    // exactly the max leverage passes, one dollar less collateral does not
    const atMax = (500n * U) / BigInt(MAX_LEVERAGE);
    expect(previewOrder({ ...base, collateral: atMax - U }).block).toBe(`Leverage above ${MAX_LEVERAGE}x`);
    expect(previewOrder({ ...base, collateral: atMax }).block).toBeNull();
    expect(previewOrder({ ...base, sizeUsd: 3_000n * U, collateral: 1_500n * U }).block).toBe(
      'Max open per account $2000',
    );
    // the limit counts what the account already has open, both sides
    expect(previewOrder({ ...base, limit: { maxAccountSizeUsd: 2_000n * U, openSize: 1_600n * U } }).block).toBe(
      'Max open per account $2000',
    );
    expect(previewOrder({ ...base, sizeUsd: 900_000n }).block).toBe('Minimum size $1');
    expect(previewOrder({ ...base, account: { ...base.account!, collateral: 250n * U } }).block).toBe(
      'Not enough collateral',
    );
    expect(previewOrder({ ...base, account: { ...base.account!, frozen: true } }).block).toBe('Trading frozen');
    expect(previewOrder({ ...base, account: { ...base.account!, maxPositionSize: 100n * U } }).block).toBe(
      'Above trading key limit',
    );
    // the cap is on the total across markets, not on this asset
    expect(previewOrder({ ...base, market: { longOi: 49_800n * U, shortOi: 0n } }).block).toBe('Open interest cap');
    // launch default when the market has no value yet: $30
    expect(previewOrder({ ...base, limit: { openSize: 0n } }).block).toBe('Max open per account $30');
    // paper: no account limit
    expect(
      previewOrder({
        ...base,
        sizeUsd: 3_000n * U,
        collateral: 1_500n * U,
        account: { ...base.account!, collateral: 2_000n * U },
        limit: null,
      }).block,
    ).toBeNull();
  });
});

describe('units', () => {
  it('parses USD strings', () => {
    expect(parseUsd('12.5')).toBe(12_500_000n);
    expect(parseUsd('1,000')).toBe(1_000_000_000n);
    expect(parseUsd('.25')).toBe(250_000n);
    expect(parseUsd('0.1234567')).toBe(123_456n);
    for (const bad of ['', '.', 'abc', '-1', '1.2.3']) expect(parseUsd(bad)).toBeNull();
  });
  it('collateral for a leverage keeps the 50% initial margin rule', () => {
    for (const size of [1n * U, 333_333_333n, 500n * U]) {
      for (const lev of [1, 1.3, 1.7, 2]) {
        const c = collateralFor(size, lev);
        expect(c * 10_000n >= size * 5_000n).toBe(true);
      }
    }
    expect(collateralFor(500n * U, 2)).toBe(250n * U);
  });
});

describe('Pyth', () => {
  it('decodes a PriceUpdateV2 account like the SDK', () => {
    const d = new Uint8Array(134);
    d.set([34, 241, 35, 99, 157, 126, 244, 205], 0);
    d[40] = 1;
    d.set(Uint8Array.from(Buffer.from(sdk.SOL_USD_FEED_ID, 'hex')), 41);
    const v = new DataView(d.buffer);
    v.setBigInt64(73, 6_305_578_967n, true);
    v.setBigUint64(81, 2_873_715n, true);
    v.setInt32(89, -8, true);
    v.setBigInt64(93, 1_796_408_576n, true);
    v.setBigUint64(125, 42n, true);
    const p = decodePriceUpdate(d)!;
    expect(p.verified).toBe(true);
    expect(p.feedId).toBe(sdk.SOL_USD_FEED_ID);
    expect(p.price).toBeCloseTo(63.05578967, 8);
    expect(p.publishTime).toBe(1_796_408_576);
    expect(p.postedSlot).toBe(42n);
    const s = sdk.decodePriceUpdateV2(d);
    expect(s.publishTime).toBe(p.publishTime);
    expect(Number(s.price) / 1e6).toBeCloseTo(p.price, 5);
    expect(decodePriceUpdate(new Uint8Array(10))).toBeNull();
  });
});

describe('candles', () => {
  it('maps Coinbase rows ascending, drops bad rows and duplicates', () => {
    const rows = [[300, 1, 4, 2, 3, 10], [0, 1, 2, 1, 2, 5], [300, 1, 4, 2, 3, 10], [600, 'x', 1, 1, 1, 1], 'junk'];
    const c = cbToCandles(rows);
    expect(c.map((x) => x.time)).toEqual([0, 300]);
    expect(c[1]).toEqual({ time: 300, open: 2, high: 4, low: 1, close: 3, volume: 10 });
    expect(cbToCandles({ message: 'err' })).toEqual([]);
    expect(closeAt(c, 299)).toBe(2);
    expect(closeAt(c, -1)).toBeNull();
    expect(pctChange(110, 100)).toBeCloseTo(10);
    expect(pctChange(110, null)).toBeNull();
  });
});

describe('base58', () => {
  it('matches PublicKey for 32 bytes and keeps short buffers short', () => {
    const k = new PublicKey('4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK');
    expect(base58(k.toBytes())).toBe(k.toBase58());
    expect(base58(new Uint8Array(32))).toBe(PublicKey.default.toBase58());
    expect(base58(Uint8Array.of(0, 0, 1))).toBe('112');
  });
});

describe('format', () => {
  it('formats numbers for the terminal', () => {
    expect(fmtUsd(1234.5)).toBe('$1,234.50');
    expect(fmtUsd(-1.2)).toBe('-$1.20');
    expect(fmtUsd(null)).toBe('–');
    expect(fmtSignedUsd(0)).toBe('+$0.00');
    expect(fmtSignedUsd(-3)).toBe('-$3.00');
    expect(fmtPrice(63.12345)).toBe('63.123');
    expect(fmtPrice(Number.NaN)).toBe('–');
    expect(fmtCompactUsd(1_240_000)).toBe('$1.24M');
    expect(fmtCompactUsd(100_000)).toBe('$100.0K');
    expect(fmtPct(-5.84)).toBe('-5.84%');
    expect(fmtPct(0.001, 4, false)).toBe('0.0010%');
    expect(fmtAge(9)).toBe('9s');
    expect(fmtAge(130)).toBe('2m 10s');
    expect(fmtAge(-3)).toBe('0s');
    expect(shortHex('abcdef0123456789', 4, 2)).toBe('abcd…89');
  });
});
