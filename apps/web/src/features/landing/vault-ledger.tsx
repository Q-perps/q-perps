import { useEffect, useState } from 'react';

// Live balances of the keyless accounts, read from /api/market (program state on chain). No numbers until loaded.

interface MarketView {
  live: boolean;
  market?: { address: string };
  vaults?: { pool: string; collateral: string; buyback: string };
  oi?: { long: string; short: string };
  updatedAt?: string;
}

const usdc = (raw?: string) =>
  raw === undefined
    ? null
    : (Number(BigInt(raw) / 10_000n) / 100).toLocaleString('en-US', { maximumFractionDigits: 0 });
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function VaultLedger() {
  const [m, setM] = useState<MarketView | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch('/api/market')
        .then((r) => (r.ok ? (r.json() as Promise<MarketView>) : Promise.reject(new Error(String(r.status)))))
        .then((d) => {
          if (alive) {
            setM(d);
            setFailed(false);
          }
        })
        .catch(() => alive && setFailed(true));
    void load();
    const t = window.setInterval(() => void load(), 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const rows: [string, string | null, string][] = [
    ['Pool liquidity', usdc(m?.vaults?.pool), 'USDC'],
    ['Trader margin', usdc(m?.vaults?.collateral), 'USDC'],
    ['Open interest long', usdc(m?.oi?.long), 'USDC'],
    ['Open interest short', usdc(m?.oi?.short), 'USDC'],
    ['Buyback vault', usdc(m?.vaults?.buyback), 'USDC'],
  ];

  return (
    <aside className="ledger" aria-label="Live vault balances">
      <div className="ledger-head mono-label">
        <span>Vault ledger</span>
        <span className={failed ? 'ledger-dot off' : 'ledger-dot'}>{failed ? 'offline' : 'live'}</span>
      </div>
      {rows.map(([label, value, unit]) => (
        <div className="ledger-row" key={label}>
          <span className="mono-label">{label}</span>
          {value === null ? <span className="skeleton ledger-skel" /> : <span className="ledger-val">{value}</span>}
          <span className="mono-label muted">{unit}</span>
        </div>
      ))}
      <div className="ledger-row ledger-key">
        <span className="mono-label">Market account</span>
        <span className="ledger-val mono">{m?.market ? short(m.market.address) : '…'}</span>
        <span className="mono-label acid">key: none</span>
      </div>
    </aside>
  );
}
