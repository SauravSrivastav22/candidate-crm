// Visual effects (CRM-3D): theme (dark | light, remembered), pointer tilt on cards, pause when hidden.
// Visual only: nothing here touches data. The theme key holds just "dark" or "light".
export type Theme = 'dark' | 'light';
export const THEME_KEY = 'crm-theme';
export const THEME_EVENT = 'crm:theme';
const THEME_COLOR: Record<Theme, string> = { dark: '#070b1a', light: '#f3f5fb' };

/** The stored theme; anything else (or no storage) means the default, dark. */
export function storedTheme(store: Pick<Storage, 'getItem'> | null = safeStorage()): Theme {
  try {
    return store?.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

/** Put the theme on <html data-theme> and the browser bar colour. */
export function applyTheme(t: Theme) {
  const root = document.documentElement;
  root.dataset.theme = t;
  root.style.colorScheme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[t]);
}

export function setTheme(t: Theme) {
  applyTheme(t);
  try {
    safeStorage()?.setItem(THEME_KEY, t);
  } catch {
    /* private mode: the theme still applies for this visit */
  }
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: t }));
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Cards that tilt toward a fine pointer (mouse / pen). Never on touch, never under reduced motion. */
export const TILT_SELECTOR = '.stat, .job-card, .kcard, .login, .col, .tilt';
const MAX_DEG = 6;

/** -1..1 position of a point inside a box, as rotateX/rotateY degrees (rotateX up = negative y). */
export function tiltFor(x: number, y: number, box: { left: number; top: number; width: number; height: number }, max = MAX_DEG) {
  const nx = Math.max(-1, Math.min(1, ((x - box.left) / Math.max(1, box.width)) * 2 - 1));
  const ny = Math.max(-1, Math.min(1, ((y - box.top) / Math.max(1, box.height)) * 2 - 1));
  const round = (v: number) => Math.round(v * 100) / 100 || 0;
  return { rx: round(-ny * max), ry: round(nx * max) };
}

let started = false;

/** Call once before the first render. */
export function initFx() {
  applyTheme(storedTheme());
  if (started) return;
  started = true;

  // Pause every CSS animation while the tab is hidden (rAF users listen to visibilitychange themselves).
  const vis = () => document.documentElement.classList.toggle('fx-hidden', document.hidden);
  document.addEventListener('visibilitychange', vis);
  vis();

  const fine = typeof matchMedia === 'function' ? matchMedia('(hover: hover) and (pointer: fine)') : null;
  let el: HTMLElement | null = null;
  let frame = 0;
  let last: PointerEvent | null = null;
  const clear = (t: HTMLElement | null) => {
    if (!t) return;
    t.classList.remove('tilting');
    t.style.removeProperty('--rx');
    t.style.removeProperty('--ry');
  };
  const paint = () => {
    frame = 0;
    if (!last || !el) return;
    const { rx, ry } = tiltFor(last.clientX, last.clientY, el.getBoundingClientRect(), el.classList.contains('login') || el.classList.contains('col') ? 2 : MAX_DEG);
    el.style.setProperty('--rx', `${rx}deg`);
    el.style.setProperty('--ry', `${ry}deg`);
  };
  document.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch' || !fine?.matches || reducedMotion() || document.documentElement.classList.contains('dragging-any')) {
        if (el) (clear(el), (el = null));
        return;
      }
      const t = (e.target instanceof Element ? e.target.closest(TILT_SELECTOR) : null) as HTMLElement | null;
      // A tile inside a tilting column tilts on its own; the column stays flat while a card is hovered.
      if (t !== el) {
        clear(el);
        el = t;
        el?.classList.add('tilting');
      }
      last = e;
      if (el && !frame) frame = requestAnimationFrame(paint);
    },
    { passive: true },
  );
  // The pointer left the window (pointerleave does not fire on document itself) or the window lost focus.
  const reset = () => (clear(el), (el = null));
  document.documentElement.addEventListener('pointerleave', reset, { passive: true });
  window.addEventListener('blur', reset);
}
