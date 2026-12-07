// Open positions of the Q account: size, entry, mark, PnL, accrued borrow fee, liquidation, close.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { connectWallet } from '../../web3/index.js';
import {
  ASSET_SYMBOLS,
  numberToUnits,
  borrowFee,
  equity,
  liquidationPrice,
  MAX_ACCOUNT_SIZE_USD,
  MAX_PROFIT_BPS,
  MAX_PRICE_AGE_SECS,
  pnl,
  projectedBorrowIndex,
  unitsToNumber,
} from './calc.js';
import type { PositionView } from './chain.js';
import type { Core } from './core.js';
import { openDoc } from './docs-store.js';
import { TRADE_PLAN, useFlow } from './flow.js';
import { DASH, fmtPct, fmtPrice, fmtSignedUsd, fmtUsd } from './format.js';
import { loadChain, useNow } from './hooks.js';
import { MULTI_ASSET } from '../flags.js';
import { ActivityBody } from './activity.js';
import { paperClose, paperLiquidate, paperView, usePaper } from './paper.js';
import { Btn, Placeholder, Skeleton, StepLog } from './ui.js';

export function Positions({ core }: { core: Core }) {
  const [tab, setTab] = useState<'positions' | 'activity' | 'info'>('positions');
  const book = usePaper();
  const n = core.paper ? book.positions.length : core.positions.data?.length;
  return (
    <section className="qt-panel qt-bottom-panel" aria-label="Positions">
      <div className="qt-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'positions'} onClick={() => setTab('positions')}>
          Positions{n ? ` ${n}` : ''}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'activity'} onClick={() => setTab('activity')}>
          Trades
        </button>
        <button type="button" role="tab" aria-selected={tab === 'info'} onClick={() => setTab('info')}>
          Rules
        </button>
      </div>
      {tab === 'info' ? (
        <Rules />
      ) : tab === 'activity' ? (
        <ActivityBody />
      ) : core.paper ? (
        <PaperBody core={core} />
      ) : (
        <PositionsBody core={core} />
      )}
    </section>
  );
}

function Rules() {
  return (
    <dl className="qt-rules">
      <div>
        <dt>Leverage</dt>
        <dd>
          {MULTI_ASSET
            ? 'SOL, BTC and ETH perps up to 5x, initial margin 20% of size, isolated per position'
            : 'SOL perps up to 2x, initial margin 50% of size, isolated per position'}
        </dd>
      </div>
      <div>
        <dt>Liquidation</dt>
        <dd>Equity below 10% of size, run by the platform bot</dd>
      </div>
      <div>
        <dt>Borrow fee</dt>
        <dd>0.001% + 0.01% x utilization of the market side per hour, of size, charged per second</dd>
      </div>
      <div>
        <dt>Caps</dt>
        <dd>
          Live: all open positions of one account up to {fmtUsd(unitsToNumber(MAX_ACCOUNT_SIZE_USD))} in total, profit
          on a position up to 100% of its size. Paper has neither limit. Both: open interest per side up to 50% of the
          pool
        </dd>
      </div>
      <div>
        <dt>Oracle</dt>
        <dd>
          {MULTI_ASSET ? 'Pyth SOL/USD, BTC/USD and ETH/USD' : 'Pyth SOL/USD'}, fully verified, at most{' '}
          {MAX_PRICE_AGE_SECS} s old, confidence within 1%
        </dd>
      </div>
      <div>
        <dt>Platform fee</dt>
        <dd>0.1% on open and close: half buys back and burns the ticker, half goes to the pool</dd>
      </div>
    </dl>
  );
}

