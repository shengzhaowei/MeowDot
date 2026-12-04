import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync, constants as zlibConstants } from "node:zlib";
import { startBrain } from "@pibot/brain-app";
import type { Port } from "@pibot/protocol";
import { WebSocket, WebSocketServer } from "ws";
import {
  type DouyinCloudEnvName,
  getDouyinCloudCliStatus,
  loginDouyinCloud,
  logoutDouyinCloud,
  switchDouyinCloudEnv,
} from "./douyin-cloud-cli.ts";
import {
  getLarkCliStatus,
  getLarkSession,
  startLarkAppInit,
  startLarkUserLogin,
} from "./feishu-cli.ts";
import {
  clearGoogleNotebookAuth,
  detectGcloudAdc,
  GOOGLE_NOTEBOOK_MCP_URL,
  getGoogleNotebookSession,
  handleGoogleNotebookOAuthCallback,
  loadGoogleNotebookAuth,
  mintGcloudAdcToken,
  startGoogleNotebookOAuth,
  testGoogleNotebookToken,
} from "./google-notebook.ts";
import { generateMuseMedia, getMediaDir } from "./muse-media.ts";
import { handleMuseProxyRequest } from "./muse-tool-bridge.ts";
import { createWebBrainHost } from "./web-host.ts";
import { decodeWire, encodeWire } from "./wire.ts";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json",
};

interface PendingRoute {
  clientId: string;
  originalId: string | number | null;
}

interface PendingHostPrompt {
  resolve: (value: string | null) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Multiplexes N browser WebSocket clients onto a single PiBot Brain `Port`.
 * - Isolates RPC request IDs per browser tab so multiple tabs / refreshes never collide.
 * - Broadcasts brain events to all connected browser tabs.
 * - Routes responses and stream frames back to the exact requesting browser tab.
 */
class WebBrainPortMux {
  private readonly messageListeners = new Set<(message: unknown) => void>();
  private readonly cancelListeners = new Set<(id: string) => void>();
  private readonly clients = new Map<string, WebSocket>();
  private readonly routes = new Map<string, PendingRoute>();
  private readonly internalPending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (err: unknown) => void }
  >();
  private readonly hostPrompts = new Map<string, PendingHostPrompt>();
  private lastActiveClientId: string | null = null;

  readonly port: Port = {
    post: (message) => {
      this.handleFromBrain(message);
    },
    onMessage: (listener) => {
      this.messageListeners.add(listener);
      return () => {
        this.messageListeners.delete(listener);
      };
    },
    onRequestCancel: (listener) => {
      this.cancelListeners.add(listener);
      return () => {
        this.cancelListeners.delete(listener);
      };
    },
    sendStream: (streamMsg) => {
      const route = this.routes.get(streamMsg.id);
      if (!route) return;
      const ws = this.clients.get(route.clientId);
      if (ws && ws.readyState === WebSocket.OPEN && typeof route.originalId === "string") {
        ws.send(
          encodeWire({
            ...streamMsg,
            id: route.originalId,
          }),
        );
      }
    },
  };

  get clientCount(): number {
    return this.clients.size;
  }

  /** Local internal RPC call from server bootstrap (e.g. skip onboarding on first boot). */
  callInternal(method: string, params?: unknown): Promise<unknown> {
    const id = `srv:${randomUUID()}`;
    return new Promise((resolve, reject) => {
      this.internalPending.set(id, { resolve, reject });
      const msg = {
        jsonrpc: "2.0",
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      };
      queueMicrotask(() => {
        for (const listener of this.messageListeners) listener(msg);
      });
    });
  }

