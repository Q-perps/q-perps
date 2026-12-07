// Public activity: the trade tape (opens, closes, liquidations of all traders) and top traders by realized PnL,
// from the program's on-chain events via /api/activity. Real data only: empty until someone trades.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ASSET_SYMBOLS, unitsToNumber } from './calc.js';
import { explorerUrl } from './config.js';
import { DASH, fmtAge, fmtPrice, fmtSignedUsd, fmtUsd, shortAddr } from './format.js';
import { useNow } from './hooks.js';
import { Placeholder, Skeleton } from './ui.js';

interface Item {
  sig: string;
  time: number;
  kind: 'open' | 'close' | 'liquidation';
  asset: number | null;
  side: number | null;
  sizeUsd: string | null;
  price: string;
  pnl: string | null;
  trader: string;
}
interface Activity {
  items: Item[];
  top: { trader: string; pnl: string; trades: number }[];
}

const num = (v: string | null) => (v === null ? null : unitsToNumber(BigInt(v)));

export function useActivity() {
  return useQuery({
    queryKey: ['qp', 'activity'],
    queryFn: async ({ signal }): Promise<Activity> => {
      const res = await fetch('/api/activity', { signal });
      if (!res.ok) throw new Error(`activity ${res.status}`);
      return (await res.json()) as Activity;
    },
    refetchInterval: 10_000,
    staleTime: 5_000,
  });
}

const KIND = { open: 'Open', close: 'Close', liquidation: 'Liquidated' } as const;

export function ActivityBody() {
  const q = useActivity();
  const now = useNow(5000);
  const [view, setView] = useState<'tape' | 'top'>('tape');
  if (q.isPending) {
    return (
      <div className="qt-table-skel" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} w="100%" h="1.6em" />
        ))}
      </div>
    );
  }
  if (q.isError) return <Placeholder title="Activity unavailable">The API is not reachable, retrying</Placeholder>;
  const { items, top } = q.data;

  return (
    <div className="qt-table-wrap">
      <div className="qt-subtabs" role="tablist" aria-label="Activity view">
        <button type="button" role="tab" aria-selected={view === 'tape'} onClick={() => setView('tape')}>
          All trades
        </button>
        <button type="button" role="tab" aria-selected={view === 'top'} onClick={() => setView('top')}>
          Top traders
        </button>
      </div>
      {view === 'tape' ? (
        items.length === 0 ? (
          <Placeholder title="No trades yet">Every open, close and liquidation on the market shows up here</Placeholder>
        ) : (
          <table className="qt-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Market</th>
                <th>Action</th>
                <th>Side</th>
                <th>Size</th>
                <th>Price</th>
                <th>Result</th>
                <th>Trader</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const pnl = num(i.pnl);
                return (
                  <tr key={`${i.sig}-${i.kind}`}>
                    <td>
                      <a href={explorerUrl('tx', i.sig)} target="_blank" rel="noopener noreferrer" className="qt-link">
                        {fmtAge(now - i.time)} ago
                      </a>
                    </td>
                    <td>{i.asset !== null ? `${ASSET_SYMBOLS[i.asset] ?? '?'}-USD` : DASH}</td>
                    <td data-kind={i.kind}>{KIND[i.kind]}</td>
                    <td data-side={i.side === 0 ? 'long' : i.side === 1 ? 'short' : undefined}>
                      {i.side === 0 ? 'Long' : i.side === 1 ? 'Short' : DASH}
                    </td>
                    <td>{i.sizeUsd !== null ? fmtUsd(num(i.sizeUsd)) : DASH}</td>
                    <td>{fmtPrice(num(i.price))}</td>
                    <td data-sign={pnl === null ? undefined : pnl >= 0 ? 'up' : 'down'}>
                      {pnl !== null ? fmtSignedUsd(pnl) : DASH}
                    </td>
                    <td>
                      <a
                        href={explorerUrl('address', i.trader)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="qt-link"
                      >
                        {shortAddr(i.trader)}
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )
      ) : top.length === 0 ? (
        <Placeholder title="No closed trades yet">
          Traders rank by realized PnL after fees once positions close
        </Placeholder>
      ) : (
        <table className="qt-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Trader</th>
              <th>Realized PnL</th>
              <th>Closed trades</th>
            </tr>
          </thead>
          <tbody>
            {top.map((t, n) => {
              const pnl = num(t.pnl) ?? 0;
              return (
                <tr key={t.trader}>
                  <td>{n + 1}</td>
                  <td>
                    <a
                      href={explorerUrl('address', t.trader)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="qt-link"
                    >
                      {shortAddr(t.trader)}
                    </a>
                  </td>
                  <td data-sign={pnl >= 0 ? 'up' : 'down'}>{fmtSignedUsd(pnl)}</td>
                  <td>{t.trades}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
