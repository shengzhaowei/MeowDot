import type {
  Approval,
  AuditEntry,
  Bot,
  BuiltinCatalog,
  Group,
  ModelInfo,
  Provider,
  Routine,
} from "@pibot/protocol";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GrokPeer } from "../rpc-client.tsx";
import { BlobAvatar, GROK_BLOB_PRESETS, resolveBlobSpec } from "./BlobAvatar.tsx";
import { ClockIcon, CloseIcon, ShieldIcon } from "./GrokIcons.tsx";

const CUSTOM_VENDOR_PRESETS = [
  {
    label: "DeepSeek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    modelId: "deepseek-chat",
  },
  {
    label: "通义千问",
    name: "Qwen",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    modelId: "qwen-plus",
  },
  {
    label: "OpenRouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    modelId: "anthropic/claude-sonnet-4",
  },
  {
    label: "硅基流动",
    name: "SiliconFlow",
    baseUrl: "https://api.siliconflow.cn/v1",
    modelId: "deepseek-ai/DeepSeek-V3",
  },
  {
    label: "Muse Spark",
    name: "Muse",
    baseUrl: "http://localhost:3100/api/llm-proxy/muse/v1",
    modelId: "muse-spark",
  },
] as const;

const CRON_PRESETS = [
  { label: "每天 09:00", expr: "0 9 * * *" },
  { label: "工作日 09:00", expr: "0 9 * * 1-5" },
  { label: "每周五 17:30", expr: "30 17 * * 5" },
  { label: "每小时", expr: "0 * * * *" },
] as const;

function detectLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
  } catch {
    return "Asia/Shanghai";
  }
}

// Only a click landing directly on the backdrop (not on modal content bubbling
// up) closes the modal. This replaces the inner container's stopPropagation
// click handler, so the modal body is no longer a clickable static element.
function handleBackdropClick(e: ReactMouseEvent<HTMLButtonElement>, onClose: () => void): void {
  if (e.target === e.currentTarget) onClose();
}

/* ==========================================================================
   1. Settings Modal (Dual-Model Collaboration, Providers & API Keys, Custom OpenAI)
   ========================================================================== */
