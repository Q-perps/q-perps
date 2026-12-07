import { CornerMarks, MonoLabel } from '../../components/index.js';
import { useState } from 'react';
import { P, TICKER, TOKEN_ADDRESS } from './config.js';
import { SectionHead } from './section-head.js';

function ContractAddress() {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(TOKEN_ADDRESS).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };
  return (
    <div className="tok-ca">
      <MonoLabel index="6.0">{`${TICKER} CA`}</MonoLabel>
      <code>{TOKEN_ADDRESS}</code>
      <button type="button" onClick={copy} aria-label={`Copy ${TICKER} contract address`}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function FeeFlow() {
  return (
    <figure className="flow" style={{ margin: 0 }}>
      <svg
        className="flow-wide"
        viewBox="0 0 640 300"
        role="img"
        aria-label={`Platform fees split: half buys back and burns ${TICKER}, half goes to the liquidity pool`}
      >
        <g fontFamily="var(--font-mono)" fontSize="11" letterSpacing="1">
          <rect x="230" y="20" width="180" height="56" fill="none" stroke="var(--fg)" />
          <text x="320" y="44" textAnchor="middle" fill="var(--fg)">
            PLATFORM FEES
          </text>
          <text x="320" y="62" textAnchor="middle" fill="var(--steel)">
            0.1% OPEN · 0.1% CLOSE
          </text>
          <path className="flow-line" d="M320 76 V130 H140 V200" fill="none" stroke="var(--acid)" />
          <path className="flow-line" d="M320 130 H500 V200" fill="none" stroke="var(--steel)" />
          <text x="230" y="122" textAnchor="middle" fill="var(--acid)">
            50%
          </text>
          <text x="410" y="122" textAnchor="middle" fill="var(--steel)">
            50%
          </text>
          <rect x="40" y="200" width="200" height="70" fill="var(--acid)" />
          <text x="140" y="228" textAnchor="middle" fill="#040605">
            BUY BACK
          </text>
          <text x="140" y="248" textAnchor="middle" fill="#040605">{`AND BURN ${TICKER}`}</text>
          <rect x="400" y="200" width="200" height="70" fill="none" stroke="var(--steel)" />
          <text x="500" y="228" textAnchor="middle" fill="var(--fg)">
            PERP LIQUIDITY
          </text>
          <text x="500" y="248" textAnchor="middle" fill="var(--fg)">
            POOL
          </text>
        </g>
      </svg>
      <svg className="flow-narrow" viewBox="0 0 320 300" aria-hidden="true">
        <g fontFamily="var(--font-mono)" fontSize="12" letterSpacing="1">
          <rect x="70" y="10" width="180" height="56" fill="none" stroke="var(--fg)" />
          <text x="160" y="34" textAnchor="middle" fill="var(--fg)">
            PLATFORM FEES
          </text>
          <text x="160" y="52" textAnchor="middle" fill="var(--steel)" fontSize="10">
            0.1% OPEN · 0.1% CLOSE
          </text>
          <path className="flow-line" d="M160 66 V110 H80 V190" fill="none" stroke="var(--acid)" />
          <path className="flow-line" d="M160 110 H240 V190" fill="none" stroke="var(--steel)" />
          <text x="110" y="102" textAnchor="middle" fill="var(--acid)">
            50%
          </text>
          <text x="210" y="102" textAnchor="middle" fill="var(--steel)">
            50%
          </text>
          <rect x="4" y="190" width="150" height="70" fill="var(--acid)" />
          <text x="79" y="220" textAnchor="middle" fill="#040605">
            BUY BACK
          </text>
          <text x="79" y="240" textAnchor="middle" fill="#040605">{`+ BURN ${TICKER}`}</text>
          <rect x="166" y="190" width="150" height="70" fill="none" stroke="var(--steel)" />
          <text x="241" y="220" textAnchor="middle" fill="var(--fg)">
            PERP
          </text>
          <text x="241" y="240" textAnchor="middle" fill="var(--fg)">
            LIQUIDITY POOL
          </text>
        </g>
      </svg>
      <figcaption className="mono-label muted" style={{ marginTop: '0.75rem' }}>
        Fig. 4 · where every fee goes
      </figcaption>
    </figure>
  );
}

export function Token() {
  return (
    <section id="token" className="sec vault vault-grid" data-tone="vault">
      <div className="wrap">
        <SectionHead
          no="§6"
          label={`${TICKER} utility`}
          title={<>Every trade buys {TICKER}</>}
          lede={`Half of all platform fees buy ${TICKER} on the market and burn it. Holders of ${P.feeFreeSupplyPct}% of supply or more pay no platform fee at all`}
        />
        <div className="tok">
          <FeeFlow />
          <div className="tok-cards">
            <div className="tok-card">
              <CornerMarks />
              <MonoLabel index="6.1">Buyback</MonoLabel>
              <b>{P.buybackSharePct}%</b>
              <p>of platform fees buy back and burn {TICKER}. The other half deepens the perp pool</p>
            </div>
            <div className="tok-card">
              <CornerMarks />
              <MonoLabel index="6.2">Fee-free</MonoLabel>
              <b>{P.feeFreeSupplyPct}%</b>
              <p>
                of supply held is enough to trade without the {P.feePct}% open and close fee. The program checks your
                balance on-chain
              </p>
            </div>
            <div className="tok-card">
              <CornerMarks />
              <MonoLabel index="6.3">Launch</MonoLabel>
              <b>pump.fun</b>
              <p>{TICKER} launched on pump.fun. Half of its creator fees flow into the perp liquidity pool</p>
            </div>
          </div>
        </div>
        <ContractAddress />
      </div>
    </section>
  );
}
