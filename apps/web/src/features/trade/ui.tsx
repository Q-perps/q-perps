// Small terminal building blocks (dense, mono numbers). Shared look primitives come from src/components.
import type { ReactNode } from 'react';
import { CornerMarks, Skeleton } from '../../components/index.js';
import { explorerUrl } from './config.js';
import type { Step } from './chain.js';

export { CornerMarks, Skeleton };

/** A value or a skeleton while loading. */
export function V({ loading, children, w = '7ch' }: { loading?: boolean; children: ReactNode; w?: string }) {
  return loading ? <Skeleton w={w} h="0.95em" /> : <>{children}</>;
}

export function Row({ k, children, hint }: { k: ReactNode; children: ReactNode; hint?: string }) {
  return (
    <div className="qt-row" title={hint}>
      <span className="qt-row-k">{k}</span>
      <span className="qt-row-v">{children}</span>
    </div>
  );
}

export function PanelHead({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="qt-phead">
      <span className="qt-label">{children}</span>
      {right}
    </div>
  );
}

/** Terminal-style placeholder (Lighter "NOT CONNECTED"). */
export function Placeholder({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="qt-ph">
      <span className="qt-ph-glyph" aria-hidden="true" />
      <p className="qt-ph-title">{title}</p>
      {children && <p className="qt-ph-text">{children}</p>}
      {action}
    </div>
  );
}

export function Btn({
  children,
  onClick,
  variant = 'ghost',
  disabled,
  type = 'button',
  className = '',
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'ghost' | 'acid' | 'long' | 'short' | 'ink';
  disabled?: boolean | undefined;
  type?: 'button' | 'submit';
  className?: string;
  title?: string | undefined;
}) {
  return (
    <button
      type={type}
      className={`qt-btn ${className}`}
      data-v={variant}
      disabled={disabled}
      onClick={onClick}
      title={title}
    >
      <span>{children}</span>
      <CornerMarks />
    </button>
  );
}

const MARK: Record<Step['status'], string> = {
  pending: '·',
  active: '›',
  done: '✓',
  error: '×',
  skipped: '–',
};

/** Numbered step log: commit -> verify -> execute with tx links. */
export function StepLog({ steps, error, paper }: { steps: Step[]; error?: string | null; paper?: boolean }) {
  if (!steps.length) return null;
  return (
    <ol className={`qt-log${paper ? ' is-paper' : ''}`} aria-live="polite">
      {steps.map((s, i) => (
        <li key={s.id} data-s={s.status}>
          <span className="qt-log-n">{String(i + 1).padStart(2, '0')}</span>
          <span className="qt-log-m" aria-hidden="true">
            {MARK[s.status]}
          </span>
          <span className="qt-log-l">
            {s.label}
            {s.detail && <em> {s.detail}</em>}
            {s.tx && (
              <a href={explorerUrl('tx', s.tx)} target="_blank" rel="noopener noreferrer">
                {' '}
                tx {s.tx.slice(0, 6)}
              </a>
            )}
          </span>
        </li>
      ))}
      {error && <li className="qt-log-err">{error}</li>}
    </ol>
  );
}
