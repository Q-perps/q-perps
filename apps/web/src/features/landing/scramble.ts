import { useEffect, useRef, useState } from 'react';

const HEX = '0123456789abcdef';

/** Text scramble: while `run` flips true, characters resolve left to right into `target` */
export function useScramble(target: string, run: boolean, ms = 1100): string {
  const [out, setOut] = useState(run ? target : '');
  const raf = useRef(0);
  useEffect(() => {
    if (!run) {
      setOut('');
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setOut(target);
      return;
    }
    const t0 = performance.now();
    const loop = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const n = Math.floor(k * target.length);
      let s = target.slice(0, n);
      for (let i = n; i < target.length; i++) s += HEX[(Math.random() * 16) | 0];
      setOut(s);
      if (k < 1) raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf.current);
  }, [target, run, ms]);
  return out;
}

export function randomHex(bytes: number): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
