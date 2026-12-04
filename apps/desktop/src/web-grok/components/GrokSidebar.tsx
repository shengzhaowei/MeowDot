import type { Bot, Group, Routine, SidebarEntry, SidebarGroup } from "@pibot/protocol";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { BlobAvatar } from "./BlobAvatar.tsx";
import {
  BellIcon,
  ChevronRightIcon,
  ClockIcon,
  CopyIcon,
  EditIcon,
  ExternalArrowIcon,
  EyeOffIcon,
  FileListIcon,
  FolderIcon,
  GridPlusIcon,
  MoreHorizontalIcon,
  PinIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  ShieldIcon,
  SparkleIcon,
  SunMoonIcon,
  TrashIcon,
  UsersIcon,
} from "./GrokIcons.tsx";

export type SelectedConversation =
  | { kind: "dm"; botId: string }
  | { kind: "group"; groupId: string }
  | { kind: "routine"; routineId: string };

interface SidebarItem {
  key: string;
  kind: "dm" | "group" | "routine";
  id: string;
  name: string;
  sub: string;
  avatarId: string;
  avatarShape?: string | null;
  avatarColor?: string | null;
  isMain?: boolean;
  unread: boolean;
  pinned: boolean;
  groupId: string | null;
  enabled?: boolean;
}

function describeRoutineShort(routine: Routine): string {
  const trigger = routine.triggers[0]?.config;
  let schedule = "定时触发";
  if (trigger?.kind === "cron") {
    const parts = trigger.expr.trim().split(/\s+/);
    if (parts.length === 5) {
      const [min, hour, dom, mon, dow] = parts;
      if (dom === "*" && mon === "*") {
        const hh = String(hour).padStart(2, "0");
        const mm = String(min).padStart(2, "0");
        if (hour === "*" && min !== "*") schedule = `每小时 :${mm}`;
        else if (dow === "*") schedule = `每日 ${hh}:${mm}`;
        else if (dow === "1-5") schedule = `工作日 ${hh}:${mm}`;
        else schedule = `每周 ${hh}:${mm}`;
      } else {
        schedule = trigger.expr;
      }
    }
  } else if (trigger?.kind === "once") {
    schedule = "单次任务";
  } else if (trigger?.kind === "folder") {
    schedule = "目录监控";
  }
  return `${schedule} · ${routine.enabled ? "已开启" : "已暂停"}`;
}

interface GrokSidebarProps {
  openMobile: boolean;
  onCloseMobile(): void;
  bots: Bot[];
  groups: Group[];
  routines: Routine[];
  sidebarGroups: SidebarGroup[];
  entryByKey: Map<string, SidebarEntry>;
  previews: Record<string, string>;
  unreadKeys: Set<string>;
  pinnedKeys: string[];
  hiddenKeys: Set<string>;
  selected: SelectedConversation | null;
  pendingApprovalCount: number;
  connectionStatus: "connecting" | "ready" | "reconnecting";
  modelSummary: string;
  theme: "light" | "dark";
  onToggleTheme(): void;
  onSelect(target: SelectedConversation): void;
  onTogglePin(key: string): void;
  onToggleUnread(key: string): void;
  onHideItem(key: string): void;
  onRestoreHidden(): void;
  onMoveToGroup(key: string, groupId: string | null): void;
  onCreateGroupForItem(key: string): void;
  onToggleGroupCollapse(groupId: string, collapsed: boolean): void;
  onDeleteSidebarGroup(groupId: string): void;
  onRenameItem(target: SelectedConversation): void;
  onDeleteItem(target: SelectedConversation): void;
  onRunRoutine(id: string): void;
  onToggleRoutine(id: string, enabled: boolean): void;
  onDeleteRoutine(id: string): void;
  onOpenNewModal(tab?: "bot" | "group" | "routine" | "templates"): void;
  onOpenConnectApps(): void;
  onOpenSettings(): void;
  onOpenOps(tab: "approvals" | "routines" | "audit"): void;
  onReconnect(): void;
}

