import { motion, useScroll } from 'motion/react';
import { useEffect, useState } from 'react';
import { Button, MonoLabel, XLink } from '../../components/index.js';
import { preloaders } from '../../app/routes.js';
import { NAV, TWITTER_URL } from './config.js';
import { Emblem } from './emblem.js';

/** Fixed preprint strip: switches paper/vault tone with the section under it, marks the active §, shows progress */
export function Strip() {
  const [tone, setTone] = useState<'paper' | 'vault'>('paper');
  const [active, setActive] = useState('');
  const [top, setTop] = useState(true);
  const { scrollYProgress } = useScroll();

  useEffect(() => {
    let raf = 0;
    const read = () => {
      raf = 0;
      const y = 30;
      setTop(window.scrollY < 8);
      for (const el of document.querySelectorAll<HTMLElement>('main [data-tone], footer[data-tone]')) {
        const r = el.getBoundingClientRect();
        if (r.top <= y && r.bottom > y) {
          setTone(el.dataset.tone === 'vault' ? 'vault' : 'paper');
          break;
        }
      }
      let cur = '';
      for (const n of NAV) {
        const el = document.getElementById(n.id);
        if (el && el.getBoundingClientRect().top < window.innerHeight * 0.4) cur = n.id;
      }
      setActive(cur);
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', on);
      window.removeEventListener('resize', on);
    };
  }, []);

  return (
    <header className="strip" data-tone={tone} data-top={top}>
      <div className="wrap strip-in">
        <a href="#top" className="strip-brand" aria-label="Q-Perps, back to top">
          <Emblem />
          <MonoLabel>Q-Perps</MonoLabel>
        </a>
        <nav className="strip-nav" aria-label="Sections">
          {NAV.map((n) => (
            <a key={n.id} href={`#${n.id}`} className="mono-label" data-active={active === n.id}>
              <i>{n.no}</i>
              {n.label}
            </a>
          ))}
        </nav>
        <div className="strip-end">
          <XLink url={TWITTER_URL} />
          <Button
            to="/trade"
            variant={tone === 'vault' ? 'acid' : 'ink'}
            onPointerEnter={() => void preloaders['/trade']?.()}
          >
            Launch terminal
          </Button>
        </div>
      </div>
      <motion.div className="progress" style={{ scaleX: scrollYProgress }} aria-hidden="true" />
    </header>
  );
}
