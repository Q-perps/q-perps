import { useId } from 'react';

/**
 * Q-Perps emblem after the brand logo: a heavy Q cut on the diagonal. The upper half is solid, the lower half
 * carries the circuit (accent), shifted along the cut like a key that no longer fits
 */
export function Emblem({ size = 22, className = '' }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  const q = (
    <>
      <path
        fillRule="evenodd"
        d="M16 2.5a13.5 13.5 0 1 0 0 27 13.5 13.5 0 0 0 0-27Zm0 6.2a7.3 7.3 0 1 1 0 14.6 7.3 7.3 0 0 1 0-14.6Z"
      />
      <path d="M17.2 17.6 22 15l8.6 13.6-5.4 2.9Z" />
    </>
  );
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} aria-hidden="true">
      <defs>
        <clipPath id={`${id}u`}>
          <path d="M0 0h32v9.6L0 25.4Z" />
        </clipPath>
        <clipPath id={`${id}l`}>
          <path d="M0 28.2 32 12.4V32H0Z" />
        </clipPath>
      </defs>
      <g fill="currentColor" clipPath={`url(#${id}u)`}>
        {q}
      </g>
      <g fill="var(--acid)" clipPath={`url(#${id}l)`} transform="translate(0.8 0.4)">
        {q}
      </g>
    </svg>
  );
}
