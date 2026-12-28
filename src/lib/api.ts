// The one Api instance the UI uses. Mock mode never loads the Supabase client at all.
import { ConfigError, loadConfig } from './config';
import type { Api } from './types';

export { ConfigError };

let instance: Promise<Api> | null = null;

/** Resolve the Api once. Throws ConfigError (user-safe message) if setup is incomplete or a forbidden key is set. */
export function getApi(): Promise<Api> {
  if (!instance) {
    instance = (async () => {
      const cfg = loadConfig();
      if (cfg.mode === 'mock') return (await import('./mockApi')).mockApi();
      return (await import('./supabaseApi')).supabaseApi(cfg);
    })();
    instance.catch(() => { instance = null; });
  }
  return instance;
}