export function GrokSidebar({
  openMobile,
  onCloseMobile,
  bots,
  groups,
  routines,
  sidebarGroups,
  entryByKey,
  previews,
  unreadKeys,
  pinnedKeys,
  hiddenKeys,
  selected,
  pendingApprovalCount,
  connectionStatus,
  modelSummary,
  theme,
  onToggleTheme,
  onSelect,
  onTogglePin,
  onToggleUnread,
  onHideItem,
  onRestoreHidden,
  onMoveToGroup,
  onCreateGroupForItem,
  onToggleGroupCollapse,
  onDeleteSidebarGroup,
  onRenameItem,
  onDeleteItem,
  onRunRoutine,
  onToggleRoutine,
  onDeleteRoutine,
  onOpenNewModal,
  onOpenConnectApps,
  onOpenSettings,
  onOpenOps,
  onReconnect,
}: GrokSidebarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Focus the search field when it appears (replaces the autoFocus prop,
  // which focuses on mount even when the field is not yet shown).
  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);
  const [accountOpen, setAccountOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [menuState, setMenuState] = useState<{
    item: SidebarItem;
    x: number;
    y: number;
  } | null>(null);

  const q = query.trim().toLowerCase();

  const { pinnedItems, groupedSections, ungroupedItems, routineItems } = useMemo(() => {
    const pinnedSet = new Set(pinnedKeys);
    const botById = new Map(bots.map((b) => [b.id, b]));
    const allChat: SidebarItem[] = [];
    const allRoutines: SidebarItem[] = [];

    for (const g of groups) {
      if (g.archivedAt) continue;
      const key = `group:${g.id}`;
      if (!q && hiddenKeys.has(key)) continue;
      if (q && !g.name.toLowerCase().includes(q)) continue;
      allChat.push({
        key,
        kind: "group",
        id: g.id,
        name: g.name,
        sub: previews[key] || `${g.members.length} 个成员 · 多 Bot 协作群`,
        avatarId: g.id,
        unread: unreadKeys.has(key),
        pinned: pinnedSet.has(key),
        groupId: entryByKey.get(key)?.groupId ?? null,
      });
    }

    for (const b of bots) {
      if (b.archivedAt) continue;
      const key = `dm:${b.id}`;
      if (!q && hiddenKeys.has(key)) continue;
      if (
        q &&
        !b.name.toLowerCase().includes(q) &&
        !(b.description || "").toLowerCase().includes(q)
      ) {
        continue;
      }
      allChat.push({
        key,
        kind: "dm",
        id: b.id,
        name: b.name,
        sub: previews[key] || b.description || "随时向我发消息",
        avatarId: b.id,
        avatarShape: b.avatarShape,
        avatarColor: b.avatarColor,
        isMain: b.isMain,
        unread: unreadKeys.has(key),
        pinned: pinnedSet.has(key),
        groupId: entryByKey.get(key)?.groupId ?? null,
      });
    }

    for (const r of routines) {
      const key = `routine:${r.id}`;
      if (q && !r.name.toLowerCase().includes(q) && !r.instructions.toLowerCase().includes(q)) {
        continue;
      }
      const hostBot = botById.get(r.botId);
      allRoutines.push({
        key,
        kind: "routine",
        id: r.id,
        name: r.name,
        sub: describeRoutineShort(r),
        avatarId: hostBot?.id || r.id,
        avatarShape: hostBot?.avatarShape,
        avatarColor: hostBot?.avatarColor,
        isMain: hostBot?.isMain,
        unread: false,
        pinned: pinnedSet.has(key),
        groupId: null,
        enabled: r.enabled,
      });
    }

    const byKey = new Map<string, SidebarItem>();
    for (const item of allChat) byKey.set(item.key, item);
    for (const item of allRoutines) byKey.set(item.key, item);

    const pinned: SidebarItem[] = [];
    if (!q) {
      for (const pk of pinnedKeys) {
        const found = byKey.get(pk);
        if (found) pinned.push(found);
      }
    }
    const pinnedDisplayed = new Set(pinned.map((p) => p.key));

    const validGroupIds = new Set(sidebarGroups.map((g) => g.id));
    const sortedGroups = [...sidebarGroups].sort((a, b) => a.position - b.position);
    const itemsByGroup = new Map<string, SidebarItem[]>();
    const ungrouped: SidebarItem[] = [];

    for (const item of allChat) {
      if (pinnedDisplayed.has(item.key)) continue;
      if (!q && item.groupId && validGroupIds.has(item.groupId)) {
        const bucket = itemsByGroup.get(item.groupId) ?? [];
        bucket.push(item);
        itemsByGroup.set(item.groupId, bucket);
      } else {
        ungrouped.push(item);
      }
    }

    const sections = !q
      ? sortedGroups.map((g) => ({
          group: g,
          items: itemsByGroup.get(g.id) ?? [],
        }))
      : [];

    const nonPinnedRoutines = allRoutines.filter((item) => !pinnedDisplayed.has(item.key));

    return {
      pinnedItems: pinned,
      groupedSections: sections,
      ungroupedItems: ungrouped,
      routineItems: nonPinnedRoutines,
    };
  }, [
    bots,
    groups,
    routines,
    sidebarGroups,
    entryByKey,
    previews,
    unreadKeys,
    pinnedKeys,
    hiddenKeys,
    q,
  ]);

  const openItemMenu = (item: SidebarItem, e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 212;
    const menuHeight =
      item.kind === "routine" ? 236 : Math.min(430, 320 + sidebarGroups.length * 32);
    const x = Math.min(window.innerWidth - menuWidth - 10, Math.max(10, rect.right - 16));
    const y = Math.min(window.innerHeight - menuHeight - 10, Math.max(10, rect.top + 6));
    setMenuState({ item, x, y });
  };

  const isSelectedItem = (item: SidebarItem) => {
    if (item.kind === "dm") return selected?.kind === "dm" && selected.botId === item.id;
    if (item.kind === "group") return selected?.kind === "group" && selected.groupId === item.id;
    return selected?.kind === "routine" && selected.routineId === item.id;
  };

  const selectItem = (item: SidebarItem) => {
    if (item.kind === "dm") onSelect({ kind: "dm", botId: item.id });
    else if (item.kind === "group") onSelect({ kind: "group", groupId: item.id });
    else onSelect({ kind: "routine", routineId: item.id });
    onCloseMobile();
  };

  const renderRow = (item: SidebarItem) => {
    const active = isSelectedItem(item);
    const isMenuTarget = menuState?.item.key === item.key;
    return (
      <div key={item.key} className="gb-row-wrap" data-menu-open={isMenuTarget}>
        <button
          type="button"
          className="gb-row"
          data-active={active}
          onClick={() => selectItem(item)}
          onContextMenu={(e) => openItemMenu(item, e)}
        >
          <div style={{ position: "relative", flexShrink: 0 }}>
            {item.kind === "group" ? (
              <BlobAvatar id={item.avatarId} shapeOverride="ringo" size={48} />
            ) : (
              <BlobAvatar
                id={item.avatarId}
                avatarShape={item.avatarShape}
                avatarColor={item.avatarColor}
                isMain={item.isMain}
                size={48}
              />
            )}
            {item.kind === "routine" && (
              <span
                className="gb-routine-badge"
                data-paused={item.enabled === false}
                title={item.enabled === false ? "定时任务已暂停" : "定时任务运行中"}
              >
                <ClockIcon size={10} />
              </span>
            )}
          </div>
          <div className="gb-row-body">
            <div className="gb-row-title">{item.name}</div>
            <div className="gb-row-sub">{item.sub}</div>
          </div>
          {item.unread && <span className="gb-unread-dot" />}
        </button>
        <button
          type="button"
          className="gb-row-more"
          onClick={(e) => openItemMenu(item, e)}
          onContextMenu={(e) => openItemMenu(item, e)}
          title="更多操作"
        >
          <MoreHorizontalIcon size={16} />
        </button>
      </div>
    );
  };

  return (
    <>
      {openMobile && (
        <button
          type="button"
          aria-label="关闭侧边栏"
          onClick={onCloseMobile}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.3)",
            zIndex: 45,
            border: "none",
            padding: 0,
            margin: 0,
          }}
        />
      )}

      <aside className="gb-sidebar" data-open={openMobile}>
        {/* Top-right Search + New buttons */}
        <div className="gb-sidebar-top">
          <button
            type="button"
            className="gb-icon-circle"
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setQuery("");
            }}
            title="搜索 Bot、群聊或定时任务"
          >
            <SearchIcon size={16} />
          </button>
          <button
            type="button"
            className="gb-icon-circle"
            onClick={() => onOpenNewModal("bot")}
            title="新建 Bot、定时任务或协作群"
          >
            <PlusIcon size={17} />
          </button>
        </div>

        {searchOpen && (
          <div className="gb-search-wrap">
            <input
              ref={searchInputRef}
              className="gb-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索 Bot、群聊或定时任务…"
            />
          </div>
        )}

        {/* Top Pinned 3-Column Grid (ONLY shown for explicitly pinned items) */}
        {pinnedItems.length > 0 && (
          <div className="gb-pin-grid">
            {pinnedItems.map((item) => {
              const active = isSelectedItem(item);
              const isMenuTarget = menuState?.item.key === item.key;
              return (
                <div key={item.key} className="gb-pin-tile-wrap" data-menu-open={isMenuTarget}>
                  <button
                    type="button"
                    className="gb-pin-tile"
                    data-active={active}
                    onClick={() => selectItem(item)}
                    onContextMenu={(e) => openItemMenu(item, e)}
                  >
                    <div style={{ position: "relative" }}>
                      {item.kind === "group" ? (
                        <BlobAvatar
                          id={item.avatarId}
                          shapeOverride="ringo"
                          size={62}
                          interactive
                          showAura
                        />
                      ) : (
                        <BlobAvatar
                          id={item.avatarId}
                          avatarShape={item.avatarShape}
                          avatarColor={item.avatarColor}
                          isMain={item.isMain}
                          size={62}
                          interactive
                          showAura
                        />
                      )}
                      {item.kind === "routine" && (
                        <span className="gb-routine-badge" data-paused={item.enabled === false}>
                          <ClockIcon size={11} />
                        </span>
                      )}
                    </div>
                    <span className="gb-pin-name">{item.name}</span>
                  </button>
                  {item.unread && <span className="gb-pin-unread" />}
                  <button
                    type="button"
                    className="gb-pin-more"
                    onClick={(e) => openItemMenu(item, e)}
                    onContextMenu={(e) => openItemMenu(item, e)}
                    title="更多操作"
                  >
                    <MoreHorizontalIcon size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Scrollable Bot, Folder & Routine List */}
        <div className="gb-list">
          {/* Collapsible Server-Backed Folders */}
          {groupedSections.map(({ group, items }) => (
            <div key={group.id} className="gb-folder-section">
              <div className="gb-folder-header">
                <button
                  type="button"
                  className="gb-folder-toggle"
                  onClick={() => onToggleGroupCollapse(group.id, !group.collapsed)}
                >
                  <ChevronRightIcon
                    size={13}
                    style={{
                      transform: group.collapsed ? "rotate(0deg)" : "rotate(90deg)",
                      transition: "transform 130ms ease",
                    }}
                  />
                  <FolderIcon size={13} />
                  <span className="gb-folder-name">{group.name}</span>
                  <span className="gb-folder-count">{items.length}</span>
                </button>
                <button
                  type="button"
                  className="gb-folder-del"
                  onClick={() => onDeleteSidebarGroup(group.id)}
                  title="解散分组"
                >
                  <TrashIcon size={12} />
                </button>
              </div>
              {!group.collapsed && items.map(renderRow)}
            </div>
          ))}

          {/* Ungrouped DMs & Groups */}
          {ungroupedItems.map(renderRow)}

          {/* First-Class Scheduled Routine Bots Section */}
          {routineItems.length > 0 && (
            <div className="gb-routine-section">
              <div className="gb-section-head">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <ClockIcon size={12} />
                  <span>定时任务</span>
                  <span className="gb-folder-count">{routineItems.length}</span>
                </span>
                <button
                  type="button"
                  className="gb-section-add"
                  onClick={() => onOpenNewModal("routine")}
                  title="新建定时任务"
                >
                  <PlusIcon size={13} />
                </button>
              </div>
              {routineItems.map(renderRow)}
            </div>
          )}

          {ungroupedItems.length === 0 &&
            groupedSections.length === 0 &&
            pinnedItems.length <= 1 &&
            !q && (
              <button
                type="button"
                className="gb-row"
                style={{ opacity: 0.72 }}
                onClick={() => onOpenNewModal("templates")}
              >
                <BlobAvatar id="add-new" shapeOverride="nova" size={48} />
                <div className="gb-row-body">
                  <div className="gb-row-title">添加更多专属 Bot</div>
                  <div className="gb-row-sub">从内置角色模板或自定义创建…</div>
                </div>
              </button>
            )}

          {hiddenKeys.size > 0 && !q && (
            <button
              type="button"
              onClick={onRestoreHidden}
              style={{
                marginTop: 6,
                padding: "6px 10px",
                fontSize: 11.5,
                color: "var(--gb-text-3)",
                textAlign: "center",
                borderRadius: 10,
              }}
            >
              已隐藏 {hiddenKeys.size} 个对话 · 点击恢复显示
            </button>
          )}
        </div>

        {/* Floating Row Action Popover */}
        {menuState && (
          <>
            <button
              type="button"
              aria-label="关闭菜单"
              onClick={() => setMenuState(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenuState(null);
              }}
              style={{
                position: "fixed",
                inset: 0,
                zIndex: 115,
                background: "transparent",
                border: "none",
                padding: 0,
                margin: 0,
              }}
            />
            <div
              className="gb-context-menu"
              style={{ left: menuState.x, top: menuState.y, width: 206 }}
            >
              <button
                type="button"
                className="gb-popover-item"
                onClick={() => {
                  onTogglePin(menuState.item.key);
                  setMenuState(null);
                }}
              >
                <span className="gb-popover-left">
                  <PinIcon size={15} />
                  <span>{menuState.item.pinned ? "取消置顶" : "置顶"}</span>
                </span>
              </button>

              {menuState.item.kind === "routine" ? (
                <>
                  <button
                    type="button"
                    className="gb-popover-item"
                    onClick={() => {
                      const id = menuState.item.id;
                      setMenuState(null);
                      onRunRoutine(id);
                    }}
                  >
                    <span className="gb-popover-left">
                      <SparkleIcon size={15} />
                      <span>立即运行</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    className="gb-popover-item"
                    onClick={() => {
                      const id = menuState.item.id;
                      const nextEnabled = menuState.item.enabled === false;
                      setMenuState(null);
                      onToggleRoutine(id, nextEnabled);
                    }}
                  >
                    <span className="gb-popover-left">
                      <ClockIcon size={15} />
                      <span>{menuState.item.enabled === false ? "开启定时" : "暂停定时"}</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    className="gb-popover-item"
                    onClick={() => {
                      const targetPath = `/routine/${encodeURIComponent(menuState.item.id)}`;
                      window.open(
                        `${window.location.origin}${targetPath}`,
                        "_blank",
                        "noopener,noreferrer",
                      );
                      setMenuState(null);
                    }}
                  >
                    <span className="gb-popover-left">
                      <ExternalArrowIcon size={15} />
                      <span>新窗口</span>
                    </span>
                  </button>

                  <div className="gb-popover-divider" />

                  <button
                    type="button"
                    className="gb-popover-item gb-context-danger"
                    onClick={() => {
                      const id = menuState.item.id;
                      setMenuState(null);
                      onDeleteRoutine(id);
                    }}
                  >
                    <span className="gb-popover-left">
                      <TrashIcon size={15} />
                      <span>删除定时任务</span>
                    </span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="gb-popover-item"
                    onClick={() => {
                      onToggleUnread(menuState.item.key);
                      setMenuState(null);
                    }}
                  >
                    <span className="gb-popover-left">
                      <BellIcon size={15} />
                      <span>{menuState.item.unread ? "标为已读" : "标为未读"}</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    className="gb-popover-item"
                    onClick={() => {
                      const targetPath =
                        menuState.item.kind === "dm"
                          ? `/bot/${encodeURIComponent(menuState.item.id)}`
                          : `/group/${encodeURIComponent(menuState.item.id)}`;
                      window.open(
                        `${window.location.origin}${targetPath}`,
                        "_blank",
                        "noopener,noreferrer",
                      );
                      setMenuState(null);
                    }}
                  >
                    <span className="gb-popover-left">
                      <ExternalArrowIcon size={15} />
                      <span>新窗口</span>
                    </span>
                  </button>

                  <div className="gb-popover-divider" />

                  {sidebarGroups
                    .filter((g) => g.id !== menuState.item.groupId)
                    .slice(0, 4)
                    .map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        className="gb-popover-item"
                        onClick={() => {
                          onMoveToGroup(menuState.item.key, g.id);
                          setMenuState(null);
                        }}
                      >
                        <span className="gb-popover-left">
                          <FolderIcon size={15} />
                          <span
                            style={{
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            移至「{g.name}」
                          </span>
                        </span>
                      </button>
                    ))}

                  {menuState.item.groupId && (
                    <button
                      type="button"
                      className="gb-popover-item"
                      onClick={() => {
                        onMoveToGroup(menuState.item.key, null);
                        setMenuState(null);
                      }}
                    >
                      <span className="gb-popover-left">
                        <FolderIcon size={15} />
                        <span>移出分组</span>
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="gb-popover-item"
                    onClick={() => {
                      const key = menuState.item.key;
                      setMenuState(null);
                      onCreateGroupForItem(key);
                    }}
                  >
                    <span className="gb-popover-left">
                      <FolderIcon size={15} />
                      <span>移至新分组…</span>
                    </span>
                  </button>

                  <div className="gb-popover-divider" />

                  {menuState.item.kind === "dm" && (
                    <button
                      type="button"
                      className="gb-popover-item"
                      onClick={() => {
                        onRenameItem({ kind: "dm", botId: menuState.item.id });
                        setMenuState(null);
                      }}
                    >
                      <span className="gb-popover-left">
                        <EditIcon size={15} />
                        <span>重命名 / 换造型</span>
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="gb-popover-item"
                    onClick={() => {
                      void navigator.clipboard?.writeText(menuState.item.id);
                      setCopiedId(menuState.item.id);
                      setTimeout(() => setCopiedId(null), 1500);
                      setMenuState(null);
                    }}
                  >
                    <span className="gb-popover-left">
                      <CopyIcon size={15} />
                      <span>{copiedId === menuState.item.id ? "已复制 ID" : "复制对话 ID"}</span>
                    </span>
                  </button>

                  <div className="gb-popover-divider" />

                  <button
                    type="button"
                    className="gb-popover-item"
                    onClick={() => {
                      onHideItem(menuState.item.key);
                      setMenuState(null);
                    }}
                  >
                    <span className="gb-popover-left">
                      <EyeOffIcon size={15} />
                      <span>从侧边栏隐藏</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    className="gb-popover-item gb-context-danger"
                    disabled={Boolean(menuState.item.isMain)}
                    style={
                      menuState.item.isMain ? { opacity: 0.4, cursor: "not-allowed" } : undefined
                    }
                    title={menuState.item.isMain ? "主 Bot 不可删除" : "删除该对话"}
                    onClick={() => {
                      if (menuState.item.isMain) return;
                      const target: SelectedConversation =
                        menuState.item.kind === "dm"
                          ? { kind: "dm", botId: menuState.item.id }
                          : { kind: "group", groupId: menuState.item.id };
                      setMenuState(null);
                      onDeleteItem(target);
                    }}
                  >
                    <span className="gb-popover-left">
                      <TrashIcon size={15} />
                      <span>删除</span>
                    </span>
                  </button>
                </>
              )}
            </div>
          </>
        )}

        {/* Sticky Footer: Left Account Menu Trigger + Right Connect Apps Grid-Plus */}
        <div className="gb-sidebar-footer">
          <button type="button" className="gb-user-btn" onClick={() => setAccountOpen((v) => !v)}>
            <span className="gb-user-avatar">M</span>
            <span className="gb-user-name">Local Workspace</span>
          </button>

          <button
            type="button"
            className="gb-apps-trigger"
            onClick={() => {
              setAccountOpen(false);
              onOpenConnectApps();
            }}
            title="连接应用 · 插件与技能"
          >
            <GridPlusIcon size={18} />
          </button>

          {/* Bottom-Left Account Popover */}
          {accountOpen && (
            <>
              <button
                type="button"
                aria-label="关闭账号菜单"
                onClick={() => setAccountOpen(false)}
                style={{
                  position: "fixed",
                  inset: 0,
                  zIndex: 55,
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  margin: 0,
                }}
              />
              <div className="gb-popover">
                <div className="gb-popover-item" style={{ cursor: "default", opacity: 0.85 }}>
                  <span className="gb-popover-left">
                    <SparkleIcon size={15} />
                    <span>{connectionStatus === "ready" ? "meowDot Brain" : "连接中…"}</span>
                  </span>
                  <span className="gb-badge">{modelSummary}</span>
                </div>

                <button
                  type="button"
                  className="gb-popover-item"
                  onClick={() => {
                    setAccountOpen(false);
                    onOpenOps("approvals");
                  }}
                >
                  <span className="gb-popover-left">
                    <ShieldIcon size={15} />
                    <span>待办审批</span>
                  </span>
                  {pendingApprovalCount > 0 && (
                    <span className="gb-badge gb-badge-warn">{pendingApprovalCount}</span>
                  )}
                </button>

                <button
                  type="button"
                  className="gb-popover-item"
                  onClick={() => {
                    setAccountOpen(false);
                    onOpenOps("routines");
                  }}
                >
                  <span className="gb-popover-left">
                    <ClockIcon size={15} />
                    <span>定时任务</span>
                  </span>
                  {routines.length > 0 && <span className="gb-badge">{routines.length}</span>}
                </button>

                <button
                  type="button"
                  className="gb-popover-item"
                  onClick={() => {
                    setAccountOpen(false);
                    onOpenOps("audit");
                  }}
                >
                  <span className="gb-popover-left">
                    <FileListIcon size={15} />
                    <span>操作记录</span>
                  </span>
                </button>

                <button
                  type="button"
                  className="gb-popover-item"
                  onClick={() => {
                    setAccountOpen(false);
                    onOpenNewModal("routine");
                  }}
                >
                  <span className="gb-popover-left">
                    <PlusIcon size={15} />
                    <span>新建定时任务</span>
                  </span>
                </button>

                <button
                  type="button"
                  className="gb-popover-item"
                  onClick={() => {
                    setAccountOpen(false);
                    onOpenNewModal("group");
                  }}
                >
                  <span className="gb-popover-left">
                    <UsersIcon size={15} />
                    <span>新建协作群聊</span>
                  </span>
                </button>

                <div className="gb-popover-divider" />

                <button
                  type="button"
                  className="gb-popover-item"
                  onClick={() => {
                    onToggleTheme();
                  }}
                >
                  <span className="gb-popover-left">
                    <SunMoonIcon size={15} />
                    <span>外观主题</span>
                  </span>
                  <span className="gb-badge">{theme === "light" ? "浅色" : "深色"}</span>
                </button>

                <button
                  type="button"
                  className="gb-popover-item"
                  onClick={() => {
                    setAccountOpen(false);
                    onOpenSettings();
                  }}
                >
                  <span className="gb-popover-left">
                    <SettingsIcon size={15} />
                    <span>设置</span>
                  </span>
                </button>

                <div className="gb-popover-divider" />

                <button
                  type="button"
                  className="gb-popover-item"
                  onClick={() => {
                    setAccountOpen(false);
                    onReconnect();
                  }}
                >
                  <span className="gb-popover-left">
                    <RefreshIcon size={15} />
                    <span>重连本地服务</span>
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </aside>
    </>
  );
}
