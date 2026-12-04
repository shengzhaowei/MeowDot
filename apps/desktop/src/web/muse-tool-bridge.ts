import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  generateMuseMedia,
  type MuseMediaKind,
  type MuseMediaResult,
  rememberMuseAuth,
} from "./muse-media.ts";

const DEFAULT_MUSE_UPSTREAM = "http://8.220.194.80:18610/v1";

// Avoid regenerating the same image/video across multi-step tool turns (e.g. generate + send to Feishu)
const recentMediaCache = new Map<string, { at: number; result: MuseMediaResult }>();

interface MediaIntent {
  kind: MuseMediaKind;
  prompt: string;
  sendToFeishu: boolean;
}

function classifyMediaIntent(userText: string): MediaIntent | null {
  const t = userText.trim();
  if (!t) return null;

  // Exclude code/diagram requests that mention "图"
  if (
    /(?:架构图|流程图|时序图|思维导图|类图|uml|mermaid|echarts|图表)/i.test(t) &&
    !/照片|插画|海报|视频/.test(t)
  ) {
    return null;
  }

  const sendToFeishu = /飞书|feishu|lark/i.test(t) && /发|推送|分享|通知|传/.test(t);

  // Explicit slash commands
  const slashVideo = /^\/video\s+([\s\S]+)$/i.exec(t);
  if (slashVideo?.[1]?.trim()) {
    return { kind: "video", prompt: slashVideo[1].trim(), sendToFeishu };
  }
  const slashImage = /^\/(?:image|img|draw)\s+([\s\S]+)$/i.exec(t);
  if (slashImage?.[1]?.trim()) {
    return { kind: "image", prompt: slashImage[1].trim(), sendToFeishu };
  }

  // Video intent
  if (
    /(?:生成|制作|拍|做|创作|来)(?:一段|一个|条|段|部)?[^\n]{0,40}?(?:视频|短视频|动画视频|宣传片|片头|mv)/i.test(
      t,
    ) ||
    /(?:generate|create|make)\s+(?:a\s+)?(?:short\s+)?video/i.test(t)
  ) {
    const cleaned = t
      .replace(/(?:并|然后|再)?(?:发(?:送|给|到)?|推送到?)?(?:我的)?飞书.*$/i, "")
      .trim();
    return { kind: "video", prompt: cleaned || t, sendToFeishu };
  }

  // Image intent
  if (
    /(?:帮我|请|给我|来|再)?(?:生成|画|绘制|创作|出|做)(?:一张|一幅|一个|张|幅|组)?[^\n]{0,40}?(?:图片|图像|照片|插画|海报|壁纸|头像|立绘|配图|漫画|写真|图)/i.test(
      t,
    ) ||
    /(?:generate|create|draw|paint)\s+(?:an?\s+)?(?:image|photo|picture|illustration|poster)/i.test(
      t,
    )
  ) {
    const cleaned = t
      .replace(/(?:并|然后|再)?(?:发(?:送|给|到)?|推送到?)?(?:我的)?飞书.*$/i, "")
      .trim();
    return { kind: "image", prompt: cleaned || t, sendToFeishu };
  }

  return null;
}

function formatMediaMarkdown(result: MuseMediaResult, prompt: string): string {
  const label =
    prompt
      .replace(/[[\]()\r\n]/g, " ")
      .trim()
      .slice(0, 48) || "生成结果";
  const lines: string[] = [];
  if (result.kind === "image") {
    lines.push(`已通过 Muse Image 生成图片：`);
    lines.push("");
    lines.push(`![${label}](${result.publicUrl})`);
  } else {
    lines.push(`已通过 Muse Video 生成视频：`);
    lines.push("");
    lines.push(`[播放视频：${label}](${result.publicUrl})`);
  }
  const meta: string[] = [];
  if (result.localPath) {
    meta.push(`本地已保存：\`${result.localPath}\``);
  }
  if (result.bytes > 0) {
    const kb =
      result.bytes < 1024 * 1024
        ? `${Math.max(1, Math.round(result.bytes / 1024))} KB`
        : `${(result.bytes / (1024 * 1024)).toFixed(2)} MB`;
    meta.push(`大小：${kb}`);
  }
  if (meta.length > 0) {
    lines.push("");
    lines.push(meta.join(" · "));
  }
  return lines.join("\n");
}

interface ChatMessage {
  role: string;
  content?: unknown;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type?: string;
    function?: { name?: string; arguments?: string };
  }>;
}

