import { motion, useReducedMotion } from 'motion/react';
import { MonoLabel } from '../../components/index.js';
import { SectionHead } from './section-head.js';
import { VaultLedger } from './vault-ledger.js';

/**
 * Vault intro: a plain dark block, no pinned scroll. The big word and the live ledger rise in once when the block
 * enters the viewport.
 */
function VaultIntro() {
  const reduce = useReducedMotion();
  const rise = (delay: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 40 },
          whileInView: { opacity: 1, y: 0 },
          viewport: { once: true, amount: 0.35 },
          transition: { duration: 0.9, delay, ease: [0.2, 0.7, 0.2, 1] as const },
        };
  return (
    <div className="seal-dark vault vault-grid seal-static">
      <div className="wrap seal-grid">
        <motion.p className="seal-word" {...rise(0)}>
          Keyless
          <br />
          <span className="acid">vault</span>
        </motion.p>
        <motion.div {...rise(0.15)}>
          <VaultLedger />
        </motion.div>
        <motion.div className="seal-sub" {...rise(0.3)}>
          <MonoLabel>Margin · positions · pool</MonoLabel>
          <MonoLabel>Program derived addresses</MonoLabel>
          <MonoLabel>Private keys: 0</MonoLabel>
        </motion.div>
      </div>
    </div>
  );
}

export function Vault() {
  return (
    <section id="vault" data-tone="vault" className="vault">
      <VaultIntro />
      <div className="sec vault" style={{ paddingTop: 'clamp(3rem, 6vw, 9rem)' }}>
        <div className="wrap">
          <SectionHead
            no="§3"
            label="Where the money sits"
            title="Nothing in here answers to a key"
            lede="A quantum computer attacks keys. Q-Perps keeps every dollar on addresses that have none, and runs code that nobody can change"
          />
          <div className="vault-facts">
            <div className="vault-fact">
              <MonoLabel index="2.1">Custody</MonoLabel>
              <h3>Program addresses only</h3>
              <p>
                Margin, open positions and the liquidity pool live on PDAs. There is no private key to steal, guess or
                compute
              </p>
            </div>
            <div className="vault-fact">
              <MonoLabel index="2.2">Code</MonoLabel>
              <h3>Public program</h3>
              <p>
                The code runs on Solana in the open. During the beta the team keeps the upgrade key, and every upgrade
                is visible on chain
              </p>
            </div>
            <div className="vault-fact">
              <MonoLabel index="2.3">Control</MonoLabel>
              <h3>One team switch</h3>
              <p>
                The team can pause new positions with its own post-quantum key. Closing, deposits and withdrawals keep
                working. Fees and limits are constants
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
