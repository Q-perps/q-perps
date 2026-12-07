// Top bar (brand, market, slot, cluster, wallet), metrics strip and the mono status bar.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { LIVE_ENABLED } from '../flags.js';
import { WalletButton } from '../../web3/wallet-button.js';
import { Emblem } from '../landing/emblem.js';
import { setAsset, setMode, type Mode } from './session.js';
import { ASSET_SYMBOLS, ENABLED_ASSETS, PAPER_ASSETS, pctChange, unitsToNumber } from './calc.js';
import { PROGRAM_ID, explorerUrl } from './config.js';
import type { Core } from './core.js';
import { DASH, fmtCompactUsd, fmtInt, fmtPct, fmtPrice, shortAddr } from './format.js';
import { useDayBase, useSlot } from './hooks.js';
import { usePaper } from './paper.js';
import { V } from './ui.js';

/** Market tab with its live price and 24h change, so switching markets is not blind. */
function MarketTab({ i, active, price }: { i: number; active: boolean; price: number | null }) {
  const s = ASSET_SYMBOLS[i]!;
  const day = useDayBase(s);
  const ch = price !== null ? pctChange(price, day.data ?? null) : null;
  return (
    <button type="button" role="tab" aria-selected={active} className="qt-market-b" onClick={() => setAsset(i)}>
      <span className="qt-market-s">
        {s}
        <span className="qt-market-p">-USD</span>
      </span>
      {price !== null && (
        <span className="qt-market-q">
          {fmtPrice(price)}
          {ch !== null && (
            <span data-sign={ch >= 0 ? 'up' : 'down'}>
              {ch >= 0 ? '+' : ''}
              {ch.toFixed(2)}%
            </span>
          )}
        </span>
      )}
    </button>
  );
}

