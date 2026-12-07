// Number formatting for the terminal (en-US, tabular). Missing values render as a dash, never 0 or NaN.

export const DASH = '–';

const cache = new Map<string, Intl.NumberFormat>();
function nf(min: number, maxD: number, extra: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const k = `${min}:${maxD}:${JSON.stringify(extra)}`;
  let f = cache.get(k);
  if (!f) {
    f = new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: maxD, ...extra });
    cache.set(k, f);
  }
  return f;
}

const ok = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);

/** $1,234.56 (2 dp), negative as -$1.20. */
export function fmtUsd(n: number | null | undefined, dp = 2): string {
  if (!ok(n)) return DASH;
  const s = nf(dp, dp).format(Math.abs(n));
  return `${n < 0 ? '-' : ''}$${s}`;
}

/** Signed USD: +$1.20 / -$1.20. */
export function fmtSignedUsd(n: number | null | undefined, dp = 2): string {
  if (!ok(n)) return DASH;
  return `${n >= 0 ? '+' : '-'}$${nf(dp, dp).format(Math.abs(n))}`;
}

/** Price with 2-4 dp depending on magnitude. */
export function fmtPrice(n: number | null | undefined): string {
  if (!ok(n)) return DASH;
  const dp = n >= 1000 ? 2 : n >= 1 ? 3 : 5;
  return nf(dp, dp).format(n);
}

/** $1.24M, $12.4K, $950.00. */
export function fmtCompactUsd(n: number | null | undefined): string {
  if (!ok(n)) return DASH;
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1e9) return `${sign}$${nf(2, 2).format(a / 1e9)}B`;
  if (a >= 1e6) return `${sign}$${nf(2, 2).format(a / 1e6)}M`;
  if (a >= 1e4) return `${sign}$${nf(1, 1).format(a / 1e3)}K`;
  return `${sign}$${nf(2, 2).format(a)}`;
}

/** +1.23% / -0.40%. */
export function fmtPct(n: number | null | undefined, dp = 2, signed = true): string {
  if (!ok(n)) return DASH;
  const s = nf(dp, dp).format(Math.abs(n));
  return `${n < 0 ? '-' : signed ? '+' : ''}${s}%`;
}

/** Integer with grouping: 529,472,545. */
export function fmtInt(n: number | bigint | null | undefined): string {
  if (n === null || n === undefined) return DASH;
  return nf(0, 0).format(n);
}

/** Seconds -> "4s", "2m 10s", "3h 5m". */
export function fmtAge(sec: number | null | undefined): string {
  if (!ok(sec)) return DASH;
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** 0x-less hex, shortened: ab12cd…ef90. */
export function shortHex(hex: string, head = 6, tail = 4): string {
  return hex.length <= head + tail + 1 ? hex : `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

export const shortAddr = (a: string): string => shortHex(a, 4, 4);
