import { MULTI_ASSET } from '../flags.js';
import { motion, useMotionValue, useReducedMotion, useScroll, useSpring, useTransform } from 'motion/react';
import { useRef, type PointerEvent } from 'react';
import { Button, MonoLabel } from '../../components/index.js';
import { HACKATHON, P } from './config.js';
import { HashRender } from './hash-render.js';
import { PriceCard } from './price-card.js';

export function Hero() {
  const ref = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] });
  // three planes: circuit (slow), copy (medium), statue and sheet (fast)
  const yField = useTransform(scrollYProgress, [0, 1], ['0%', reduce ? '0%' : '12%']);
  const yCopy = useTransform(scrollYProgress, [0, 1], ['0%', reduce ? '0%' : '-18%']);
  const yStatue = useTransform(scrollYProgress, [0, 1], ['0%', reduce ? '0%' : '-22%']);
  const ySheet = useTransform(scrollYProgress, [0, 1], ['0%', reduce ? '0%' : '-30%']);
  // cursor parallax for the statue: springs keep it heavy, like stone
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const sx = useSpring(useTransform(mx, [-1, 1], reduce ? [0, 0] : [-26, 26]), { stiffness: 60, damping: 18 });
  const sr = useSpring(useTransform(my, [-1, 1], reduce ? [0, 0] : [-1.5, 1.5]), { stiffness: 60, damping: 18 });
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    mx.set(((e.clientX - r.left) / r.width) * 2 - 1);
    my.set(((e.clientY - r.top) / r.height) * 2 - 1);
  };

  return (
    <section
      ref={ref}
      id="top"
      className="hero vault"
      data-tone="vault"
      onPointerMove={onMove}
      onPointerLeave={() => {
        mx.set(0);
        my.set(0);
      }}
    >
      {/* back plane: rendered circuit board, slow */}
      <motion.div className="hero-circuit" style={{ y: yField }} aria-hidden="true" />
      {/* front plane: the emblem written in SHA-256 chain links, follows the cursor and breathes */}
      <motion.div className="hero-statue" style={{ y: yStatue, x: sx, rotate: sr }} aria-hidden="true">
        <motion.div
          className="statue-in"
          initial={reduce ? false : { opacity: 0, scale: 1.04, filter: 'blur(10px)' }}
          animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
          transition={{ duration: 1.4, delay: 1.0, ease: [0.2, 0.7, 0.2, 1] }}
        >
          <HashRender src="/brand/emblem-field.webp" className="statue-field" />
        </motion.div>
      </motion.div>

      <div className="wrap hero-in">
        <div className="hero-meta">
          <MonoLabel index="QP/26.12">Post-quantum perpetuals on Solana</MonoLabel>
          <MonoLabel>{HACKATHON}</MonoLabel>
        </div>

        <motion.div className="hero-copy" style={{ y: yCopy }}>
          <motion.h1
            className="hero-title"
            initial={reduce ? false : { opacity: 0, y: 30, filter: 'blur(8px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            transition={{ duration: 1, delay: 1.2, ease: [0.2, 0.7, 0.2, 1] }}
          >
            No keys
            <br />
            <em>to break</em>
          </motion.h1>
          <motion.div
            className="abstract"
            initial={reduce ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 1.45 }}
          >
            <MonoLabel index="Abstract">
              {MULTI_ASSET ? 'SOL · BTC · ETH perps' : 'SOL-USD perps'} · up to {P.leverage}x · Pyth price
            </MonoLabel>
            <p>
              Trade {MULTI_ASSET ? 'SOL, BTC and ETH' : 'SOL'} perps from a vault with no private key. Funds leave only
              with a one-time signature a quantum computer cannot forge
            </p>
          </motion.div>
          <motion.div
            className="hero-actions"
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, delay: 1.7 }}
          >
            <Button href="#protocol" arrow="↓">
              Read the withdrawal protocol
            </Button>
          </motion.div>
        </motion.div>

        <motion.div
          className="hero-card"
          initial={reduce ? false : { opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.9, delay: 1.55, ease: [0.2, 0.7, 0.2, 1] }}
        >
          <PriceCard />
        </motion.div>

        <a href="#risk" className="mono-label scroll-cue">
          Scroll <span>↓</span>
        </a>
      </div>

      {/* white spine: one solid wordmark turned on its side, sized to run the full height of the sheet */}
      <motion.div
        className="hero-sheet"
        style={{ y: ySheet }}
        initial={reduce ? false : { x: '100%' }}
        animate={{ x: '0%' }}
        transition={{ duration: 1.1, delay: 0.9, ease: [0.7, 0, 0.2, 1] }}
        aria-hidden="true"
      >
        <div className="sheet-rot">
          <p className="sheet-solid">Q-Perps</p>
        </div>
      </motion.div>
    </section>
  );
}