  attachClient(ws: WebSocket): void {
    const clientId = randomUUID();
    this.clients.set(clientId, ws);
    this.lastActiveClientId = clientId;

    ws.on("message", (raw) => {
      this.lastActiveClientId = clientId;
      let decoded: unknown;
      try {
        decoded = decodeWire(String(raw));
      } catch {
        return;
      }
      if (!decoded || typeof decoded !== "object") return;
      const msg = decoded as Record<string, unknown>;

      // Web host side-channel reply (e.g., folder picker prompt response)
      if (msg.__pibot_web_reply__ === true && typeof msg.requestId === "string") {
        const pending = this.hostPrompts.get(msg.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          this.hostPrompts.delete(msg.requestId);
          pending.resolve(
            typeof msg.value === "string" && msg.value.trim() ? msg.value.trim() : null,
          );
        }
        return;
      }

      // Request cancellation frame from browser
      if (msg.$pibot === "rpc.cancel" && typeof msg.id === "string") {
        const mappedId = `${clientId}:${msg.id}`;
        for (const listener of this.cancelListeners) listener(mappedId);
        return;
      }

      // Standard JSON-RPC request from browser -> remap id to avoid cross-tab collisions
      if ("method" in msg && "id" in msg && msg.id !== undefined) {
        const origId = msg.id as string | number | null;
        const mappedId = `${clientId}:${String(origId)}`;
        this.routes.set(mappedId, { clientId, originalId: origId });
        const forwarded = { ...msg, id: mappedId };
        for (const listener of this.messageListeners) listener(forwarded);
        return;
      }

      // Notification without id
      for (const listener of this.messageListeners) listener(msg);
    });

    ws.on("close", () => {
      this.clients.delete(clientId);
      // Cancel in-flight requests owned by this closed tab
      for (const [mappedId, route] of this.routes) {
        if (route.clientId === clientId) {
          this.routes.delete(mappedId);
          for (const listener of this.cancelListeners) listener(mappedId);
        }
      }
      if (this.lastActiveClientId === clientId) {
        this.lastActiveClientId = this.clients.keys().next().value ?? null;
      }
    });
  }

  broadcastHostCommand(payload: Record<string, unknown>): void {
    const wire = encodeWire({ __pibot_web_host__: true, ...payload });
    const target =
      (this.lastActiveClientId ? this.clients.get(this.lastActiveClientId) : undefined) ??
      this.clients.values().next().value;
    if (target && target.readyState === WebSocket.OPEN) {
      target.send(wire);
    }
  }

  requestBrowserPrompt(defaultPath: string, signal?: AbortSignal): Promise<string | null> {
    const target =
      (this.lastActiveClientId ? this.clients.get(this.lastActiveClientId) : undefined) ??
      this.clients.values().next().value;
    if (!target || target.readyState !== WebSocket.OPEN) {
      return Promise.resolve(defaultPath);
    }
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const cleanup = () => {
        const entry = this.hostPrompts.get(requestId);
        if (entry) {
          clearTimeout(entry.timer);
          this.hostPrompts.delete(requestId);
        }
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        resolve(null);
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve(null);
      }, 120_000);
      this.hostPrompts.set(requestId, {
        resolve: (val) => {
          cleanup();
          resolve(val);
        },
        timer,
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      target.send(
        encodeWire({ __pibot_web_host__: true, action: "pickFolder", requestId, defaultPath }),
      );
    });
  }

  requestCommandConfirmation(
    input: { command: string; args: readonly string[]; networkDomains: readonly string[] },
    signal?: AbortSignal,
  ): Promise<{ approved: boolean }> {
    const target =
      (this.lastActiveClientId ? this.clients.get(this.lastActiveClientId) : undefined) ??
      this.clients.values().next().value;
    if (!target || target.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ approved: false });
    }
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const cleanup = () => {
        const entry = this.hostPrompts.get(requestId);
        if (entry) {
          clearTimeout(entry.timer);
          this.hostPrompts.delete(requestId);
        }
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        resolve({ approved: false });
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve({ approved: false });
      }, 120_000);
      this.hostPrompts.set(requestId, {
        resolve: (val) => {
          cleanup();
          resolve({ approved: val === "approved" });
        },
        timer,
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      target.send(
        encodeWire({
          __pibot_web_host__: true,
          action: "confirmCommand",
          requestId,
          command: input.command,
          args: [...input.args],
          networkDomains: [...input.networkDomains],
        }),
      );
    });
  }

  private handleFromBrain(message: unknown): void {
    if (!message || typeof message !== "object") return;
    const msg = message as Record<string, unknown>;

    // Response to an RPC request (has `id` and `result` or `error`)
    if ("id" in msg && typeof msg.id === "string" && ("result" in msg || "error" in msg)) {
      const internal = this.internalPending.get(msg.id);
      if (internal) {
        this.internalPending.delete(msg.id);
        if ("error" in msg) internal.reject(msg.error);
        else internal.resolve(msg.result);
        return;
      }

      const route = this.routes.get(msg.id);
      if (!route) return;
      this.routes.delete(msg.id);
      const ws = this.clients.get(route.clientId);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(encodeWire({ ...msg, id: route.originalId }));
      }
      return;
    }

    // Event notification -> broadcast to all connected browser tabs
    const wire = encodeWire(msg);
    for (const ws of this.clients.values()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(wire);
      }
    }
  }
}

