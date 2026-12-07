// Wallet facade: the ONLY wallet code in the entry chunk. Components use this store,
// never the wallet libraries directly, so nothing breaks outside a provider and the initial load carries zero
// web3 code. The heavy part (Wallet Standard discovery, the picker, the analytics bridge) is one dynamic
// import: the shell. It loads on (a) a click on Connect, (b) hover/focus of the button (preload), (c) idle time
// after the first paint when this browser was connected before (storage flag), so auto-reconnect needs
// no click. Solana only: Wallet Standard wallets (Phantom, Solflare, Backpack), no WalletConnect project id.

import { storageKey } from '../lib/storage.js';
import { useSyncExternalStore } from 'react';

export type WalletStatus = 'idle' | 'loading' | 'ready' | 'connecting' | 'connected' | 'error';

export interface WalletState {
  status: WalletStatus;
  /** Short form for display (`7xKX…9fQa`), the app's own UI only. */
  label?: string | undefined;
  /** Always undefined on Solana. */
  chainId?: number | undefined;
  /** Base58 public key of the connected account (app UI and transaction building only, never analytics). */
  address?: string | undefined;
  /** Wallet name (`Phantom`), for display. */
  walletName?: string | undefined;
}

export interface Shell {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /** Signs serialized transactions with the connected account in one wallet prompt. */
  signTransactions(txs: Uint8Array[]): Promise<Uint8Array[]>;
}

const CONNECTED_FLAG = storageKey('wallet-connected');
let state: WalletState = { status: 'idle' };
let shell: Promise<Shell> | undefined;
const listeners = new Set<() => void>();

export function setWalletState(next: WalletState): void {
  state = next;
  try {
    if (next.status === 'connected') localStorage.setItem(CONNECTED_FLAG, '1');
    else if (next.status === 'ready') localStorage.removeItem(CONNECTED_FLAG);
  } catch {
    // storage may be blocked (private mode); reconnect then needs a click
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Starts (once) the download of the wallet shell; safe to call on every hover (no visible state change). */
export function preloadWallet(): Promise<Shell> {
  if (!shell) {
    shell = import('./shell.js')
      .then((m) => m.startShell(setWalletState, wasConnected()))
      .catch((e: unknown) => {
        shell = undefined; // allow a retry
        setWalletState({ status: 'error' });
        throw e;
      });
  }
  return shell;
}

/** Opens the wallet picker and connects. Rejects when the user closes the picker or rejects in the wallet. */
export async function connectWallet(): Promise<void> {
  if (state.status !== 'ready') setWalletState({ status: 'loading' });
  const s = await preloadWallet();
  try {
    await s.connect();
  } catch (e) {
    setWalletState({ status: 'ready' }); // closed or rejected in the wallet: back to the button
    throw e;
  }
}

export async function disconnectWallet(): Promise<void> {
  const s = await preloadWallet();
  await s.disconnect();
}

/** Signs serialized transactions (legacy or v0 wire format) with the connected wallet. */
export async function signTransactions(txs: Uint8Array[]): Promise<Uint8Array[]> {
  const s = await preloadWallet();
  return s.signTransactions(txs);
}

export function getWalletState(): WalletState {
  return state;
}

function wasConnected(): boolean {
  try {
    return localStorage.getItem(CONNECTED_FLAG) === '1';
  } catch {
    return false;
  }
}

/** After the first paint, in idle time: reload the shell if this browser was connected before. */
export function resumeWalletIfConnected(): void {
  if (!wasConnected()) return;
  const run = (): void => void preloadWallet().catch(() => undefined);
  if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1);
}

export function useWallet(): WalletState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}
