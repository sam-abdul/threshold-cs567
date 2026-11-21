// Copies the Pyodide runtime from node_modules into public/pyodide so the app
// runs Python fully offline (no CDN needed during study sessions).
import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const src = join("node_modules", "pyodide");
const dest = join("public", "pyodide");
if (!existsSync(src)) {
  console.warn("[copy-pyodide] pyodide not installed yet; skipping");
  process.exit(0);
}
mkdirSync(dest, { recursive: true });
for (const f of readdirSync(src)) {
  if (/\.(js|mjs|wasm|zip|json)$/.test(f) && f !== "package.json") {
    cpSync(join(src, f), join(dest, f));
  }
}
console.log("[copy-pyodide] copied runtime to public/pyodide");
