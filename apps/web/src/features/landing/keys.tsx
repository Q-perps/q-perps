import { useState } from 'react';
import { Button, CornerMarks, MonoLabel } from '../../components/index.js';
import { SectionHead } from './section-head.js';

const LIMIT = 500;
const STEP = 125;

/** Micro-event: spend the example daily loss limit and watch the trading key freeze until a WOTS signature */
function FreezeDemo() {
  const [loss, setLoss] = useState(0);
  const frozen = loss >= LIMIT;
  return (
    <div className="freeze">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
        <MonoLabel className="muted">Example · your daily loss limit ${LIMIT}</MonoLabel>
        <MonoLabel className="num">
          <span style={{ color: frozen ? 'var(--short)' : 'var(--fg)' }}>${loss}</span> / ${LIMIT}
        </MonoLabel>
      </div>
      <div
        className="meter"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={LIMIT}
        aria-valuenow={loss}
        aria-label="Daily loss"
      >
        <div style={{ width: `${Math.min(100, (loss / LIMIT) * 100)}%` }} />
      </div>
      <p
        className="mono-label"
        style={{ margin: 0, color: frozen ? 'var(--short)' : 'var(--steel)' }}
        aria-live="polite"
      >
        {frozen ? 'Trading key frozen · only a post-quantum signature unlocks it' : 'Trading key active'}
      </p>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
        <Button onClick={() => setLoss((l) => Math.min(LIMIT, l + STEP))} disabled={frozen} arrow="−">
          Take a ${STEP} loss
        </Button>
        <Button variant={frozen ? 'acid' : 'ghost'} onClick={() => setLoss(0)} disabled={!frozen} arrow="✓">
          Sign to unfreeze
        </Button>
      </div>
    </div>
  );
}

export function Keys() {
  return (
    <section id="keys" className="sec vault" data-tone="vault" style={{ paddingTop: 0 }}>
      <div className="wrap">
        <SectionHead
          no="§5"
          label="Two keys"
          title="Trade with a wallet, withdraw with math"
          lede="Day to day you click with your usual Solana wallet. It can open and close positions and nothing else. Moving money out takes the one-time key from your seed file"
        />
        <div className="keys">
          <article className="keycard is-paper">
            <CornerMarks out />
            <MonoLabel index="Doc. A">Withdraw key · WOTS</MonoLabel>
            <h3>Seed file key</h3>
            <p style={{ margin: 0, lineHeight: 1.55 }}>
              Generated locally from one seed file only you hold. Each key signs one intent, then the account moves to
              the next
            </p>
            <ul className="caps">
              <li>
                <span>Withdraw margin and profit</span>
                <span className="y">Yes</span>
              </li>
              <li>
                <span>Replace or disable the trading key</span>
                <span className="y">Yes</span>
              </li>
              <li>
                <span>Set limits, lift a freeze</span>
                <span className="y">Yes</span>
              </li>
              <li>
                <span>Sign twice</span>
                <span className="n">Never</span>
              </li>
            </ul>
          </article>
          <article className="keycard is-dark">
            <CornerMarks />
            <MonoLabel index="Doc. B">Trading key · Ed25519</MonoLabel>
            <h3>Your normal wallet</h3>
            <p style={{ margin: 0, lineHeight: 1.55, color: '#b9bcc2' }}>
              Linked to the account with a WOTS signature. You set its max position size and daily loss limit. If it
              leaks, one post-quantum signature cuts it off and links a new one
            </p>
            <ul className="caps">
              <li>
                <span>Open and close positions</span>
                <span className="y">Yes</span>
              </li>
              <li>
                <span>Withdraw anything</span>
                <span className="n">Never</span>
              </li>
              <li>
                <span>Change its own limits</span>
                <span className="n">Never</span>
              </li>
            </ul>
            <FreezeDemo />
          </article>
        </div>
      </div>
    </section>
  );
}
