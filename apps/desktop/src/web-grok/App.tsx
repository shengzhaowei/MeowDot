import type { Approval, Bot, Group, Routine, SidebarEntry, SidebarGroup } from "@pibot/protocol";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GrokChatStage } from "./components/GrokChatStage.tsx";
import { GrokSidebar, type SelectedConversation } from "./components/GrokSidebar.tsx";
import { GrokRpcProvider, useGrokRpc } from "./rpc-client.tsx";

const BotAdvancedDrawer = lazy(() =>
  import("./components/BotAdvancedDrawer.tsx").then((m) => ({ default: m.BotAdvancedDrawer })),
);
const ConnectAppsModal = lazy(() =>
  import("./components/ConnectAppsModal.tsx").then((m) => ({ default: m.ConnectAppsModal })),
);
const GrokSettingsModal = lazy(() =>
  import("./components/GrokModals.tsx").then((m) => ({ default: m.GrokSettingsModal })),
);
const NewBotGroupModal = lazy(() =>
  import("./components/GrokModals.tsx").then((m) => ({ default: m.NewBotGroupModal })),
);
const GrokOpsModal = lazy(() =>
  import("./components/GrokModals.tsx").then((m) => ({ default: m.GrokOpsModal })),
);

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

function parseConversationFromUrl(
  pathname = window.location.pathname,
): SelectedConversation | null {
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
  const routineMatch = /^\/routine\/([^/?#]+)\/?$/.exec(pathname);
  if (routineMatch?.[1]) {
    try {
      return { kind: "routine", routineId: decodeURIComponent(routineMatch[1]) };
    } catch {
      return null;
    }
  }
  return null;
}

function conversationToPath(target: SelectedConversation): string {
  if (target.kind === "dm") return `/bot/${encodeURIComponent(target.botId)}`;
  if (target.kind === "group") return `/group/${encodeURIComponent(target.groupId)}`;
  return `/routine/${encodeURIComponent(target.routineId)}`;
}

const SIDEBAR_KEY_RE = /^(dm|group):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function WorkspaceShell() {
  const { peer, status, reconnect } = useGrokRpc();
  const [theme, setTheme] = useState<"light" | "dark">(readInitialTheme);
  // Routine pins live locally because SidebarKeySchema only accepts dm:<uuid> and group:<uuid>.
  const [pinnedRoutineKeys, setPinnedRoutineKeys] = useState<string[]>(() =>
    readStringArray("meowdot-pinned-routines"),
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [bots, setBots] = useState<Bot[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [sidebarEntries, setSidebarEntries] = useState<SidebarEntry[]>([]);
  const [sidebarGroups, setSidebarGroups] = useState<SidebarGroup[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [modelSummary, setModelSummary] = useState("未配置模型");
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [liveUnreadKeys, setLiveUnreadKeys] = useState<Set<string>>(() => new Set());

  const [selected, setSelected] = useState<SelectedConversation | null>(() =>
    parseConversationFromUrl(),
  );
  const [draftId, setDraftId] = useState<string | undefined>(undefined);
  const [activeTopicId, setActiveTopicId] = useState<string | undefined>(undefined);

  // Modals & drawers
  const [connectAppsOpen, setConnectAppsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newModal, setNewModal] = useState<{
    open: boolean;
    tab: "bot" | "group" | "routine" | "templates";
  }>({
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
  const legacyMigratedRef = useRef(false);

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
      localStorage.setItem("meowdot-pinned-routines", JSON.stringify(pinnedRoutineKeys));
    } catch {
      // ignore
    }
  }, [pinnedRoutineKeys]);

  const entryByKey = useMemo(
    () => new Map(sidebarEntries.map((e) => [e.conversationKey, e])),
    [sidebarEntries],
  );

  const pinnedKeys = useMemo(() => {
    const serverPinned = sidebarEntries
      .filter((e) => e.pinnedAt !== null && e.hiddenAt === null)
      .sort((a, b) => (a.pinnedAt || "").localeCompare(b.pinnedAt || ""))
      .map((e) => e.conversationKey);
    return [...serverPinned, ...pinnedRoutineKeys];
  }, [sidebarEntries, pinnedRoutineKeys]);

  const hiddenKeys = useMemo(
    () => new Set(sidebarEntries.filter((e) => e.hiddenAt !== null).map((e) => e.conversationKey)),
    [sidebarEntries],
  );

  const unreadKeys = useMemo(() => {
    const merged = new Set(liveUnreadKeys);
    for (const e of sidebarEntries) {
      if (e.unread) merged.add(e.conversationKey);
    }
    return merged;
  }, [sidebarEntries, liveUnreadKeys]);

  const refreshSidebar = useCallback(async () => {
    if (!peer) return;
    const res = await peer
      .call("sidebar.list", { includeHidden: true, limit: 200 })
      .catch(() => null);
    if (res) {
      setSidebarEntries(res.entries);
      setSidebarGroups(res.groups);
    }
  }, [peer]);

  const refreshBots = useCallback(async () => {
    if (!peer) return;
    const botList = await peer.call("bots.list", { limit: 200 }).catch(() => null);
    if (botList) setBots(botList.filter((b) => !b.archivedAt));
  }, [peer]);

  const refreshGroups = useCallback(async () => {
    if (!peer) return;
    const groupList = await peer.call("groups.list", { limit: 100 }).catch(() => null);
    if (groupList) setGroups(groupList.filter((g) => !g.archivedAt));
  }, [peer]);

  const refreshRoutines = useCallback(async () => {
    if (!peer) return;
    const list = await peer.call("routines.list", { limit: 100 }).catch(() => null);
    if (list) setRoutines(list);
  }, [peer]);

  const loadWorkspace = useCallback(async () => {
    if (!peer) return;
    const [botList, groupList, routineList, sidebarRes, approvalList, configuredModels] =
      await Promise.all([
        peer.call("bots.list", { limit: 200 }).catch(() => []),
        peer.call("groups.list", { limit: 100 }).catch(() => []),
        peer.call("routines.list", { limit: 100 }).catch(() => []),
        peer.call("sidebar.list", { includeHidden: true, limit: 200 }).catch(() => null),
        peer.call("approvals.pending", { limit: 100 }).catch(() => []),
        peer.call("models.list", { availableOnly: true }).catch(() => []),
      ]);
    const activeBots = botList.filter((b) => !b.archivedAt);
    const activeGroups = groupList.filter((g) => !g.archivedAt);
    setBots(activeBots);
    setGroups(activeGroups);
    setRoutines(routineList);
    if (sidebarRes) {
      setSidebarEntries(sidebarRes.entries);
      setSidebarGroups(sidebarRes.groups);

      // Migrate legacy localStorage pins once if the server has no pinned entries yet.
      if (!legacyMigratedRef.current) {
        legacyMigratedRef.current = true;
        const hasServerPins = sidebarRes.entries.some((e) => e.pinnedAt !== null);
        const legacyPins = readStringArray("meowdot-pinned-keys").filter((k) =>
          SIDEBAR_KEY_RE.test(k),
        );
        if (!hasServerPins && legacyPins.length > 0) {
          void Promise.all(
            legacyPins.map((conversationKey, idx) =>
              peer
                .call("sidebar.update", {
                  conversationKey,
                  pinnedAt: new Date(Date.now() + idx * 10).toISOString(),
                })
                .catch(() => undefined),
            ),
          ).then(() => {
            try {
              localStorage.removeItem("meowdot-pinned-keys");
            } catch {
              // ignore
            }
            void refreshSidebar();
          });
        }
      }
    }
    setApprovals(approvalList);
    setModelSummary(
      configuredModels.length > 0 ? `${configuredModels.length} 模型已配置` : "未配置模型",
    );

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
        } else if (
          candidate.kind === "routine" &&
          routineList.some((r) => r.id === candidate.routineId)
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
  }, [peer, refreshSidebar]);

  useEffect(() => {
    if (!peer) return;
    void loadWorkspace();

    const offs = [
      peer.on("bots.changed", () => void refreshBots()),
      peer.on("groups.changed", () => void refreshGroups()),
      peer.on("sidebar.changed", () => void refreshSidebar()),
      peer.on("routines.changed", () => void refreshRoutines()),
      peer.on("routine.run", () => void refreshRoutines()),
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
        const key = `dm:${evt.botId}`;
        const preview = evt.message.content
          .replace(/```[\s\S]*?```/g, "[结构化结果]")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 60);
        if (preview) {
          setPreviews((prev) => ({ ...prev, [key]: preview }));
        }
        const cur = selectedRef.current;
        const curKey = cur
          ? cur.kind === "dm"
            ? `dm:${cur.botId}`
            : cur.kind === "group"
              ? `group:${cur.groupId}`
              : `routine:${cur.routineId}`
          : "";
        if (key !== curKey && evt.message.role === "assistant") {
          setLiveUnreadKeys((prev) => new Set(prev).add(key));
        }
      }),
    ];

    return () => {
      for (const off of offs) off();
    };
  }, [peer, loadWorkspace, refreshBots, refreshGroups, refreshSidebar, refreshRoutines]);

  const handleSelect = useCallback(
    (target: SelectedConversation) => {
      setSelected(target);
      setDraftId(undefined);
      setActiveTopicId(undefined);
      const nextPath = conversationToPath(target);
      if (window.location.pathname !== nextPath) {
        window.history.pushState(null, "", nextPath);
      }
      if (target.kind === "dm" || target.kind === "group") {
        const key = target.kind === "dm" ? `dm:${target.botId}` : `group:${target.groupId}`;
        setLiveUnreadKeys((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        if (peer && SIDEBAR_KEY_RE.test(key) && entryByKey.get(key)?.unread) {
          void peer.call("sidebar.read", { conversationKey: key }).catch(() => undefined);
        }
      }
    },
    [peer, entryByKey],
  );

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
      } else if (parsed.kind === "routine" && routines.some((r) => r.id === parsed.routineId)) {
        setSelected(parsed);
        setDraftId(undefined);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [bots, groups, routines]);

  useEffect(() => {
    if (!selected) {
      document.title = "meowDot";
      return;
    }
    const label =
      selected.kind === "dm"
        ? bots.find((b) => b.id === selected.botId)?.name
        : selected.kind === "group"
          ? groups.find((g) => g.id === selected.groupId)?.name
          : routines.find((r) => r.id === selected.routineId)?.name;
    document.title = label && label !== "meowDot" ? `${label} · meowDot` : "meowDot";
  }, [selected, bots, groups, routines]);

  const handleTogglePin = useCallback(
    (key: string) => {
      if (key.startsWith("routine:")) {
        setPinnedRoutineKeys((prev) =>
          prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
        );
        return;
      }
      if (!peer || !SIDEBAR_KEY_RE.test(key)) return;
      const isPinned = Boolean(entryByKey.get(key)?.pinnedAt);
      void peer
        .call("sidebar.update", {
          conversationKey: key,
          pinnedAt: isPinned ? null : new Date().toISOString(),
        })
        .then(() => refreshSidebar())
        .catch(() => undefined);
    },
    [peer, entryByKey, refreshSidebar],
  );

  const handleToggleUnread = useCallback(
    (key: string) => {
      const currentlyUnread = unreadKeys.has(key);
      setLiveUnreadKeys((prev) => {
        const next = new Set(prev);
        if (currentlyUnread) next.delete(key);
        else next.add(key);
        return next;
      });
      if (peer && SIDEBAR_KEY_RE.test(key)) {
        void peer
          .call("sidebar.update", { conversationKey: key, unread: !currentlyUnread })
          .then(() => refreshSidebar())
          .catch(() => undefined);
      }
    },
    [peer, unreadKeys, refreshSidebar],
  );

  const handleHideItem = useCallback(
    (key: string) => {
      if (!peer || !SIDEBAR_KEY_RE.test(key)) return;
      void peer
        .call("sidebar.update", {
          conversationKey: key,
          pinnedAt: null,
          hiddenAt: new Date().toISOString(),
        })
        .then(() => refreshSidebar())
        .catch(() => undefined);
    },
    [peer, refreshSidebar],
  );

  const handleRestoreHidden = useCallback(() => {
    if (!peer) return;
    const keys = [...hiddenKeys].filter((k) => SIDEBAR_KEY_RE.test(k));
    if (keys.length === 0) return;
    void Promise.all(
      keys.map((conversationKey) =>
        peer.call("sidebar.update", { conversationKey, hiddenAt: null }).catch(() => undefined),
      ),
    ).then(() => refreshSidebar());
  }, [peer, hiddenKeys, refreshSidebar]);

  const handleMoveToGroup = useCallback(
    (key: string, groupId: string | null) => {
      if (!peer || !SIDEBAR_KEY_RE.test(key)) return;
      void peer
        .call("sidebar.update", { conversationKey: key, groupId })
        .then(() => refreshSidebar())
        .catch((err) => window.alert(err instanceof Error ? err.message : "移动分组失败"));
    },
    [peer, refreshSidebar],
  );

  const handleCreateGroupForItem = useCallback(
    (key: string) => {
      if (!peer || !SIDEBAR_KEY_RE.test(key)) return;
      const name = window.prompt("输入新分组名称（例如：工作、研发、日常）")?.trim();
      if (!name) return;
      void peer
        .call("sidebar.groups.create", { name })
        .then((created) =>
          peer.call("sidebar.update", { conversationKey: key, groupId: created.id }),
        )
        .then(() => refreshSidebar())
        .catch((err) => window.alert(err instanceof Error ? err.message : "创建分组失败"));
    },
    [peer, refreshSidebar],
  );

  const handleToggleGroupCollapse = useCallback(
    (groupId: string, collapsed: boolean) => {
      if (!peer) return;
      setSidebarGroups((prev) => prev.map((g) => (g.id === groupId ? { ...g, collapsed } : g)));
      void peer
        .call("sidebar.groups.update", { id: groupId, collapsed })
        .catch(() => void refreshSidebar());
    },
    [peer, refreshSidebar],
  );

  const handleDeleteSidebarGroup = useCallback(
    (groupId: string) => {
      if (!peer) return;
      const target = sidebarGroups.find((g) => g.id === groupId);
      if (!window.confirm(`确认解散分组「${target?.name || "该分组"}」？组内对话将保留。`)) {
        return;
      }
      void peer
        .call("sidebar.groups.remove", { id: groupId })
        .then(() => refreshSidebar())
        .catch((err) => window.alert(err instanceof Error ? err.message : "解散分组失败"));
    },
    [peer, sidebarGroups, refreshSidebar],
  );

  const handleRenameItem = useCallback(
    (target: SelectedConversation) => {
      handleSelect(target);
      if (target.kind === "dm") setDetailsOpen(true);
    },
    [handleSelect],
  );

  const handleDeleteItem = useCallback(
    async (target: SelectedConversation) => {
      if (!peer || target.kind === "routine") return;
      const label =
        target.kind === "dm"
          ? bots.find((b) => b.id === target.botId)?.name || "该 Bot"
          : groups.find((g) => g.id === target.groupId)?.name || "该群聊";
      if (!window.confirm(`确认删除「${label}」？`)) return;
      try {
        if (target.kind === "dm") {
          await peer.call("bots.archive", { botId: target.botId });
        } else {
          await peer.call("groups.archive", { groupId: target.groupId });
        }
        await loadWorkspace();
      } catch (err) {
        window.alert(err instanceof Error ? err.message : "删除失败");
      }
    },
    [peer, bots, groups, loadWorkspace],
  );

  const handleRunRoutine = useCallback(
    async (id: string) => {
      if (!peer) return;
      try {
        await peer.call("routines.runNow", { id });
        handleSelect({ kind: "routine", routineId: id });
        void refreshRoutines();
      } catch (err) {
        window.alert(err instanceof Error ? err.message : "触发定时任务失败");
      }
    },
    [peer, handleSelect, refreshRoutines],
  );

  const handleToggleRoutine = useCallback(
    async (id: string, enabled: boolean) => {
      if (!peer) return;
      try {
        const updated = await peer.call("routines.setEnabled", { id, enabled });
        setRoutines((prev) => prev.map((r) => (r.id === id ? updated : r)));
      } catch (err) {
        window.alert(err instanceof Error ? err.message : "更新定时任务状态失败");
      }
    },
    [peer],
  );

  const handleDeleteRoutine = useCallback(
    async (id: string) => {
      if (!peer) return;
      const target = routines.find((r) => r.id === id);
      if (!window.confirm(`确认删除定时任务「${target?.name || "该任务"}」？`)) return;
      try {
        await peer.call("routines.delete", { id });
        setPinnedRoutineKeys((prev) => prev.filter((k) => k !== `routine:${id}`));
        await loadWorkspace();
      } catch (err) {
        window.alert(err instanceof Error ? err.message : "删除定时任务失败");
      }
    },
    [peer, routines, loadWorkspace],
  );

  const handleResolveApproval = useCallback(
    async (id: string, decision: "allow" | "deny", remember: boolean, editedContent?: string) => {
      if (!peer) return;
      const target = approvals.find((a) => a.id === id);
      try {
        if (target?.draft) {
          await peer.call("drafts.resolve", {
            approvalId: id,
            action: decision === "allow" ? "send" : "discard",
            ...(decision === "allow" && editedContent !== undefined
              ? { content: editedContent }
              : {}),
            ...(decision === "allow" && remember && target.draft.canRememberTool
              ? { rememberTool: true }
              : {}),
          });
        } else {
          await peer.call("approvals.resolve", { id, decision, remember });
        }
        setApprovals((prev) => prev.filter((a) => a.id !== id));
      } catch (err) {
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
    () => (selected?.kind === "dm" ? (bots.find((b) => b.id === selected.botId) ?? null) : null),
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
        routines={routines}
        sidebarGroups={sidebarGroups}
        entryByKey={entryByKey}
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
        onMoveToGroup={handleMoveToGroup}
        onCreateGroupForItem={handleCreateGroupForItem}
        onToggleGroupCollapse={handleToggleGroupCollapse}
        onDeleteSidebarGroup={handleDeleteSidebarGroup}
        onRenameItem={handleRenameItem}
        onDeleteItem={(target) => void handleDeleteItem(target)}
        onRunRoutine={(id) => void handleRunRoutine(id)}
        onToggleRoutine={(id, enabled) => void handleToggleRoutine(id, enabled)}
        onDeleteRoutine={(id) => void handleDeleteRoutine(id)}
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
        routines={routines}
        approvals={approvals}
        draftId={draftId}
        topicId={activeTopicId}
        onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
        onOpenBotDetails={() => {
          if (selected?.kind === "dm") setDetailsOpen(true);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenConnectApps={() => setConnectAppsOpen(true)}
        onOpenApprovals={() => setOpsModal({ open: true, tab: "approvals" })}
        onNewTopic={() => {
          setActiveTopicId(undefined);
          setDraftId(crypto.randomUUID());
        }}
        onResolveApproval={handleResolveApproval}
        onRunRoutine={handleRunRoutine}
        onToggleRoutine={handleToggleRoutine}
        onPreviewUpdate={handlePreviewUpdate}
      />

      {connectAppsOpen && (
        <Suspense fallback={null}>
          <ConnectAppsModal
            open={connectAppsOpen}
            peer={peer}
            onClose={() => setConnectAppsOpen(false)}
            onOpenBotTemplates={() => setNewModal({ open: true, tab: "templates" })}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <GrokSettingsModal
            open={settingsOpen}
            peer={peer}
            theme={theme}
            onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            onClose={() => setSettingsOpen(false)}
            onChanged={() => void loadWorkspace()}
          />
        </Suspense>
      )}

      {newModal.open && (
        <Suspense fallback={null}>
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
            onCreatedRoutine={(routine) => {
              void loadWorkspace();
              handleSelect({ kind: "routine", routineId: routine.id });
            }}
          />
        </Suspense>
      )}

      {opsModal.open && (
        <Suspense fallback={null}>
          <GrokOpsModal
            open={opsModal.open}
            initialTab={opsModal.tab}
            peer={peer}
            approvals={approvals}
            routines={routines}
            onResolveApproval={handleResolveApproval}
            onRunRoutine={handleRunRoutine}
            onToggleRoutine={handleToggleRoutine}
            onDeleteRoutine={handleDeleteRoutine}
            onOpenRoutine={(routineId) => {
              setOpsModal((m) => ({ ...m, open: false }));
              handleSelect({ kind: "routine", routineId });
            }}
            onNewRoutine={() => {
              setOpsModal((m) => ({ ...m, open: false }));
              setNewModal({ open: true, tab: "routine" });
            }}
            onClose={() => setOpsModal((m) => ({ ...m, open: false }))}
          />
        </Suspense>
      )}

      {detailsOpen && (
        <Suspense fallback={null}>
          <BotAdvancedDrawer
            open={detailsOpen}
            bot={selectedBot}
            activeTopicId={activeTopicId}
            isHero={isSelectedBotPinned}
            peer={peer}
            onClose={() => setDetailsOpen(false)}
            onSetHero={(botId) => handleTogglePin(`dm:${botId}`)}
            onSelectTopic={(topicId) => {
              setDraftId(undefined);
              setActiveTopicId(topicId);
            }}
            onUpdated={() => void loadWorkspace()}
          />
        </Suspense>
      )}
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
