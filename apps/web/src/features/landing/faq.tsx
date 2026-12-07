import { MULTI_ASSET } from '../flags.js';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { P, PRICE_AGE_S, TICKER } from './config.js';
import { SectionHead } from './section-head.js';

const QA: [string, string][] = [
  [
    'What do I trade',
    `${MULTI_ASSET ? 'SOL, BTC and ETH perps' : 'SOL perps'} with up to ${P.leverage}x leverage and isolated margin, against ${MULTI_ASSET ? 'one' : 'a'} USDC liquidity pool, at the Pyth price of each asset`,
  ],
  [
    'What happens if I lose the seed file',
    'The seed file is the only way to withdraw. Nobody can recover it for you: the team holds no key to your account. Keep an offline copy',
  ],
  [
    'Why two transactions to withdraw',
    'A 2144-byte signature does not fit in one Solana transaction next to the payout. The first transaction commits and verifies it, the second executes exactly the signed intent',
  ],
  [
    'What if my trading wallet is hacked',
    `The attacker can open and close positions within your limits but cannot withdraw. One post-quantum signature disables that wallet and links a new one`,
  ],
  [
    'Who sets the fees and limits',
    'The program. Fees, leverage, margin and caps are constants in the code. During the beta the team keeps the upgrade key, and every upgrade is public on Solana',
  ],
  [
    'How is the price protected',
    `The program accepts a Pyth price no older than ${PRICE_AGE_S} seconds with confidence within ${P.maxConfPct}%, and checks SOL against the on-chain Orca SOL/USDC pool. A gap above ${P.dexDeviationPct}% blocks new positions, closing always works`,
  ],
  [
    `What does ${TICKER} do`,
    `Half of platform fees buy back and burn ${TICKER}. Wallets holding ${P.feeFreeSupplyPct}% of supply or more trade without platform fees`,
  ],
  ['Is it live', 'Yes, the program runs on Solana. Built for the Solana Perps Hackathon, an external audit comes next'],
];

export function Faq() {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section id="faq" className="sec paper" data-tone="paper">
      <div className="wrap">
        <SectionHead no="§7" label="Questions" title="Notes and answers" />
        <div className="faq">
          {QA.map(([q, a], i) => {
            const isOpen = open === i;
            return (
              <div className="faq-item" key={q} data-open={isOpen || undefined}>
                <button
                  type="button"
                  className="faq-q"
                  aria-expanded={isOpen}
                  aria-controls={`faq-a-${i}`}
                  onClick={() => setOpen(isOpen ? null : i)}
                >
                  <span className="mono-label">{String(i + 1).padStart(2, '0')}</span>
                  <span>{q}</span>
                  <span className="pm" aria-hidden="true">
                    +
                  </span>
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      id={`faq-a-${i}`}
                      role="region"
                      key="a"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                      style={{ overflow: 'hidden' }}
                    >
                      <motion.p
                        className="ans"
                        initial={{ y: -8 }}
                        animate={{ y: 0 }}
                        exit={{ y: -8 }}
                        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                      >
                        {a}
                      </motion.p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
