// Paper trading: a simulated account in this browser. Same rules as the program (max leverage from calc, 0.1% fee on open and close,
// borrow fee by utilization, liquidation below 10% equity) at the live on-chain Pyth price, nothing is signed or sent.
// State lives in localStorage only, so it survives reloads but never leaves the device.
import { storageKey } from '../../lib/storage.js';
import { useSyncExternalStore } from 'react';
import { BPS, MAINTENANCE_MARGIN_BPS, RATE_PRECISION, USD, borrowRatePerHour, pnl, platformFee } from './calc.js';

const KEY = storageKey('paper-v1');
export const PAPER_START = 10_000n * USD;

export interface PaperPosition {
  id: string;
  asset: number;
  side: 0 | 1;
  sizeUsd: bigint;
  collateral: bigint;
  entryPrice: bigint;
  openedAt: number;
  /** Borrow accrued so far (USD 6 dp) and when it was last brought up to date. */
  borrow: bigint;
  borrowAt: number;
}

export interface PaperFill {
  id: string;
  asset: number;
  side: 0 | 1;
  sizeUsd: bigint;
  entryPrice: bigint;
  exitPrice: bigint;
  /** Net result for the trader: PnL - borrow - fees (USD 6 dp). */
  net: bigint;
  at: number;
  /** Open time (unix s), for the entry marker on the chart; absent on fills saved before it existed. */
  openedAt?: number;
  liquidated: boolean;
}

export interface PaperState {
  balance: bigint;
  positions: PaperPosition[];
  fills: PaperFill[];
}

const fresh = (): PaperState => ({ balance: PAPER_START, positions: [], fills: [] });

// bigint does not survive JSON: store as strings, revive on read.
const BIG = new Set(['balance', 'sizeUsd', 'collateral', 'entryPrice', 'borrow', 'exitPrice', 'net']);
function load(): PaperState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    return JSON.parse(raw, (k, v) => (BIG.has(k) && typeof v === 'string' ? BigInt(v) : v)) as PaperState;
  } catch {
    return fresh();
  }
}
function save(s: PaperState): void {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify(s, (_, v) => (typeof v === 'bigint' ? v.toString() : v)),
    );
  } catch {
    // storage blocked: paper state lasts for this tab only
  }
}

let state: PaperState = typeof localStorage === 'undefined' ? fresh() : load();
const listeners = new Set<() => void>();
function set(next: PaperState): void {
  state = next;
  save(next);
  listeners.forEach((l) => l());
}

export function usePaper(): PaperState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

/** Market inputs the simulation needs: price per asset and the borrow rate inputs. */
export interface PaperMarket {
  prices: (bigint | null)[];
  /** On-chain OI per asset, so paper borrow follows the real utilization. */
  oi: ({ longOi: bigint; shortOi: bigint } | null)[];
  pool: bigint | null;
}

const nowS = () => Math.floor(Date.now() / 1000);

/** Borrow accrued since `borrowAt` at the current utilization of that market side. */
function accrued(p: PaperPosition, m: PaperMarket, now: number): bigint {
  const dt = BigInt(Math.max(0, now - p.borrowAt));
  const oi = m.oi[p.asset];
  if (!oi || m.pool === null || dt === 0n) return p.borrow;
  const rate = borrowRatePerHour(p.side === 0 ? oi.longOi : oi.shortOi, m.pool);
  return p.borrow + (p.sizeUsd * rate * dt) / (RATE_PRECISION * 3600n);
}

export function paperView(p: PaperPosition, m: PaperMarket, now = nowS()) {
  const price = m.prices[p.asset] ?? null;
  const borrow = accrued(p, m, now);
  const pl = price !== null ? pnl(p.side, p.sizeUsd, p.entryPrice, price) : null;
  const equity = pl !== null ? p.collateral + pl - borrow : null;
  const maint = (p.sizeUsd * MAINTENANCE_MARGIN_BPS) / BPS;
  // price where equity = maintenance (ignoring future borrow), same formula as the program
  const room = p.collateral - borrow - maint;
  const move = (room * p.entryPrice) / p.sizeUsd;
  const liqPrice = p.side === 0 ? p.entryPrice - move : p.entryPrice + move;
  return {
    price,
    borrow,
    pnl: pl,
    equity,
    liqPrice: liqPrice > 0n ? liqPrice : 0n,
    liquidatable: equity !== null && equity < maint,
  };
}

export function paperOpen(o: { asset: number; side: 0 | 1; sizeUsd: bigint; collateral: bigint; price: bigint }): void {
  const fee = platformFee(o.sizeUsd, false);
  if (state.balance < o.collateral + fee) throw new Error('Not enough paper balance');
  const now = nowS();
  set({
    ...state,
    balance: state.balance - o.collateral - fee,
    positions: [
      {
        id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
        asset: o.asset,
        side: o.side,
        sizeUsd: o.sizeUsd,
        collateral: o.collateral,
        entryPrice: o.price,
        openedAt: now,
        borrow: 0n,
        borrowAt: now,
      },
      ...state.positions,
    ],
  });
}

function settle(p: PaperPosition, m: PaperMarket, liquidated: boolean): { back: bigint; fill: PaperFill } | null {
  const v = paperView(p, m);
  if (v.price === null || v.pnl === null) return null;
  const fee = liquidated ? 0n : platformFee(p.sizeUsd, false);
  // liquidation: the whole collateral goes to the pool, like the program
  const back = liquidated
    ? 0n
    : p.collateral + v.pnl - v.borrow - fee > 0n
      ? p.collateral + v.pnl - v.borrow - fee
      : 0n;
  const openFee = platformFee(p.sizeUsd, false);
  return {
    back,
    fill: {
      id: p.id,
      asset: p.asset,
      side: p.side,
      sizeUsd: p.sizeUsd,
      entryPrice: p.entryPrice,
      exitPrice: v.price,
      net: back - p.collateral - openFee,
      at: nowS(),
      openedAt: p.openedAt,
      liquidated,
    },
  };
}

export function paperClose(id: string, m: PaperMarket): void {
  const p = state.positions.find((x) => x.id === id);
  if (!p) return;
  const s = settle(p, m, false);
  if (!s) throw new Error('No price for this market yet');
  set({
    balance: state.balance + s.back,
    positions: state.positions.filter((x) => x.id !== id),
    fills: [s.fill, ...state.fills].slice(0, 50),
  });
}

/** Runs the liquidation check the liquidation bot runs; returns how many paper positions were liquidated. */
export function paperLiquidate(m: PaperMarket): number {
  const hit = state.positions.filter((p) => paperView(p, m).liquidatable);
  if (!hit.length) return 0;
  const fills = hit.map((p) => settle(p, m, true)?.fill).filter((f): f is PaperFill => !!f);
  set({
    ...state,
    positions: state.positions.filter((p) => !hit.includes(p)),
    fills: [...fills, ...state.fills].slice(0, 50),
  });
  return hit.length;
}

export function paperReset(): void {
  set(fresh());
}
