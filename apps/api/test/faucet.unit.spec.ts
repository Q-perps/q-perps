import { describe, expect, it } from 'vitest';
import { DAY_MS, FaucetLedger } from '../src/chain/faucet.ledger.js';

describe('faucet ledger', () => {
  it('one claim per wallet per window', () => {
    const l = new FaucetLedger(3);
    expect(l.reserve('w1', 'ip', 0).ok).toBe(true);
    const again = l.reserve('w1', 'other-ip', 1000);
    expect(again).toMatchObject({ ok: false, reason: 'wallet', retryAt: DAY_MS });
    expect(l.reserve('w1', 'ip', DAY_MS).ok).toBe(true);
  });

  it('a few claims per IP, freed as the window passes', () => {
    const l = new FaucetLedger(2);
    expect(l.reserve('a', 'ip', 0).ok).toBe(true);
    expect(l.reserve('b', 'ip', 10).ok).toBe(true);
    expect(l.reserve('c', 'ip', 20)).toMatchObject({ ok: false, reason: 'ip', retryAt: DAY_MS });
    expect(l.reserve('c', 'ip2', 20).ok).toBe(true);
    expect(l.reserve('d', 'ip', DAY_MS + 1).ok).toBe(true);
  });

  it('release undoes a failed claim (wallet and IP)', () => {
    const l = new FaucetLedger(1);
    const r = l.reserve('a', 'ip', 0);
    expect(r.ok).toBe(true);
    if (r.ok) r.release();
    expect(l.reserve('a', 'ip', 1).ok).toBe(true);
  });

  it('concurrent requests for one wallet: only the first passes', () => {
    const l = new FaucetLedger(10);
    const results = [l.reserve('w', 'a', 5), l.reserve('w', 'b', 5), l.reserve('w', 'c', 5)];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });
});
