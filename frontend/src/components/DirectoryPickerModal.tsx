import React, { useEffect, useState } from "react";
import {
  Folder,
  ArrowUp,
  Star,
  FolderPlus,
  X,
  Check,
  Loader2,
  HardDrive,
  Server,
  Monitor,
  Terminal,
  RefreshCw,
} from "lucide-react";
import { api } from "../api";
import type { FsEntry, RemoteNodeItem } from "../types";

interface DirectoryPickerModalProps {
  open: boolean;
  initialPath: string;
  initialNodeId: string;
  hostname: string;
  defaultServerCwd: string;
  nodes: RemoteNodeItem[];
  pcMode: boolean;
  bookmarks: string[];
  onRefreshNodes: () => Promise<void>;
  onClose: () => void;
  onSelect: (path: string, nodeId: string) => void;
  onToggleBookmark: (path: string, action: "add" | "remove") => void;
}

export const DirectoryPickerModal: React.FC<DirectoryPickerModalProps> = ({
  open,
  initialPath,
  initialNodeId,
  hostname,
  defaultServerCwd,
  nodes,
  pcMode,
  bookmarks,
  onRefreshNodes,
  onClose,
  onSelect,
  onToggleBookmark,
}) => {
  const [selectedNodeId, setSelectedNodeId] = useState(initialNodeId);
  const [currentPath, setCurrentPath] = useState(initialPath);
  const [inputPath, setInputPath] = useState(initialPath);
  const [parent, setParent] = useState<string | null>(null);
  const [isDrivesView, setIsDrivesView] = useState(false);
  const [dirs, setDirs] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [newDirName, setNewDirName] = useState("");
  const [creating, setCreating] = useState(false);
  const [showOfflineGuide, setShowOfflineGuide] = useState(false);

  const activeNode = nodes.find((n) => n.id === selectedNodeId) || null;

  const load = async (target: string, nodeId: string) => {
    setLoading(true);
    setError("");
    setShowOfflineGuide(false);
    try {
      const res = await api.fsList(target, false, nodeId);
      setCurrentPath(res.path);
      setInputPath(res.path === "__DRIVES__" ? "" : res.path);
      setParent(res.parent);
      setIsDrivesView(Boolean(res.is_drives));
      setDirs(res.entries.filter((e) => e.is_dir));
    } catch (err) {
      setError((err as Error).message);
      setDirs([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    if (pcMode && initialNodeId === "__OFFLINE__") {
      setSelectedNodeId("");
      setShowOfflineGuide(true);
      void onRefreshNodes();
      return;
    }
    const effectiveNode = pcMode ? initialNodeId : "";
    setSelectedNodeId(effectiveNode);
    setShowOfflineGuide(false);
    if (pcMode) void onRefreshNodes();
    load(initialPath, effectiveNode);
  }, [open, initialPath, initialNodeId, pcMode]);

  if (!open) return null;

  const switchNode = (nextNodeId: string, startPath?: string) => {
    setSelectedNodeId(nextNodeId);
    setCreating(false);
    if (!nextNodeId) {
      load(startPath || defaultServerCwd || "/root", "");
      return;
    }
    const targetNode = nodes.find((n) => n.id === nextNodeId);
    if (!targetNode) {
      setShowOfflineGuide(true);
      setDirs([]);
      return;
    }
    const initial = startPath || targetNode.default_cwd || "__DRIVES__";
    load(initial, nextNodeId);
  };

  const isBookmarked = !selectedNodeId && bookmarks.includes(currentPath);

  const handleCreateDir = async () => {
    const name = newDirName.trim();
    if (!name || currentPath === "__DRIVES__") return;
    const sep = currentPath.includes("\\") ? "\\" : "/";
    const full = `${currentPath.replace(/[/\\]+$/, "")}${sep}${name}`;
    try {
      await api.fsMkdir(full, selectedNodeId);
      setNewDirName("");
      setCreating(false);
      await load(full, selectedNodeId);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const canSelectCurrent = Boolean(currentPath && currentPath !== "__DRIVES__" && !showOfflineGuide);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border overflow-hidden animate-fade-in flex flex-col max-h-[84vh]"
        style={{
          background: "var(--bg-elevated)",
          borderColor: "var(--border-default)",
          boxShadow: "var(--shadow-pop)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with Machine/Node Switcher */}
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-2 flex-wrap"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Folder className="w-4 h-4" style={{ color: "var(--accent-cyan)" }} />
            选择工作区目录
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {pcMode && (
              <>
                <div
                  className="inline-flex items-center p-0.5 rounded-xl border text-xs flex-wrap"
                  style={{
                    background: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => switchNode("")}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg cursor-pointer transition-colors"
                    style={{
                      background: !selectedNodeId && !showOfflineGuide ? "var(--bg-active)" : "transparent",
                      color: !selectedNodeId && !showOfflineGuide ? "var(--accent-bright)" : "var(--text-secondary)",
                    }}
                  >
                    <Server className="w-3.5 h-3.5" />
                    Linux ({hostname || "server"})
                  </button>

                  {nodes.map((n) => {
                    const active = selectedNodeId === n.id && !showOfflineGuide;
                    return (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => switchNode(n.id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg cursor-pointer transition-colors"
                        style={{
                          background: active ? "var(--bg-active)" : "transparent",
                          color: active ? "var(--ok)" : "var(--text-secondary)",
                        }}
                      >
                        <span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--ok)" }} />
                        <Monitor className="w-3.5 h-3.5" />
                        {n.name}
                      </button>
                    );
                  })}

                  {nodes.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setShowOfflineGuide(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg cursor-pointer transition-colors"
                      style={{
                        background: showOfflineGuide ? "var(--bg-active)" : "transparent",
                        color: showOfflineGuide ? "var(--warn)" : "var(--text-muted)",
                      }}
                    >
                      <Monitor className="w-3.5 h-3.5" />
                      我的电脑 (未连接)
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void onRefreshNodes()}
                  title="刷新在线节点"
                  className="p-1.5 rounded-lg cursor-pointer hover:bg-[var(--bg-hover)]"
                  style={{ color: "var(--text-muted)" }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg cursor-pointer"
              style={{ color: "var(--text-muted)" }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {showOfflineGuide ? (
          <div className="p-6 space-y-4 text-xs">
            <div className="flex items-center gap-2 font-semibold text-sm">
              <Monitor className="w-4 h-4" style={{ color: "var(--accent-cyan)" }} />
              直连你的本地电脑硬盘（零上传，秒开 C:\ D:\ E:\ 目录）
            </div>
            <p className="leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              在你的 Windows 电脑上运行一次本地直连脚本即可上线。不会上传任何项目文件到服务器，网页端直接秒列盘符并在本机执行：
            </p>
            <div
              className="p-3 rounded-xl border font-mono text-[11.5px] space-y-1.5 select-all"
              style={{
                background: "var(--bg-surface)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            >
              <div className="flex items-center gap-1.5 text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                <Terminal className="w-3.5 h-3.5" />
                PowerShell（在 d:\agy-web 目录下运行）
              </div>
              <div>.\start-local-node.ps1</div>
              <div style={{ color: "var(--text-muted)" }}># 或后台静默运行：.\start-local-node.ps1 -Background</div>
            </div>
            <div className="flex items-center justify-between pt-1">
              <span style={{ color: "var(--text-muted)" }}>启动后点右侧按钮刷新即可看到你的电脑与盘符</span>
              <button
                type="button"
                onClick={async () => {
                  await onRefreshNodes();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium text-white cursor-pointer"
                style={{ background: "var(--accent)" }}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                重新检测节点
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Path Input & Quick Drive Chips */}
            <div
              className="p-3 border-b space-y-2.5"
              style={{ borderColor: "var(--border-subtle)", background: "var(--bg-surface)" }}
            >
              {/* Instant Windows Drive Selector Bar */}
              {activeNode && activeNode.drives.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-medium mr-1" style={{ color: "var(--text-muted)" }}>
                    本地磁盘:
                  </span>
                  {activeNode.drives.map((drv) => {
                    const activeDrive =
                      currentPath.toUpperCase().startsWith(drv.toUpperCase());
                    return (
                      <button
                        key={drv}
                        type="button"
                        onClick={() => load(drv, activeNode.id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-mono font-semibold cursor-pointer transition-colors"
                        style={{
                          background: activeDrive ? "var(--bg-active)" : "var(--bg-elevated)",
                          borderColor: activeDrive ? "var(--border-accent)" : "var(--border-subtle)",
                          color: activeDrive ? "var(--ok)" : "var(--text-primary)",
                        }}
                      >
                        <HardDrive className="w-3.5 h-3.5" style={{ color: activeDrive ? "var(--ok)" : "var(--accent-cyan)" }} />
                        {drv}
                      </button>
                    );
                  })}
                </div>
              )}

              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (inputPath.trim()) load(inputPath.trim(), selectedNodeId);
                }}
              >
                {parent && (
                  <button
                    type="button"
                    onClick={() => load(parent, selectedNodeId)}
                    title={parent === "__DRIVES__" ? "返回磁盘列表" : "上级目录"}
                    className="p-2 rounded-xl border cursor-pointer"
                    style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                )}
                <input
                  type="text"
                  value={inputPath}
                  onChange={(e) => setInputPath(e.target.value)}
                  placeholder={activeNode ? "输入路径如 D:\\my-project 回车直达…" : "输入服务器路径回车直达…"}
                  className="flex-1 px-3 py-2 rounded-xl border text-xs font-mono bg-transparent outline-none"
                  style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
                />
                {!selectedNodeId && (
                  <button
                    type="button"
                    onClick={() => onToggleBookmark(currentPath, isBookmarked ? "remove" : "add")}
                    title={isBookmarked ? "取消收藏" : "收藏此目录"}
                    className="p-2 rounded-xl border cursor-pointer"
                    style={{
                      borderColor: "var(--border-subtle)",
                      color: isBookmarked ? "var(--warn)" : "var(--text-muted)",
                    }}
                  >
                    <Star className={`w-4 h-4 ${isBookmarked ? "fill-current" : ""}`} />
                  </button>
                )}
                {!isDrivesView && (
                  <button
                    type="button"
                    onClick={() => setCreating((v) => !v)}
                    title="新建子文件夹"
                    className="p-2 rounded-xl border cursor-pointer"
                    style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                  >
                    <FolderPlus className="w-4 h-4" />
                  </button>
                )}
              </form>

              {creating && (
                <div className="flex items-center gap-2">
                  <input
                    autoFocus
                    type="text"
                    value={newDirName}
                    onChange={(e) => setNewDirName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleCreateDir()}
                    placeholder="输入新文件夹名称…"
                    className="flex-1 px-3 py-1.5 rounded-xl border text-xs bg-transparent outline-none"
                    style={{ borderColor: "var(--border-accent)", color: "var(--text-primary)" }}
                  />
                  <button
                    type="button"
                    onClick={handleCreateDir}
                    className="px-3 py-1.5 rounded-xl text-xs font-medium text-white cursor-pointer"
                    style={{ background: "var(--accent)" }}
                  >
                    创建
                  </button>
                </div>
              )}

              {!selectedNodeId && bookmarks.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {bookmarks.map((bm) => (
                    <button
                      key={bm}
                      type="button"
                      onClick={() => load(bm, "")}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-mono cursor-pointer transition-colors"
                      style={{
                        background: bm === currentPath ? "var(--bg-active)" : "var(--bg-elevated)",
                        borderColor: bm === currentPath ? "var(--border-accent)" : "var(--border-subtle)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      <Star className="w-3 h-3 fill-current" style={{ color: "var(--warn)" }} />
                      {bm}
                    </button>
                  ))}
                </div>
              )}

              {error && (
                <div className="text-xs" style={{ color: "var(--err)" }}>
                  {error}
                </div>
              )}
            </div>

            {/* Subdirectories / Drives Grid */}
            <div className="flex-1 overflow-y-auto p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 min-h-[260px]">
              {loading ? (
                <div className="col-span-full flex items-center justify-center py-12 gap-2 text-xs" style={{ color: "var(--text-muted)" }}>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  正在读取目录…
                </div>
              ) : dirs.length === 0 ? (
                <div className="col-span-full text-center py-12 text-xs" style={{ color: "var(--text-muted)" }}>
                  当前目录下没有子文件夹
                </div>
              ) : (
                dirs.map((d) => (
                  <button
                    key={d.path}
                    type="button"
                    onClick={() => load(d.path, selectedNodeId)}
                    className="flex items-center gap-2 px-3 py-2 rounded-xl border text-left text-xs cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    {isDrivesView ? (
                      <HardDrive className="w-4 h-4 shrink-0" style={{ color: "var(--ok)" }} />
                    ) : (
                      <Folder className="w-4 h-4 shrink-0" style={{ color: activeNode ? "var(--ok)" : "var(--accent-cyan)" }} />
                    )}
                    <span className="font-mono truncate">{d.name}</span>
                  </button>
                ))
              )}
            </div>

            {/* Footer */}
            <div
              className="px-4 py-3 border-t flex items-center justify-between gap-3"
              style={{ borderColor: "var(--border-subtle)", background: "var(--bg-surface)" }}
            >
              <div className="flex items-center gap-1.5 min-w-0 text-xs font-mono" style={{ color: "var(--text-secondary)" }}>
                {activeNode ? (
                  <span className="px-1.5 py-0.5 rounded text-[10.5px] shrink-0" style={{ background: "rgba(52, 211, 153, 0.14)", color: "var(--ok)" }}>
                    {activeNode.name}
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded text-[10.5px] shrink-0" style={{ background: "var(--bg-elevated)", color: "var(--accent-cyan)" }}>
                    Linux
                  </span>
                )}
                <span className="truncate">{isDrivesView ? "请选择一个磁盘" : currentPath}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-1.5 rounded-xl border text-xs cursor-pointer"
                  style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={!canSelectCurrent}
                  onClick={() => {
                    onSelect(currentPath, selectedNodeId);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  style={{
                    background: "linear-gradient(135deg, var(--accent), var(--accent-cyan))",
                  }}
                >
                  <Check className="w-3.5 h-3.5" />
                  选择此目录
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
