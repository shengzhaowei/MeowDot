import type { PluginSummary } from "@pibot/protocol";
import { type FormEvent, useState } from "react";
import {
  CheckIcon,
  ChevronLeftIcon,
  CloseIcon,
  CopyIcon,
  ExternalArrowIcon,
  RefreshIcon,
} from "./GrokIcons.tsx";

export const DOUYIN_CLOUD_PLUGIN_ID = "douyin.cloud";
export const DOUYIN_CLOUD_DOCS_URL =
  "https://developer.open-douyin.com/docs/resource/zh-CN/developer/tools/cloud/develop-guide/local-develop/douyin-cloud-features/cli-tools";

const DOUYIN_CLOUD_INSTALL_CMD =
  "npm install -g @open-dy/cloud-cli --registry=https://registry.npmmirror.com/";

const DOUYIN_CLOUD_CAPABILITIES = [
  "环境列表与切换",
  "容器服务列表",
  "Docker 镜像构建/推拉",
  "容器一键部署",
  "云函数拉取/部署",
  "自动生成 Dockerfile",
] as const;

export const DOUYIN_CLOUD_SKILL = {
  name: "douyin-cloud-cli",
  description:
    "当用户需要操作抖音云托管（@open-dy/cloud-cli / dycloud）环境切换、容器服务、Docker 镜像构建与推拉、容器部署、云函数拉取/部署或生成 Dockerfile 时使用本指南。",
  body: `# 抖音云 CLI（dycloud）操作准则

## 可用工具（共 14 项 \`dycloud_*\` 工具）
- **状态与环境**：\`dycloud_whoami\`（检查 CLI / 登录态 / Node / Docker）、\`dycloud_env_list\`（列出应用与环境）、\`dycloud_env_switch\`（切换应用名或 \`dev\` / \`prod\` / \`boe\` 环境）。
- **容器服务与镜像**：\`dycloud_container_list\`（列出容器服务）、\`dycloud_container_build\`（构建镜像）、\`dycloud_container_pull\`（拉取镜像）、\`dycloud_container_push\`（推送镜像）、\`dycloud_container_deploy\`（发布容器服务）。
- **云函数与模板**：\`dycloud_function_list\`（列出云函数）、\`dycloud_function_pull\`（拉取云函数代码）、\`dycloud_function_deploy\`（部署云函数）、\`dycloud_dockerfile_generate\`（自动生成 Dockerfile）。
- **命令行扩展通道**：\`dycloud_cli_read\`（只读检查与帮助查询）、\`dycloud_cli_exec\`（非认证子命令扩展，严禁传密码或执行 login/logout）。

## 核心规范
1. **先查帮助，绝不猜参数**：遇到不熟悉的 \`dycloud\` 子命令或参数选项时，先调用 \`dycloud_cli_read(["<cmd>", "--help"])\` 或 \`dycloud_cli_read(["help", "<cmd>"])\` 核对用法后再执行。
2. **仅支持邮箱登录，登录必须在设置面板完成**：\`dycloud-cli\` 仅支持邮箱账号密码登录（手机号注册账号需先在抖音开放平台控制台绑定邮箱）。MCP 工具已禁止调用 \`login\` / \`logout\` 与传递密码参数；若 \`dycloud_whoami\` 显示未登录，请引导用户前往「连接应用 → 抖音云 CLI」面板登录。
3. **Docker 前置要求**：执行 \`dycloud_container_build\`、\`dycloud_container_pull\`、\`dycloud_container_push\` 前，先通过 \`dycloud_whoami\` 确认本机 Docker 已就绪且 Node.js >= 14.0.0。
4. **生产部署强制二次确认**：调用 \`dycloud_container_deploy\` 或 \`dycloud_function_deploy\` 前，必须先向用户明确展示目标应用、环境（\`dev\` / \`prod\` / \`boe\`）、服务名及镜像版本/目录等关键参数，获得用户明确同意后再执行。
5. **敏感信息保护**：绝不在对话中输出用户密码、Token 或环境变量中的机密值。`,
  params: [],
};

export interface DouyinCloudCliStatusView {
  installed: boolean;
  binPath: string | null;
  version?: string;
  loggedIn: boolean;
  email?: string;
  accountSummary?: string;
  nodeVersion: string;
  nodeSupported: boolean;
  dockerAvailable: boolean;
  dockerVersion?: string;
  note?: string;
  nodeExec: string;
  scriptPath: string;
}

