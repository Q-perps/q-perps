import { useEffect, useState } from 'react';
import { Button, CornerMarks, MonoLabel, Skeleton } from '../../components/index.js';
import { preloaders } from '../../app/routes.js';
import { P, PRICE_AGE_S } from './config.js';
import { useSolPrice } from './use-sol-price.js';

function Spark({ data }: { data: number[] }) {
  if (data.length < 2) return <svg className="spark" viewBox="0 0 200 40" aria-hidden="true" />;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data.map(
    (v, i) => `${((i / (data.length - 1)) * 200).toFixed(1)},${(36 - ((v - min) / span) * 32).toFixed(1)}`,
  );
  const lastY = pts[pts.length - 1]?.split(',')[1] ?? '20';
  return (
    <svg className="spark" viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true">
      <polyline
        points={pts.join(' ')}
        fill="none"
        stroke="var(--acid)"
        strokeWidth="1.2"
        vectorEffect="non-scaling-stroke"
      />
      <rect x="197" y={Number(lastY) - 2} width="3" height="4" fill="var(--acid)" />
    </svg>
  );
}

/** Fig. 1: the live Pyth SOL/USD price the program trades at, with the same freshness and confidence checks */
export function PriceCard() {
  const { data, error, history } = useSolPrice();
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, []);
  const age = data ? Math.max(0, Math.round(now - data.publishTime)) : null;
  const confPct = data ? (data.conf / data.price) * 100 : null;
  const fresh = age !== null && age <= 120;
  const [int, dec] = data ? data.price.toFixed(4).split('.') : ['', ''];

  return (
    <figure className="price-card" style={{ margin: 0 }}>
      <CornerMarks out />
      <div className="price-head">
        <MonoLabel>Fig. 1 · SOL-USD index</MonoLabel>
        <MonoLabel>
          <span className="live-dot" data-state={data && !fresh ? 'stale' : 'live'} aria-hidden="true" />
          {error && !data ? 'Pyth offline' : 'Pyth on-chain'}
        </MonoLabel>
      </div>
      <p className="price-big" aria-live="polite">
        {data ? (
          <>
            ${int}
            <span className="cents">.{dec}</span>
          </>
        ) : (
          <Skeleton w="6.5ch" h="0.9em" />
        )}
      </p>
      <Spark data={history} />
      <dl className="price-rows">
        <div>
          <MonoLabel as="dt">Confidence</MonoLabel>
          <dd className="num">{confPct !== null ? `±${confPct.toFixed(3)}%` : <Skeleton w="5ch" />}</dd>
        </div>
        <div>
          <MonoLabel as="dt">Age</MonoLabel>
          <dd className="num">{age !== null ? `${age}s` : <Skeleton w="3ch" />}</dd>
        </div>
        <div>
          <MonoLabel as="dt">Leverage</MonoLabel>
          <dd className="num">up to {P.leverage}x</dd>
        </div>
      </dl>
      <Button to="/trade" variant="acid" onPointerEnter={() => void preloaders['/trade']?.()}>
        Launch terminal
      </Button>
      <figcaption className="mono-label" style={{ marginTop: '0.75rem', color: 'var(--steel)' }}>
        Program takes it ≤{PRICE_AGE_S}s old, ≤{P.maxConfPct}% confidence
      </figcaption>
    </figure>
  );
}
