import { activeRun, chatController, GroupConversation } from "@pibot/client-core";
import type {
  Approval,
  AttachmentInput,
  Bot,
  ExecutionMode,
  Group,
  Message,
} from "@pibot/protocol";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { GrokPeer } from "../rpc-client.tsx";
import { BlobAvatar } from "./BlobAvatar.tsx";
import {
  ArrowUpIcon,
  CheckIcon,
  FolderIcon,
  GlobeIcon,
  MenuIcon,
  PlusIcon,
  ShieldIcon,
  SparkleIcon,
  StopIcon,
  WaveIcon,
} from "./GrokIcons.tsx";
import type { SelectedConversation } from "./GrokSidebar.tsx";

interface GrokChatStageProps {
  peer: GrokPeer | null;
  selected: SelectedConversation | null;
  bots: Bot[];
  groups: Group[];
  approvals: Approval[];
  draftId?: string;
  onOpenMobileSidebar(): void;
  onOpenBotDetails(): void;
  onOpenSettings(): void;
  onOpenApprovals(): void;
  onNewTopic(): void;
  onResolveApproval(id: string, decision: "allow" | "deny", remember: boolean): Promise<void>;
  onPreviewUpdate(key: string, text: string): void;
}

function formatTimeSeparator(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const hhmm = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  const dayDiff = Math.floor(
    (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
      new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) /
      86_400_000,
  );
  if (dayDiff === 0) return hhmm;
  if (dayDiff === 1) return `昨天 ${hhmm}`;
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
}

function renderInlineRichText(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe =
    /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)]+)\)|https?:\/\/[^\s)<>]+|\blocalhost(?::\d+)?\/[^\s，。！？,)]*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const tok = match[0];
    if (tok.startsWith("**") && tok.endsWith("**")) {
      nodes.push(<strong key={key++}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith("`") && tok.endsWith("`")) {
      nodes.push(<code key={key++}>{tok.slice(1, -1)}</code>);
    } else if (tok.startsWith("[")) {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(tok);
      if (m) {
        nodes.push(
          <a key={key++} className="gb-url-chip" href={m[2]} target="_blank" rel="noreferrer">
            <GlobeIcon size={12} />
            <span>{m[1]}</span>
          </a>,
        );
      } else {
        nodes.push(tok);
      }
    } else {
      const href = tok.startsWith("http") ? tok : `http://${tok}`;
      const label = tok.replace(/^https?:\/\//, "").slice(0, 48);
      nodes.push(
        <a key={key++} className="gb-url-chip" href={href} target="_blank" rel="noreferrer">
          <GlobeIcon size={12} />
          <span>{label}</span>
        </a>,
      );
    }
    last = tokenRe.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function GrokMarkdown({ content }: { content: string }) {
  const blocks: ReactNode[] = [];
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim().startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre key={key++}>
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [line];
    i++;
    while (i < lines.length && (lines[i] ?? "").trim() && !(lines[i] ?? "").trim().startsWith("```")) {
      para.push(lines[i] ?? "");
      i++;
    }
    blocks.push(
      <p key={key++} style={{ whiteSpace: "pre-wrap" }}>
        {renderInlineRichText(para.join("\n"))}
      </p>,
    );
  }
  return <>{blocks}</>;
}

/** Splits an assistant message into Grok Bot's signature stacked soft-grey rounded bubbles when separated by blank lines (outside fenced code blocks). */
function splitGrokBubbles(content: string): string[] {
  const normalized = content.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  if (normalized.includes("```")) return [normalized];
  const parts = normalized
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean);
  // Keep multi-bubble feel cleanly bounded (merge if too many tiny fragments)
  if (parts.length > 5) return [normalized];
  return parts;
}