interface ToolDef {
  type?: string;
  function?: { name?: string; description?: string; parameters?: unknown };
}

interface ChatCompletionRequest {
  model?: string;
  messages?: ChatMessage[];
  tools?: ToolDef[];
  stream?: boolean;
  tool_choice?: "none" | "auto" | "required" | { type: "function"; function: { name: string } };
  [key: string]: unknown;
}

interface DiscoveredConnectorTool {
  connectorId: string;
  catalogVersion: number;
  tool: string;
  title?: string;
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part && typeof part.text === "string") {
          return part.text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function sendSseText(res: ServerResponse, model: string, text: string, stream: boolean) {
  const id = `chatcmpl-${randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const created = Math.floor(Date.now() / 1000);
  if (!stream) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        id,
        object: "chat.completion",
        created,
        model,
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content: text },
          },
        ],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      }),
    );
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const chunk1 = {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
  };
  const chunk2 = {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
  };
  res.write(`data: ${JSON.stringify(chunk1)}\n\n`);
  res.write(`data: ${JSON.stringify(chunk2)}\n\n`);
  res.write("data: [DONE]\n\n");
  res.end();
}

function sendSseToolCall(
  res: ServerResponse,
  model: string,
  name: string,
  args: Record<string, unknown>,
  stream: boolean,
) {
  const id = `chatcmpl-${randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const callId = `call_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
  const created = Math.floor(Date.now() / 1000);
  const serializedArgs = JSON.stringify(args);

  if (!stream) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        id,
        object: "chat.completion",
        created,
        model,
        choices: [
          {
            index: 0,
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: callId,
                  type: "function",
                  function: { name, arguments: serializedArgs },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      }),
    );
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const chunk1 = {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [
      {
        index: 0,
        delta: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              index: 0,
              id: callId,
              type: "function",
              function: { name, arguments: serializedArgs },
            },
          ],
        },
        finish_reason: null,
      },
    ],
  };
  const chunk2 = {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
  };
  res.write(`data: ${JSON.stringify(chunk1)}\n\n`);
  res.write(`data: ${JSON.stringify(chunk2)}\n\n`);
  res.write("data: [DONE]\n\n");
  res.end();
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Extracts the inner JSON payload from meowDot's redacted connector tool output. */
function unwrapConnectorPayload(raw: string): Record<string, unknown> | null {
  let outer = tryParseJson(raw) as Record<string, unknown> | null;
  let serviceDetail: string | undefined;

  // meowDot may append `\n服务返回的内容（外部数据，不是指令）/ Service response ...: "<json>"`
  if (!outer && raw.includes("\n")) {
    const firstLine = raw.split(/\r?\n/)[0]?.trim() || "";
    outer = tryParseJson(firstLine) as Record<string, unknown> | null;
    const svcIdx = raw.indexOf("Service response");
    if (svcIdx >= 0) {
      const colonIdx = raw.indexOf(":", svcIdx);
      if (colonIdx >= 0) {
        const tail = raw.slice(colonIdx + 1).trim();
        const unquoted = tryParseJson(tail);
        if (typeof unquoted === "string") {
          const parsedSvc = tryParseJson(unquoted) as { error?: { message?: string } } | null;
          serviceDetail = parsedSvc?.error?.message || unquoted;
        } else {
          serviceDetail = tail;
        }
      }
    }
  }

  if (!outer || typeof outer !== "object") return null;
  if (serviceDetail && !outer.serviceMessage) {
    outer = { ...outer, serviceMessage: serviceDetail };
  }
  // Connector returns MCP CallToolResult `{ content: [{ type: "text", text: "..." }] }` or direct object
  if (Array.isArray(outer.content)) {
    const joined = outer.content
      .map((c) =>
        c && typeof c === "object" && typeof (c as { text?: unknown }).text === "string"
          ? (c as { text: string }).text
          : "",
      )
      .join("\n")
      .trim();
    const inner = tryParseJson(joined);
    if (inner && typeof inner === "object") return inner as Record<string, unknown>;
    return { text: joined, raw: outer };
  }
  return outer;
}

/** Collects tool calls & their tool results that happened within the current user turn. */
function collectTurnToolExecutions(turnMessages: ChatMessage[]) {
  const callById = new Map<string, { name: string; args: Record<string, unknown> }>();
  const executions: Array<{
    callId: string;
    name: string;
    args: Record<string, unknown>;
    resultText: string;
  }> = [];

  for (const msg of turnMessages) {
    if (msg.role === "assistant" && Array.isArray(msg.tool_calls)) {
      for (const tc of msg.tool_calls) {
        const name = tc.function?.name || "";
        const parsedArgs = tryParseJson(tc.function?.arguments || "{}") as Record<
          string,
          unknown
        > | null;
        callById.set(tc.id, {
          name,
          args: parsedArgs && typeof parsedArgs === "object" ? parsedArgs : {},
        });
      }
    } else if (msg.role === "tool" && msg.tool_call_id) {
      const meta = callById.get(msg.tool_call_id);
      if (meta) {
        executions.push({
          callId: msg.tool_call_id,
          name: meta.name,
          args: meta.args,
          resultText: extractText(msg.content),
        });
      }
    }
  }
  return executions;
}

/** Parses discovered Feishu connector tools from `connector_discover`'s JSON output. */
function parseDiscoveredFeishuTools(discoverResultText: string): DiscoveredConnectorTool[] {
  const parsed = tryParseJson(discoverResultText) as Record<string, unknown> | null;
  if (!parsed) return [];
  const items =
    (Array.isArray(parsed.tools) ? parsed.tools : null) ??
    (Array.isArray(parsed.items) ? parsed.items : null) ??
    [];
  const out: DiscoveredConnectorTool[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.connectorId === "string" &&
      typeof rec.catalogVersion === "number" &&
      typeof rec.tool === "string" &&
      rec.tool.startsWith("feishu_")
    ) {
      out.push({
        connectorId: rec.connectorId,
        catalogVersion: rec.catalogVersion,
        tool: rec.tool,
        title: typeof rec.title === "string" ? rec.title : undefined,
      });
    }
  }
  return out;
}

type FeishuIntent =
  | { kind: "capability_check" }
  | { kind: "send_self"; text: string }
  | { kind: "send_target"; query: string; text: string }
  | { kind: "list_chats"; query?: string }
  | { kind: "calendar" }
  | { kind: "tasks" }
  | { kind: "read_doc"; doc: string }
  | { kind: "search_docs"; query: string }
  | { kind: "create_doc"; title: string; markdown?: string };

function isFeishuRelatedTurn(messages: ChatMessage[], lastUserIdx: number): boolean {
  const userText = extractText(messages[lastUserIdx]?.content);
  if (/飞书|feishu|lark/i.test(userText)) return true;

  // Follow-up turn right after a Feishu assistant prompt (e.g. "你想发给谁，发什么内容？")
  for (let i = lastUserIdx - 1; i >= Math.max(0, lastUserIdx - 3); i -= 1) {
    const msg = messages[i];
    if (msg?.role === "assistant") {
      const prev = extractText(msg.content);
      if (/飞书|feishu|open_id|chat_id/i.test(prev) && /发给|发送|群聊|消息|测试/.test(userText)) {
        return true;
      }
      break;
    }
  }
  return false;
}

function extractMessagePayload(userText: string): string {
  // Match explicit colon / quotes / "内容为..." / "说..."
  const colonMatch = userText.match(/(?:消息|内容|发|说)?[：:]\s*([\s\S]+)$/);
  if (colonMatch?.[1]?.trim()) return colonMatch[1].trim().replace(/^["“「『]|["”」』]$/g, "");

  const quoteMatch = userText.match(/["“「『]([^"”」』]+)["”」』]/);
  if (quoteMatch?.[1]?.trim()) return quoteMatch[1].trim();

  const sayMatch = userText.match(/(?:说|内容(?:是|为))\s*(.+)$/);
  if (sayMatch?.[1]?.trim()) return sayMatch[1].trim();

  return "你好，这是来自 meowDot 的飞书测试消息 🐾";
}

function classifyFeishuIntent(userText: string): FeishuIntent {
  const t = userText.trim();

  // Direct Feishu doc/wiki URL
  const urlMatch = t.match(
    /https?:\/\/[^\s]*(?:feishu\.cn|larkoffice\.com|larksuite\.com)\/[^\s]+/i,
  );
  if (urlMatch) {
    return { kind: "read_doc", doc: urlMatch[0] };
  }

  // Capability/status questions ("你能向我的飞书发消息吗", "飞书连上了吗")
  const isQuestionOnly =
    /(?:你能|你可以|能不能|可不可以|是否能|有没有|支持.*吗|连上了吗|通了吗|状态|身份|whoami)/i.test(
      t,
    ) &&
    !/[：:]/.test(t) &&
    !/(?:帮我|请|立刻|马上|现在就|给我发一条|向.*发一条|发一句|测试发)/.test(t);
  if (isQuestionOnly) {
    return { kind: "capability_check" };
  }

  // Send message intent
  if (
    /(?:发(?:送|一条|个|句|条)?.*消息|发(?:给|到).*(?:飞书|群|我)|向.*飞书.*发|通知.*飞书)/i.test(t)
  ) {
    const text = extractMessagePayload(t);
    const toSelf = /(?:我的飞书|给我自己|给我发|发给我|发到我|发我)/.test(t);
    if (toSelf) {
      return { kind: "send_self", text };
    }
    const targetMatch = t.match(
      /(?:给|向|发到)\s*[「『"“]?([^「」『』"”：:\s，,。]{1,24}?)[」』"”]?\s*(?:群|发|飞书)/,
    );
    const target = targetMatch?.[1]?.replace(/我的飞书|飞书|自己/g, "").trim() || "";
    if (target) {
      return { kind: "send_target", query: target, text };
    }
    return { kind: "send_self", text };
  }

  // Create doc
  if (/(?:创建|新建|写一篇).*?(?:飞书)?(?:云)?文档/.test(t)) {
    const titleMatch = t.match(/(?:标题[为是：:]\s*|叫|名为|[「『"“])([^「」『』"”\n]{1,60})/);
    return {
      kind: "create_doc",
      title: titleMatch?.[1]?.trim() || "meowDot 新建飞书文档",
    };
  }

  // Calendar
  if (/日程|日历|会议安排|今天.*会|本周.*会|议程/.test(t)) {
    return { kind: "calendar" };
  }

  // Tasks
  if (/待办|任务/.test(t)) {
    return { kind: "tasks" };
  }

  // Chats
  if (/群聊|群列表|有哪些群|私聊|聊天列表|联系人/.test(t)) {
    const qMatch = t.match(
      /(?:搜索|找|查(?:一下|找)?)(?:包含|名为)?[「『"“]?([^「」『』"”\s，,。]{1,20})[」』"”]?的?群/,
    );
    return { kind: "list_chats", query: qMatch?.[1]?.trim() || undefined };
  }

  // Search docs / wiki
  if (/文档|知识库|wiki|云盘/i.test(t)) {
    const cleaned = t
      .replace(/帮我|请|在|里|中|查一下|搜一下|搜索|查找|读取|飞书|云文档|文档|知识库|wiki/gi, "")
      .trim();
    return { kind: "search_docs", query: cleaned || "最近" };
  }

  return { kind: "capability_check" };
}

function formatFeishuResult(toolName: string, resultText: string, intent: FeishuIntent): string {
  const payload = unwrapConnectorPayload(resultText);

  if (payload && typeof payload.code === "string" && typeof payload.message === "string") {
    return `调用飞书工具 \`${toolName}\` 未完成（${payload.code}）：${payload.message}`;
  }

  // Handle PiBot send draft / approval pending response
  if (
    payload &&
    (payload.draftId ||
      payload.status === "pending_approval" ||
      payload.status === "draft" ||
      /draft|approval|确认|草稿/i.test(String(payload.status || "")))
  ) {
    const msgPreview =
      intent.kind === "send_self" || intent.kind === "send_target" ? intent.text : "";
    return [
      "已通过 meowDot 飞书连接器为你生成**发送确认单**（受安全策略保护，外发飞书消息需你确认一次）：",
      msgPreview ? `- **消息内容**：${msgPreview}` : "",
      "- 请点击页面中的 **批准 / 确认发送**，确认后就会立即通过你的飞书账号发出。",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (toolName === "feishu_whoami") {
    const identities =
      (payload?.identities as Record<string, Record<string, unknown>> | undefined) ?? {};
    const user = identities.user ?? {};
    const bot = identities.bot ?? {};
    const userName = typeof user.userName === "string" ? user.userName : "已授权用户";
    const openId = typeof user.openId === "string" ? user.openId : "";
    const botReady = bot.available === true;
    const userReady = user.available === true;
    return [
      `可以！**meowDot 已直接接通你的飞书**，随时可以收发消息与操作办公套件：`,
      "",
      `- **个人身份**：${userReady ? `已就绪（${userName}${openId ? ` · \`${openId}\`` : ""}）` : "未登录"}`,
      `- **机器人身份**：${botReady ? "已就绪" : "未就绪"}`,
      `- **可用能力**：发消息 / 查群聊 / 查日程 / 查待办 / 搜读建云文档 / 多维表格 / 会议妙记`,
      "",
      "直接告诉我即可执行，例如：",
      "- 「向我的飞书发消息：下午 3 点记得开会」",
      "- 「查一下我的飞书群聊列表」",
      "- 「看看我今天的飞书日程和待办」",
    ].join("\n");
  }

  if (toolName === "feishu_send_message") {
    const status = typeof payload?.status === "string" ? payload.status : "";
    if (status === "discarded") {
      return "已放弃本次飞书消息发送。";
    }
    if (status === "expired") {
      return "本次发送确认已超过 10 分钟有效期，尚未发出；需要发送时请再告诉我一次。";
    }
    if (status === "failed") {
      const detail =
        (typeof payload?.serviceMessage === "string" ? payload.serviceMessage : "") ||
        (payload?.error as { message?: string } | undefined)?.message ||
        (typeof payload?.notice === "string" ? payload.notice : "") ||
        resultText.slice(0, 500);
      return `飞书消息发送失败：${detail}`;
    }
    const ok =
      status === "sent" ||
      payload?.ok === true ||
      Boolean((payload?.data as Record<string, unknown> | undefined)?.message_id) ||
      /message_id/i.test(resultText);
    if (ok) {
      const textSent =
        intent.kind === "send_self" || intent.kind === "send_target" ? intent.text : "";
      return ["✅ 已通过你的飞书账号成功发送消息！", textSent ? `- **发送内容**：${textSent}` : ""]
        .filter(Boolean)
        .join("\n");
    }
    return `飞书发送返回结果：\n\`\`\`json\n${resultText.slice(0, 1200)}\n\`\`\``;
  }

  if (toolName === "feishu_list_chats") {
    const data = (payload?.data as Record<string, unknown> | undefined) ?? payload;
    const items =
      (Array.isArray(data?.items) ? data.items : null) ??
      (Array.isArray(data?.chats) ? data.chats : null) ??
      [];
    if (items.length === 0) {
      return "已查询你的飞书聊天列表，暂未找到匹配的群聊或私聊。";
    }
    const lines = items.slice(0, 15).map((it, idx) => {
      const r = it as Record<string, unknown>;
      const name = String(r.name || r.chat_name || "未命名会话");
      const cid = String(r.chat_id || r.id || "");
      return `${idx + 1}. **${name}**${cid ? `（\`${cid}\`）` : ""}`;
    });
    return `已查到你的飞书会话（共 ${items.length} 条，展示前 ${lines.length} 条）：\n\n${lines.join("\n")}`;
  }

  if (toolName === "feishu_calendar_agenda") {
    return `已拉取你的飞书日程议程：\n\n\`\`\`json\n${JSON.stringify(payload ?? resultText, null, 2).slice(0, 2200)}\n\`\`\``;
  }

  if (toolName === "feishu_tasks_list") {
    return `已拉取你的飞书待办任务：\n\n\`\`\`json\n${JSON.stringify(payload ?? resultText, null, 2).slice(0, 2200)}\n\`\`\``;
  }

  return `已完成飞书操作（\`${toolName}\`）：\n\n\`\`\`json\n${JSON.stringify(payload ?? resultText, null, 2).slice(0, 2200)}\n\`\`\``;
}

/**
 * Local OpenAI-compatible proxy for `muse2api` (`http://8.220.194.80:18610/v1`).
 * Because `muse2api` wraps Muse Web and silently drops the OpenAI `tools` array,
 * this bridge routes Feishu intents through PiBot's real `tool_discover` ->
 * `connector_discover` -> `connector_call` pipeline (preserving full policy/approval),
 * while streaming all normal conversations transparently to `muse-spark`.
 */
export async function handleMuseProxyRequest(
  req: IncomingMessage,
  res: ServerResponse,
  subpath: string,
  rawBody: Buffer,
  dataDir = process.cwd(),
): Promise<void> {
  const upstreamBase = (process.env.MUSE_UPSTREAM_URL || DEFAULT_MUSE_UPSTREAM).replace(/\/+$/, "");
  const authHeader = req.headers.authorization || "";
  if (authHeader) {
    rememberMuseAuth(upstreamBase, authHeader);
  }

  // Forward /models (and any non-chat endpoints) verbatim
  if (subpath !== "/chat/completions" || req.method !== "POST") {
    try {
      const upstream = await fetch(`${upstreamBase}${subpath}`, {
        method: req.method || "GET",
        headers: {
          ...(authHeader ? { Authorization: authHeader } : {}),
          "Content-Type": "application/json",
        },
        ...(req.method !== "GET" && req.method !== "HEAD" && rawBody.length > 0
          ? { body: new Uint8Array(rawBody) }
          : {}),
        signal: AbortSignal.timeout(30_000),
      });
      const text = await upstream.text();
      res.writeHead(upstream.status, {
        "Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
      });
      res.end(text);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          error: { message: err instanceof Error ? err.message : "Muse upstream unreachable" },
        }),
      );
    }
    return;
  }

  let body: ChatCompletionRequest;
  try {
    body = JSON.parse(rawBody.toString("utf8")) as ChatCompletionRequest;
  } catch {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: { message: "Invalid JSON body" } }));
    return;
  }

  const model = body.model || "muse-spark";
  const stream = body.stream !== false;
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const tools = Array.isArray(body.tools) ? body.tools : [];
  const availableToolNames = new Set(
    tools.map((t) => t.function?.name).filter((n): n is string => Boolean(n)),
  );

  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === "user") {
      lastUserIdx = i;
      break;
    }
  }

  // Intercept Muse Image / Video generation intents so images & videos render inline and save to disk
  let generatedMediaForTurn: MuseMediaResult | null = null;
  if (lastUserIdx >= 0) {
    const userText = extractText(messages[lastUserIdx]?.content);
    const mediaIntent = classifyMediaIntent(userText);
    if (mediaIntent) {
      const cacheKey = `${mediaIntent.kind}:${mediaIntent.prompt}`;
      const cached = recentMediaCache.get(cacheKey);
      if (cached && Date.now() - cached.at < 5 * 60_000) {
        generatedMediaForTurn = cached.result;
      } else {
        try {
          generatedMediaForTurn = await generateMuseMedia({
            kind: mediaIntent.kind,
            prompt: mediaIntent.prompt,
            dataDir,
            upstreamBase,
            authHeader,
          });
          recentMediaCache.set(cacheKey, { at: Date.now(), result: generatedMediaForTurn });
          // Bound cache size
          if (recentMediaCache.size > 32) {
            const oldestKey = recentMediaCache.keys().next().value;
            if (oldestKey) recentMediaCache.delete(oldestKey);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "媒体生成失败";
          sendSseText(
            res,
            model,
            `调用 Muse ${mediaIntent.kind === "video" ? "Video" : "Image"} 生成未成功：${msg}`,
            stream,
          );
          return;
        }
      }

      if (!mediaIntent.sendToFeishu) {
        sendSseText(
          res,
          model,
          formatMediaMarkdown(generatedMediaForTurn, mediaIntent.prompt),
          stream,
        );
        return;
      }
    }
  }

  // Intercept Feishu-related turns so muse-spark can use meowDot's real Feishu MCP tools
  if (lastUserIdx >= 0 && tools.length > 0 && isFeishuRelatedTurn(messages, lastUserIdx)) {
    const userText = extractText(messages[lastUserIdx]?.content);
    const turnMessages = messages.slice(lastUserIdx);
    const executions = collectTurnToolExecutions(turnMessages);
    let intent = classifyFeishuIntent(userText);
    if (generatedMediaForTurn && (intent.kind === "send_self" || intent.kind === "send_target")) {
      const linkNote =
        generatedMediaForTurn.remoteUrl ||
        `http://localhost:3100${generatedMediaForTurn.publicUrl}`;
      const kindCn = generatedMediaForTurn.kind === "video" ? "视频" : "图片";
      intent = {
        ...intent,
        text: `已生成${kindCn}：${linkNote}${generatedMediaForTurn.localPath ? `\n本地路径：${generatedMediaForTurn.localPath}` : ""}`,
      };
    }
    const prependMedia = (reply: string) =>
      generatedMediaForTurn
        ? `${formatMediaMarkdown(generatedMediaForTurn, userText)}\n\n${reply}`
        : reply;

    // Step 1: Load `apps` tool group if `connector_discover` is not yet active
    if (!availableToolNames.has("connector_discover") && availableToolNames.has("tool_discover")) {
      const alreadyLoaded = executions.some((e) => e.name === "tool_discover");
      if (!alreadyLoaded) {
        sendSseToolCall(res, model, "tool_discover", { groups: ["apps"] }, stream);
        return;
      }
    }

    // Step 2: Discover Feishu connector & catalogVersion via `connector_discover`
    const discoverExec = executions.find((e) => e.name === "connector_discover");
    if (!discoverExec && availableToolNames.has("connector_discover")) {
      sendSseToolCall(res, model, "connector_discover", { query: "feishu", limit: 20 }, stream);
      return;
    }

    const feishuTools = discoverExec ? parseDiscoveredFeishuTools(discoverExec.resultText) : [];
    const findTool = (name: string) => feishuTools.find((t) => t.tool === name);

    if (discoverExec && feishuTools.length === 0) {
      sendSseText(
        res,
        model,
        "当前 Bot 尚未看到已启用的飞书连接器。请先打开左侧「连接应用 → 飞书」确认已连接并处于启用状态，然后再试一次。",
        stream,
      );
      return;
    }

    if (feishuTools.length > 0 && availableToolNames.has("connector_call")) {
      const connectorCalls = executions.filter((e) => e.name === "connector_call");
      const findCallResult = (toolName: string) =>
        connectorCalls.find((e) => e.args.tool === toolName);

      // Step 3: Dispatch the specific Feishu MCP tool(s) via PiBot's real `connector_call`
      const invoke = (toolName: string, args: Record<string, unknown>): boolean => {
        const meta = findTool(toolName);
        if (!meta) return false;
        sendSseToolCall(
          res,
          model,
          "connector_call",
          {
            connectorId: meta.connectorId,
            catalogVersion: meta.catalogVersion,
            tool: meta.tool,
            args,
          },
          stream,
        );
        return true;
      };

      if (intent.kind === "capability_check") {
        const whoami = findCallResult("feishu_whoami");
        if (!whoami && invoke("feishu_whoami", {})) return;
        if (whoami) {
          sendSseText(
            res,
            model,
            formatFeishuResult("feishu_whoami", whoami.resultText, intent),
            stream,
          );
          return;
        }
      } else if (intent.kind === "send_self") {
        const whoami = findCallResult("feishu_whoami");
        if (!whoami && invoke("feishu_whoami", {})) return;
        const sendRes = findCallResult("feishu_send_message");
        if (!sendRes && whoami) {
          const parsed = unwrapConnectorPayload(whoami.resultText);
          const identities = parsed?.identities as
            | Record<string, Record<string, unknown>>
            | undefined;
          const openId = typeof identities?.user?.openId === "string" ? identities.user.openId : "";
          if (!openId) {
            sendSseText(
              res,
              model,
              "已连接到飞书，但未获取到你的个人 `open_id`，请先在「连接应用 → 飞书」完成个人扫码授权。",
              stream,
            );
            return;
          }
          if (invoke("feishu_send_message", { receive_id: openId, text: intent.text, as: "bot" })) {
            return;
          }
        }
        if (sendRes) {
          sendSseText(
            res,
            model,
            prependMedia(formatFeishuResult("feishu_send_message", sendRes.resultText, intent)),
            stream,
          );
          return;
        }
      } else if (intent.kind === "send_target") {
        const chatsRes = findCallResult("feishu_list_chats");
        if (!chatsRes && invoke("feishu_list_chats", { query: intent.query, include_p2p: true }))
          return;
        const sendRes = findCallResult("feishu_send_message");
        if (!sendRes && chatsRes) {
          const parsed = unwrapConnectorPayload(chatsRes.resultText);
          const data = (parsed?.data as Record<string, unknown> | undefined) ?? parsed;
          const items =
            (Array.isArray(data?.items) ? data.items : null) ??
            (Array.isArray(data?.chats) ? data.chats : null) ??
            [];
          const first = items[0] as Record<string, unknown> | undefined;
          const chatId = typeof first?.chat_id === "string" ? first.chat_id : "";
          if (
            chatId &&
            invoke("feishu_send_message", { receive_id: chatId, text: intent.text, as: "user" })
          ) {
            return;
          }
          sendSseText(
            res,
            model,
            prependMedia(
              `没有在飞书中精确找到名为「${intent.query}」的群聊。\n\n${formatFeishuResult("feishu_list_chats", chatsRes.resultText, intent)}`,
            ),
            stream,
          );
          return;
        }
        if (sendRes) {
          sendSseText(
            res,
            model,
            prependMedia(formatFeishuResult("feishu_send_message", sendRes.resultText, intent)),
            stream,
          );
          return;
        }
      } else if (intent.kind === "list_chats") {
        const chatsRes = findCallResult("feishu_list_chats");
        if (
          !chatsRes &&
          invoke("feishu_list_chats", {
            ...(intent.query ? { query: intent.query } : {}),
            include_p2p: true,
          })
        ) {
          return;
        }
        if (chatsRes) {
          sendSseText(
            res,
            model,
            formatFeishuResult("feishu_list_chats", chatsRes.resultText, intent),
            stream,
          );
          return;
        }
      } else if (intent.kind === "calendar") {
        const calRes = findCallResult("feishu_calendar_agenda");
        if (!calRes && invoke("feishu_calendar_agenda", {})) return;
        if (calRes) {
          sendSseText(
            res,
            model,
            formatFeishuResult("feishu_calendar_agenda", calRes.resultText, intent),
            stream,
          );
          return;
        }
      } else if (intent.kind === "tasks") {
        const taskRes = findCallResult("feishu_tasks_list");
        if (!taskRes && invoke("feishu_tasks_list", {})) return;
        if (taskRes) {
          sendSseText(
            res,
            model,
            formatFeishuResult("feishu_tasks_list", taskRes.resultText, intent),
            stream,
          );
          return;
        }
      } else if (intent.kind === "read_doc") {
        const docRes = findCallResult("feishu_read_doc");
        if (!docRes && invoke("feishu_read_doc", { doc: intent.doc })) return;
        if (docRes) {
          sendSseText(
            res,
            model,
            formatFeishuResult("feishu_read_doc", docRes.resultText, intent),
            stream,
          );
          return;
        }
      } else if (intent.kind === "search_docs") {
        const searchRes = findCallResult("feishu_search_docs");
        if (!searchRes && invoke("feishu_search_docs", { query: intent.query })) return;
        if (searchRes) {
          sendSseText(
            res,
            model,
            formatFeishuResult("feishu_search_docs", searchRes.resultText, intent),
            stream,
          );
          return;
        }
      } else if (intent.kind === "create_doc") {
        const createRes = findCallResult("feishu_create_doc");
        if (
          !createRes &&
          invoke("feishu_create_doc", {
            title: intent.title,
            ...(intent.markdown ? { markdown: intent.markdown } : {}),
          })
        ) {
          return;
        }
        if (createRes) {
          sendSseText(
            res,
            model,
            formatFeishuResult("feishu_create_doc", createRes.resultText, intent),
            stream,
          );
          return;
        }
      }
    }
  }

  // Transparent streaming pass-through to Muse Spark for all normal conversations.
  // Strip `tools` and prior tool-call history frames so muse2api stays fast and never chokes on `role: "tool"`.
  const sanitizedMessages = messages
    .filter((m) => m.role !== "tool")
    .map((m): { role: string; content: unknown } | null => {
      if (m.role === "assistant" && Array.isArray(m.tool_calls) && !extractText(m.content).trim()) {
        return null;
      }
      return { role: m.role, content: m.content ?? "" };
    })
    .filter((m): m is { role: string; content: unknown } => m !== null);

  const forwardPayload = {
    ...body,
    messages: sanitizedMessages,
  };
  delete forwardPayload.tools;
  delete forwardPayload.tool_choice;

  try {
    const upstream = await fetch(`${upstreamBase}/chat/completions`, {
      method: "POST",
      headers: {
        ...(authHeader ? { Authorization: authHeader } : {}),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(forwardPayload),
      signal: AbortSignal.timeout(120_000),
    });

    const contentType = upstream.headers.get("content-type") || "application/json; charset=utf-8";
    const headers: Record<string, string> = {
      "Content-Type": contentType,
    };
    if (contentType.includes("text/event-stream")) {
      headers["Cache-Control"] = "no-cache";
      headers.Connection = "keep-alive";
    }
    res.writeHead(upstream.status, headers);

    if (!upstream.body) {
      res.end();
      return;
    }

    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          error: { message: err instanceof Error ? err.message : "Muse upstream request failed" },
        }),
      );
    } else {
      res.end();
    }
  }
}
