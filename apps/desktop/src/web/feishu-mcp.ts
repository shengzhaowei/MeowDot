#!/usr/bin/env node
/**
 * Unified Feishu (飞书 / Lark) Stdio MCP Server for meowDot (Trae 3-layer architecture):
 *  - Layer 1 (Binary): Auto-discovers local `lark-cli` (no secret exposure to the LLM)
 *  - Layer 2 (Knowledge): Exposes `feishu_skill_read` to load all 27 official `lark-*` SKILL.md guides on demand
 *  - Layer 3 (Adapter): High-frequency `+shortcut` tools + `feishu_cli_read` / `feishu_cli_write` escape hatch
 *    covering all 200+ Feishu APIs, with proper `--as user|bot`, `stdin_json`, and exit-10 high-risk gate handling.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const PROTOCOL_VERSION = "2024-11-05";
const MODE = (process.env.FEISHU_MODE || "cli").trim(); // "cli" | "direct"
const APP_ID = (process.env.FEISHU_APP_ID || "").trim();
const APP_SECRET = (process.env.FEISHU_APP_SECRET || "").trim();
const RAW_DOMAIN = (process.env.FEISHU_DOMAIN || "https://open.feishu.cn")
  .trim()
  .replace(/\/+$/, "");
const BASE_URL = RAW_DOMAIN.startsWith("http") ? RAW_DOMAIN : `https://${RAW_DOMAIN}`;

function resolveLarkCli(): string | null {
  const fromEnv = process.env.LARK_CLI_BIN?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  const home = homedir();
  const exe = process.platform === "win32" ? "lark-cli.exe" : "lark-cli";

  for (const traeRoot of [
    join(home, ".trae-cn", "plugins", "trae-remote-official", "lark"),
    join(home, ".trae", "plugins", "trae-remote-official", "lark"),
  ]) {
    if (existsSync(traeRoot)) {
      try {
        const versions = readdirSync(traeRoot)
          .filter((name) => !name.startsWith("."))
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const ver of versions) {
          const candidate = join(traeRoot, ver, "bin", exe);
          if (existsSync(candidate)) return candidate;
        }
      } catch {
        // Ignore unreadable directory
      }
    }
  }

  const candidates = [
    join(home, ".local", "bin", exe),
    join(home, ".lark-cli", "bin", exe),
    ...(process.env.APPDATA ? [join(process.env.APPDATA, "npm", "lark-cli.cmd")] : []),
    "/usr/local/bin/lark-cli",
    "/opt/homebrew/bin/lark-cli",
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

function callLarkCli(
  args: string[],
  options?: { timeoutMs?: number; stdinText?: string },
): Promise<string> {
  const bin = resolveLarkCli();
  if (!bin) {
    return Promise.reject(
      new Error("未找到本机飞书 CLI（lark-cli），请前往「连接应用 → 飞书」完成一键授权。"),
    );
  }
  const timeoutMs = options?.timeoutMs ?? 45_000;
  const home = homedir();
  const platformEnv: Record<string, string> =
    process.platform === "win32"
      ? {
          USERPROFILE: process.env.USERPROFILE || home,
          HOME: process.env.HOME || home,
          LOCALAPPDATA: process.env.LOCALAPPDATA || join(home, "AppData", "Local"),
          APPDATA: process.env.APPDATA || join(home, "AppData", "Roaming"),
          TEMP: process.env.TEMP || join(home, "AppData", "Local", "Temp"),
          TMP: process.env.TMP || join(home, "AppData", "Local", "Temp"),
          SystemRoot: process.env.SystemRoot || "C:\\Windows",
          WINDIR: process.env.WINDIR || "C:\\Windows",
        }
      : {
          HOME: process.env.HOME || home,
        };
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...platformEnv, NO_COLOR: "1" },
    });

    let stdout = "";
    let stderr = "";
    const maxBytes = 8 * 1024 * 1024;

    child.stdout.on("data", (d: Buffer) => {
      if (stdout.length < maxBytes) stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      if (stderr.length < maxBytes) stderr += d.toString("utf8");
    });

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`lark-cli 执行超时 (${timeoutMs}ms)`));
    }, timeoutMs);

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      const out = stdout.trim();
      const errOut = stderr.trim();
      if (code === 0) {
        resolve(out || errOut || '{"ok":true}');
        return;
      }
      // lark-shared rule: exit code 10 is high-risk confirmation gate, NOT a fatal crash!
      if (code === 10) {
        resolve(
          JSON.stringify(
            {
              ok: false,
              exitCode: 10,
              confirmation_required: true,
              message:
                "该飞书操作触发高风险确认门禁（exit 10）。请先向用户展示操作内容和参数，取得明确同意后再按提示追加确认参数重试。",
              raw: out || errOut,
            },
            null,
            2,
          ),
        );
        return;
      }
      reject(new Error([out, errOut].filter(Boolean).join("\n") || `lark-cli 退出码 ${code}`));
    });

    if (options?.stdinText) {
      child.stdin.write(options.stdinText);
    }
    child.stdin.end();
  });
}

/* ---------- Fallback Direct OpenAPI helpers ---------- */
let cachedToken: { token: string; expiresAt: number } | null = null;

