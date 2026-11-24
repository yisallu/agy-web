import React, { useEffect, useRef, useState } from "react";
import {
  PanelLeft,
  PanelRight,
  Plus,
  X,
  FolderOpen,
  GitBranch,
  Moon,
  Sun,
  Sparkles,
  UserCircle2,
  Check,
  ChevronDown,
  Loader2,
  SlidersHorizontal,
  Copy,
  Hash,
} from "lucide-react";
import type { AccountsPayload, GitStatusResponse, OpenTab, ThemeId } from "../types";

interface TopBarProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  rightOpen: boolean;
  onToggleRight: () => void;
  tabs: OpenTab[];
  activeTabId: string;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  activeSessionId: string | null;
  currentCwd: string;
  gitStatus: GitStatusResponse | null;
  onOpenDirPicker: () => void;
  accounts: AccountsPayload;
  onSwitchAccount: (target: string) => Promise<void>;
  theme: ThemeId;
  onChangeTheme: (t: ThemeId) => void;
  onOpenSettings: () => void;
}

const THEMES: { id: ThemeId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "obsidian", label: "曜石暗色", icon: Moon },
  { id: "daylight", label: "晨光浅色", icon: Sun },
  { id: "starfield", label: "星海深空", icon: Sparkles },
];

export const TopBar: React.FC<TopBarProps> = ({
  sidebarOpen,
  onToggleSidebar,
  rightOpen,
  onToggleRight,
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onNewTab,
  activeSessionId,
  currentCwd,
  gitStatus,
  onOpenDirPicker,
  accounts,
  onSwitchAccount,
  theme,
  onChangeTheme,
  onOpenSettings,
}) => {
  const [acctOpen, setAcctOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const acctRef = useRef<HTMLDivElement>(null);

  const handleCopySessionId = async () => {
    if (!activeSessionId) return;
    try {
      await navigator.clipboard.writeText(activeSessionId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1600);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (acctRef.current && !acctRef.current.contains(e.target as Node)) {
        setAcctOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const folderName = currentCwd
    ? currentCwd.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || currentCwd
    : "默认目录";

  const shortEmail = accounts.current_email
    ? accounts.current_email.split("@")[0]
    : "账号";

  const handleSelectAccount = async (target: string) => {
    setSwitching(true);
    try {
      await onSwitchAccount(target);
      setAcctOpen(false);
    } finally {
      setSwitching(false);
    }
  };

  return (
    <header
      className="h-12 flex items-center gap-2 px-2.5 border-b shrink-0 relative z-20"
      style={{
        background: "var(--bg-glass)",
        borderColor: "var(--border-subtle)",
        backdropFilter: "blur(18px)",
      }}
    >
      {/* Left Sidebar Toggle */}
      <button
        type="button"
        onClick={onToggleSidebar}
        title={sidebarOpen ? "收起侧边栏 (Ctrl+B)" : "展开侧边栏 (Ctrl+B)"}
        className="p-1.5 rounded-lg transition-colors cursor-pointer shrink-0"
        style={{
          color: sidebarOpen ? "var(--accent-bright)" : "var(--text-secondary)",
          background: sidebarOpen ? "var(--bg-active)" : "transparent",
        }}
      >
        <PanelLeft className="w-4 h-4" />
      </button>

      {/* Multi-Session Tab Strip */}
      <div className="flex items-center gap-1 overflow-x-auto flex-1 min-w-0 py-1 no-scrollbar">
        {tabs.map((tab) => {
          const active = tab.tabId === activeTabId;
          return (
            <div
              key={tab.tabId}
              onClick={() => onSelectTab(tab.tabId)}
              className="group flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs cursor-pointer transition-all shrink-0 max-w-[190px]"
              style={{
                background: active ? "var(--bg-surface)" : "transparent",
                borderColor: active ? "var(--border-default)" : "transparent",
                color: active ? "var(--text-primary)" : "var(--text-secondary)",
                boxShadow: active ? "0 2px 10px rgba(0,0,0,0.12)" : "none",
              }}
            >
              {tab.streaming ? (
                <Loader2 className="w-3 h-3 animate-spin shrink-0" style={{ color: "var(--accent-cyan)" }} />
              ) : (
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{
                    background: active ? "var(--accent-cyan)" : "var(--text-muted)",
                    opacity: active ? 1 : 0.45,
                  }}
                />
              )}
              <span className="truncate font-medium">{tab.title || "新对话"}</span>
              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.tabId);
                  }}
                  className="p-0.5 rounded opacity-0 group-hover:opacity-100 hover:bg-white/10 transition-opacity cursor-pointer"
                  style={{ color: "var(--text-muted)" }}
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={onNewTab}
          title="新建标签页 (Ctrl+N)"
          className="p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 hover:opacity-80"
          style={{ color: "var(--text-muted)" }}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Right Utilities */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Conversation ID Copy Pill */}
        {activeSessionId && (
          <button
            type="button"
            onClick={handleCopySessionId}
            title={`点击复制完整对话 ID:\n${activeSessionId}`}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-mono cursor-pointer transition-colors"
            style={{
              background: copiedId ? "rgba(52, 211, 153, 0.14)" : "var(--bg-surface)",
              borderColor: copiedId ? "rgba(52, 211, 153, 0.45)" : "var(--border-subtle)",
              color: copiedId ? "var(--ok)" : "var(--text-secondary)",
            }}
          >
            {copiedId ? (
              <>
                <Check className="w-3 h-3 shrink-0" />
                <span className="text-[11px]">已复制 ID</span>
              </>
            ) : (
              <>
                <Hash className="w-3 h-3 shrink-0 opacity-65" />
                <span className="text-[11px]">{activeSessionId.slice(0, 8)}</span>
                <Copy className="w-3 h-3 shrink-0 opacity-60" />
              </>
            )}
          </button>
        )}

        {/* Workspace & Git Pill */}
        <button
          type="button"
          onClick={onOpenDirPicker}
          title={`当前工作区: ${currentCwd}\n点击切换目录`}
          className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs cursor-pointer transition-colors max-w-[210px]"
          style={{
            background: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent-cyan)" }} />
          <span className="truncate font-mono text-[11.5px]">{folderName}</span>
          {gitStatus?.is_repo && gitStatus.branch && (
            <span
              className="inline-flex items-center gap-0.5 pl-1.5 ml-0.5 border-l text-[11px] font-mono shrink-0"
              style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
            >
              <GitBranch className="w-3 h-3" style={{ color: "var(--ok)" }} />
              {gitStatus.branch}
              {gitStatus.dirty && (
                <span
                  className="w-1.5 h-1.5 rounded-full ml-0.5"
                  style={{ background: "var(--warn)" }}
                />
              )}
            </span>
          )}
        </button>

        {/* agy-switch Account Switcher */}
        {accounts.available && accounts.accounts.length > 0 && (
          <div className="relative" ref={acctRef}>
            <button
              type="button"
              onClick={() => setAcctOpen((v) => !v)}
              title={accounts.current_email || "切换 AGY 账号"}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs cursor-pointer transition-colors"
              style={{
                background: "var(--bg-surface)",
                borderColor: acctOpen ? "var(--border-accent)" : "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              {switching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: "var(--accent-cyan)" }} />
              ) : (
                <UserCircle2 className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
              )}
              <span className="hidden md:inline max-w-[110px] truncate font-mono text-[11.5px]">
                {shortEmail}
              </span>
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>

            {acctOpen && (
              <div
                className="absolute right-0 mt-1.5 w-72 rounded-xl border p-1.5 z-50 animate-fade-in"
                style={{
                  background: "var(--bg-elevated)",
                  borderColor: "var(--border-default)",
                  boxShadow: "var(--shadow-pop)",
                }}
              >
                <div
                  className="px-2.5 py-1.5 text-[11px] font-semibold border-b mb-1 flex items-center justify-between"
                  style={{ borderColor: "var(--border-subtle)", color: "var(--text-muted)" }}
                >
                  <span>AGY 账号池 (agy-switch)</span>
                  <span className="font-mono">{accounts.accounts.length} 个</span>
                </div>
                <div className="max-h-64 overflow-y-auto space-y-0.5">
                  {accounts.accounts.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      disabled={switching}
                      onClick={() => handleSelectAccount(a.id)}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs cursor-pointer transition-colors"
                      style={{
                        background: a.active ? "var(--bg-active)" : "transparent",
                        color: "var(--text-primary)",
                      }}
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11.5px] truncate">{a.email}</div>
                        <div className="text-[10.5px] truncate" style={{ color: "var(--text-muted)" }}>
                          #{a.index} · {a.plan || "Antigravity"}
                        </div>
                      </div>
                      {a.active && <Check className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--ok)" }} />}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 3-Theme Switcher */}
        <div
          className="inline-flex items-center p-0.5 rounded-lg border"
          style={{
            background: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {THEMES.map((t) => {
            const Icon = t.icon;
            const active = theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTheme(t.id)}
                title={t.label}
                className="p-1.5 rounded-md transition-all cursor-pointer"
                style={{
                  background: active ? "var(--bg-active)" : "transparent",
                  color: active ? "var(--accent-bright)" : "var(--text-muted)",
                }}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}
        </div>

        {/* Settings shortcut (mobile friendly) */}
        <button
          type="button"
          onClick={onOpenSettings}
          title="控制中心"
          className="p-1.5 rounded-lg border cursor-pointer transition-colors sm:hidden"
          style={{
            background: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-secondary)",
          }}
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>

        {/* Right Inspector Toggle */}
        <button
          type="button"
          onClick={onToggleRight}
          title={rightOpen ? "收起工作区面板 (Ctrl+J)" : "打开文件 / Git / 产物面板 (Ctrl+J)"}
          className="p-1.5 rounded-lg transition-colors cursor-pointer shrink-0"
          style={{
            color: rightOpen ? "var(--accent-bright)" : "var(--text-secondary)",
            background: rightOpen ? "var(--bg-active)" : "transparent",
          }}
        >
          <PanelRight className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
