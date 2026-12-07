/**
 * WOTS (Winternitz one-time signatures) over SHA-256, exactly as verified by the q_perps program.
 *
 * Parameters: n = 32 bytes, w = 16 (4-bit digits), 64 message chains + 3 checksum chains = 67 chains.
 * Signature = 67 * 32 = 2144 bytes. Chain step: x -> sha256(x). Public key commitment:
 * pkHash = sha256(H^15(sk_0) || ... || H^15(sk_66)).
 *
 * Keys come from one 32-byte seed file kept only by the user:
 *   keySeed(i)  = HMAC-SHA256(seed, "qperps-wots-v1" || label || u32be(i))
 *   sk_chain(j) = HMAC-SHA256(keySeed(i), u8(j))
 * Key i signs the intent with on-chain nonce i, and every intent commits to pkHash(key i+1). The account PDA is
 * derived from pkHash(key 0), so the seed file alone recovers the account.
 */
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';

export const WOTS_N = 32;
export const WOTS_W = 16;
export const WOTS_LEN1 = 64;
export const WOTS_LEN2 = 3;
export const WOTS_LEN = WOTS_LEN1 + WOTS_LEN2;
export const WOTS_SIG_LEN = WOTS_LEN * WOTS_N; // 2144
export const SEED_LEN = 32;

/** Key families derived from one seed. Trader accounts and the team pool owner never share keys. */
export type KeyLabel = 'account' | 'pool';

const enc = new TextEncoder();
const KDF_DOMAIN = enc.encode('qperps-wots-v1');

export interface WotsKey {
  index: number;
  /** 67 chain secrets, 32 bytes each. Never leaves the device. */
  secret: Uint8Array[];
  pkHash: Uint8Array;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function fromHex(h: string): Uint8Array {
  const s = h.trim().replace(/^0x/, '');
  if (s.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(s)) throw new Error('Invalid hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function chain(x: Uint8Array, steps: number): Uint8Array {
  let v = x;
  for (let i = 0; i < steps; i++) v = sha256(v);
  return v;
}

// ---------- seed file ----------

export function generateSeed(): Uint8Array {
  const seed = new Uint8Array(SEED_LEN);
  globalThis.crypto.getRandomValues(seed);
  return seed;
}

const SEED_FILE_KIND = 'qperps-wots-seed';

/** Seed file contents (JSON text). Whoever holds it controls withdrawals: store it offline. */
export function encodeSeedFile(seed: Uint8Array): string {
  if (seed.length !== SEED_LEN) throw new Error('Seed must be 32 bytes');
  return JSON.stringify({ kind: SEED_FILE_KIND, version: 1, seed: toHex(seed) }, null, 2) + '\n';
}

export function decodeSeedFile(text: string): Uint8Array {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Seed file is not valid JSON');
  }
  const f = parsed as { kind?: unknown; version?: unknown; seed?: unknown };
  if (f.kind !== SEED_FILE_KIND || f.version !== 1 || typeof f.seed !== 'string') {
    throw new Error('Not a Q-Perps seed file');
  }
  const seed = fromHex(f.seed);
  if (seed.length !== SEED_LEN) throw new Error('Seed must be 32 bytes');
  return seed;
}

// ---------- keys ----------

export function deriveKey(seed: Uint8Array, index: number, label: KeyLabel = 'account'): WotsKey {
  if (seed.length !== SEED_LEN) throw new Error('Seed must be 32 bytes');
  if (!Number.isInteger(index) || index < 0 || index > 0xffffffff) throw new Error('Invalid key index');
  const idx = new Uint8Array(4);
  new DataView(idx.buffer).setUint32(0, index, false);
  const keySeed = hmac(sha256, seed, concatBytes(KDF_DOMAIN, enc.encode(label), idx));
  const secret: Uint8Array[] = [];
  for (let j = 0; j < WOTS_LEN; j++) secret.push(hmac(sha256, keySeed, Uint8Array.of(j)));
  const ends = secret.map((s) => chain(s, WOTS_W - 1));
  return { index, secret, pkHash: sha256(concatBytes(...ends)) };
}

/** Public key hash of key `index` (what the program stores). */
export function pkHashAt(seed: Uint8Array, index: number, label: KeyLabel = 'account'): Uint8Array {
  return deriveKey(seed, index, label).pkHash;
}

// ---------- sign / verify ----------

/** 64 message nibbles (high nibble first) + 3 checksum nibbles of sum(15 - d), big-endian. */
export function digits(msgHash: Uint8Array): number[] {
  if (msgHash.length !== 32) throw new Error('Message hash must be 32 bytes');
  const d: number[] = [];
  for (const b of msgHash) d.push(b >> 4, b & 0x0f);
  let csum = 0;
  for (const x of d) csum += WOTS_W - 1 - x;
  d.push((csum >> 8) & 0x0f, (csum >> 4) & 0x0f, csum & 0x0f);
  return d;
}

export function sign(key: WotsKey, msgHash: Uint8Array): Uint8Array {
  const d = digits(msgHash);
  return concatBytes(...d.map((di, i) => chain(key.secret[i]!, di)));
}

export function recoverPkHash(sig: Uint8Array, msgHash: Uint8Array): Uint8Array {
  if (sig.length !== WOTS_SIG_LEN) throw new Error(`Signature must be ${WOTS_SIG_LEN} bytes`);
  const d = digits(msgHash);
  const ends = d.map((di, i) => chain(sig.subarray(i * WOTS_N, (i + 1) * WOTS_N), WOTS_W - 1 - di));
  return sha256(concatBytes(...ends));
}

export function verify(sig: Uint8Array, msgHash: Uint8Array, pkHash: Uint8Array): boolean {
  const r = recoverPkHash(sig, msgHash);
  return r.length === pkHash.length && r.every((x, i) => x === pkHash[i]);
}

/** Number of sha256 calls the program makes to verify `sig` over `msgHash` (chain completion + 1 final hash). */
export function verifyHashCount(msgHash: Uint8Array): number {
  return digits(msgHash).reduce((n, d) => n + (WOTS_W - 1 - d), 0) + 1;
}

// ---------- intents (must match programs/q_perps/src/wots.rs) ----------

export const DOMAIN_WITHDRAW = 'QPERPS_WITHDRAW_V1';
export const DOMAIN_POOL_WITHDRAW = 'QPERPS_POOL_WITHDRAW_V1';
export const DOMAIN_TRADING_KEY = 'QPERPS_TRADING_KEY_V1';
export const DOMAIN_CLOSE_ONLY = 'QPERPS_CLOSE_ONLY_V1';

const u64le = (v: bigint): Uint8Array => {
  if (v < 0n || v > 0xffff_ffff_ffff_ffffn) throw new Error('u64 out of range');
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
};
const i64le = (v: bigint): Uint8Array => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, v, true);
  return b;
};
const key32 = (k: Uint8Array, what: string): Uint8Array => {
  if (k.length !== 32) throw new Error(`${what} must be 32 bytes`);
  return k;
};