function PositionsBody({ core }: { core: Core }) {
  const qc = useQueryClient();
  const now = BigInt(useNow(5000));
  const flow = useFlow();
  const [closing, setClosing] = useState<string | null>(null);
  const { t, pool, positions, walletAddr } = core;
  const assets = core.snap.data?.assets ?? [];
  const oracles = core.snap.data?.oracles ?? [];

  if (core.wallet.status !== 'connected' && !core.session.account) {
    return (
      <Placeholder
        title="Not connected"
        action={
          <button type="button" className="qt-link" onClick={() => void connectWallet().catch(() => undefined)}>
            Connect wallet
          </button>
        }
      >
        Connect a wallet to see your open positions
      </Placeholder>
    );
  }
  if (!core.session.account) {
    return (
      <Placeholder
        title="No Q account"
        action={
          <button type="button" className="qt-link" onClick={() => openDoc('create')}>
            Create Q account
          </button>
        }
      >
        Positions live on a keyless account guarded by post-quantum signatures
      </Placeholder>
    );
  }
  if (positions.isPending) {
    return (
      <div className="qt-table-skel" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} w="100%" h="1.6em" />
        ))}
      </div>
    );
  }
  const list = positions.data ?? [];
  if (!list.length) return <Placeholder title="No open positions">Open one from the order panel</Placeholder>;

  const close = async (p: PositionView) => {
    if (!t || !walletAddr) return;
    setClosing(p.address);
    const chain = await loadChain();
    const ok = await flow.run(TRADE_PLAN, (log) =>
      chain.closePosition({ wallet: walletAddr, trader: t, position: p, exemption: core.exemption }, log),
    );
    setClosing(null);
    if (ok) void qc.invalidateQueries({ queryKey: ['qp'] });
  };

  return (
    <div className="qt-table-wrap">
      <table className="qt-table">
        <thead>
          <tr>
            <th>Market</th>
            <th>Side</th>
            <th>Size</th>
            <th>Collateral</th>
            <th>Entry</th>
            <th>Mark</th>
            <th>PnL</th>
            <th>Borrow fee</th>
            <th>Liq price</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {list.map((p) => {
            const am = assets[p.asset] ?? null;
            const o = oracles[p.asset];
            const mark = o ? numberToUnits(o.price) : null;
            const idx = am && pool !== null ? projectedBorrowIndex(am, p.side, pool, now) : p.entryBorrowIndex;
            const fee = borrowFee(p.sizeUsd, p.entryBorrowIndex, idx);
            const pl =
              mark !== null
                ? pnl(p.side, p.sizeUsd, p.entryPrice, mark, core.market?.maxProfitBps ?? MAX_PROFIT_BPS)
                : null;
            const eq = mark !== null ? equity(p, mark, idx) : null;
            const plPct = pl !== null && p.collateral > 0n ? (Number(pl) / Number(p.collateral)) * 100 : null;
            return (
              <tr key={p.address}>
                <td>{ASSET_SYMBOLS[p.asset] ?? '?'}-USD</td>
                <td data-side={p.side === 0 ? 'long' : 'short'}>{p.side === 0 ? 'Long' : 'Short'}</td>
                <td>{fmtUsd(unitsToNumber(p.sizeUsd))}</td>
                <td>{fmtUsd(unitsToNumber(p.collateral))}</td>
                <td>{fmtPrice(unitsToNumber(p.entryPrice))}</td>
                <td>{mark !== null ? fmtPrice(unitsToNumber(mark)) : DASH}</td>
                <td data-sign={pl === null ? undefined : pl >= 0n ? 'up' : 'down'}>
                  {pl !== null ? fmtSignedUsd(unitsToNumber(pl)) : DASH}
                  <span className="qt-sub"> {fmtPct(plPct)}</span>
                </td>
                <td>{fmtUsd(unitsToNumber(fee), 4)}</td>
                <td title={eq !== null ? `Equity ${fmtUsd(unitsToNumber(eq))}` : undefined}>
                  {fmtPrice(unitsToNumber(liquidationPrice(p, idx)))}
                </td>
                <td>
                  <Btn
                    onClick={() => void close(p)}
                    disabled={!core.isTradingKey || flow.running}
                    title={core.isTradingKey ? 'Close at the mark price' : 'Connect the bound trading key to close'}
                  >
                    {closing === p.address ? 'Closing' : 'Close'}
                  </Btn>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <StepLog steps={flow.steps} error={flow.error} />
    </div>
  );
}

/** Paper positions: same columns, settled locally at the live Pyth price; the liquidation check runs here like the bot. */
function PaperBody({ core }: { core: Core }) {
  const book = usePaper();
  const nowS = useNow(5000);
  const m = core.paperMarket;
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    paperLiquidate(m);
  }, [m, nowS]);

  return (
    <div className="qt-table-wrap">
      {book.positions.length === 0 ? (
        <Placeholder title="No paper positions">Open one from the order panel, no wallet needed</Placeholder>
      ) : (
        <table className="qt-table">
          <thead>
            <tr>
              <th>Market</th>
              <th>Side</th>
              <th>Size</th>
              <th>Collateral</th>
              <th>Entry</th>
              <th>Mark</th>
              <th>PnL</th>
              <th>Borrow fee</th>
              <th>Liq price</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {book.positions.map((p) => {
              const v = paperView(p, m, nowS);
              const plPct = v.pnl !== null && p.collateral > 0n ? (Number(v.pnl) / Number(p.collateral)) * 100 : null;
              return (
                <tr key={p.id}>
                  <td>{ASSET_SYMBOLS[p.asset] ?? '?'}-USD</td>
                  <td data-side={p.side === 0 ? 'long' : 'short'}>{p.side === 0 ? 'Long' : 'Short'}</td>
                  <td>{fmtUsd(unitsToNumber(p.sizeUsd))}</td>
                  <td>{fmtUsd(unitsToNumber(p.collateral))}</td>
                  <td>{fmtPrice(unitsToNumber(p.entryPrice))}</td>
                  <td>{v.price !== null ? fmtPrice(unitsToNumber(v.price)) : DASH}</td>
                  <td data-sign={v.pnl === null ? undefined : v.pnl >= 0n ? 'up' : 'down'}>
                    {v.pnl !== null ? fmtSignedUsd(unitsToNumber(v.pnl)) : DASH}
                    <span className="qt-sub"> {fmtPct(plPct)}</span>
                  </td>
                  <td>{fmtUsd(unitsToNumber(v.borrow), 4)}</td>
                  <td title={v.equity !== null ? `Equity ${fmtUsd(unitsToNumber(v.equity))}` : undefined}>
                    {fmtPrice(unitsToNumber(v.liqPrice))}
                  </td>
                  <td>
                    <Btn
                      onClick={() => {
                        try {
                          paperClose(p.id, m);
                          setErr(null);
                        } catch (e) {
                          setErr((e as Error).message);
                        }
                      }}
                      title="Close at the mark price, simulated"
                    >
                      Close
                    </Btn>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {err && (
        <p className="qt-note" role="alert">
          {err}
        </p>
      )}
      {book.fills.length > 0 && (
        <table className="qt-table qt-fills">
          <caption>Closed paper trades</caption>
          <thead>
            <tr>
              <th>Market</th>
              <th>Side</th>
              <th>Size</th>
              <th>Entry</th>
              <th>Exit</th>
              <th>Net after fees</th>
            </tr>
          </thead>
          <tbody>
            {book.fills.slice(0, 8).map((f) => (
              <tr key={f.id}>
                <td>{ASSET_SYMBOLS[f.asset] ?? '?'}-USD</td>
                <td data-side={f.side === 0 ? 'long' : 'short'}>
                  {f.side === 0 ? 'Long' : 'Short'}
                  {f.liquidated && <span className="qt-sub"> liquidated</span>}
                </td>
                <td>{fmtUsd(unitsToNumber(f.sizeUsd))}</td>
                <td>{fmtPrice(unitsToNumber(f.entryPrice))}</td>
                <td>{fmtPrice(unitsToNumber(f.exitPrice))}</td>
                <td data-sign={f.net >= 0n ? 'up' : 'down'}>{fmtSignedUsd(unitsToNumber(f.net))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