async function getTenantAccessToken(): Promise<string> {
  if (!APP_ID || !APP_SECRET) throw new Error("未配置 FEISHU_APP_ID 或 FEISHU_APP_SECRET。");
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt - 120_000 > now) return cachedToken.token;
  const res = await fetch(`${BASE_URL}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ app_id: APP_ID, app_secret: APP_SECRET }),
  });
  const data = (await res.json()) as {
    code?: number;
    msg?: string;
    tenant_access_token?: string;
    expire?: number;
  };
  if (!res.ok || data.code !== 0 || !data.tenant_access_token) {
    throw new Error(
      `飞书鉴权失败 (code=${data.code ?? res.status}): ${data.msg || res.statusText}`,
    );
  }
  cachedToken = { token: data.tenant_access_token, expiresAt: now + (data.expire ?? 7200) * 1000 };
  return cachedToken.token;
}

async function feishuApi(
  method: "GET" | "POST",
  path: string,
  options?: { query?: Record<string, string | number | undefined>; body?: unknown },
): Promise<unknown> {
  const token = await getTenantAccessToken();
  const url = new URL(`${BASE_URL}${path}`);
  if (options?.query) {
    for (const [k, v] of Object.entries(options.query)) {
      if (v !== undefined && String(v).length > 0) url.searchParams.set(k, String(v));
    }
  }
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const payload = (await res.json()) as { code?: number; msg?: string; data?: unknown };
  if (!res.ok || payload.code !== 0) {
    throw new Error(
      `飞书接口错误 code=${payload.code ?? res.status}: ${payload.msg || res.statusText}`,
    );
  }
  return payload.data ?? payload;
}

interface McpToolDef {
  name: string;
  title: string;
  description: string;
  readOnlyHint: boolean;
  inputSchema: Record<string, unknown>;
}

const CLI_TOOLS: McpToolDef[] = [
  {
    name: "feishu_whoami",
    title: "检查飞书授权与身份",
    description: "查看当前飞书 CLI 的 user / bot 双身份授权状态与可用能力。",
    readOnlyHint: true,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "feishu_skill_read",
    title: "查阅飞书官方领域技能手册（27 个技能）",
    description:
      "列出或读取 lark-cli 内置的 27 份官方领域指南（不传 name 返回技能列表；传如 lark-im / lark-doc / lark-wiki / lark-base / lark-sheets / lark-calendar / lark-minutes / lark-task / lark-approval / lark-mail / lark-drive / lark-shared 读取完整用法）。执行不熟悉的飞书领域操作前优先调用。",
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description:
            "可选技能名（例如 lark-im、lark-base、lark-calendar）；留空则列出全部 27 个技能",
        },
      },
    },
  },
  {
    name: "feishu_list_chats",
    title: "列出或搜索飞书群聊/单聊",
    description: "列出或按关键词搜索飞书群聊与私聊（返回 chat_id、群名与描述）。",
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "按群名关键词筛选（可选）" },
        include_p2p: { type: "boolean", description: "是否包含单聊（仅 user 身份有效）" },
        as: { type: "string", enum: ["user", "bot"], description: "执行身份（默认 auto）" },
      },
    },
  },
  {
    name: "feishu_search_messages",
    title: "搜索飞书聊天记录",
    description: "按关键词或群聊搜索飞书历史聊天消息。",
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", description: "消息搜索关键词" },
        chat_id: { type: "string", description: "限定某个群聊 chat_id（可选）" },
        as: { type: "string", enum: ["user", "bot"], description: "执行身份（可选）" },
      },
    },
  },
  {
    name: "feishu_send_message",
    title: "发送飞书消息",
    description: "向飞书群聊（chat_id）或用户（open_id）发送文本消息。",
    readOnlyHint: false,
    inputSchema: {
      type: "object",
      required: ["receive_id", "text"],
      properties: {
        receive_id: {
          type: "string",
          description: "目标 chat_id（oc_ 开头）或用户 open_id（ou_ 开头）",
        },
        text: { type: "string", description: "消息文本内容" },
        as: {
          type: "string",
          enum: ["user", "bot"],
          description: "以个人身份(user)还是机器人(bot)发送",
        },
      },
    },
  },
  {
    name: "feishu_search_docs",
    title: "搜索飞书云文档与知识库",
    description: "全文检索飞书云文档（Docx）、知识库（Wiki）与表格。",
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", description: "搜索关键词" },
      },
    },
  },
  {
    name: "feishu_read_doc",
    title: "读取飞书云文档内容",
    description: "通过文档 URL 或 document_id 读取飞书云文档正文。",
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      required: ["doc"],
      properties: {
        doc: { type: "string", description: "飞书文档 URL 或 document_id" },
      },
    },
  },
  {
    name: "feishu_create_doc",
    title: "创建飞书云文档",
    description: "创建一篇新的飞书云文档，可选直接写入 Markdown 正文。",
    readOnlyHint: false,
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string", description: "文档标题" },
        markdown: { type: "string", description: "可选 Markdown 正文" },
      },
    },
  },
  {
    name: "feishu_calendar_agenda",
    title: "查看飞书日程安排",
    description: "以用户身份查询飞书日程议程（今天/本周/指定日期范围）。",
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      properties: {
        start: { type: "string", description: "可选起始时间（如 2026-11-28）" },
        end: { type: "string", description: "可选结束时间" },
      },
    },
  },
  {
    name: "feishu_tasks_list",
    title: "查看我的飞书待办任务",
    description: "列出当前飞书用户的待办任务清单。",
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      properties: {
        completed: { type: "boolean", description: "是否筛选已完成任务（可选）" },
      },
    },
  },
  {
    name: "feishu_cli_read",
    title: "执行只读飞书 CLI 命令（全 200+ 接口）",
    description:
      '万能只读 lark-cli 通道，覆盖 im/docs/wiki/drive/base/sheets/slides/calendar/vc/minutes/note/task/approval/mail/contact/okr/schema/api。先跑 ["<domain>", "--help"] 或 ["schema", "<method>"]，再调用对应 +shortcut。',
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      required: ["args"],
      properties: {
        args: {
          type: "array",
          items: { type: "string" },
          description: "传给 lark-cli 的参数数组（不含 lark-cli 本身）",
        },
      },
    },
  },
  {
    name: "feishu_cli_write",
    title: "执行写入类飞书 CLI 命令（全 200+ 接口）",
    description:
      "万能写入 lark-cli 通道（发消息、建日程、写多维表格/电子表格、建任务、发起审批、发邮件等）。大 JSON 优先传 stdin_json；若返回 exitCode=10，必须先向用户确认再追加确认参数重试。",
    readOnlyHint: false,
    inputSchema: {
      type: "object",
      required: ["args"],
      properties: {
        args: {
          type: "array",
          items: { type: "string" },
          description: "传给 lark-cli 的参数数组（不含 lark-cli 本身）",
        },
        stdin_json: {
          type: "string",
          description: "可选通过 stdin 传入的 JSON 内容（适合大体积参数）",
        },
      },
    },
  },
];

const BLOCKED_SUBCOMMANDS = new Set(["auth", "config", "update", "profile"]);

function sanitizeCliArgs(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("args 必须是非空字符串数组");
  const args = raw.map((x) => String(x));
  if (BLOCKED_SUBCOMMANDS.has(args[0] || "")) {
    throw new Error(`出于安全原因，禁止通过工具直接调用 lark-cli ${args[0]}`);
  }
  return args;
}

function appendAsFlag(cliArgs: string[], asVal: unknown) {
  if (asVal === "user" || asVal === "bot") {
    cliArgs.push("--as", asVal);
  }
}

async function executeCliTool(name: string, args: Record<string, unknown>): Promise<string> {
  switch (name) {
    case "feishu_whoami":
      return callLarkCli(["auth", "status"]);
    case "feishu_skill_read": {
      const skillName = typeof args.name === "string" ? args.name.trim() : "";
      if (!skillName) return callLarkCli(["skills", "list"]);
      return callLarkCli(["skills", "read", skillName]);
    }
    case "feishu_list_chats": {
      const q = typeof args.query === "string" ? args.query.trim() : "";
      const cliArgs = q ? ["im", "+chat-search", "--query", q] : ["im", "+chat-list"];
      if (!q && args.include_p2p === true) cliArgs.push("--types=p2p,group");
      appendAsFlag(cliArgs, args.as);
      return callLarkCli(cliArgs);
    }
    case "feishu_search_messages": {
      const q = String(args.query || "").trim();
      if (!q) throw new Error("缺少搜索关键词 query");
      const cliArgs = ["im", "+messages-search", "--query", q];
      if (typeof args.chat_id === "string" && args.chat_id.trim()) {
        cliArgs.push("--chat-id", args.chat_id.trim());
      }
      appendAsFlag(cliArgs, args.as);
      return callLarkCli(cliArgs);
    }
    case "feishu_send_message": {
      const receiveId = String(args.receive_id || "").trim();
      const text = String(args.text || "").trim();
      if (!receiveId || !text) throw new Error("receive_id 和 text 不能为空");
      const idFlag = receiveId.startsWith("ou_") ? "--user-id" : "--chat-id";
      const baseArgs = ["im", "+messages-send", idFlag, receiveId, "--text", text];
      const cliArgs = [...baseArgs];
      appendAsFlag(cliArgs, args.as);
      try {
        return await callLarkCli(cliArgs);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // If user identity lacks `im:message.send_as_user`, seamlessly fall back to bot identity
        if (args.as !== "bot" && /im:message\.send_as_user|missing_scope/i.test(msg)) {
          return await callLarkCli([...baseArgs, "--as", "bot"]);
        }
        throw err;
      }
    }
    case "feishu_search_docs": {
      const q = String(args.query || "").trim();
      if (!q) throw new Error("缺少搜索关键词 query");
      return callLarkCli(["docs", "+search", "--query", q]);
    }
    case "feishu_read_doc": {
      const doc = String(args.doc || "").trim();
      if (!doc) throw new Error("缺少文档 URL 或 document_id");
      return callLarkCli(["docs", "+fetch", "--doc", doc]);
    }
    case "feishu_create_doc": {
      const title = String(args.title || "").trim();
      if (!title) throw new Error("缺少文档标题 title");
      const cliArgs = ["docs", "+create", "--title", title];
      if (typeof args.markdown === "string" && args.markdown.trim()) {
        cliArgs.push("--markdown", args.markdown.trim());
      }
      return callLarkCli(cliArgs);
    }
    case "feishu_calendar_agenda": {
      const cliArgs = ["calendar", "+agenda"];
      if (typeof args.start === "string" && args.start.trim())
        cliArgs.push("--start", args.start.trim());
      if (typeof args.end === "string" && args.end.trim()) cliArgs.push("--end", args.end.trim());
      return callLarkCli(cliArgs);
    }
    case "feishu_tasks_list": {
      const cliArgs = ["task", "+get-my-tasks"];
      if (typeof args.completed === "boolean") {
        cliArgs.push("--completed", String(args.completed));
      }
      return callLarkCli(cliArgs);
    }
    case "feishu_cli_read":
      return callLarkCli(sanitizeCliArgs(args.args));
    case "feishu_cli_write":
      return callLarkCli(sanitizeCliArgs(args.args), {
        stdinText: typeof args.stdin_json === "string" ? args.stdin_json : undefined,
      });
    default:
      throw new Error(`未知飞书工具: ${name}`);
  }
}

async function executeDirectTool(name: string, args: Record<string, unknown>): Promise<string> {
  switch (name) {
    case "feishu_whoami":
      return JSON.stringify({ mode: "direct", appId: APP_ID, domain: BASE_URL });
    case "feishu_list_chats":
      return JSON.stringify(
        await feishuApi("GET", "/open-apis/im/v1/chats", { query: { page_size: 30 } }),
        null,
        2,
      );
    case "feishu_send_message": {
      const receiveId = String(args.receive_id || "").trim();
      const text = String(args.text || "").trim();
      const receiveIdType = receiveId.startsWith("ou_") ? "open_id" : "chat_id";
      return JSON.stringify(
        await feishuApi("POST", "/open-apis/im/v1/messages", {
          query: { receive_id_type: receiveIdType },
          body: { receive_id: receiveId, msg_type: "text", content: JSON.stringify({ text }) },
        }),
        null,
        2,
      );
    }
    case "feishu_read_doc": {
      const doc = String(args.doc || "").trim();
      return JSON.stringify(
        await feishuApi(
          "GET",
          `/open-apis/docx/v1/documents/${encodeURIComponent(doc)}/raw_content`,
        ),
        null,
        2,
      );
    }
    case "feishu_create_doc": {
      const title = String(args.title || "").trim();
      return JSON.stringify(
        await feishuApi("POST", "/open-apis/docx/v1/documents", { body: { title } }),
        null,
        2,
      );
    }
    default:
      throw new Error(
        "当前为手工 AppSecret 精简模式，请切换至「飞书扫码授权」以解锁全量 20+ 域工具。",
      );
  }
}

function send(message: Record<string, unknown>) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handleRequest(msg: {
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}) {
  const { id, method, params } = msg;
  if (id === undefined || id === null) return;

  try {
    if (method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: "meowdot-feishu-mcp", version: "2.1.0" },
        },
      });
      return;
    }
    if (method === "ping") {
      send({ jsonrpc: "2.0", id, result: {} });
      return;
    }
    if (method === "tools/list") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          tools: CLI_TOOLS.map(({ readOnlyHint, title, ...rest }) => ({
            ...rest,
            annotations: { title, readOnlyHint, destructiveHint: false },
          })),
        },
      });
      return;
    }
    if (method === "tools/call") {
      const toolName = String(params?.name || "");
      const toolArgs =
        params?.arguments && typeof params.arguments === "object"
          ? (params.arguments as Record<string, unknown>)
          : {};
      try {
        const text =
          MODE === "direct"
            ? await executeDirectTool(toolName, toolArgs)
            : await executeCliTool(toolName, toolArgs);
        send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } });
      } catch (err) {
        send({
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
          },
        });
      }
      return;
    }
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (err) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
    });
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed: { id?: string | number | null; method?: string; params?: Record<string, unknown> };
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return;
  }
  void handleRequest(parsed);
});
