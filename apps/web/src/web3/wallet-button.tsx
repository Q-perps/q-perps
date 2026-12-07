import { CornerMarks } from '../components/corner-marks.js';
import { connectWallet, disconnectWallet, preloadWallet, useWallet } from './index.js';

const warm = (): void => void preloadWallet().catch(() => undefined);

/** Connect/disconnect; preloads the shell on intent. A failed shell shows a retry, the page lives on. */
export function WalletButton({ className = '' }: { className?: string }) {
  const wallet = useWallet();
  if (wallet.status === 'connected') {
    return (
      <button
        type="button"
        className={`wallet-btn is-on ${className}`}
        onClick={() => void disconnectWallet()}
        title={`${wallet.walletName ?? 'Wallet'}: click to disconnect`}
      >
        <span className="wallet-dot" aria-hidden="true" />
        {wallet.label ?? 'Connected'}
        <CornerMarks />
      </button>
    );
  }
  const busy = wallet.status === 'loading' || wallet.status === 'connecting';
  return (
    <button
      type="button"
      className={`wallet-btn ${className}`}
      disabled={busy}
      aria-busy={busy}
      onPointerEnter={warm}
      onFocus={warm}
      onClick={() => void connectWallet().catch(() => undefined)}
    >
      {wallet.status === 'error' ? 'Retry wallet' : busy ? 'Connecting…' : 'Connect wallet'}
      <CornerMarks />
    </button>
  );
}
