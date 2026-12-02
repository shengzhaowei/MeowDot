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
import { useEffect, useState } from "react";
import type { GrokPeer } from "../rpc-client.tsx";
import { BlobAvatar, GROK_BLOB_PRESETS, resolveBlobSpec } from "./BlobAvatar.tsx";
import { CloseIcon, ShieldIcon } from "./GrokIcons.tsx";

/* ==========================================================================
   1. Settings Modal (Providers & API Keys, Custom OpenAI-Compatible, Default Model)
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
  const [apiKey, setApiKey] = useState("");
  const [defaultModelKey, setDefaultModelKey] = useState("");

  // Custom OpenAI-compatible provider
  const [customName, setCustomName] = useState("My OpenAI Compatible");
  const [customBaseUrl, setCustomBaseUrl] = useState("https://api.deepseek.com/v1");
  const [customApiKey, setCustomApiKey] = useState("");
  const [customModelId, setCustomModelId] = useState("deepseek-chat");

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = async () => {
    if (!peer) return;
    const [provList, modelList, settings] = await Promise.all([
      peer.call("providers.list", undefined).catch(() => []),
      peer.call("models.list", undefined).catch(() => []),
      peer.call("settings.get", undefined).catch(() => null),
    ]);
    setProviders(provList);
    setModels(modelList);
    if (settings?.defaultModel) {
      setDefaultModelKey(`${settings.defaultModel.provider}::${settings.defaultModel.id}`);
    }
    if (provList.length > 0 && !provList.some((p) => p.id === selectedProvider)) {
      setSelectedProvider(provList[0]!.id);
    }
  };

  useEffect(() => {
    if (open) {
      setNotice("");
      setError("");
      void load();
    }
  }, [open, peer]);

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

  const saveCustomProvider = async () => {
    if (!peer || !customBaseUrl.trim() || !customModelId.trim()) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const id = `custom-${customName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24) || "llm"}`;
      await peer.call("customProviders.upsert", {
        id,
        name: customName.trim() || "Custom LLM",
        baseUrl: customBaseUrl.trim(),
        api: "openai-completions",
        ...(customApiKey.trim() ? { apiKey: customApiKey.trim() } : {}),
        models: [{ id: customModelId.trim(), name: customModelId.trim() }],
      });
      await peer.call("settings.set", {
        defaultModel: { provider: id, id: customModelId.trim(), thinkingLevel: "off" },
      });
      // Also bind any existing bots that have no model configured yet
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
      setCustomApiKey("");
      await load();
      onChanged();
      setNotice("自定义模型已保存并设为默认");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存自定义提供商失败");
    } finally {
      setBusy(false);
    }
  };

  const selectDefaultModel = async (combined: string) => {
    setDefaultModelKey(combined);
    if (!peer || !combined) return;
    const [provider, id] = combined.split("::");
    if (!provider || !id) return;
    await peer.call("settings.set", { defaultModel: { provider, id, thinkingLevel: "off" } });
    onChanged();
    setNotice("默认模型已切换");
  };

  return (
    <div className="gb-modal-backdrop" onClick={onClose}>
      <div className="gb-modal gb-modal-sm" onClick={(e) => e.stopPropagation()}>
        <div className="gb-modal-header">
          <h2 className="gb-modal-title">设置</h2>
          <button type="button" className="gb-icon-circle" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="gb-modal-body" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", gap: 6 }}>
            {(
              [
                ["models", "模型与密钥"],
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
                <label style={{ fontSize: 12.5, color: "var(--gb-text-2)" }}>选择模型厂商</label>
                <select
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
                <label style={{ fontSize: 12.5, color: "var(--gb-text-2)" }}>API Key</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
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
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <label style={{ fontSize: 12.5, color: "var(--gb-text-2)" }}>
                    默认对话模型（当前可用 {models.length} 个）
                  </label>
                  <select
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
                </div>
              )}
            </>
          )}

          {tab === "custom" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div>
                <label style={{ fontSize: 12, color: "var(--gb-text-2)" }}>提供商名称</label>
                <input
                  className="gb-field"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                />
              </div>
              <div>
                <label style={{ fontSize: 12, color: "var(--gb-text-2)" }}>Base URL</label>
                <input
                  className="gb-field"
                  value={customBaseUrl}
                  onChange={(e) => setCustomBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                />
              </div>
              <div>
                <label style={{ fontSize: 12, color: "var(--gb-text-2)" }}>Model ID</label>
                <input
                  className="gb-field"
                  value={customModelId}
                  onChange={(e) => setCustomModelId(e.target.value)}
                  placeholder="deepseek-chat / gpt-4o-mini"
                />
              </div>
              <div>
                <label style={{ fontSize: 12, color: "var(--gb-text-2)" }}>API Key</label>
                <input
                  type="password"
                  className="gb-field"
                  value={customApiKey}
                  onChange={(e) => setCustomApiKey(e.target.value)}
                  placeholder="sk-..."
                />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="gb-pill-btn gb-pill-btn-dark"
                  disabled={busy}
                  onClick={() => void saveCustomProvider()}
                >
                  保存并设为默认模型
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
              <button type="button" className="gb-pill-btn gb-pill-btn-dark" onClick={onToggleTheme}>
                当前：{theme === "light" ? "浅色" : "深色"}（点击切换）
              </button>
            </div>
          )}

          {notice && <div style={{ fontSize: 12.5, color: "var(--gb-green)" }}>{notice}</div>}
          {error && <div style={{ fontSize: 12.5, color: "var(--gb-danger)" }}>{error}</div>}
        </div>
      </div>
    </div>
  );
}

/* ==========================================================================
   2. New Bot / New Group / Bot Templates Modal
   ========================================================================== */