export interface DouyinCloudPanelProps {
  status: DouyinCloudCliStatusView | null;
  loading: boolean;
  plugin: PluginSummary | null;
  busyId: string | null;
  submitting: boolean;
  error: string;
  successMsg: string;
  onBack(): void;
  onClose(): void;
  onRefresh(): Promise<DouyinCloudCliStatusView | null>;
  onRegister(freshStatus?: DouyinCloudCliStatusView | null): Promise<void>;
  onTogglePlugin(installationId: string, revision: number, enabled: boolean): Promise<void>;
  onUninstallPlugin(installationId: string, revision: number): Promise<void>;
  onStatusChange(next: DouyinCloudCliStatusView): void;
  onSetFeedback(next: { error?: string; successMsg?: string }): void;
}

export function DouyinCloudLogo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path
        d="M9.8 23.2H21.2C24.1 23.2 26.4 21 26.4 18.2C26.4 15.7 24.6 13.6 22.1 13.3C21.4 10 18.5 7.6 15 7.6C11.1 7.6 7.9 10.7 7.8 14.6C5.6 15.2 4.1 17.2 4.1 19.4C4.1 21.5 6.4 23.2 9.8 23.2Z"
        fill="#25F4EE"
      />
      <path
        d="M11.6 24.4H23C25.9 24.4 28.2 22.2 28.2 19.4C28.2 16.9 26.4 14.8 23.9 14.5C23.2 11.2 20.3 8.8 16.8 8.8C12.9 8.8 9.7 11.9 9.6 15.8C7.4 16.4 5.9 18.4 5.9 20.6C5.9 22.7 8.2 24.4 11.6 24.4Z"
        fill="#FE2C55"
      />
      <path
        d="M10.7 23.8H22.1C25 23.8 27.3 21.6 27.3 18.8C27.3 16.3 25.5 14.2 23 13.9C22.3 10.6 19.4 8.2 15.9 8.2C12 8.2 8.8 11.3 8.7 15.2C6.5 15.8 5 17.8 5 20C5 22.1 7.3 23.8 10.7 23.8Z"
        fill="#161823"
      />
      <path
        d="M17.2 11.6C17.4 13.1 18.5 14.2 20 14.4V16C18.9 15.9 18 15.5 17.2 14.9V18.3C17.2 20 15.8 21.3 14.1 21.3C12.4 21.3 11.1 20 11.1 18.3C11.1 16.6 12.4 15.3 14.1 15.3C14.4 15.3 14.7 15.4 15 15.5V17.1C14.7 17 14.4 16.9 14.1 16.9C13.3 16.9 12.7 17.5 12.7 18.3C12.7 19.1 13.3 19.7 14.1 19.7C14.9 19.7 15.6 19.1 15.6 18.3V11.6H17.2Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

interface CliActionResponse {
  ok: boolean;
  output?: string;
  cli?: DouyinCloudCliStatusView;
  error?: string;
}

