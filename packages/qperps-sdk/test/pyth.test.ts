import { describe, expect, test } from 'bun:test';
import {
  PYTH_SOL_USD_ACCOUNT,
  PYTH_SOL_USD_FEED_ID,
  decodePriceUpdateV2,
  priceAge,
  priceFeedAccount,
} from '../src/pyth.js';
import { PYTH_SOL_USD_PRICE_ACCOUNT } from '../src/index.js';

function fakeUpdate(price: bigint, expo: number, publishTime: number, verified = true): Uint8Array {
  const d = new Uint8Array(134);
  d.set([34, 241, 35, 99, 157, 126, 244, 205]);
  d[40] = verified ? 1 : 0;
  const base = verified ? 41 : 42;
  d.set(Buffer.from(PYTH_SOL_USD_FEED_ID, 'hex'), base);
  const dv = new DataView(d.buffer);
  dv.setBigInt64(base + 32, price, true);
  dv.setBigUint64(base + 40, 2_873_715n, true);
  dv.setInt32(base + 48, expo, true);
  dv.setBigInt64(base + 52, BigInt(publishTime), true);
  return d;
}

describe('pyth', () => {
  test('push-oracle shard 0 PDA is the account the program accepts', async () => {
    const pda = await priceFeedAccount(0);
    expect(pda.toBase58()).toBe(PYTH_SOL_USD_ACCOUNT.toBase58());
    expect(pda.toBase58()).toBe(PYTH_SOL_USD_PRICE_ACCOUNT.toBase58());
  });

  test('decodes PriceUpdateV2 into 6-decimal USD', () => {
    const p = decodePriceUpdateV2(fakeUpdate(6_305_578_967n, -8, 1_000));
    expect(p.price).toBe(63_055_789n);
    expect(p.conf).toBe(28_737n);
    expect(p.verified).toBe(true);
    expect(p.feedId).toBe(PYTH_SOL_USD_FEED_ID);
    expect(priceAge(p, 1_012)).toBe(12);
  });

  test('rejects other accounts', () => {
    expect(() => decodePriceUpdateV2(new Uint8Array(134))).toThrow();
  });
});
