// The ONLY place that reads build-time config. Only the public URL + anon/publishable key are allowed.

export type DataMode = 'supabase' | 'mock';

export interface AppConfig {
  mode: DataMode;
  url: string;
  anonKey: string;
}

/** Returns a reason string if the key must not be used in a browser, else null. */
export function forbiddenKeyReason(key: string): string | null {
  const k = key.trim();
  if (!k) return 'missing key';
  if (k.startsWith('sb_secret_')) return 'a secret key (sb_secret_) was configured';
  if (k.startsWith('sb_publishable_')) return null;
  const parts = k.split('.');
  if (parts.length === 3) {
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
      if (json && json.role === 'anon') return null;
      return `a "${String(json?.role ?? 'unknown')}" key was configured; only the anon key is allowed`;
    } catch {
      return 'the key is not a valid anon key';
    }
  }
  return 'the key is not an anon or publishable key';
}

export function validUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'));
  } catch {
    return false;
  }
}

export class ConfigError extends Error {}

export function loadConfig(env: Record<string, string | undefined> = import.meta.env): AppConfig {
  // vite --mode mock (npm run dev:mock / build:mock) or VITE_DATA=mock: fake in-memory data.
  if (env.MODE === 'mock' || env.VITE_DATA === 'mock') return { mode: 'mock', url: '', anonKey: '' };
  const url = (env.VITE_SUPABASE_URL ?? '').trim();
  const anonKey = (env.VITE_SUPABASE_ANON_KEY ?? '').trim();
  if (!validUrl(url)) throw new ConfigError('Setup incomplete: the Supabase Project URL is missing or invalid.');
  const why = forbiddenKeyReason(anonKey);
  if (why) throw new ConfigError(`Refusing to start: ${why}.`);
  return { mode: 'supabase', url, anonKey };
}
