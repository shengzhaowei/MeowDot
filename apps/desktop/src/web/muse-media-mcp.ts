#!/usr/bin/env node
/**
 * Zero-dependency stdio MCP server exposing meowDot's local Muse Media Studio
 * (`muse_generate_image` and `muse_generate_video`) so native tool-calling models
 * (DeepSeek, Qwen, Claude, Gemini, etc.) can invoke Muse image/video generation
 * and persist deliverables to `<dataDir>/media/`.
 */
import readline from "node:readline";

const WEB_BASE = (process.env.MEOWDOT_WEB_URL || "http://127.0.0.1:3100").replace(/\/+$/, "");

const TOOLS = [
  {
    name: "muse_generate_image",
    description:
      "使用 Muse Image 生成图片，自动落盘到本地媒体目录并返回可直接内联展示的 Markdown 图片链接（/api/media/...）。",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "详细的画面描述提示词（支持中英文）",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "muse_generate_video",
    description:
      "使用 Muse Video 生成短视频，自动落盘到本地媒体目录并返回可播放/下载的视频链接（/api/media/...）。",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "详细的视频镜头与动作描述提示词（支持中英文）",
        },
      },
      required: ["prompt"],
    },
  },
];

function send(msg: Record<string, unknown>) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function callMediaEndpoint(kind: "image" | "video", prompt: string) {
  const resp = await fetch(`${WEB_BASE}/api/media/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, prompt }),
    signal: AbortSignal.timeout(kind === "video" ? 250_000 : 130_000),
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok || data.ok !== true) {
    throw new Error(String(data.error || `HTTP ${resp.status}`));
  }
  return data;
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req: { id?: unknown; method?: string; params?: Record<string, unknown> };
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  const { id, method, params } = req;

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "meowdot-muse-media", version: "1.0.0" },
      },
    });
    return;
  }

  if (method === "notifications/initialized") return;

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }

  if (method === "tools/call") {
    const name = String(params?.name || "");
    const args = (params?.arguments as Record<string, unknown> | undefined) ?? {};
    const prompt = String(args.prompt || "").trim();
    if (!prompt) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: "缺少 prompt 参数" }],
        },
      });
      return;
    }

    const kind = name === "muse_generate_video" ? "video" : "image";
    void callMediaEndpoint(kind, prompt)
      .then((result) => {
        const publicUrl = String(result.publicUrl || "");
        const localPath = String(result.localPath || "");
        const md =
          kind === "image"
            ? `![${prompt.slice(0, 40)}](${publicUrl})\n\n本地保存路径：\`${localPath}\``
            : `[视频交付物](${publicUrl})\n\n本地保存路径：\`${localPath}\``;
        send({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ ...result, markdown: md }) }],
          },
        });
      })
      .catch((err) => {
        send({
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
          },
        });
      });
    return;
  }

  if (id !== undefined) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${String(method)}` },
    });
  }
});