export function NewBotGroupModal({
  open,
  initialTab,
  peer,
  bots,
  onClose,
  onCreatedBot,
  onCreatedGroup,
}: {
  open: boolean;
  initialTab: "bot" | "group" | "templates";
  peer: GrokPeer | null;
  bots: Bot[];
  onClose(): void;
  onCreatedBot(bot: Bot): void;
  onCreatedGroup(group: Group): void;
}) {
  const [tab, setTab] = useState<"bot" | "group" | "templates">(initialTab);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [presetIdx, setPresetIdx] = useState(0);

  // Group creation
  const [groupName, setGroupName] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);

  // Built-in catalog
  const [catalog, setCatalog] = useState<BuiltinCatalog | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setError("");
    setMemberIds(bots.slice(0, 3).map((b) => b.id));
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
      const preset = GROK_BLOB_PRESETS[presetIdx]!;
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
        memberIds,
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
    <div className="gb-modal-backdrop" onClick={onClose}>
      <div className="gb-modal gb-modal-sm" onClick={(e) => e.stopPropagation()}>
        <div className="gb-modal-header">
          <h2 className="gb-modal-title">新建</h2>
          <button type="button" className="gb-icon-circle" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>
        <div className="gb-modal-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", gap: 6 }}>
            {(
              [
                ["bot", "新建 Bot"],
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
                <label style={{ fontSize: 12, color: "var(--gb-text-2)", display: "block", marginBottom: 8 }}>
                  选择 3D 全息吉祥物造型（悬停预览表情）
                </label>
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
                      <BlobAvatar id={p.id} shapeOverride={p.shape} size={44} interactive showAura={presetIdx === idx} />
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
                <label style={{ fontSize: 12, color: "var(--gb-text-2)" }}>Bot 名称</label>
                <input
                  className="gb-field"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：写技术博客 / 权限设计bot"
                />
              </div>
              <div>
                <label style={{ fontSize: 12, color: "var(--gb-text-2)" }}>职责与人设描述</label>
                <textarea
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

          {tab === "templates" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {(catalog?.roles ?? []).slice(0, 12).map((role) => (
                <div key={role.id} className="gb-app-row" style={{ background: "var(--gb-subtle)" }}>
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
                <label style={{ fontSize: 12, color: "var(--gb-text-2)" }}>协作群名称</label>
                <input
                  className="gb-field"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="例如：产品研发协作群"
                />
              </div>
              <div>
                <label style={{ fontSize: 12, color: "var(--gb-text-2)", display: "block", marginBottom: 6 }}>
                  选择入群成员（已选 {memberIds.length}）
                </label>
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
    </div>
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
  onResolveApproval,
  onClose,
}: {
  open: boolean;
  initialTab: "approvals" | "routines" | "audit";
  peer: GrokPeer | null;
  approvals: Approval[];
  onResolveApproval(id: string, decision: "allow" | "deny", remember: boolean): Promise<void>;
  onClose(): void;
}) {
  const [tab, setTab] = useState<"approvals" | "routines" | "audit">(initialTab);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    if (!peer) return;
    void peer
      .call("routines.list", { limit: 50 })
      .then(setRoutines)
      .catch(() => setRoutines([]));
    void peer
      .call("audit.list", { limit: 50 })
      .then(setAudit)
      .catch(() => setAudit([]));
  }, [open, initialTab, peer]);

  if (!open) return null;

  return (
    <div className="gb-modal-backdrop" onClick={onClose}>
      <div className="gb-modal" onClick={(e) => e.stopPropagation()}>
        <div className="gb-modal-header">
          <h2 className="gb-modal-title">工作台中心</h2>
          <button type="button" className="gb-icon-circle" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>
        <div className="gb-modal-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", gap: 6 }}>
            {(
              [
                ["approvals", `待办审批 (${approvals.length})`],
                ["routines", `例行任务 (${routines.length})`],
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
              <div style={{ padding: 36, textAlign: "center", color: "var(--gb-text-3)" }}>
                暂无定时例行任务
              </div>
            ) : (
              routines.map((r) => (
                <div key={r.id} className="gb-app-row" style={{ background: "var(--gb-subtle)" }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{r.name}</div>
                    <div style={{ fontSize: 12, color: "var(--gb-text-2)" }}>{r.prompt}</div>
                  </div>
                  <span className="gb-badge">{r.enabled ? "已启用" : "已暂停"}</span>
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
                <div key={entry.id} className="gb-app-row" style={{ background: "var(--gb-subtle)" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{entry.summary}</div>
                    <div style={{ fontSize: 11.5, color: "var(--gb-text-2)" }}>
                      {entry.kind} · {new Date(entry.createdAt).toLocaleString("zh-CN")}
                    </div>
                  </div>
                </div>
              ))
            ))}
        </div>
      </div>
    </div>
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
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (bot) {
      setName(bot.name);
      setDescription(bot.description || "");
      const current = resolveBlobSpec({
        id: bot.id,
        avatarShape: bot.avatarShape,
        avatarColor: bot.avatarColor,
        isMain: bot.isMain,
      });
      const idx = GROK_BLOB_PRESETS.findIndex((p) => p.shape === current.shape);
      setShapeIdx(idx >= 0 ? idx : 0);
    }
  }, [bot?.id, open]);

  if (!open || !bot) return null;

  const selectedPreset = GROK_BLOB_PRESETS[shapeIdx] ?? GROK_BLOB_PRESETS[0]!;

  const handleSave = async () => {
    if (!peer || !name.trim()) return;
    setSaving(true);
    try {
      await peer.call("bots.update", {
        botId: bot.id,
        name: name.trim(),
        description: description.trim() || undefined,
        avatarShape: selectedPreset.pibotShape as never,
        avatarColor: selectedPreset.pibotColor as never,
      });
      onUpdated();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div
        onClick={onClose}
        style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.18)", zIndex: 65 }}
      />
      <aside className="gb-drawer">
        <div className="gb-modal-header" style={{ borderBottom: "1px solid var(--gb-border)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <BlobAvatar
              id={bot.id}
              shapeOverride={selectedPreset.shape}
              size={30}
            />
            <span style={{ fontWeight: 600 }}>{bot.name}</span>
          </div>
          <button type="button" className="gb-icon-circle" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="gb-modal-body" style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 16 }}>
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
            <label style={{ fontSize: 12, color: "var(--gb-text-2)", display: "block", marginBottom: 6 }}>
              切换吉祥物形状
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6 }}>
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
                      shapeIdx === idx
                        ? "1.5px solid var(--gb-text)"
                        : "1.5px solid transparent",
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
            <label style={{ fontSize: 12, color: "var(--gb-text-2)" }}>Bot 名称</label>
            <input className="gb-field" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label style={{ fontSize: 12, color: "var(--gb-text-2)" }}>简介 / 人设</label>
            <textarea
              rows={4}
              className="gb-field"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <button
            type="button"
            className="gb-pill-btn"
            onClick={() => onSetHero(bot.id)}
          >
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
