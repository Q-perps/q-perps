// Pure terminal math, no web3 imports (stays in the light route chunk). Mirrors programs/q_perps/src/math.rs and
// packages/qperps-sdk (tests check both agree). USD amounts and prices use 6 decimals, like USDC.

import { MULTI_ASSET } from '../flags.js';

export const USD = 1_000_000n;
export const BPS = 10_000n;
export const RATE_PRECISION = 1_000_000_000n;
// 20% initial margin = 5x on every market (SOL, BTC, ETH) with update 1; until then SOL only, 50% = 2x
export const INITIAL_MARGIN_BPS = MULTI_ASSET ? 2_000n : 5_000n;
export const MAINTENANCE_MARGIN_BPS = 1_000n;
export const MAX_SIDE_OI_BPS = 5_000n;
/** Live launch limits (the mainnet market is initialized with them): all open positions of one account sum to at most
 * $30, a position wins at most 100% of its size. Live reads the on-chain values when the market is up. Paper has no
 * such limits. */
export const MAX_ACCOUNT_SIZE_USD = 30n * USD;
export const MAX_PROFIT_BPS = 10_000n;
export const FEE_BPS = 10n;
export const MIN_POSITION_USD = 1_000_000n;
export const BORROW_BASE_RATE_PER_HOUR = 10_000n;
export const BORROW_SLOPE_RATE_PER_HOUR = 100_000n;
// Oldest Pyth price accepted until the market's own value is read (set at initialize: 75 s on Pyth's sponsored
// pusher alone, 10 s with Hermes pushes)
export const MAX_PRICE_AGE_SECS = 75;
export const MAX_LEVERAGE = MULTI_ASSET ? 5 : 2;

/** Asset ids of the program (`AssetMarket` seed): 0 SOL, 1 BTC, 2 ETH. */
export const ASSET_SYMBOLS = ['SOL', 'BTC', 'ETH'] as const;
/** Markets offered in the UI: SOL only until update 1 is turned on. */
export const ENABLED_ASSETS: readonly number[] = MULTI_ASSET ? [0, 1, 2] : [0];
/** Paper trading simulates every market at live prices, without the live launch limits. */
export const PAPER_ASSETS: readonly number[] = [0, 1, 2];

export type SideName = 'long' | 'short';
export const sideIndex = (s: SideName): 0 | 1 => (s === 'long' ? 0 : 1);

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

export function utilization(sideOi: bigint, pool: bigint): bigint {
  if (sideOi === 0n) return 0n;
  const cap = (pool * MAX_SIDE_OI_BPS) / BPS;
  if (cap === 0n) return RATE_PRECISION;
  return min((sideOi * RATE_PRECISION) / cap, RATE_PRECISION);
}

/** Hourly borrow rate as a fraction of size in RATE_PRECISION units (1e9 = 100%). */
export function borrowRatePerHour(sideOi: bigint, pool: bigint): bigint {
  return BORROW_BASE_RATE_PER_HOUR + (BORROW_SLOPE_RATE_PER_HOUR * utilization(sideOi, pool)) / RATE_PRECISION;
}

/** Rate (RATE_PRECISION units) to a percentage number: 10_000n -> 0.001. */
export const rateToPct = (r: bigint): number => (Number(r) / Number(RATE_PRECISION)) * 100;

export interface BorrowState {
  longOi: bigint;
  shortOi: bigint;
  cumBorrowLong: bigint;
  cumBorrowShort: bigint;
  lastBorrowUpdate: bigint;
}

/** Borrow index projected to `now` (unix s); the on-chain value only moves on interactions. */
export function projectedBorrowIndex(m: BorrowState, side: 0 | 1, pool: bigint, now: bigint): bigint {
  const dt = now - m.lastBorrowUpdate;
  const idx = side === 0 ? m.cumBorrowLong : m.cumBorrowShort;
  if (dt <= 0n) return idx;
  const oi = side === 0 ? m.longOi : m.shortOi;
  return idx + (borrowRatePerHour(oi, pool) * dt) / 3600n;
}

/** Price PnL. With `capBps` (live market) profit is capped at that share of size, as the program pays it on close;
 * losses are never capped. Paper passes no cap. */
export function pnl(side: 0 | 1, size: bigint, entry: bigint, exit: bigint, capBps?: bigint): bigint {
  if (entry === 0n) return 0n;
  const raw = (size * (exit - entry)) / entry;
  const p = side === 0 ? raw : -raw;
  if (capBps === undefined) return p;
  const cap = (size * capBps) / BPS;
  return p > cap ? cap : p;
}

export function borrowFee(size: bigint, entryIndex: bigint, indexNow: bigint): bigint {
  const d = indexNow > entryIndex ? indexNow - entryIndex : 0n;
  return (size * d) / RATE_PRECISION;
}

export interface PositionLike {
  side: 0 | 1;
  sizeUsd: bigint;
  collateral: bigint;
  entryPrice: bigint;
  entryBorrowIndex: bigint;
}

