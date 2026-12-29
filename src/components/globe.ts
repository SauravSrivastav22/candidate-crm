// Lazy chunk (CRM-3D): a slowly turning wireframe network globe on a 2D canvas. No libraries.
// Loaded only when the hero mounts and motion is allowed; stops on hidden tab / off-screen.
export type HeroState = 'running' | 'paused' | 'off';

type P3 = [number, number, number];

/** Points spread evenly over a unit sphere (Fibonacci lattice). */
export function spherePoints(n: number): P3[] {
  const pts: P3[] = [];
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const a = g * i;
    pts.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  return pts;
}

/** Pairs of points closer than `maxDist` (the "network" links). */
export function links(pts: P3[], maxDist: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) {
      const [a, b] = [pts[i], pts[j]];
      if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < maxDist) out.push([i, j]);
    }
  return out;
}

export function startGlobe(canvas: HTMLCanvasElement, onState: (s: HeroState) => void): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    onState('off');
    return () => {};
  }
  const pts = spherePoints(90);
  const edges = links(pts, 0.42);
  const orbiters = [0, 1, 2].map((k) => ({ phase: (k * Math.PI * 2) / 3, tilt: 0.5 + k * 0.35, speed: 0.00035 + k * 0.00012 }));
  let raf = 0;
  let visible = true;
  let t0 = performance.now();
  let angle = 0;

  const colors = () => {
    const cs = getComputedStyle(canvas);
    return { a: cs.getPropertyValue('--hero-a').trim() || '#22d3ee', b: cs.getPropertyValue('--hero-b').trim() || '#a78bfa' };
  };
  let col = colors();
  const onTheme = () => (col = colors());
  window.addEventListener('crm:theme', onTheme);

  const size = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w, h };
  };

  const draw = (now: number) => {
    const dt = Math.min(64, now - t0);
    t0 = now;
    angle += dt * 0.00018;
    const { w, h } = size();
    const R = Math.min(w, h) * 0.38;
    const cx = w / 2;
    const cy = h / 2;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const tilt = 0.38;
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const proj = pts.map(([x, y, z]) => {
      const x1 = x * cosA + z * sinA;
      const z1 = -x * sinA + z * cosA;
      const y2 = y * cosT - z1 * sinT;
      const z2 = y * sinT + z1 * cosT;
      const s = 2.6 / (2.6 + z2); // perspective
      return { x: cx + x1 * R * s, y: cy + y2 * R * s, z: z2, s };
    });
    ctx.clearRect(0, 0, w, h);
    // glow
    const g = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.35);
    g.addColorStop(0, hexA(col.b, 0.16));
    g.addColorStop(1, hexA(col.b, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.lineWidth = 1;
    for (const [i, j] of edges) {
      const a = proj[i];
      const b = proj[j];
      const depth = (2 - (a.z + b.z)) / 4; // 0 back .. 1 front
      ctx.strokeStyle = hexA(col.a, 0.08 + depth * 0.42);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (const p of proj) {
      const depth = (1 - p.z) / 2;
      ctx.fillStyle = hexA(depth > 0.5 ? col.a : col.b, 0.35 + depth * 0.65);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1 + depth * 1.8 * p.s, 0, Math.PI * 2);
      ctx.fill();
    }
    // candidates orbiting
    for (const o of orbiters) {
      const a = o.phase + now * o.speed;
      const x = Math.cos(a) * 1.28;
      const z = Math.sin(a) * 1.28;
      const y = Math.sin(a) * o.tilt * 0.6;
      const s = 2.6 / (2.6 + z * cosT);
      ctx.fillStyle = hexA(col.b, 0.95);
      ctx.shadowColor = col.b;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(cx + x * R * s, cy + y * R * s, 3.2 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  };

  const loop = (now: number) => {
    draw(now);
    raf = requestAnimationFrame(loop);
  };
  const run = () => {
    if (raf || document.hidden || !visible) return;
    t0 = performance.now();
    raf = requestAnimationFrame(loop);
    onState('running');
  };
  const pause = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    onState('paused');
  };
  const onVis = () => (document.hidden ? pause() : run());
  document.addEventListener('visibilitychange', onVis);
  const io =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((es) => {
          visible = es.some((e) => e.isIntersecting);
          if (visible) run();
          else pause();
        })
      : null;
  io?.observe(canvas);

  draw(performance.now());
  if (document.hidden) onState('paused');
  else run();

  return () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    io?.disconnect();
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('crm:theme', onTheme);
  };
}

/** "#rrggbb" + alpha -> rgba(); other colour strings pass through. */
export function hexA(hex: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round(a * 1000) / 1000})`;
}
