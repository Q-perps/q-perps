// Wallet picker (lazy, part of the shell chunk): a vault-style dialog listing the Wallet Standard wallets that
// can sign Solana transactions, plus install links for the ones we support when they are missing.

import type { Wallet } from '@wallet-standard/base';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import './picker.css';

const KNOWN = [
  { name: 'Phantom', url: 'https://phantom.com/download' },
  { name: 'Solflare', url: 'https://solflare.com/download' },
  { name: 'Backpack', url: 'https://backpack.app/download' },
] as const;

type Unsub = () => void;

export function openPicker(list: () => Wallet[], onRegister: (cb: () => void) => Unsub): Promise<Wallet> {
  return new Promise((resolve, reject) => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const prevFocus = document.activeElement as HTMLElement | null;
    const done = (w: Wallet | undefined) => {
      root.unmount();
      host.remove();
      prevFocus?.focus?.();
      if (w) resolve(w);
      else reject(new Error('Wallet picker closed'));
    };
    root.render(<Picker list={list} onRegister={onRegister} onDone={done} />);
  });
}

function Picker({
  list,
  onRegister,
  onDone,
}: {
  list: () => Wallet[];
  onRegister: (cb: () => void) => Unsub;
  onDone: (w: Wallet | undefined) => void;
}) {
  const cache = useRef<Wallet[]>(list());
  const wallets = useSyncExternalStore(
    (cb) =>
      onRegister(() => {
        cache.current = list();
        cb();
      }),
    () => cache.current,
  );
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    first.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDone(undefined);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onDone]);

  const missing = KNOWN.filter((k) => !wallets.some((w) => w.name.toLowerCase().includes(k.name.toLowerCase())));

  return (
    <div
      className="wp-backdrop"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onDone(undefined)}
    >
      <div className="wp" role="dialog" aria-modal="true" aria-labelledby="wp-title">
        <span className="wp-corner wp-tl" />
        <span className="wp-corner wp-tr" />
        <span className="wp-corner wp-bl" />
        <span className="wp-corner wp-br" />
        <div className="wp-head">
          <span className="wp-label">Trading key</span>
          <h2 id="wp-title">Connect a Solana wallet</h2>
          <button type="button" className="wp-x" aria-label="Close" onClick={() => onDone(undefined)}>
            ×
          </button>
        </div>
        <p className="wp-note">The wallet becomes your trading key: it can open and close positions, never withdraw</p>
        <ul className="wp-list">
          {wallets.map((w, i) => (
            <li key={w.name}>
              <button type="button" ref={i === 0 ? first : undefined} className="wp-item" onClick={() => onDone(w)}>
                {w.icon ? <img src={w.icon} alt="" width={28} height={28} /> : <span className="wp-noicon" />}
                <span className="wp-name">{w.name}</span>
                <span className="wp-tag">Detected</span>
              </button>
            </li>
          ))}
          {missing.map((k) => (
            <li key={k.name}>
              <a className="wp-item wp-install" href={k.url} target="_blank" rel="noopener noreferrer">
                <span className="wp-noicon" />
                <span className="wp-name">{k.name}</span>
                <span className="wp-tag">Install</span>
              </a>
            </li>
          ))}
        </ul>
        {wallets.length === 0 && <p className="wp-empty">No Solana wallet found in this browser</p>}
      </div>
    </div>
  );
}
