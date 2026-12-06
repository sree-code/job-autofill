import { build } from "esbuild";
import { mkdirSync, copyFileSync } from "node:fs";
// Rust engine (prebuilt in engine/pkg by `npm run engine`): the service worker fetches the .wasm.
mkdirSync("dist/engine", { recursive: true });
copyFileSync("engine/pkg/applique_core_bg.wasm", "dist/engine/applique_core_bg.wasm");
// pdf.js (Apache-2.0) for reading uploaded resumes on the settings page.
mkdirSync("dist/pdf", { recursive: true });
for (const f of ["pdf.min.mjs", "pdf.worker.min.mjs"]) copyFileSync(`node_modules/pdfjs-dist/build/${f}`, `dist/pdf/${f}`);
copyFileSync("node_modules/pdfjs-dist/LICENSE", "dist/pdf/LICENSE");
// pdf-lib (MIT) for writing the tailored resume and cover letter PDFs.
copyFileSync("node_modules/pdf-lib/dist/pdf-lib.esm.min.js", "dist/pdf/pdf-lib.esm.min.js");
copyFileSync("node_modules/pdf-lib/LICENSE.md", "dist/pdf/LICENSE-pdf-lib.md");
// Service worker: bundles the Anthropic SDK + zod.
await build({ entryPoints: ["src/background.js"], bundle: true, format: "esm", platform: "browser", target: "chrome120", outfile: "dist/background.js", logLevel: "info" });
// Same AI session for local test pages (exposes globalThis.JafAI).
await build({ entryPoints: ["test/ai-dev-entry.js"], bundle: true, format: "iife", platform: "browser", target: "chrome120", outfile: "dist/ai-dev.js", logLevel: "info" });
// Single content bundle used for injecting into live pages during testing.
await build({ entryPoints: ["test/inject-entry.js"], bundle: true, format: "iife", minify: true, target: "chrome120", outfile: "dist/inject.js", logLevel: "info" });
// Test fixtures (React JSX, Angular JIT).
if (process.argv.includes("--fixtures")) {
  await build({ entryPoints: ["test/fixtures/react-app.jsx", "test/fixtures/angular-app.js"], bundle: true, format: "iife", target: "chrome120",
    outdir: "dist/fixtures", jsx: "automatic", define: { "process.env.NODE_ENV": '"development"' }, logLevel: "warning" });
}
