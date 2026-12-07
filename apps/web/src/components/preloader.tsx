import { storageKey } from '../lib/storage.js';
import { useEffect, useState } from 'react';
import { MonoLabel } from './mono-label.js';

// 16 hash chains of 15 links converge into one key root: the WOTS public key is the hash of all chain ends.
const SEEN = storageKey('preloader');
const CHAINS = 16;
const W = 480;
const H = 300;
const ROOT = { x: W / 2, y: H - 18 };

function chainPath(i: number): string {
  const x0 = 12 + (i * (W - 24)) / (CHAINS - 1);
  const pts: string[] = [`M${x0.toFixed(1)} 10`];
  const steps = 15;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const k = t * t;
    const x = x0 + (ROOT.x - x0) * k;
    const y = 10 + (ROOT.y - 10) * t;
    pts.push(`L${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return pts.join(' ');
}
const PATHS = Array.from({ length: CHAINS }, (_, i) => chainPath(i));

/** Full-screen preloader drawn as hash chains computing down to a key root. Shown once per tab */
export function Preloader({ minMs = 1300 }: { minMs?: number }) {
  const [phase, setPhase] = useState<'on' | 'out' | 'off'>(() => {
    try {
      if (sessionStorage.getItem(SEEN)) return 'off';
    } catch {
      /* storage blocked */
    }
    return 'on';
  });

  useEffect(() => {
    if (phase !== 'on') return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = performance.now();
    let t1 = 0;
    let t2 = 0;
    const done = () => {
      const wait = Math.max(0, (reduce ? 200 : minMs) - (performance.now() - start));
      t1 = window.setTimeout(() => {
        setPhase('out');
        t2 = window.setTimeout(() => setPhase('off'), 600);
      }, wait);
      try {
        sessionStorage.setItem(SEEN, '1');
      } catch {
        /* ignore */
      }
    };
    if (document.readyState === 'complete') done();
    else window.addEventListener('load', done, { once: true });
    return () => {
      window.removeEventListener('load', done);
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [phase, minMs]);

  if (phase === 'off') return null;
  return (
    <div
      className="preloader"
      role="status"
      aria-label="Loading"
      style={{
        opacity: phase === 'out' ? 0 : 1,
        transition: 'opacity .6s',
        pointerEvents: phase === 'out' ? 'none' : 'auto',
      }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        {PATHS.map((d, i) => (
          <path key={d} d={d} className="pl-link" fill="none" style={{ animationDelay: `${(i % 4) * 0.06}s` }} />
        ))}
        {PATHS.map((d, i) => (
          <rect
            key={`top-${d}`}
            x={12 + (i * (W - 24)) / (CHAINS - 1) - 2.5}
            y={7.5}
            width={5}
            height={5}
            fill="currentColor"
          />
        ))}
        <rect className="pl-root" x={ROOT.x - 7} y={ROOT.y - 7} width={14} height={14} />
      </svg>
      <div className="pl-meta">
        <MonoLabel>Deriving key root</MonoLabel>
        <MonoLabel>67 chains · w16 · sha-256</MonoLabel>
      </div>
    </div>
  );
}
