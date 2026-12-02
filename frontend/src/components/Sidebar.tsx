import React, { useMemo, useState } from "react";
import {
  Plus,
  Search,
  FolderGit2,
  Clock,
  Pin,
  Trash2,
  Pencil,
  Check,
  X,
  SlidersHorizontal,
  RefreshCw,
  FolderOpen,
  MessageSquare,
  Sparkles,
  Copy,
} from "lucide-react";
import type { SessionSummary } from "../types";

interface SidebarProps {
  open: boolean;
  onCloseMobile: () => void;
  sessions: SessionSummary[];
  activeSessionId: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onRefresh: () => void;
  onNewChat: (cwd?: string) => void;
  onSelectSession: (session: SessionSummary) => void;
  onPinSession: (session: SessionSummary) => void;
  onRenameSession: (session: SessionSummary, title: string) => void;
  onArchiveSession: (session: SessionSummary) => void;
  onOpenSettings: (tab?: "accounts" | "models" | "update") => void;
  agyVersion: string;
  hasFreshUpdate?: boolean;
  hostname: string;
}

function relativeTime(iso: string): string {
  if (!iso) return "";
  const ts = Date.parse(iso.replace(" ", "T"));
  if (Number.isNaN(ts)) return "";
  const diff = (Date.now() - ts) / 1000;
  if (diff < 60) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function timeBucket(iso: string): string {
  if (!iso) return "更早";
  const ts = Date.parse(iso.replace(" ", "T"));
  if (Number.isNaN(ts)) return "更早";
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startToday) return "今天";
  if (ts >= startToday - 86400_000) return "昨天";
  if (ts >= startToday - 86400_000 * 7) return "近 7 天";
  return "更早";
}

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  open,
  onCloseMobile,
  sessions,
  activeSessionId,
  searchQuery,
  onSearchChange,
  onRefresh,
  onNewChat,
  onSelectSession,
  onPinSession,
  onRenameSession,
  onArchiveSession,
  onOpenSettings,
  agyVersion,
  hasFreshUpdate,
  hostname,
}) => {
  const [groupBy, setGroupBy] = useState<"workspace" | "time">("workspace");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyId = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      // ignore
    }
  };

  const grouped = useMemo(() => {
    const pinned = sessions.filter((s) => s.pinned);
    const rest = sessions.filter((s) => !s.pinned);

    const groups: { key: string; label: string; cwd?: string; items: SessionSummary[] }[] = [];
    if (pinned.length > 0) {
      groups.push({ key: "__pinned__", label: "已置顶", items: pinned });
    }

    if (groupBy === "workspace") {
      const map = new Map<string, { label: string; cwd: string; items: SessionSummary[] }>();
      for (const s of rest) {
        const key = s.cwd || "__default__";
        if (!map.has(key)) {
          map.set(key, {
            label: s.workspace_name || "默认工作区",
            cwd: s.cwd || "",
            items: [],
          });
        }
        map.get(key)!.items.push(s);
      }
      for (const [k, v] of map.entries()) {
        groups.push({ key: k, label: v.label, cwd: v.cwd, items: v.items });
      }
    } else {
      const order = ["今天", "昨天", "近 7 天", "更早"];
      const map = new Map<string, SessionSummary[]>();
      for (const s of rest) {
        const b = timeBucket(s.last_modified);
        if (!map.has(b)) map.set(b, []);
        map.get(b)!.push(s);
      }
      for (const b of order) {
        const list = map.get(b);
        if (list && list.length > 0) {
          groups.push({ key: `t:${b}`, label: b, items: list });
        }
      }
    }
    return groups;
  }, [sessions, groupBy]);

  const startRename = (s: SessionSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(s.id);
    setEditTitle(s.title);
  };

  const commitRename = (s: SessionSummary) => {
    const trimmed = editTitle.trim();
    if (trimmed && trimmed !== s.title) {
      onRenameSession(s, trimmed);
    }
    setEditingId(null);
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {open && (
        <div
          className="fixed inset-0 bg-black/55 z-30 lg:hidden"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 flex flex-col border-r overflow-hidden transition-all duration-200 shrink-0 ${
          open
            ? "w-[280px] translate-x-0 opacity-100 pointer-events-auto"
            : "w-[280px] -translate-x-full opacity-0 pointer-events-none invisible lg:w-0 lg:translate-x-0 lg:border-r-0"
        }`}
        style={{
          background: "var(--bg-sidebar)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Brand Header */}
        <div
          className="flex items-center justify-between px-3.5 h-12 border-b shrink-0"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 shadow-sm"
              style={{
                background: "linear-gradient(135deg, var(--accent), var(--accent-cyan))",
              }}
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 text-white" fill="currentColor">
                <path d="M12 3L20.5 19.5H15.6L12 12.2L8.4 19.5H3.5L12 3Z" />
                <circle cx="12" cy="18.6" r="1.9" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-display font-semibold text-[15px] tracking-[-0.024em] truncate">AGY Web</span>
                {agyVersion && agyVersion !== "unknown" && (
                  <button
                    type="button"
                    onClick={() => onOpenSettings("update")}
                    title={hasFreshUpdate ? `AGY 已自动更新至 v${agyVersion}，点击查看` : `当前 AGY CLI v${agyVersion}，点击检查更新`}
                    className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.2 rounded-full border cursor-pointer hover:opacity-85 transition-opacity"
                    style={{
                      color: hasFreshUpdate ? "var(--ok)" : "var(--accent-bright)",
                      borderColor: hasFreshUpdate ? "rgba(52,211,153,0.45)" : "var(--border-accent)",
                      background: hasFreshUpdate ? "rgba(52,211,153,0.12)" : "var(--bg-active)",
                    }}
                  >
                    {hasFreshUpdate && (
                      <span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--ok)" }} />
                    )}
                    v{agyVersion}
                  </button>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNewChat()}
            title="新建会话 (Ctrl+N)"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-white cursor-pointer transition-transform active:scale-95"
            style={{
              background: "linear-gradient(135deg, var(--accent), var(--accent-cyan))",
              boxShadow: "0 4px 14px var(--accent-glow)",
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            新对话
          </button>
        </div>

        {/* Search & Grouping Controls */}
        <div className="p-2.5 space-y-2 border-b shrink-0" style={{ borderColor: "var(--border-subtle)" }}>
          <div
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl border transition-colors"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <Search className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--text-muted)" }} />
            <input
              id="agy-sidebar-search"
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="全文搜索历史会话… (Ctrl+K)"
              className="w-full bg-transparent outline-none text-xs"
              style={{ color: "var(--text-primary)" }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                className="cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-1.5">
            <div
              className="grid grid-cols-2 p-0.5 rounded-lg border flex-1 text-[11px]"
              style={{
                background: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <button
                type="button"
                onClick={() => setGroupBy("workspace")}
                className="inline-flex items-center justify-center gap-1 py-1 rounded-md font-medium cursor-pointer transition-colors"
                style={{
                  background: groupBy === "workspace" ? "var(--bg-active)" : "transparent",
                  color: groupBy === "workspace" ? "var(--accent-bright)" : "var(--text-secondary)",
                }}
              >
                <FolderGit2 className="w-3 h-3" />
                按工作区
              </button>
              <button
                type="button"
                onClick={() => setGroupBy("time")}
                className="inline-flex items-center justify-center gap-1 py-1 rounded-md font-medium cursor-pointer transition-colors"
                style={{
                  background: groupBy === "time" ? "var(--bg-active)" : "transparent",
                  color: groupBy === "time" ? "var(--accent-bright)" : "var(--text-secondary)",
                }}
              >
                <Clock className="w-3 h-3" />
                按时间
              </button>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              title="刷新会话列表"
              className="p-1.5 rounded-lg border cursor-pointer transition-colors hover:opacity-80"
              style={{
                background: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Session List */}
        <div className="flex-1 overflow-y-auto px-2 py-2 space-y-3">
          {grouped.length === 0 ? (
            <div className="px-3 py-10 text-center space-y-2">
              <MessageSquare className="w-7 h-7 mx-auto opacity-30" />
              <div className="text-xs" style={{ color: "var(--text-muted)" }}>
                {searchQuery ? "没有匹配的会话记录" : "暂无历史会话，点击上方「新对话」开始"}
              </div>
            </div>
          ) : (
            grouped.map((grp) => {
              const isCollapsed = Boolean(collapsedGroups[grp.key]);
              return (
                <div key={grp.key} className="space-y-0.5">
                  <div className="flex items-center justify-between px-2 py-1 group/hdr">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedGroups((prev) => ({ ...prev, [grp.key]: !prev[grp.key] }))
                      }
                      className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide min-w-0 cursor-pointer"
                      style={{ color: "var(--text-muted)" }}
                      title={grp.cwd || grp.label}
                    >
                      {grp.key === "__pinned__" ? (
                        <Pin className="w-3 h-3 shrink-0" style={{ color: "var(--warn)" }} />
                      ) : groupBy === "workspace" ? (
                        <FolderOpen className="w-3 h-3 shrink-0" />
                      ) : (
                        <Clock className="w-3 h-3 shrink-0" />
                      )}
                      <span className="truncate">{grp.label}</span>
                      <span className="text-[10px] opacity-60 font-mono">{grp.items.length}</span>
                    </button>
                    {grp.cwd && (
                      <button
                        type="button"
                        onClick={() => onNewChat(grp.cwd)}
                        title={`在 ${grp.cwd} 新建对话`}
                        className="opacity-0 group-hover/hdr:opacity-100 p-0.5 rounded cursor-pointer transition-opacity"
                        style={{ color: "var(--accent-bright)" }}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {!isCollapsed &&
                    grp.items.map((s) => {
                      const active = s.id === activeSessionId;
                      const isEditing = editingId === s.id;
                      return (
                        <div
                          key={s.id}
                          onClick={() => {
                            if (!isEditing) {
                              onSelectSession(s);
                              onCloseMobile();
                            }
                          }}
                          className="group/row relative flex flex-col gap-0.5 px-2.5 py-2 rounded-xl cursor-pointer transition-all border"
                          style={{
                            background: active ? "var(--bg-active)" : "transparent",
                            borderColor: active ? "var(--border-accent)" : "transparent",
                          }}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            {s.running && (
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ background: "var(--ok)", boxShadow: "0 0 6px var(--ok)" }}
                                title="后台运行中"
                              />
                            )}
                            {isEditing ? (
                              <div
                                className="flex items-center gap-1 flex-1 min-w-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  autoFocus
                                  value={editTitle}
                                  onChange={(e) => setEditTitle(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") commitRename(s);
                                    if (e.key === "Escape") setEditingId(null);
                                  }}
                                  className="w-full text-xs px-1.5 py-0.5 rounded border outline-none"
                                  style={{
                                    background: "var(--bg-surface)",
                                    borderColor: "var(--border-accent)",
                                    color: "var(--text-primary)",
                                  }}
                                />
                                <button
                                  type="button"
                                  onClick={() => commitRename(s)}
                                  className="p-0.5 cursor-pointer"
                                  style={{ color: "var(--ok)" }}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span
                                className="text-[13.5px] font-medium tracking-[-0.012em] truncate flex-1"
                                style={{
                                  color: active ? "var(--text-strong)" : "var(--text-primary)",
                                }}
                              >
                                {s.title}
                              </span>
                            )}
                          </div>

                          <div
                            className="flex items-center justify-between text-[11px] tabular-nums gap-2"
                            style={{ color: "var(--text-muted)" }}
                          >
                            <span className="truncate font-mono text-[10.5px]">
                              {groupBy === "time" ? s.workspace_name : `${s.step_count} steps`}
                            </span>
                            <span className="shrink-0">{relativeTime(s.last_modified)}</span>
                          </div>

                          {/* Hover Quick Actions */}
                          {!isEditing && (
                            <div
                              className="absolute right-1.5 top-1.5 hidden group-hover/row:flex items-center gap-0.5 px-1 py-0.5 rounded-lg border shadow-sm"
                              style={{
                                background: "var(--bg-elevated)",
                                borderColor: "var(--border-default)",
                              }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={(e) => handleCopyId(s.id, e)}
                                title={`复制对话 ID: ${s.id}`}
                                className="p-1 rounded hover:opacity-80 cursor-pointer"
                                style={{ color: copiedId === s.id ? "var(--ok)" : "var(--text-secondary)" }}
                              >
                                {copiedId === s.id ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => onPinSession(s)}
                                title={s.pinned ? "取消置顶" : "置顶"}
                                className="p-1 rounded hover:opacity-80 cursor-pointer"
                                style={{ color: s.pinned ? "var(--warn)" : "var(--text-secondary)" }}
                              >
                                <Pin className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => startRename(s, e)}
                                title="重命名"
                                className="p-1 rounded hover:opacity-80 cursor-pointer"
                                style={{ color: "var(--text-secondary)" }}
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onArchiveSession(s)}
                                title="归档隐藏"
                                className="p-1 rounded hover:opacity-80 cursor-pointer"
                                style={{ color: "var(--err)" }}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              );
            })
          )}
        </div>

        {/* Footer Host & Control Center */}
        <div
          className="p-2.5 border-t flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-center gap-2 min-w-0 text-xs">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ background: "var(--ok)", boxShadow: "0 0 8px var(--ok)" }}
            />
            <span className="font-mono text-[11px] truncate" style={{ color: "var(--text-secondary)" }}>
              {hostname || "localhost"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onOpenSettings()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer transition-colors"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-secondary)",
            }}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            控制中心
          </button>
        </div>
      </aside>
    </>
  );
});
