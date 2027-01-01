import { defineConfig } from "vite";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Bundle PDF.js version-matched decoders, fonts, CMaps and ICC profiles.
 * No CDN dependencies or copyrighted corpus files are bundled.
 */
const pdfjsAssets = {
  "pdfjs-wasm": "wasm",
  "pdfjs-standard-fonts": "standard_fonts",
  "pdfjs-cmaps": "cmaps",
  "pdfjs-iccs": "iccs",
};
const entries = new Map();
for (const [route, folder] of Object.entries(pdfjsAssets)) {
  const directory = resolve(import.meta.dirname, "node_modules/pdfjs-dist", folder);
  const files = readdirSync(directory).filter(name => /^[a-zA-Z0-9_.-]+$/.test(name)
    && !name.startsWith("."));
  if (!files.length) throw new Error("Missing pdfjs-dist assets: " + folder);
  for (const name of files) {
    entries.set(route + "/" + name, resolve(directory, name));
  }
}
for (const name of ["pdfjs-wasm/openjpeg.wasm", "pdfjs-wasm/jbig2.wasm"]) {
  if (!entries.has(name)) throw new Error("Missing PDF.js decoder: " + name);
}

function pdfjsResources() {
  let base = "/";
  return {
    name: "pdfjs-same-origin-resources",
    configResolved(config) { base = config.base; },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        let url;
        try { url = new URL(request.url, "http://localhost"); }
        catch { return next(); }
        if (!url.pathname.startsWith(base)) return next();
        const match = /^(pdfjs-[a-z-]+\/[a-zA-Z0-9_.-]+)$/.exec(url.pathname.slice(base.length));
        if (!match || !entries.has(match[1])) return next();
        const pathname = match[1];
        response.statusCode = 200;
        response.setHeader("Content-Type", pathname.endsWith(".wasm") ? "application/wasm"
          : pathname.endsWith(".js") ? "text/javascript; charset=utf-8"
          : pathname.endsWith(".icc") ? "application/vnd.iccprofile" : "application/octet-stream");
        response.setHeader("Cache-Control", "no-cache");
        response.end(readFileSync(entries.get(pathname)));
      });
    },
    generateBundle() {
      for (const [pathname, realPath] of entries) {
        this.emitFile({
          type: "asset", fileName: pathname, source: readFileSync(realPath),
        });
      }
    },
  };
}
export default defineConfig({
  base: "/pdf/",
  plugins: [pdfjsResources()],
  worker: { format: "es" },
  // The PDF.js worker is only imported dynamically from pdf-worker-bootstrap.mjs,
  // which Vite's startup dependency scan does not crawl. Without this, the dev
  // server discovers it when the first PDF opens, re-optimizes and force-reloads
  // the page, discarding that PDF (the nightly 128-page P2.5 scan test runs first).
  optimizeDeps: {
    // Same for what opening a book loads later (EPUB, MOBI, DjVu to PDF).
    include: ["pdfjs-dist/legacy/build/pdf.worker.min.mjs", "fflate", "pdf-lib", "@pdf-lib/fontkit"],
    // djvu-rs finds its WebAssembly next to itself (new URL(…, import.meta.url)),
    // which pre-bundling would break.
    exclude: ["djvu-rs"],
  },
  build: { target: "es2022" },
  esbuild: { legalComments: "eof" },
});
