// The one Api instance the UI uses. Mock mode never loads the Supabase client at all.
import { ConfigError, loadConfig } from './config';
import type { Api } from './types';

export { ConfigError };

let instance: Promise<Api> | null = null;

/** Resolve the Api once. Throws ConfigError (user-safe message) if setup is incomplete or a forbidden key is set. */
export function getApi(): Promise<Api> {
  if (!instance) {
    instance = (async () => {
      // Static check first: in a production build this is a constant false, so Rollup drops the mock chunk entirely.
      if (import.meta.env.MODE === 'mock' || import.meta.env.VITE_DATA === 'mock') return (await import('./mockApi')).mockApi();
      const cfg = loadConfig();
      return (await import('./supabaseApi')).supabaseApi(cfg);
    })();
    instance.catch(() => { instance = null; });
  }
  return instance;
}
