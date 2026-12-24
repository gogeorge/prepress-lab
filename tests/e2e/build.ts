import { execFileSync } from "node:child_process";

/** One build for every suite, pointed at the mock 4caster in servers.ts. */
export default function setup() {
  execFileSync("npx", ["vite", "build", "--outDir", "node_modules/.e2e", "--logLevel", "error"], {
    env: { ...process.env, NODE_ENV: "production", VITE_SUPABASE_URL: "http://localhost:4181", VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" }, stdio: "inherit",
  });
}
