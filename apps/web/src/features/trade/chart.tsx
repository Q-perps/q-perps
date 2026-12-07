// Candles (Coinbase <asset>-USD, real trades) with lightweight-charts loaded as its own chunk. Price lines: the
// on-chain Pyth mark, and entry / liquidation of open positions.
import type { IChartApi, IPriceLine, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RESOLUTIONS,
  liquidationPrice,
  projectedBorrowIndex,
  unitsToNumber,
  type Candle,
  type Resolution,
} from './calc.js';
import type { Core } from './core.js';
import { fmtPrice, fmtSignedUsd, fmtUsd } from './format.js';
import { fetchCandlesBefore, useCandles } from './hooks.js';
import { paperView, usePaper } from './paper.js';
import { Skeleton } from './ui.js';

type Lib = typeof import('lightweight-charts');
type TradeMark = {
  t: number;
  price: bigint;
  kind: 'long' | 'short' | 'close' | 'liq';
  side: 0 | 1;
  sizeUsd: bigint;
  /** closes only: net result for the trader */
  net?: bigint;
};
type MarkGroup = { id: string; bar: number; kind: TradeMark['kind'] | 'mixed'; price: number; items: TradeMark[] };

const css = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

const NO_CANDLES: Candle[] = [];
/** canvas-safe translucent colour for the volume bars (hex tokens get a 35% alpha byte) */
const alpha = (c: string) => (/^#[0-9a-f]{6}$/i.test(c) ? `${c}59` : 'rgba(138,149,143,0.35)');

export function Chart({ core }: { core: Core }) {
  const [res, setRes] = useState<Resolution>(RESOLUTIONS[2]);
  const candles = useCandles(core.symbol, res);
  const box = useRef<HTMLDivElement>(null);
  const api = useRef<{
    lib: Lib;
    chart: IChartApi;
    series: ISeriesApi<'Candlestick'>;
    line: ISeriesApi<'Line'>;
    vol: ISeriesApi<'Histogram'>;
  } | null>(null);
  const [kind, setKind] = useState<'candles' | 'line'>('candles');
  // OHLC legend: the bar under the crosshair, else the latest one
  const [hover, setHover] = useState<Candle | null>(null);
  const byTime = useRef(new Map<number, Candle>());
  /** first and last bar time on the chart, for snapping trade marks */
  const span = useRef({ first: 0, last: 0 });
  const lines = useRef<IPriceLine[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // older history loaded on scroll back, per market and resolution
  const [older, setOlder] = useState<{ key: string; data: Candle[]; done: boolean }>({
    key: '',
    data: [],
    done: false,
  });
  const histKey = `${core.symbol}:${res.sec}`;
  const loadingOlder = useRef(false);
  const prevOldest = useRef<number | null>(null);

  // create once
  useEffect(() => {
    let disposed = false;
    import('lightweight-charts')
      .then((lib) => {
        if (disposed || !box.current) return;
        const line = css('--vault-line', '#1a2422');
        const steel = css('--steel', '#8a958f');
        const chart = lib.createChart(box.current, {
          autoSize: true,
          layout: {
            background: { type: lib.ColorType.Solid, color: 'transparent' },
            textColor: steel,
            fontFamily: css('--font-mono', 'ui-monospace, monospace'),
            fontSize: Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.68),
            attributionLogo: false,
          },
          grid: { vertLines: { visible: false }, horzLines: { color: line } },
          rightPriceScale: { borderColor: line },
          timeScale: {
            borderColor: line,
            timeVisible: true,
            secondsVisible: false,
            fixLeftEdge: true,
            // free space on the right: the view can pan past the last bar like an exchange chart
            fixRightEdge: false,
            rightOffset: 12,
            rightBarStaysOnScroll: true,
            shiftVisibleRangeOnNewBar: true,
          },
          // drag either axis to stretch it, drag the plot to pan both ways, double click an axis to reset
          handleScale: {
            axisPressedMouseMove: { time: true, price: true },
            axisDoubleClickReset: { time: true, price: true },
            mouseWheel: true,
            pinch: true,
          },
          handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
          kineticScroll: { mouse: true, touch: true },
          crosshair: {
            vertLine: { color: steel, labelBackgroundColor: '#1a2422' },
            horzLine: { color: steel, labelBackgroundColor: '#1a2422' },
          },
        });
        const up = css('--long', '#5fd8b4');
        const down = css('--short', '#f2766b');
        const series = chart.addSeries(lib.CandlestickSeries, {
          // one price on the axis: the on-chain Pyth line, not the Coinbase candle close
          lastValueVisible: false,
          priceLineVisible: false,
          upColor: up,
          downColor: down,
          wickUpColor: up,
          wickDownColor: down,
          borderVisible: false,
          priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
        });
        const lineSeries = chart.addSeries(lib.LineSeries, {
          color: css('--acid', '#79e36a'),
          lineWidth: 2,
          lastValueVisible: false,
          priceLineVisible: false,
          visible: false,
          priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
        });
        // volume on its own overlay scale, squeezed into the bottom fifth
        const vol = chart.addSeries(lib.HistogramSeries, {
          priceScaleId: 'vol',
          priceFormat: { type: 'volume' },
          lastValueVisible: false,
          priceLineVisible: false,
        });
        chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        series.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.2 } });
        chart.subscribeCrosshairMove((p) => {
          const t = typeof p.time === 'number' ? p.time : null;
          setHover(t !== null ? (byTime.current.get(t) ?? null) : null);
        });
        api.current = { lib, chart, series, line: lineSeries, vol };
        setReady(true);
      })
      .catch(() => setFailed(true));
    return () => {
      disposed = true;
      api.current?.chart.remove();
      api.current = null;
    };
  }, []);

  // data: older pages + the live page, deduped by time
  const hist = older.key === histKey ? older.data : NO_CANDLES;
  useEffect(() => {
    prevOldest.current = null; // new market or resolution: nothing to keep in place
  }, [histKey]);
  useEffect(() => {
    if (!ready || !api.current || !candles.data) return;
    const live = candles.data;
    const first = live[0]?.time ?? Infinity;
    const all = [...hist.filter((c) => c.time < first), ...live];
    const ts = api.current.chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    const up = css('--long', '#5fd8b4');
    const down = css('--short', '#f2766b');
    byTime.current = new Map(all.map((c) => [c.time, c]));
    span.current = { first: all[0]?.time ?? 0, last: all[all.length - 1]?.time ?? 0 };
    api.current.series.setData(all.map((c) => ({ ...c, time: c.time as UTCTimestamp })));
    api.current.line.setData(all.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    api.current.vol.setData(
      all.map((c) => ({
        time: c.time as UTCTimestamp,
        value: c.volume ?? 0,
        color: alpha(c.close >= c.open ? up : down),
      })),
    );
    // older bars were prepended: shift the view by their count so it stays in place
    const prev = prevOldest.current;
    const prepended = prev === null ? 0 : all.findIndex((c) => c.time >= prev);
    if (range && prepended > 0) ts.setVisibleLogicalRange({ from: range.from + prepended, to: range.to + prepended });
    prevOldest.current = all[0]?.time ?? null;
  }, [ready, candles.data, hist]);

  // scroll back: fetch the page before the oldest bar when the left edge comes into view
  useEffect(() => {
    if (!ready || !api.current) return;
    const ts = api.current.chart.timeScale();
    const onRange = (r: { from: number } | null) => {
      if (!r || r.from > 15 || loadingOlder.current || !candles.data?.length) return;
      if (older.key === histKey && older.done) return;
      const oldest = (older.key === histKey ? older.data[0]?.time : undefined) ?? candles.data[0]!.time;
      loadingOlder.current = true;
      fetchCandlesBefore(core.symbol, res.sec, oldest)
        .then((page) =>
          setOlder((o) => {
            const base = o.key === histKey ? o.data : [];
            const fresh = page.filter((c) => c.time < (base[0]?.time ?? oldest));
            return { key: histKey, data: [...fresh, ...base], done: fresh.length === 0 };
          }),
        )
        .catch(() => undefined)
        .finally(() => {
          loadingOlder.current = false;
        });
    };
    ts.subscribeVisibleLogicalRangeChange(onRange);
    return () => ts.unsubscribeVisibleLogicalRangeChange(onRange);
  }, [ready, candles.data, older, histKey, core.symbol, res.sec]);

  useEffect(() => {
    const a = api.current;
    if (!ready || !a) return;
    a.series.applyOptions({ visible: kind === 'candles' });
    a.line.applyOptions({ visible: kind === 'line' });
  }, [ready, kind]);

  const hasData = candles.data !== undefined;
  const legend = hover ?? candles.data?.[candles.data.length - 1] ?? null;
  const legendUp = legend ? legend.close >= legend.open : true;
  // open on the latest ~120 bars with room on the right, not the whole history squeezed in
  const toLatest = useCallback(() => {
    const a = api.current;
    if (!a) return;
    const n = a.series.data().length;
    if (!n) return;
    a.chart.priceScale('right').applyOptions({ autoScale: true });
    a.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 120), to: n + 12 });
  }, []);
  useEffect(() => {
    if (ready && hasData) toLatest();
  }, [ready, res.sec, hasData, core.symbol, toLatest]);
  // "back to now" shows once the view leaves the latest bar or the price scale is no longer automatic
  const [away, setAway] = useState(false);
  useEffect(() => {
    const a = api.current;
    if (!ready || !a) return;
    const ts = a.chart.timeScale();
    const check = () => {
      const r = ts.getVisibleLogicalRange();
      const n = a.series.data().length;
      const auto = a.chart.priceScale('right').options().autoScale;
      setAway(!!r && n > 0 && (r.to < n - 1 || !auto));
    };
    ts.subscribeVisibleLogicalRangeChange(check);
    // a vertical drag on the plot turns auto scale off, so the chart then pans up and down too
    let startY: number | null = null;
    const down = (e: PointerEvent) => {
      startY = e.clientY;
    };
    const move = (e: PointerEvent) => {
      if (startY === null || Math.abs(e.clientY - startY) < 6) return;
      const ps = a.chart.priceScale('right');
      if (ps.options().autoScale) {
        ps.applyOptions({ autoScale: false });
        setAway(true);
      }
      startY = null;
    };
    const up = () => {
      startY = null;
      check();
    };
    const box2 = box.current;
    box2?.addEventListener('pointerdown', down);
    box2?.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      ts.unsubscribeVisibleLogicalRangeChange(check);
      box2?.removeEventListener('pointerdown', down);
      box2?.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [ready]);

  // price lines: mark + positions
  const { oracle, am, pool, asset } = core;
  const book = usePaper();
  const positions = core.paper ? null : core.positions.data?.filter((p) => p.asset === asset);
  const paperLines = core.paper
    ? book.positions
        .filter((p) => p.asset === asset)
        .map((p) => ({ side: p.side, entry: p.entryPrice, liq: paperView(p, core.paperMarket).liqPrice }))
    : null;
  const paperKey = paperLines?.map((l) => `${l.side}:${l.entry}:${l.liq}`).join('|') ?? null;
  useEffect(() => {
    const a = api.current;
    if (!ready || !a) return;
    for (const l of lines.current) a.series.removePriceLine(l);
    lines.current = [];
    const dashed = a.lib.LineStyle.Dashed;
    const dotted = a.lib.LineStyle.Dotted;
    if (oracle) {
      lines.current.push(
        a.series.createPriceLine({
          price: oracle.price,
          color: css('--acid', '#79e36a'),
          lineWidth: 1,
          lineStyle: dotted,
          axisLabelVisible: true,
          title: '',
        }),
      );
    }
    const now = BigInt(Math.floor(Date.now() / 1000));
    const marks =
      paperLines ??
      (positions ?? []).map((p) => {
        const idx = am && pool !== null ? projectedBorrowIndex(am, p.side, pool, now) : p.entryBorrowIndex;
        return { side: p.side, entry: p.entryPrice, liq: liquidationPrice(p, idx) };
      });
    for (const p of marks) {
      const color = p.side === 0 ? css('--long', '#5fd8b4') : css('--short', '#f2766b');
      lines.current.push(
        a.series.createPriceLine({
          price: unitsToNumber(p.entry),
          color,
          lineWidth: 1,
          lineStyle: dashed,
          axisLabelVisible: true,
          title: `${paperLines ? 'Paper ' : ''}${p.side === 0 ? 'long' : 'short'} entry`,
        }),
        a.series.createPriceLine({
          price: unitsToNumber(p.liq),
          color: css('--short', '#f2766b'),
          lineWidth: 1,
          lineStyle: dotted,
          axisLabelVisible: true,
          title: 'Liq',
        }),
      );
    }
    // paperLines is rebuilt every render, paperKey tracks its content
  }, [ready, oracle, positions, am, pool, paperKey]);

  // trade markers: where each position was opened (and, for paper, closed), on the bar and at the price
  const tradeMarks: TradeMark[] = core.paper
    ? [
        ...book.positions
          .filter((p) => p.asset === asset)
          .map((p) => ({
            t: p.openedAt,
            price: p.entryPrice,
            kind: p.side === 0 ? ('long' as const) : ('short' as const),
            side: p.side,
            sizeUsd: p.sizeUsd,
          })),
        ...book.fills
          .filter((f) => f.asset === asset)
          .flatMap((f) => [
            ...(f.openedAt
              ? [
                  {
                    t: f.openedAt,
                    price: f.entryPrice,
                    kind: f.side === 0 ? ('long' as const) : ('short' as const),
                    side: f.side,
                    sizeUsd: f.sizeUsd,
                  },
                ]
              : []),
            {
              t: f.at,
              price: f.exitPrice,
              kind: f.liquidated ? ('liq' as const) : ('close' as const),
              side: f.side,
              sizeUsd: f.sizeUsd,
              net: f.net,
            },
          ]),
      ]
    : (positions ?? []).map((p) => ({
        t: Number(p.openedAt),
        price: p.entryPrice,
        kind: p.side === 0 ? ('long' as const) : ('short' as const),
        side: p.side as 0 | 1,
        sizeUsd: p.sizeUsd,
      }));
  const marksKey = `${res.sec}|${tradeMarks.map((m) => `${m.t}:${m.kind}:${m.price}`).join(',')}`;
  // bars one badge covers at the current zoom: fills closer than a badge width share one badge, so none overlap
  const [cluster, setCluster] = useState(1);
  useEffect(() => {
    const a = api.current;
    if (!ready || !a) return;
    const ts = a.chart.timeScale();
    const on = () => setCluster(Math.max(1, Math.ceil(40 / ts.options().barSpacing)));
    on();
    ts.subscribeVisibleLogicalRangeChange(on);
    return () => ts.unsubscribeVisibleLogicalRangeChange(on);
  }, [ready]);
  const groups = useMemo<MarkGroup[]>(() => {
    const out: MarkGroup[] = [];
    const sorted = tradeMarks
      .map((m) => ({ m, bar: Math.floor(m.t / res.sec) * res.sec }))
      .sort((x, y) => x.bar - y.bar);
    for (const { m, bar } of sorted) {
      const g = out[out.length - 1];
      // a badge sits on the first bar of its cluster, the next one starts at least `cluster` bars later
      if (g && bar - g.bar < cluster * res.sec) g.items.push(m);
      else out.push({ id: String(bar), bar, kind: m.kind, price: 0, items: [m] });
    }
    for (const g of out) {
      g.price = g.items.reduce((a, m) => a + unitsToNumber(m.price), 0) / g.items.length;
      const k = g.items[0]!;
      if (g.items.some((m) => m.kind !== k.kind || m.side !== k.side)) g.kind = 'mixed';
    }
    return out;
    // tradeMarks is rebuilt every render, marksKey tracks its content
  }, [marksKey, cluster]);
  const markEls = useRef(new Map<string, HTMLElement>());
  // badges follow the chart: pan, zoom, vertical scale and resize all move them, so place them every frame
  useEffect(() => {
    if (!ready) return;
    let raf = 0;
    const tick = () => {
      const a = api.current;
      if (a) {
        const s = kind === 'line' ? a.line : a.series;
        const pane = a.chart.paneSize(0);
        const { first, last } = span.current;
        for (const g of groups) {
          const el = markEls.current.get(g.id);
          if (!el) continue;
          const bar = Math.min(last, g.bar);
          const x = bar >= first ? a.chart.timeScale().timeToCoordinate(bar as UTCTimestamp) : null;
          // fills happen at the Pyth price, candles are Coinbase trades: the two can differ by a few ticks, so the badge
          // is pinned inside its bar's high-low range (the card still shows the exact fill price)
          const c = byTime.current.get(bar);
          const y = s.priceToCoordinate(c ? Math.min(c.high, Math.max(c.low, g.price)) : g.price);
          const on = x !== null && y !== null && x >= 0 && x <= pane.width && y >= 0 && y <= pane.height;
          el.style.display = on ? '' : 'none';
          if (on) {
            el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
            // tooltip opens toward the free side so it never runs off the pane
            el.dataset.flipX = x > pane.width * 0.6 ? '1' : '';
            el.dataset.flipY = y > pane.height * 0.55 ? '1' : '';
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ready, groups, kind]);

  return (
    <div className="qt-chart">
      <div className="qt-chart-bar">
        <div className="qt-seg" role="tablist" aria-label="Timeframe">
          {RESOLUTIONS.map((r) => (
            <button
              key={r.sec}
              type="button"
              role="tab"
              aria-selected={r.sec === res.sec}
              className="qt-seg-b"
              onClick={() => setRes(r)}
            >
              {r.label}
            </button>
          ))}
        </div>
        <div className="qt-seg qt-kind" role="tablist" aria-label="Chart type">
          {(['candles', 'line'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              aria-label={k === 'candles' ? 'Candles' : 'Line'}
              className="qt-seg-b"
              onClick={() => setKind(k)}
            >
              <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
                {k === 'candles' ? (
                  <path d="M4 1v3M4 10v3M10 2v2M10 9v3M2.5 4h3v6h-3zM8.5 4h3v5h-3z" fill="none" stroke="currentColor" />
                ) : (
                  <path d="M1 11l3.5-4 3 2.5L13 3" fill="none" stroke="currentColor" strokeWidth="1.3" />
                )}
              </svg>
            </button>
          ))}
        </div>
      </div>
      <div className="qt-ohlc" data-sign={legendUp ? 'up' : 'down'} aria-live="off">
        {legend ? (
          <>
            <span>
              <i>O</i>
              {legend.open.toFixed(2)}
            </span>
            <span>
              <i>H</i>
              {legend.high.toFixed(2)}
            </span>
            <span>
              <i>L</i>
              {legend.low.toFixed(2)}
            </span>
            <span>
              <i>C</i>
              {legend.close.toFixed(2)}
            </span>
            <span>{(((legend.close - legend.open) / legend.open) * 100).toFixed(2)}%</span>
            {legend.volume !== undefined && (
              <span>
                <i>Vol</i>
                {legend.volume.toLocaleString('en-US', { maximumFractionDigits: 0 })} {core.symbol}
              </span>
            )}
          </>
        ) : (
          <span>&nbsp;</span>
        )}
      </div>
      <div className="qt-chart-box" ref={box}>
        <div className="qt-tms">
          {groups.map((g) => (
            <div
              key={g.id}
              className="qt-tm"
              data-kind={g.kind}
              data-side={g.items[0]!.side === 0 ? 'long' : 'short'}
              style={{ display: 'none' }}
              ref={(el) => {
                if (el) markEls.current.set(g.id, el);
                else markEls.current.delete(g.id);
              }}
            >
              <button
                type="button"
                className="qt-tm-b"
                aria-label={`${g.items.length} trade${g.items.length > 1 ? 's' : ''}`}
              >
                {[...new Set(g.items.map((m) => MARK_LETTER[m.kind]))].join('')}
                {g.items.length > 1 && <sup>{g.items.length}</sup>}
              </button>
              <div className="qt-tm-tip" role="tooltip">
                {g.items.map((m) => (
                  <div key={`${m.t}:${m.kind}:${m.price}:${m.sizeUsd}`} className="qt-tm-row">
                    <b data-side={m.side === 0 ? 'long' : 'short'}>{markTitle(m)}</b>
                    <span>
                      <i>Size</i>
                      {fmtUsd(unitsToNumber(m.sizeUsd))}
                    </span>
                    <span>
                      <i>{m.kind === 'long' || m.kind === 'short' ? 'Entry' : 'Exit'}</i>
                      {fmtPrice(unitsToNumber(m.price))}
                    </span>
                    {m.net !== undefined && (
                      <span data-sign={m.net >= 0n ? 'up' : 'down'}>
                        <i>Net</i>
                        {fmtSignedUsd(unitsToNumber(m.net))}
                      </span>
                    )}
                    <span>
                      <i>Time</i>
                      {new Date(m.t * 1000).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        hourCycle: 'h23',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        {away && (
          <button type="button" className="qt-chart-now" onClick={toLatest} title="Back to the latest bar, auto scale">
            <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true">
              <path d="M3 3l4 4-4 4M8 3l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.3" />
            </svg>
            Now
          </button>
        )}
        {(!ready || candles.isPending) && !failed && (
          <div className="qt-chart-skel" aria-busy="true">
            <Skeleton w="100%" h="100%" />
          </div>
        )}
        {(failed || candles.isError) && !candles.data && (
          <div className="qt-chart-skel">
            <span className="muted">Chart data unavailable, retrying</span>
          </div>
        )}
      </div>
    </div>
  );
}

const MARK_LETTER: Record<TradeMark['kind'], string> = { long: 'L', short: 'S', close: 'C', liq: '!' };

function markTitle(m: TradeMark): string {
  const side = m.side === 0 ? 'long' : 'short';
  if (m.kind === 'long' || m.kind === 'short') return `Open ${side}`;
  return `${m.kind === 'liq' ? 'Liquidated' : 'Closed'} ${side}`;
}
