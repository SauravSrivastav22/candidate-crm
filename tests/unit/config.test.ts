// LENS: build-time config guard. Only the anon / publishable key may reach the browser.
import { describe, expect, it } from 'vitest';
import { ConfigError, forbiddenKeyReason, loadConfig, validUrl } from '../../src/lib/config';

const b64u = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (payload: object) => `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u(payload)}.fake-signature-not-real`;
// fake secret keys are assembled at runtime so no key-shaped literal sits in the repo
const SK = (s: string) => 'sb_' + 'secret_' + s;
const URL_OK = 'https://abcdefghijklmnop.supabase.co';

describe('forbiddenKeyReason', () => {
  it('accepts an anon JWT', () => expect(forbiddenKeyReason(jwt({ role: 'anon', iss: 'supabase' }))).toBeNull());
  it('accepts a publishable key', () => expect(forbiddenKeyReason('sb_publishable_FAKEFAKEFAKE')).toBeNull());
  it('refuses a service_role JWT', () => expect(forbiddenKeyReason(jwt({ role: 'service_role' }))).toMatch(/service_role/));
  it('refuses an authenticated-role JWT', () => expect(forbiddenKeyReason(jwt({ role: 'authenticated' }))).not.toBeNull());
  it('refuses a JWT with no role', () => expect(forbiddenKeyReason(jwt({ iss: 'x' }))).not.toBeNull());
  it('refuses a secret key', () => expect(forbiddenKeyReason(SK('FAKEFAKEFAKE'))).toMatch(/secret/));
  it('refuses a secret key with spaces around it', () => expect(forbiddenKeyReason('  ' + SK('FAKE') + '  ')).not.toBeNull());
  it('refuses empty / garbage', () => {
    expect(forbiddenKeyReason('')).not.toBeNull();
    expect(forbiddenKeyReason('not-a-key')).not.toBeNull();
    expect(forbiddenKeyReason('a.b.c')).not.toBeNull();
  });
  it('never echoes the key back in the reason', () => {
    const k = jwt({ role: 'service_role', marker: 'ZZTOPSECRETZZ' });
    expect(forbiddenKeyReason(k) ?? '').not.toContain('ZZTOPSECRETZZ');
    expect(forbiddenKeyReason(SK('ZZTOPSECRETZZ')) ?? '').not.toContain('ZZTOPSECRETZZ');
  });
});

describe('validUrl', () => {
  it('https only (localhost http allowed)', () => {
    expect(validUrl(URL_OK)).toBe(true);
    expect(validUrl('http://abc.supabase.co')).toBe(false);
    expect(validUrl('http://127.0.0.1:54321')).toBe(true);
    expect(validUrl('javascript:alert(1)')).toBe(false);
    expect(validUrl('')).toBe(false);
  });
});

describe('loadConfig', () => {
  it('mock mode needs no key', () => expect(loadConfig({ MODE: 'mock' }).mode).toBe('mock'));
  it('supabase mode with anon key', () => {
    const c = loadConfig({ MODE: 'production', VITE_SUPABASE_URL: URL_OK, VITE_SUPABASE_ANON_KEY: jwt({ role: 'anon' }) });
    expect(c.mode).toBe('supabase');
  });
  it('refuses to start with a service_role key', () => {
    expect(() => loadConfig({ MODE: 'production', VITE_SUPABASE_URL: URL_OK, VITE_SUPABASE_ANON_KEY: jwt({ role: 'service_role' }) }))
      .toThrow(ConfigError);
  });
  it('refuses to start with sb_secret_', () => {
    expect(() => loadConfig({ MODE: 'production', VITE_SUPABASE_URL: URL_OK, VITE_SUPABASE_ANON_KEY: SK('FAKE') })).toThrow(ConfigError);
  });
  it('refuses a missing URL or key', () => {
    expect(() => loadConfig({ MODE: 'production' })).toThrow(ConfigError);
    expect(() => loadConfig({ MODE: 'production', VITE_SUPABASE_URL: URL_OK })).toThrow(ConfigError);
  });
  it('error messages carry no key text', () => {
    try {
      loadConfig({ MODE: 'production', VITE_SUPABASE_URL: URL_OK, VITE_SUPABASE_ANON_KEY: SK('ZZLEAKZZ') });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('ZZLEAKZZ');
    }
  });
});
