import { MULTI_ASSET } from '../flags.js';
import { useId, useState } from 'react';
import { CornerMarks, MonoLabel } from '../../components/index.js';
import { P, PRICE_AGE_S } from './config.js';
import { SectionHead } from './section-head.js';

const ROWS: [string, string, string?][] = [
  [
    'Leverage',
    `up to ${P.leverage}x`,
    MULTI_ASSET ? 'SOL, BTC and ETH perps, isolated margin per position' : 'SOL perps, isolated margin per position',
  ],
  ['Initial margin', `${P.initialMarginPct}% of size`],
  ['Liquidation', `margin < ${P.maintenancePct}% of size`, 'run by the platform bot'],
  ['Open interest cap', `${P.sideOiPct}% of pool per side`],
  ['Max open per account', `$${P.maxAccountUsd}`, 'all open positions of one account, long and short together'],
  ['Max profit', `${P.maxProfitPct}% of size`, 'a position pays out at most its own size'],
  [
    'Price source',
    MULTI_ASSET ? 'Pyth SOL, BTC, ETH' : 'Pyth SOL/USD',
    `no older than ${PRICE_AGE_S}s, confidence within ${P.maxConfPct}%`,
  ],
  [
    'DEX cross-check',
    `${P.dexDeviationPct}% max gap`,
    'SOL-USD perp vs on-chain Orca SOL/USDC. Above it new positions stop, closing always works',
  ],
  ['Trading fee', `${P.feePct}% open, ${P.feePct}% close`],
  ['Borrow fee', 'hourly, by utilization', 'paid by every open position to the pool'],
];

const fmt = (x: number, d = 4) => `${x.toFixed(d)}%`;

export function Risk() {
  const [u, setU] = useState(40);
  const id = useId();
  const hourly = P.borrowBasePct + P.borrowSlopePct * (u / 100);
  const daily = hourly * 24;
  return (
    <section id="risk" className="sec paper" data-tone="paper">
      <div className="wrap">
        <SectionHead
          no="§1"
          label="Risk parameters"
          title="Constants, not settings"
          lede="Every number below is compiled into the program. Changing one takes a program upgrade, and every upgrade is public on Solana"
        />
        <div className="risk">
          <table className="ptable">
            <caption>
              <MonoLabel index="Table 1">Market rules</MonoLabel>
            </caption>
            <tbody>
              {ROWS.map(([k, v, s]) => (
                <tr key={k}>
                  <th scope="row">{k}</th>
                  <td>
                    {v}
                    {s && <small>{s}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="formula">
            <CornerMarks out />
            <MonoLabel index="Eq. 1">Hourly borrow fee</MonoLabel>
            <p className="eq">
              <var>fee</var>
              <sub>h</sub> = 0.001% + 0.01% × <var className="hl">U</var>
            </p>
            <p className="foot-note" style={{ margin: 0 }}>
              <var>U</var> = open interest / pool size. With the 50% cap on each side, U can reach 100%
            </p>
            <label htmlFor={id} className="mono-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Utilization U</span>
              <span className="num">{u}%</span>
            </label>
            <input
              id={id}
              className="slider"
              type="range"
              min={0}
              max={100}
              value={u}
              onChange={(e) => setU(Number(e.target.value))}
            />
            <div className="fee-out">
              <div>
                <MonoLabel>Per hour</MonoLabel>
                <b>{fmt(hourly)}</b>
              </div>
              <div>
                <MonoLabel>Per day</MonoLabel>
                <b>{fmt(daily, 3)}</b>
              </div>
              <div>
                <MonoLabel>$1,000 · day</MonoLabel>
                <b>${((1000 * daily) / 100).toFixed(2)}</b>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
