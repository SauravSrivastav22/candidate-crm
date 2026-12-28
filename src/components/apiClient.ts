// UI-side handle on the lazily-built Api (lib/api.ts getApi). Every async method waits for the instance;
// onAuthChange subscribes once the instance is ready and still returns a synchronous unsubscribe.
import { getApi } from '../lib/api';
import type { Api } from '../lib/types';

export function onAuthChange(cb: (signedIn: boolean) => void): () => void {
  let off: (() => void) | null = null;
  let stopped = false;
  getApi().then(
    (a) => {
      if (!stopped) off = a.onAuthChange(cb);
    },
    () => undefined, // a ConfigError surfaces through session() instead
  );
  return () => {
    stopped = true;
    off?.();
  };
}

export const api: Api = new Proxy({} as Api, {
  get(_t, key: string | symbol) {
    // Not a thenable: awaiting / Promise.resolve(api) must not call getApi().then(...).
    if (typeof key !== 'string' || key === 'then') return undefined;
    if (key === 'onAuthChange') return onAuthChange;
    return async (...args: unknown[]) => {
      const a = await getApi();
      const fn = (a as unknown as Record<string, (...x: unknown[]) => unknown>)[key];
      if (typeof fn !== 'function') throw new Error(`api.${key} is not available`);
      return fn.apply(a, args);
    };
  },
});
