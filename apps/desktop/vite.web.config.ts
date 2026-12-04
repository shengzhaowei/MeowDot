import { cpSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const source = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const require = createRequire(import.meta.url);
const ooxmlAssets = dirname(require.resolve("@silurus/ooxml/docx"));
const pdfAssets = dirname(require.resolve("pdfjs-dist/package.json"));

const classicUi = process.env.PIBOT_WEB_UI === "classic";
const webRoot = classicUi ? source("src/web") : source("src/web-grok");

export default defineConfig({
  root: webRoot,
  define: {
    __PIBOT_COMMIT__: JSON.stringify("web"),
  },
  optimizeDeps: {
    exclude: ["@silurus/ooxml"],
  },
  plugins: [
    {
      name: "pibot-web-ooxml-assets",
      configureServer(server) {
        server.middlewares.use("/ooxml", (request, response, next) => {
          const path = request.url?.split("?")[0] ?? "";
          if (!/^\/(?:assets\/)?[a-zA-Z0-9_.-]+\.(?:mjs|js|wasm)$/.test(path)) return next();
          void readFile(join(ooxmlAssets, path.slice(1)))
            .then((data) => {
              response.setHeader(
                "Content-Type",
                path.endsWith(".wasm") ? "application/wasm" : "text/javascript",
              );
              response.end(data);
            })
            .catch(() => next());
        });
      },
      closeBundle() {
        cpSync(ooxmlAssets, source("out/web-client/ooxml"), {
          recursive: true,
          filter: (p) => !p.includes("/types"),
        });
      },
    },
    {
      name: "pibot-web-pdf-assets",
      configureServer(server) {
        server.middlewares.use("/pdf/assets", (request, response, next) => {
          const path = request.url?.split("?")[0] ?? "";
          if (!/^\/(?:cmaps|standard_fonts|wasm)\/[a-zA-Z0-9_.-]+$/.test(path)) return next();
          void readFile(join(pdfAssets, path.slice(1)))
            .then((data) => {
              response.setHeader(
                "Content-Type",
                path.endsWith(".js") ? "text/javascript" : "application/octet-stream",
              );
              response.end(data);
            })
            .catch(() => next());
        });
      },
      closeBundle() {
        for (const folder of ["cmaps", "standard_fonts", "wasm"]) {
          cpSync(join(pdfAssets, folder), source(`out/web-client/pdf/assets/${folder}`), {
            recursive: true,
          });
        }
      },
    },
  ],
  server: {
    port: 5173,
    proxy: {
      "/ws": { target: "ws://localhost:3100", ws: true },
      "/api": { target: "http://localhost:3100" },
    },
  },
  build: {
    outDir: source("out/web-client"),
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      input: {
        index: join(webRoot, "index.html"),
      },
      output: {
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/.test(id)) {
            return "vendor-react";
          }
          return undefined;
        },
      },
      treeshake: {
        moduleSideEffects(id) {
          // Pure contract/schema/i18n/client-core barrels have no DOM or global side effects;
          // letting Rollup drop unreferenced exports strips ~1.5 MB of unused Zod schemas & i18n tables.
          if (
            /[\\/]packages[\\/](?:protocol|protocol-base|i18n|client-core|[^\\/]+-contract)[\\/]/.test(
              id,
            ) ||
            /[\\/]zod[\\/]/.test(id)
          ) {
            return false;
          }
          return true;
        },
      },
    },
  },
});
