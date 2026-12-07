import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  WOTS_SIG_LEN,
  chunkSignature,
  decodeSeedFile,
  deriveKey,
  digits,
  encodeSeedFile,
  generateSeed,
  recoverPkHash,
  sign,
  toHex,
  tradingKeyIntentHash,
  verify,
  withdrawIntentHash,
  poolWithdrawIntentHash,
} from '../src/index.ts';

const seed = new Uint8Array(32).fill(7);
const msg = sha256(new TextEncoder().encode('hello'));

describe('wots', () => {
  test('seed file round trip', () => {
    const s = generateSeed();
    expect(s.length).toBe(32);
    expect(decodeSeedFile(encodeSeedFile(s))).toEqual(s);
    expect(() => decodeSeedFile('{"kind":"x"}')).toThrow();
  });

  test('derivation is deterministic and label/index separated', () => {
    expect(deriveKey(seed, 0).pkHash).toEqual(deriveKey(seed, 0).pkHash);
    expect(toHex(deriveKey(seed, 0).pkHash)).not.toBe(toHex(deriveKey(seed, 1).pkHash));
    expect(toHex(deriveKey(seed, 0, 'pool').pkHash)).not.toBe(toHex(deriveKey(seed, 0).pkHash));
  });

  test('digits: 67 nibbles, checksum', () => {
    const zero = digits(new Uint8Array(32));
    expect(zero.length).toBe(67);
    // checksum = 64 * 15 = 960 = 0x3c0
    expect(zero.slice(64)).toEqual([3, 12, 0]);
    expect(digits(new Uint8Array(32).fill(0xff)).slice(64)).toEqual([0, 0, 0]);
  });

  test('sign / verify', () => {
    const k = deriveKey(seed, 3);
    const sig = sign(k, msg);
    expect(sig.length).toBe(WOTS_SIG_LEN);
    expect(recoverPkHash(sig, msg)).toEqual(k.pkHash);
    expect(verify(sig, msg, k.pkHash)).toBe(true);
    const other = sha256(new TextEncoder().encode('other'));
    expect(verify(sig, other, k.pkHash)).toBe(false);
    const bad = sig.slice();
    bad[100]! ^= 1;
    expect(verify(bad, msg, k.pkHash)).toBe(false);
    expect(verify(sig, msg, deriveKey(seed, 4).pkHash)).toBe(false);
  });

  test('intents are domain separated and bind every field', () => {
    const base = {
      programId: new Uint8Array(32).fill(1),
      target: new Uint8Array(32).fill(2),
      nonce: 5n,
      expiry: 1_800_000_000n,
      nextPkHash: new Uint8Array(32).fill(3),
      amount: 1_000_000n,
      recipient: new Uint8Array(32).fill(4),
    };
    const w = toHex(withdrawIntentHash(base));
    expect(toHex(poolWithdrawIntentHash(base))).not.toBe(w);
    expect(toHex(withdrawIntentHash({ ...base, nonce: 6n }))).not.toBe(w);
    expect(toHex(withdrawIntentHash({ ...base, amount: 2n }))).not.toBe(w);
    expect(toHex(withdrawIntentHash({ ...base, recipient: new Uint8Array(32).fill(9) }))).not.toBe(w);
    const t = tradingKeyIntentHash({
      ...base,
      tradingKey: new Uint8Array(32),
      maxPositionSize: 0n,
      dailyLossLimit: 0n,
    });
    expect(t.length).toBe(32);
    // independent re-implementation of the byte layout shared with the program (wots.rs)
    const le = (v: bigint) => {
      const b = Buffer.alloc(8);
      b.writeBigInt64LE(v);
      return b;
    };
    const layout = Buffer.concat([
      Buffer.from('QPERPS_WITHDRAW_V1'),
      Buffer.alloc(32, 1),
      Buffer.alloc(32, 2),
      le(5n),
      le(1_000_000n),
      Buffer.alloc(32, 4),
      le(1_800_000_000n),
      Buffer.alloc(32, 3),
    ]);
    expect(w).toBe(createHash('sha256').update(layout).digest('hex'));
  });

  test('chunking covers the signature', () => {
    const sig = sign(deriveKey(seed, 0), msg);
    const chunks = chunkSignature(sig);
    expect(chunks.map((c) => c.offset)).toEqual([0, 900, 1800]);
    expect(chunks.reduce((n, c) => n + c.data.length, 0)).toBe(WOTS_SIG_LEN);
  });
});
