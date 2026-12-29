import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// Build-time guard: refuse to bake a service_role / secret key into the public bundle.
function assertPublicKey(mode: string) {
  const env = loadEnv(mode, process.cwd(), "");
  const key = (env.VITE_SUPABASE_ANON_KEY ?? "").trim();
  if (!key) return;
  if (key.startsWith("sb_secret_")) throw new Error("VITE_SUPABASE_ANON_KEY is a SECRET key. Use the anon/publishable key.");
  const parts = key.split(".");
  if (parts.length === 3) {
    let role = "(unreadable)";
    try { role = String(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")).role ?? "(none)"); } catch { /* stays (unreadable) */ }
    if (role !== "anon") throw new Error(`VITE_SUPABASE_ANON_KEY has role "${role}". Use the anon key.`);
  }
  for (const k of Object.keys(env)) {
    if (k.startsWith("VITE_") && /SERVICE|SECRET/i.test(k)) throw new Error(`${k} must not be a VITE_ variable (it would be public).`);
  }
}

// GitHub Pages serves the site at https://<user>.github.io/candidate-crm/ ; routing is hash-based (#/...),
// so no 404 fallback is needed. Override with VITE_BASE=/ for another host.
export default defineConfig(({ mode }) => {
  assertPublicKey(mode);
  return {
    base: process.env.VITE_BASE ?? "/candidate-crm/",
    plugins: [react()],
    server: { host: "127.0.0.1", port: 5290, strictPort: true },
    preview: { host: "127.0.0.1" },
    build: { outDir: "dist", emptyOutDir: true, sourcemap: false },
    test: {
      include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.test.tsx"],
      environment: "node",
      // the Edge Function (Deno) imports npm:@supabase/supabase-js@2; tests use the installed package
      alias: { "npm:@supabase/supabase-js@2": "@supabase/supabase-js" },
    },
  };
});