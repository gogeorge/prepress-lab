import { createHash } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** The homepage is a page of its own, so installing the studio does not download it and changing it does not offer an update. */
const HOMEPAGE = /^\/(welcome\/|privacy\/|assets\/welcome-|share\.png|robots\.txt|sitemap\.xml)/;

/** Writes dist/sw.js from src/sw.js with the list of built files and a version made from their contents. */
function serviceWorker(): Plugin {
  let out = "dist";
  return {
    name: "studio-service-worker",
    apply: "build",
    configResolved: (c) => { out = c.build.outDir; },
    closeBundle() {
      const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
      const all = files(out).filter((f) => !/sw\.js$|\.map$|OFL\.txt$|LICENSE[^/]*$/.test(f) && !HOMEPAGE.test(`/${relative(out, f)}`)).sort();
      const hash = createHash("sha256");
      for (const f of all) hash.update(f).update(readFileSync(f));
      const urls = all.map((f) => `/${relative(out, f)}`).map((u) => (u === "/index.html" ? "/" : u));
      const sw = readFileSync("src/sw.js", "utf8").replace("__VERSION__", hash.digest("hex").slice(0, 12)).replace("__FILES__", JSON.stringify(urls));
      writeFileSync(join(out, "sw.js"), sw);
    },
  };
}

/** What pdf.js needs beside its code, served from /pdfjs/: fonts for PDFs that lack theirs, a CMYK profile and image decoders. */
function pdfjsFiles(): Plugin {
  const dirs = ["wasm", "iccs", "standard_fonts"].map((d) => join("node_modules/pdfjs-dist", d));
  // The studio runs no scripts from inside a PDF.
  const wanted = (f: string) => !/quickjs/i.test(f);
  let out = "dist";
  return {
    name: "studio-pdfjs-files",
    configResolved: (c) => { out = c.build.outDir; },
    configureServer(server) {
      server.middlewares.use("/pdfjs", (req, res, next) => {
        const name = decodeURIComponent((req.url ?? "").split("?")[0]!.slice(1));
        const file = /^[\w.-]+$/.test(name) ? dirs.map((d) => join(d, name)).find((f) => existsSync(f)) : undefined;
        if (!file) return next();
        res.setHeader("Content-Type", name.endsWith(".wasm") ? "application/wasm" : name.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        res.end(readFileSync(file));
      });
    },
    writeBundle() { for (const d of dirs) for (const f of readdirSync(d).filter(wanted)) cpSync(join(d, f), join(out, "pdfjs", f)); },
  };
}

export default defineConfig({ plugins: [react(), pdfjsFiles(), serviceWorker()], build: { target: "safari16.4", rolldownOptions: { input: { index: "index.html", welcome: "welcome/index.html", privacy: "privacy/index.html" } } } });
