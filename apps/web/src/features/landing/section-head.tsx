import { motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { MonoLabel } from '../../components/index.js';

/** Numbered section head: `§n` rule, display title (blur-in), lede in the right columns */
export function SectionHead({
  no,
  label,
  title,
  lede,
}: {
  no: string;
  label: string;
  title: ReactNode;
  lede?: ReactNode;
}) {
  const reduce = useReducedMotion();
  return (
    <div className="sec-head">
      <div className="sec-no">
        <MonoLabel index={no}>{label}</MonoLabel>
      </div>
      <motion.h2
        className="h2"
        initial={reduce ? false : { opacity: 0, y: 24, filter: 'blur(6px)' }}
        whileInView={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        viewport={{ once: true, margin: '-15% 0px' }}
        transition={{ duration: 0.8, ease: [0.2, 0.7, 0.2, 1] }}
      >
        {title}
      </motion.h2>
      {lede && <p className="lede">{lede}</p>}
    </div>
  );
}
