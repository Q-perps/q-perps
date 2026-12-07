// Order form for the selected market: long / short, size, collateral, leverage up to MAX_LEVERAGE. Preview from the program's own rules; the
// connected wallet signs as the trading key.
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { connectWallet } from '../../web3/index.js';
import {
  MAX_LEVERAGE,
  collateralFor,
  parseUsd,
  previewOrder,
  rateToPct,
  unitsToNumber,
  type SideName,
} from './calc.js';
import type { Core } from './core.js';
import { openDoc } from './docs-store.js';
import { TRADE_PLAN, useFlow } from './flow.js';
import { DASH, fmtCompactUsd, fmtPct, fmtPrice, fmtUsd } from './format.js';
import { loadChain } from './hooks.js';
import { paperOpen, usePaper } from './paper.js';
import { Btn, PanelHead, Row, StepLog, V } from './ui.js';

const usd = (v: bigint | null | undefined) => (v === null || v === undefined ? DASH : fmtUsd(unitsToNumber(v)));

export function OrderPanel({ core, initialSide = 'long' }: { core: Core; initialSide?: SideName }) {
  const qc = useQueryClient();
  const [side, setSide] = useState<SideName>(initialSide);
  const [sizeStr, setSizeStr] = useState('');
  const [lev, setLev] = useState(2);
  const flow = useFlow();
  const { t, market, am, asset, symbol, pool, mark, exemption, walletAddr, live, loadingMarket, paper } = core;
  const book = usePaper();
  const [paperErr, setPaperErr] = useState<string | null>(null);

  const size = parseUsd(sizeStr) ?? 0n;
  const collateral = collateralFor(size, lev);
  const p = previewOrder({
    side,
    sizeUsd: size,
    collateral,
    price: mark,
    market: paper && market ? { ...market, closeOnly: false } : market,
    asset: am,
    pool,
    feeExempt: !paper && !!exemption?.exempt,
    account: paper
      ? { collateral: book.balance, maxPositionSize: 0n, frozen: false, tradingKeyMatches: true }
      : t
        ? {
            collateral: t.collateral,
            maxPositionSize: t.maxPositionSize,
            frozen: t.frozen,
            tradingKeyMatches: core.isTradingKey,
          }
        : null,
    limit: paper ? null : { maxAccountSizeUsd: market?.maxAccountSizeUsd, openSize: t?.openSize ?? 0n },
  });
  const lossLeft = t && t.dailyLossLimit > 0n ? t.dailyLossLimit - t.lossToday : null;

  // quick size: a share of free collateral at the chosen leverage, Max keeps 1% for the open fee and stays in caps
  const free = paper ? book.balance : (t?.collateral ?? null);
  const quick = (share: number) => {
    if (free === null || free <= 0n) return;
    let usdSize = unitsToNumber(free) * share * lev * (share === 1 ? 0.99 : 1);
    for (const cap of [p.accountRoom, p.oiRoom, !paper && t && t.maxPositionSize > 0n ? t.maxPositionSize : null])
      if (cap !== null && cap !== undefined) usdSize = Math.min(usdSize, unitsToNumber(cap));
    setSizeStr(Math.max(0, Math.floor(usdSize * 100) / 100).toFixed(2));
  };

  // what-if: PnL on the position if the price moves by `move` percent before fees
  const [move, setMove] = useState(10);
  const sizeNum = unitsToNumber(size);
  const marginNum = unitsToNumber(collateral);
  const pnl = (sizeNum * move * (side === 'long' ? 1 : -1)) / 100;
  const wiped = marginNum > 0 && pnl <= -marginNum * 0.8;

  const submit = async () => {
    if (!t || !market || !walletAddr) return;
    const chain = await loadChain();
    const sig = await flow.run(TRADE_PLAN, (log) =>
      chain.openPosition(
        { wallet: walletAddr, trader: t, asset, side: side === 'long' ? 0 : 1, sizeUsd: size, collateral, exemption },
        log,
      ),
    );
    if (sig) {
      setSizeStr('');
      void qc.invalidateQueries({ queryKey: ['qp'] });
    }
  };

  const submitPaper = () => {
    if (mark === null) return;
    try {
      paperOpen({ asset, side: side === 'long' ? 0 : 1, sizeUsd: size, collateral, price: mark });
      setPaperErr(null);
      setSizeStr('');
    } catch (e) {
      setPaperErr((e as Error).message);
    }
  };

  let action: React.ReactNode;
  if (paper) {
    const label = side === 'long' ? 'Paper long' : 'Paper short';
    action = (
      <Btn variant={side} className="qt-cta" disabled={!!p.block} onClick={submitPaper} title={p.block ?? undefined}>
        {size === 0n ? label : (p.block ?? label)}
      </Btn>
    );
  } else if (core.wallet.status !== 'connected') {
    action = (
      <Btn variant="acid" onClick={() => void connectWallet().catch(() => undefined)} className="qt-cta">
        Connect wallet to trade
      </Btn>
    );
  } else if (live && !t) {
    action = (
      <Btn variant="acid" onClick={() => openDoc('create')} className="qt-cta">
        Create Q account
      </Btn>
    );
  } else if (live && t && !core.isTradingKey) {
    action = (
      <Btn variant="acid" onClick={() => openDoc('key')} className="qt-cta">
        Bind this wallet as trading key
      </Btn>
    );
  } else if (live && t && (t.collateral === 0n || p.block === 'Not enough collateral')) {
    action = (
      <Btn variant="acid" onClick={() => openDoc('deposit')} className="qt-cta">
        {t.collateral === 0n ? 'Deposit USDC to trade' : 'Not enough collateral: deposit'}
      </Btn>
    );
  } else {
    const label = side === 'long' ? 'Open long' : 'Open short';
    action = (
      <Btn
        variant={side}
        className="qt-cta"
        disabled={!!p.block || flow.running}
        onClick={() => void submit()}
        title={p.block ?? undefined}
      >
        {flow.running ? 'Sending' : size === 0n ? label : (p.block ?? label)}
      </Btn>
    );
  }

  return (
    <section className="qt-panel qt-order" aria-label="Order">
      <div className="qt-sides" role="tablist" aria-label="Direction">
        {(['long', 'short'] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={side === s}
            data-side={s}
            className="qt-side"
            onClick={() => setSide(s)}
          >
            {s === 'long' ? 'Long' : 'Short'}
          </button>
        ))}
      </div>

      {!paper && market?.closeOnly && (
        <div className="qt-notice" role="status">
          <p className="qt-ph-title">Close-only mode</p>
          <p className="qt-ph-text">
            The team paused new positions. Open positions close as usual, deposits and withdrawals work
          </p>
        </div>
      )}

      {!paper && !loadingMarket && !live && (
        <div className="qt-notice" role="status">
          <p className="qt-ph-title">Market not live yet</p>
          <p className="qt-ph-text">
            {core.snap.data?.programDeployed
              ? 'The program is deployed, the market is not initialized yet. Prices are live'
              : 'The q_perps program is not deployed yet. Prices are live, trading opens with the market'}
          </p>
        </div>
      )}

      <PanelHead right={<span className="qt-tag">Market · isolated</span>}>{symbol}-USD order</PanelHead>

      <label className="qt-input">
        <span className="qt-input-k">Size</span>
        <input
          inputMode="decimal"
          placeholder="0.00"
          value={sizeStr}
          onChange={(e) => setSizeStr(e.target.value.replace(/[^\d.]/g, ''))}
          aria-label="Size in USD"
        />
        <span className="qt-input-u">USD</span>
      </label>
      <div className="qt-quick" role="group" aria-label="Size from free collateral">
        {[0.25, 0.5, 0.75, 1].map((s) => (
          <button key={s} type="button" disabled={free === null || free <= 0n} onClick={() => quick(s)}>
            {s === 1 ? 'Max' : `${s * 100}%`}
          </button>
        ))}
      </div>

      <div className="qt-lev">
        <div className="qt-lev-head">
          <span className="qt-input-k">Leverage</span>
          <span className="qt-lev-v">{lev.toFixed(1)}x</span>
        </div>
        <input
          type="range"
          min={1}
          max={MAX_LEVERAGE}
          step={0.1}
          value={lev}
          onChange={(e) => setLev(Number(e.target.value))}
          aria-label="Leverage"
          style={{ ['--p' as string]: `${((lev - 1) / (MAX_LEVERAGE - 1)) * 100}%` }}
        />
        <div className="qt-lev-ticks" aria-hidden="true">
          {Array.from({ length: MAX_LEVERAGE }, (_, k) => k + 1).map((x) => (
            <span key={x}>{x}x</span>
          ))}
        </div>
      </div>

      <div className="qt-rows">
        <Row k="Collateral">{size > 0n ? usd(collateral) : DASH}</Row>
        <Row k="Entry" hint={`${symbol}/USD mark at the moment the order lands`}>
          <V loading={loadingMarket}>{mark !== null ? fmtPrice(unitsToNumber(mark)) : DASH}</V>
        </Row>
        <Row k="Liquidation" hint="Equity below 10% of size (before future borrow fees)">
          {p.liqPrice !== null && size > 0n ? fmtPrice(unitsToNumber(p.liqPrice)) : DASH}
        </Row>
      </div>

      <div className="qt-lev qt-whatif">
        <div className="qt-lev-head">
          <span className="qt-input-k">
            If {symbol} moves <b data-sign={move >= 0 ? 'up' : 'down'}>{fmtPct(move, 0)}</b>
          </span>
          <span className="qt-lev-v" data-sign={size === 0n ? undefined : pnl >= 0 ? 'up' : 'down'}>
            {size === 0n ? 'enter a size' : wiped ? 'liquidated' : `${pnl >= 0 ? '+' : '-'}${fmtUsd(Math.abs(pnl))}`}
          </span>
        </div>
        <input
          type="range"
          min={-50}
          max={50}
          step={1}
          value={move}
          onChange={(e) => setMove(Number(e.target.value))}
          aria-label={`${symbol} price move in percent`}
          style={{
            ['--a' as string]: `${Math.min(50, move + 50)}%`,
            ['--b' as string]: `${Math.max(50, move + 50)}%`,
            ['--c' as string]: move >= 0 === (side === 'long') ? 'var(--long, #5fd8b4)' : 'var(--short, #f2766b)',
          }}
        />
        {size > 0n && !wiped && marginNum > 0 && (
          <span className="qt-whatif-roi">{fmtPct((pnl / marginNum) * 100, 1)} on margin, before fees</span>
        )}
      </div>

      {action}
      {paper ? (
        <p className="qt-note" role="status">
          {paperErr ?? 'Paper order: filled at the live price, nothing is signed or sent on chain'}
        </p>
      ) : (
        <StepLog steps={flow.steps} error={flow.error} />
      )}

      <details className="qt-details">
        <summary>Fees and details</summary>
        <div className="qt-rows">
          <Row k="Fee 0.1%" hint={exemption?.reason}>
            {size > 0n ? (exemption?.exempt ? '$0.00 holder' : usd(p.fee)) : DASH}
          </Row>
          <Row k="Borrow fee / h">
            {p.borrowRate !== null ? (
              <>
                {size > 0n ? usd(p.borrowPerHour) : DASH}
                <span className="muted"> {fmtPct(rateToPct(p.borrowRate), 4, false)}</span>
              </>
            ) : (
              DASH
            )}
          </Row>
        </div>
        {!paper && exemption && !exemption.exempt && <p className="qt-note">{exemption.reason}</p>}
        <div className="qt-rows qt-limits">
          <PanelHead>Limits remaining</PanelHead>
          <Row k={paper ? 'Paper balance' : 'Free collateral'}>
            {paper ? usd(book.balance) : <V loading={core.trader.isFetching && !t}>{t ? usd(t.collateral) : DASH}</V>}
          </Row>
          {!paper && (
            <>
              <Row
                k="Open size left"
                hint="All open positions of this account, long and short, sum to at most the market limit"
              >
                {p.accountRoom !== null ? usd(p.accountRoom) : DASH}
              </Row>
              <Row k="Max profit" hint="A position pays out at most 100% of its size">
                100% of size
              </Row>
            </>
          )}
          <Row k={`OI room ${side}`}>{p.oiRoom !== null ? fmtCompactUsd(unitsToNumber(p.oiRoom)) : DASH}</Row>
          {!paper && (
            <>
              <Row k="Trading key max size">
                {t ? (t.maxPositionSize > 0n ? usd(t.maxPositionSize) : 'no limit') : DASH}
              </Row>
              <Row k="Daily loss left">{t ? (lossLeft !== null ? usd(lossLeft) : 'no limit') : DASH}</Row>
            </>
          )}
        </div>
      </details>
    </section>
  );
}
