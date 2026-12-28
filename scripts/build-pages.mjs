// Build the GitHub Pages bundle into dist/ for a gh-pages BRANCH deploy.
// Reads VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY from .env.production.local (gitignored, never committed).
// Fails if the bundle would hold anything but the public anon/publishable key. Never prints the key.
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = join(root, '.env.production.local');
const die = (msg) => { console.error(`build-pages: ${msg}`); process.exit(1); };

// 1. config present (values come from the file; process env may override, as Vite does)
if (!existsSync(envFile)) die('.env.production.local is missing. Copy .env.example to .env.production.local and fill in the two values.');
const env = {};
for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
  if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const url = process.env.VITE_SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? '';
const key = process.env.VITE_SUPABASE_ANON_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? '';
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)) die('VITE_SUPABASE_URL must look like https://<project-ref>.supabase.co');
if (!key || key.startsWith('your-')) die('VITE_SUPABASE_ANON_KEY is empty or still the placeholder.');
for (const k of Object.keys(env)) if (/SERVICE|SECRET/i.test(k)) die(`${k} must not be in .env.production.local (it would be public).`);

// 2. typecheck + build (vite.config.ts also refuses a service_role / secret key)
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit', env: { ...process.env, VITE_BASE: '/candidate-crm/' } });
run('npx tsc -p tsconfig.json');
run('npx vite build --mode production');

// 3. GitHub Pages: serve files as-is (no Jekyll)
const dist = join(root, 'dist');
writeFileSync(join(dist, '.nojekyll'), '');

// 4. scan the bundle: only an anon JWT / publishable key may appear; no source maps
const files = [];
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : files.push(p); } };
walk(dist);
let jwts = 0;
let configured = false;
for (const f of files) {
  if (f.endsWith('.map')) die(`source map found in dist: ${f}`);
  if (!/\.(js|html|css|json|txt)$/.test(f)) continue;
  const text = readFileSync(f, 'utf8');
  if (/sb_secret_[A-Za-z0-9_-]{8,}/.test(text)) die(`a SECRET key shape was found in ${f}`);
  for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{5,}\.(eyJ[A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+/g)) {
    let role = '';
    try { role = String(JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')).role ?? '(none)'); } catch { role = '(unreadable)'; }
    if (role !== 'anon') die(`a "${role}" JWT was found in ${f}`);
    jwts++;
  }
  if (text.includes(url.replace(/\/$/, ''))) configured = true;
}
if (!configured) die('the Supabase URL is not in the bundle; the build did not pick up .env.production.local');
console.log(`build-pages: OK - ${files.length} files in dist/, ${jwts} anon JWT(s), no secret keys, no source maps, .nojekyll added.`);
console.log('build-pages: next, publish dist/ to the gh-pages branch (Pages source = gh-pages, / root).');
