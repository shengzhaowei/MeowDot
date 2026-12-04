import type {
  Bot,
  ChangesDiff,
  ChangesStatus,
  Conversation,
  FileCheckpoint,
  Level,
  Memory,
  MemoryProposal,
  ModelInfo,
  Permissions,
  Skill,
} from "@pibot/protocol";
import { useCallback, useEffect, useState } from "react";
import type { GrokPeer } from "../rpc-client.tsx";
import { BlobAvatar, GROK_BLOB_PRESETS, resolveBlobSpec } from "./BlobAvatar.tsx";
import { CloseIcon } from "./GrokIcons.tsx";

type DrawerTab = "profile" | "topics" | "memory" | "skills_perms" | "changes";

type TopicRow = Conversation & {
  messageCount: number;
  isCurrent: boolean;
  workplaceFolderName?: string | null;
};

type CheckpointSummary = Omit<FileCheckpoint, "items">;

const PERM_CATEGORIES = [
  { key: "run_command", label: "执行本地命令", hint: "终端 / 脚本执行" },
  { key: "write_file", label: "写入本地文件", hint: "创建、修改或删除文件" },
  { key: "read_file", label: "读取本地文件", hint: "读取目录和文件内容" },
  { key: "connector", label: "调用连接器工具", hint: "飞书 / NotebookLM / 抖音云等 MCP" },
  { key: "send_out", label: "对外发送消息", hint: "发消息、邮件或对外提交" },
  { key: "web", label: "联网检索抓取", hint: "访问网页与外部 API" },
] as const;

type PermKey = (typeof PERM_CATEGORIES)[number]["key"];

