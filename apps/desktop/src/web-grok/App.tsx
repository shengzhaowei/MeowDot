import type { Approval, Bot, Group } from "@pibot/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConnectAppsModal } from "./components/ConnectAppsModal.tsx";
import { GrokChatStage } from "./components/GrokChatStage.tsx";
import {
  BotDetailsDrawer,
  GrokOpsModal,
  GrokSettingsModal,
  NewBotGroupModal,
} from "./components/GrokModals.tsx";
import { GrokSidebar, type SelectedConversation } from "./components/GrokSidebar.tsx";
import { GrokRpcProvider, useGrokRpc } from "./rpc-client.tsx";

function readInitialTheme(): "light" | "dark" {
  try {
    const saved = localStorage.getItem("grok-web-theme");
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // ignore
  }
  return "light";
}

function readStringArray(storageKey: string): string[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseConversationFromUrl(pathname = window.location.pathname): SelectedConversation | null {
  const botMatch = /^\/bot\/([^/?#]+)\/?$/.exec(pathname);
  if (botMatch?.[1]) {
    try {
      return { kind: "dm", botId: decodeURIComponent(botMatch[1]) };
    } catch {
      return null;
    }
  }
  const groupMatch = /^\/group\/([^/?#]+)\/?$/.exec(pathname);
  if (groupMatch?.[1]) {
    try {
      return { kind: "group", groupId: decodeURIComponent(groupMatch[1]) };
    } catch {
      return null;
    }
  }
  return null;
}

function conversationToPath(target: SelectedConversation): string {
  return target.kind === "dm"
    ? `/bot/${encodeURIComponent(target.botId)}`
    : `/group/${encodeURIComponent(target.groupId)}`;
}

function WorkspaceShell() {
  const { peer, status, reconnect } = useGrokRpc();
  const [theme, setTheme] = useState<"light" | "dark">(readInitialTheme);
  const [pinnedKeys, setPinnedKeys] = useState<string[]>(() =>
    readStringArray("meowdot-pinned-keys"),
  );
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(
    () => new Set(readStringArray("meowdot-hidden-keys")),
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [bots, setBots] = useState<Bot[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [modelSummary, setModelSummary] = useState("未配置模型");
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [unreadKeys, setUnreadKeys] = useState<Set<string>>(() => new Set());

  const [selected, setSelected] = useState<SelectedConversation | null>(() =>
    parseConversationFromUrl(),
  );
  const [draftId, setDraftId] = useState<string | undefined>(undefined);

  // Modals & drawers
  const [connectAppsOpen, setConnectAppsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newModal, setNewModal] = useState<{ open: boolean; tab: "bot" | "group" | "templates" }>({
    open: false,
    tab: "bot",
  });
  const [opsModal, setOpsModal] = useState<{
    open: boolean;
    tab: "approvals" | "routines" | "audit";
  }>({ open: false, tab: "approvals" });
  const [detailsOpen, setDetailsOpen] = useState(false);

  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("grok-web-theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem("meowdot-pinned-keys", JSON.stringify(pinnedKeys));
    } catch {
      // ignore
    }
  }, [pinnedKeys]);

  useEffect(() => {
    try {
      localStorage.setItem("meowdot-hidden-keys", JSON.stringify([...hiddenKeys]));
    } catch {
      // ignore
    }
  }, [hiddenKeys]);

  const loadWorkspace = useCallback(async () => {
    if (!peer) return;
    const [botList, groupList, approvalList, modelList] = await Promise.all([
      peer.call("bots.list", { limit: 200 }).catch(() => []),
      peer.call("groups.list", { limit: 100 }).catch(() => []),
      peer.call("approvals.pending", { limit: 100 }).catch(() => []),
      peer.call("models.list", undefined).catch(() => []),
    ]);
    const activeBots = botList.filter((b) => !b.archivedAt);
    const activeGroups = groupList.filter((g) => !g.archivedAt);
    setBots(activeBots);
    setGroups(activeGroups);
    setApprovals(approvalList);
    setModelSummary(modelList.length > 0 ? `${modelList.length} 模型可用` : "未配置模型");

    setSelected((prev) => {
      const candidate = prev ?? parseConversationFromUrl();
      let resolved: SelectedConversation | null = null;
      if (candidate) {
        if (candidate.kind === "dm" && activeBots.some((b) => b.id === candidate.botId)) {
          resolved = candidate;
        } else if (
          candidate.kind === "group" &&
          activeGroups.some((g) => g.id === candidate.groupId)
        ) {
          resolved = candidate;
        }
      }
      if (!resolved) {
        const main = activeBots.find((b) => b.isMain) ?? activeBots[0];
        resolved = main ? { kind: "dm", botId: main.id } : null;
      }
      if (resolved) {
        const nextPath = conversationToPath(resolved);
        if (window.location.pathname !== nextPath) {
          window.history.replaceState(null, "", nextPath);
        }
      }
      return resolved;
    });
  }, [peer]);

  useEffect(() => {
    if (!peer) return;
    void loadWorkspace();

    const offs = [
      peer.on("bots.changed", () => void loadWorkspace()),
      peer.on("groups.changed", () => void loadWorkspace()),
      peer.on("approval.requested", (ap) => {
        setApprovals((prev) => (prev.some((x) => x.id === ap.id) ? prev : [ap, ...prev]));
      }),
      peer.on("approval.resolved", ({ id }) => {
        setApprovals((prev) => prev.filter((x) => x.id !== id));
      }),
      peer.on("drafts.changed", ({ approvalId, status }) => {
        if (status !== "pending") {
          setApprovals((prev) => prev.filter((x) => x.id !== approvalId));
        }
      }),
      peer.on("chat.message", (evt) => {
        const key = evt.groupId ? `group:${evt.groupId}` : `dm:${evt.botId}`;
        const preview = evt.message.content.replace(/\s+/g, " ").trim().slice(0, 60);
        if (preview) {
          setPreviews((prev) => ({ ...prev, [key]: preview }));
        }
        const cur = selectedRef.current;
        const curKey = cur
          ? cur.kind === "dm"
            ? `dm:${cur.botId}`
            : `group:${cur.groupId}`
          : "";
        if (key !== curKey && evt.message.role === "assistant") {
          setUnreadKeys((prev) => new Set(prev).add(key));
        }
      }),
    ];

    return () => {
      for (const off of offs) off();
    };
  }, [peer, loadWorkspace]);

  const handleSelect = useCallback((target: SelectedConversation) => {
    setSelected(target);
    setDraftId(undefined);
    const nextPath = conversationToPath(target);
    if (window.location.pathname !== nextPath) {
      window.history.pushState(null, "", nextPath);
    }
    const key = target.kind === "dm" ? `dm:${target.botId}` : `group:${target.groupId}`;
    setUnreadKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseConversationFromUrl();
      if (!parsed) return;
      if (parsed.kind === "dm" && bots.some((b) => b.id === parsed.botId)) {
        setSelected(parsed);
        setDraftId(undefined);
      } else if (parsed.kind === "group" && groups.some((g) => g.id === parsed.groupId)) {
        setSelected(parsed);
        setDraftId(undefined);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [bots, groups]);

  useEffect(() => {
    if (!selected) {
      document.title = "meowDot";
      return;
    }
    const label =
      selected.kind === "dm"
        ? bots.find((b) => b.id === selected.botId)?.name
        : groups.find((g) => g.id === selected.groupId)?.name;
    document.title = label && label !== "meowDot" ? `${label} · meowDot` : "meowDot";
  }, [selected, bots, groups]);

  const handleTogglePin = useCallback((key: string) => {
    setPinnedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }, []);

  const handleToggleUnread = useCallback((key: string) => {
    setUnreadKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleHideItem = useCallback((key: string) => {
    setPinnedKeys((prev) => prev.filter((k) => k !== key));
    setHiddenKeys((prev) => new Set(prev).add(key));
  }, []);

  const handleRestoreHidden = useCallback(() => {
    setHiddenKeys(new Set());
  }, []);

  const handleRenameItem = useCallback(
    (target: SelectedConversation) => {
      handleSelect(target);
      if (target.kind === "dm") setDetailsOpen(true);
    },
    [handleSelect],
  );

  const handleDeleteItem = useCallback(
    async (target: SelectedConversation) => {
      if (!peer) return;
      const label =
        target.kind === "dm"
          ? bots.find((b) => b.id === target.botId)?.name || "该 Bot"
          : groups.find((g) => g.id === target.groupId)?.name || "该群聊";
      if (!window.confirm(`确认删除「${label}」？`)) return;
      const key = target.kind === "dm" ? `dm:${target.botId}` : `group:${target.groupId}`;
      try {
        if (target.kind === "dm") {
          await peer.call("bots.archive", { botId: target.botId });
        } else {
          await peer.call("groups.archive", { groupId: target.groupId });
        }
        setPinnedKeys((prev) => prev.filter((k) => k !== key));
        await loadWorkspace();
      } catch (err) {
        window.alert(err instanceof Error ? err.message : "删除失败");
      }
    },
    [peer, bots, groups, loadWorkspace],
  );

  const handleResolveApproval = useCallback(
    async (id: string, decision: "allow" | "deny", remember: boolean) => {
      if (!peer) return;
      const target = approvals.find((a) => a.id === id);
      try {
        if (target?.draft) {
          await peer.call("drafts.resolve", {
            approvalId: id,
            action: decision === "allow" ? "send" : "discard",
            ...(decision === "allow" && remember && target.draft.canRememberTool
              ? { rememberTool: true }
              : {}),
          });
        } else {
          await peer.call("approvals.resolve", { id, decision, remember });
        }
        setApprovals((prev) => prev.filter((a) => a.id !== id));
      } catch (err) {
        // Refresh pending list in case the approval expired or was already resolved
        const fresh = await peer.call("approvals.pending", { limit: 100 }).catch(() => null);
        if (fresh) setApprovals(fresh);
        throw err;
      }
    },
    [peer, approvals],
  );

  const handlePreviewUpdate = useCallback((key: string, text: string) => {
    setPreviews((prev) => (prev[key] === text ? prev : { ...prev, [key]: text }));
  }, []);

  const selectedBot = useMemo(
    () => (selected?.kind === "dm" ? bots.find((b) => b.id === selected.botId) ?? null : null),
    [selected, bots],
  );

  const isSelectedBotPinned = Boolean(selectedBot && pinnedKeys.includes(`dm:${selectedBot.id}`));

  return (
    <div className="gb-shell">
      <GrokSidebar
        openMobile={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        bots={bots}
        groups={groups}
        previews={previews}
        unreadKeys={unreadKeys}
        pinnedKeys={pinnedKeys}
        hiddenKeys={hiddenKeys}
        selected={selected}
        pendingApprovalCount={approvals.length}
        connectionStatus={status}
        modelSummary={modelSummary}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
        onSelect={handleSelect}
        onTogglePin={handleTogglePin}
        onToggleUnread={handleToggleUnread}
        onHideItem={handleHideItem}
        onRestoreHidden={handleRestoreHidden}
        onRenameItem={handleRenameItem}
        onDeleteItem={(target) => void handleDeleteItem(target)}
        onOpenNewModal={(tab = "bot") => setNewModal({ open: true, tab })}
        onOpenConnectApps={() => setConnectAppsOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenOps={(tab) => setOpsModal({ open: true, tab })}
        onReconnect={reconnect}
      />

      <GrokChatStage
        peer={peer}
        selected={selected}
        bots={bots}
        groups={groups}
        approvals={approvals}
        draftId={draftId}
        onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
        onOpenBotDetails={() => {
          if (selected?.kind === "dm") setDetailsOpen(true);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenApprovals={() => setOpsModal({ open: true, tab: "approvals" })}
        onNewTopic={() => setDraftId(crypto.randomUUID())}
        onResolveApproval={handleResolveApproval}
        onPreviewUpdate={handlePreviewUpdate}
      />

      <ConnectAppsModal
        open={connectAppsOpen}
        peer={peer}
        onClose={() => setConnectAppsOpen(false)}
        onOpenBotTemplates={() => setNewModal({ open: true, tab: "templates" })}
      />

      <GrokSettingsModal
        open={settingsOpen}
        peer={peer}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
        onClose={() => setSettingsOpen(false)}
        onChanged={() => void loadWorkspace()}
      />

      <NewBotGroupModal
        open={newModal.open}
        initialTab={newModal.tab}
        peer={peer}
        bots={bots}
        onClose={() => setNewModal((m) => ({ ...m, open: false }))}
        onCreatedBot={(bot) => {
          void loadWorkspace();
          handleSelect({ kind: "dm", botId: bot.id });
        }}
        onCreatedGroup={(group) => {
          void loadWorkspace();
          handleSelect({ kind: "group", groupId: group.id });
        }}
      />

      <GrokOpsModal
        open={opsModal.open}
        initialTab={opsModal.tab}
        peer={peer}
        approvals={approvals}
        onResolveApproval={handleResolveApproval}
        onClose={() => setOpsModal((m) => ({ ...m, open: false }))}
      />

      <BotDetailsDrawer
        open={detailsOpen}
        bot={selectedBot}
        isHero={isSelectedBotPinned}
        peer={peer}
        onClose={() => setDetailsOpen(false)}
        onSetHero={(botId) => handleTogglePin(`dm:${botId}`)}
        onUpdated={() => void loadWorkspace()}
      />
    </div>
  );
}

export function App() {
  return (
    <GrokRpcProvider>
      <WorkspaceShell />
    </GrokRpcProvider>
  );
}
