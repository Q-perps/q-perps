/** Four 1px corner ticks around the parent (the parent needs `position: relative`). `out` pushes them 4px outside */
export function CornerMarks({ out = false, className = '' }: { out?: boolean; className?: string }) {
  return (
    <span className={`corner-marks ${className}`} data-out={out ? '' : undefined} aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}
