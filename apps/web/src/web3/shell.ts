// The lazy wallet shell: everything heavy lives in this chunk and the chunks it pulls.
// Solana Wallet Standard directly: wallets register themselves in the page (Phantom, Solflare, Backpack), we
// list the ones that can connect and sign Solana transactions, and keep the facade store in sync.

import { storageKey } from '../lib/storage.js';
import { SolanaSignTransaction, type SolanaSignTransactionFeature } from '@solana/wallet-standard-features';
import { getWallets } from '@wallet-standard/app';
import type { IdentifierString, Wallet, WalletAccount } from '@wallet-standard/base';
import {
  StandardConnect,
  StandardDisconnect,
  StandardEvents,
  type StandardConnectFeature,
  type StandardDisconnectFeature,
  type StandardEventsFeature,
} from '@wallet-standard/features';
import { env } from '../env.js';
import type { Shell, WalletState } from './index.js';
import { openPicker } from './picker.js';

const LAST_WALLET = storageKey('wallet-name');
const CHAIN: IdentifierString = env.VITE_CLUSTER === 'mainnet-beta' ? 'solana:mainnet' : `solana:${env.VITE_CLUSTER}`;

export function shortLabel(account: string | undefined): string | undefined {
  return account ? `${account.slice(0, 4)}…${account.slice(-4)}` : undefined;
}

/** A wallet we can use: connect + sign Solana transactions. */
export function isSolanaWallet(w: Wallet): boolean {
  return (
    StandardConnect in w.features &&
    SolanaSignTransaction in w.features &&
    w.chains.some((c) => c.startsWith('solana:'))
  );
}

function remember(name: string | undefined): void {
  try {
    if (name) localStorage.setItem(LAST_WALLET, name);
    else localStorage.removeItem(LAST_WALLET);
  } catch {
    // storage blocked: reconnect needs a click
  }
}

function lastWallet(): string | undefined {
  try {
    return localStorage.getItem(LAST_WALLET) ?? undefined;
  } catch {
    return undefined;
  }
}

export async function startShell(update: (s: WalletState) => void, reconnect: boolean): Promise<Shell> {
  const registry = getWallets();
  let wallet: Wallet | undefined;
  let account: WalletAccount | undefined;
  let offEvents: (() => void) | undefined;

  const list = () => registry.get().filter(isSolanaWallet);

  const publish = () => {
    update(
      account && wallet
        ? { status: 'connected', address: account.address, label: shortLabel(account.address), walletName: wallet.name }
        : { status: 'ready' },
    );
  };

  const attach = (w: Wallet, acc: WalletAccount | undefined) => {
    offEvents?.();
    wallet = w;
    account = acc;
    if (acc) {
      remember(w.name);
      const events = (w.features as Partial<StandardEventsFeature>)[StandardEvents];
      offEvents = events?.on('change', ({ accounts }) => {
        if (!accounts) return;
        account = accounts[0];
        if (!account) wallet = undefined;
        publish();
      });
    }
    publish();
  };

  const connectTo = async (w: Wallet, silent: boolean) => {
    const res = await (w.features as StandardConnectFeature)[StandardConnect].connect(
      silent ? { silent: true } : undefined,
    );
    const acc = res.accounts.find((a) => a.chains.some((c) => c.startsWith('solana:'))) ?? res.accounts[0];
    if (!acc) throw new Error('No account in the wallet');
    attach(w, acc);
  };

  update({ status: 'ready' });

  // Silent reconnect to the wallet used last time; wallets may register a moment after the page loads.
  if (reconnect) {
    const name = lastWallet();
    const tryWallet = (w: Wallet) => {
      if (w.name !== name || account) return false;
      update({ status: 'connecting' });
      connectTo(w, true).catch(() => update({ status: 'ready' }));
      return true;
    };
    const now = list().find((w) => w.name === name);
    if (now) tryWallet(now);
    else if (name) {
      const off = registry.on('register', (...ws) => {
        if (ws.some((w) => isSolanaWallet(w) && tryWallet(w))) off();
      });
      setTimeout(off, 5000);
    }
  }

  return {
    async connect() {
      const picked = await openPicker(list, (cb) => registry.on('register', cb));
      update({ status: 'connecting', walletName: picked.name });
      await connectTo(picked, false);
    },
    async disconnect() {
      const w = wallet;
      offEvents?.();
      offEvents = undefined;
      wallet = undefined;
      account = undefined;
      remember(undefined);
      publish();
      const d = w && (w.features as Partial<StandardDisconnectFeature>)[StandardDisconnect];
      await d?.disconnect().catch(() => undefined);
    },
    async signTransactions(txs) {
      if (!wallet || !account) throw new Error('Connect a wallet first');
      const feature = (wallet.features as Partial<SolanaSignTransactionFeature>)[SolanaSignTransaction];
      if (!feature) throw new Error(`${wallet.name} cannot sign Solana transactions`);
      const acc = account;
      const chain = acc.chains.includes(CHAIN) ? CHAIN : undefined;
      const out = await feature.signTransaction(...txs.map((transaction) => ({ account: acc, transaction, chain })));
      return out.map((o) => o.signedTransaction);
    },
  };
}
