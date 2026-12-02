import type { Bot, Group } from "@pibot/protocol";
import { type MouseEvent, useMemo, useState } from "react";
import { BlobAvatar } from "./BlobAvatar.tsx";
import {
  BellIcon,
  ClockIcon,
  CopyIcon,
  EditIcon,
  ExternalArrowIcon,
  EyeOffIcon,
  FileListIcon,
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
  | { kind: "group"; groupId: string };

interface SidebarItem {
  key: string;
  kind: "dm" | "group";
  id: string;
  name: string;
  sub: string;
  avatarShape?: string | null;
  avatarColor?: string | null;
  isMain?: boolean;
  unread: boolean;
  pinned: boolean;
}

interface GrokSidebarProps {
  openMobile: boolean;
  onCloseMobile(): void;
  bots: Bot[];
  groups: Group[];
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
  onRenameItem(target: SelectedConversation): void;
  onDeleteItem(target: SelectedConversation): void;
  onOpenNewModal(tab?: "bot" | "group" | "templates"): void;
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
  onRenameItem,
  onDeleteItem,
  onOpenNewModal,
  onOpenConnectApps,
  onOpenSettings,
  onOpenOps,
  onReconnect,
}: GrokSidebarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [accountOpen, setAccountOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [menuState, setMenuState] = useState<{
    item: SidebarItem;
    x: number;
    y: number;
  } | null>(null);

  const q = query.trim().toLowerCase();

  const { pinnedItems, regularItems } = useMemo(() => {
    const pinnedSet = new Set(pinnedKeys);
    const all: SidebarItem[] = [];

    for (const g of groups) {
      if (g.archivedAt) continue;
      const key = `group:${g.id}`;
      if (!q && hiddenKeys.has(key)) continue;
      if (q && !g.name.toLowerCase().includes(q)) continue;
      all.push({
        key,
        kind: "group",
        id: g.id,
        name: g.name,
        sub: previews[key] || `${g.members.length} 个成员 · 多 Bot 协作群`,
        unread: unreadKeys.has(key),
        pinned: pinnedSet.has(key),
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
      all.push({
        key,
        kind: "dm",
        id: b.id,
        name: b.name,
        sub: previews[key] || b.description || "随时向我发消息",
        avatarShape: b.avatarShape,
        avatarColor: b.avatarColor,
        isMain: b.isMain,
        unread: unreadKeys.has(key),
        pinned: pinnedSet.has(key),
      });
    }

    const byKey = new Map(all.map((item) => [item.key, item]));
    const pinned: SidebarItem[] = [];
    if (!q) {
      for (const pk of pinnedKeys) {
        const found = byKey.get(pk);
        if (found) pinned.push(found);
      }
    }
    const pinnedDisplayed = new Set(pinned.map((p) => p.key));
    const regular = all.filter((item) => !pinnedDisplayed.has(item.key));

    return { pinnedItems: pinned, regularItems: regular };
  }, [bots, groups, previews, unreadKeys, pinnedKeys, hiddenKeys, q]);

  const openItemMenu = (item: SidebarItem, e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 204;
    const menuHeight = 292;
    const x = Math.min(window.innerWidth - menuWidth - 10, Math.max(10, rect.right - 16));
    const y = Math.min(window.innerHeight - menuHeight - 10, Math.max(10, rect.top + 6));
    setMenuState({ item, x, y });
  };

  const isSelectedItem = (item: SidebarItem) =>
    item.kind === "dm"
      ? selected?.kind === "dm" && selected.botId === item.id
      : selected?.kind === "group" && selected.groupId === item.id;

  const selectItem = (item: SidebarItem) => {
    onSelect(
      item.kind === "dm" ? { kind: "dm", botId: item.id } : { kind: "group", groupId: item.id },
    );
    onCloseMobile();
  };

  return (
    <>
      {openMobile && (
        <div
          onClick={onCloseMobile}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.3)",
            zIndex: 45,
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
            title="搜索 Bot 或群聊"
          >
            <SearchIcon size={16} />
          </button>
          <button
            type="button"
            className="gb-icon-circle"
            onClick={() => onOpenNewModal("bot")}
            title="新建 Bot 或协作群"
          >
            <PlusIcon size={17} />
          </button>
        </div>

        {searchOpen && (
          <div className="gb-search-wrap">
            <input
              autoFocus
              className="gb-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索 Bot 或群聊…"
            />
          </div>
        )}

        {/* Top Pinned 3-Column Grid (ONLY shown for explicitly pinned items!) */}
        {pinnedItems.length > 0 && (
          <div className="gb-pin-grid">
            {pinnedItems.map((item) => {
              const active = isSelectedItem(item);
              const isMenuTarget = menuState?.item.key === item.key;
              return (
                <div
                  key={item.key}
                  className="gb-pin-tile-wrap"
                  data-menu-open={isMenuTarget}
                  onContextMenu={(e) => openItemMenu(item, e)}
                >
                  <button
                    type="button"
                    className="gb-pin-tile"
                    data-active={active}
                    onClick={() => selectItem(item)}
                  >
                    {item.kind === "dm" ? (
                      <BlobAvatar
                        id={item.id}
                        avatarShape={item.avatarShape}
                        avatarColor={item.avatarColor}
                        isMain={item.isMain}
                        size={62}
                        interactive
                        showAura
                      />
                    ) : (
                      <BlobAvatar id={item.id} shapeOverride="ringo" size={62} interactive showAura />
                    )}
                    <span className="gb-pin-name">{item.name}</span>
                  </button>
                  {item.unread && <span className="gb-pin-unread" />}
                  <button
                    type="button"
                    className="gb-pin-more"
                    onClick={(e) => openItemMenu(item, e)}
                    title="更多操作"
                  >
                    <MoreHorizontalIcon size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Scrollable Bot & Group Conversation List */}
        <div className="gb-list">
          {regularItems.map((item) => {
            const active = isSelectedItem(item);
            const isMenuTarget = menuState?.item.key === item.key;
            return (
              <div
                key={item.key}
                className="gb-row-wrap"
                data-menu-open={isMenuTarget}
                onContextMenu={(e) => openItemMenu(item, e)}
              >
                <button
                  type="button"
                  className="gb-row"
                  data-active={active}
                  onClick={() => selectItem(item)}
                >
                  {item.kind === "dm" ? (
                    <BlobAvatar
                      id={item.id}
                      avatarShape={item.avatarShape}
                      avatarColor={item.avatarColor}
                      isMain={item.isMain}
                      size={48}
                    />
                  ) : (
                    <BlobAvatar id={item.id} shapeOverride="ringo" size={48} />
                  )}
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
                  title="更多操作（置顶 / 重命名 / 删除）"
                >
                  <MoreHorizontalIcon size={16} />
                </button>
              </div>
            );
          })}

          {regularItems.length === 0 && pinnedItems.length <= 1 && !q && (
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

        {/* Floating Row Action Popover (Exact match to Screenshot 2) */}
        {menuState && (
          <>
            <div
              onClick={() => setMenuState(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenuState(null);
              }}
              style={{ position: "fixed", inset: 0, zIndex: 115 }}
            />
            <div
              className="gb-context-menu"
              style={{ left: menuState.x, top: menuState.y }}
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
                  window.open(`${window.location.origin}${targetPath}`, "_blank", "noopener,noreferrer");
                  setMenuState(null);
                }}
              >
                <span className="gb-popover-left">
                  <ExternalArrowIcon size={15} />
                  <span>新窗口</span>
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
                style={menuState.item.isMain ? { opacity: 0.4, cursor: "not-allowed" } : undefined}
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
            </div>
          </>
        )}

        {/* Sticky Footer: Left Account Menu Trigger + Right Connect Apps Grid-Plus */}
        <div className="gb-sidebar-footer">
          <button
            type="button"
            className="gb-user-btn"
            onClick={() => setAccountOpen((v) => !v)}
          >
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
              <div
                onClick={() => setAccountOpen(false)}
                style={{ position: "fixed", inset: 0, zIndex: 55 }}
              />
              <div className="gb-popover">
                <div
                  className="gb-popover-item"
                  style={{ cursor: "default", opacity: 0.85 }}
                >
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
                    <span>例行任务</span>
                  </span>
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
