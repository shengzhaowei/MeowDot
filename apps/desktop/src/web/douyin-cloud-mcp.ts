#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
  type DouyinCloudCliStatus,
  type DouyinCloudEnvName,
  getDouyinCloudCliStatus,
  type RunDouyinCloudCliOptions,
  type RunDouyinCloudCliResult,
  runDouyinCloudCli,
} from "./douyin-cloud-cli.ts";

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = { name: "meowdot-douyin-cloud-mcp", version: "1.0.0" } as const;
const LONG_COMMAND_TIMEOUT_MS = 300_000;
const ALLOWED_ENVS = new Set<DouyinCloudEnvName>(["dev", "prod", "boe"]);

const BLOCKED_AUTH_TOKENS = new Set(["login", "logout"]);
const BLOCKED_PASSWORD_FLAGS = new Set(["-p", "--password", "--passwd", "--pwd"]);
const WRITE_SUBCOMMAND_PATTERN =
  /^(?:dockerfile|[a-z0-9_-]+:(?:deploy|push|pull|build|switch|delete|remove|create|update|set|init))$/i;
const READ_ONLY_HEAD_PATTERN = /^(?:--help|-h|--version|-v|-V|help|[a-z0-9_-]+:(?:list|info))$/i;

export interface DouyinCloudMcpDeps {
  getStatus: () => Promise<DouyinCloudCliStatus>;
  runCli: (args: string[], options?: RunDouyinCloudCliOptions) => Promise<RunDouyinCloudCliResult>;
}

export interface DouyinToolSpec {
  name: string;
  title: string;
  description: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  timeoutMs?: number;
  inputSchema: Record<string, unknown>;
  execute: (args: Record<string, unknown>, deps: DouyinCloudMcpDeps) => Promise<string>;
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number;
  result?: unknown;
  error?: { code: number; message: string };
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function optionalCwd(args: Record<string, unknown>): string | undefined {
  return optionalString(args, "cwd");
}

function normalizeStringArrayArg(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("args 必须是非空字符串数组。");
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new Error("args 中的每一项都必须是字符串。");
    }
    if (item.includes("\0")) {
      throw new Error("args 不能包含空字符。");
    }
    out.push(item);
  }
  return out;
}

function assertNoAuthOrPasswordArgs(args: readonly string[]): void {
  for (const token of args) {
    const lower = token.trim().toLowerCase();
    if (
      BLOCKED_AUTH_TOKENS.has(lower) ||
      lower.startsWith("login:") ||
      lower.startsWith("logout:")
    ) {
      throw new Error(`出于安全原因，禁止通过 MCP 工具调用认证子命令：${token}`);
    }
    if (
      BLOCKED_PASSWORD_FLAGS.has(lower) ||
      lower.startsWith("--password=") ||
      lower.startsWith("-p=") ||
      lower.startsWith("--passwd=") ||
      lower.startsWith("--pwd=")
    ) {
      throw new Error("出于安全原因，禁止通过 MCP 工具传递密码参数，请在设置页面完成登录。");
    }
  }
}

export function validateExecCliArgs(raw: unknown): string[] {
  const args = normalizeStringArrayArg(raw);
  assertNoAuthOrPasswordArgs(args);
  return args;
}

export function validateReadOnlyCliArgs(raw: unknown): string[] {
  const args = normalizeStringArrayArg(raw);
  assertNoAuthOrPasswordArgs(args);

  for (const token of args) {
    if (WRITE_SUBCOMMAND_PATTERN.test(token.trim())) {
      throw new Error(`只读通道禁止执行写入或变更子命令：${token}`);
    }
  }

  const head = args[0]?.trim() ?? "";
  if (!READ_ONLY_HEAD_PATTERN.test(head)) {
    throw new Error(
      `dycloud_cli_read 仅允许 --help、--version、help 或 *:list 等只读命令，当前命令被拒绝：${head}`,
    );
  }

  return args;
}

async function runCliCommand(
  deps: DouyinCloudMcpDeps,
  cliArgs: string[],
  options?: { cwd?: string; timeoutMs?: number },
): Promise<string> {
  const result = await deps.runCli(cliArgs, {
    ...(options?.cwd ? { cwd: options.cwd } : {}),
    ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });
  return result.stdout || result.stderr || '{"ok":true}';
}

