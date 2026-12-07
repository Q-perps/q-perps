/** Shimmering placeholder in the current text colour. Width and height in CSS units */
export function Skeleton({ w = '6ch', h = '1em', className = '' }: { w?: string; h?: string; className?: string }) {
  return <span className={`skeleton ${className}`} style={{ width: w, height: h }} aria-hidden="true" />;
}
