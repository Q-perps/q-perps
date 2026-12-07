import { useEffect, useRef } from 'react';

// The hero emblem rebuilt from real SHA-256 chain links (row r = sha256^r("q-perps")): every cell is a hex
// character whose brightness is the render under it. The cursor "rehashes" what it crosses: cells step to the next
// link of their chain, glow in the accent and get pushed aside, then settle back. A slow scan line walks the
// figure like a verifier. Static on reduced motion.

const enc = new TextEncoder();
async function chainRows(n: number): Promise<string[]> {
  const rows: string[] = [];
  let cur: Uint8Array<ArrayBuffer> = enc.encode('q-perps');
  for (let i = 0; i < n; i++) {
    cur = new Uint8Array(await crypto.subtle.digest('SHA-256', cur));
    rows.push(Array.from(cur, (b) => b.toString(16).padStart(2, '0')).join(''));
  }
  return rows;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

const MARBLE = '236,228,216';
const ACID = '121,227,106';

export function HashRender({ src, className = '' }: { src: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rows: string[] = [];
    let img: HTMLImageElement | null = null;
    let cols = 0;
    let lines = 0;
    let cw = 0;
    let ch = 0;
    let fs = 0;
    let dpr = 1;
    let heat = new Float32Array(0);
    let step = new Uint8Array(0);
    let lum = new Float32Array(0);
    let accent = new Uint8Array(0);
    let base: HTMLCanvasElement | null = null;
    let raf = 0;
    let visible = true;
    let disposed = false;
    const mouse = { x: -1e4, y: -1e4, on: false };

    const charAt = (c: number, r: number, s: number) => {
      const row = rows[(r + s) % rows.length] ?? '';
      return row[(c * 7 + r * 3) % row.length] ?? '0';
    };

    const layout = () => {
      if (!img) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      // finer grid on big screens so the figure keeps its detail up to 4K
      fs = Math.max(7, Math.min(14, rect.height / 92));
      cw = fs * 0.62;
      ch = fs * 1.12;
      cols = Math.ceil(rect.width / cw);
      lines = Math.ceil(rect.height / ch);
      heat = new Float32Array(cols * lines);
      step = new Uint8Array(cols * lines);
      lum = new Float32Array(cols * lines);
      accent = new Uint8Array(cols * lines);

      // sample the render: object-fit contain into the box, one pixel per cell
      const sample = document.createElement('canvas');
      sample.width = cols;
      sample.height = lines;
      const s = sample.getContext('2d', { willReadFrequently: true });
      if (!s) return;
      const scale = Math.min(rect.width / img.naturalWidth, rect.height / img.naturalHeight);
      const w = (img.naturalWidth * scale) / cw;
      const h = (img.naturalHeight * scale) / ch;
      s.drawImage(img, (cols - w) / 2, lines - h, w, h);
      const px = s.getImageData(0, 0, cols, lines).data;
      for (let i = 0; i < cols * lines; i++) {
        const l = (0.299 * (px[i * 4] ?? 0) + 0.587 * (px[i * 4 + 1] ?? 0) + 0.114 * (px[i * 4 + 2] ?? 0)) / 255;
        lum[i] = Math.pow(Math.max(0, (l - 0.07) / 0.93), 1.15) * ((px[i * 4 + 3] ?? 255) / 255);
        // green pixels of the source (the emblem's circuit half) are drawn in the accent
        const rr = px[i * 4] ?? 0;
        const gg = px[i * 4 + 1] ?? 0;
        accent[i] = gg > rr * 1.35 ? 1 : 0;
      }

      base = document.createElement('canvas');
      base.width = canvas.width;
      base.height = canvas.height;
      const b = base.getContext('2d');
      if (!b) return;
      b.scale(dpr, dpr);
      b.font = `${fs}px "Fragment Mono", ui-monospace, monospace`;
      b.textBaseline = 'top';
      for (let r = 0; r < lines; r++)
        for (let c = 0; c < cols; c++) {
          const v = lum[r * cols + c] ?? 0;
          if (v < 0.05) continue;
          b.fillStyle = `rgba(${accent[r * cols + c] ? ACID : MARBLE},${Math.min(0.85, 0.06 + v * 0.8).toFixed(3)})`;
          b.fillText(charAt(c, r, 0), c * cw, r * ch);
        }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.font = b.font;
      ctx.textBaseline = 'top';
      draw();
    };

    const draw = () => {
      if (!base) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(base, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (let i = 0; i < heat.length; i++) {
        const h = heat[i] ?? 0;
        if (h < 0.03) continue;
        const v = lum[i] ?? 0;
        if (v < 0.05) continue;
        const r = (i / cols) | 0;
        const c = i - r * cols;
        const x = c * cw;
        const y = r * ch;
        ctx.clearRect(x, y, cw, ch);
        // pushed away from the cursor while hot
        let dx = 0;
        let dy = 0;
        if (mouse.on) {
          const ax = x - mouse.x;
          const ay = y - mouse.y;
          const d = Math.hypot(ax, ay) || 1;
          dx = (ax / d) * h * cw * 1.6;
          dy = (ay / d) * h * ch * 1.6;
        }
        // never dimmer than the resting glyph: heat only adds light on top of it
        const rest = Math.min(0.85, 0.06 + v * 0.8);
        ctx.fillStyle = `rgba(${ACID},${Math.min(1, rest + h * 0.6).toFixed(3)})`;
        ctx.fillText(charAt(c, r, step[i] ?? 0), x + dx, y + dy);
      }
    };

    let t0 = performance.now();
    const tick = (t: number) => {
      raf = 0;
      if (disposed || !visible) return;
      const dt = Math.min(64, t - t0);
      t0 = t;
      const decay = Math.exp(-dt / 650);
      for (let i = 0; i < heat.length; i++) if ((heat[i] ?? 0) > 0) heat[i] = (heat[i] ?? 0) * decay;
      // scan line: a verifier walking down the figure
      const row = Math.floor(t / 70) % (lines + 30);
      if (row < lines)
        for (let c = 0; c < cols; c++) {
          const i = row * cols + c;
          if ((lum[i] ?? 0) > 0.35 && Math.random() < 0.25) {
            heat[i] = Math.max(heat[i] ?? 0, 0.3);
            step[i] = ((step[i] ?? 0) + 1) % 64;
          }
        }
      if (mouse.on) {
        const rad = Math.max(80, cw * 14);
        const c0 = Math.max(0, Math.floor((mouse.x - rad) / cw));
        const c1 = Math.min(cols - 1, Math.ceil((mouse.x + rad) / cw));
        const r0 = Math.max(0, Math.floor((mouse.y - rad) / ch));
        const r1 = Math.min(lines - 1, Math.ceil((mouse.y + rad) / ch));
        for (let r = r0; r <= r1; r++)
          for (let c = c0; c <= c1; c++) {
            const d = Math.hypot(c * cw - mouse.x, r * ch - mouse.y) / rad;
            if (d > 1) continue;
            const i = r * cols + c;
            const k = (1 - d) * 0.95;
            if (k > (heat[i] ?? 0)) {
              if (Math.random() < 0.35) step[i] = ((step[i] ?? 0) + 1) % 64;
              heat[i] = k;
            }
          }
      }
      draw();
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      if (!reduce && !raf && visible) raf = requestAnimationFrame(tick);
    };

    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      mouse.x = e.clientX - r.left;
      mouse.y = e.clientY - r.top;
      mouse.on = mouse.x >= -80 && mouse.y >= -80 && mouse.x <= r.width + 80 && mouse.y <= r.height + 80;
    };
    const onLeave = () => {
      mouse.on = false;
    };
    const io = new IntersectionObserver(([e]) => {
      visible = !!e?.isIntersecting;
      if (visible) {
        t0 = performance.now();
        start();
      }
    });
    io.observe(canvas);
    let rz = 0;
    const onResize = () => {
      clearTimeout(rz);
      rz = window.setTimeout(layout, 150);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);

    void Promise.all([chainRows(64), loadImage(src), document.fonts?.ready]).then(([r, i]) => {
      if (disposed) return;
      rows = r;
      img = i;
      layout();
      start();
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      clearTimeout(rz);
      io.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
    };
  }, [src]);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