function ApprovalInlineCard({
  approval,
  onResolve,
}: {
  approval: Approval;
  onResolve(id: string, decision: "allow" | "deny", remember: boolean): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const zhText = approval.localized?.zh;
  const title = zhText?.title || approval.title || "操作需要确认";
  const facts = Array.isArray(zhText?.facts)
    ? zhText.facts
    : Array.isArray(approval.facts)
      ? approval.facts
      : [];
  const isDraft = Boolean(approval.draft);

  const act = async (decision: "allow" | "deny", remember: boolean) => {
    setBusy(true);
    setErrMsg("");
    try {
      await onResolve(approval.id, decision, remember);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "审批提交失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gb-approval-card">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <ShieldIcon size={16} style={{ color: "var(--gb-amber)" }} />
        <strong style={{ fontSize: 13.5 }}>{title}</strong>
      </div>
      {approval.draft && (
        <div style={{ fontSize: 12, color: "var(--gb-text-2)", marginBottom: 8 }}>
          {approval.draft.connectorName} ·{" "}
          <code style={{ fontFamily: "ui-monospace, monospace" }}>{approval.draft.tool}</code>
        </div>
      )}
      {zhText?.lead && (
        <div style={{ fontSize: 12.5, color: "var(--gb-text-2)", marginBottom: 8 }}>{zhText.lead}</div>
      )}
      {facts.length > 0 && (
        <div
          style={{
            background: "var(--gb-subtle)",
            borderRadius: 10,
            padding: "8px 10px",
            marginBottom: 10,
            fontSize: 12,
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          {facts.slice(0, 5).map((f, idx) => (
            <div key={idx} style={{ wordBreak: "break-all" }}>
              <span style={{ color: "var(--gb-text-2)", marginRight: 6 }}>{f.label || f.kind}:</span>
              <span style={{ fontFamily: "ui-monospace, monospace" }}>{f.value}</span>
            </div>
          ))}
        </div>
      )}
      {errMsg && (
        <div style={{ fontSize: 12, color: "var(--gb-danger)", marginBottom: 8 }}>{errMsg}</div>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          className="gb-pill-btn"
          disabled={busy}
          onClick={() => void act("deny", false)}
        >
          {isDraft ? "放弃发送" : "拒绝"}
        </button>
        <button
          type="button"
          className="gb-pill-btn gb-pill-btn-dark"
          disabled={busy}
          onClick={() => void act("allow", false)}
        >
          {busy ? "处理中…" : isDraft ? "确认发送" : "允许一次"}
        </button>
        {(approval.canRemember || approval.draft?.canRememberTool) && (
          <button
            type="button"
            className="gb-pill-btn gb-pill-btn-dark"
            disabled={busy}
            onClick={() => void act("allow", true)}
          >
            允许并记住
          </button>
        )}
      </div>
    </div>
  );
}

function DmChatRunner({
  peer,
  bot,
  draftId,
  approvals,
  onOpenMobileSidebar,
  onOpenBotDetails,
  onOpenSettings,
  onOpenApprovals,
  onNewTopic,
  onResolveApproval,
  onPreviewUpdate,
}: {
  peer: GrokPeer;
  bot: Bot;
  draftId?: string;
  approvals: Approval[];
  onOpenMobileSidebar(): void;
  onOpenBotDetails(): void;
  onOpenSettings(): void;
  onOpenApprovals(): void;
  onNewTopic(): void;
  onResolveApproval(id: string, decision: "allow" | "deny", remember: boolean): Promise<void>;
  onPreviewUpdate(key: string, text: string): void;
}) {
  const controller = useMemo(
    () => chatController(peer, { botId: bot.id, ...(draftId ? { draftId } : {}) }),
    [peer, bot.id, draftId],
  );

  useEffect(() => {
    controller.start();
  }, [controller]);

  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  useEffect(() => {
    const lastMsg = [...state.messages].reverse().find((m) => m.content.trim());
    if (lastMsg) {
      onPreviewUpdate(`dm:${bot.id}`, lastMsg.content.replace(/\s+/g, " ").slice(0, 60));
    }
  }, [state.messages, bot.id, onPreviewUpdate]);

  const running = Boolean(activeRun(state) || state.pending);
  const relevantApprovals = useMemo(
    () =>
      approvals.filter(
        (a) =>
          a.botId === bot.id &&
          (!state.conversationId || !a.conversationId || a.conversationId === state.conversationId),
      ),
    [approvals, bot.id, state.conversationId],
  );

  return (
    <GrokChatCanvas
      title={bot.name}
      avatar={
        <BlobAvatar
          id={bot.id}
          avatarShape={bot.avatarShape}
          avatarColor={bot.avatarColor}
          isMain={bot.isMain}
          size={24}
          mood={running ? "thinking" : "idle"}
        />
      }
      heroAvatar={
        <BlobAvatar
          id={bot.id}
          avatarShape={bot.avatarShape}
          avatarColor={bot.avatarColor}
          isMain={bot.isMain}
          size={88}
          mood={running ? "thinking" : "idle"}
          interactive
          showAura
        />
      }
      subtitle={bot.description || "告诉我你想做什么，我们直接开始。"}
      messages={state.messages}
      bots={[bot]}
      isGroup={false}
      loading={state.loading}
      hasModel={state.models.length > 0}
      running={running}
      errorText={
        state.requestError === "no_model"
          ? "还没有配置可用的大模型 API Key，请先到设置中填写。"
          : state.requestError
            ? `发送受阻：${state.requestError}`
            : undefined
      }
      approvals={relevantApprovals}
      onOpenMobileSidebar={onOpenMobileSidebar}
      onOpenBotDetails={onOpenBotDetails}
      onOpenSettings={onOpenSettings}
      onOpenApprovals={onOpenApprovals}
      onNewTopic={onNewTopic}
      onPickFolder={async () => {
        if (!state.conversationId) return;
        try {
          await peer.call("topics.pickFolder", {
            botId: bot.id,
            conversationId: state.conversationId,
          });
        } catch {
          // cancelled
        }
      }}
      onSend={async (text, attachments, mode) => {
        await controller.send(text, attachments, [], undefined, mode);
      }}
      onAbort={async () => {
        await controller.abort();
      }}
      onResolveApproval={onResolveApproval}
    />
  );
}

function GroupChatRunner({
  peer,
  group,
  bots,
  approvals,
  onOpenMobileSidebar,
  onOpenBotDetails,
  onOpenSettings,
  onOpenApprovals,
  onNewTopic,
  onResolveApproval,
  onPreviewUpdate,
}: {
  peer: GrokPeer;
  group: Group;
  bots: Bot[];
  approvals: Approval[];
  onOpenMobileSidebar(): void;
  onOpenBotDetails(): void;
  onOpenSettings(): void;
  onOpenApprovals(): void;
  onNewTopic(): void;
  onResolveApproval(id: string, decision: "allow" | "deny", remember: boolean): Promise<void>;
  onPreviewUpdate(key: string, text: string): void;
}) {
  const [conversationId, setConversationId] = useState<string>("");
  const [hasModel, setHasModel] = useState(true);

  useEffect(() => {
    let active = true;
    void peer
      .call("groups.topics.list", { groupId: group.id, limit: 10 })
      .then((topics) => {
        if (!active) return;
        const first = topics[0]?.id ?? group.conversationId;
        setConversationId(first);
      })
      .catch(() => {
        if (active) setConversationId(group.conversationId);
      });
    void peer
      .call("models.list", undefined)
      .then((list) => {
        if (active) setHasModel(list.length > 0);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [peer, group.id, group.conversationId]);

  const conv = useMemo(() => {
    if (!conversationId) return null;
    return new GroupConversation(peer, { groupId: group.id, conversationId });
  }, [peer, group.id, conversationId]);

  useEffect(() => {
    if (!conv) return;
    return conv.start();
  }, [conv]);

  const snapshot = useSyncExternalStore(
    (cb) => (conv ? conv.subscribe(cb) : () => {}),
    () =>
      conv
        ? conv.getSnapshot()
        : {
            messages: [],
            loading: true,
            error: false,
            hasMore: false,
            paging: false,
            refreshing: false,
            sending: false,
            confirmed: false,
          },
  );

  useEffect(() => {
    const lastMsg = [...snapshot.messages].reverse().find((m) => m.content.trim());
    if (lastMsg) {
      onPreviewUpdate(`group:${group.id}`, lastMsg.content.replace(/\s+/g, " ").slice(0, 60));
    }
  }, [snapshot.messages, group.id, onPreviewUpdate]);

  const relevantApprovals = useMemo(
    () => approvals.filter((a) => !conversationId || a.conversationId === conversationId),
    [approvals, conversationId],
  );

  const running =
    snapshot.sending || snapshot.messages.some((m) => m.status === "streaming");

  return (
    <GrokChatCanvas
      title={group.name}
      avatar={
        <BlobAvatar
          id={group.id}
          shapeOverride="ringo"
          size={24}
          mood={running ? "thinking" : "idle"}
        />
      }
      heroAvatar={
        <BlobAvatar
          id={group.id}
          shapeOverride="ringo"
          size={88}
          mood={running ? "thinking" : "idle"}
          interactive
          showAura
        />
      }
      subtitle={`${group.members.length} 个 Bot 成员协作群 · 输入目标或 @成员 发起协作`}
      messages={snapshot.messages}
      bots={bots}
      isGroup
      loading={snapshot.loading}
      hasModel={hasModel}
      running={running}
      errorText={snapshot.requestError ? `发送受阻：${snapshot.requestError}` : undefined}
      approvals={relevantApprovals}
      onOpenMobileSidebar={onOpenMobileSidebar}
      onOpenBotDetails={onOpenBotDetails}
      onOpenSettings={onOpenSettings}
      onOpenApprovals={onOpenApprovals}
      onNewTopic={onNewTopic}
      onSend={async (text, attachments) => {
        if (!conv) return;
        await conv.send(text, [], attachments);
      }}
      onAbort={async () => {
        if (!conversationId) return;
        await peer.call("chat.abort", { conversationId }).catch(() => {});
      }}
      onResolveApproval={onResolveApproval}
    />
  );
}

function GrokChatCanvas({
  title,
  avatar,
  heroAvatar,
  subtitle,
  messages,
  bots,
  isGroup,
  loading,
  hasModel,
  running,
  errorText,
  approvals,
  onOpenMobileSidebar,
  onOpenBotDetails,
  onOpenSettings,
  onOpenApprovals,
  onNewTopic,
  onPickFolder,
  onSend,
  onAbort,
  onResolveApproval,
}: {
  title: string;
  avatar: ReactNode;
  heroAvatar: ReactNode;
  subtitle: string;
  messages: Message[];
  bots: Bot[];
  isGroup: boolean;
  loading: boolean;
  hasModel: boolean;
  running: boolean;
  errorText?: string;
  approvals: Approval[];
  onOpenMobileSidebar(): void;
  onOpenBotDetails(): void;
  onOpenSettings(): void;
  onOpenApprovals(): void;
  onNewTopic(): void;
  onPickFolder?(): Promise<void>;
  onSend(text: string, attachments: AttachmentInput[], mode: ExecutionMode): Promise<void>;
  onAbort(): Promise<void>;
  onResolveApproval(id: string, decision: "allow" | "deny", remember: boolean): Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<ExecutionMode>("execute");
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [pendingImages, setPendingImages] = useState<
    Array<{ name: string; mediaType: string; data: string; previewUrl: string }>
  >([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const botNameById = useMemo(() => new Map(bots.map((b) => [b.id, b.name])), [bots]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, approvals.length, running]);

  const handleFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files).slice(0, 4);
    for (const f of arr) {
      if (!f.type.startsWith("image/")) continue;
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.readAsDataURL(f);
      });
      const base64 = dataUrl.split(",")[1] || "";
      if (!base64) continue;
      setPendingImages((prev) => [
        ...prev,
        { name: f.name || "pasted.png", mediaType: f.type, data: base64, previewUrl: dataUrl },
      ]);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      void handleFiles(files);
    }
  };

  const submit = async () => {
    const text = draft.trim();
    if ((!text && pendingImages.length === 0) || running) return;
    const attachments: AttachmentInput[] = pendingImages.map((img) => ({
      name: img.name,
      mediaType: img.mediaType,
      data: img.data,
    }));
    setDraft("");
    setPendingImages([]);
    await onSend(text, attachments, mode);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  const handleShare = () => {
    const md = messages
      .map((m) => `### ${m.role === "user" ? "我" : title}\n\n${m.content}`)
      .join("\n\n---\n\n");
    void navigator.clipboard?.writeText(md || `# ${title}`);
    setCopiedShare(true);
    setTimeout(() => setCopiedShare(false), 1800);
  };

  return (
    <section className="gb-stage">
      {/* Top Floating Pill Header (Screenshot 1) */}
      <header className="gb-stage-header">
        <div style={{ display: "flex", alignItems: "center", width: 88 }}>
          <button
            type="button"
            className="gb-icon-circle gb-mobile-only"
            style={{ pointerEvents: "auto" }}
            onClick={onOpenMobileSidebar}
            title="打开侧边栏"
          >
            <MenuIcon size={17} />
          </button>
        </div>

        <button type="button" className="gb-header-pill" onClick={onOpenBotDetails}>
          {avatar}
          <span>{title}</span>
        </button>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, minWidth: 88 }}>
          {approvals.length > 0 && (
            <button
              type="button"
              className="gb-share-pill"
              onClick={onOpenApprovals}
              style={{ color: "var(--gb-amber)" }}
            >
              <ShieldIcon size={13} />
              <span>审批 {approvals.length}</span>
            </button>
          )}
          <button type="button" className="gb-share-pill" onClick={handleShare}>
            {copiedShare ? (
              <>
                <CheckIcon size={13} />
                <span>已复制</span>
              </>
            ) : (
              <span>分享</span>
            )}
          </button>
        </div>
      </header>

      {/* Pure Message Stream */}
      <div className="gb-messages">
        <div className="gb-messages-inner">
          {!hasModel && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "10px 14px",
                borderRadius: 14,
                background: "var(--gb-subtle)",
                border: "1px solid var(--gb-border)",
                marginBottom: 12,
                fontSize: 13,
              }}
            >
              <span style={{ color: "var(--gb-text-2)" }}>
                尚未配置大模型 API Key，配置后即可与 {title} 实时对话。
              </span>
              <button
                type="button"
                className="gb-pill-btn gb-pill-btn-dark"
                onClick={onOpenSettings}
              >
                去配置模型
              </button>
            </div>
          )}

          {loading ? (
            <div style={{ textAlign: "center", padding: "64px 0", color: "var(--gb-text-3)" }}>
              正在载入历史对话…
            </div>
          ) : messages.length === 0 ? (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                textAlign: "center",
                padding: "88px 16px 24px",
                gap: 10,
              }}
            >
              {heroAvatar}
              <h2 style={{ margin: "6px 0 0", fontSize: 20, fontWeight: 600 }}>{title}</h2>
              <p style={{ margin: 0, maxWidth: 420, fontSize: 13.5, color: "var(--gb-text-2)" }}>
                {subtitle}
              </p>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "center",
                  gap: 8,
                  marginTop: 14,
                }}
              >
                {[
                  "帮我规划今天最重要的 3 件事",
                  "介绍一下你目前能调用的工具和技能",
                  "帮我写一份简洁的周报框架",
                ].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="gb-pill-btn"
                    onClick={() => void onSend(prompt, [], mode)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const prev = messages[idx - 1];
              const showTime =
                !prev ||
                Math.abs(Date.parse(msg.createdAt) - Date.parse(prev.createdAt)) > 10 * 60_000;
              const toolRecords = Array.isArray(msg.tools) ? msg.tools : [];
              const safeContent = typeof msg.content === "string" ? msg.content : "";
              const bubbles = msg.role === "assistant" ? splitGrokBubbles(safeContent) : [];
              const lastToolName = toolRecords[toolRecords.length - 1]?.tool;

              return (
                <div key={msg.id}>
                  {showTime && <div className="gb-time-sep">{formatTimeSeparator(msg.createdAt)}</div>}

                  {msg.role === "user" ? (
                    <div className="gb-msg-user-wrap">
                      <div className="gb-msg-user">{safeContent}</div>
                    </div>
                  ) : msg.role === "error" ? (
                    <div className="gb-msg-bot-wrap">
                      <div
                        className="gb-msg-bot"
                        style={{ color: "var(--gb-danger)", border: "1px solid rgba(220,38,38,0.2)" }}
                      >
                        {safeContent || `出错了：${msg.errorCode || "unknown"}`}
                      </div>
                    </div>
                  ) : (
                    <div className="gb-msg-bot-wrap">
                      {isGroup && msg.botId && (
                        <div className="gb-msg-bot-speaker">
                          {botNameById.get(msg.botId) || "Bot"}
                        </div>
                      )}

                      {toolRecords.length > 0 && (
                        <div className="gb-tool-pill">
                          <SparkleIcon size={12} />
                          <span>
                            已执行 {toolRecords.length} 项工具步骤
                            {typeof lastToolName === "string" && lastToolName
                              ? ` · ${lastToolName}`
                              : ""}
                          </span>
                        </div>
                      )}

                      {bubbles.map((chunk, bIdx) => (
                        <div key={bIdx} className="gb-msg-bot">
                          <GrokMarkdown content={chunk} />
                        </div>
                      ))}

                      {msg.status === "streaming" && bubbles.length === 0 && (
                        <div
                          className="gb-msg-bot"
                          style={{
                            color: "var(--gb-text-2)",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 8,
                          }}
                        >
                          <BlobAvatar
                            id={msg.botId || title}
                            size={24}
                            mood="thinking"
                            interactive={false}
                            showAura
                          />
                          <span>正在思考…</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {approvals.map((ap) => (
            <ApprovalInlineCard key={ap.id} approval={ap} onResolve={onResolveApproval} />
          ))}

          {errorText && (
            <div style={{ fontSize: 12.5, color: "var(--gb-danger)", padding: "4px 6px" }}>
              {errorText}
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Bottom Floating Full-Pill Composer (Screenshot 1) */}
      <div className="gb-composer-dock">
        <div className="gb-composer-wrap">
          {pendingImages.length > 0 && (
            <div style={{ display: "flex", gap: 8, marginBottom: 8, paddingLeft: 6 }}>
              {pendingImages.map((img, i) => (
                <div
                  key={i}
                  style={{
                    position: "relative",
                    width: 56,
                    height: 56,
                    borderRadius: 12,
                    overflow: "hidden",
                    border: "1px solid var(--gb-border-strong)",
                  }}
                >
                  <img
                    src={img.previewUrl}
                    alt={img.name}
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  />
                  <button
                    type="button"
                    onClick={() => setPendingImages((prev) => prev.filter((_, idx) => idx !== i))}
                    style={{
                      position: "absolute",
                      top: 2,
                      right: 2,
                      width: 18,
                      height: 18,
                      borderRadius: 999,
                      background: "rgba(0,0,0,0.65)",
                      color: "#fff",
                      fontSize: 11,
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          {plusMenuOpen && (
            <>
              <div
                onClick={() => setPlusMenuOpen(false)}
                style={{ position: "fixed", inset: 0, zIndex: 35 }}
              />
              <div className="gb-popover" style={{ left: 0, bottom: 56, width: 204 }}>
                <button
                  type="button"
                  className="gb-popover-item"
                  onClick={() => {
                    setPlusMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                >
                  <span className="gb-popover-left">
                    <PlusIcon size={14} />
                    <span>添加图片（支持 Ctrl+V）</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="gb-popover-item"
                  onClick={() => {
                    setMode((m) => (m === "execute" ? "plan" : "execute"));
                    setPlusMenuOpen(false);
                  }}
                >
                  <span className="gb-popover-left">
                    <SparkleIcon size={14} />
                    <span>{mode === "execute" ? "切换为：只规划" : "切换为：执行模式"}</span>
                  </span>
                </button>
                {onPickFolder && (
                  <button
                    type="button"
                    className="gb-popover-item"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onPickFolder();
                    }}
                  >
                    <span className="gb-popover-left">
                      <FolderIcon size={14} />
                      <span>选择工作目录</span>
                    </span>
                  </button>
                )}
                {!isGroup && (
                  <button
                    type="button"
                    className="gb-popover-item"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      onNewTopic();
                    }}
                  >
                    <span className="gb-popover-left">
                      <PlusIcon size={14} />
                      <span>开启新话题</span>
                    </span>
                  </button>
                )}
              </div>
            </>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: "none" }}
            onChange={(e) => {
              if (e.target.files) void handleFiles(e.target.files);
              e.target.value = "";
            }}
          />

          <div className="gb-composer-pill">
            <button
              type="button"
              className="gb-composer-plus"
              onClick={() => setPlusMenuOpen((v) => !v)}
              title="更多选项（附件 / 模式 / 工作目录）"
            >
              <PlusIcon size={17} />
            </button>

            <textarea
              rows={1}
              className="gb-composer-textarea"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={`给 ${title} 发消息`}
            />

            {mode === "plan" && (
              <button
                type="button"
                className="gb-badge"
                onClick={() => setMode("execute")}
                style={{ alignSelf: "center", marginRight: 2 }}
                title="点击切回执行模式"
              >
                只规划
              </button>
            )}

            {running ? (
              <button
                type="button"
                className="gb-composer-send"
                onClick={() => void onAbort()}
                title="停止生成"
              >
                <StopIcon size={13} />
              </button>
            ) : (
              <button
                type="button"
                className="gb-composer-send"
                disabled={!draft.trim() && pendingImages.length === 0}
                onClick={() => void submit()}
                title="发送 (Enter)"
              >
                {draft.trim() || pendingImages.length > 0 ? (
                  <ArrowUpIcon size={16} />
                ) : (
                  <WaveIcon size={16} />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function GrokChatStage(props: GrokChatStageProps) {
  const { peer, selected, bots, groups } = props;

  if (!peer || !selected) {
    return (
      <section className="gb-stage" style={{ alignItems: "center", justifyContent: "center" }}>
        <div style={{ color: "var(--gb-text-3)", fontSize: 13.5 }}>
          {peer ? "请在左侧选择一个 Bot 开始对话" : "正在连接本地 meowDot Brain…"}
        </div>
      </section>
    );
  }

  if (selected.kind === "dm") {
    const bot = bots.find((b) => b.id === selected.botId);
    if (!bot) return null;
    return (
      <DmChatRunner
        key={`${bot.id}:${props.draftId || "active"}`}
        peer={peer}
        bot={bot}
        draftId={props.draftId}
        approvals={props.approvals}
        onOpenMobileSidebar={props.onOpenMobileSidebar}
        onOpenBotDetails={props.onOpenBotDetails}
        onOpenSettings={props.onOpenSettings}
        onOpenApprovals={props.onOpenApprovals}
        onNewTopic={props.onNewTopic}
        onResolveApproval={props.onResolveApproval}
        onPreviewUpdate={props.onPreviewUpdate}
      />
    );
  }

  const group = groups.find((g) => g.id === selected.groupId);
  if (!group) return null;
  return (
    <GroupChatRunner
      key={group.id}
      peer={peer}
      group={group}
      bots={bots}
      approvals={props.approvals}
      onOpenMobileSidebar={props.onOpenMobileSidebar}
      onOpenBotDetails={props.onOpenBotDetails}
      onOpenSettings={props.onOpenSettings}
      onOpenApprovals={props.onOpenApprovals}
      onNewTopic={props.onNewTopic}
      onResolveApproval={props.onResolveApproval}
      onPreviewUpdate={props.onPreviewUpdate}
    />
  );
}
