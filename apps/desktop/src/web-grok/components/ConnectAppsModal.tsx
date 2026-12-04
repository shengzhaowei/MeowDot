import type { BuiltinApp, Connector, PluginInstallation, PluginSummary } from "@pibot/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GrokPeer } from "../rpc-client.tsx";
import {
  DOUYIN_CLOUD_PLUGIN_ID,
  DOUYIN_CLOUD_SKILL,
  type DouyinCloudCliStatusView,
  DouyinCloudLogo,
  DouyinCloudPanel,
} from "./DouyinCloudPanel.tsx";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  ExternalArrowIcon,
  RefreshIcon,
  SearchIcon,
} from "./GrokIcons.tsx";

interface ConnectAppsModalProps {
  open: boolean;
  peer: GrokPeer | null;
  onClose(): void;
  onOpenBotTemplates(): void;
}

interface SkillRow {
  skillId: string;
  name: string;
  description: string;
  enabled: boolean;
}

interface LarkCliStatus {
  installed: boolean;
  binPath: string | null;
  version?: string;
  appId?: string;
  brand?: string;
  botReady: boolean;
  userReady: boolean;
  userName?: string;
  note?: string;
  nodeExec: string;
  scriptPath: string;
}

interface LarkQrSession {
  sessionId: string;
  kind: "login" | "init";
  status: "pending" | "success" | "error";
  verificationUrl?: string;
  userCode?: string;
  qrDataUrl?: string;
  error?: string;
}

interface GoogleNotebookStatus {
  authorized: boolean;
  hasRefreshToken: boolean;
  projectId: string;
  expiresAt: number | null;
  updatedAt: string | null;
  gcloud: { available: boolean; projectId?: string };
  nodeExec: string;
  scriptPath: string;
  dataDir: string;
  mcpUrl: string;
  redirectUri: string;
}

interface GoogleNotebookOAuthSessionView {
  sessionId: string;
  authUrl?: string;
  status: "pending" | "success" | "error";
  error?: string;
}

const CATEGORIES = [
  "全部",
  "效率与知识库",
  "通信协作",
  "开发与云服务",
  "内置应用",
  "MCP 连接器",
  "技能",
] as const;
const FEISHU_PLUGIN_ID = "feishu.app";
const GOOGLE_NOTEBOOK_PLUGIN_ID = "google.notebook";
const GOOGLE_NOTEBOOK_DOCS_URL =
  "https://developers.google.com/notebook/docs/mcp#other-mcp-clients";

const FEISHU_CAPABILITIES = [
  "收发与搜索消息",
  "云文档 / Wiki 知识库",
  "多维表格 / 电子表格",
  "日程与会议妙记",
  "待办任务与审批",
  "云盘与邮件",
];

const GOOGLE_NOTEBOOK_CAPABILITIES = [
  "列出与检索笔记本",
  "创建与更新笔记本",
  "导入网页 URL 资料",
  "导入 YouTube 视频",
  "导入纯文本 / Markdown",
  "自动续期 Google OAuth",
];

const GOOGLE_NOTEBOOK_SKILL = {
  name: "google-notebook-mcp",
  description:
    "当用户需要查询、创建、更新 Google NotebookLM 笔记本，或向笔记本导入网页链接、YouTube 视频、纯文本或 Markdown 资料时使用本指南。",
  body: `# Google NotebookLM 官方 MCP 操作准则

## 可用能力（官方端点 \`https://notebook.googleapis.com/mcp\`）
- **查看与检索笔记本**：优先调用 \`list_notebooks\` 列出用户的笔记本，再用 \`get_notebook\` 获取指定笔记本详情与来源列表。
- **创建与更新笔记本**：调用 \`create_notebook\` 新建笔记本，调用 \`update_notebook\` 修改标题或信息。
- **添加研究资料来源**：调用 \`create_source\` 向指定笔记本导入网页 URL、YouTube 视频链接、纯文本或 Markdown 内容。

## 使用规范
1. 修改或向笔记本批量写入来源前，先用 \`list_notebooks\` 确认目标 \`notebook_id\`，避免误写错笔记本。
2. 如返回 401 / 403 授权失效错误，提示用户前往「连接应用 → Google NotebookLM」刷新授权或更新 Token（Bearer Token 有效期为 1 小时，推荐使用 Google OAuth 自动续期模式）。
3. 绝不在聊天中输出任何 Google OAuth Client Secret、Access Token 或 Refresh Token。`,
  params: [],
};

/** Trae lark-shared knowledge layer injected as a native Skill on Feishu connect. */
const FEISHU_KNOWLEDGE_SKILL = {
  name: "feishu-lark-cli",
  description:
    "当用户需要操作飞书消息、云文档、Wiki知识库、多维表格、电子表格、日程、会议妙记、待办任务、审批、云盘或邮件时使用本指南。",
  body: `# 飞书（lark-cli）操作准则（复刻 Trae 知识层）

## 核心原则
1. **先查用法，绝不猜参数**：遇到不熟悉的飞书领域操作，先调用 \`feishu_skill_read\` 读取对应官方技能（如 \`lark-im\`、\`lark-doc\`、\`lark-wiki\`、\`lark-base\`、\`lark-sheets\`、\`lark-calendar\`、\`lark-minutes\`、\`lark-task\`、\`lark-approval\`、\`lark-mail\`、\`lark-drive\`），或用 \`feishu_cli_read(["<domain>", "--help"])\` / \`feishu_cli_read(["schema", "<service.resource.method>"])\` 查参数。
2. **优先使用 \`+shortcut\` 高层工具**：
   - 发消息 / 查群 / 搜记录：\`feishu_send_message\` / \`feishu_list_chats\` / \`feishu_search_messages\`
   - 搜文档 / 读文档 / 建文档：\`feishu_search_docs\` / \`feishu_read_doc\` / \`feishu_create_doc\`
   - 查日程 / 查待办：\`feishu_calendar_agenda\` / \`feishu_tasks_list\`
   - 其他 20+ 领域（多维表格 base、电子表格 sheets、会议妙记 minutes/vc、审批 approval、邮件 mail、云盘 drive）：用 \`feishu_cli_read\` / \`feishu_cli_write\` 调用 \`+shortcut\`。
3. **身份决定可见范围（\`--as user\` vs \`--as bot\`）**：
   - 个人日程、个人云盘、私聊列表、以本人身份发消息需用 \`user\` 身份；
   - \`bot\` 查用户个人资源可能返回空结果而非报错，先用 \`feishu_whoami\` 确认身份。
4. **JSON 成功判断**：\`lark-cli\` 默认输出下以 \`ok: true\` 或退出码 0 判成功，不要误按老版 \`code === 0\` 判断。
5. **高风险门禁（exit 10）与安全规则**：
   - 遇到 \`confirmation_required\` / \`exitCode: 10\` 不是错误：必须停下来向用户展示操作与关键参数，获得用户明确同意后再按提示追加确认 flag 重试，绝不静默跳过；
   - 大体积 JSON 优先通过 \`stdin_json\` 传入，文件路径只使用相对路径；
   - 绝不在聊天中明文输出任何 Token 或 AppSecret。`,
  params: [],
};

function FeishuLogo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path
        d="M6.4 7.5C6.4 6.67 7.36 6.21 8.01 6.72L19.8 15.9L12.6 19.6L6.4 13.7V7.5Z"
        fill="#00D6B9"
      />
      <path
        d="M25.6 11.4C26.15 11.83 26.07 12.69 25.44 13.01L12.6 19.6L19.8 15.9L25.6 11.4Z"
        fill="#1456F0"
      />
      <path
        d="M6.4 13.7L12.6 19.6L25.44 13.01C24.7 19.3 19.65 25.1 11.4 25.6C9.65 25.7 8.15 24.4 8.15 22.65V18.8L6.4 13.7Z"
        fill="#3370FF"
      />
    </svg>
  );
}

function GoogleNotebookLogo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path
        d="M5.5 22.5C5.5 14.8 11.7 8.5 19.5 8.5C23.4 8.5 26.5 10.7 26.5 14.2C26.5 18.8 22.8 22.5 18.2 22.5"
        stroke="#1A73E8"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M9.5 22.5C9.5 17 13.9 12.5 19.5 12.5C21.8 12.5 23.2 13.8 23.2 15.6C23.2 18.2 21.1 20.3 18.5 20.3"
        stroke="#4285F4"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M13.5 22.5C13.5 19.2 16.2 16.5 19.5 16.5"
        stroke="#34A853"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="19.5" cy="22.5" r="2.1" fill="#8AB4F8" />
    </svg>
  );
}