export function DouyinCloudPanel({
  status,
  loading,
  plugin,
  busyId,
  submitting,
  error,
  successMsg,
  onBack,
  onClose,
  onRefresh,
  onRegister,
  onTogglePlugin,
  onUninstallPlugin,
  onStatusChange,
  onSetFeedback,
}: DouyinCloudPanelProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [envAppName, setEnvAppName] = useState("");
  const [envTarget, setEnvTarget] = useState<"" | "dev" | "prod" | "boe">("dev");
  const [switchingEnv, setSwitchingEnv] = useState(false);

  const handleCopyInstallCmd = () => {
    void navigator.clipboard
      .writeText(DOUYIN_CLOUD_INSTALL_CMD)
      .then(() => {
        setCopiedCmd(true);
        window.setTimeout(() => setCopiedCmd(false), 1800);
      })
      .catch(() => {
        onSetFeedback({ error: "复制失败，请手动选中上方命令复制。" });
      });
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    const currentPassword = password;
    if (!trimmedEmail || !currentPassword) {
      onSetFeedback({ error: "请输入抖音开放平台绑定邮箱与密码。", successMsg: "" });
      return;
    }

    setPassword("");
    setLoggingIn(true);
    onSetFeedback({ error: "", successMsg: "" });
    try {
      const resp = await fetch("/api/integrations/douyin-cloud/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmedEmail, password: currentPassword }),
      });
      const data = (await resp.json()) as CliActionResponse;
      if (!resp.ok || !data.ok) {
        onSetFeedback({ error: data.error || "抖音云 CLI 登录失败，请检查邮箱和密码。" });
        return;
      }
      if (data.cli) {
        onStatusChange(data.cli);
      }
      await onRegister(data.cli ?? null);
    } catch (err) {
      onSetFeedback({
        error: err instanceof Error ? `登录请求失败：${err.message}` : "登录请求失败，请重试。",
      });
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    onSetFeedback({ error: "", successMsg: "" });
    try {
      const resp = await fetch("/api/integrations/douyin-cloud/logout", { method: "POST" });
      const data = (await resp.json()) as CliActionResponse;
      if (!resp.ok || !data.ok) {
        onSetFeedback({ error: data.error || "退出抖音云 CLI 登录失败。" });
        return;
      }
      if (data.cli) {
        onStatusChange(data.cli);
      } else {
        await onRefresh();
      }
      onSetFeedback({ error: "", successMsg: "已退出本机抖音云 CLI 登录。" });
    } catch (err) {
      onSetFeedback({
        error: err instanceof Error ? `退出登录失败：${err.message}` : "退出登录失败。",
      });
    } finally {
      setLoggingOut(false);
    }
  };

  const handleEnvSwitch = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedApp = envAppName.trim();
    if (!trimmedApp && !envTarget) {
      onSetFeedback({
        error: "请填写应用名称或选择目标环境（dev / prod / boe）。",
        successMsg: "",
      });
      return;
    }

    setSwitchingEnv(true);
    onSetFeedback({ error: "", successMsg: "" });
    try {
      const payload: { appName?: string; env?: "dev" | "prod" | "boe" } = {};
      if (trimmedApp) payload.appName = trimmedApp;
      if (envTarget) payload.env = envTarget;

      const resp = await fetch("/api/integrations/douyin-cloud/env-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await resp.json()) as CliActionResponse;
      if (!resp.ok || !data.ok) {
        onSetFeedback({ error: data.error || "切换抖音云应用/环境失败。" });
        return;
      }
      if (data.cli) {
        onStatusChange(data.cli);
      }
      const targetDesc = [
        trimmedApp ? `应用 ${trimmedApp}` : "",
        envTarget ? `环境 ${envTarget}` : "",
      ]
        .filter(Boolean)
        .join(" / ");
      onSetFeedback({
        error: "",
        successMsg: `已切换抖音云工作目标（${targetDesc}）${data.output ? `：${data.output.trim().slice(0, 140)}` : "。"}`,
      });
    } catch (err) {
      onSetFeedback({
        error: err instanceof Error ? `切换环境失败：${err.message}` : "切换环境失败。",
      });
    } finally {
      setSwitchingEnv(false);
    }
  };

  const accountLine = (() => {
    if (!status) return "";
    const parts: string[] = [];
    if (status.email) parts.push(status.email);
    if (status.accountSummary && status.accountSummary !== status.email) {
      parts.push(status.accountSummary);
    }
    if (status.version) parts.push(`dycloud ${status.version}`);
    return parts.join(" · ");
  })();

  const busy = submitting || loggingIn || loggingOut;

  return (
    <>
      <div className="gb-modal-header" style={{ paddingBottom: 6 }}>
        <button
          type="button"
          onClick={onBack}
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

      <div className="gb-modal-body" style={{ display: "flex", flexDirection: "column", gap: 15 }}>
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
                background: "var(--gb-subtle)",
                borderColor: "var(--gb-border-strong)",
              }}
            >
              <DouyinCloudLogo size={26} />
            </span>
            <div>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>
                连接抖音云 CLI（@open-dy/cloud-cli）
              </h2>
              <div style={{ fontSize: 12, color: "var(--gb-text-2)", marginTop: 2 }}>
                通过本机{" "}
                <code style={{ fontFamily: "ui-monospace, monospace", fontSize: 11.5 }}>
                  dycloud
                </code>{" "}
                CLI 接入 14 项云托管 MCP 工具与操作知识层
              </div>
            </div>
          </div>
          <button
            type="button"
            className="gb-icon-circle"
            onClick={() => void onRefresh()}
            title="刷新抖音云 CLI 环境状态"
          >
            <RefreshIcon size={15} />
          </button>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
            gap: 8,
          }}
        >
          <div
            style={{
              padding: "8px 10px",
              borderRadius: 12,
              background: "var(--gb-subtle)",
              border: "1px solid var(--gb-border)",
              fontSize: 12,
            }}
          >
            <div style={{ color: "var(--gb-text-3)", fontSize: 11 }}>Node.js（需 &gt;= 14）</div>
            <div
              style={{
                marginTop: 2,
                fontWeight: 600,
                color: !status
                  ? "var(--gb-text-2)"
                  : status.nodeSupported
                    ? "var(--gb-green)"
                    : "var(--gb-danger)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {!status
                ? "检测中…"
                : status.nodeSupported
                  ? `✓ ${status.nodeVersion}`
                  : `版本过低 (${status.nodeVersion})`}
            </div>
          </div>

          <div
            style={{
              padding: "8px 10px",
              borderRadius: 12,
              background: "var(--gb-subtle)",
              border: "1px solid var(--gb-border)",
              fontSize: 12,
            }}
          >
            <div style={{ color: "var(--gb-text-3)", fontSize: 11 }}>dycloud CLI</div>
            <div
              style={{
                marginTop: 2,
                fontWeight: 600,
                color: !status
                  ? "var(--gb-text-2)"
                  : status.installed
                    ? "var(--gb-green)"
                    : "var(--gb-amber)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {!status
                ? "检测中…"
                : status.installed
                  ? `✓ ${status.version || "已安装"}`
                  : "未安装"}
            </div>
          </div>

          <div
            style={{
              padding: "8px 10px",
              borderRadius: 12,
              background: "var(--gb-subtle)",
              border: "1px solid var(--gb-border)",
              fontSize: 12,
            }}
          >
            <div style={{ color: "var(--gb-text-3)", fontSize: 11 }}>Docker（镜像构建/推拉）</div>
            <div
              style={{
                marginTop: 2,
                fontWeight: 600,
                color: !status
                  ? "var(--gb-text-2)"
                  : status.dockerAvailable
                    ? "var(--gb-green)"
                    : "var(--gb-amber)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {!status
                ? "检测中…"
                : status.dockerAvailable
                  ? `✓ ${status.dockerVersion || "已就绪"}`
                  : "未就绪（推拉镜像需启动）"}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {DOUYIN_CLOUD_CAPABILITIES.map((cap) => (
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

        {plugin && (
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
                  {plugin.enabled
                    ? `已接入 meowDot（${plugin.toolCount || 14} 项抖音云工具已开放给全部 Bot）`
                    : "已安装但当前已暂停"}
                </strong>
              </span>
            </div>
            <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="gb-pill-btn"
                disabled={busyId === plugin.installationId}
                onClick={() =>
                  void onTogglePlugin(plugin.installationId, plugin.revision, !plugin.enabled)
                }
              >
                {plugin.enabled ? "暂停" : "启用"}
              </button>
              <button
                type="button"
                className="gb-pill-btn"
                style={{ color: "var(--gb-danger)" }}
                disabled={busyId === plugin.installationId}
                onClick={() => void onUninstallPlugin(plugin.installationId, plugin.revision)}
              >
                断开移除
              </button>
            </div>
          </div>
        )}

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
          {loading && !status ? (
            <div style={{ textAlign: "center", padding: "16px 0", color: "var(--gb-text-2)" }}>
              正在检测本机抖音云 CLI、Node.js 与 Docker 环境…
            </div>
          ) : !status?.installed ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>本机尚未安装抖音云官方 CLI</div>
              <div style={{ fontSize: 12.5, color: "var(--gb-text-2)", lineHeight: 1.6 }}>
                在终端执行官方安装命令后，点击下方或右上角刷新即可使用邮箱登录并一键接入：
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 10px",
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
                    overflowX: "auto",
                    whiteSpace: "nowrap",
                  }}
                >
                  {DOUYIN_CLOUD_INSTALL_CMD}
                </code>
                <button
                  type="button"
                  className="gb-pill-btn"
                  style={{
                    padding: "4px 10px",
                    fontSize: 11.5,
                    flexShrink: 0,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                  onClick={handleCopyInstallCmd}
                >
                  <CopyIcon size={12} />
                  <span>{copiedCmd ? "已复制 ✓" : "复制命令"}</span>
                </button>
              </div>
              {status?.note && (
                <div style={{ fontSize: 12, color: "var(--gb-text-3)" }}>{status.note}</div>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="gb-pill-btn gb-pill-btn-dark"
                  disabled={loading}
                  onClick={() => void onRefresh()}
                >
                  {loading ? "检测中…" : "安装完成后刷新检测"}
                </button>
              </div>
            </div>
          ) : !status.loggedIn ? (
            <form
              onSubmit={(e) => void handleLogin(e)}
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>使用抖音开放平台邮箱登录 CLI</div>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--gb-text-2)",
                    marginTop: 4,
                    lineHeight: 1.55,
                  }}
                >
                  dycloud-cli
                  仅支持邮箱登录；若你使用手机号注册账号，请先在抖音开放平台控制台绑定邮箱。登录凭据仅提交给本机
                  CLI，不留存在浏览器状态中。
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <input
                  type="email"
                  className="gb-field"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="绑定邮箱（name@example.com）"
                  autoComplete="username"
                  disabled={busy}
                />
                <input
                  type="password"
                  className="gb-field"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="登录密码"
                  autoComplete="current-password"
                  disabled={busy}
                />
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button
                  type="submit"
                  className="gb-pill-btn gb-pill-btn-dark"
                  style={{ padding: "8px 18px", fontSize: 13 }}
                  disabled={busy || !email.trim() || !password}
                >
                  {loggingIn ? "正在登录 CLI…" : submitting ? "正在接入…" : "登录并接入 meowDot"}
                </button>
                <button
                  type="button"
                  className="gb-pill-btn"
                  style={{ padding: "8px 14px", fontSize: 13 }}
                  disabled={busy}
                  onClick={() => void onRegister(status)}
                >
                  直接接入 MCP（稍后登录）
                </button>
              </div>
            </form>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>本机抖音云 CLI 已登录就绪</div>
                <div style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                  {accountLine || "已完成本机 CLI 登录"}
                </div>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="gb-pill-btn gb-pill-btn-dark"
                  style={{ padding: "8px 18px", fontSize: 13 }}
                  disabled={busy}
                  onClick={() => void onRegister(status)}
                >
                  {submitting ? "接入中…" : plugin ? "重新同步接入 meowDot" : "一键接入 meowDot"}
                </button>
                <button
                  type="button"
                  className="gb-pill-btn"
                  style={{ color: "var(--gb-danger)", padding: "8px 14px", fontSize: 13 }}
                  disabled={busy}
                  onClick={() => void handleLogout()}
                >
                  {loggingOut ? "退出中…" : "退出 CLI 登录"}
                </button>
              </div>

              <form
                onSubmit={(e) => void handleEnvSwitch(e)}
                style={{
                  paddingTop: 12,
                  borderTop: "1px solid var(--gb-border)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 600, color: "var(--gb-text-2)" }}>
                  切换应用与环境（dycloud env:switch）
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <input
                    className="gb-field"
                    style={{ flex: "1 1 180px" }}
                    value={envAppName}
                    onChange={(e) => setEnvAppName(e.target.value)}
                    placeholder="应用名称（可选）"
                    disabled={switchingEnv}
                  />
                  <select
                    className="gb-field"
                    aria-label="目标环境"
                    style={{ width: 130, flexShrink: 0 }}
                    value={envTarget}
                    onChange={(e) => setEnvTarget(e.target.value as "" | "dev" | "prod" | "boe")}
                    disabled={switchingEnv}
                  >
                    <option value="">不修改环境</option>
                    <option value="dev">dev（开发）</option>
                    <option value="prod">prod（线上）</option>
                    <option value="boe">boe（测试）</option>
                  </select>
                  <button
                    type="submit"
                    className="gb-pill-btn"
                    style={{ flexShrink: 0 }}
                    disabled={switchingEnv || (!envAppName.trim() && !envTarget)}
                  >
                    {switchingEnv ? "切换中…" : "切换环境"}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>

        {successMsg && (
          <div
            style={{
              fontSize: 12.5,
              color: "var(--gb-green)",
              padding: "9px 12px",
              borderRadius: 10,
              background: "rgba(22, 163, 74, 0.08)",
            }}
          >
            {successMsg}
          </div>
        )}

        {error && (
          <div style={{ fontSize: 12.5, color: "var(--gb-danger)", lineHeight: 1.5 }}>{error}</div>
        )}

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            fontSize: 12,
            color: "var(--gb-text-3)",
          }}
        >
          <span>需 Node.js &gt;= 14；镜像推拉需本地 Docker</span>
          <a
            href={DOUYIN_CLOUD_DOCS_URL}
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
            <span>抖音云 CLI 官方文档</span>
            <ExternalArrowIcon size={12} />
          </a>
        </div>
      </div>
    </>
  );
}
