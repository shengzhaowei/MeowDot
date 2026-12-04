import { activeRun, chatController, GroupConversation } from "@pibot/client-core";
import type {
  Approval,
  AttachmentInput,
  Bot,
  ExecutionMode,
  Group,
  Message,
  Routine,
  ToolCallRecord,
} from "@pibot/protocol";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  memo,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { GrokPeer } from "../rpc-client.tsx";
import { BlobAvatar } from "./BlobAvatar.tsx";
import { GrokMarkdown, MessageAttachmentsStrip } from "./DeliverableRenderer.tsx";
import {
  ArrowUpIcon,
  CheckIcon,
  FolderIcon,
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
  routines: Routine[];
  approvals: Approval[];
  draftId?: string;
  topicId?: string;
  onOpenMobileSidebar(): void;
  onOpenBotDetails(): void;
  onOpenSettings(): void;
  onOpenConnectApps(): void;
  onOpenApprovals(): void;
  onNewTopic(): void;
  onResolveApproval(
    id: string,
    decision: "allow" | "deny",
    remember: boolean,
    editedContent?: string,
  ): Promise<void>;
  onRunRoutine(id: string): Promise<void>;
  onToggleRoutine(id: string, enabled: boolean): Promise<void>;
  onPreviewUpdate(key: string, text: string): void;
}

function cleanPreviewText(raw: string): string {
  const withoutCode = raw
    .replace(/```[\s\S]*?```/g, "[结构化结果]")
    .replace(/\s+/g, " ")
    .trim();
  return withoutCode.slice(0, 60);
}

function describeRoutineSchedule(routine: Routine): string {
  const trig = routine.triggers[0]?.config;
  if (!trig) return "手动触发";
  if (trig.kind === "cron") {
    const parts = trig.expr.trim().split(/\s+/);
    if (parts.length === 5) {
      const [min, hour, dom, mon, dow] = parts;
      const hh = (hour || "0").padStart(2, "0");
      const mm = (min || "0").padStart(2, "0");
      if (
        dom === "*" &&
        mon === "*" &&
        dow === "*" &&
        /^\d+$/.test(hour || "") &&
        /^\d+$/.test(min || "")
      ) {
        return `每日 ${hh}:${mm}`;
      }
      if (
        dom === "*" &&
        mon === "*" &&
        dow === "1-5" &&
        /^\d+$/.test(hour || "") &&
        /^\d+$/.test(min || "")
      ) {
        return `工作日 ${hh}:${mm}`;
      }
      if (
        dom === "*" &&
        mon === "*" &&
        dow === "5" &&
        /^\d+$/.test(hour || "") &&
        /^\d+$/.test(min || "")
      ) {
        return `每周五 ${hh}:${mm}`;
      }
      if (hour === "*" && dom === "*" && mon === "*" && dow === "*") {
        return `每小时第 ${min} 分`;
      }
    }
    return `Cron: ${trig.expr}`;
  }
  if (trig.kind === "once") return "单次定时";
  if (trig.kind === "folder") return "文件夹触发";
  return trig.kind;
}