function parseServiceSize(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const num =
    typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
  if (num === 1 || num === 2 || num === 3) {
    return String(num);
  }
  throw new Error(`无效的 service_size：${String(raw)}，仅支持 1、2 或 3。`);
}

function parseEnvParams(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return JSON.stringify(raw);
  }
  throw new Error("env_params 必须是字符串或键值对象。");
}

export const DOUYIN_CLOUD_TOOLS: readonly DouyinToolSpec[] = [
  {
    name: "dycloud_whoami",
    title: "检查抖音云 CLI 与登录状态",
    description:
      "查看本机抖音云 CLI（dycloud）安装路径、版本号、当前登录邮箱/账号状态，以及 Node.js 与 Docker 运行环境就绪情况。",
    readOnlyHint: true,
    destructiveHint: false,
    inputSchema: { type: "object", properties: {} },
    execute: async (_args, deps) => JSON.stringify(await deps.getStatus(), null, 2),
  },
  {
    name: "dycloud_env_list",
    title: "列出抖音云环境",
    description: "调用 `dycloud env:list` 列出当前账号下可用的抖音云小程序/应用与环境列表。",
    readOnlyHint: true,
    destructiveHint: false,
    inputSchema: { type: "object", properties: {} },
    execute: async (_args, deps) => runCliCommand(deps, ["env:list"]),
  },
  {
    name: "dycloud_env_switch",
    title: "切换抖音云应用与环境",
    description:
      "调用 `dycloud env:switch` 切换当前工作的小程序应用名或环境（dev / prod / boe），至少需提供 app_name 或 env 之一。",
    readOnlyHint: false,
    destructiveHint: false,
    inputSchema: {
      type: "object",
      properties: {
        app_name: { type: "string", description: "目标抖音云应用名称（可选）" },
        env: {
          type: "string",
          enum: ["dev", "prod", "boe"],
          description: "目标环境标识：dev、prod 或 boe（可选）",
        },
      },
    },
    execute: async (args, deps) => {
      const appName = optionalString(args, "app_name");
      const rawEnv = optionalString(args, "env");
      if (!appName && !rawEnv) {
        throw new Error("切换环境时至少需要提供 app_name 或 env（dev / prod / boe）。");
      }
      if (rawEnv && !ALLOWED_ENVS.has(rawEnv as DouyinCloudEnvName)) {
        throw new Error(`不支持的环境标识：${rawEnv}，仅支持 dev / prod / boe。`);
      }
      const cliArgs = ["env:switch"];
      if (appName) cliArgs.push("--app-name", appName);
      if (rawEnv) cliArgs.push("--env", rawEnv);
      return runCliCommand(deps, cliArgs);
    },
  },
  {
    name: "dycloud_container_list",
    title: "列出抖音云容器服务",
    description: "调用 `dycloud container:list` 查看当前环境下的云托管容器服务列表。",
    readOnlyHint: true,
    destructiveHint: false,
    inputSchema: { type: "object", properties: {} },
    execute: async (_args, deps) => runCliCommand(deps, ["container:list"]),
  },
  {
    name: "dycloud_container_build",
    title: "构建抖音云容器镜像",
    description:
      "调用 `dycloud container:build` 在指定目录中构建容器服务镜像（需本地 Docker 就绪）。",
    readOnlyHint: false,
    destructiveHint: false,
    timeoutMs: LONG_COMMAND_TIMEOUT_MS,
    inputSchema: {
      type: "object",
      properties: {
        service_name: { type: "string", description: "容器服务名称（可选）" },
        cwd: { type: "string", description: "项目工作目录绝对路径（可选）" },
      },
    },
    execute: async (args, deps) => {
      const cliArgs = ["container:build"];
      const serviceName = optionalString(args, "service_name");
      if (serviceName) cliArgs.push("--service-name", serviceName);
      return runCliCommand(deps, cliArgs, {
        cwd: optionalCwd(args),
        timeoutMs: LONG_COMMAND_TIMEOUT_MS,
      });
    },
  },
  {
    name: "dycloud_container_pull",
    title: "拉取抖音云容器镜像",
    description: "调用 `dycloud container:pull` 从抖音云镜像仓库拉取容器服务镜像。",
    readOnlyHint: false,
    destructiveHint: false,
    timeoutMs: LONG_COMMAND_TIMEOUT_MS,
    inputSchema: {
      type: "object",
      properties: {
        service_name: { type: "string", description: "容器服务名称（可选）" },
        cwd: { type: "string", description: "项目工作目录绝对路径（可选）" },
      },
    },
    execute: async (args, deps) => {
      const cliArgs = ["container:pull"];
      const serviceName = optionalString(args, "service_name");
      if (serviceName) cliArgs.push("--service-name", serviceName);
      return runCliCommand(deps, cliArgs, {
        cwd: optionalCwd(args),
        timeoutMs: LONG_COMMAND_TIMEOUT_MS,
      });
    },
  },
  {
    name: "dycloud_container_push",
    title: "推送抖音云容器镜像",
    description: "调用 `dycloud container:push` 将本地 Docker 镜像推送至抖音云容器服务仓库。",
    readOnlyHint: false,
    destructiveHint: false,
    timeoutMs: LONG_COMMAND_TIMEOUT_MS,
    inputSchema: {
      type: "object",
      properties: {
        service_name: { type: "string", description: "容器服务名称（可选）" },
        image_id: { type: "string", description: "本地 Docker 镜像 ID（可选）" },
        tag: { type: "string", description: "镜像版本号 tag（可选）" },
        remark: { type: "string", description: "镜像版本备注（可选）" },
        cwd: { type: "string", description: "项目工作目录绝对路径（可选）" },
      },
    },
    execute: async (args, deps) => {
      const cliArgs = ["container:push"];
      const serviceName = optionalString(args, "service_name");
      const imageId = optionalString(args, "image_id");
      const tag = optionalString(args, "tag");
      const remark = optionalString(args, "remark");
      if (serviceName) cliArgs.push("--service-name", serviceName);
      if (imageId) cliArgs.push("--image-id", imageId);
      if (tag) cliArgs.push("--tag", tag);
      if (remark) cliArgs.push("--remark", remark);
      return runCliCommand(deps, cliArgs, {
        cwd: optionalCwd(args),
        timeoutMs: LONG_COMMAND_TIMEOUT_MS,
      });
    },
  },
  {
    name: "dycloud_container_deploy",
    title: "部署抖音云容器服务",
    description:
      "调用 `dycloud container:deploy` 发布容器服务新版本（高风险生产变更，执行前请向用户确认目标环境、服务名与镜像版本）。",
    readOnlyHint: false,
    destructiveHint: true,
    timeoutMs: LONG_COMMAND_TIMEOUT_MS,
    inputSchema: {
      type: "object",
      properties: {
        service_name: { type: "string", description: "容器服务名称（可选）" },
        tag: { type: "string", description: "要发布的镜像 tag（映射为 -t）" },
        note: { type: "string", description: "发布说明/版本备注（映射为 -n）" },
        env_params: {
          description: "环境变量配置字符串或 JSON 键值对象（映射为 --env-params）",
          oneOf: [{ type: "string" }, { type: "object" }],
        },
        service_size: {
          type: "integer",
          enum: [1, 2, 3],
          description: "实例规格档位（1 / 2 / 3，映射为 --service-size）",
        },
        no_confirm: {
          type: "boolean",
          description: "是否跳过交互确认（映射为 --no-confirm）",
        },
        cwd: { type: "string", description: "项目工作目录绝对路径（可选）" },
      },
    },
    execute: async (args, deps) => {
      const cliArgs = ["container:deploy"];
      const serviceName = optionalString(args, "service_name");
      const tag = optionalString(args, "tag");
      const note = optionalString(args, "note");
      const envParams = parseEnvParams(args.env_params);
      const serviceSize = parseServiceSize(args.service_size);
      if (serviceName) cliArgs.push("--service-name", serviceName);
      if (tag) cliArgs.push("-t", tag);
      if (note) cliArgs.push("-n", note);
      if (envParams) cliArgs.push("--env-params", envParams);
      if (serviceSize) cliArgs.push("--service-size", serviceSize);
      if (args.no_confirm === true) cliArgs.push("--no-confirm");
      return runCliCommand(deps, cliArgs, {
        cwd: optionalCwd(args),
        timeoutMs: LONG_COMMAND_TIMEOUT_MS,
      });
    },
  },
  {
    name: "dycloud_function_list",
    title: "列出抖音云函数",
    description: "调用 `dycloud function:list` 查看当前环境下的云函数列表。",
    readOnlyHint: true,
    destructiveHint: false,
    inputSchema: { type: "object", properties: {} },
    execute: async (_args, deps) => runCliCommand(deps, ["function:list"]),
  },
  {
    name: "dycloud_function_pull",
    title: "拉取抖音云函数代码",
    description: "调用 `dycloud function:pull` 拉取云函数代码到本地目录。",
    readOnlyHint: false,
    destructiveHint: false,
    inputSchema: {
      type: "object",
      properties: {
        dir: { type: "string", description: "拉取目标目录（映射为 --dir）" },
        service_name: { type: "string", description: "云函数服务名称（映射为 --service-name）" },
        cover: { type: "boolean", description: "是否覆盖已有文件（映射为 --cover）" },
        cwd: { type: "string", description: "项目工作目录绝对路径（可选）" },
      },
    },
    execute: async (args, deps) => {
      const cliArgs = ["function:pull"];
      const dir = optionalString(args, "dir");
      const serviceName = optionalString(args, "service_name");
      if (dir) cliArgs.push("--dir", dir);
      if (serviceName) cliArgs.push("--service-name", serviceName);
      if (args.cover === true) cliArgs.push("--cover");
      return runCliCommand(deps, cliArgs, { cwd: optionalCwd(args) });
    },
  },
  {
    name: "dycloud_function_deploy",
    title: "部署抖音云函数",
    description:
      "调用 `dycloud function:deploy` 发布云函数代码（高风险变更，执行前请向用户确认目标环境与服务）。",
    readOnlyHint: false,
    destructiveHint: true,
    timeoutMs: LONG_COMMAND_TIMEOUT_MS,
    inputSchema: {
      type: "object",
      properties: {
        service_name: { type: "string", description: "云函数服务名称（映射为 --service-name）" },
        cwd: { type: "string", description: "项目工作目录绝对路径（可选）" },
      },
    },
    execute: async (args, deps) => {
      const cliArgs = ["function:deploy"];
      const serviceName = optionalString(args, "service_name");
      if (serviceName) cliArgs.push("--service-name", serviceName);
      return runCliCommand(deps, cliArgs, {
        cwd: optionalCwd(args),
        timeoutMs: LONG_COMMAND_TIMEOUT_MS,
      });
    },
  },
  {
    name: "dycloud_dockerfile_generate",
    title: "生成抖音云 Dockerfile",
    description: "调用 `dycloud dockerfile` 在指定项目目录中生成标准 Dockerfile。",
    readOnlyHint: false,
    destructiveHint: false,
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string", description: "项目工作目录绝对路径（可选）" },
      },
    },
    execute: async (args, deps) => runCliCommand(deps, ["dockerfile"], { cwd: optionalCwd(args) }),
  },
  {
    name: "dycloud_cli_read",
    title: "执行只读抖音云 CLI 检查命令",
    description:
      "只读 escape hatch，仅允许执行 `--help`、`--version`、`help` 或 `*:list` 等只读检查命令；严格拒绝 login/logout、密码参数及任何写入/部署子命令。",
    readOnlyHint: true,
    destructiveHint: false,
    inputSchema: {
      type: "object",
      required: ["args"],
      properties: {
        args: {
          type: "array",
          items: { type: "string" },
          description: "传给 dycloud 的只读参数数组（不含 dycloud 本身）",
        },
      },
    },
    execute: async (args, deps) => {
      const cliArgs = validateReadOnlyCliArgs(args.args);
      return runCliCommand(deps, cliArgs);
    },
  },
  {
    name: "dycloud_cli_exec",
    title: "执行自定义抖音云 CLI 命令（非认证）",
    description:
      "通用 dycloud 命令 escape hatch，可执行任意非认证子命令；严格拦截 login、logout 与 --password / -p 参数，防止凭据经由模型工具泄露。",
    readOnlyHint: false,
    destructiveHint: true,
    timeoutMs: LONG_COMMAND_TIMEOUT_MS,
    inputSchema: {
      type: "object",
      required: ["args"],
      properties: {
        args: {
          type: "array",
          items: { type: "string" },
          description: "传给 dycloud 的参数数组（不含 dycloud 本身）",
        },
        cwd: { type: "string", description: "项目工作目录绝对路径（可选）" },
      },
    },
    execute: async (args, deps) => {
      const cliArgs = validateExecCliArgs(args.args);
      return runCliCommand(deps, cliArgs, {
        cwd: optionalCwd(args),
        timeoutMs: LONG_COMMAND_TIMEOUT_MS,
      });
    },
  },
];

