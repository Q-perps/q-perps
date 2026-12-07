// Terminal session state outside React Query: the Q account address (persisted, it is public) and the seed
// loaded for this tab (memory only: never stored, never sent; gone on reload or "Forget seed").
import { storageKey } from '../../lib/storage.js';
import { useSyncExternalStore } from 'react';
import { LIVE_ENABLED } from '../flags.js';
import type { SeedInfo } from './chain.js';

const ACCOUNT_KEY = storageKey('q-account');
const ASSET_KEY = storageKey('q-asset');
const MODE_KEY = storageKey('q-mode');
export type Mode = 'live' | 'paper';

interface Session {
  account: string | null;
  seed: SeedInfo | null;
  /** Selected market: 0 SOL, 1 BTC, 2 ETH (persisted per browser). */
  asset: number;
  /** live: real on-chain account; paper: simulated account in this browser. */
  mode: Mode;
}

function readAsset(): number {
  try {
    const v = Number(localStorage.getItem(ASSET_KEY));
    return v === 1 || v === 2 ? v : 0;
  } catch {
    return 0;
  }
}

function readMode(): Mode {
  if (!LIVE_ENABLED) return 'paper';
  try {
    return localStorage.getItem(MODE_KEY) === 'paper' ? 'paper' : 'live';
  } catch {
    return 'live';
  }
}

function readAccount(): string | null {
  try {
    return localStorage.getItem(ACCOUNT_KEY);
  } catch {
    return null;
  }
}

let state: Session = {
  account: typeof localStorage === 'undefined' ? null : readAccount(),
  seed: null,
  asset: typeof localStorage === 'undefined' ? 0 : readAsset(),
  mode: typeof localStorage === 'undefined' ? 'live' : readMode(),
};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setAccount(account: string | null): void {
  state = { ...state, account };
  try {
    if (account) localStorage.setItem(ACCOUNT_KEY, account);
    else localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    // storage blocked: the account is found again from the seed file or the trading key
  }
  emit();
}

export function setAsset(asset: number): void {
  state = { ...state, asset };
  try {
    localStorage.setItem(ASSET_KEY, String(asset));
  } catch {
    // storage blocked: the choice lasts for this tab
  }
  emit();
}

export function setMode(mode: Mode): void {
  if (!LIVE_ENABLED && mode === 'live') return;
  state = { ...state, mode };
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // storage blocked: the choice lasts for this tab
  }
  emit();
}

export function setSeed(seed: SeedInfo | null): void {
  if (state.seed && state.seed !== seed) state.seed.seed.fill(0);
  state = { ...state, seed };
  emit();
}

export function useSession(): Session {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}
