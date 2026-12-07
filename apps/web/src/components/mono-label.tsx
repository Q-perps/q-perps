import type { ReactNode } from 'react';

/** Small uppercase mono caption. `index` renders a dim prefix such as `§3` or `01` */
export function MonoLabel({
  children,
  index,
  className = '',
  as: Tag = 'span',
}: {
  children: ReactNode;
  index?: ReactNode;
  className?: string;
  as?: 'span' | 'p' | 'div' | 'dt';
}) {
  return (
    <Tag className={`mono-label ${className}`}>
      {index !== undefined && <i>{index}</i>}
      {children}
    </Tag>
  );
}