interface IntentBase {
  /** Program id, 32 bytes. */
  programId: Uint8Array;
  /** The TraderAccount PDA (or PoolOwner PDA), 32 bytes. */
  target: Uint8Array;
  /** Current on-chain nonce = index of the signing key. */
  nonce: bigint;
  /** Unix seconds. */
  expiry: bigint;
  /** pkHash of key nonce + 1. */
  nextPkHash: Uint8Array;
}

function intentHash(domain: string, b: IntentBase, fields: Uint8Array[]): Uint8Array {
  return sha256(
    concatBytes(
      enc.encode(domain),
      key32(b.programId, 'programId'),
      key32(b.target, 'target'),
      u64le(b.nonce),
      ...fields,
      i64le(b.expiry),
      key32(b.nextPkHash, 'nextPkHash'),
    ),
  );
}

export interface WithdrawIntent extends IntentBase {
  amount: bigint;
  /** Recipient USDC token account, 32 bytes. */
  recipient: Uint8Array;
}

/** sha256("QPERPS_WITHDRAW_V1" || program || account || nonce || amount || recipient || expiry || next). */
export function withdrawIntentHash(i: WithdrawIntent): Uint8Array {
  return intentHash(DOMAIN_WITHDRAW, i, [u64le(i.amount), key32(i.recipient, 'recipient')]);
}

export function poolWithdrawIntentHash(i: WithdrawIntent): Uint8Array {
  return intentHash(DOMAIN_POOL_WITHDRAW, i, [u64le(i.amount), key32(i.recipient, 'recipient')]);
}

export interface CloseOnlyIntent extends IntentBase {
  enabled: boolean;
}

/** sha256("QPERPS_CLOSE_ONLY_V1" || program || pool owner || nonce || enabled (1 byte) || expiry || next). */
export function closeOnlyIntentHash(i: CloseOnlyIntent): Uint8Array {
  return intentHash(DOMAIN_CLOSE_ONLY, i, [Uint8Array.of(i.enabled ? 1 : 0)]);
}

export interface TradingKeyIntent extends IntentBase {
  /** New trading key (32 zero bytes = disable). */
  tradingKey: Uint8Array;
  maxPositionSize: bigint;
  dailyLossLimit: bigint;
}

export function tradingKeyIntentHash(i: TradingKeyIntent): Uint8Array {
  return intentHash(DOMAIN_TRADING_KEY, i, [
    key32(i.tradingKey, 'tradingKey'),
    u64le(i.maxPositionSize),
    u64le(i.dailyLossLimit),
  ]);
}

/** Splits a signature into chunks that fit `write_sig_buffer` transactions. */
export function chunkSignature(sig: Uint8Array, chunkSize = 900): { offset: number; data: Uint8Array }[] {
  const out: { offset: number; data: Uint8Array }[] = [];
  for (let o = 0; o < sig.length; o += chunkSize) out.push({ offset: o, data: sig.subarray(o, o + chunkSize) });
  return out;
}
