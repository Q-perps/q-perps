export function XIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77L17.75 3Zm-1.08 16.2h1.7L7.4 4.73H5.58l11.09 14.47Z" />
    </svg>
  );
}

/** X link slot: always rendered, disabled until a URL is set */
export function XLink({ url, className = 'icon-link' }: { url: string; className?: string }) {
  if (!url)
    return (
      <span className={className} aria-disabled="true" role="link" title="X account coming soon">
        <XIcon />
        <span className="sr-only">X account coming soon</span>
      </span>
    );
  return (
    <a className={className} href={url} target="_blank" rel="noopener noreferrer" aria-label="Q-Perps on X">
      <XIcon />
    </a>
  );
}
