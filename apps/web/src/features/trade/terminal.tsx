// The /trade terminal: vault mode, dense, numbers first. Desktop grid (chart + positions | order + Q account),
// tabs below 960 px. The chain chunk starts loading on mount, in parallel with the first paint.
import { useEffect, useState } from 'react';
import { Drawer } from 'vaul';
import { AccountPanel } from './account.js';
import { MAX_LEVERAGE } from './calc.js';
import { Stats, StatusBar, TopBar } from './bars.js';
import { Chart } from './chart.js';
import { useCore } from './core.js';
import { DocHost } from './docs.js';
import { loadChain, useMedia } from './hooks.js';
import { OrderPanel } from './order-panel.js';
import { Positions } from './positions.js';
import './terminal.css';

const TABS = [
  { id: 'chart', label: 'Chart' },
  { id: 'trade', label: 'Trade' },
  { id: 'positions', label: 'Positions' },
  { id: 'account', label: 'Account' },
] as const;
type Tab = (typeof TABS)[number]['id'];

export function Terminal() {
  const core = useCore();
  const mobile = useMedia('(max-width: 960px)');
  const [tab, setTab] = useState<Tab>('chart');
  // phones: Long / Short bar under the chart opens the order ticket as a bottom sheet (exchange-app pattern)
  const [sheet, setSheet] = useState<'long' | 'short' | null>(null);
  // last side stays mounted while the drawer slides out
  const [side, setSide] = useState<'long' | 'short'>('long');
  // the drawer portals into the terminal root so it keeps the terminal's colour tokens
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const openSheet = (s: 'long' | 'short') => {
    setSide(s);
    setSheet(s);
  };
  useEffect(() => {
    void loadChain().catch(() => undefined);
  }, []);

  return (
    <div className="qt" ref={setRoot}>
      <title>{`Trade ${core.symbol}-USD perp · Q-Perps`}</title>
      <TopBar
        asset={core.asset}
        mode={core.session.mode}
        prices={core.snap.data?.oracles.map((o) => o?.price ?? null) ?? []}
      />
      {core.paper && (
        <div className="qt-paper-banner" role="status">
          <b>PAPER</b> simulated trading at live prices, nothing is sent on chain
        </div>
      )}
      <Stats core={core} />
      {mobile ? (
        <>
          <div className="qt-mtabs" role="tablist" aria-label="Terminal">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          <main className="qt-mbody">
            {tab === 'chart' && <Chart core={core} />}
            {tab === 'trade' && <OrderPanel core={core} />}
            {tab === 'positions' && <Positions core={core} />}
            {tab === 'account' && <AccountPanel core={core} />}
          </main>
          {tab !== 'trade' && (
            <div className="qt-mtrade">
              <span className="qt-mtrade-px">
                {core.symbol}
                <small>up to {MAX_LEVERAGE}x</small>
              </span>
              <button type="button" data-side="long" onClick={() => openSheet('long')}>
                Long
              </button>
              <button type="button" data-side="short" onClick={() => openSheet('short')}>
                Short
              </button>
            </div>
          )}
          <Drawer.Root open={sheet !== null} onOpenChange={(o) => !o && setSheet(null)}>
            <Drawer.Portal container={root}>
              <Drawer.Overlay className="qt-sheet-back" />
              <Drawer.Content className="qt-sheet-body" aria-describedby={undefined}>
                <Drawer.Title className="sr-only">{`${core.symbol} order`}</Drawer.Title>
                <div className="qt-sheet-grip">
                  <span aria-hidden="true" />
                  <button type="button" onClick={() => setSheet(null)}>
                    Close
                  </button>
                </div>
                <div className="qt-sheet-scroll">
                  <OrderPanel key={side} core={core} initialSide={side} />
                </div>
              </Drawer.Content>
            </Drawer.Portal>
          </Drawer.Root>
        </>
      ) : (
        <main className="qt-grid">
          <div className="qt-left">
            <section className="qt-panel qt-chart-panel" aria-label="Chart">
              <Chart core={core} />
            </section>
            <Positions core={core} />
          </div>
          <div className="qt-right">
            <OrderPanel core={core} />
            <AccountPanel core={core} />
          </div>
        </main>
      )}
      <StatusBar core={core} />
      <DocHost core={core} />
    </div>
  );
}
