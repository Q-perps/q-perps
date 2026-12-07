import { animate } from 'motion/react';
import { useEffect } from 'react';

// Eased in-page anchors. A section can point its anchor at a better landing spot with
// <span data-anchor-for="id" />: §2 lands where the vault has already opened, not on the paper page it swallows.

const target = (id: string): number | null => {
  const el = document.querySelector<HTMLElement>(`[data-anchor-for="${id}"]`) ?? document.getElementById(id);
  if (!el) return null;
  return id === 'top' ? 0 : Math.max(0, el.getBoundingClientRect().top + window.scrollY);
};

export function useSmoothAnchors() {
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let anim: ReturnType<typeof animate> | null = null;
    const stop = () => {
      anim?.stop();
      anim = null;
    };

    const go = (id: string, instant = false) => {
      const to = target(id);
      if (to === null) return false;
      stop();
      const from = window.scrollY;
      const dist = Math.abs(to - from);
      if (reduce || instant || dist < 2) {
        window.scrollTo(0, to);
        return true;
      }
      // longer trips take longer, but never drag: 0.7 s to 1.6 s
      const duration = Math.min(1.6, 0.7 + dist / 6000);
      anim = animate(from, to, {
        duration,
        ease: [0.65, 0, 0.35, 1],
        onUpdate: (v) => window.scrollTo(0, v),
        onComplete: () => (anim = null),
      });
      return true;
    };

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href^="#"]');
      const id = a?.getAttribute('href')?.slice(1);
      if (!id || !go(id)) return;
      e.preventDefault();
      history.replaceState(null, '', `#${id}`);
    };

    // user input wins over a running scroll
    const cancel = () => stop();
    document.addEventListener('click', onClick);
    window.addEventListener('wheel', cancel, { passive: true });
    window.addEventListener('touchstart', cancel, { passive: true });
    window.addEventListener('keydown', cancel);

    // deep link: land on the same spot as a click would
    const initial = location.hash.slice(1);
    let t = 0;
    if (initial) t = window.setTimeout(() => go(initial, true), 60);

    return () => {
      clearTimeout(t);
      stop();
      document.removeEventListener('click', onClick);
      window.removeEventListener('wheel', cancel);
      window.removeEventListener('touchstart', cancel);
      window.removeEventListener('keydown', cancel);
    };
  }, []);
}