interface CachedAsset {
  mtimeMs: number;
  size: number;
  etag: string;
  mime: string;
  raw: Buffer;
  gzip?: Buffer;
  br?: Buffer;
}

const COMPRESSIBLE_EXTS = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".map"]);
const STATIC_CACHE_MAX_ENTRIES = 64;
const STATIC_CACHE_MAX_FILE_BYTES = 12 * 1024 * 1024;
const staticAssetCache = new Map<string, CachedAsset>();

function getCachedAsset(filePath: string): CachedAsset | null {
  const st = statSync(filePath);
  if (st.isDirectory()) return null;
  const cached = staticAssetCache.get(filePath);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    // Refresh LRU order
    staticAssetCache.delete(filePath);
    staticAssetCache.set(filePath, cached);
    return cached;
  }

  const ext = extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || "application/octet-stream";
  const raw = readFileSync(filePath);
  const etag = `"${st.size.toString(16)}-${Math.trunc(st.mtimeMs).toString(16)}"`;
  const entry: CachedAsset = { mtimeMs: st.mtimeMs, size: st.size, etag, mime, raw };

  if (COMPRESSIBLE_EXTS.has(ext) && raw.length >= 1024) {
    entry.gzip = gzipSync(raw, { level: 6 });
    entry.br = brotliCompressSync(raw, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 },
    });
  }

  if (raw.length <= STATIC_CACHE_MAX_FILE_BYTES) {
    staticAssetCache.set(filePath, entry);
    if (staticAssetCache.size > STATIC_CACHE_MAX_ENTRIES) {
      const oldest = staticAssetCache.keys().next().value;
      if (oldest) staticAssetCache.delete(oldest);
    }
  }
  return entry;
}

function sendCachedAsset(
  req: IncomingMessage,
  res: ServerResponse,
  asset: CachedAsset,
  opts: { cacheControl: string; contentDisposition?: string },
): void {
  const ifNoneMatch = req.headers["if-none-match"];
  if (ifNoneMatch && ifNoneMatch.includes(asset.etag)) {
    res.writeHead(304, {
      ETag: asset.etag,
      "Cache-Control": opts.cacheControl,
      Vary: "Accept-Encoding",
    });
    res.end();
    return;
  }

  const acceptEncoding = String(req.headers["accept-encoding"] || "");
  let body = asset.raw;
  let encoding: "br" | "gzip" | null = null;
  if (asset.br && acceptEncoding.includes("br")) {
    body = asset.br;
    encoding = "br";
  } else if (asset.gzip && acceptEncoding.includes("gzip")) {
    body = asset.gzip;
    encoding = "gzip";
  }

  const headers: Record<string, string | number> = {
    "Content-Type": asset.mime,
    "Content-Length": body.length,
    ETag: asset.etag,
    "Cache-Control": opts.cacheControl,
    Vary: "Accept-Encoding",
  };
  if (encoding) headers["Content-Encoding"] = encoding;
  if (opts.contentDisposition) headers["Content-Disposition"] = opts.contentDisposition;

  res.writeHead(200, headers);
  res.end(body);
}

function serveStaticFile(clientDir: string, req: IncomingMessage, res: ServerResponse): void {
  const urlPath = (req.url || "/").split("?")[0] || "/";
  const decoded = decodeURIComponent(urlPath).replace(/^\/+/, "");
  const safePath = resolve(clientDir, decoded || "index.html");
  if (!safePath.startsWith(resolve(clientDir))) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  let target = safePath;
  let isFallbackHtml = false;
  if (!existsSync(target) || statSync(target).isDirectory()) {
    // Only fall back to index.html for navigation routes (not missing assets)
    if (extname(decoded)) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    target = join(clientDir, "index.html");
    isFallbackHtml = true;
  }

  if (!existsSync(target)) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Web client build not found. Run `pnpm web:build` first.");
    return;
  }

  const asset = getCachedAsset(target);
  if (!asset) {
    res.writeHead(404);
    res.end("Not Found");
    return;
  }
  const isImmutableHashed = !isFallbackHtml && decoded.startsWith("assets/");
  sendCachedAsset(req, res, asset, {
    cacheControl: isImmutableHashed ? "public, max-age=31536000, immutable" : "no-cache",
  });
}