function appTint(name: string): { bg: string; fg: string; glyph: string } {
  const palette = [
    { bg: "#EFF6FF", fg: "#2563EB" },
    { bg: "#FEF2F2", fg: "#DC2626" },
    { bg: "#ECFDF5", fg: "#059669" },
    { bg: "#FFF7ED", fg: "#EA580C" },
    { bg: "#F5F3FF", fg: "#7C3AED" },
    { bg: "#FDF2F8", fg: "#DB2777" },
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  const pick = palette[Math.abs(hash) % palette.length]!;
  return { ...pick, glyph: name.slice(0, 1).toUpperCase() };
}

/**
 * 1:1 Grok Bot "连接应用" <-> "管理插件和技能" <-> Trae-style Zero-Input "连接飞书" modal.
 */
export function ConnectAppsModal({
  open,
  peer,
  onClose,
  onOpenBotTemplates,
}: ConnectAppsModalProps) {
  const [view, setView] = useState<"apps" | "manage" | "feishu" | "notebook" | "douyin-cloud">(
    "apps",
  );
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("全部");
  const [builtinApps, setBuiltinApps] = useState<BuiltinApp[]>([]);
  const [available, setAvailable] = useState<PluginSummary[]>([]);
  const [installed, setInstalled] = useState<PluginInstallation[]>([]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [skills, setSkills] = useState<SkillRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [connectError, setConnectError] = useState("");

  // Trae-style zero-input Feishu CLI / QR OAuth state
  const [cliStatus, setCliStatus] = useState<LarkCliStatus | null>(null);
  const [cliLoading, setCliLoading] = useState(false);
  const [qrSession, setQrSession] = useState<LarkQrSession | null>(null);
  const [feishuSubmitting, setFeishuSubmitting] = useState(false);
  const [feishuError, setFeishuError] = useState("");
  const [feishuSuccessMsg, setFeishuSuccessMsg] = useState("");

  // Google NotebookLM MCP state (OAuth Auto-Refresh / Standard MCP OAuth / Bearer Token)
  const [notebookStatus, setNotebookStatus] = useState<GoogleNotebookStatus | null>(null);
  const [notebookLoading, setNotebookLoading] = useState(false);
  const [nbMode, setNbMode] = useState<"oauth" | "mcp-oauth" | "bearer">("oauth");
  const [nbClientId, setNbClientId] = useState("");
  const [nbClientSecret, setNbClientSecret] = useState("");
  const [nbProjectId, setNbProjectId] = useState("");
  const [nbBearerToken, setNbBearerToken] = useState("");
  const [nbOAuthSession, setNbOAuthSession] = useState<GoogleNotebookOAuthSessionView | null>(null);
  const [nbSubmitting, setNbSubmitting] = useState(false);
  const [nbTesting, setNbTesting] = useState(false);
  const [nbError, setNbError] = useState("");
  const [nbSuccessMsg, setNbSuccessMsg] = useState("");
  const [nbCopiedUri, setNbCopiedUri] = useState(false);

  const [douyinStatus, setDouyinStatus] = useState<DouyinCloudCliStatusView | null>(null);
  const [douyinLoading, setDouyinLoading] = useState(false);
  const [douyinSubmitting, setDouyinSubmitting] = useState(false);
  const [douyinError, setDouyinError] = useState("");
  const [douyinSuccessMsg, setDouyinSuccessMsg] = useState("");

  // Optional collapsed manual credential fallback (hidden by default!)
  const [manualOpen, setManualOpen] = useState(false);
  const [feishuAppId, setFeishuAppId] = useState("");
  const [feishuAppSecret, setFeishuAppSecret] = useState("");
  const [feishuDomain, setFeishuDomain] = useState<
    "https://open.feishu.cn" | "https://open.larksuite.com"
  >("https://open.feishu.cn");

  // Quick MCP JSON importer inside Manage view
  const [mcpJsonOpen, setMcpJsonOpen] = useState(false);
  const [mcpJson, setMcpJson] = useState(
    '{\n  "mcpServers": {\n    "example": {\n      "url": "https://example.com/mcp"\n    }\n  }\n}',
  );
  const [importError, setImportError] = useState("");

  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const load = useCallback(async () => {
    if (!peer) return;
    setLoading(true);
    try {
      const [appsRes, availRes, listRes, connRes, skillRes] = await Promise.all([
        peer.call("apps.list", {}).catch(() => ({ items: [] })),
        peer
          .call("plugins.available", { limit: 100 })
          .catch(() => ({ items: [], nextBefore: null })),
        peer.call("plugins.list", { limit: 100 }).catch(() => ({ items: [], nextCursor: null })),
        peer.call("connectors.list", { limit: 100 }).catch(() => ({ items: [], nextCursor: null })),
        peer
          .call("skills.catalog", { limit: 100 })
          .catch(() => ({ items: [], nextCursor: null, total: 0 })),
      ]);
      setBuiltinApps(appsRes.items);
      setAvailable(availRes.items);
      setInstalled(listRes.items);
      setConnectors(connRes.items);
      setSkills(
        skillRes.items.map((it) => ({
          skillId: it.skillId,
          name: it.name,
          description: it.description,
          enabled: true,
        })),
      );
    } finally {
      setLoading(false);
    }
  }, [peer]);

  const loadFeishuCliStatus = useCallback(async (): Promise<LarkCliStatus | null> => {
    setCliLoading(true);
    try {
      const res = await fetch("/api/integrations/feishu/cli-status");
      const data = (await res.json()) as LarkCliStatus;
      setCliStatus(data);
      return data;
    } catch {
      return null;
    } finally {
      setCliLoading(false);
    }
  }, []);

  const loadNotebookStatus = useCallback(async (): Promise<GoogleNotebookStatus | null> => {
    setNotebookLoading(true);
    try {
      const res = await fetch("/api/integrations/google-notebook/status");
      const data = (await res.json()) as GoogleNotebookStatus;
      setNotebookStatus(data);
      const projectId = data.projectId;
      if (projectId) {
        // Functional update so this loader does not depend on nbProjectId:
        // it only fills the field when the user has not typed one yet.
        setNbProjectId((prev) => (prev ? prev : projectId));
      }
      return data;
    } catch {
      return null;
    } finally {
      setNotebookLoading(false);
    }
  }, []);

  const loadDouyinCloudStatus = useCallback(async (): Promise<DouyinCloudCliStatusView | null> => {
    setDouyinLoading(true);
    try {
      const res = await fetch("/api/integrations/douyin-cloud/cli-status");
      if (!res.ok) return null;
      const data = (await res.json()) as DouyinCloudCliStatusView;
      setDouyinStatus(data);
      return data;
    } catch {
      return null;
    } finally {
      setDouyinLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setView("apps");
      setConnectError("");
      setFeishuError("");
      setFeishuSuccessMsg("");
      setNbError("");
      setNbSuccessMsg("");
      setDouyinError("");
      setDouyinSuccessMsg("");
      setNbOAuthSession(null);
      setQrSession(null);
      setManualOpen(false);
      stopPolling();
      void load();
      void loadFeishuCliStatus();
      void loadNotebookStatus();
      void loadDouyinCloudStatus();
    } else {
      stopPolling();
    }
    return () => stopPolling();
  }, [open, stopPolling, load, loadFeishuCliStatus, loadNotebookStatus, loadDouyinCloudStatus]);

  const feishuPlugin = useMemo(
    () =>
      available.find(
        (p) =>
          p.pluginId === FEISHU_PLUGIN_ID ||
          p.pluginId.startsWith("feishu.") ||
          (p.name.zh || "").includes("飞书") ||
          (p.name.en || "").toLowerCase().includes("feishu") ||
          (p.name.en || "").toLowerCase().includes("lark"),
      ) ?? null,
    [available],
  );

  const feishuConnector = useMemo(
    () =>
      feishuPlugin
        ? (connectors.find((c) => c.pluginInstallationId === feishuPlugin.installationId) ?? null)
        : null,
    [feishuPlugin, connectors],
  );

  const notebookPlugin = useMemo(
    () =>
      available.find(
        (p) =>
          p.pluginId === GOOGLE_NOTEBOOK_PLUGIN_ID ||
          (p.name.en || "").toLowerCase().includes("notebooklm") ||
          (p.name.zh || "").toLowerCase().includes("notebooklm"),
      ) ?? null,
    [available],
  );

  const notebookConnector = useMemo(
    () =>
      notebookPlugin
        ? (connectors.find((c) => c.pluginInstallationId === notebookPlugin.installationId) ?? null)
        : null,
    [notebookPlugin, connectors],
  );

  const douyinPlugin = useMemo(
    () =>
      available.find(
        (p) =>
          p.pluginId === DOUYIN_CLOUD_PLUGIN_ID ||
          p.pluginId.startsWith("douyin.") ||
          (p.name.zh || "").includes("抖音云") ||
          (p.name.en || "").toLowerCase().includes("douyin cloud"),
      ) ?? null,
    [available],
  );

  const douyinConnector = useMemo(
    () =>
      douyinPlugin
        ? (connectors.find((c) => c.pluginInstallationId === douyinPlugin.installationId) ?? null)
        : null,
    [douyinPlugin, connectors],
  );

  const connectedCount = useMemo(
    () =>
      installed.filter((p) => p.enabled).length +
      connectors.filter((c) => c.enabled && !installed.some((p) => p.id === c.pluginInstallationId))
        .length,
    [installed, connectors],
  );

  const q = query.trim().toLowerCase();

  const showFeishuCard = useMemo(() => {
    if (category === "技能" || category === "内置应用" || category === "开发与云服务") {
      return false;
    }
    if (
      q &&
      !"飞书 feishu lark 云文档 知识库 wiki 多维表格 bitable 群消息 日程 会议 妙记"
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    return true;
  }, [category, q]);

  const showNotebookCard = useMemo(() => {
    if (
      category === "技能" ||
      category === "内置应用" ||
      category === "通信协作" ||
      category === "开发与云服务"
    ) {
      return false;
    }
    if (
      q &&
      !"google notebook notebooklm gemini 笔记本 知识库 mcp youtube url 资料"
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    return true;
  }, [category, q]);

  const showDouyinCloudCard = useMemo(() => {
    if (category !== "全部" && category !== "开发与云服务" && category !== "MCP 连接器") {
      return false;
    }
    if (
      q &&
      !"抖音云 douyin dycloud cloud cli 容器 镜像 docker 云函数 部署 小程序"
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    return true;
  }, [category, q]);

  const filteredApps = useMemo(() => {
    const installedByPluginId = new Map(available.map((p) => [p.pluginId, p]));
    const rows: Array<{
      id: string;
      source: "builtinApp" | "plugin";
      app?: BuiltinApp;
      revision: number;
      name: string;
      desc: string;
      enabled: boolean;
      kind: "内置应用" | "MCP 连接器";
      connectorCount: number;
      skillCount: number;
    }> = [];

    for (const app of builtinApps) {
      const existing = installedByPluginId.get(app.id);
      rows.push({
        id: existing ? existing.installationId : `app:${app.id}`,
        source: existing ? "plugin" : "builtinApp",
        app,
        revision: existing?.revision ?? 1,
        name: app.name.zh || app.name.en,
        desc: app.description.zh || app.description.en,
        enabled: existing?.enabled ?? false,
        kind: "内置应用",
        connectorCount: existing?.connectorCount ?? 0,
        skillCount: existing?.skillCount ?? 0,
      });
    }

    const seenPluginIds = new Set(builtinApps.map((a) => a.id));
    if (feishuPlugin) seenPluginIds.add(feishuPlugin.pluginId);
    if (notebookPlugin) seenPluginIds.add(notebookPlugin.pluginId);
    if (douyinPlugin) seenPluginIds.add(douyinPlugin.pluginId);
    for (const p of available) {
      if (seenPluginIds.has(p.pluginId)) continue;
      rows.push({
        id: p.installationId,
        source: "plugin",
        revision: p.revision,
        name: p.name.zh || p.name.en,
        desc: p.description.zh || p.description.en,
        enabled: p.enabled,
        kind: p.application ? "内置应用" : "MCP 连接器",
        connectorCount: p.connectorCount,
        skillCount: p.skillCount,
      });
    }

    return rows.filter((item) => {
      if (
        category === "技能" ||
        category === "效率与知识库" ||
        category === "通信协作" ||
        category === "开发与云服务"
      ) {
        return false;
      }
      if (category !== "全部" && item.kind !== category) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.desc.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [builtinApps, available, feishuPlugin, notebookPlugin, douyinPlugin, category, q]);

  const filteredSkills = useMemo(() => {
    if (category !== "全部" && category !== "技能") return [];
    return skills.filter(
      (s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
    );
  }, [skills, category, q]);

  const connectBuiltinApp = async (app: BuiltinApp) => {
    if (!peer) return;
    setConnectError("");
    const firstMode = app.modes[0];
    if (!firstMode) return;
    let token: string | undefined;
    if (firstMode.auth === "bearer") {
      const entered = window.prompt(
        `请输入 ${app.name.zh || app.name.en} 的访问令牌（Token）：`,
        "",
      );
      if (!entered?.trim()) return;
      token = entered.trim();
    }
    setBusyId(`app:${app.id}`);
    try {
      await peer.call("apps.connect", {
        appId: app.id,
        mode: firstMode.id,
        ...(token ? { token } : {}),
        enable: true,
      });
      await load();
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : "连接应用失败");
    } finally {
      setBusyId(null);
    }
  };

  const togglePlugin = async (installationId: string, revision: number, enabled: boolean) => {
    if (!peer) return;
    setBusyId(installationId);
    try {
      await peer.call("plugins.setEnabled", {
        installationId,
        expectedRevision: revision,
        enabled,
      });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const uninstallPlugin = async (installationId: string, revision: number) => {
    if (!peer) return;
    setBusyId(installationId);
    try {
      await peer.call("plugins.uninstall", {
        installationId,
        expectedRevision: revision,
      });
      await load();
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : "卸载插件失败");
    } finally {
      setBusyId(null);
    }
  };

  /** Registers Feishu MCP into meowDot (zero manual secrets when using lark-cli!). */
  const registerFeishuInBrain = async (mode: "cli" | "direct", freshCli?: LarkCliStatus | null) => {
    if (!peer) return;
    setFeishuSubmitting(true);
    setFeishuError("");
    try {
      const status = freshCli ?? cliStatus ?? (await loadFeishuCliStatus());
      if (!status) throw new Error("无法获取本地服务信息");

      if (feishuPlugin) {
        await peer.call("plugins.uninstall", {
          installationId: feishuPlugin.installationId,
          expectedRevision: feishuPlugin.revision,
        });
      }

      const env: Record<string, string> =
        mode === "cli"
          ? {
              FEISHU_MODE: "cli",
              ...(status.binPath ? { LARK_CLI_BIN: status.binPath } : {}),
            }
          : {
              FEISHU_MODE: "direct",
              FEISHU_APP_ID: feishuAppId.trim(),
              FEISHU_APP_SECRET: feishuAppSecret.trim(),
              FEISHU_DOMAIN: feishuDomain,
            };

      const manifest = {
        schemaVersion: 1,
        id: FEISHU_PLUGIN_ID,
        version: "2.0.0",
        name: { zh: "飞书", en: "Feishu" },
        description: {
          zh:
            mode === "cli"
              ? "飞书 CLI 全功能（消息 / 云文档 / 知识库 / 多维表格 / 日程 / 会议妙记 / 任务 / 审批 / 邮件）"
              : "飞书自建应用连接",
          en: "Feishu full workspace integration via lark-cli",
        },
        servers: [
          {
            id: "feishu",
            transport: "stdio",
            command: status.nodeExec,
            args: [status.scriptPath],
            env,
            auth: { kind: "none", secretNames: [] },
            networkDomains: ["open.feishu.cn", "open.larksuite.com", "accounts.feishu.cn"],
          },
        ],
      };

      const preview = await peer.call("plugins.previewImport", {
        source: { kind: "json", text: JSON.stringify(manifest) },
      });

      const imported = await peer.call("plugins.import", {
        previewId: preview.previewId,
        expectedDigest: preview.digest,
        enable: true,
        skillTargets: { bots: [], groups: [] },
        config: {},
        networkDomains: {},
      });

      const firstConn = imported.connectors?.[0];
      if (firstConn) {
        await peer
          .call("connectors.update", {
            id: firstConn.id,
            expectedRevision: firstConn.revision,
            access: { mode: "all", bots: [], groups: [] },
          })
          .catch(() => undefined);
      }

      // Layer 2 (Knowledge Layer, Trae Route B): auto-install `feishu-lark-cli` guide skill onto Bots
      if (mode === "cli") {
        try {
          const allBots = await peer.call("bots.list", { limit: 100 });
          const activeBots = allBots.filter((b) => !b.archivedAt);
          for (const bot of activeBots) {
            await peer
              .call("skills.create", {
                requestId: crypto.randomUUID(),
                botId: bot.id,
                document: FEISHU_KNOWLEDGE_SKILL,
                enabled: true,
              })
              .catch(() => undefined); // Ignore if already installed on this Bot
          }
        } catch {
          // Non-fatal: MCP tools still work even without skill installation
        }
      }

      setFeishuAppSecret("");
      setQrSession(null);
      setFeishuSuccessMsg(
        mode === "cli"
          ? "飞书已成功接入 meowDot（12 项全生态工具 + 27 领域技能知识层已自动装载给全部 Bot）！"
          : "飞书已成功接入 meowDot，并自动向所有 Bot 授权！",
      );
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "连接飞书失败";
      setFeishuError(
        msg.includes("connector_confirmation_cancelled")
          ? "你取消了本地 MCP 启动确认，请再次点击「接入 meowDot」并在弹窗中点击确定。"
          : msg,
      );
    } finally {
      setFeishuSubmitting(false);
    }
  };

  /** Launches QR Code OAuth device flow (either app init or user login) and auto-connects on completion. */
  const startFeishuQrFlow = async (kind: "login" | "init") => {
    stopPolling();
    setFeishuError("");
    setFeishuSuccessMsg("");
    setFeishuSubmitting(true);
    try {
      const endpoint =
        kind === "init"
          ? "/api/integrations/feishu/cli-init"
          : "/api/integrations/feishu/cli-login";
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brand: "feishu" }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        session?: LarkQrSession;
        error?: string;
      };
      if (!data.ok || !data.session) {
        setFeishuError(data.error || "无法发起飞书授权，请重试");
        return;
      }

      const active = data.session;
      setQrSession(active);

      pollTimerRef.current = window.setInterval(() => {
        void (async () => {
          try {
            const p = await fetch(
              `/api/integrations/feishu/cli-session?id=${encodeURIComponent(active.sessionId)}`,
            );
            const polled = (await p.json()) as {
              ok?: boolean;
              session?: LarkQrSession | null;
              cli?: LarkCliStatus;
            };
            if (!polled.session) return;
            setQrSession(polled.session);
            if (polled.session.status === "success") {
              stopPolling();
              const updatedCli = await loadFeishuCliStatus();
              if (kind === "init") {
                // App created -> immediately prompt user QR scan!
                setFeishuSuccessMsg("飞书 CLI 应用创建成功！正在生成个人扫码授权二维码…");
                void startFeishuQrFlow("login");
              } else {
                // User logged in -> automatically register & enable Feishu MCP in meowDot!
                await registerFeishuInBrain("cli", updatedCli);
              }
            } else if (polled.session.status === "error") {
              stopPolling();
              setFeishuError(polled.session.error || "飞书授权未完成，请重试");
            }
          } catch {
            // Keep polling on transient hiccup
          }
        })();
      }, 1500);
    } catch (err) {
      setFeishuError(err instanceof Error ? err.message : "发起授权失败");
    } finally {
      setFeishuSubmitting(false);
    }
  };

  const registerNotebookInBrain = async (
    mode: "oauth-bridge" | "mcp-oauth" | "bearer",
    freshStatus?: GoogleNotebookStatus | null,
  ) => {
    if (!peer) return;
    setNbSubmitting(true);
    setNbError("");
    setNbSuccessMsg("");
    try {
      const status = freshStatus ?? notebookStatus ?? (await loadNotebookStatus());
      if (!status) throw new Error("无法获取本地服务信息");

      if (mode === "bearer" && !nbBearerToken.trim()) {
        throw new Error("请先输入 Google Access Token，或点击从本机 gcloud 获取");
      }

      if (notebookPlugin) {
        await peer.call("plugins.uninstall", {
          installationId: notebookPlugin.installationId,
          expectedRevision: notebookPlugin.revision,
        });
      }

      const trimmedProject = nbProjectId.trim();
      const serverConfig =
        mode === "oauth-bridge"
          ? {
              id: "google-notebook",
              transport: "stdio" as const,
              command: status.nodeExec,
              args: [status.scriptPath],
              env: {
                MEOWDOT_DATA_DIR: status.dataDir,
                GOOGLE_NOTEBOOK_MCP_URL: status.mcpUrl,
                ...(trimmedProject ? { GOOGLE_CLOUD_PROJECT: trimmedProject } : {}),
              },
              auth: { kind: "none" as const, secretNames: [] as string[] },
              networkDomains: ["notebook.googleapis.com", "oauth2.googleapis.com"],
            }
          : mode === "mcp-oauth"
            ? {
                id: "google-notebook",
                transport: "http" as const,
                url: status.mcpUrl,
                headers: trimmedProject ? { "x-goog-user-project": trimmedProject } : {},
                auth: { kind: "oauth" as const, secretNames: [] as string[] },
                networkDomains: [
                  "notebook.googleapis.com",
                  "accounts.google.com",
                  "oauth2.googleapis.com",
                ],
              }
            : {
                id: "google-notebook",
                transport: "http" as const,
                url: status.mcpUrl,
                headers: {
                  Authorization: `Bearer ${nbBearerToken.trim()}`,
                  ...(trimmedProject ? { "x-goog-user-project": trimmedProject } : {}),
                },
                auth: { kind: "bearer" as const, secretNames: [] as string[] },
                networkDomains: ["notebook.googleapis.com"],
              };

      const manifest = {
        schemaVersion: 1,
        id: GOOGLE_NOTEBOOK_PLUGIN_ID,
        version: "1.0.0",
        name: { zh: "Google NotebookLM", en: "Google NotebookLM" },
        description: {
          zh: "Google 官方 NotebookLM MCP（笔记本列表与查询、创建/更新笔记本、导入网页/YouTube/文本资料）",
          en: "Official Google NotebookLM MCP (notebooks & sources)",
        },
        servers: [serverConfig],
      };

      const preview = await peer.call("plugins.previewImport", {
        source: { kind: "json", text: JSON.stringify(manifest) },
      });

      const imported = await peer.call("plugins.import", {
        previewId: preview.previewId,
        expectedDigest: preview.digest,
        enable: true,
        skillTargets: { bots: [], groups: [] },
        config: {},
        networkDomains: {},
      });

      const firstConn = imported.connectors?.[0];
      let latestRev = firstConn?.revision ?? 1;
      if (firstConn) {
        const updated = await peer
          .call("connectors.update", {
            id: firstConn.id,
            expectedRevision: firstConn.revision,
            access: { mode: "all", bots: [], groups: [] },
          })
          .catch(() => null);
        if (updated) latestRev = updated.revision;
      }

      // Install Google NotebookLM guidance skill onto active Bots
      try {
        const allBots = await peer.call("bots.list", { limit: 100 });
        const activeBots = allBots.filter((b) => !b.archivedAt);
        for (const bot of activeBots) {
          await peer
            .call("skills.create", {
              requestId: crypto.randomUUID(),
              botId: bot.id,
              document: GOOGLE_NOTEBOOK_SKILL,
              enabled: true,
            })
            .catch(() => undefined);
        }
      } catch {
        // Non-fatal
      }

      if (mode === "mcp-oauth" && firstConn) {
        try {
          await peer.call("connectors.authorize", {
            id: firstConn.id,
            expectedRevision: latestRev,
          });
          setNbSuccessMsg(
            "已导入 Google NotebookLM MCP 并自动发起 OAuth 授权，请在弹出的浏览器窗口完成 Google 登录！",
          );
        } catch (authErr) {
          setNbError(
            `连接器已创建，但自动发起标准 MCP OAuth 失败（Google 端点可能要求自建 OAuth Client）：${
              authErr instanceof Error ? authErr.message : String(authErr)
            }。建议改用左侧「Google OAuth 自动续期」或「Bearer Token」。`,
          );
        }
      } else if (mode === "bearer") {
        setNbBearerToken("");
        setNbSuccessMsg(
          "Google NotebookLM 已成功接入 meowDot（Bearer Token 已安全转存加密库，并向全部 Bot 开放）！",
        );
      } else {
        setNbOAuthSession(null);
        setNbSuccessMsg(
          "Google NotebookLM 已成功接入 meowDot（支持 OAuth 自动续期，已向全部 Bot 开放）！",
        );
      }

      await load();
      await loadNotebookStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "连接 Google NotebookLM 失败";
      setNbError(
        msg.includes("connector_confirmation_cancelled")
          ? "你取消了本地 MCP 桥接启动确认，请再次点击「一键接入 meowDot」并在弹窗中点击确定。"
          : msg,
      );
    } finally {
      setNbSubmitting(false);
    }
  };

  const startNotebookOAuthFlow = async () => {
    stopPolling();
    setNbError("");
    setNbSuccessMsg("");

    if (!nbClientId.trim() || !nbClientSecret.trim()) {
      setNbError(
        "请先填写上方的 Google OAuth Client ID 和 Client Secret。若不想手动创建 OAuth 客户端，可切换到「标准 MCP OAuth 直连」或「Bearer Token / gcloud ADC」。",
      );
      return;
    }

    // Open blank tab synchronously inside user click gesture so Chrome/Edge won't block the popup
    const popup = window.open("", "_blank");
    setNbSubmitting(true);
    try {
      const redirectUri =
        notebookStatus?.redirectUri ||
        `${window.location.origin}/api/integrations/google-notebook/oauth/callback`;
      const resp = await fetch("/api/integrations/google-notebook/oauth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: nbClientId.trim(),
          clientSecret: nbClientSecret.trim(),
          projectId: nbProjectId.trim(),
          redirectUri,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        session?: GoogleNotebookOAuthSessionView;
        error?: string;
      };
      if (!data.ok || !data.session) {
        popup?.close();
        setNbError(data.error || "无法发起 Google OAuth 授权");
        return;
      }

      const active = data.session;
      setNbOAuthSession(active);
      setNbClientSecret("");
      if (active.authUrl) {
        if (popup && !popup.closed) {
          popup.location.href = active.authUrl;
        } else {
          window.open(active.authUrl, "_blank", "noopener,noreferrer");
        }
      } else {
        popup?.close();
      }

      pollTimerRef.current = window.setInterval(() => {
        void (async () => {
          try {
            const p = await fetch(
              `/api/integrations/google-notebook/oauth/session?id=${encodeURIComponent(active.sessionId)}`,
            );
            const polled = (await p.json()) as {
              ok?: boolean;
              session?: GoogleNotebookOAuthSessionView | null;
              authorized?: boolean;
            };
            if (!polled.session) return;
            setNbOAuthSession((prev) => ({ ...prev, ...polled.session! }));
            if (polled.session.status === "success") {
              stopPolling();
              const fresh = await loadNotebookStatus();
              await registerNotebookInBrain("oauth-bridge", fresh);
            } else if (polled.session.status === "error") {
              stopPolling();
              setNbError(polled.session.error || "Google 授权未完成，请重试");
            }
          } catch {
            // Keep polling
          }
        })();
      }, 1500);
    } catch (err) {
      popup?.close();
      setNbError(
        err instanceof Error
          ? `无法连接本地 meowDot 服务：${err.message}（请确认 Web 服务仍在运行）`
          : "发起 Google OAuth 失败",
      );
    } finally {
      setNbSubmitting(false);
    }
  };

  const testNotebookConnectivity = async (useEnteredToken: boolean) => {
    setNbError("");
    setNbSuccessMsg("");
    if (useEnteredToken && !nbBearerToken.trim()) {
      setNbError("请先粘贴 Google OAuth Bearer Access Token");
      return;
    }
    setNbTesting(true);
    try {
      const res = await fetch("/api/integrations/google-notebook/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: useEnteredToken ? nbBearerToken.trim() : "",
          projectId: nbProjectId.trim(),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!data.ok) {
        setNbError(data.error || "连通性测试失败");
      } else {
        setNbSuccessMsg("✓ 已成功与 notebook.googleapis.com/mcp 完成 MCP 协议握手！");
      }
    } catch (err) {
      setNbError(err instanceof Error ? err.message : "网络请求失败");
    } finally {
      setNbTesting(false);
    }
  };

  const fetchGcloudToken = async () => {
    setNbTesting(true);
    setNbError("");
    setNbSuccessMsg("");
    try {
      const res = await fetch("/api/integrations/google-notebook/gcloud-token", { method: "POST" });
      const data = (await res.json()) as {
        ok?: boolean;
        accessToken?: string;
        projectId?: string;
        error?: string;
      };
      if (!data.ok || !data.accessToken) {
        setNbError(data.error || "获取 gcloud Token 失败");
      } else {
        setNbBearerToken(data.accessToken);
        if (data.projectId && !nbProjectId) setNbProjectId(data.projectId);
        setNbSuccessMsg("已从本机 gcloud ADC 获取临时 Access Token（有效期约 1 小时）。");
      }
    } catch (err) {
      setNbError(err instanceof Error ? err.message : "调用 gcloud 失败");
    } finally {
      setNbTesting(false);
    }
  };

  const clearNotebookLocalAuth = async () => {
    await fetch("/api/integrations/google-notebook/clear", { method: "POST" }).catch(
      () => undefined,
    );
    setNbOAuthSession(null);
    setNbSuccessMsg("已清除本机保存的 Google NotebookLM OAuth 凭证。");
    await loadNotebookStatus();
  };

  const registerDouyinCloudInBrain = async (freshStatus?: DouyinCloudCliStatusView | null) => {
    if (!peer) return;
    setDouyinSubmitting(true);
    setDouyinError("");
    setDouyinSuccessMsg("");
    try {
      const status = freshStatus ?? douyinStatus ?? (await loadDouyinCloudStatus());
      if (!status) throw new Error("无法获取本地抖音云 CLI 服务信息");

      if (douyinPlugin) {
        await peer.call("plugins.uninstall", {
          installationId: douyinPlugin.installationId,
          expectedRevision: douyinPlugin.revision,
        });
      }

      const manifest = {
        schemaVersion: 1,
        id: DOUYIN_CLOUD_PLUGIN_ID,
        version: "1.0.0",
        name: { zh: "抖音云 CLI", en: "Douyin Cloud CLI" },
        description: {
          zh: "抖音云托管官方 CLI（环境切换 / 容器服务 / Docker 镜像推拉 / 一键部署 / 云函数 / Dockerfile）",
          en: "Official Douyin Cloud CLI (env, containers, images, functions, Dockerfile)",
        },
        servers: [
          {
            id: "douyin-cloud",
            transport: "stdio",
            command: status.nodeExec,
            args: [status.scriptPath],
            env: status.binPath ? { DYCLOUD_CLI_BIN: status.binPath } : {},
            auth: { kind: "none", secretNames: [] },
            networkDomains: [
              "open.douyin.com",
              "developer.open-douyin.com",
              "cloud.douyin.com",
              "open-dy.com",
            ],
          },
        ],
      };

      const preview = await peer.call("plugins.previewImport", {
        source: { kind: "json", text: JSON.stringify(manifest) },
      });

      const imported = await peer.call("plugins.import", {
        previewId: preview.previewId,
        expectedDigest: preview.digest,
        enable: true,
        skillTargets: { bots: [], groups: [] },
        config: {},
        networkDomains: {},
      });

      const firstConn = imported.connectors?.[0];
      if (firstConn) {
        await peer
          .call("connectors.update", {
            id: firstConn.id,
            expectedRevision: firstConn.revision,
            access: { mode: "all", bots: [], groups: [] },
          })
          .catch(() => undefined);
      }

      let skillFailureDetail = "";
      try {
        const allBots = await peer.call("bots.list", { limit: 100 });
        const activeBots = allBots.filter((b) => !b.archivedAt);
        const failedBots: string[] = [];
        for (const bot of activeBots) {
          try {
            await peer.call("skills.create", {
              requestId: crypto.randomUUID(),
              botId: bot.id,
              document: DOUYIN_CLOUD_SKILL,
              enabled: true,
            });
          } catch (skillErr) {
            const msg = skillErr instanceof Error ? skillErr.message : String(skillErr);
            if (!msg.includes("skill_name_exists")) {
              failedBots.push(`${bot.name}: ${msg}`);
            }
          }
        }
        if (failedBots.length > 0) {
          skillFailureDetail = `部分 Bot 知识技能装载失败（${failedBots.slice(0, 2).join("；")}）`;
        }
      } catch (listErr) {
        skillFailureDetail = `读取 Bot 列表以装载知识技能失败（${
          listErr instanceof Error ? listErr.message : String(listErr)
        }）`;
      }

      if (skillFailureDetail) {
        setDouyinSuccessMsg("抖音云 CLI MCP 已接入 meowDot（14 项云托管工具已开放）。");
        setDouyinError(skillFailureDetail);
      } else {
        setDouyinSuccessMsg(
          "抖音云 CLI 已成功接入 meowDot（14 项云托管工具 + 操作知识层已自动装载给全部 Bot）！",
        );
      }
      await load();
      await loadDouyinCloudStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "连接抖音云 CLI 失败";
      setDouyinError(
        msg.includes("connector_confirmation_cancelled")
          ? "你取消了本地 MCP 启动确认，请再次点击「一键接入 meowDot」并在弹窗中点击确定。"
          : msg,
      );
    } finally {
      setDouyinSubmitting(false);
    }
  };

  const handleImportMcpJson = async () => {
    if (!peer || !mcpJson.trim()) return;
    setImportError("");
    setBusyId("import");
    try {
      const preview = await peer.call("plugins.previewImport", {
        source: { kind: "json", text: mcpJson },
      });
      const imported = await peer.call("plugins.import", {
        previewId: preview.previewId,
        expectedDigest: preview.digest,
        enable: true,
        skillTargets: { bots: [], groups: [] },
        config: {},
        networkDomains: {},
      });
      const firstConn = imported.connectors?.[0];
      if (firstConn) {
        await peer
          .call("connectors.update", {
            id: firstConn.id,
            expectedRevision: firstConn.revision,
            access: { mode: "all", bots: [], groups: [] },
          })
          .catch(() => undefined);
      }
      setMcpJsonOpen(false);
      await load();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "MCP JSON 导入失败");
    } finally {
      setBusyId(null);
    }
  };

  if (!open) return null;

  return (
    <div className="gb-modal-backdrop">
      {/* Real button (not a div with a role): a <button> cannot wrap the
          modal — the modal contains buttons, and nested <button>s would
          mangle the DOM. This dismiss button is layered behind the modal
          (negative z-index inside the backdrop's stacking context) so it
          only receives clicks on the backdrop area itself. Keyboard users
          get Enter/Space activation natively from the button. */}
      <button
        type="button"
        aria-label="关闭弹窗"
        onClick={onClose}
        style={{
          position: "absolute",
          inset: 0,
          zIndex: -1,
          background: "transparent",
          border: "none",
          padding: 0,
          margin: 0,
        }}
      />
      <div className="gb-modal">
        {view === "apps" ? (
          <>
            {/* Header */}
            <div className="gb-modal-header">
              <h2 className="gb-modal-title">连接应用</h2>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button
                  type="button"
                  onClick={() => setView("manage")}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12.5,
                    color: "var(--gb-text-2)",
                    padding: "4px 8px",
                    borderRadius: 999,
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center" }}>
                    {available.slice(0, 3).map((p, idx) => {
                      const isFeishu =
                        p.pluginId === FEISHU_PLUGIN_ID || (p.name.zh || "").includes("飞书");
                      const isNotebook =
                        p.pluginId === GOOGLE_NOTEBOOK_PLUGIN_ID ||
                        (p.name.en || "").toLowerCase().includes("notebooklm");
                      const isDouyin =
                        p.pluginId === DOUYIN_CLOUD_PLUGIN_ID ||
                        (p.name.zh || "").includes("抖音云");
                      const t = appTint(p.name.zh || p.name.en);
                      return (
                        <span
                          key={p.installationId}
                          style={{
                            width: 18,
                            height: 18,
                            borderRadius: 5,
                            background: isFeishu
                              ? "#EEF4FF"
                              : isNotebook
                                ? "#E8F0FE"
                                : isDouyin
                                  ? "var(--gb-subtle)"
                                  : t.bg,
                            color: t.fg,
                            fontSize: 10,
                            fontWeight: 700,
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            marginLeft: idx === 0 ? 0 : -4,
                            border: "1.5px solid var(--gb-surface)",
                          }}
                        >
                          {isFeishu ? (
                            <FeishuLogo size={12} />
                          ) : isNotebook ? (
                            <GoogleNotebookLogo size={12} />
                          ) : isDouyin ? (
                            <DouyinCloudLogo size={12} />
                          ) : (
                            t.glyph
                          )}
                        </span>
                      );
                    })}
                  </span>
                  <span>已连接 {connectedCount} 个</span>
                  <ChevronRightIcon size={14} />
                </button>
                <button type="button" className="gb-icon-circle" onClick={onClose} title="关闭">
                  <CloseIcon size={16} />
                </button>
              </div>
            </div>

            <div className="gb-modal-body">
              {/* Search + Bot 模板 ↗ */}
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                <div
                  style={{
                    flex: 1,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    height: 38,
                    padding: "0 14px",
                    borderRadius: 999,
                    border: "1px solid var(--gb-border-strong)",
                    background: "var(--gb-canvas)",
                  }}
                >
                  <SearchIcon size={15} style={{ color: "var(--gb-text-3)" }} />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="在应用和技能中搜索（如：飞书、NotebookLM、抖音云、日历、MCP）"
                    style={{
                      flex: 1,
                      border: "none",
                      outline: "none",
                      background: "transparent",
                      fontSize: 13.5,
                    }}
                  />
                </div>
                <button
                  type="button"
                  className="gb-pill-btn"
                  style={{ height: 36, border: "1px solid var(--gb-border-strong)" }}
                  onClick={() => {
                    onClose();
                    onOpenBotTemplates();
                  }}
                >
                  <span>Bot 模板</span>
                  <ExternalArrowIcon size={13} />
                </button>
              </div>

              {/* Categories */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 18 }}>
                {CATEGORIES.map((cat) => {
                  const active = category === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      className={`gb-pill-btn ${active ? "gb-pill-btn-dark" : ""}`}
                      onClick={() => setCategory(cat)}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              {connectError && (
                <div style={{ fontSize: 12.5, color: "var(--gb-danger)", marginBottom: 10 }}>
                  {connectError}
                </div>
              )}

              {loading ? (
                <div style={{ padding: "48px 0", textAlign: "center", color: "var(--gb-text-3)" }}>
                  正在加载应用与技能…
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
                  {(showFeishuCard ||
                    showNotebookCard ||
                    showDouyinCloudCard ||
                    filteredApps.length > 0) && (
                    <div>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: 10,
                        }}
                      >
                        <span style={{ fontSize: 13, fontWeight: 600 }}>为你推荐</span>
                        <button
                          type="button"
                          onClick={() => setView("manage")}
                          style={{ fontSize: 12, color: "var(--gb-text-2)" }}
                        >
                          查看全部
                        </button>
                      </div>
                      <div className="gb-apps-grid">
                        {/* Featured Domestic App: Feishu (Zero-input QR Auth) */}
                        {showFeishuCard && (
                          <div className="gb-app-row">
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 11,
                                minWidth: 0,
                              }}
                            >
                              <span
                                className="gb-app-icon"
                                style={{
                                  background: "#EEF4FF",
                                  borderColor: "rgba(51,112,255,0.18)",
                                }}
                              >
                                <FeishuLogo size={20} />
                              </span>
                              <div style={{ minWidth: 0 }}>
                                <div
                                  style={{
                                    fontSize: 13.5,
                                    fontWeight: 600,
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 6,
                                  }}
                                >
                                  <span>飞书</span>
                                  {feishuPlugin?.enabled && feishuPlugin.toolCount > 0 && (
                                    <span className="gb-badge">{feishuPlugin.toolCount} 工具</span>
                                  )}
                                  {!feishuPlugin && cliStatus?.botReady && (
                                    <span className="gb-badge">扫码即连</span>
                                  )}
                                </div>
                                <div
                                  style={{
                                    fontSize: 11.5,
                                    color: "var(--gb-text-2)",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {feishuConnector?.status === "starting"
                                    ? "正在握手加载飞书全功能工具…"
                                    : "扫码免配 · 消息、云文档、知识库、日程、会议妙记"}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              className="gb-pill-btn"
                              style={
                                feishuPlugin?.enabled && feishuConnector?.status !== "error"
                                  ? {
                                      background: "transparent",
                                      color: "var(--gb-green)",
                                      fontWeight: 600,
                                    }
                                  : undefined
                              }
                              onClick={() => {
                                setFeishuError("");
                                setFeishuSuccessMsg("");
                                setQrSession(null);
                                stopPolling();
                                setView("feishu");
                                void loadFeishuCliStatus();
                              }}
                            >
                              {feishuPlugin?.enabled && feishuConnector?.status !== "error"
                                ? "已连接"
                                : "连接"}
                            </button>
                          </div>
                        )}

                        {/* Featured Official Google MCP: Google NotebookLM */}
                        {showNotebookCard && (
                          <div className="gb-app-row">
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 11,
                                minWidth: 0,
                              }}
                            >
                              <span
                                className="gb-app-icon"
                                style={{
                                  background: "#E8F0FE",
                                  borderColor: "rgba(26,115,232,0.22)",
                                }}
                              >
                                <GoogleNotebookLogo size={20} />
                              </span>
                              <div style={{ minWidth: 0 }}>
                                <div
                                  style={{
                                    fontSize: 13.5,
                                    fontWeight: 600,
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 6,
                                  }}
                                >
                                  <span>Google NotebookLM</span>
                                  {notebookPlugin?.enabled && notebookPlugin.toolCount > 0 && (
                                    <span className="gb-badge">
                                      {notebookPlugin.toolCount} 工具
                                    </span>
                                  )}
                                  {!notebookPlugin && <span className="gb-badge">官方 MCP</span>}
                                </div>
                                <div
                                  style={{
                                    fontSize: 11.5,
                                    color: "var(--gb-text-2)",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {notebookConnector?.status === "starting"
                                    ? "正在连接 notebook.googleapis.com/mcp…"
                                    : "笔记本管理、导入网页 / YouTube / Markdown 资料"}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              className="gb-pill-btn"
                              style={
                                notebookPlugin?.enabled && notebookConnector?.status !== "error"
                                  ? {
                                      background: "transparent",
                                      color: "var(--gb-green)",
                                      fontWeight: 600,
                                    }
                                  : undefined
                              }
                              onClick={() => {
                                setNbError("");
                                setNbSuccessMsg("");
                                setNbOAuthSession(null);
                                stopPolling();
                                setView("notebook");
                                void loadNotebookStatus();
                              }}
                            >
                              {notebookPlugin?.enabled && notebookConnector?.status !== "error"
                                ? "已连接"
                                : "连接"}
                            </button>
                          </div>
                        )}

                        {showDouyinCloudCard && (
                          <div className="gb-app-row">
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 11,
                                minWidth: 0,
                              }}
                            >
                              <span
                                className="gb-app-icon"
                                style={{
                                  background: "var(--gb-subtle)",
                                  borderColor: "var(--gb-border-strong)",
                                }}
                              >
                                <DouyinCloudLogo size={20} />
                              </span>
                              <div style={{ minWidth: 0 }}>
                                <div
                                  style={{
                                    fontSize: 13.5,
                                    fontWeight: 600,
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 6,
                                  }}
                                >
                                  <span>抖音云 CLI</span>
                                  {douyinPlugin?.enabled && douyinPlugin.toolCount > 0 && (
                                    <span className="gb-badge">{douyinPlugin.toolCount} 工具</span>
                                  )}
                                  {!douyinPlugin && (
                                    <span className="gb-badge">
                                      {douyinStatus?.loggedIn ? "已登录 CLI" : "官方 CLI"}
                                    </span>
                                  )}
                                </div>
                                <div
                                  style={{
                                    fontSize: 11.5,
                                    color: "var(--gb-text-2)",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {douyinConnector?.status === "connecting"
                                    ? "正在握手加载抖音云 CLI 工具…"
                                    : "容器服务、Docker 镜像推拉、云函数部署、环境切换"}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              className="gb-pill-btn"
                              style={
                                douyinPlugin?.enabled && douyinConnector?.status !== "error"
                                  ? {
                                      background: "transparent",
                                      color: "var(--gb-green)",
                                      fontWeight: 600,
                                    }
                                  : undefined
                              }
                              onClick={() => {
                                setDouyinError("");
                                setDouyinSuccessMsg("");
                                stopPolling();
                                setView("douyin-cloud");
                                void loadDouyinCloudStatus();
                              }}
                            >
                              {douyinPlugin?.enabled && douyinConnector?.status !== "error"
                                ? "已连接"
                                : "连接"}
                            </button>
                          </div>
                        )}

                        {filteredApps.map((app) => {
                          const tint = appTint(app.name);
                          return (
                            <div key={app.id} className="gb-app-row">
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 11,
                                  minWidth: 0,
                                }}
                              >
                                <span
                                  className="gb-app-icon"
                                  style={{ background: tint.bg, color: tint.fg }}
                                >
                                  {tint.glyph}
                                </span>
                                <div style={{ minWidth: 0 }}>
                                  <div
                                    style={{
                                      fontSize: 13.5,
                                      fontWeight: 500,
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {app.name}
                                  </div>
                                  <div
                                    style={{
                                      fontSize: 11.5,
                                      color: "var(--gb-text-2)",
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {app.connectorCount > 0
                                      ? `${app.connectorCount} 个连接器`
                                      : app.desc || app.kind}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                className="gb-pill-btn"
                                disabled={busyId === app.id || (app.app && !app.app.supported)}
                                style={
                                  app.enabled
                                    ? {
                                        background: "transparent",
                                        color: "var(--gb-green)",
                                        fontWeight: 600,
                                      }
                                    : undefined
                                }
                                onClick={() => {
                                  if (app.source === "builtinApp" && app.app) {
                                    void connectBuiltinApp(app.app);
                                  } else {
                                    void togglePlugin(app.id, app.revision, !app.enabled);
                                  }
                                }}
                              >
                                {app.app && !app.app.supported
                                  ? "暂不支持"
                                  : app.enabled
                                    ? "已连接"
                                    : "连接"}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {filteredSkills.length > 0 && (
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>技能</div>
                      <div className="gb-apps-grid">
                        {filteredSkills.map((sk) => {
                          const tint = appTint(sk.name);
                          return (
                            <div key={sk.skillId} className="gb-app-row">
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 11,
                                  minWidth: 0,
                                }}
                              >
                                <span
                                  className="gb-app-icon"
                                  style={{ background: tint.bg, color: tint.fg }}
                                >
                                  {tint.glyph}
                                </span>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontSize: 13.5, fontWeight: 500 }}>{sk.name}</div>
                                  <div
                                    style={{
                                      fontSize: 11.5,
                                      color: "var(--gb-text-2)",
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {sk.description || "已安装技能"}
                                  </div>
                                </div>
                              </div>
                              <span
                                style={{ fontSize: 12, color: "var(--gb-green)", fontWeight: 500 }}
                              >
                                可用
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {!showFeishuCard &&
                    !showNotebookCard &&
                    !showDouyinCloudCard &&
                    filteredApps.length === 0 &&
                    filteredSkills.length === 0 && (
                      <div
                        style={{
                          textAlign: "center",
                          padding: "36px 0",
                          color: "var(--gb-text-2)",
                        }}
                      >
                        没有找到匹配的应用或技能，可点击右上角「已连接」导入自定义 MCP 配置。
                      </div>
                    )}
                </div>
              )}
            </div>
          </>
        ) : view === "feishu" ? (
          <>
            {/* Trae-style Zero-Input QR Code Feishu Integration View */}
            <div className="gb-modal-header" style={{ paddingBottom: 6 }}>
              <button
                type="button"
                onClick={() => {
                  stopPolling();
                  setQrSession(null);
                  setView("apps");
                }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 13,
                  color: "var(--gb-text-2)",
                }}
              >
                <ChevronLeftIcon size={15} />
                <span>连接应用</span>
              </button>
              <button type="button" className="gb-icon-circle" onClick={onClose} title="关闭">
                <CloseIcon size={16} />
              </button>
            </div>

            <div
              className="gb-modal-body"
              style={{ display: "flex", flexDirection: "column", gap: 16 }}
            >
              {/* Title + Status */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <span
                    className="gb-app-icon"
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 13,
                      background: "#EEF4FF",
                      borderColor: "rgba(51,112,255,0.22)",
                    }}
                  >
                    <FeishuLogo size={26} />
                  </span>
                  <div>
                    <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>
                      连接飞书（免填配置 · 扫码即用）
                    </h2>
                    <div style={{ fontSize: 12, color: "var(--gb-text-2)", marginTop: 2 }}>
                      参考 Trae 官方飞书 CLI 集成方式，无需手动复制 App ID / App Secret
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="gb-icon-circle"
                  onClick={() => void loadFeishuCliStatus()}
                  title="刷新本地飞书 CLI 状态"
                >
                  <RefreshIcon size={15} />
                </button>
              </div>

              {/* Capability chips (matching Trae Screenshot 3) */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {FEISHU_CAPABILITIES.map((cap) => (
                  <span
                    key={cap}
                    style={{
                      fontSize: 11.5,
                      padding: "4px 10px",
                      borderRadius: 999,
                      background: "var(--gb-subtle)",
                      color: "var(--gb-text-2)",
                    }}
                  >
                    ✓ {cap}
                  </span>
                ))}
              </div>

              {/* Already connected status banner */}
              {feishuPlugin && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "10px 14px",
                    borderRadius: 14,
                    background: "rgba(22, 163, 74, 0.08)",
                    border: "1px solid rgba(22, 163, 74, 0.2)",
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <CheckIcon size={14} style={{ color: "var(--gb-green)" }} />
                    <span>
                      <strong>
                        {feishuPlugin.enabled
                          ? `已接入 meowDot（${feishuPlugin.toolCount || 10} 项飞书工具已开放给全部 Bot）`
                          : "已安装但当前已暂停"}
                      </strong>
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="gb-pill-btn"
                      disabled={busyId === feishuPlugin.installationId}
                      onClick={() =>
                        void togglePlugin(
                          feishuPlugin.installationId,
                          feishuPlugin.revision,
                          !feishuPlugin.enabled,
                        )
                      }
                    >
                      {feishuPlugin.enabled ? "暂停" : "启用"}
                    </button>
                    <button
                      type="button"
                      className="gb-pill-btn"
                      style={{ color: "var(--gb-danger)" }}
                      disabled={busyId === feishuPlugin.installationId}
                      onClick={() =>
                        void uninstallPlugin(feishuPlugin.installationId, feishuPlugin.revision)
                      }
                    >
                      断开移除
                    </button>
                  </div>
                </div>
              )}

              {/* Zero-Input One-Click QR Auth Card */}
              <div
                style={{
                  borderRadius: 18,
                  border: "1px solid var(--gb-border-strong)",
                  background: "var(--gb-subtle)",
                  padding: "18px 20px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 14,
                }}
              >
                {cliLoading && !cliStatus ? (
                  <div
                    style={{ textAlign: "center", padding: "18px 0", color: "var(--gb-text-2)" }}
                  >
                    正在检测本机飞书 CLI 环境…
                  </div>
                ) : !cliStatus?.installed ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>本机尚未安装飞书官方 CLI</div>
                    <div style={{ fontSize: 12.5, color: "var(--gb-text-2)", lineHeight: 1.6 }}>
                      在终端执行一次官方安装命令后点击右上角刷新，即可开启免填配置的扫码授权：
                    </div>
                    <pre
                      style={{
                        margin: 0,
                        padding: "10px 12px",
                        borderRadius: 10,
                        background: "var(--gb-surface)",
                        border: "1px solid var(--gb-border)",
                        fontSize: 12.5,
                        overflowX: "auto",
                      }}
                    >
                      npx @larksuite/cli@latest install
                    </pre>
                  </div>
                ) : qrSession && qrSession.status === "pending" ? (
                  /* Active QR Code + Verification Link panel (Zero typing!) */
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      textAlign: "center",
                      gap: 12,
                      padding: "6px 0",
                    }}
                  >
                    <div style={{ fontSize: 14, fontWeight: 600 }}>
                      {qrSession.kind === "init"
                        ? "请扫码或在浏览器中一键创建飞书 CLI 应用"
                        : "请用手机飞书扫码，或直接点击下方链接确认授权"}
                    </div>

                    {qrSession.qrDataUrl && (
                      <div
                        style={{
                          padding: 12,
                          borderRadius: 16,
                          background: "#ffffff",
                          boxShadow: "0 4px 18px rgba(0,0,0,0.08)",
                        }}
                      >
                        <img
                          src={qrSession.qrDataUrl}
                          alt="飞书登录二维码"
                          style={{ width: 196, height: 196, display: "block" }}
                        />
                      </div>
                    )}

                    {qrSession.userCode && (
                      <div style={{ fontSize: 12.5, color: "var(--gb-text-2)" }}>
                        授权确认码：
                        <strong
                          style={{
                            fontFamily: "ui-monospace, monospace",
                            fontSize: 14,
                            color: "var(--gb-text)",
                            marginLeft: 4,
                            letterSpacing: "0.06em",
                          }}
                        >
                          {qrSession.userCode}
                        </strong>
                      </div>
                    )}

                    <div
                      style={{
                        display: "flex",
                        gap: 8,
                        flexWrap: "wrap",
                        justifyContent: "center",
                      }}
                    >
                      {qrSession.verificationUrl && (
                        <a
                          href={qrSession.verificationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="gb-pill-btn gb-pill-btn-dark"
                          style={{ textDecoration: "none", padding: "8px 18px" }}
                        >
                          <span>在浏览器打开飞书授权页</span>
                          <ExternalArrowIcon size={13} />
                        </a>
                      )}
                      <button
                        type="button"
                        className="gb-pill-btn"
                        onClick={() => {
                          stopPolling();
                          setQrSession(null);
                        }}
                      >
                        取消等待
                      </button>
                    </div>

                    <div style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                      正在自动监听授权结果，你在飞书点完「确认授权」后会自动完成接入，无需手动返回填写任何内容…
                    </div>
                  </div>
                ) : (
                  /* Ready to One-Click Authorize or Instant Connect */
                  <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: 8,
                      }}
                    >
                      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                          {cliStatus.userReady
                            ? "本机飞书个人账号已授权就绪"
                            : cliStatus.botReady
                              ? "已检测到本机飞书 CLI 应用，只需扫码授权个人账号"
                              : "已检测到飞书 CLI，点击下方一键创建并授权"}
                        </div>
                        <div style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                          {[
                            cliStatus.version,
                            cliStatus.appId ? `应用 ${cliStatus.appId}` : "待创建应用",
                            cliStatus.userReady ? "个人身份已登录 ✓" : "个人身份未登录",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                      {!cliStatus.botReady ? (
                        <button
                          type="button"
                          className="gb-pill-btn gb-pill-btn-dark"
                          style={{ padding: "9px 18px", fontSize: 13 }}
                          disabled={feishuSubmitting}
                          onClick={() => void startFeishuQrFlow("init")}
                        >
                          {feishuSubmitting ? "正在生成授权链接…" : "一键在飞书创建并授权"}
                        </button>
                      ) : !cliStatus.userReady ? (
                        <>
                          <button
                            type="button"
                            className="gb-pill-btn gb-pill-btn-dark"
                            style={{ padding: "9px 18px", fontSize: 13 }}
                            disabled={feishuSubmitting}
                            onClick={() => void startFeishuQrFlow("login")}
                          >
                            {feishuSubmitting ? "正在生成飞书二维码…" : "飞书扫码一键授权（推荐）"}
                          </button>
                          {!feishuPlugin && (
                            <button
                              type="button"
                              className="gb-pill-btn"
                              style={{ padding: "9px 14px", fontSize: 13 }}
                              disabled={feishuSubmitting}
                              onClick={() => void registerFeishuInBrain("cli")}
                            >
                              先直接接入（仅机器人身份）
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="gb-pill-btn gb-pill-btn-dark"
                            style={{ padding: "9px 18px", fontSize: 13 }}
                            disabled={feishuSubmitting}
                            onClick={() => void registerFeishuInBrain("cli")}
                          >
                            {feishuSubmitting
                              ? "接入中…"
                              : feishuPlugin
                                ? "重新同步接入 meowDot"
                                : "一键接入 meowDot"}
                          </button>
                          <button
                            type="button"
                            className="gb-pill-btn"
                            style={{ padding: "9px 14px", fontSize: 13 }}
                            disabled={feishuSubmitting}
                            onClick={() => void startFeishuQrFlow("login")}
                          >
                            重新扫码切换账号
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {feishuSuccessMsg && (
                <div
                  style={{
                    fontSize: 12.5,
                    color: "var(--gb-green)",
                    padding: "9px 12px",
                    borderRadius: 10,
                    background: "rgba(22, 163, 74, 0.08)",
                  }}
                >
                  {feishuSuccessMsg}
                </div>
              )}

              {feishuError && (
                <div style={{ fontSize: 12.5, color: "var(--gb-danger)" }}>{feishuError}</div>
              )}

              {/* Tiny Collapsed Advanced Fallback (hidden by default so user never sees manual fields!) */}
              <div>
                <button
                  type="button"
                  onClick={() => setManualOpen((v) => !v)}
                  style={{ fontSize: 12, color: "var(--gb-text-3)", padding: "2px 0" }}
                >
                  {manualOpen
                    ? "▾ 收起高级选项"
                    : "▸ 高级选项：手动填写飞书自建应用凭据（无需扫码时使用）"}
                </button>
                {manualOpen && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: 14,
                      borderRadius: 14,
                      border: "1px solid var(--gb-border)",
                      background: "var(--gb-subtle)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 10,
                    }}
                  >
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <input
                        className="gb-field"
                        value={feishuAppId}
                        onChange={(e) => setFeishuAppId(e.target.value)}
                        placeholder="App ID (cli_xxx)"
                      />
                      <select
                        className="gb-field"
                        value={feishuDomain}
                        onChange={(e) =>
                          setFeishuDomain(
                            e.target.value as
                              | "https://open.feishu.cn"
                              | "https://open.larksuite.com",
                          )
                        }
                      >
                        <option value="https://open.feishu.cn">飞书国内版 (open.feishu.cn)</option>
                        <option value="https://open.larksuite.com">
                          Lark 国际版 (open.larksuite.com)
                        </option>
                      </select>
                    </div>
                    <input
                      type="password"
                      className="gb-field"
                      value={feishuAppSecret}
                      onChange={(e) => setFeishuAppSecret(e.target.value)}
                      placeholder="App Secret"
                    />
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="gb-pill-btn gb-pill-btn-dark"
                        disabled={
                          feishuSubmitting || !feishuAppId.trim() || !feishuAppSecret.trim()
                        }
                        onClick={() => void registerFeishuInBrain("direct")}
                      >
                        使用手动凭据连接
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        ) : view === "notebook" ? (
          <>
            {/* Official Google NotebookLM Remote MCP Setup Wizard */}
            <div className="gb-modal-header" style={{ paddingBottom: 6 }}>
              <button
                type="button"
                onClick={() => {
                  stopPolling();
                  setNbOAuthSession(null);
                  setView("apps");
                }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 13,
                  color: "var(--gb-text-2)",
                }}
              >
                <ChevronLeftIcon size={15} />
                <span>连接应用</span>
              </button>
              <button type="button" className="gb-icon-circle" onClick={onClose} title="关闭">
                <CloseIcon size={16} />
              </button>
            </div>

            <div
              className="gb-modal-body"
              style={{ display: "flex", flexDirection: "column", gap: 15 }}
            >
              {/* Title + Refresh */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <span
                    className="gb-app-icon"
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 13,
                      background: "#E8F0FE",
                      borderColor: "rgba(26,115,232,0.25)",
                    }}
                  >
                    <GoogleNotebookLogo size={26} />
                  </span>
                  <div>
                    <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>
                      连接 Google NotebookLM（官方 MCP）
                    </h2>
                    <div style={{ fontSize: 12, color: "var(--gb-text-2)", marginTop: 2 }}>
                      官方远程端点{" "}
                      <code style={{ fontFamily: "ui-monospace, monospace", fontSize: 11.5 }}>
                        https://notebook.googleapis.com/mcp
                      </code>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="gb-icon-circle"
                  onClick={() => void loadNotebookStatus()}
                  title="刷新 Google NotebookLM 授权状态"
                >
                  <RefreshIcon size={15} />
                </button>
              </div>

              {/* Capability chips */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {GOOGLE_NOTEBOOK_CAPABILITIES.map((cap) => (
                  <span
                    key={cap}
                    style={{
                      fontSize: 11.5,
                      padding: "4px 10px",
                      borderRadius: 999,
                      background: "var(--gb-subtle)",
                      color: "var(--gb-text-2)",
                    }}
                  >
                    ✓ {cap}
                  </span>
                ))}
              </div>

              {/* Connected status banner */}
              {notebookPlugin && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "10px 14px",
                    borderRadius: 14,
                    background: "rgba(22, 163, 74, 0.08)",
                    border: "1px solid rgba(22, 163, 74, 0.2)",
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <CheckIcon size={14} style={{ color: "var(--gb-green)" }} />
                    <span>
                      <strong>
                        {notebookPlugin.enabled
                          ? `已接入 meowDot（${
                              notebookPlugin.toolCount > 0
                                ? `${notebookPlugin.toolCount} 项工具已开放给全部 Bot`
                                : "已启用，正在同步工具列表"
                            }）`
                          : "已安装但当前已暂停"}
                      </strong>
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="gb-pill-btn"
                      disabled={busyId === notebookPlugin.installationId}
                      onClick={() =>
                        void togglePlugin(
                          notebookPlugin.installationId,
                          notebookPlugin.revision,
                          !notebookPlugin.enabled,
                        )
                      }
                    >
                      {notebookPlugin.enabled ? "暂停" : "启用"}
                    </button>
                    <button
                      type="button"
                      className="gb-pill-btn"
                      style={{ color: "var(--gb-danger)" }}
                      disabled={busyId === notebookPlugin.installationId}
                      onClick={() =>
                        void uninstallPlugin(notebookPlugin.installationId, notebookPlugin.revision)
                      }
                    >
                      断开移除
                    </button>
                  </div>
                </div>
              )}

              {/* Mode Selector */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(
                  [
                    { id: "oauth", label: "Google OAuth 自动续期（推荐）" },
                    { id: "mcp-oauth", label: "标准 MCP OAuth 直连" },
                    { id: "bearer", label: "Bearer Token / gcloud ADC" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`gb-pill-btn ${nbMode === tab.id ? "gb-pill-btn-dark" : ""}`}
                    onClick={() => {
                      setNbMode(tab.id);
                      setNbError("");
                      setNbSuccessMsg("");
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Mode Content Card */}
              <div
                style={{
                  borderRadius: 18,
                  border: "1px solid var(--gb-border-strong)",
                  background: "var(--gb-subtle)",
                  padding: "16px 18px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                {nbMode === "oauth" ? (
                  notebookLoading && !notebookStatus ? (
                    <div
                      style={{ textAlign: "center", padding: "14px 0", color: "var(--gb-text-2)" }}
                    >
                      正在检测本机 Google NotebookLM 授权状态…
                    </div>
                  ) : nbOAuthSession?.status === "pending" ? (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        textAlign: "center",
                        gap: 12,
                        padding: "8px 0",
                      }}
                    >
                      <div style={{ fontSize: 14, fontWeight: 600 }}>
                        请在弹出的浏览器标签页完成 Google 账号授权
                      </div>
                      <div
                        style={{
                          display: "flex",
                          gap: 8,
                          flexWrap: "wrap",
                          justifyContent: "center",
                        }}
                      >
                        {nbOAuthSession.authUrl && (
                          <a
                            href={nbOAuthSession.authUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="gb-pill-btn gb-pill-btn-dark"
                            style={{ textDecoration: "none", padding: "8px 18px" }}
                          >
                            <span>重新打开 Google 授权页</span>
                            <ExternalArrowIcon size={13} />
                          </a>
                        )}
                        <button
                          type="button"
                          className="gb-pill-btn"
                          onClick={() => {
                            stopPolling();
                            setNbOAuthSession(null);
                          }}
                        >
                          取消等待
                        </button>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                        授权回调完成后会自动加密保存 Refresh Token 并接入 meowDot…
                      </div>
                    </div>
                  ) : notebookStatus?.authorized ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                          本机 Google NotebookLM OAuth 已授权就绪
                        </div>
                        <div style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                          {[
                            notebookStatus.hasRefreshToken ? "支持自动续期 ✓" : "短期授权",
                            notebookStatus.projectId
                              ? `项目 ${notebookStatus.projectId}`
                              : "默认个人配额",
                            "凭证已 AES-256-GCM 本地加密保存",
                          ].join(" · ")}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="gb-pill-btn gb-pill-btn-dark"
                          style={{ padding: "8px 18px", fontSize: 13 }}
                          disabled={nbSubmitting}
                          onClick={() => void registerNotebookInBrain("oauth-bridge")}
                        >
                          {nbSubmitting
                            ? "接入中…"
                            : notebookPlugin
                              ? "重新同步接入 meowDot"
                              : "一键接入 meowDot"}
                        </button>
                        <button
                          type="button"
                          className="gb-pill-btn"
                          disabled={nbTesting}
                          onClick={() => void testNotebookConnectivity(false)}
                        >
                          {nbTesting ? "测试中…" : "测试连通性"}
                        </button>
                        <button
                          type="button"
                          className="gb-pill-btn"
                          style={{ color: "var(--gb-danger)" }}
                          onClick={() => void clearNotebookLocalAuth()}
                        >
                          清除本地授权
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div style={{ fontSize: 12.5, color: "var(--gb-text-2)", lineHeight: 1.55 }}>
                        使用 Google Cloud OAuth 2.0 客户端一次性授权后，meowDot
                        会自动加密保存并定时刷新 Token，无需每小时重新获取。请先在 Google Cloud
                        Console 的 OAuth 客户端中添加以下回调地址，并确保范围包含{" "}
                        <code style={{ fontFamily: "ui-monospace, monospace", fontSize: 11.5 }}>
                          https://www.googleapis.com/auth/notebook
                        </code>
                        ：
                      </div>

                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          padding: "7px 10px",
                          borderRadius: 10,
                          background: "var(--gb-surface)",
                          border: "1px solid var(--gb-border)",
                          fontSize: 12,
                        }}
                      >
                        <code
                          style={{
                            flex: 1,
                            fontFamily: "ui-monospace, monospace",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {notebookStatus?.redirectUri ||
                            `${window.location.origin}/api/integrations/google-notebook/oauth/callback`}
                        </code>
                        <button
                          type="button"
                          className="gb-pill-btn"
                          style={{ padding: "4px 10px", fontSize: 11.5, flexShrink: 0 }}
                          onClick={() => {
                            const uri =
                              notebookStatus?.redirectUri ||
                              `${window.location.origin}/api/integrations/google-notebook/oauth/callback`;
                            void navigator.clipboard.writeText(uri).then(() => {
                              setNbCopiedUri(true);
                              window.setTimeout(() => setNbCopiedUri(false), 1800);
                            });
                          }}
                        >
                          {nbCopiedUri ? "已复制 ✓" : "复制回调地址"}
                        </button>
                      </div>

                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                        <input
                          className="gb-field"
                          value={nbClientId}
                          onChange={(e) => setNbClientId(e.target.value)}
                          placeholder="Google OAuth Client ID"
                        />
                        <input
                          type="password"
                          className="gb-field"
                          value={nbClientSecret}
                          onChange={(e) => setNbClientSecret(e.target.value)}
                          placeholder="Google OAuth Client Secret"
                        />
                      </div>

                      <input
                        className="gb-field"
                        value={nbProjectId}
                        onChange={(e) => setNbProjectId(e.target.value)}
                        placeholder="Google Cloud Project ID（可选，用于 x-goog-user-project 配额头）"
                      />

                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
                        <a
                          href="https://console.cloud.google.com/apis/credentials"
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            fontSize: 12,
                            color: "var(--gb-text-2)",
                            textDecoration: "none",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          <span>前往 Google Cloud 创建 OAuth 凭据</span>
                          <ExternalArrowIcon size={12} />
                        </a>
                        <button
                          type="button"
                          className="gb-pill-btn gb-pill-btn-dark"
                          style={{ padding: "9px 18px", fontSize: 13 }}
                          disabled={nbSubmitting}
                          onClick={() => void startNotebookOAuthFlow()}
                        >
                          {nbSubmitting ? "正在发起授权…" : "前往 Google 授权并自动接入"}
                        </button>
                      </div>
                    </>
                  )
                ) : nbMode === "mcp-oauth" ? (
                  <>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                      原生 Streamable HTTP · 标准 MCP OAuth 直连
                    </div>
                    <div style={{ fontSize: 12.5, color: "var(--gb-text-2)", lineHeight: 1.6 }}>
                      直接将官方远程端点{" "}
                      <code style={{ fontFamily: "ui-monospace, monospace", fontSize: 11.5 }}>
                        https://notebook.googleapis.com/mcp
                      </code>{" "}
                      作为原生 HTTP MCP 接入，并由 meowDot 内核自动发起标准 MCP OAuth
                      授权流程（无需手动填写密钥）。
                    </div>
                    <input
                      className="gb-field"
                      value={nbProjectId}
                      onChange={(e) => setNbProjectId(e.target.value)}
                      placeholder="Google Cloud Project ID（可选，附加 x-goog-user-project 请求头）"
                    />
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="gb-pill-btn gb-pill-btn-dark"
                        style={{ padding: "9px 18px", fontSize: 13 }}
                        disabled={nbSubmitting}
                        onClick={() => void registerNotebookInBrain("mcp-oauth")}
                      >
                        {nbSubmitting ? "正在导入并发起授权…" : "一键通过 MCP OAuth 连接"}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                      官方 Other MCP clients 模式（Bearer Access Token）
                    </div>
                    <div style={{ fontSize: 12.5, color: "var(--gb-text-2)", lineHeight: 1.55 }}>
                      按照 Google 官方文档，粘贴由{" "}
                      <code style={{ fontFamily: "ui-monospace, monospace", fontSize: 11.5 }}>
                        gcloud auth application-default print-access-token
                      </code>{" "}
                      生成的 OAuth 2.0 Access Token（有效期 1 小时）。Token 会自动转存入 meowDot
                      加密密钥库，绝不以明文落盘。
                    </div>

                    <div style={{ display: "flex", gap: 8 }}>
                      <input
                        type="password"
                        className="gb-field"
                        style={{ flex: 1 }}
                        value={nbBearerToken}
                        onChange={(e) => setNbBearerToken(e.target.value)}
                        placeholder="粘贴 Google OAuth Bearer Access Token (ya29.xxx...)"
                      />
                      {notebookStatus?.gcloud.available && (
                        <button
                          type="button"
                          className="gb-pill-btn"
                          style={{ flexShrink: 0 }}
                          disabled={nbTesting}
                          onClick={() => void fetchGcloudToken()}
                        >
                          从本机 gcloud 获取
                        </button>
                      )}
                    </div>

                    <input
                      className="gb-field"
                      value={nbProjectId}
                      onChange={(e) => setNbProjectId(e.target.value)}
                      placeholder="Google Cloud Project ID（可选，用于 x-goog-user-project 配额头）"
                    />

                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <span style={{ fontSize: 11.5, color: "var(--gb-text-3)" }}>
                        {notebookStatus?.gcloud.available
                          ? "已检测到本机 gcloud CLI ✓"
                          : "提示：若尚未安装 gcloud，可使用左侧 OAuth 模式或 Google OAuth Playground 获取 Token"}
                      </span>
                      <div style={{ display: "flex", gap: 8 }}>
                        <button
                          type="button"
                          className="gb-pill-btn"
                          disabled={nbTesting}
                          onClick={() => void testNotebookConnectivity(true)}
                        >
                          {nbTesting ? "测试中…" : "测试连通性"}
                        </button>
                        <button
                          type="button"
                          className="gb-pill-btn gb-pill-btn-dark"
                          style={{ padding: "8px 16px", fontSize: 13 }}
                          disabled={nbSubmitting}
                          onClick={() => void registerNotebookInBrain("bearer")}
                        >
                          {nbSubmitting ? "接入中…" : "保存并接入 meowDot"}
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {nbSuccessMsg && (
                <div
                  style={{
                    fontSize: 12.5,
                    color: "var(--gb-green)",
                    padding: "9px 12px",
                    borderRadius: 10,
                    background: "rgba(22, 163, 74, 0.08)",
                  }}
                >
                  {nbSuccessMsg}
                </div>
              )}

              {nbError && (
                <div style={{ fontSize: 12.5, color: "var(--gb-danger)", lineHeight: 1.5 }}>
                  {nbError}
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  fontSize: 12,
                  color: "var(--gb-text-3)",
                }}
              >
                <span>需要可访问 googleapis.com 的网络环境 · 支持个人 Google 账号</span>
                <a
                  href={GOOGLE_NOTEBOOK_DOCS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    color: "var(--gb-text-2)",
                    textDecoration: "none",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <span>官方 MCP 文档</span>
                  <ExternalArrowIcon size={12} />
                </a>
              </div>
            </div>
          </>
        ) : view === "douyin-cloud" ? (
          <DouyinCloudPanel
            status={douyinStatus}
            loading={douyinLoading}
            plugin={douyinPlugin}
            busyId={busyId}
            submitting={douyinSubmitting}
            error={douyinError}
            successMsg={douyinSuccessMsg}
            onBack={() => setView("apps")}
            onClose={onClose}
            onRefresh={loadDouyinCloudStatus}
            onRegister={registerDouyinCloudInBrain}
            onTogglePlugin={togglePlugin}
            onUninstallPlugin={uninstallPlugin}
            onStatusChange={setDouyinStatus}
            onSetFeedback={({ error: nextError, successMsg: nextSuccess }) => {
              if (nextError !== undefined) setDouyinError(nextError);
              if (nextSuccess !== undefined) setDouyinSuccessMsg(nextSuccess);
            }}
          />
        ) : (
          <>
            {/* Manage Plugins & Skills */}
            <div className="gb-modal-header" style={{ paddingBottom: 6 }}>
              <button
                type="button"
                onClick={() => setView("apps")}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 13,
                  color: "var(--gb-text-2)",
                }}
              >
                <ChevronLeftIcon size={15} />
                <span>连接应用</span>
              </button>
              <button type="button" className="gb-icon-circle" onClick={onClose} title="关闭">
                <CloseIcon size={16} />
              </button>
            </div>

            <div className="gb-modal-body" style={{ paddingTop: 4 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: 18,
                }}
              >
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>管理插件和技能</h2>
                <button
                  type="button"
                  className="gb-pill-btn"
                  onClick={() => setMcpJsonOpen((v) => !v)}
                >
                  {mcpJsonOpen ? "收起导入" : "+ 导入 MCP JSON"}
                </button>
              </div>

              {mcpJsonOpen && (
                <div
                  style={{
                    borderRadius: 14,
                    border: "1px solid var(--gb-border-strong)",
                    background: "var(--gb-subtle)",
                    padding: 12,
                    marginBottom: 18,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                    粘贴标准 MCP JSON（支持远程 HTTP/SSE 或本地配置）
                  </div>
                  <textarea
                    rows={5}
                    className="gb-field"
                    value={mcpJson}
                    onChange={(e) => setMcpJson(e.target.value)}
                    style={{ fontFamily: "ui-monospace, monospace", fontSize: 12 }}
                  />
                  {importError && (
                    <div style={{ fontSize: 12, color: "var(--gb-danger)" }}>{importError}</div>
                  )}
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <button
                      type="button"
                      className="gb-pill-btn"
                      onClick={() => setMcpJsonOpen(false)}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className="gb-pill-btn gb-pill-btn-dark"
                      disabled={busyId === "import"}
                      onClick={() => void handleImportMcpJson()}
                    >
                      {busyId === "import" ? "导入中…" : "确认导入并启用"}
                    </button>
                  </div>
                </div>
              )}

              {/* Section 1: 已安装 */}
              <div style={{ marginBottom: 24 }}>
                <div style={{ fontSize: 12, color: "var(--gb-text-2)", marginBottom: 10 }}>
                  已安装
                </div>
                {available.length === 0 ? (
                  <div
                    style={{
                      padding: "24px 16px",
                      textAlign: "center",
                      color: "var(--gb-text-3)",
                      fontSize: 13,
                      background: "var(--gb-subtle)",
                      borderRadius: 14,
                    }}
                  >
                    暂未安装外部扩展，可在「连接应用」中一键扫码连接飞书或导入 MCP。
                  </div>
                ) : (
                  <div className="gb-apps-grid">
                    {available.map((p) => {
                      const isFeishu =
                        p.pluginId === FEISHU_PLUGIN_ID || (p.name.zh || "").includes("飞书");
                      const isNotebook =
                        p.pluginId === GOOGLE_NOTEBOOK_PLUGIN_ID ||
                        (p.name.en || "").toLowerCase().includes("notebooklm");
                      const isDouyin =
                        p.pluginId === DOUYIN_CLOUD_PLUGIN_ID ||
                        (p.name.zh || "").includes("抖音云");
                      const name = p.name.zh || p.name.en;
                      const tint = appTint(name);
                      const meta = [
                        p.toolCount > 0 ? `${p.toolCount} 个工具` : "",
                        p.connectorCount > 0 ? `${p.connectorCount} 个连接器` : "",
                        p.skillCount > 0 ? `${p.skillCount} 项技能` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <div key={p.installationId} className="gb-app-row">
                          <div
                            style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}
                          >
                            <span
                              className="gb-app-icon"
                              style={
                                isFeishu
                                  ? { background: "#EEF4FF", borderColor: "rgba(51,112,255,0.2)" }
                                  : isNotebook
                                    ? {
                                        background: "#E8F0FE",
                                        borderColor: "rgba(26,115,232,0.22)",
                                      }
                                    : isDouyin
                                      ? {
                                          background: "var(--gb-subtle)",
                                          borderColor: "var(--gb-border-strong)",
                                        }
                                      : { background: tint.bg, color: tint.fg }
                              }
                            >
                              {isFeishu ? (
                                <FeishuLogo size={20} />
                              ) : isNotebook ? (
                                <GoogleNotebookLogo size={20} />
                              ) : isDouyin ? (
                                <DouyinCloudLogo size={20} />
                              ) : (
                                tint.glyph
                              )}
                            </span>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 13.5, fontWeight: 600 }}>{name}</div>
                              <div style={{ fontSize: 11.5, color: "var(--gb-text-2)" }}>
                                {meta || "已安装插件"}
                              </div>
                            </div>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            <button
                              type="button"
                              disabled={busyId === p.installationId}
                              className={p.enabled ? "" : "gb-pill-btn"}
                              style={
                                p.enabled
                                  ? {
                                      fontSize: 12.5,
                                      fontWeight: 600,
                                      color: "var(--gb-green)",
                                      padding: "4px 8px",
                                    }
                                  : undefined
                              }
                              onClick={() =>
                                void togglePlugin(p.installationId, p.revision, !p.enabled)
                              }
                            >
                              {p.enabled ? "已连接" : "连接"}
                            </button>
                            {p.sourceKind !== "builtin" && (
                              <button
                                type="button"
                                disabled={busyId === p.installationId}
                                onClick={() => void uninstallPlugin(p.installationId, p.revision)}
                                style={{
                                  fontSize: 11.5,
                                  color: "var(--gb-text-3)",
                                  padding: "4px 6px",
                                }}
                                title="卸载插件"
                              >
                                移除
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section 2: 私有技能 */}
              <div>
                <div style={{ fontSize: 12, color: "var(--gb-text-2)", marginBottom: 10 }}>
                  私有技能
                </div>
                {skills.length === 0 ? (
                  <div
                    style={{
                      padding: "28px 16px",
                      textAlign: "center",
                      color: "var(--gb-text-3)",
                      fontSize: 13,
                      background: "var(--gb-subtle)",
                      borderRadius: 14,
                    }}
                  >
                    暂无私有技能
                  </div>
                ) : (
                  <div className="gb-apps-grid">
                    {skills.map((sk) => {
                      const tint = appTint(sk.name);
                      return (
                        <div key={sk.skillId} className="gb-app-row">
                          <div
                            style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}
                          >
                            <span
                              className="gb-app-icon"
                              style={{ background: tint.bg, color: tint.fg }}
                            >
                              {tint.glyph}
                            </span>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 13.5, fontWeight: 600 }}>{sk.name}</div>
                              <div
                                style={{
                                  fontSize: 11.5,
                                  color: "var(--gb-text-2)",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {sk.description || "私有技能"}
                              </div>
                            </div>
                          </div>
                          <span style={{ fontSize: 12, color: "var(--gb-green)", fontWeight: 600 }}>
                            已启用
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