function formatTimeSeparator(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const hhmm = date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const dayDiff = Math.floor(
    (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
      new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) /
      86_400_000,
  );
  if (dayDiff === 0) return hhmm;
  if (dayDiff === 1) return `昨天 ${hhmm}`;
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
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

function ToolStepsTimeline({ records }: { records: ToolCallRecord[] }) {
  const [expanded, setExpanded] = useState(false);
  if (records.length === 0) return null;
  const last = records[records.length - 1];
  const lastToolName = typeof last?.tool === "string" ? last.tool : "";
  const totalMs = records.reduce(
    (sum, r) =>
      sum + (typeof r.durationMs === "number" && Number.isFinite(r.durationMs) ? r.durationMs : 0),
    0,
  );
  const statusLabel = (s: string) =>
    s === "done"
      ? "完成"
      : s === "running"
        ? "执行中"
        : s === "pending"
          ? "待确认"
          : s === "error" || s === "blocked"
            ? "失败"
            : s;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}>
      <button
        type="button"
        className="gb-tool-pill"
        onClick={() => setExpanded((v) => !v)}
        style={{ cursor: "pointer" }}
      >
        <SparkleIcon size={12} />
        <span>
          已执行 {records.length} 项工具步骤
          {lastToolName ? ` · ${lastToolName}` : ""}
          {totalMs > 0
            ? ` · ${totalMs < 1000 ? `${totalMs}ms` : `${(totalMs / 1000).toFixed(1)}s`}`
            : ""}
        </span>
        <span style={{ opacity: 0.7, fontSize: 10 }}>{expanded ? "▴" : "▾"}</span>
      </button>
      {expanded && (
        <div
          style={{
            width: "100%",
            maxWidth: 520,
            borderRadius: 12,
            border: "1px solid var(--gb-border)",
            background: "var(--gb-subtle)",
            padding: "8px 11px",
            display: "flex",
            flexDirection: "column",
            gap: 6,
            fontSize: 12,
          }}
        >
          {records.map((rec, i) => (
            <div
              key={rec.id || rec.toolCallId || i}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                <span style={{ color: "var(--gb-text-3)", fontSize: 11 }}>{i + 1}.</span>
                <code
                  style={{
                    fontFamily: "ui-monospace, monospace",
                    fontSize: 11.5,
                    color: "var(--gb-text)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {rec.summary && rec.summary !== rec.tool
                    ? `${rec.tool} (${rec.summary})`
                    : rec.tool}
                </code>
              </div>
              <span
                style={{
                  flexShrink: 0,
                  fontSize: 11,
                  color:
                    rec.status === "done"
                      ? "var(--gb-green)"
                      : rec.status === "error" || rec.status === "blocked"
                        ? "var(--gb-danger)"
                        : "var(--gb-amber)",
                }}
              >
                {statusLabel(rec.status)}
                {typeof rec.durationMs === "number" ? ` · ${rec.durationMs}ms` : ""}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function parseDraftPreview(raw: string): { rows: Array<[string, string]>; rawText: string } {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const labelMap: Record<string, string> = {
        receive_id: "接收对象",
        chat_id: "目标群聊",
        user_id: "目标用户",
        text: "消息正文",
        title: "标题",
        markdown: "文档正文",
        as: "发送身份",
        subject: "主题",
        to: "收件人",
        body: "正文",
      };
      const rows: Array<[string, string]> = [];
      for (const [k, v] of Object.entries(parsed)) {
        if (v === undefined || v === null || v === "") continue;
        const val = typeof v === "string" ? v : JSON.stringify(v);
        rows.push([labelMap[k] || k, val]);
      }
      if (rows.length > 0) return { rows, rawText: raw };
    }
  } catch {
    // Plain text draft
  }
  return { rows: [], rawText: raw };
}

function ApprovalInlineCard({
  peer,
  approval,
  onResolve,
}: {
  peer: GrokPeer;
  approval: Approval;
  onResolve(
    id: string,
    decision: "allow" | "deny",
    remember: boolean,
    editedContent?: string,
  ): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [draftContent, setDraftContent] = useState<string | null>(null);
  const [draftLoading, setDraftLoading] = useState(false);
  const [editedText, setEditedText] = useState("");

  const zhText = approval.localized?.zh;
  const title = zhText?.title || approval.title || "操作需要确认";
  const facts = Array.isArray(zhText?.facts)
    ? zhText.facts
    : Array.isArray(approval.facts)
      ? approval.facts
      : [];
  const isDraft = Boolean(approval.draft);

  useEffect(() => {
    if (!approval.draft || !approval.conversationId) return;
    let active = true;
    setDraftLoading(true);
    void peer
      .call("drafts.get", {
        approvalId: approval.id,
        conversationId: approval.conversationId,
      })
      .then((view) => {
        if (!active) return;
        setDraftContent(view.content);
        setEditedText(view.content);
      })
      .catch(() => {
        // Fallback to metadata-only card if draft body cannot be fetched
      })
      .finally(() => {
        if (active) setDraftLoading(false);
      });
    return () => {
      active = false;
    };
  }, [peer, approval.id, approval.conversationId, approval.draft]);

  const parsedDraft = useMemo(
    () => (draftContent !== null ? parseDraftPreview(draftContent) : null),
    [draftContent],
  );

  const act = async (decision: "allow" | "deny", remember: boolean) => {
    setBusy(true);
    setErrMsg("");
    try {
      const changed =
        decision === "allow" &&
        approval.draft?.editable &&
        draftContent !== null &&
        editedText !== draftContent
          ? editedText
          : undefined;
      await onResolve(approval.id, decision, remember, changed);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "审批提交失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gb-approval-card">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginBottom: 6,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <ShieldIcon size={16} style={{ color: "var(--gb-amber)" }} />
          <strong style={{ fontSize: 13.5 }}>{title}</strong>
        </div>
        {approval.draft && (
          <span style={{ fontSize: 11.5, color: "var(--gb-text-3)" }}>
            {approval.draft.identity === "bot" ? "机器人身份" : "个人身份"}
          </span>
        )}
      </div>
      {approval.draft && (
        <div style={{ fontSize: 12, color: "var(--gb-text-2)", marginBottom: 8 }}>
          {approval.draft.connectorName || "连接器"} ·{" "}
          <code style={{ fontFamily: "ui-monospace, monospace" }}>{approval.draft.tool}</code>
        </div>
      )}
      {zhText?.lead && (
        <div style={{ fontSize: 12.5, color: "var(--gb-text-2)", marginBottom: 8 }}>
          {zhText.lead}
        </div>
      )}
      {isDraft && draftLoading && (
        <div style={{ fontSize: 12, color: "var(--gb-text-3)", marginBottom: 8 }}>
          正在加载待发送正文…
        </div>
      )}
      {isDraft && draftContent !== null && (
        <div
          style={{
            background: "var(--gb-subtle)",
            borderRadius: 10,
            padding: "9px 11px",
            marginBottom: 10,
            fontSize: 12.5,
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          {approval.draft?.editable ? (
            <textarea
              rows={3}
              className="gb-field"
              value={editedText}
              onChange={(e) => setEditedText(e.target.value)}
              style={{ fontSize: 12.5, padding: "7px 9px" }}
            />
          ) : parsedDraft && parsedDraft.rows.length > 0 ? (
            parsedDraft.rows.map(([label, val]) => (
              <div key={label} style={{ display: "flex", gap: 8, wordBreak: "break-word" }}>
                <span style={{ color: "var(--gb-text-3)", flexShrink: 0, minWidth: 56 }}>
                  {label}
                </span>
                <span style={{ color: "var(--gb-text)", whiteSpace: "pre-wrap" }}>{val}</span>
              </div>
            ))
          ) : (
            <div
              style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", color: "var(--gb-text)" }}
            >
              {draftContent}
            </div>
          )}
        </div>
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
          {facts.slice(0, 5).map((f) => (
            <div
              key={`${f.kind ?? ""}:${f.label ?? ""}:${f.value}`}
              style={{ wordBreak: "break-all" }}
            >
              <span style={{ color: "var(--gb-text-2)", marginRight: 6 }}>
                {f.label || f.kind}:
              </span>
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
  topicId,
  routineBar,
  approvals,
  onOpenMobileSidebar,
  onOpenBotDetails,
  onOpenSettings,
  onOpenConnectApps,
  onOpenApprovals,
  onNewTopic,
  onResolveApproval,
  onPreviewUpdate,
}: {
  peer: GrokPeer;
  bot: Bot;
  draftId?: string;
  topicId?: string;
  routineBar?: {
    title: string;
    scheduleLabel: string;
    enabled: boolean;
    instructions: string;
    onRunNow(): Promise<void>;
    onToggleEnabled(): Promise<void>;
  };
  approvals: Approval[];
  onOpenMobileSidebar(): void;
  onOpenBotDetails(): void;
  onOpenSettings(): void;
  onOpenConnectApps(): void;
  onOpenApprovals(): void;
  onNewTopic(): void;
  onResolveApproval(
    id: string,
    decision: "allow" | "deny",
    remember: boolean,
    editedContent?: string,
  ): Promise<void>;
  onPreviewUpdate(key: string, text: string): void;
}) {
  const controller = useMemo(
    () =>
      chatController(peer, {
        botId: bot.id,
        ...(topicId ? { topicId } : {}),
        ...(draftId ? { draftId } : {}),
      }),
    [peer, bot.id, topicId, draftId],
  );

  useEffect(() => {
    controller.start();
  }, [controller]);

  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  useEffect(() => {
    if (topicId) return;
    const lastMsg = [...state.messages].reverse().find((m) => m.content.trim());
    if (lastMsg) {
      onPreviewUpdate(`dm:${bot.id}`, cleanPreviewText(lastMsg.content));
    }
  }, [state.messages, bot.id, topicId, onPreviewUpdate]);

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
      peer={peer}
      title={routineBar ? routineBar.title : bot.name}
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
      subtitle={
        routineBar
          ? `${routineBar.scheduleLabel} · 执行指令：${routineBar.instructions}`
          : bot.description || "告诉我你想做什么，我们直接开始。"
      }
      routineBar={routineBar}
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
      onOpenConnectApps={onOpenConnectApps}
      onOpenApprovals={onOpenApprovals}
      onNewTopic={onNewTopic}
      onPickFolder={async () => {
        if (!state.conversationId) return;
        try {
          const { folder } = await peer.call(
            "workplaces.pick",
            { botId: bot.id },
            { timeoutMs: 680_000 },
          );
          if (!folder) return;
          await peer.call("topics.workplace.set", {
            botId: bot.id,
            topicId: state.conversationId,
            folderId: folder.id,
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
  onOpenConnectApps,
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
  onOpenConnectApps(): void;
  onOpenApprovals(): void;
  onNewTopic(): void;
  onResolveApproval(
    id: string,
    decision: "allow" | "deny",
    remember: boolean,
    editedContent?: string,
  ): Promise<void>;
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
      .call("models.list", { availableOnly: true })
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
      onPreviewUpdate(`group:${group.id}`, cleanPreviewText(lastMsg.content));
    }
  }, [snapshot.messages, group.id, onPreviewUpdate]);

  const relevantApprovals = useMemo(
    () => approvals.filter((a) => !conversationId || a.conversationId === conversationId),
    [approvals, conversationId],
  );

  const running = snapshot.sending || snapshot.messages.some((m) => m.status === "streaming");

  return (
    <GrokChatCanvas
      peer={peer}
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
      onOpenConnectApps={onOpenConnectApps}
      onOpenApprovals={onOpenApprovals}
      onNewTopic={onNewTopic}
      onSend={async (text, attachments) => {
        if (!conv) return;
        await conv.send(text, attachments);
      }}
      onAbort={async () => {
        const streaming = snapshot.messages.find((m) => m.status === "streaming");
        const runId = streaming?.runId;
        if (!runId) return;
        await peer.call("chat.abort", { runId }).catch(() => {});
      }}
      onResolveApproval={onResolveApproval}
    />
  );
}

const CONNECT_ACTION_RE =
  /连接应用|尚未完成.*授权|未获取到.*open_id|missing_scope|未看到已启用的飞书/;

const ChatMessageRow = memo(
  function ChatMessageRow({
    peer,
    msg,
    showTime,
    isGroup,
    speakerName,
    speakerBot,
    title,
    onOpenConnectApps,
  }: {
    peer: GrokPeer;
    msg: Message;
    showTime: boolean;
    isGroup: boolean;
    speakerName?: string;
    speakerBot?: Bot;
    title: string;
    onOpenConnectApps(): void;
  }) {
    const toolRecords = Array.isArray(msg.tools) ? msg.tools : [];
    const safeContent = typeof msg.content === "string" ? msg.content : "";
    const bubbles = msg.role === "assistant" ? splitGrokBubbles(safeContent) : [];
    const needsConnectAction = msg.role === "assistant" && CONNECT_ACTION_RE.test(safeContent);

    return (
      <div>
        {showTime && <div className="gb-time-sep">{formatTimeSeparator(msg.createdAt)}</div>}

        {msg.role === "user" ? (
          <div
            className="gb-msg-user-wrap"
            style={{ flexDirection: "column", alignItems: "flex-end", gap: 6 }}
          >
            {safeContent && <div className="gb-msg-user">{safeContent}</div>}
            <MessageAttachmentsStrip
              peer={peer}
              messageId={msg.id}
              attachments={msg.attachments}
            />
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
              <div className="gb-msg-bot-speaker">{speakerName || "Bot"}</div>
            )}

            {toolRecords.length > 0 && <ToolStepsTimeline records={toolRecords} />}

            {bubbles.map((chunk, bIdx) => (
              <div key={bIdx} className="gb-msg-bot">
                <GrokMarkdown content={chunk} />
              </div>
            ))}

            <MessageAttachmentsStrip
              peer={peer}
              messageId={msg.id}
              attachments={msg.attachments}
            />

            {needsConnectAction && (
              <button
                type="button"
                className="gb-pill-btn"
                style={{ alignSelf: "flex-start", fontSize: 12 }}
                onClick={onOpenConnectApps}
              >
                打开连接应用完成授权 ↗
              </button>
            )}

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
                  id={speakerBot?.id || msg.botId || title}
                  avatarShape={speakerBot?.avatarShape}
                  avatarColor={speakerBot?.avatarColor}
                  isMain={speakerBot?.isMain}
                  shapeOverride={!speakerBot && isGroup ? "ringo" : undefined}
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
  },
  (prev, next) =>
    prev.msg.id === next.msg.id &&
    prev.msg.content === next.msg.content &&
    prev.msg.status === next.msg.status &&
    prev.msg.errorCode === next.msg.errorCode &&
    prev.msg.tools?.length === next.msg.tools?.length &&
    prev.msg.attachments?.length === next.msg.attachments?.length &&
    prev.showTime === next.showTime &&
    prev.isGroup === next.isGroup &&
    prev.speakerName === next.speakerName &&
    prev.speakerBot?.id === next.speakerBot?.id &&
    prev.speakerBot?.avatarShape === next.speakerBot?.avatarShape &&
    prev.speakerBot?.avatarColor === next.speakerBot?.avatarColor,
);

function GrokChatCanvas({
  peer,
  title,
  avatar,
  heroAvatar,
  subtitle,
  routineBar,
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
  onOpenConnectApps,
  onOpenApprovals,
  onNewTopic,
  onPickFolder,
  onSend,
  onAbort,
  onResolveApproval,
}: {
  peer: GrokPeer;
  title: string;
  avatar: ReactNode;
  heroAvatar: ReactNode;
  subtitle: string;
  routineBar?: {
    title: string;
    scheduleLabel: string;
    enabled: boolean;
    instructions: string;
    onRunNow(): Promise<void>;
    onToggleEnabled(): Promise<void>;
  };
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
  onOpenConnectApps(): void;
  onOpenApprovals(): void;
  onNewTopic(): void;
  onPickFolder?(): Promise<void>;
  onSend(text: string, attachments: AttachmentInput[], mode: ExecutionMode): Promise<void>;
  onAbort(): Promise<void>;
  onResolveApproval(
    id: string,
    decision: "allow" | "deny",
    remember: boolean,
    editedContent?: string,
  ): Promise<void>;
}) {
  const [routineBusy, setRoutineBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<ExecutionMode>("execute");
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [pendingImages, setPendingImages] = useState<
    Array<{ name: string; mediaType: string; data: string; previewUrl: string }>
  >([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const botById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const botNameById = useMemo(() => new Map(bots.map((b) => [b.id, b.name])), [bots]);

  useEffect(() => {
    if (messages.length === 0 && approvals.length === 0 && !running) return;
    const raf = requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ behavior: running ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(raf);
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
    const allowedMimes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
    const attachments: AttachmentInput[] = pendingImages.map((img) => ({
      kind: "image",
      name: img.name,
      mimeType: (allowedMimes.has(img.mediaType) ? img.mediaType : "image/png") as
        | "image/png"
        | "image/jpeg"
        | "image/webp"
        | "image/gif",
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

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 8,
            minWidth: 88,
          }}
        >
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
          {routineBar && (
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
                marginBottom: 14,
                fontSize: 12.5,
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <span
                  className="gb-badge"
                  style={{
                    background: routineBar.enabled ? "rgba(34,197,94,0.14)" : "var(--gb-hover)",
                    color: routineBar.enabled ? "var(--gb-green)" : "var(--gb-text-3)",
                  }}
                >
                  {routineBar.enabled
                    ? `定时开启 · ${routineBar.scheduleLabel}`
                    : `已暂停 · ${routineBar.scheduleLabel}`}
                </span>
                <span
                  style={{
                    color: "var(--gb-text-2)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    maxWidth: 360,
                  }}
                >
                  {routineBar.instructions}
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                <button
                  type="button"
                  className="gb-pill-btn"
                  disabled={routineBusy}
                  onClick={() => {
                    setRoutineBusy(true);
                    void routineBar.onToggleEnabled().finally(() => setRoutineBusy(false));
                  }}
                >
                  {routineBar.enabled ? "暂停" : "开启"}
                </button>
                <button
                  type="button"
                  className="gb-pill-btn gb-pill-btn-dark"
                  disabled={routineBusy || running}
                  onClick={() => {
                    setRoutineBusy(true);
                    void routineBar.onRunNow().finally(() => setRoutineBusy(false));
                  }}
                >
                  {running ? "运行中…" : "立即运行"}
                </button>
              </div>
            </div>
          )}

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
              const speakerBot =
                (msg.botId ? botById.get(msg.botId) : undefined) ??
                (!isGroup ? bots[0] : undefined);
              return (
                <ChatMessageRow
                  key={msg.id}
                  peer={peer}
                  msg={msg}
                  showTime={showTime}
                  isGroup={isGroup}
                  speakerName={msg.botId ? botNameById.get(msg.botId) : undefined}
                  speakerBot={speakerBot}
                  title={title}
                  onOpenConnectApps={onOpenConnectApps}
                />
              );
            })
          )}

          {approvals.map((ap) => (
            <ApprovalInlineCard
              key={ap.id}
              peer={peer}
              approval={ap}
              onResolve={onResolveApproval}
            />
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
                  key={img.previewUrl}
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
              <button
                type="button"
                aria-label="关闭菜单"
                onClick={() => setPlusMenuOpen(false)}
                style={{
                  position: "fixed",
                  inset: 0,
                  zIndex: 35,
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  margin: 0,
                }}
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
  const { peer, selected, bots, groups, routines } = props;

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
        key={`${bot.id}:${props.topicId || props.draftId || "active"}`}
        peer={peer}
        bot={bot}
        draftId={props.draftId}
        topicId={props.topicId}
        approvals={props.approvals}
        onOpenMobileSidebar={props.onOpenMobileSidebar}
        onOpenBotDetails={props.onOpenBotDetails}
        onOpenSettings={props.onOpenSettings}
        onOpenConnectApps={props.onOpenConnectApps}
        onOpenApprovals={props.onOpenApprovals}
        onNewTopic={props.onNewTopic}
        onResolveApproval={props.onResolveApproval}
        onPreviewUpdate={props.onPreviewUpdate}
      />
    );
  }

  if (selected.kind === "routine") {
    const routine = routines.find((r) => r.id === selected.routineId);
    const bot = routine ? bots.find((b) => b.id === routine.botId) : undefined;
    if (!routine || !bot) return null;
    return (
      <DmChatRunner
        key={`routine:${routine.id}:${routine.topicConversationId}`}
        peer={peer}
        bot={bot}
        topicId={routine.topicConversationId}
        routineBar={{
          title: routine.name,
          scheduleLabel: describeRoutineSchedule(routine),
          enabled: routine.enabled,
          instructions: routine.instructions,
          onRunNow: () => props.onRunRoutine(routine.id),
          onToggleEnabled: () => props.onToggleRoutine(routine.id, !routine.enabled),
        }}
        approvals={props.approvals}
        onOpenMobileSidebar={props.onOpenMobileSidebar}
        onOpenBotDetails={props.onOpenBotDetails}
        onOpenSettings={props.onOpenSettings}
        onOpenConnectApps={props.onOpenConnectApps}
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
      onOpenConnectApps={props.onOpenConnectApps}
      onOpenApprovals={props.onOpenApprovals}
      onNewTopic={props.onNewTopic}
      onResolveApproval={props.onResolveApproval}
      onPreviewUpdate={props.onPreviewUpdate}
    />
  );
}
