import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MonoLabel, Skeleton } from '../../components/index.js';
import { P } from './config.js';
import { SectionHead } from './section-head.js';

const WotsDemo = lazy(() => import('./wots-demo.js'));

const demoFallback = (
  <div className="proto" aria-busy="true">
    <div className="term" style={{ minHeight: '26rem', padding: '1rem' }}>
      <Skeleton w="60%" />
      <br />
      <Skeleton w="80%" />
    </div>
    <div className="chains" style={{ minHeight: '20rem' }}>
      <Skeleton w="40%" />
    </div>
  </div>
);

const STEPS = [
  [
    '01',
    'Commit',
    'Transaction one writes the 2144-byte signature into a buffer account, under an intent: amount, recipient, expiry and the hash of your next key',
  ],
  [
    '02',
    'Verify',
    'The program finishes all 67 hash chains and compares the result with the pk_hash stored in your account, for about 70k compute units',
  ],
  [
    '03',
    'Execute',
    'Transaction two pays exactly the signed intent. A different amount, recipient or expired intent does not pass',
  ],
  ['04', 'Rotate', 'The account switches to the next key. Every key signs once, so a leaked signature is worthless'],
] as const;

export function Protocol() {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [about, setAbout] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setNear(true), { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <section id="protocol" className="sec vault" data-tone="vault">
      <div className="wrap">
        <SectionHead
          no="§4"
          label="Withdrawal protocol"
          title="One signature, used once, in two transactions"
          lede="Money leaves only with a Winternitz one-time signature over SHA-256. Keys come from one seed file that stays on your device. Press sign: the code below runs the real scheme in this tab"
        />
        <div ref={ref}>
          {near ? (
            <Suspense fallback={demoFallback}>
              <WotsDemo />
            </Suspense>
          ) : (
            demoFallback
          )}
        </div>
        <div className="proto-stats">
          <div>
            <MonoLabel className="muted">Signature</MonoLabel>
            <b>{P.sigBytes} B</b>
          </div>
          <div>
            <MonoLabel className="muted">Chains × bytes</MonoLabel>
            <b>{P.chains} × 32</b>
          </div>
          <div>
            <MonoLabel className="muted">Winternitz w</MonoLabel>
            <b>{P.w}</b>
          </div>
          <div>
            <MonoLabel className="muted">Verify cost</MonoLabel>
            <b>{P.verifyCu} CU</b>
          </div>
        </div>
        <button
          type="button"
          className="about-btn"
          aria-expanded={about}
          aria-controls="proto-steps"
          onClick={() => setAbout((v) => !v)}
        >
          <span>About the protocol</span>
          <span className="about-btn-ic" aria-hidden>
            {about ? '−' : '+'}
          </span>
        </button>
        <AnimatePresence initial={false}>
          {about && (
            <motion.div
              id="proto-steps"
              key="steps"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              style={{ overflow: 'hidden' }}
            >
              <div className="steps">
                {STEPS.map(([n, h, p]) => (
                  <div className="step" key={n}>
                    <MonoLabel className="muted">{n}</MonoLabel>
                    <div>
                      <h3>{h}</h3>
                      <p>{p}</p>
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
