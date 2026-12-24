import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Writes dist/sw.js from src/sw.js with the list of built files and a version made from their contents. */
function serviceWorker(): Plugin {
  let out = "dist";
  return {
    name: "studio-service-worker",
    apply: "build",
    configResolved: (c) => { out = c.build.outDir; },
    closeBundle() {
      const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
      const all = files(out).filter((f) => !/sw\.js$|\.map$|OFL\.txt$/.test(f)).sort();
      const hash = createHash("sha256");
      for (const f of all) hash.update(f).update(readFileSync(f));
      const urls = all.map((f) => `/${relative(out, f)}`).map((u) => (u === "/index.html" ? "/" : u));
      const sw = readFileSync("src/sw.js", "utf8").replace("__VERSION__", hash.digest("hex").slice(0, 12)).replace("__FILES__", JSON.stringify(urls));
      writeFileSync(join(out, "sw.js"), sw);
    },
  };
}

export default defineConfig({ plugins: [react(), serviceWorker()], build: { target: "safari16.4" } });