export function equity(p: PositionLike, price: bigint, indexNow: bigint): bigint {
  return (
    p.collateral + pnl(p.side, p.sizeUsd, p.entryPrice, price) - borrowFee(p.sizeUsd, p.entryBorrowIndex, indexNow)
  );
}

/** Approximate liquidation price (ignores future borrow fees), like the SDK. */
export function liquidationPrice(p: PositionLike, indexNow: bigint): bigint {
  if (p.sizeUsd === 0n) return 0n;
  const maint = (p.sizeUsd * MAINTENANCE_MARGIN_BPS) / BPS;
  const buffer = p.collateral - borrowFee(p.sizeUsd, p.entryBorrowIndex, indexNow) - maint;
  const move = (buffer * p.entryPrice) / p.sizeUsd;
  return p.side === 0 ? p.entryPrice - move : p.entryPrice + move;
}

export function platformFee(size: bigint, exempt: boolean): bigint {
  return exempt ? 0n : (size * FEE_BPS) / BPS;
}

// ---------- order preview ----------

export interface OrderInput {
  side: SideName;
  sizeUsd: bigint;
  collateral: bigint;
  /** Mark price, 6 decimals. */
  price: bigint | null;
  /** Totals across all assets: the 50%-of-pool cap applies to each side's sum. */
  market: { longOi: bigint; shortOi: bigint; closeOnly?: boolean } | null;
  /** This asset's OI: drives its borrow rate. */
  asset: { longOi: bigint; shortOi: bigint } | null;
  pool: bigint | null;
  feeExempt: boolean;
  account: {
    collateral: bigint;
    maxPositionSize: bigint;
    frozen: boolean;
    tradingKeyMatches: boolean;
  } | null;
  /** Live account limit: market cap and the account's open size. Null on paper (no limits). */
  limit: { maxAccountSizeUsd?: bigint; openSize: bigint } | null;
}

export interface OrderPreview {
  fee: bigint;
  leverage: number;
  liqPrice: bigint | null;
  borrowRate: bigint | null;
  borrowPerHour: bigint | null;
  /** Room left under the live per-account limit, null on paper. */
  accountRoom: bigint | null;
  /** Remaining open interest room on this side (50% of the pool). */
  oiRoom: bigint | null;
  /** First blocking reason, or null when the order can be sent. */
  block: string | null;
}

export function previewOrder(o: OrderInput): OrderPreview {
  const s = sideIndex(o.side);
  const fee = platformFee(o.sizeUsd, o.feeExempt);
  const leverage = o.collateral > 0n ? Number((o.sizeUsd * 10_000n) / o.collateral) / 10_000 : 0;
  const liqPrice =
    o.price && o.sizeUsd > 0n
      ? liquidationPrice(
          { side: s, sizeUsd: o.sizeUsd, collateral: o.collateral, entryPrice: o.price, entryBorrowIndex: 0n },
          0n,
        )
      : null;
  const sideOi = o.market ? (s === 0 ? o.market.longOi : o.market.shortOi) : null;
  const assetOi = o.asset ? (s === 0 ? o.asset.longOi : o.asset.shortOi) : null;
  const borrowRate = assetOi !== null && o.pool !== null ? borrowRatePerHour(assetOi + o.sizeUsd, o.pool) : null;
  const borrowPerHour = borrowRate !== null ? (o.sizeUsd * borrowRate) / RATE_PRECISION : null;
  const accountMax = o.limit ? (o.limit.maxAccountSizeUsd ?? MAX_ACCOUNT_SIZE_USD) : null;
  const accountRoom = o.limit && accountMax !== null ? max(0n, accountMax - o.limit.openSize) : null;
  const oiRoom = o.pool !== null && sideOi !== null ? max(0n, (o.pool * MAX_SIDE_OI_BPS) / BPS - sideOi) : null;

  let block: string | null = null;
  if (!o.market || !o.asset || o.pool === null) block = 'Market not live';
  else if (o.market.closeOnly) block = 'Close-only: new positions paused';
  else if (!o.account) block = 'No Q account';
  else if (!o.account.tradingKeyMatches) block = 'Wallet is not the trading key';
  else if (o.account.frozen) block = 'Trading frozen';
  else if (!o.price) block = 'No price';
  else if (o.sizeUsd < MIN_POSITION_USD) block = 'Minimum size $1';
  else if (o.collateral * BPS < o.sizeUsd * INITIAL_MARGIN_BPS) block = `Leverage above ${MAX_LEVERAGE}x`;
  else if (o.account.maxPositionSize > 0n && o.sizeUsd > o.account.maxPositionSize) block = 'Above trading key limit';
  else if (accountRoom !== null && accountMax !== null && o.sizeUsd > accountRoom)
    block = `Max open per account $${unitsToNumber(accountMax)}`;
  else if (oiRoom !== null && o.sizeUsd > oiRoom) block = 'Open interest cap';
  else if (o.account.collateral < o.collateral + fee) block = 'Not enough collateral';
  return { fee, leverage, liqPrice, borrowRate, borrowPerHour, accountRoom, oiRoom, block };
}