export function TopBar({ asset, mode, prices }: { asset: number; mode: Mode; prices: (number | null)[] }) {
  const slot = useSlot();
  const [soon, setSoon] = useState(false);
  useEffect(() => {
    if (!soon) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setSoon(false);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [soon]);
  const assets = mode === 'paper' ? PAPER_ASSETS : ENABLED_ASSETS;
  return (
    <header className="qt-top">
      <Link to="/" className="qt-brand" aria-label="Q-Perps home">
        <Emblem size={24} className="qt-brand-q" />
        <span className="qt-brand-w">Q-Perps</span>
      </Link>
      <div className="qt-market" role="tablist" aria-label="Market">
        {assets.map((i) => (
          <MarketTab key={i} i={i} active={asset === i} price={prices[i] ?? null} />
        ))}
      </div>
      <span className="qt-top-gap" />
      <div className="qt-mode" role="tablist" aria-label="Trading mode">
        {(['live', 'paper'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            data-m={m}
            onClick={() => (m === 'live' && !LIVE_ENABLED ? setSoon(true) : setMode(m))}
          >
            {m === 'live' ? 'Live' : 'Paper'}
            {m === 'live' && !LIVE_ENABLED && <span className="qt-soon">Soon</span>}
          </button>
        ))}
      </div>
      <span className="qt-slot" title="Current slot">
        <span className="qt-slot-bar" aria-hidden="true" />
        SLOT{' '}
        <V loading={slot.isPending} w="9ch">
          {slot.data ? fmtInt(slot.data) : DASH}
        </V>
      </span>
      <WalletButton />
      {soon && (
        <div
          className="qt-soon-back"
          role="presentation"
          onMouseDown={(e) => e.target === e.currentTarget && setSoon(false)}
        >
          <div className="qt-soon-modal" role="dialog" aria-modal="true" aria-labelledby="qt-soon-t">
            <p id="qt-soon-t">The first pool opens soon. Start with paper trading.</p>
            <button type="button" className="qt-soon-cta" autoFocus onClick={() => setSoon(false)}>
              Trade on paper
            </button>
          </div>
        </div>
      )}
    </header>
  );
}

function Stat({ k, children, hint }: { k: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="qt-stat" title={hint}>
      <span className="qt-stat-k">{k}</span>
      <span className="qt-stat-v">{children}</span>
    </div>
  );
}

/** Long vs short open interest as one split bar: the crowd's side at a glance, amounts on hover */
function OiBar({
  long,
  short,
  loading,
  notLive,
}: {
  long: bigint | null;
  short: bigint | null;
  loading: boolean;
  notLive: boolean;
}) {
  const l = long !== null ? unitsToNumber(long) : 0;
  const sh = short !== null ? unitsToNumber(short) : 0;
  const total = l + sh;
  const lp = total > 0 ? Math.round((l / total) * 100) : 50;
  return (
    <div
      className="qt-stat qt-oi"
      title={
        long !== null && short !== null
          ? `Open interest: long ${fmtCompactUsd(l)}, short ${fmtCompactUsd(sh)}`
          : undefined
      }
    >
      <span className="qt-oi-k">
        <span>
          Longs <b data-sign="up">{total > 0 ? `${lp}%` : DASH}</b>
        </span>
        <span>
          <b data-sign="down">{total > 0 ? `${100 - lp}%` : DASH}</b> Shorts
        </span>
      </span>
      <span className="qt-oi-bar" aria-hidden="true" data-empty={total > 0 ? undefined : ''}>
        <i style={{ width: `${lp}%` }} />
      </span>
      <span className="qt-oi-sub">
        <V loading={loading} w="12ch">
          {long !== null && short !== null ? `${fmtCompactUsd(l)} / ${fmtCompactUsd(sh)}` : notLive ? 'not live' : DASH}
        </V>
      </span>
    </div>
  );
}

export function Stats({ core }: { core: Core }) {
  const day = useDayBase(core.symbol);
  const { oracle, am, pool, loadingMarket, live, symbol } = core;
  const price = oracle?.price ?? null;
  const change = pctChange(price, day.data);
  const notLive = !loadingMarket && !live;
  const book = usePaper();
  const mine = (core.paper ? book.positions : (core.positions.data ?? []))
    .filter((p) => p.asset === core.asset)
    .reduce((sum, p) => sum + unitsToNumber(p.sizeUsd), 0);
  // paper is simulated: long / short split comes from the paper book on this device, not the on-chain market
  const paperOi = core.paper
    ? book.positions
        .filter((p) => p.asset === core.asset)
        .reduce((o, p) => (p.side === 0 ? { ...o, long: o.long + p.sizeUsd } : { ...o, short: o.short + p.sizeUsd }), {
          long: 0n,
          short: 0n,
        })
    : null;
  return (
    <div className="qt-stats" role="group" aria-label="Market metrics">
      <div className="qt-stat qt-stat-mark">
        <span className="qt-stat-k">{symbol}-USD</span>
        <span className="qt-stat-v qt-mark">
          <V loading={loadingMarket} w="8ch">
            {fmtPrice(price)}
          </V>
        </span>
      </div>
      <Stat k="24h change" hint={`Mark against the ${symbol}-USD close 24 hours ago`}>
        <V loading={day.isPending || loadingMarket}>
          <span data-sign={change === null ? undefined : change >= 0 ? 'up' : 'down'}>{fmtPct(change)}</span>
        </V>
      </Stat>
      <OiBar
        long={paperOi ? paperOi.long : (am?.longOi ?? null)}
        short={paperOi ? paperOi.short : (am?.shortOi ?? null)}
        loading={paperOi ? false : loadingMarket}
        notLive={paperOi ? false : notLive}
      />
      <Stat k="Pool" hint="USDC in the pool vault (a PDA with no private key)">
        <V loading={loadingMarket}>{pool !== null ? fmtCompactUsd(unitsToNumber(pool)) : DASH}</V>
      </Stat>
      <Stat k="Your size" hint={`Open ${symbol} positions${core.paper ? ' in paper mode' : ''}`}>
        {mine > 0 ? fmtCompactUsd(mine) : DASH}
      </Stat>
    </div>
  );
}

export function StatusBar({ core }: { core: Core }) {
  const { snap, wallet } = core;
  const online = !snap.isError;
  const prog = snap.data?.programDeployed;
  const at = snap.dataUpdatedAt ? new Date(snap.dataUpdatedAt) : null;
  return (
    <footer className="qt-status">
      <span data-ok={online ? '' : undefined} className="qt-status-dot">
        {online ? 'ONLINE' : 'RPC ERROR'}
      </span>
      <span data-ok={wallet.status === 'connected' ? '' : undefined} className="qt-status-dot">
        {wallet.status === 'connected' ? `WALLET ${wallet.label ?? ''}` : 'WALLET NOT CONNECTED'}
      </span>
      <a className="qt-status-prog" href={explorerUrl('address', PROGRAM_ID)} target="_blank" rel="noopener noreferrer">
        PROGRAM {shortAddr(PROGRAM_ID)} {prog === undefined ? '' : prog ? 'DEPLOYED' : 'NOT DEPLOYED'}
      </a>
      <span className="qt-status-gap" />
      <span>LAST UPDATED {at ? at.toLocaleTimeString('en-GB') : DASH}</span>
    </footer>
  );
}