export function BotAdvancedDrawer({
  open,
  bot,
  activeTopicId,
  isHero,
  peer,
  onClose,
  onSetHero,
  onSelectTopic,
  onUpdated,
}: {
  open: boolean;
  bot: Bot | null;
  activeTopicId?: string;
  isHero: boolean;
  peer: GrokPeer | null;
  onClose(): void;
  onSetHero(botId: string): void;
  onSelectTopic(topicId: string): void;
  onUpdated(): void;
}) {
  const [tab, setTab] = useState<DrawerTab>("profile");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // Tab 1: Profile
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [shapeIdx, setShapeIdx] = useState(0);
  const [modelKey, setModelKey] = useState("");
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [saving, setSaving] = useState(false);

  // Tab 2: Topics
  const [topics, setTopics] = useState<TopicRow[]>([]);
  const [topicsLoading, setTopicsLoading] = useState(false);

  // Tab 3: Memory
  const [memories, setMemories] = useState<Memory[]>([]);
  const [proposals, setProposals] = useState<MemoryProposal[]>([]);
  const [newMemoryText, setNewMemoryText] = useState("");
  const [newMemoryCategory, setNewMemoryCategory] = useState<"about_you" | "work" | "how_to">(
    "work",
  );
  const [memoryLoading, setMemoryLoading] = useState(false);

  // Tab 4: Skills & Permissions
  const [skills, setSkills] = useState<Skill[]>([]);
  const [perms, setPerms] = useState<Permissions | null>(null);
  const [spLoading, setSpLoading] = useState(false);

  // Tab 5: Changes & Checkpoints
  const [changesStatus, setChangesStatus] = useState<ChangesStatus | null>(null);
  const [expandedFile, setExpandedFile] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState<ChangesDiff | null>(null);
  const [checkpoints, setCheckpoints] = useState<CheckpointSummary[]>([]);
  const [changesLoading, setChangesLoading] = useState(false);

  const botId = bot?.id || "";

  useEffect(() => {
    if (!open || !bot) return;
    setNotice("");
    setError("");
    setName(bot.name);
    setDescription(bot.description || "");
    setModelKey(bot.modelProvider && bot.modelId ? `${bot.modelProvider}::${bot.modelId}` : "");
    const current = resolveBlobSpec({
      id: bot.id,
      avatarShape: bot.avatarShape,
      avatarColor: bot.avatarColor,
      isMain: bot.isMain,
    });
    const idx = GROK_BLOB_PRESETS.findIndex((p) => p.shape === current.shape);
    setShapeIdx(idx >= 0 ? idx : 0);
    if (peer) {
      void peer
        .call("models.list", { availableOnly: true })
        .then(setModels)
        .catch(() => setModels([]));
    }
  }, [bot, open, peer]);

  const loadTopics = useCallback(async () => {
    if (!peer || !botId) return;
    setTopicsLoading(true);
    try {
      const list = await peer.call("topics.list", { botId, limit: 50 });
      setTopics(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取话题列表失败");
    } finally {
      setTopicsLoading(false);
    }
  }, [peer, botId]);

  const loadMemories = useCallback(async () => {
    if (!peer || !botId) return;
    setMemoryLoading(true);
    try {
      const [list, profile] = await Promise.all([
        peer.call("memory.list", { botId, limit: 50, state: "active" }).catch(() => []),
        peer.call("bots.profile", { botId }).catch(() => null),
      ]);
      setMemories(list);
      setProposals((profile?.proposals ?? []).filter((p) => p.status === "pending"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取长期记忆失败");
    } finally {
      setMemoryLoading(false);
    }
  }, [peer, botId]);

  const loadSkillsAndPerms = useCallback(async () => {
    if (!peer || !botId) return;
    setSpLoading(true);
    try {
      const [skillList, permRes] = await Promise.all([
        peer.call("skills.list", { botId, limit: 100 }).catch(() => []),
        peer.call("permissions.get", { botId }).catch(() => null),
      ]);
      setSkills(skillList);
      setPerms(permRes);
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取技能与权限失败");
    } finally {
      setSpLoading(false);
    }
  }, [peer, botId]);

  const loadChanges = useCallback(async () => {
    if (!peer || !botId) return;
    setChangesLoading(true);
    setExpandedFile(null);
    setFileDiff(null);
    const target = {
      conversationKey: `dm:${botId}`,
      ...(activeTopicId ? { topicId: activeTopicId } : {}),
    };
    try {
      const [statusRes, cpRes] = await Promise.all([
        peer.call("changes.status", { ...target, limit: 100 }).catch(() => null),
        peer.call("changes.checkpoints.list", { target, limit: 20 }).catch(() => null),
      ]);
      setChangesStatus(statusRes);
      setCheckpoints(cpRes?.items ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取代码改动与检查点失败");
    } finally {
      setChangesLoading(false);
    }
  }, [peer, botId, activeTopicId]);

  useEffect(() => {
    if (!open || !botId) return;
    setNotice("");
    setError("");
    if (tab === "topics") void loadTopics();
    else if (tab === "memory") void loadMemories();
    else if (tab === "skills_perms") void loadSkillsAndPerms();
    else if (tab === "changes") void loadChanges();
  }, [open, botId, tab, loadTopics, loadMemories, loadSkillsAndPerms, loadChanges]);

  if (!open || !bot) return null;

  const selectedPreset = GROK_BLOB_PRESETS[shapeIdx] ?? GROK_BLOB_PRESETS[0]!;

  const handleSaveProfile = async () => {
    if (!peer || !name.trim()) return;
    setSaving(true);
    setError("");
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
      setNotice("Bot 资料与模型已保存");
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleCreateTopic = async () => {
    if (!peer) return;
    try {
      const created = await peer.call("topics.create", { botId: bot.id });
      onSelectTopic(created.id);
      await loadTopics();
      setNotice("已新建并切换到新话题");
    } catch (e) {
      setError(e instanceof Error ? e.message : "新建话题失败");
    }
  };

  const handleSwitchTopic = async (topicId: string) => {
    if (!peer) return;
    try {
      await peer.call("topics.switch", { botId: bot.id, topicId });
      onSelectTopic(topicId);
      await loadTopics();
      setNotice("已切换话题");
    } catch (e) {
      setError(e instanceof Error ? e.message : "切换话题失败");
    }
  };

  const handleRenameTopic = async (t: TopicRow) => {
    if (!peer) return;
    const nextTitle = window.prompt("输入新的话题标题", t.title || "")?.trim();
    if (!nextTitle) return;
    try {
      await peer.call("topics.rename", { botId: bot.id, topicId: t.id, title: nextTitle });
      await loadTopics();
    } catch (e) {
      setError(e instanceof Error ? e.message : "重命名失败");
    }
  };

  const handleArchiveTopic = async (t: TopicRow) => {
    if (!peer) return;
    if (!window.confirm(`确认归档话题「${t.title || "未命名话题"}」？`)) return;
    try {
      await peer.call("topics.archive", { botId: bot.id, topicId: t.id });
      await loadTopics();
    } catch (e) {
      setError(e instanceof Error ? e.message : "归档失败");
    }
  };

  const handleAddMemory = async () => {
    if (!peer || !newMemoryText.trim()) return;
    setError("");
    try {
      await peer.call("memory.manage", {
        scope: "bot",
        ownerId: bot.id,
        confirmed: true,
        change: {
          action: "import",
          text: newMemoryText.trim(),
          category: newMemoryCategory,
        },
      });
      setNewMemoryText("");
      await loadMemories();
      setNotice("已写入长期记忆");
    } catch (e) {
      setError(e instanceof Error ? e.message : "写入记忆失败");
    }
  };

  const handleDeleteMemory = async (id: string) => {
    if (!peer) return;
    try {
      await peer.call("memory.remove", { botId: bot.id, id });
      await loadMemories();
    } catch (e) {
      setError(e instanceof Error ? e.message : "删除记忆失败");
    }
  };

  const handleResolveProposal = async (proposalId: string, accept: boolean) => {
    if (!peer) return;
    try {
      await peer.call("memory.resolve", { proposalId, accept });
      await loadMemories();
      setNotice(accept ? "已采纳记忆提案" : "已忽略记忆提案");
    } catch (e) {
      setError(e instanceof Error ? e.message : "处理记忆提案失败");
    }
  };

  const handleToggleSkill = async (skill: Skill) => {
    if (!peer) return;
    try {
      const updated = await peer.call("skills.setEnabled", {
        skillId: skill.id,
        enabled: !skill.enabled,
      });
      setSkills((prev) => prev.map((s) => (s.id === skill.id ? updated : s)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "切换技能状态失败");
    }
  };

  const handleSetPermission = async (key: PermKey, next: Level | null) => {
    if (!peer) return;
    try {
      const updated = await peer.call("permissions.set", {
        botId: bot.id,
        levels: { [key]: next },
      });
      setPerms(updated);
      setNotice("权限策略已更新");
    } catch (e) {
      setError(e instanceof Error ? e.message : "更新权限失败");
    }
  };

  const handleToggleDiff = async (path: string) => {
    if (!peer) return;
    if (expandedFile === path) {
      setExpandedFile(null);
      setFileDiff(null);
      return;
    }
    setExpandedFile(path);
    setFileDiff(null);
    try {
      const diff = await peer.call("changes.diff", {
        conversationKey: `dm:${bot.id}`,
        ...(activeTopicId ? { topicId: activeTopicId } : {}),
        path,
        scope: "uncommitted",
      });
      setFileDiff(diff);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载 Diff 失败");
    }
  };

  const handleDiscardFile = async (path: string) => {
    if (!peer) return;
    if (!window.confirm(`确认放弃文件「${path}」的未提交改动？`)) return;
    try {
      await peer.call("changes.discard", {
        conversationKey: `dm:${bot.id}`,
        ...(activeTopicId ? { topicId: activeTopicId } : {}),
        path,
      });
      await loadChanges();
      setNotice(`已回滚 ${path}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "回滚文件失败");
    }
  };

  const handleRestoreCheckpoint = async (cp: CheckpointSummary) => {
    if (!peer) return;
    const target = {
      conversationKey: `dm:${bot.id}`,
      ...(activeTopicId ? { topicId: activeTopicId } : {}),
    };
    try {
      const full = await peer.call("changes.checkpoints.get", { target, id: cp.id });
      const restorable = full.items.filter((x) => x.restorable);
      if (restorable.length === 0) {
        setError("该检查点没有可恢复的文件快照");
        return;
      }
      const names = restorable
        .slice(0, 5)
        .map((x) => x.path)
        .join("、");
      if (
        !window.confirm(
          `确认回滚到检查点（${new Date(cp.createdAt).toLocaleString("zh-CN")}）？\n将恢复 ${restorable.length} 个文件：${names}${restorable.length > 5 ? "…" : ""}`,
        )
      ) {
        return;
      }
      await peer.call("changes.checkpoints.restore", {
        target,
        id: cp.id,
        requestId: crypto.randomUUID(),
        expectedVersion: full.version,
        itemIds: restorable.map((x) => x.id),
      });
      await loadChanges();
      setNotice(`已回滚 ${restorable.length} 个文件至检查点快照`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "检查点回滚失败");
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
          border: 0,
          padding: 0,
        }}
      />
      <aside className="gb-drawer gb-drawer-wide">
        <div className="gb-modal-header" style={{ borderBottom: "1px solid var(--gb-border)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <BlobAvatar id={bot.id} shapeOverride={selectedPreset.shape} size={28} />
            <span style={{ fontWeight: 600 }}>{bot.name}</span>
          </div>
          <button type="button" className="gb-icon-circle" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="gb-drawer-tabs">
          {(
            [
              ["profile", "资料"],
              ["topics", "话题"],
              ["memory", "记忆"],
              ["skills_perms", "技能与权限"],
              ["changes", "改动与回滚"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="gb-drawer-tab"
              data-active={tab === id}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          className="gb-modal-body"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 14,
            paddingTop: 14,
            flex: 1,
            overflowY: "auto",
          }}
        >
          {notice && <div style={{ fontSize: 12, color: "var(--gb-green)" }}>{notice}</div>}
          {error && <div style={{ fontSize: 12, color: "var(--gb-danger)" }}>{error}</div>}

          {/* TAB 1: PROFILE */}
          {tab === "profile" && (
            <>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 0",
                }}
              >
                <BlobAvatar
                  id={`${bot.id}-preview`}
                  shapeOverride={selectedPreset.shape}
                  size={76}
                  interactive
                  showAura
                />
                <span style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                  {selectedPreset.label} · 悬停开心 / 按住戳一戳
                </span>
              </div>

              <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                <legend
                  style={{
                    fontSize: 12,
                    color: "var(--gb-text-2)",
                    display: "block",
                    marginBottom: 6,
                    padding: 0,
                  }}
                >
                  切换吉祥物形状
                </legend>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                    gap: 6,
                  }}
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
                        padding: "7px 4px 5px",
                        borderRadius: 12,
                        background: shapeIdx === idx ? "var(--gb-active)" : "var(--gb-subtle)",
                        border:
                          shapeIdx === idx
                            ? "1.5px solid var(--gb-text)"
                            : "1.5px solid transparent",
                      }}
                      title={p.label}
                    >
                      <BlobAvatar id={`drawer-${p.id}`} shapeOverride={p.shape} size={34} />
                      <span style={{ fontSize: 10.5, color: "var(--gb-text-2)" }}>
                        {p.label.split(" · ")[0]}
                      </span>
                    </button>
                  ))}
                </div>
              </fieldset>

              <div>
                <label htmlFor="bot-name" style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                  Bot 名称
                </label>
                <input
                  id="bot-name"
                  className="gb-field"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="bot-description"
                  style={{ fontSize: 12, color: "var(--gb-text-2)" }}
                >
                  简介 / 人设
                </label>
                <textarea
                  id="bot-description"
                  rows={3}
                  className="gb-field"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              {models.length > 0 && (
                <div>
                  <label htmlFor="bot-model" style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                    当前 Bot 专属模型（支持单 Bot 混搭双模型）
                  </label>
                  <select
                    id="bot-model"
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

              <div
                style={{ marginTop: "auto", display: "flex", justifyContent: "flex-end", gap: 8 }}
              >
                <button type="button" className="gb-pill-btn" onClick={onClose}>
                  关闭
                </button>
                <button
                  type="button"
                  className="gb-pill-btn gb-pill-btn-dark"
                  disabled={saving}
                  onClick={() => void handleSaveProfile()}
                >
                  {saving ? "保存中…" : "保存"}
                </button>
              </div>
            </>
          )}

          {/* TAB 2: TOPICS */}
          {tab === "topics" && (
            <>
              <div
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
              >
                <span style={{ fontSize: 12.5, color: "var(--gb-text-2)" }}>
                  共 {topics.length} 个话题（点击可切换上下文）
                </span>
                <button
                  type="button"
                  className="gb-pill-btn gb-pill-btn-dark"
                  style={{ height: 28, fontSize: 12 }}
                  onClick={() => void handleCreateTopic()}
                >
                  + 新建话题
                </button>
              </div>

              {topicsLoading ? (
                <div style={{ padding: 24, textAlign: "center", color: "var(--gb-text-3)" }}>
                  加载中…
                </div>
              ) : topics.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", color: "var(--gb-text-3)" }}>
                  暂无历史话题
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {topics.map((t) => {
                    const isActive = activeTopicId ? t.id === activeTopicId : t.isCurrent;
                    return (
                      <div
                        key={t.id}
                        style={{
                          padding: "10px 12px",
                          borderRadius: 12,
                          background: isActive ? "var(--gb-active)" : "var(--gb-subtle)",
                          border: isActive
                            ? "1px solid var(--gb-border-strong)"
                            : "1px solid transparent",
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 6,
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => void handleSwitchTopic(t.id)}
                            style={{
                              textAlign: "left",
                              fontWeight: 600,
                              fontSize: 13,
                              flex: 1,
                              minWidth: 0,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {t.title || "未命名话题"}
                          </button>
                          {isActive && <span className="gb-badge">当前</span>}
                        </div>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                          }}
                        >
                          <span style={{ fontSize: 11.5, color: "var(--gb-text-2)" }}>
                            {t.messageCount} 条消息 ·{" "}
                            {new Date(t.updatedAt).toLocaleDateString("zh-CN")}
                            {t.workplaceFolderName ? ` · ${t.workplaceFolderName}` : ""}
                          </span>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              className="gb-media-btn"
                              onClick={() => void handleRenameTopic(t)}
                            >
                              改名
                            </button>
                            {!isActive && (
                              <button
                                type="button"
                                className="gb-media-btn"
                                style={{ color: "var(--gb-danger)" }}
                                onClick={() => void handleArchiveTopic(t)}
                              >
                                归档
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* TAB 3: MEMORY */}
          {tab === "memory" && (
            <>
              <div
                style={{
                  padding: 12,
                  borderRadius: 12,
                  background: "var(--gb-subtle)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", gap: 6 }}>
                  {(
                    [
                      ["work", "工作背景"],
                      ["about_you", "个人偏好"],
                      ["how_to", "协作方式"],
                    ] as const
                  ).map(([cat, label]) => (
                    <button
                      key={cat}
                      type="button"
                      className={`gb-pill-btn ${newMemoryCategory === cat ? "gb-pill-btn-dark" : ""}`}
                      style={{ height: 24, fontSize: 11, padding: "0 9px" }}
                      onClick={() => setNewMemoryCategory(cat)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  className="gb-field"
                  value={newMemoryText}
                  onChange={(e) => setNewMemoryText(e.target.value)}
                  placeholder="写下希望该 Bot 长期记住的偏好、术语或规范…"
                />
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className="gb-pill-btn gb-pill-btn-dark"
                    style={{ height: 28, fontSize: 12 }}
                    disabled={!newMemoryText.trim()}
                    onClick={() => void handleAddMemory()}
                  >
                    + 添加记忆
                  </button>
                </div>
              </div>

              {proposals.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "var(--gb-amber)" }}>
                    待确认记忆提案 ({proposals.length})
                  </div>
                  {proposals.map((p) => (
                    <div
                      key={p.id}
                      style={{
                        padding: 10,
                        borderRadius: 12,
                        background: "var(--gb-subtle)",
                        border: "1px solid var(--gb-border-strong)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      <div style={{ fontSize: 12.5 }}>{p.text}</div>
                      <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                        <button
                          type="button"
                          className="gb-media-btn"
                          onClick={() => void handleResolveProposal(p.id, false)}
                        >
                          忽略
                        </button>
                        <button
                          type="button"
                          className="gb-pill-btn gb-pill-btn-dark"
                          style={{ height: 24, fontSize: 11.5 }}
                          onClick={() => void handleResolveProposal(p.id, true)}
                        >
                          记住
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {memoryLoading ? (
                <div style={{ padding: 20, textAlign: "center", color: "var(--gb-text-3)" }}>
                  加载记忆中…
                </div>
              ) : memories.length === 0 ? (
                <div style={{ padding: 20, textAlign: "center", color: "var(--gb-text-3)" }}>
                  暂无已保存的长期记忆
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {memories.map((m) => (
                    <div
                      key={m.id}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 12,
                        background: "var(--gb-subtle)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      <div style={{ fontSize: 13, lineHeight: 1.5 }}>{m.text}</div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                        }}
                      >
                        <span style={{ fontSize: 11, color: "var(--gb-text-3)" }}>
                          {m.category || "通用"} ·{" "}
                          {new Date(m.updatedAt).toLocaleDateString("zh-CN")}
                        </span>
                        <button
                          type="button"
                          className="gb-media-btn"
                          style={{ color: "var(--gb-danger)" }}
                          onClick={() => void handleDeleteMemory(m.id)}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* TAB 4: SKILLS & PERMISSIONS */}
          {tab === "skills_perms" && (
            <>
              {spLoading ? (
                <div style={{ padding: 24, textAlign: "center", color: "var(--gb-text-3)" }}>
                  加载技能与权限中…
                </div>
              ) : (
                <>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                      技能开关（{skills.filter((s) => s.enabled).length} / {skills.length} 已启用）
                    </div>
                    {skills.length === 0 ? (
                      <div style={{ fontSize: 12, color: "var(--gb-text-3)" }}>
                        该 Bot 尚未安装独立技能包
                      </div>
                    ) : (
                      skills.map((s) => (
                        <div
                          key={s.id}
                          style={{
                            padding: "9px 11px",
                            borderRadius: 12,
                            background: "var(--gb-subtle)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 600 }}>{s.name}</div>
                            <div
                              style={{
                                fontSize: 11.5,
                                color: "var(--gb-text-2)",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {s.description}
                            </div>
                          </div>
                          <button
                            type="button"
                            className={`gb-pill-btn ${s.enabled ? "gb-pill-btn-dark" : ""}`}
                            style={{ height: 26, fontSize: 11.5, flexShrink: 0 }}
                            onClick={() => void handleToggleSkill(s)}
                          >
                            {s.enabled ? "已开启" : "已关闭"}
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>Bot 独立权限策略</div>
                    {PERM_CATEGORIES.map((cat) => {
                      const overrideVal = perms?.overrides?.[cat.key];
                      const effectiveVal =
                        perms?.effective?.levels?.[cat.key] ?? perms?.levels?.[cat.key] ?? "ask";
                      const currentVal = overrideVal ?? "default";
                      return (
                        <div
                          key={cat.key}
                          style={{
                            padding: "9px 11px",
                            borderRadius: 12,
                            background: "var(--gb-subtle)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12.5, fontWeight: 600 }}>{cat.label}</div>
                            <div style={{ fontSize: 11, color: "var(--gb-text-3)" }}>
                              {cat.hint} · 当前生效：
                              {effectiveVal === "always"
                                ? "始终允许"
                                : effectiveVal === "never"
                                  ? "禁止"
                                  : "每次询问"}
                            </div>
                          </div>
                          <select
                            className="gb-field"
                            style={{ width: 118, height: 30, fontSize: 12, padding: "0 8px" }}
                            value={currentVal}
                            onChange={(e) => {
                              const v = e.target.value;
                              void handleSetPermission(
                                cat.key,
                                v === "default" ? null : (v as Level),
                              );
                            }}
                          >
                            <option value="default">跟随全局</option>
                            <option value="always">始终允许</option>
                            <option value="ask">每次询问</option>
                            <option value="never">禁止</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}

          {/* TAB 5: CHANGES DIFF & CHECKPOINTS */}
          {tab === "changes" && (
            <>
              <div
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
              >
                <span style={{ fontSize: 12, color: "var(--gb-text-2)" }}>
                  {changesStatus?.git.state === "repo"
                    ? `分支 ${changesStatus.git.branch || "detached"} · ${changesStatus.files.length} 个改动`
                    : changesStatus
                      ? `工作目录：${changesStatus.root.name}（非 Git 仓库）`
                      : "工作区文件改动"}
                </span>
                <button type="button" className="gb-media-btn" onClick={() => void loadChanges()}>
                  刷新
                </button>
              </div>

              {changesLoading ? (
                <div style={{ padding: 24, textAlign: "center", color: "var(--gb-text-3)" }}>
                  读取工作区改动中…
                </div>
              ) : (
                <>
                  {changesStatus && changesStatus.files.length > 0 ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {changesStatus.files.slice(0, 40).map((f) => {
                        const isOpen = expandedFile === f.path;
                        return (
                          <div
                            key={f.path}
                            style={{
                              padding: "8px 10px",
                              borderRadius: 12,
                              background: "var(--gb-subtle)",
                              display: "flex",
                              flexDirection: "column",
                              gap: 4,
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 6,
                              }}
                            >
                              <button
                                type="button"
                                onClick={() => void handleToggleDiff(f.path)}
                                style={{
                                  textAlign: "left",
                                  fontSize: 12,
                                  fontFamily: "ui-monospace, monospace",
                                  fontWeight: 500,
                                  flex: 1,
                                  minWidth: 0,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                                title={f.path}
                              >
                                {isOpen ? "▾ " : "▸ "}
                                {f.path}
                              </button>
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 6,
                                  flexShrink: 0,
                                }}
                              >
                                {f.added !== null && (
                                  <span style={{ fontSize: 11, color: "var(--gb-green)" }}>
                                    +{f.added}
                                  </span>
                                )}
                                {f.removed !== null && (
                                  <span style={{ fontSize: 11, color: "var(--gb-danger)" }}>
                                    -{f.removed}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="gb-media-btn"
                                  style={{ color: "var(--gb-danger)", height: 22 }}
                                  onClick={() => void handleDiscardFile(f.path)}
                                >
                                  回滚
                                </button>
                              </div>
                            </div>

                            {isOpen && fileDiff && (
                              <div className="gb-diff-box">
                                {fileDiff.binary ? (
                                  <div className="gb-diff-line">
                                    二进制文件（暂不展示文本 Diff）
                                  </div>
                                ) : fileDiff.tooLarge ? (
                                  <div className="gb-diff-line">文件过大，已省略 Diff 文本</div>
                                ) : fileDiff.hunks.length === 0 ? (
                                  <div className="gb-diff-line">无文本行差异</div>
                                ) : (
                                  fileDiff.hunks.slice(0, 8).map((hunk) => (
                                    <div key={hunk.index}>
                                      <div className="gb-diff-line gb-diff-hunk">{hunk.header}</div>
                                      {hunk.lines.slice(0, 60).map((ln) => (
                                        <div
                                          key={`${hunk.index}:${ln}`}
                                          className={`gb-diff-line ${
                                            ln.startsWith("+")
                                              ? "gb-diff-add"
                                              : ln.startsWith("-")
                                                ? "gb-diff-del"
                                                : ""
                                          }`}
                                        >
                                          {ln}
                                        </div>
                                      ))}
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div style={{ fontSize: 12, color: "var(--gb-text-3)", padding: "8px 2px" }}>
                      当前工作目录没有未提交的文件改动。
                    </div>
                  )}

                  <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                      历史文件检查点（{checkpoints.length}）
                    </div>
                    {checkpoints.length === 0 ? (
                      <div style={{ fontSize: 12, color: "var(--gb-text-3)" }}>
                        当 Bot 修改工作区文件后，会自动生成可一键回滚的检查点快照。
                      </div>
                    ) : (
                      checkpoints.map((cp) => (
                        <div
                          key={cp.id}
                          style={{
                            padding: "9px 11px",
                            borderRadius: 12,
                            background: "var(--gb-subtle)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                              快照 #{cp.id.slice(0, 8)}
                            </div>
                            <div style={{ fontSize: 11, color: "var(--gb-text-2)" }}>
                              {new Date(cp.createdAt).toLocaleString("zh-CN")} · 状态：
                              {cp.state === "available"
                                ? "可恢复"
                                : cp.state === "partial"
                                  ? "部分可恢复"
                                  : "已过期"}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="gb-pill-btn"
                            style={{ height: 26, fontSize: 11.5, flexShrink: 0 }}
                            disabled={cp.state === "expired"}
                            onClick={() => void handleRestoreCheckpoint(cp)}
                          >
                            回滚到此点
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
}