// ---------- units ----------

/** "12.5" -> 12_500_000n. Returns null for anything that is not a plain non-negative decimal. */
export function parseUsd(input: string): bigint | null {
  const s = input.trim().replace(/,/g, '');
  if (!/^\d*(\.\d*)?$/.test(s) || s === '' || s === '.') return null;
  const [whole = '0', frac = ''] = s.split('.');
  return BigInt(whole || '0') * USD + BigInt((frac + '000000').slice(0, 6));
}

export const unitsToNumber = (v: bigint): number => Number(v) / Number(USD);
export const numberToUnits = (v: number): bigint => BigInt(Math.round(v * Number(USD)));

/** Collateral needed for `size` at `leverage` (rounded up so the 50% margin rule holds). */
export function collateralFor(size: bigint, leverage: number): bigint {
  if (leverage <= 0) return 0n;
  const lev = BigInt(Math.round(leverage * 10_000));
  return (size * 10_000n + lev - 1n) / lev;
}

// ---------- Pyth ----------

export interface PythPrice {
  price: number;
  conf: number;
  publishTime: number;
}

/** Hermes `/v2/updates/price/*` JSON -> price of the first parsed feed. */
export function parseHermes(json: unknown): PythPrice | null {
  const parsed = (
    json as { parsed?: { price?: { price?: string; conf?: string; expo?: number; publish_time?: number } }[] }
  )?.parsed?.[0]?.price;
  if (!parsed || parsed.price === undefined || parsed.expo === undefined || parsed.publish_time === undefined)
    return null;
  const scale = 10 ** parsed.expo;
  const price = Number(parsed.price) * scale;
  if (!Number.isFinite(price) || price <= 0) return null;
  return { price, conf: Number(parsed.conf ?? 0) * scale, publishTime: parsed.publish_time };
}

export interface OraclePrice {
  verified: boolean;
  feedId: string;
  price: number;
  conf: number;
  publishTime: number;
  postedSlot: bigint;
}

/** Decodes a Pyth receiver PriceUpdateV2 account (the push-oracle account the program reads). */
export function decodePriceUpdate(data: Uint8Array): OraclePrice | null {
  if (data.length < 8 + 32 + 1 + 84) return null;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 8 + 32;
  const level = data[o]!;
  o += level === 0 ? 2 : 1; // Partial { num_signatures: u8 } | Full
  const feedId = Array.from(data.subarray(o, o + 32), (b) => b.toString(16).padStart(2, '0')).join('');
  o += 32;
  const price = v.getBigInt64(o, true);
  const conf = v.getBigUint64(o + 8, true);
  const expo = v.getInt32(o + 16, true);
  const publishTime = Number(v.getBigInt64(o + 20, true));
  const postedSlot = data.length >= o + 60 ? v.getBigUint64(o + 52, true) : 0n;
  const scale = 10 ** expo;
  return {
    verified: level === 1,
    feedId,
    price: Number(price) * scale,
    conf: Number(conf) * scale,
    publishTime,
    postedSlot,
  };
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** base-asset volume traded in the bar (Coinbase) */
  volume?: number;
}

/** Coinbase Exchange candles (`[time, low, high, open, close, volume]`, newest first) -> ascending candles. */
export function cbToCandles(json: unknown): Candle[] {
  if (!Array.isArray(json)) return [];
  const out: Candle[] = [];
  for (const row of json) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const [time, low, high, open, close, volume] = row as number[];
    if ([time, low, high, open, close].some((x) => typeof x !== 'number' || !Number.isFinite(x))) continue;
    const c: Candle = { time: time!, open: open!, high: high!, low: low!, close: close! };
    if (typeof volume === 'number' && Number.isFinite(volume)) c.volume = volume;
    out.push(c);
  }
  out.sort((x, y) => x.time - y.time);
  return out.filter((c, i) => i === 0 || c.time !== out[i - 1]!.time);
}

/** Coinbase granularities (seconds). 300 candles max per request. */
export const RESOLUTIONS = [
  { label: '1m', sec: 60 },
  { label: '5m', sec: 300 },
  { label: '15m', sec: 900 },
  { label: '1h', sec: 3600 },
  { label: '6h', sec: 21_600 },
  { label: '1D', sec: 86_400 },
] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

/** Close of the candle nearest to `at` (unix s), for the 24h change base. */
export function closeAt(candles: Candle[], at: number): number | null {
  let best: Candle | null = null;
  for (const c of candles) if (c.time <= at && (!best || c.time > best.time)) best = c;
  return best ? best.close : null;
}

/** Percentage change, null when there is no base. */
export function pctChange(now: number | null | undefined, base: number | null | undefined): number | null {
  if (!now || !base) return null;
  return ((now - base) / base) * 100;
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Base58 of raw bytes (memcmp filters on discriminators: PublicKey would pad them to 32 bytes). */
export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let s = '';
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = '1' + s;
  }
  return s;
}