const TOOL_MAP = new Map<string, DouyinToolSpec>(
  DOUYIN_CLOUD_TOOLS.map((tool) => [tool.name, tool]),
);

const DEFAULT_DEPS: DouyinCloudMcpDeps = {
  getStatus: () => getDouyinCloudCliStatus(),
  runCli: (args, options) => runDouyinCloudCli(args, options),
};

export function createDouyinCloudMcpHandler(
  deps?: Partial<DouyinCloudMcpDeps>,
): (msg: JsonRpcRequest) => Promise<JsonRpcResponse | null> {
  const resolvedDeps: DouyinCloudMcpDeps = {
    getStatus: deps?.getStatus ?? DEFAULT_DEPS.getStatus,
    runCli: deps?.runCli ?? DEFAULT_DEPS.runCli,
  };

  return async (msg: JsonRpcRequest): Promise<JsonRpcResponse | null> => {
    const { id, method, params } = msg;
    if (id === undefined || id === null) return null;

    try {
      if (method === "initialize") {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        };
      }

      if (method === "ping") {
        return { jsonrpc: "2.0", id, result: {} };
      }

      if (method === "tools/list") {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            tools: DOUYIN_CLOUD_TOOLS.map(
              ({ name, description, inputSchema, title, readOnlyHint, destructiveHint }) => ({
                name,
                description,
                inputSchema,
                annotations: { title, readOnlyHint, destructiveHint },
              }),
            ),
          },
        };
      }

      if (method === "tools/call") {
        const toolName = typeof params?.name === "string" ? params.name : "";
        const spec = TOOL_MAP.get(toolName);
        if (!spec) {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: `未知抖音云工具：${toolName}` }],
            },
          };
        }

        const rawArgs = params?.arguments;
        if (
          rawArgs !== undefined &&
          (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))
        ) {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: "工具参数 arguments 必须是 JSON 对象。" }],
            },
          };
        }

        try {
          const text = await spec.execute(
            (rawArgs as Record<string, unknown> | undefined) ?? {},
            resolvedDeps,
          );
          return {
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text }],
            },
          };
        } catch (err) {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
            },
          };
        }
      }

      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${String(method ?? "")}` },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
      };
    }
  };
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const argvPath = realpathSync(resolve(entry));
    const selfPath = realpathSync(fileURLToPath(import.meta.url));
    return process.platform === "win32"
      ? argvPath.toLowerCase() === selfPath.toLowerCase()
      : argvPath === selfPath;
  } catch {
    const argvPath = resolve(entry);
    const selfPath = resolve(fileURLToPath(import.meta.url));
    return process.platform === "win32"
      ? argvPath.toLowerCase() === selfPath.toLowerCase()
      : argvPath === selfPath;
  }
}

function startStdioServer(): void {
  const handleRequest = createDouyinCloudMcpHandler();
  const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      return;
    }
    void handleRequest(parsed).then((response) => {
      if (response !== null) {
        process.stdout.write(`${JSON.stringify(response)}\n`);
      }
    });
  });
}

if (isMainModule()) {
  startStdioServer();
}
