import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react';
import type { MouseEvent, ReactNode } from 'react';
import { Link } from 'react-router';
import { CornerMarks } from './corner-marks.js';

type Variant = 'ghost' | 'acid' | 'ink';

interface Props {
  children: ReactNode;
  /** Internal route (react-router Link) */
  to?: string;
  /** Plain link: `#anchor` or `/path` stays in the tab, anything else opens a new tab */
  href?: string;
  onClick?: () => void;
  variant?: Variant;
  /** Trailing glyph; pass null to hide */
  arrow?: ReactNode;
  disabled?: boolean;
  type?: 'button' | 'submit';
  className?: string;
  /** Magnetic pull towards the cursor, px. 0 turns it off */
  magnet?: number;
  'aria-label'?: string;
  onPointerEnter?: () => void;
}

const MLink = motion.create(Link);

/** Transparent framed button with corner marks and a magnetic pull. `acid` only for the main action */
export function Button({
  children,
  to,
  href,
  onClick,
  variant = 'ghost',
  arrow = '→',
  disabled,
  type = 'button',
  className = '',
  magnet = 6,
  ...rest
}: Props) {
  const reduce = useReducedMotion();
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const x = useSpring(mx, { stiffness: 260, damping: 18, mass: 0.4 });
  const y = useSpring(my, { stiffness: 260, damping: 18, mass: 0.4 });
  const pull = magnet > 0 && !reduce && !disabled;

  const move = (e: MouseEvent<HTMLElement>) => {
    if (!pull) return;
    const r = e.currentTarget.getBoundingClientRect();
    mx.set(((e.clientX - r.left) / r.width - 0.5) * 2 * magnet);
    my.set(((e.clientY - r.top) / r.height - 0.5) * 2 * magnet);
  };
  const leave = () => {
    mx.set(0);
    my.set(0);
  };

  const inner = (
    <>
      <span>{children}</span>
      {arrow !== null && (
        <span className="qbtn-arrow" aria-hidden="true">
          {arrow}
        </span>
      )}
      <CornerMarks />
    </>
  );
  const common = {
    className: `qbtn ${className}`,
    'data-variant': variant,
    style: { x, y },
    onMouseMove: move,
    onMouseLeave: leave,
    ...rest,
  };

  if (to && !disabled)
    return (
      <MLink to={to} {...common}>
        {inner}
      </MLink>
    );
  if (href && !disabled) {
    const local = href.startsWith('#') || href.startsWith('/');
    return (
      <motion.a href={href} {...(local ? {} : { target: '_blank', rel: 'noopener noreferrer' })} {...common}>
        {inner}
      </motion.a>
    );
  }
  return (
    <motion.button type={type} onClick={onClick} disabled={disabled} {...common}>
      {inner}
    </motion.button>
  );
}