export function GrokSettingsModal({
  open,
  peer,
  theme,
  onToggleTheme,
  onClose,
  onChanged,
}: {
  open: boolean;
  peer: GrokPeer | null;
  theme: "light" | "dark";
  onToggleTheme(): void;
  onClose(): void;
  onChanged(): void;
}) {
  const [tab, setTab] = useState<"models" | "custom" | "general">("models");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<string>("deepseek");
  // Latest selected provider for `load`, so the load-on-open effect does not
  // re-run (and refetch + clear notices) every time the user picks a provider.
  const selectedProviderRef = useRef(selectedProvider);
  useEffect(() => {
    selectedProviderRef.current = selectedProvider;
  }, [selectedProvider]);
  const [apiKey, setApiKey] = useState("");
  const [defaultModelKey, setDefaultModelKey] = useState("");
  const [auxiliaryModelKey, setAuxiliaryModelKey] = useState("");

  // Custom OpenAI-compatible provider
  const [customName, setCustomName] = useState("DeepSeek");
  const [customBaseUrl, setCustomBaseUrl] = useState("https://api.deepseek.com/v1");
  const [customApiKey, setCustomApiKey] = useState("");
  const [customModelId, setCustomModelId] = useState("deepseek-chat");

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!peer) return;
    const [provList, modelList, settings] = await Promise.all([
      peer.call("providers.list", undefined).catch(() => []),
      peer.call("models.list", { availableOnly: true }).catch(() => []),
      peer.call("settings.get", undefined).catch(() => null),
    ]);
    setProviders(provList);
    setModels(modelList);
    setDefaultModelKey(
      settings?.defaultModel
        ? `${settings.defaultModel.provider}::${settings.defaultModel.id}`
        : "",
    );
    setAuxiliaryModelKey(
      settings?.auxiliaryModel
        ? `${settings.auxiliaryModel.provider}::${settings.auxiliaryModel.id}`
        : "",
    );
    const firstProvider = provList[0];
    if (firstProvider && !provList.some((p) => p.id === selectedProviderRef.current)) {
      setSelectedProvider(firstProvider.id);
    }
  }, [peer]);

  useEffect(() => {
    if (open) {
      setNotice("");
      setError("");
      void load();
    }
  }, [open, load]);

  if (!open) return null;

  const saveProviderKey = async () => {
    if (!peer || !apiKey.trim()) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await peer.call("providers.setApiKey", {
        providerId: selectedProvider,
        apiKey: apiKey.trim(),
      });
      setApiKey("");
      await load();
      onChanged();
      setNotice("API Key 已加密保存");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const saveCustomProvider = async (role: "default" | "auxiliary") => {
    if (!peer || !customBaseUrl.trim() || !customModelId.trim()) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const id = `custom-${
        customName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .slice(0, 24) || "llm"
      }`;
      await peer.call("customProviders.upsert", {
        id,
        name: customName.trim() || "Custom LLM",
        baseUrl: customBaseUrl.trim(),
        api: "openai-completions",
        ...(customApiKey.trim() ? { apiKey: customApiKey.trim() } : {}),
        models: [{ id: customModelId.trim(), name: customModelId.trim() }],
      });
      if (role === "default") {
        await peer.call("settings.set", {
          defaultModel: { provider: id, id: customModelId.trim(), thinkingLevel: "off" },
        });
        const allBots = await peer.call("bots.list", {}).catch(() => []);
        for (const b of allBots) {
          if (!b.modelProvider || !b.modelId) {
            await peer
              .call("bots.update", {
                botId: b.id,
                modelProvider: id,
                modelId: customModelId.trim(),
                thinkingLevel: "off",
              })
              .catch(() => undefined);
          }
        }
      } else {
        await peer.call("settings.set", {
          auxiliaryModel: { provider: id, id: customModelId.trim() },
        });
      }
      setCustomApiKey("");
      await load();
      onChanged();
      setNotice(
        role === "default"
          ? "自定义模型已保存并设为主力工具模型"
          : "自定义模型已保存并设为辅助/创作模型",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存自定义提供商失败");
    } finally {
      setBusy(false);
    }
  };

  const selectDefaultModel = async (combined: string) => {
    setDefaultModelKey(combined);
    if (!peer) return;
    setError("");
    try {
      if (!combined) {
        await peer.call("settings.set", { defaultModel: null });
      } else {
        const [provider, id] = combined.split("::");
        if (!provider || !id) return;
        await peer.call("settings.set", {
          defaultModel: { provider, id, thinkingLevel: "off" },
        });
      }
      onChanged();
      setNotice("主力工具编排模型已更新");
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换主力模型失败");
    }
  };

  const selectAuxiliaryModel = async (combined: string) => {
    setAuxiliaryModelKey(combined);
    if (!peer) return;
    setError("");
    try {
      if (!combined) {
        await peer.call("settings.set", { auxiliaryModel: null });
      } else {
        const [provider, id] = combined.split("::");
        if (!provider || !id) return;
        await peer.call("settings.set", { auxiliaryModel: { provider, id } });
      }
      onChanged();
      setNotice("辅助 / 创作模型已更新");
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换辅助模型失败");
    }
  };

  const isMuseDefault = defaultModelKey.startsWith("custom-muse::");

  return (
    <button
      type="button"
      className="gb-modal-backdrop"
      style={{ cursor: "default" }}
      aria-label="关闭设置弹窗"
      onClick={(e) => handleBackdropClick(e, onClose)}
    >
      <div className="gb-modal gb-modal-sm">
        <div className="gb-modal-header">
          <h2 className="gb-modal-title">设置</h2>
          <button type="button" className="gb-icon-circle" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>

        <div
          className="gb-modal-body"
          style={{ display: "flex", flexDirection: "column", gap: 16 }}
        >
          <div style={{ display: "flex", gap: 6 }}>
            {(
              [
                ["models", "双模型与密钥"],
                ["custom", "自定义 OpenAI 兼容"],
                ["general", "外观与通用"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`gb-pill-btn ${tab === id ? "gb-pill-btn-dark" : ""}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "models" && (
            <>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <label
                  htmlFor="settings-provider"
                  style={{ fontSize: 12.5, color: "var(--gb-text-2)" }}
                >
                  选择内置厂商并配置 Key
                </label>
                <select
                  id="settings-provider"
                  className="gb-field"
                  value={selectedProvider}
                  onChange={(e) => setSelectedProvider(e.target.value)}
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.configured ? "（已配置）" : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <label
                  htmlFor="settings-api-key"
                  style={{ fontSize: 12.5, color: "var(--gb-text-2)" }}
                >
                  API Key
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    id="settings-api-key"
                    type="password"
                    className="gb-field"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-..."
                  />
                  <button
                    type="button"
                    className="gb-pill-btn gb-pill-btn-dark"
                    disabled={busy || !apiKey.trim()}
                    onClick={() => void saveProviderKey()}
                    style={{ whiteSpace: "nowrap", padding: "0 18px" }}
                  >
                    保存
                  </button>
                </div>
              </div>

              {models.length > 0 && (
                <>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <label
                      htmlFor="settings-default-model"
                      style={{ fontSize: 12.5, color: "var(--gb-text-2)" }}
                    >
                      主力工具编排模型（定时任务与多工具调用，当前可用 {models.length} 个）
                    </label>
                    <select
                      id="settings-default-model"
                      className="gb-field"
                      value={defaultModelKey}
                      onChange={(e) => void selectDefaultModel(e.target.value)}
                    >
                      <option value="">自动选择首个可用模型</option>
                      {models.map((m) => (
                        <option key={`${m.provider}::${m.id}`} value={`${m.provider}::${m.id}`}>
                          {m.provider} / {m.name || m.id}
                        </option>
                      ))}
                    </select>
                    {isMuseDefault && (
                      <div
                        style={{
                          fontSize: 11.5,
                          lineHeight: 1.5,
                          color: "var(--gb-text-2)",
                          background: "var(--gb-subtle)",
                          borderRadius: 10,
                          padding: "7px 10px",
                        }}
                      >
                        当前主力为 Muse 桥接模式，飞书收发已打通。如需任意 MCP
                        与定时任务全工具自由编排，建议在上方或「自定义 OpenAI 兼容」接入原生支持
                        tools 的主力模型，并把 Muse 留作辅助模型或单个 Bot 的专属模型。
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <label
                      htmlFor="settings-aux-model"
                      style={{ fontSize: 12.5, color: "var(--gb-text-2)" }}
                    >
                      辅助 / 轻量任务模型（摘要、记忆提取与低成本任务）
                    </label>
                    <select
                      id="settings-aux-model"
                      className="gb-field"
                      value={auxiliaryModelKey}
                      onChange={(e) => void selectAuxiliaryModel(e.target.value)}
                    >
                      <option value="">跟随主力模型</option>
                      {models.map((m) => (
                        <option key={`aux-${m.provider}::${m.id}`} value={`${m.provider}::${m.id}`}>
                          {m.provider} / {m.name || m.id}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}
            </>
          )}

          {tab === "custom" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--gb-text-2)",
                    display: "block",
                    marginBottom: 6,
                  }}
                >
                  一键填入常用厂商预设
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {CUSTOM_VENDOR_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className="gb-pill-btn"
                      style={{ height: 28, fontSize: 11.5, padding: "0 10px" }}
                      onClick={() => {
                        setCustomName(preset.name);
                        setCustomBaseUrl(preset.baseUrl);
                        setCustomModelId(preset.modelId);
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label
                  htmlFor="custom-provider-name"
                  style={{ fontSize: 12, color: "var(--gb-text-2)" }}
                >
                  提供商名称
                </label>
                <input
                  id="custom-provider-name"
                  className="gb-field"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                />
              </div>
              <div>
                <label
                  htmlFor="custom-base-url"
                  style={{ fontSize: 12, color: "var(--gb-text-2)" }}
                >
                  Base URL
                </label>
                <input
                  id="custom-base-url"
                  className="gb-field"
                  value={customBaseUrl}
                  onChange={(e) => setCustomBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                />
              </div>
              <div>
                <label
                  htmlFor="custom-model-id"
                  style={{ fontSize: 12, color: "var(--gb-text-2)" }}
                >
                  Model ID
                </label>
                <input
                  id="custom-model-id"
                  className="gb-field"
                  value={customModelId}
                  onChange={(e) => setCustomModelId(e.target.value)}
                  placeholder="deepseek-chat / qwen-plus"
                />
              </div>
              <div>
                <label htmlFor="custom-api-key" style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                  API Key
                </label>
                <input
                  id="custom-api-key"
                  type="password"
                  className="gb-field"
                  value={customApiKey}
                  onChange={(e) => setCustomApiKey(e.target.value)}
                  placeholder="sk-..."
                />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button
                  type="button"
                  className="gb-pill-btn"
                  disabled={busy}
                  onClick={() => void saveCustomProvider("auxiliary")}
                >
                  设为辅助模型
                </button>
                <button
                  type="button"
                  className="gb-pill-btn gb-pill-btn-dark"
                  disabled={busy}
                  onClick={() => void saveCustomProvider("default")}
                >
                  保存并设为主力模型
                </button>
              </div>
            </div>
          )}

          {tab === "general" && (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <div style={{ fontWeight: 600 }}>界面外观</div>
                <div style={{ fontSize: 12.5, color: "var(--gb-text-2)" }}>
                  切换 meowDot 纯白浅色 / 曜石深色模式
                </div>
              </div>
              <button
                type="button"
                className="gb-pill-btn gb-pill-btn-dark"
                onClick={onToggleTheme}
              >
                当前：{theme === "light" ? "浅色" : "深色"}（点击切换）
              </button>
            </div>
          )}

          {notice && <div style={{ fontSize: 12.5, color: "var(--gb-green)" }}>{notice}</div>}
          {error && <div style={{ fontSize: 12.5, color: "var(--gb-danger)" }}>{error}</div>}
        </div>
      </div>
    </button>
  );
}

/* ==========================================================================
   2. New Bot / Routine / Bot Templates / Group Modal
   ========================================================================== */
export function NewBotGroupModal({
  open,
  initialTab,
  peer,
  bots,
  onClose,
  onCreatedBot,
  onCreatedGroup,
  onCreatedRoutine,
}: {
  open: boolean;
  initialTab: "bot" | "group" | "routine" | "templates";
  peer: GrokPeer | null;
  bots: Bot[];
  onClose(): void;
  onCreatedBot(bot: Bot): void;
  onCreatedGroup(group: Group): void;
  onCreatedRoutine(routine: Routine): void;
}) {
  const [tab, setTab] = useState<"bot" | "group" | "routine" | "templates">(initialTab);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [presetIdx, setPresetIdx] = useState(0);

  // Group creation
  const [groupName, setGroupName] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);

  // Routine creation
  const [routineName, setRoutineName] = useState("");
  const [routineBotId, setRoutineBotId] = useState("");
  const [routineCron, setRoutineCron] = useState("0 9 * * *");
  const [routineInstructions, setRoutineInstructions] = useState("");

  // Built-in catalog
  const [catalog, setCatalog] = useState<BuiltinCatalog | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setError("");
    setMemberIds(bots.slice(0, 3).map((b) => b.id));
    const defaultBot = bots.find((b) => b.isMain) ?? bots[0];
    if (defaultBot)
      setRoutineBotId((prev) => (prev && bots.some((b) => b.id === prev) ? prev : defaultBot.id));
    if (peer) {
      void peer
        .call("builtin.catalog", undefined)
        .then(setCatalog)
        .catch(() => setCatalog(null));
    }
  }, [open, initialTab, peer, bots]);

  if (!open) return null;

  const createBot = async () => {
    if (!peer || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      const preset = GROK_BLOB_PRESETS[presetIdx];
      if (!preset) return;
      const created = await peer.call("bots.create", {
        name: name.trim(),
        description: desc.trim() || `${name.trim()} 专属助手`,
        avatarShape: preset.pibotShape,
        avatarColor: preset.pibotColor,
        category: "chat",
      });
      setName("");
      setDesc("");
      onCreatedBot(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建 Bot 失败");
    } finally {
      setBusy(false);
    }
  };

  const createGroup = async () => {
    if (!peer || !groupName.trim() || memberIds.length === 0) return;
    setBusy(true);
    setError("");
    try {
      const created = await peer.call("groups.create", {
        name: groupName.trim(),
        botIds: memberIds,
      });
      setGroupName("");
      onCreatedGroup(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建群聊失败");
    } finally {
      setBusy(false);
    }
  };

  const createRoutine = async () => {
    if (!peer || !routineBotId || !routineName.trim() || !routineInstructions.trim()) return;
    setBusy(true);
    setError("");
    try {
      const timezone = detectLocalTimezone();
      const created = await peer.call("routines.create", {
        botId: routineBotId,
        name: routineName.trim().slice(0, 40),
        instructions: routineInstructions.trim(),
        triggers: [{ kind: "cron", expr: routineCron.trim(), timezone }],
        workplace: { kind: "folder", folderId: "home" },
        enabled: true,
      });
      setRoutineName("");
      setRoutineInstructions("");
      onCreatedRoutine(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建定时任务失败");
    } finally {
      setBusy(false);
    }
  };

  const createFromRole = async (roleId: string) => {
    if (!peer) return;
    setBusy(true);
    setError("");
    try {
      const res = await peer.call("builtin.createBot", { roleId });
      onCreatedBot(res.bot);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "套用角色模板失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className="gb-modal-backdrop"
      style={{ cursor: "default" }}
      aria-label="关闭新建弹窗"
      onClick={(e) => handleBackdropClick(e, onClose)}
    >
      <div className="gb-modal gb-modal-sm">
        <div className="gb-modal-header">
          <h2 className="gb-modal-title">新建</h2>
          <button type="button" className="gb-icon-circle" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>
        <div
          className="gb-modal-body"
          style={{ display: "flex", flexDirection: "column", gap: 14 }}
        >
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {(
              [
                ["bot", "新建 Bot"],
                ["routine", "定时任务"],
                ["templates", "Bot 模板"],
                ["group", "新建协作群"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`gb-pill-btn ${tab === id ? "gb-pill-btn-dark" : ""}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "bot" && (
            <>
              <div>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--gb-text-2)",
                    display: "block",
                    marginBottom: 8,
                  }}
                >
                  选择 3D 全息吉祥物造型（悬停预览表情）
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                    gap: 8,
                  }}
                >
                  {GROK_BLOB_PRESETS.map((p, idx) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPresetIdx(idx)}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        gap: 4,
                        padding: "10px 6px 8px",
                        borderRadius: 14,
                        background: presetIdx === idx ? "var(--gb-active)" : "var(--gb-subtle)",
                        border:
                          presetIdx === idx
                            ? "1.5px solid var(--gb-text)"
                            : "1.5px solid transparent",
                        transition: "background 140ms ease, border-color 140ms ease",
                      }}
                      title={p.label}
                    >
                      <BlobAvatar
                        id={p.id}
                        shapeOverride={p.shape}
                        size={44}
                        interactive
                        showAura={presetIdx === idx}
                      />
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: presetIdx === idx ? 600 : 500,
                          color: presetIdx === idx ? "var(--gb-text)" : "var(--gb-text-2)",
                        }}
                      >
                        {p.label.split(" · ")[0]}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label htmlFor="newbot-name" style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                  Bot 名称
                </label>
                <input
                  id="newbot-name"
                  className="gb-field"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：写技术博客 / 权限设计bot"
                />
              </div>
              <div>
                <label htmlFor="newbot-desc" style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                  职责与人设描述
                </label>
                <textarea
                  id="newbot-desc"
                  rows={3}
                  className="gb-field"
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  placeholder="描述它擅长的任务、语气或工作方式…"
                />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="gb-pill-btn gb-pill-btn-dark"
                  disabled={busy || !name.trim()}
                  onClick={() => void createBot()}
                >
                  {busy ? "创建中…" : "创建 Bot"}
                </button>
              </div>
            </>
          )}

          {tab === "routine" && (
            <>
              <div>
                <label htmlFor="routine-name" style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                  定时任务名称
                </label>
                <input
                  id="routine-name"
                  className="gb-field"
                  maxLength={40}
                  value={routineName}
                  onChange={(e) => setRoutineName(e.target.value)}
                  placeholder="例如：每日 AI 日报 / 飞书待办晨报"
                />
              </div>
              <div>
                <label htmlFor="routine-bot" style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                  执行 Bot
                </label>
                <select
                  id="routine-bot"
                  className="gb-field"
                  value={routineBotId}
                  onChange={(e) => setRoutineBotId(e.target.value)}
                >
                  {bots.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="routine-cron"
                  style={{
                    fontSize: 12,
                    color: "var(--gb-text-2)",
                    display: "block",
                    marginBottom: 6,
                  }}
                >
                  触发频率（5 段 Cron · 时区 {detectLocalTimezone()}）
                </label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                  {CRON_PRESETS.map((preset) => (
                    <button
                      key={preset.expr}
                      type="button"
                      className={`gb-pill-btn ${routineCron === preset.expr ? "gb-pill-btn-dark" : ""}`}
                      style={{ height: 28, fontSize: 11.5, padding: "0 10px" }}
                      onClick={() => setRoutineCron(preset.expr)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  id="routine-cron"
                  className="gb-field"
                  value={routineCron}
                  onChange={(e) => setRoutineCron(e.target.value)}
                  placeholder="0 9 * * *"
                  style={{ fontFamily: "ui-monospace, monospace" }}
                />
              </div>
              <div>
                <label
                  htmlFor="routine-instructions"
                  style={{ fontSize: 12, color: "var(--gb-text-2)" }}
                >
                  执行指令
                </label>
                <textarea
                  id="routine-instructions"
                  rows={4}
                  className="gb-field"
                  value={routineInstructions}
                  onChange={(e) => setRoutineInstructions(e.target.value)}
                  placeholder="例如：汇总昨天最重要的 5 条技术更新，提炼成 300 字中文简报，并在必要时起草飞书消息发给我确认。"
                />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="gb-pill-btn gb-pill-btn-dark"
                  disabled={
                    busy || !routineName.trim() || !routineInstructions.trim() || !routineBotId
                  }
                  onClick={() => void createRoutine()}
                >
                  {busy ? "创建中…" : "创建并启用"}
                </button>
              </div>
            </>
          )}

          {tab === "templates" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {(catalog?.roles ?? []).slice(0, 12).map((role) => (
                <div
                  key={role.id}
                  className="gb-app-row"
                  style={{ background: "var(--gb-subtle)" }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <BlobAvatar
                      id={role.id}
                      avatarShape={role.avatar.shape}
                      avatarColor={role.avatar.color}
                      size={36}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                        {role.defaultBotName || role.name}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--gb-text-2)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {role.summary}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="gb-pill-btn gb-pill-btn-dark"
                    disabled={busy}
                    onClick={() => void createFromRole(role.id)}
                  >
                    创建
                  </button>
                </div>
              ))}
              {!catalog?.roles.length && (
                <div style={{ textAlign: "center", padding: 24, color: "var(--gb-text-3)" }}>
                  正在读取内置角色模板…
                </div>
              )}
            </div>
          )}

          {tab === "group" && (
            <>
              <div>
                <label htmlFor="group-name" style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                  协作群名称
                </label>
                <input
                  id="group-name"
                  className="gb-field"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="例如：产品研发协作群"
                />
              </div>
              <div>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--gb-text-2)",
                    display: "block",
                    marginBottom: 6,
                  }}
                >
                  选择入群成员（已选 {memberIds.length}）
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {bots.map((b) => {
                    const checked = memberIds.includes(b.id);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        className={`gb-pill-btn ${checked ? "gb-pill-btn-dark" : ""}`}
                        onClick={() =>
                          setMemberIds((prev) =>
                            checked
                              ? prev.length > 1
                                ? prev.filter((x) => x !== b.id)
                                : prev
                              : [...prev, b.id],
                          )
                        }
                      >
                        <BlobAvatar
                          id={b.id}
                          avatarShape={b.avatarShape}
                          avatarColor={b.avatarColor}
                          isMain={b.isMain}
                          size={16}
                        />
                        <span>{b.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="gb-pill-btn gb-pill-btn-dark"
                  disabled={busy || !groupName.trim() || memberIds.length === 0}
                  onClick={() => void createGroup()}
                >
                  创建协作群
                </button>
              </div>
            </>
          )}

          {error && <div style={{ fontSize: 12.5, color: "var(--gb-danger)" }}>{error}</div>}
        </div>
      </div>
    </button>
  );
}

/* ==========================================================================
   3. Ops Modal (Approvals / Routines / Audit)
   ========================================================================== */
export function GrokOpsModal({
  open,
  initialTab,
  peer,
  approvals,
  routines,
  onResolveApproval,
  onRunRoutine,
  onToggleRoutine,
  onDeleteRoutine,
  onOpenRoutine,
  onNewRoutine,
  onClose,
}: {
  open: boolean;
  initialTab: "approvals" | "routines" | "audit";
  peer: GrokPeer | null;
  approvals: Approval[];
  routines: Routine[];
  onResolveApproval(
    id: string,
    decision: "allow" | "deny",
    remember: boolean,
    editedContent?: string,
  ): Promise<void>;
  onRunRoutine(id: string): Promise<void>;
  onToggleRoutine(id: string, enabled: boolean): Promise<void>;
  onDeleteRoutine(id: string): Promise<void>;
  onOpenRoutine(id: string): void;
  onNewRoutine(): void;
  onClose(): void;
}) {
  const [tab, setTab] = useState<"approvals" | "routines" | "audit">(initialTab);
  const [audit, setAudit] = useState<AuditEntry[]>([]);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    if (!peer) return;
    void peer
      .call("audit.list", { limit: 50 })
      .then(setAudit)
      .catch(() => setAudit([]));
  }, [open, initialTab, peer]);

  if (!open) return null;

  return (
    <button
      type="button"
      className="gb-modal-backdrop"
      style={{ cursor: "default" }}
      aria-label="关闭工作台中心弹窗"
      onClick={(e) => handleBackdropClick(e, onClose)}
    >
      <div className="gb-modal">
        <div className="gb-modal-header">
          <h2 className="gb-modal-title">工作台中心</h2>
          <button type="button" className="gb-icon-circle" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>
        <div
          className="gb-modal-body"
          style={{ display: "flex", flexDirection: "column", gap: 14 }}
        >
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {(
              [
                ["approvals", `待办审批 (${approvals.length})`],
                ["routines", `定时任务 (${routines.length})`],
                ["audit", `操作记录 (${audit.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`gb-pill-btn ${tab === id ? "gb-pill-btn-dark" : ""}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
            {tab === "routines" && (
              <button
                type="button"
                className="gb-pill-btn gb-pill-btn-dark"
                style={{ marginLeft: "auto" }}
                onClick={onNewRoutine}
              >
                + 新建定时任务
              </button>
            )}
          </div>

          {tab === "approvals" &&
            (approvals.length === 0 ? (
              <div style={{ padding: 36, textAlign: "center", color: "var(--gb-text-3)" }}>
                暂无待处理审批
              </div>
            ) : (
              approvals.map((ap) => (
                <div
                  key={ap.id}
                  style={{
                    padding: 14,
                    borderRadius: 14,
                    background: "var(--gb-subtle)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <ShieldIcon size={15} style={{ color: "var(--gb-amber)" }} />
                    <strong>{ap.localized?.zh?.title || ap.title}</strong>
                  </div>
                  {ap.draft && (
                    <div style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                      {ap.draft.connectorName} ·{" "}
                      <code style={{ fontFamily: "ui-monospace, monospace" }}>{ap.draft.tool}</code>
                    </div>
                  )}
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <button
                      type="button"
                      className="gb-pill-btn"
                      onClick={() => {
                        void onResolveApproval(ap.id, "deny", false).catch((err) =>
                          window.alert(err instanceof Error ? err.message : "操作失败"),
                        );
                      }}
                    >
                      {ap.draft ? "放弃发送" : "拒绝"}
                    </button>
                    <button
                      type="button"
                      className="gb-pill-btn gb-pill-btn-dark"
                      onClick={() => {
                        void onResolveApproval(ap.id, "allow", false).catch((err) =>
                          window.alert(err instanceof Error ? err.message : "操作失败"),
                        );
                      }}
                    >
                      {ap.draft ? "确认发送" : "允许一次"}
                    </button>
                  </div>
                </div>
              ))
            ))}

          {tab === "routines" &&
            (routines.length === 0 ? (
              <div
                style={{
                  padding: 36,
                  textAlign: "center",
                  color: "var(--gb-text-3)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 12,
                }}
              >
                <ClockIcon size={24} />
                <div>暂无定时任务，创建一个让 Bot 按时主动推送简报或执行检查</div>
                <button
                  type="button"
                  className="gb-pill-btn gb-pill-btn-dark"
                  onClick={onNewRoutine}
                >
                  + 新建定时任务
                </button>
              </div>
            ) : (
              routines.map((r) => (
                <div
                  key={r.id}
                  style={{
                    padding: 14,
                    borderRadius: 14,
                    background: "var(--gb-subtle)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{r.name}</div>
                    <span className="gb-badge">{r.enabled ? "已开启" : "已暂停"}</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--gb-text-2)", lineHeight: 1.5 }}>
                    {r.instructions}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "flex-end",
                      gap: 6,
                      flexWrap: "wrap",
                    }}
                  >
                    <button
                      type="button"
                      className="gb-pill-btn"
                      style={{ height: 28, fontSize: 12 }}
                      onClick={() => onOpenRoutine(r.id)}
                    >
                      查看对话
                    </button>
                    <button
                      type="button"
                      className="gb-pill-btn"
                      style={{ height: 28, fontSize: 12 }}
                      onClick={() => void onToggleRoutine(r.id, !r.enabled)}
                    >
                      {r.enabled ? "暂停" : "开启"}
                    </button>
                    <button
                      type="button"
                      className="gb-pill-btn gb-pill-btn-dark"
                      style={{ height: 28, fontSize: 12 }}
                      onClick={() => {
                        onClose();
                        void onRunRoutine(r.id);
                      }}
                    >
                      立即运行
                    </button>
                    <button
                      type="button"
                      className="gb-pill-btn"
                      style={{ height: 28, fontSize: 12, color: "var(--gb-danger)" }}
                      onClick={() => void onDeleteRoutine(r.id)}
                    >
                      删除
                    </button>
                  </div>
                </div>
              ))
            ))}

          {tab === "audit" &&
            (audit.length === 0 ? (
              <div style={{ padding: 36, textAlign: "center", color: "var(--gb-text-3)" }}>
                暂无操作记录
              </div>
            ) : (
              audit.map((entry) => (
                <div
                  key={entry.id}
                  className="gb-app-row"
                  style={{ background: "var(--gb-subtle)" }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{entry.summary}</div>
                    <div style={{ fontSize: 11.5, color: "var(--gb-text-2)" }}>
                      {entry.kind} · {new Date(entry.at).toLocaleString("zh-CN")}
                    </div>
                  </div>
                </div>
              ))
            ))}
        </div>
      </div>
    </button>
  );
}

/* ==========================================================================
   4. Bot Details Slide-Over Drawer (clicked from Top Floating Bot Pill)
   ========================================================================== */
export function BotDetailsDrawer({
  open,
  bot,
  isHero,
  peer,
  onClose,
  onSetHero,
  onUpdated,
}: {
  open: boolean;
  bot: Bot | null;
  isHero: boolean;
  peer: GrokPeer | null;
  onClose(): void;
  onSetHero(botId: string): void;
  onUpdated(): void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [shapeIdx, setShapeIdx] = useState(0);
  const [modelKey, setModelKey] = useState("");
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [saving, setSaving] = useState(false);

  // Form fields mirror the selected bot, read as primitives (not the `bot`
  // object) so the effect only re-runs when a displayed value actually
  // changes, and never resets the form just because the parent passed a new
  // `bot` object identity.
  const botId = bot?.id;
  const botName = bot?.name;
  const botDescription = bot?.description;
  const botModelKey =
    bot?.modelProvider && bot?.modelId ? `${bot.modelProvider}::${bot.modelId}` : "";
  const botAvatarShape = bot?.avatarShape;
  const botAvatarColor = bot?.avatarColor;
  const botIsMain = bot?.isMain;

  useEffect(() => {
    if (botId) {
      setName(botName ?? "");
      setDescription(botDescription || "");
      setModelKey(botModelKey);
      const current = resolveBlobSpec({
        id: botId,
        avatarShape: botAvatarShape,
        avatarColor: botAvatarColor,
        isMain: botIsMain,
      });
      const idx = GROK_BLOB_PRESETS.findIndex((p) => p.shape === current.shape);
      setShapeIdx(idx >= 0 ? idx : 0);
    }
    if (open && peer) {
      void peer
        .call("models.list", { availableOnly: true })
        .then(setModels)
        .catch(() => setModels([]));
    }
  }, [
    botAvatarColor,
    botAvatarShape,
    botDescription,
    botId,
    botIsMain,
    botModelKey,
    botName,
    open,
    peer,
  ]);

  if (!open || !bot) return null;

  const selectedPreset = GROK_BLOB_PRESETS[shapeIdx] ?? GROK_BLOB_PRESETS[0];
  if (!selectedPreset) return null;

  const handleSave = async () => {
    if (!peer || !name.trim()) return;
    setSaving(true);
    try {
      const [modelProvider, modelId] = modelKey ? modelKey.split("::") : [null, null];
      await peer.call("bots.update", {
        botId: bot.id,
        name: name.trim(),
        description: description.trim() || undefined,
        avatarShape: selectedPreset.pibotShape as never,
        avatarColor: selectedPreset.pibotColor as never,
        modelProvider: modelProvider || null,
        modelId: modelId || null,
        ...(modelProvider && modelId ? { thinkingLevel: "off" } : {}),
      });
      onUpdated();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        aria-label="关闭"
        onClick={onClose}
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(0,0,0,0.18)",
          zIndex: 65,
          cursor: "default",
          padding: 0,
        }}
      />
      <aside className="gb-drawer">
        <div className="gb-modal-header" style={{ borderBottom: "1px solid var(--gb-border)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <BlobAvatar id={bot.id} shapeOverride={selectedPreset.shape} size={30} />
            <span style={{ fontWeight: 600 }}>{bot.name}</span>
          </div>
          <button type="button" className="gb-icon-circle" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>

        <div
          className="gb-modal-body"
          style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 16 }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 6,
              padding: "12px 0 6px",
            }}
          >
            <BlobAvatar
              id={`${bot.id}-preview`}
              shapeOverride={selectedPreset.shape}
              size={84}
              interactive
              showAura
            />
            <span style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
              {selectedPreset.label} · 悬停开心 / 按住戳一戳
            </span>
          </div>

          <div>
            <div
              style={{ fontSize: 12, color: "var(--gb-text-2)", display: "block", marginBottom: 6 }}
            >
              切换吉祥物形状
            </div>
            <div
              style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6 }}
            >
              {GROK_BLOB_PRESETS.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setShapeIdx(idx)}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 3,
                    padding: "8px 4px 6px",
                    borderRadius: 12,
                    background: shapeIdx === idx ? "var(--gb-active)" : "var(--gb-subtle)",
                    border:
                      shapeIdx === idx ? "1.5px solid var(--gb-text)" : "1.5px solid transparent",
                  }}
                  title={p.label}
                >
                  <BlobAvatar id={`drawer-${p.id}`} shapeOverride={p.shape} size={36} />
                  <span style={{ fontSize: 10.5, color: "var(--gb-text-2)" }}>
                    {p.label.split(" · ")[0]}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="drawer-bot-name" style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
              Bot 名称
            </label>
            <input
              id="drawer-bot-name"
              className="gb-field"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="drawer-bot-desc" style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
              简介 / 人设
            </label>
            <textarea
              id="drawer-bot-desc"
              rows={3}
              className="gb-field"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          {models.length > 0 && (
            <div>
              <label htmlFor="drawer-bot-model" style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                当前 Bot 专属模型（支持单 Bot 混搭双模型）
              </label>
              <select
                id="drawer-bot-model"
                className="gb-field"
                value={modelKey}
                onChange={(e) => setModelKey(e.target.value)}
              >
                <option value="">跟随全局主力模型</option>
                {models.map((m) => (
                  <option key={`bot-${m.provider}::${m.id}`} value={`${m.provider}::${m.id}`}>
                    {m.provider} / {m.name || m.id}
                  </option>
                ))}
              </select>
            </div>
          )}

          <button type="button" className="gb-pill-btn" onClick={() => onSetHero(bot.id)}>
            {isHero ? "取消侧栏顶部置顶" : "置顶到侧栏顶部大图标区"}
          </button>

          <div style={{ marginTop: "auto", display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button type="button" className="gb-pill-btn" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="gb-pill-btn gb-pill-btn-dark"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