async function main() {
  const port = Number.parseInt(process.env.PIBOT_WEB_PORT || process.env.PORT || "3100", 10);
  const host = process.env.PIBOT_WEB_HOST || "0.0.0.0";
  const dataDir = resolve(process.env.PIBOT_DATA_DIR || join(process.cwd(), ".pibot-web-data"));
  const outRoot = resolve(__dirname, "..");
  const clientDir = resolve(process.env.PIBOT_WEB_CLIENT_DIR || join(outRoot, "web-client"));
  const pluginDir = existsSync(join(outRoot, "plugins"))
    ? join(outRoot, "plugins")
    : resolve(process.cwd(), "apps/plugins");
  const builtinDir = existsSync(join(outRoot, "builtin"))
    ? join(outRoot, "builtin")
    : resolve(process.cwd(), "packages/teams/builtin");

  mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const mux = new WebBrainPortMux();
  const webHost = createWebBrainHost(dataDir, {
    openExternal: (url) => mux.broadcastHostCommand({ action: "openExternal", url }),
    pickFolder: (defaultPath, signal) => mux.requestBrowserPrompt(defaultPath, signal),
    confirmCommand: (input, signal) => mux.requestCommandConfirmation(input, signal),
    notify: (params) => mux.broadcastHostCommand({ action: "notify", ...params }),
  });

  console.log("[meowDot Web] 正在初始化 meowDot Brain 内核...");
  const brain = await startBrain({
    port: mux.port,
    host: webHost,
    dataDir,
    resourcesDir: outRoot,
    pluginDir,
    builtinDir,
    version: "0.0.3-web",
    platform: process.platform,
    interactiveAttached: true,
    dev: false,
  });

  // Migrate default main Bot name & legacy "Pi / Pi Bot" systemPrompt to meowDot automatically
  try {
    const bots = (await mux.callInternal("bots.list")) as Array<{
      id: string;
      name: string;
      isMain?: boolean;
      systemPrompt?: string;
    }>;
    const mainBot = bots?.find((b) => b.isMain);
    if (mainBot) {
      const nextName = mainBot.name === "Pi" || mainBot.name === "Pi Bot" ? "meowDot" : undefined;
      const oldPrompt = mainBot.systemPrompt || "";
      const hasLegacyPiPrompt = /你是\s*Pi[，,]|Pi\s*Bot|You are Pi,\s*the main Bot/i.test(
        oldPrompt,
      );
      const nextPrompt = hasLegacyPiPrompt
        ? oldPrompt
            .replace(
              /你是\s*Pi[，,]\s*Pi\s*Bot\s*的主\s*Bot/g,
              "你是 meowDot，用户的专属个人 AI 助手",
            )
            .replace(
              /You are Pi,\s*the main Bot of Pi Bot/gi,
              "You are meowDot, the user's personal AI assistant",
            )
            .replace(/Pi\s*Bot/gi, "meowDot")
        : undefined;
      if (nextName || nextPrompt) {
        await mux.callInternal("bots.update", {
          botId: mainBot.id,
          ...(nextName ? { name: nextName } : {}),
          ...(nextPrompt ? { systemPrompt: nextPrompt } : {}),
        });
        console.log("[meowDot Web] 已将默认主 Bot 品牌与人设更新为 meowDot");
      }
    }
  } catch (err) {
    console.warn("[meowDot Web] 自动迁移主 Bot 品牌失败:", err);
  }

  // Skip initial forced onboarding gate by default so users enter meowDot's full UI directly
  if (process.env.PIBOT_SKIP_ONBOARDING !== "0") {
    try {
      const current = (await mux.callInternal("settings.get")) as { onboardingCompleted?: boolean };
      if (!current?.onboardingCompleted) {
        await mux.callInternal("settings.set", { onboardingCompleted: true });
        console.log(
          "[meowDot Web] 已跳过首次配置引导页，打开即可直接进入主工作台（可在左下角设置中配置模型）",
        );
      }
    } catch (err) {
      console.warn("[meowDot Web] 自动跳过引导页失败（将展示默认欢迎流程）:", err);
    }
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  wss.on("connection", (ws) => {
    mux.attachClient(ws);
  });

  const feishuScriptPath = existsSync(join(__dirname, "feishu-mcp.js"))
    ? join(__dirname, "feishu-mcp.js")
    : resolve(outRoot, "web-server/feishu-mcp.js");

  const googleNotebookScriptPath = existsSync(join(__dirname, "google-notebook-mcp.js"))
    ? join(__dirname, "google-notebook-mcp.js")
    : resolve(outRoot, "web-server/google-notebook-mcp.js");

  const museMediaScriptPath = existsSync(join(__dirname, "muse-media-mcp.js"))
    ? join(__dirname, "muse-media-mcp.js")
    : resolve(outRoot, "web-server/muse-media-mcp.js");

  const douyinCloudScriptPath = existsSync(join(__dirname, "douyin-cloud-mcp.js"))
    ? join(__dirname, "douyin-cloud-mcp.js")
    : resolve(outRoot, "web-server/douyin-cloud-mcp.js");

  const readJsonBody = (req: IncomingMessage): Promise<Record<string, unknown>> =>
    new Promise((resolveBody, rejectBody) => {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > 64 * 1024) {
          rejectBody(new Error("Body too large"));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        try {
          resolveBody(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
        } catch {
          rejectBody(new Error("Invalid JSON"));
        }
      });
      req.on("error", rejectBody);
    });

  const server = createServer((req, res) => {
    const pathname = (req.url || "/").split("?")[0] || "/";

    // Local Muse Spark OpenAI-compatible Tool-Bridge proxy (enables real Feishu MCP tool calls)
    if (pathname.startsWith("/api/llm-proxy/muse/v1")) {
      const subpath = pathname.slice("/api/llm-proxy/muse/v1".length) || "/";
      const chunks: Buffer[] = [];
      let total = 0;
      req.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > 8 * 1024 * 1024) {
          res.writeHead(413);
          res.end("Payload too large");
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        void handleMuseProxyRequest(req, res, subpath, Buffer.concat(chunks), dataDir);
      });
      return;
    }

    // Serve persisted generated media files (<dataDir>/media/<filename>)
    if (pathname.startsWith("/api/media/") && req.method === "GET") {
      const filename = decodeURIComponent(pathname.slice("/api/media/".length));
      if (!/^[a-zA-Z0-9._-]{1,128}$/.test(filename)) {
        res.writeHead(400);
        res.end("Invalid media filename");
        return;
      }
      const mediaDir = getMediaDir(dataDir);
      const filePath = resolve(mediaDir, filename);
      if (
        !filePath.startsWith(mediaDir) ||
        !existsSync(filePath) ||
        statSync(filePath).isDirectory()
      ) {
        res.writeHead(404);
        res.end("Media not found");
        return;
      }
      const asset = getCachedAsset(filePath);
      if (!asset) {
        res.writeHead(404);
        res.end("Media not found");
        return;
      }
      const parsedUrl = new URL(req.url || "/", `http://localhost:${port}`);
      const download = parsedUrl.searchParams.get("download") === "1";
      sendCachedAsset(req, res, asset, {
        cacheControl: "public, max-age=86400",
        ...(download ? { contentDisposition: `attachment; filename="${filename}"` } : {}),
      });
      return;
    }

    // Direct media generation API (used by muse-media-mcp.js and UI)
    if (pathname === "/api/media/generate" && req.method === "POST") {
      void (async () => {
        try {
          const body = await readJsonBody(req);
          const kind = body.kind === "video" ? "video" : "image";
          const prompt = String(body.prompt || "").trim();
          if (!prompt) {
            res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "缺少 prompt 描述" }));
            return;
          }
          const result = await generateMuseMedia({ kind, prompt, dataDir });
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "媒体生成失败",
            }),
          );
        }
      })();
      return;
    }

    if (pathname === "/api/integrations/muse-media/info" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          nodeExec: process.execPath,
          scriptPath: museMediaScriptPath,
          mediaDir: getMediaDir(dataDir),
        }),
      );
      return;
    }

    if (pathname === "/api/health") {
      const mem = process.memoryUsage();
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          ok: true,
          mode: "meowdot-web",
          clients: mux.clientCount,
          memoryMb: {
            rss: Math.round(mem.rss / 1024 / 1024),
            heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
          },
        }),
      );
      return;
    }

    if (pathname === "/api/integrations/feishu/info" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          nodeExec: process.execPath,
          scriptPath: feishuScriptPath,
          defaultDomain: "https://open.feishu.cn",
        }),
      );
      return;
    }

    if (pathname === "/api/integrations/feishu/cli-status" && req.method === "GET") {
      void (async () => {
        const cli = await getLarkCliStatus();
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            ...cli,
            nodeExec: process.execPath,
            scriptPath: feishuScriptPath,
          }),
        );
      })();
      return;
    }

    if (pathname === "/api/integrations/feishu/cli-init" && req.method === "POST") {
      void (async () => {
        try {
          const body = await readJsonBody(req);
          const brand = body.brand === "lark" ? "lark" : "feishu";
          const session = await startLarkAppInit(brand);
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, session }));
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "启动飞书应用创建失败",
            }),
          );
        }
      })();
      return;
    }

    if (pathname === "/api/integrations/feishu/cli-login" && req.method === "POST") {
      void (async () => {
        try {
          const session = await startLarkUserLogin();
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, session }));
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "发起飞书扫码授权失败",
            }),
          );
        }
      })();
      return;
    }

    if (pathname === "/api/integrations/feishu/cli-session" && req.method === "GET") {
      void (async () => {
        const parsedUrl = new URL(req.url || "/", "http://localhost");
        const id = parsedUrl.searchParams.get("id") || "";
        const session = getLarkSession(id);
        const cli = session?.status === "success" ? await getLarkCliStatus() : undefined;
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: Boolean(session), session: session ?? null, cli }));
      })();
      return;
    }

    if (pathname === "/api/integrations/feishu/test" && req.method === "POST") {
      void (async () => {
        try {
          const body = await readJsonBody(req);
          const appId = String(body.appId || "").trim();
          const appSecret = String(body.appSecret || "").trim();
          const rawDomain = String(body.domain || "https://open.feishu.cn").trim();
          const allowedDomains = new Set(["https://open.feishu.cn", "https://open.larksuite.com"]);
          const domain = allowedDomains.has(rawDomain) ? rawDomain : "https://open.feishu.cn";
          if (!appId || !appSecret) {
            res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "请填写 App ID 和 App Secret" }));
            return;
          }
          const resp = await fetch(`${domain}/open-apis/auth/v3/tenant_access_token/internal`, {
            method: "POST",
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
            signal: AbortSignal.timeout(12_000),
          });
          const data = (await resp.json()) as {
            code?: number;
            msg?: string;
            tenant_access_token?: string;
            expire?: number;
          };
          if (!resp.ok || data.code !== 0 || !data.tenant_access_token) {
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            res.end(
              JSON.stringify({
                ok: false,
                error: `飞书鉴权失败 (code=${data.code ?? resp.status})：${data.msg || "请检查 App ID 与 App Secret 是否正确"}`,
              }),
            );
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, expire: data.expire ?? 7200 }));
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: `无法连接飞书开放平台：${err instanceof Error ? err.message : "网络异常"}`,
            }),
          );
        }
      })();
      return;
    }

    if (pathname === "/api/integrations/google-notebook/status" && req.method === "GET") {
      void (async () => {
        const stored = loadGoogleNotebookAuth(dataDir);
        const gcloud = await detectGcloudAdc();
        const hostHeader = req.headers.host || `localhost:${port}`;
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            authorized: Boolean(stored?.accessToken),
            hasRefreshToken: Boolean(stored?.refreshToken),
            projectId: stored?.projectId || gcloud.projectId || "",
            expiresAt: stored?.expiresAt ?? null,
            updatedAt: stored?.updatedAt ?? null,
            gcloud,
            nodeExec: process.execPath,
            scriptPath: googleNotebookScriptPath,
            dataDir,
            mcpUrl: GOOGLE_NOTEBOOK_MCP_URL,
            redirectUri: `http://${hostHeader}/api/integrations/google-notebook/oauth/callback`,
          }),
        );
      })();
      return;
    }

    if (pathname === "/api/integrations/google-notebook/oauth/start" && req.method === "POST") {
      void (async () => {
        try {
          const body = await readJsonBody(req);
          const clientId = String(body.clientId || "").trim();
          const clientSecret = String(body.clientSecret || "").trim();
          const projectId = String(body.projectId || "").trim() || undefined;
          const hostHeader = req.headers.host || `localhost:${port}`;
          const redirectUri =
            String(body.redirectUri || "").trim() ||
            `http://${hostHeader}/api/integrations/google-notebook/oauth/callback`;
          if (!clientId || !clientSecret) {
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            res.end(
              JSON.stringify({
                ok: false,
                error: "请填写 Google OAuth Client ID 和 Client Secret",
              }),
            );
            return;
          }
          const session = startGoogleNotebookOAuth({
            clientId,
            clientSecret,
            projectId,
            redirectUri,
          });
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: true,
              session: {
                sessionId: session.sessionId,
                authUrl: session.authUrl,
                status: session.status,
              },
            }),
          );
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "发起 Google OAuth 失败",
            }),
          );
        }
      })();
      return;
    }

    if (pathname === "/api/integrations/google-notebook/oauth/callback" && req.method === "GET") {
      void (async () => {
        const parsedUrl = new URL(req.url || "/", `http://localhost:${port}`);
        const result = await handleGoogleNotebookOAuthCallback(dataDir, {
          code: parsedUrl.searchParams.get("code"),
          state: parsedUrl.searchParams.get("state"),
          error: parsedUrl.searchParams.get("error"),
        });
        const escapedMsg = result.message
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        const title = result.ok ? "授权成功 · meowDot" : "授权失败 · meowDot";
        const badgeColor = result.ok ? "#22c55e" : "#ef4444";
        const badgeText = result.ok ? "✓ 授权完成" : "✕ 授权未完成";
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${title}</title>
<style>
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; background:#0f1115; color:#f3f4f6; display:grid; place-items:center; min-height:100vh; }
  .card { max-width:440px; padding:28px 32px; border-radius:20px; background:#181b22; border:1px solid rgba(255,255,255,0.08); text-align:center; box-shadow:0 20px 50px rgba(0,0,0,0.4); }
  .badge { display:inline-block; padding:4px 12px; border-radius:999px; font-size:13px; font-weight:600; color:#fff; background:${badgeColor}; margin-bottom:14px; }
  h1 { margin:0 0 10px; font-size:20px; }
  p { margin:0 0 18px; font-size:14px; line-height:1.6; color:#9ca3af; }
  button { padding:9px 20px; border-radius:999px; border:0; background:#fff; color:#111; font-weight:600; cursor:pointer; }
</style>
</head>
<body>
  <div class="card">
    <div class="badge">${badgeText}</div>
    <h1>Google NotebookLM</h1>
    <p>${escapedMsg}</p>
    <button onclick="window.close()">关闭此窗口</button>
  </div>
</body>
</html>`);
      })();
      return;
    }

    if (pathname === "/api/integrations/google-notebook/oauth/session" && req.method === "GET") {
      const parsedUrl = new URL(req.url || "/", `http://localhost:${port}`);
      const id = parsedUrl.searchParams.get("id") || "";
      const session = getGoogleNotebookSession(id);
      const stored = loadGoogleNotebookAuth(dataDir);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          ok: Boolean(session),
          session: session
            ? {
                sessionId: session.sessionId,
                status: session.status,
                error: session.error,
              }
            : null,
          authorized: Boolean(stored?.accessToken),
        }),
      );
      return;
    }

    if (pathname === "/api/integrations/google-notebook/test" && req.method === "POST") {
      void (async () => {
        try {
          const body = await readJsonBody(req);
          const inputToken = String(body.accessToken || "").trim();
          const inputProject = String(body.projectId || "").trim() || undefined;
          const stored = loadGoogleNotebookAuth(dataDir);
          const token = inputToken || stored?.accessToken || "";
          const projectId = inputProject ?? stored?.projectId;
          if (!token) {
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            res.end(
              JSON.stringify({
                ok: false,
                error: "尚未提供 Access Token，也没有已保存的 Google OAuth 授权",
              }),
            );
            return;
          }
          const result = await testGoogleNotebookToken(token, projectId);
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "测试 Google NotebookLM 连通性失败",
            }),
          );
        }
      })();
      return;
    }

    if (pathname === "/api/integrations/google-notebook/gcloud-token" && req.method === "POST") {
      void (async () => {
        try {
          const minted = await mintGcloudAdcToken();
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, ...minted }));
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "无法从本机 gcloud 获取 Access Token",
            }),
          );
        }
      })();
      return;
    }

    if (pathname === "/api/integrations/google-notebook/clear" && req.method === "POST") {
      clearGoogleNotebookAuth(dataDir);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (pathname === "/api/integrations/douyin-cloud/cli-status" && req.method === "GET") {
      void (async () => {
        try {
          const cli = await getDouyinCloudCliStatus();
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ...cli,
              nodeExec: process.execPath,
              scriptPath: douyinCloudScriptPath,
            }),
          );
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "检测抖音云 CLI 状态失败",
            }),
          );
        }
      })();
      return;
    }

    if (pathname === "/api/integrations/douyin-cloud/login" && req.method === "POST") {
      void (async () => {
        try {
          const body = await readJsonBody(req);
          const email = typeof body.email === "string" ? body.email : "";
          const password = typeof body.password === "string" ? body.password : "";
          const result = await loginDouyinCloud(email, password);
          const cli = await getDouyinCloudCliStatus();
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: true,
              output: result.output,
              cli: {
                ...cli,
                nodeExec: process.execPath,
                scriptPath: douyinCloudScriptPath,
              },
            }),
          );
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "抖音云 CLI 登录失败",
            }),
          );
        }
      })();
      return;
    }

    if (pathname === "/api/integrations/douyin-cloud/logout" && req.method === "POST") {
      void (async () => {
        try {
          const result = await logoutDouyinCloud();
          const cli = await getDouyinCloudCliStatus();
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: true,
              output: result.output,
              cli: {
                ...cli,
                nodeExec: process.execPath,
                scriptPath: douyinCloudScriptPath,
              },
            }),
          );
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "抖音云 CLI 退出登录失败",
            }),
          );
        }
      })();
      return;
    }

    if (pathname === "/api/integrations/douyin-cloud/env-switch" && req.method === "POST") {
      void (async () => {
        try {
          const body = await readJsonBody(req);
          const appName =
            typeof body.appName === "string" ? body.appName.trim() || undefined : undefined;
          let env: DouyinCloudEnvName | undefined;
          if (body.env !== undefined && body.env !== null) {
            const rawEnv = typeof body.env === "string" ? body.env.trim() : null;
            if (rawEnv === "dev" || rawEnv === "prod" || rawEnv === "boe") {
              env = rawEnv;
            } else if (rawEnv !== "") {
              res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
              res.end(
                JSON.stringify({
                  ok: false,
                  error: "不支持的环境标识，仅支持 dev / prod / boe。",
                }),
              );
              return;
            }
          }
          const result = await switchDouyinCloudEnv({ appName, env });
          const cli = await getDouyinCloudCliStatus();
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: true,
              output: result.output,
              cli: {
                ...cli,
                nodeExec: process.execPath,
                scriptPath: douyinCloudScriptPath,
              },
            }),
          );
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "切换抖音云环境失败",
            }),
          );
        }
      })();
      return;
    }

    serveStaticFile(clientDir, req, res);
  });

  server.on("upgrade", (req, socket, head) => {
    const pathname = (req.url || "/").split("?")[0];
    if (pathname !== "/ws") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  server.listen(port, host, () => {
    const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    console.log(`
===========================================
  meowDot · Web 端已启动
  访问地址: http://localhost:${port}
  数据目录: ${dataDir}
  前端目录: ${clientDir}
  当前内存: ${rssMb} MB RSS
===========================================
`);
  });

  const shutdown = async (signal: string) => {
    console.log(`\n[meowDot Web] 收到 ${signal}，正在关闭...`);
    wss.close();
    server.close();
    await brain.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[meowDot Web] 启动失败:", err);
  process.exit(1);
});
