// The 3D hero (CRM-3D). The drawing code is a lazy chunk (./globe), fetched after first paint and never
// under prefers-reduced-motion: then this shows a still CSS orb and data-state="off".
import { useEffect, useRef, useState } from 'react';
import { reducedMotion } from './fx';
import type { HeroState } from './globe';

export function Hero3D({ className = '' }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<HeroState>(() => (reducedMotion() ? 'off' : 'paused'));

  useEffect(() => {
    if (reducedMotion()) {
      setState('off');
      return;
    }
    let stop: (() => void) | null = null;
    let live = true;
    const go = () =>
      import('./globe').then(
        (m) => {
          if (live && ref.current) stop = m.startGlobe(ref.current, (s) => live && setState(s));
        },
        () => live && setState('off'),
      );
    // Off the critical path: after the page has painted and the browser is idle.
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const id = w.requestIdleCallback ? w.requestIdleCallback(() => void go(), { timeout: 1200 }) : window.setTimeout(() => void go(), 300);
    return () => {
      live = false;
      if (w.cancelIdleCallback) w.cancelIdleCallback(id);
      else window.clearTimeout(id);
      stop?.();
    };
  }, []);

  return (
    <div className={'hero3d ' + className} data-state={state} aria-hidden="true">
      <canvas ref={ref} data-testid="hero-3d" data-state={state} />
    </div>
  );
}
