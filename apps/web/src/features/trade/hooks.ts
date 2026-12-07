// Data hooks. Chain reads await the lazy chain chunk; candles come from Coinbase (Pyth's public history API now
// needs a key); the mark is the on-chain Pyth push account the program itself reads.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { cbToCandles, closeAt, type Candle, type Resolution } from './calc.js';

let chainP: Promise<typeof import('./chain.js')> | undefined;
export const loadChain = () =>
  (chainP ??= import('./chain.js').catch((e: unknown) => {
    chainP = undefined;
    throw e;
  }));

export const qk = {
  snapshot: ['qp', 'snapshot'] as const,
  slot: ['qp', 'slot'] as const,
  trader: (a: string | null) => ['qp', 'trader', a] as const,
  byWallet: (w: string | null) => ['qp', 'by-wallet', w] as const,
  positions: (a: string | null) => ['qp', 'positions', a] as const,
  balances: (w: string | null, m: string | null) => ['qp', 'balances', w, m] as const,
  exemption: (w: string | null, t: string | null) => ['qp', 'exemption', w, t] as const,
};

export function useSnapshot() {
  return useQuery({
    queryKey: qk.snapshot,
    queryFn: async () => (await loadChain()).fetchSnapshot(),
    refetchInterval: 4000,
    staleTime: 2000,
    retry: 2,
  });
}

export function useSlot() {
  return useQuery({
    queryKey: qk.slot,
    queryFn: async () => (await loadChain()).fetchSlot(),
    refetchInterval: 1600,
    staleTime: 800,
  });
}

export function useTrader(address: string | null) {
  return useQuery({
    queryKey: qk.trader(address),
    queryFn: async () => (await loadChain()).fetchTrader(address!),
    enabled: !!address,
    refetchInterval: 6000,
    staleTime: 3000,
  });
}

export function useTradersByWallet(wallet: string | null, enabled: boolean) {
  return useQuery({
    queryKey: qk.byWallet(wallet),
    queryFn: async () => (await loadChain()).findTradersByWallet(wallet!),
    enabled: !!wallet && enabled,
    staleTime: 60_000,
    retry: 0,
  });
}

export function usePositions(account: string | null) {
  return useQuery({
    queryKey: qk.positions(account),
    queryFn: async () => (await loadChain()).fetchPositions(account!),
    enabled: !!account,
    refetchInterval: 6000,
    staleTime: 3000,
  });
}

export function useBalances(wallet: string | null, mint: string | null) {
  return useQuery({
    queryKey: qk.balances(wallet, mint),
    queryFn: async () => (await loadChain()).fetchWalletBalances(wallet!, mint),
    enabled: !!wallet,
    refetchInterval: 15_000,
    staleTime: 5000,
  });
}

const candlesUrl = (symbol: string) => `https://api.exchange.coinbase.com/products/${symbol}-USD/candles`;

async function fetchCandles(symbol: string, sec: number, signal: AbortSignal): Promise<Candle[]> {
  const res = await fetch(`${candlesUrl(symbol)}?granularity=${sec}`, { signal });
  if (!res.ok) throw new Error(`Candles ${res.status}`);
  return cbToCandles(await res.json());
}

/** One page (up to 300) of candles that end before `end` (unix s), for scrolling back in history. */
export async function fetchCandlesBefore(symbol: string, sec: number, end: number): Promise<Candle[]> {
  const iso = (t: number) => new Date(t * 1000).toISOString();
  const res = await fetch(
    `${candlesUrl(symbol)}?granularity=${sec}&start=${iso(end - 300 * sec)}&end=${iso(end - sec)}`,
  );
  if (!res.ok) throw new Error(`Candles ${res.status}`);
  return cbToCandles(await res.json());
}

export function useCandles(symbol: string, r: Resolution) {
  return useQuery({
    queryKey: ['qp', 'candles', symbol, r.sec],
    queryFn: ({ signal }) => fetchCandles(symbol, r.sec, signal),
    refetchInterval: r.sec <= 300 ? 10_000 : 30_000,
    staleTime: 5000,
  });
}

/** Close 24h ago (hourly candles), the base of the 24h change. */
export function useDayBase(symbol: string) {
  return useQuery({
    queryKey: ['qp', 'day-base', symbol],
    queryFn: async ({ signal }) =>
      closeAt(await fetchCandles(symbol, 3600, signal), Math.floor(Date.now() / 1000) - 86_400),
    refetchInterval: 300_000,
    staleTime: 120_000,
  });
}

/** Unix seconds, ticking every `ms`. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** Matches a CSS media query. */
export function useMedia(query: string): boolean {
  const [m, setM] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return m;
}
