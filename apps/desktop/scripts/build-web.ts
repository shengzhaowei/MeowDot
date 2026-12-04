import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import { normalizePath, build as viteBuild } from "vite";
import { STANDARD_LIBRARIES } from "../../../packages/execution/src/semantic/libraries.ts";
import { copyMinimalBuiltin } from "../../../tools/dev/builtin-minimal.ts";
import { isThirdPartyRuntimeDependency } from "./package/third-party-dependencies.ts";

const desktopRoot = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const pkg = JSON.parse(readFileSync(join(desktopRoot, "package.json"), "utf8")) as {
  dependencies: Record<string, string>;
};
const externalDeps = Object.keys(pkg.dependencies).filter(
  (name) => !name.startsWith("@pibot/") && isThirdPartyRuntimeDependency(name),
);

async function buildServer() {
  const outDir = join(desktopRoot, "out/web-server");
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  await esbuild({
    entryPoints: [join(desktopRoot, "src/web/server.ts")],
    outfile: join(outDir, "index.js"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    sourcemap: true,
    banner: {
      js: [
        "import __cjs_mod__ from 'node:module';",
        "const require = __cjs_mod__.createRequire(import.meta.url);",
      ].join("\n"),
    },
    define: {
      __PIBOT_DEV_BUILD__: "false",
      __PIBOT_DEVTOOLS_BUILD__: "false",
      __PIBOT_COMMIT__: JSON.stringify("web"),
    },
    external: [...externalDeps, "electron"],
  });

  // Bundle zero-dependency Feishu (飞书) stdio MCP server alongside index.js
  await esbuild({
    entryPoints: [join(desktopRoot, "src/web/feishu-mcp.ts")],
    outfile: join(outDir, "feishu-mcp.js"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
  });

  // Bundle auto-refreshing Google NotebookLM stdio->HTTP MCP bridge alongside index.js
  await esbuild({
    entryPoints: [join(desktopRoot, "src/web/google-notebook-mcp.ts")],
    outfile: join(outDir, "google-notebook-mcp.js"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
  });

  // Bundle Muse Media Studio (muse-image / muse-video) stdio MCP bridge alongside index.js
  await esbuild({
    entryPoints: [join(desktopRoot, "src/web/muse-media-mcp.ts")],
    outfile: join(outDir, "muse-media-mcp.js"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
  });

  await esbuild({
    entryPoints: [join(desktopRoot, "src/web/douyin-cloud-mcp.ts")],
    outfile: join(outDir, "douyin-cloud-mcp.js"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
  });

  writeFileSync(join(outDir, "package.json"), '{ "type": "module" }\n');

  // Copy migrations (storage resolves ../migrations/ relative to out/web-server/index.js)
  const migrationsOut = join(desktopRoot, "out/migrations");
  rmSync(migrationsOut, { recursive: true, force: true });
  cpSync(join(repoRoot, "packages/storage/migrations"), migrationsOut, { recursive: true });

  // Copy builtin roles/templates/skills (teams resolves ../builtin/)
  copyMinimalBuiltin(join(repoRoot, "packages/teams/builtin"), join(desktopRoot, "out/builtin"));

  // Copy declarative plugins
  const pluginsOut = join(desktopRoot, "out/plugins");
  const pluginsSrc = join(repoRoot, "apps/plugins");
  rmSync(pluginsOut, { recursive: true, force: true });
  cpSync(pluginsSrc, pluginsOut, {
    recursive: true,
    filter(p) {
      const relative = normalizePath(p.slice(pluginsSrc.length)).replace(/^\//, "");
      if (!relative) return true;
      const parts = relative.split("/");
      if (parts[0] === "gmail") return false;
      if (parts.length === 1) return true;
      return (
        parts[1] === "meow.json" ||
        parts[1] === "pibot.json" ||
        parts[1] === ".mcp.json" ||
        parts[1] === ".claude-plugin" ||
        parts[1] === "skills"
      );
    },
  });

  // Copy TypeScript standard library for semantic code tools
  const tsLibDir = join(
    dirname(
      createRequire(join(repoRoot, "packages/execution/package.json")).resolve(
        "typescript-runtime/package.json",
      ),
    ),
    "lib",
  );
  const tsLibOut = join(outDir, "typescript-lib");
  mkdirSync(tsLibOut, { recursive: true });
  for (const name of Object.keys(STANDARD_LIBRARIES)) {
    cpSync(join(tsLibDir, name), join(tsLibOut, `${name}.txt`));
  }

  // Copy policy WASM parsers (web-tree-sitter + tree-sitter-bash) and ripgrep into out/
  const policyRequire = createRequire(join(repoRoot, "packages/policy/package.json"));
  const wasmOut = join(desktopRoot, "out/wasm");
  mkdirSync(wasmOut, { recursive: true });
  cpSync(
    policyRequire.resolve("web-tree-sitter/web-tree-sitter.wasm"),
    join(wasmOut, "web-tree-sitter.wasm"),
  );
  cpSync(
    policyRequire.resolve("tree-sitter-bash/tree-sitter-bash.wasm"),
    join(wasmOut, "tree-sitter-bash.wasm"),
  );

  try {
    const execRequire = createRequire(join(repoRoot, "packages/execution/package.json"));
    const rgRequire = createRequire(execRequire.resolve("@vscode/ripgrep"));
    const rgBinName = process.platform === "win32" ? "rg.exe" : "rg";
    const cpu = process.arch === "arm" ? "arm" : process.arch;
    const rgSource = rgRequire.resolve(
      `@vscode/ripgrep-${process.platform}-${cpu}/bin/${rgBinName}`,
    );
    const binOut = join(desktopRoot, "out/bin");
    mkdirSync(binOut, { recursive: true });
    cpSync(rgSource, join(binOut, rgBinName));
  } catch {
    // Optional ripgrep binary for non-standard archs
  }
}

async function main() {
  const serverOnly = process.argv.includes("--server-only");
  if (!serverOnly) {
    console.log("[meowDot Web] 1/2 正在构建 meowDot Web 前端...");
    await viteBuild({ configFile: join(desktopRoot, "vite.web.config.ts") });
  }
  console.log("[meowDot Web] 2/2 正在打包纯 Node Web Brain 服务端...");
  await buildServer();
  console.log("[meowDot Web] 构建完成！运行 `pnpm web:start` 启动。");
}

main().catch((err) => {
  console.error("[meowDot Web] 构建失败:", err);
  process.exit(1);
});
