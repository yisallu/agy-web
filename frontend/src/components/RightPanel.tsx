import React, { useEffect, useRef, useState } from "react";
import {
  Folder,
  FileCode2,
  GitBranch,
  Layers,
  ChevronLeft,
  RefreshCw,
  Eye,
  Pencil,
  Save,
  AtSign,
  FileText,
  Image as ImageIcon,
  Loader2,
  Check,
  X,
  ArrowUp,
  Copy,
  Hash,
  Server,
  Monitor,
  HardDrive,
} from "lucide-react";
import { api } from "../api";
import type {
  ArtifactItem,
  FileReadResponse,
  FsEntry,
  GitStatusResponse,
  RemoteNodeItem,
  TokenUsage,
} from "../types";
import { MarkdownRenderer } from "./MarkdownRenderer";

interface RightPanelProps {
  open: boolean;
  onClose: () => void;
  sessionId: string | null;
  cwd: string;
  nodeId: string;
  hostname: string;
  defaultServerCwd: string;
  nodes: RemoteNodeItem[];
  pcMode: boolean;
  onTogglePcMode: (val: boolean) => void;
  streaming: boolean;
  gitStatus: GitStatusResponse | null;
  onRefreshGit: () => void;
  onRefreshNodes: () => Promise<void>;
  onSelectWorkspace: (path: string, nodeId: string) => void;
  artifacts: ArtifactItem[];
  usage: TokenUsage;
  contextUsage?: { used: number; size: number } | null;
  onMentionFile: (relPath: string) => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTokens(n?: number): string {
  if (!n) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export const RightPanel: React.FC<RightPanelProps> = React.memo(({
  open,
  onClose,
  sessionId,
  cwd,
  nodeId,
  hostname,
  defaultServerCwd,
  nodes,
  pcMode,
  onTogglePcMode,
  streaming,
  gitStatus,
  onRefreshGit,
  onRefreshNodes,
  onSelectWorkspace,
  artifacts,
  usage,
  contextUsage,
  onMentionFile,
}) => {
  const [tab, setTab] = useState<"files" | "git" | "artifacts">("files");

  // File browser state (directly browses Linux server OR any connected local PC)
  const [browseNodeId, setBrowseNodeId] = useState(nodeId);
  const [browsePath, setBrowsePath] = useState(cwd);
  const [pathDraft, setPathDraft] = useState(cwd === "__DRIVES__" ? "" : cwd);
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [isDrivesView, setIsDrivesView] = useState(false);
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [fsLoading, setFsLoading] = useState(false);
  const [fsError, setFsError] = useState("");
  const [fsFilter, setFsFilter] = useState("");
  const [showHidden, setShowHidden] = useState(false);

  const browseRef = useRef({ path: cwd, nodeId });
  browseRef.current = { path: browsePath, nodeId: browseNodeId };

  // File preview/editor state
  const [openedFile, setOpenedFile] = useState<FileReadResponse | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [copiedField, setCopiedField] = useState<"" | "id" | "path">("");

  const copySessionText = async (text: string, field: "id" | "path") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(""), 1600);
    } catch {
      // ignore
    }
  };

  // Git diff state
  const [selectedGitFile, setSelectedGitFile] = useState<string>("");
  const [diffText, setDiffText] = useState<string>("");
  const [diffLoading, setDiffLoading] = useState(false);

  const browseNode = nodes.find((n) => n.id === browseNodeId) || null;

  useEffect(() => {
    const normProp = (cwd || "").replace(/[/\\]+$/, "");
    const normBrowse = (browseRef.current.path || "").replace(/[/\\]+$/, "");
    if (normProp !== normBrowse || nodeId !== browseRef.current.nodeId) {
      setBrowseNodeId(nodeId);
      setBrowsePath(cwd);
      setPathDraft(cwd === "__DRIVES__" ? "" : cwd);
      setOpenedFile(null);
      setSelectedGitFile("");
      setDiffText("");
    }
  }, [cwd, nodeId]);

  const loadDir = async (targetPath: string, targetNodeId: string) => {
    if (!targetPath) return;
    setFsLoading(true);
    setFsError("");
    try {
      const res = await api.fsList(targetPath, showHidden, targetNodeId);
      setBrowsePath(res.path);
      setPathDraft(res.path === "__DRIVES__" ? "" : res.path);
      setParentPath(res.parent);
      setIsDrivesView(Boolean(res.is_drives));
      setEntries(res.entries);
    } catch (err) {
      setEntries([]);
      setFsError((err as Error).message || "读取目录失败");
    } finally {
      setFsLoading(false);
    }
  };

  useEffect(() => {
    if (open && tab === "files" && browsePath) {
      loadDir(browsePath, browseNodeId);
    }
  }, [open, tab, browsePath, browseNodeId, showHidden]);

  const navigateToDir = (nextPath: string, nextNodeId: string, syncWorkspace = true) => {
    setOpenedFile(null);
    setFsFilter("");
    setBrowseNodeId(nextNodeId);
    setBrowsePath(nextPath);
    setPathDraft(nextPath === "__DRIVES__" ? "" : nextPath);
    if (syncWorkspace && !streaming && nextPath && nextPath !== "__DRIVES__") {
      onSelectWorkspace(nextPath, nextNodeId);
    }
  };

  const handleSwitchBrowseNode = (nextNodeId: string) => {
    if (!nextNodeId) {
      const target = nodeId === "" && cwd ? cwd : defaultServerCwd || "/root";
      navigateToDir(target, "", true);
      return;
    }
    const targetNode = nodes.find((n) => n.id === nextNodeId);
    const startPath =
      nodeId === nextNodeId && cwd
        ? cwd
        : targetNode?.drives?.length
          ? "__DRIVES__"
          : targetNode?.default_cwd || "__DRIVES__";
    navigateToDir(startPath, nextNodeId, startPath !== "__DRIVES__");
  };

  const openFile = async (absPath: string) => {
    setFsLoading(true);
    try {
      const res = await api.fsRead(absPath, browseNodeId);
      setOpenedFile(res);
      setDraft(res.content || "");
      setEditing(false);
    } catch (err) {
      alert(`读取文件失败: ${(err as Error).message}`);
    } finally {
      setFsLoading(false);
    }
  };

  const handleSave = async () => {
    if (!openedFile) return;
    setSaving(true);
    try {
      await api.fsWrite(openedFile.path, draft, browseNodeId);
      setOpenedFile({ ...openedFile, content: draft });
      setEditing(false);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 1500);
      onRefreshGit();
    } catch (err) {
      alert(`保存失败: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const loadDiff = async (filePath: string) => {
    setSelectedGitFile(filePath);
    setDiffLoading(true);
    try {
      const res = await api.gitDiff(cwd, filePath, false, nodeId);
      setDiffText(res.diff || "(无文本差异)");
    } catch {
      setDiffText("加载 Diff 失败");
    } finally {
      setDiffLoading(false);
    }
  };

  const filteredEntries = fsFilter.trim()
    ? entries.filter((e) => e.name.toLowerCase().includes(fsFilter.trim().toLowerCase()))
    : entries;

  const toRelPath = (abs: string) => {
    const normCwd = cwd.replace(/\\/g, "/").replace(/\/$/, "");
    const normAbs = abs.replace(/\\/g, "/");
    if (normAbs.toLowerCase().startsWith(normCwd.toLowerCase() + "/")) {
      return normAbs.slice(normCwd.length + 1);
    }
    return abs;
  };

  const uncachedIn = usage.input_tokens || 0;
  const cachedIn = usage.cache_read_tokens || 0;
  const totalIn = uncachedIn + cachedIn;
  const cacheHit = totalIn > 0 && cachedIn > 0 ? Math.round((cachedIn / totalIn) * 1000) / 10 : 0;
  const ctxPct =
    contextUsage && contextUsage.size > 0
      ? Math.min(100, Math.round((contextUsage.used / contextUsage.size) * 1000) / 10)
      : null;

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 bg-black/50 z-30 xl:hidden"
        onClick={onClose}
      />
      <aside
        className="fixed xl:static inset-y-0 right-0 z-40 w-[380px] max-w-[92vw] flex flex-col border-l shrink-0 animate-fade-in"
        style={{
          background: "var(--bg-sidebar)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Top Segmented Tabs */}
        <div
          className="h-12 px-3 flex items-center justify-between gap-2 border-b shrink-0"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div
            className="grid grid-cols-3 p-0.5 rounded-lg border flex-1 text-xs"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              onClick={() => setTab("files")}
              className="inline-flex items-center justify-center gap-1 py-1 rounded-md font-medium cursor-pointer transition-colors"
              style={{
                background: tab === "files" ? "var(--bg-active)" : "transparent",
                color: tab === "files" ? "var(--accent-bright)" : "var(--text-secondary)",
              }}
            >
              <Folder className="w-3.5 h-3.5" />
              文件
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("git");
                onRefreshGit();
              }}
              className="inline-flex items-center justify-center gap-1 py-1 rounded-md font-medium cursor-pointer transition-colors"
              style={{
                background: tab === "git" ? "var(--bg-active)" : "transparent",
                color: tab === "git" ? "var(--accent-bright)" : "var(--text-secondary)",
              }}
            >
              <GitBranch className="w-3.5 h-3.5" />
              Git
              {gitStatus?.files && gitStatus.files.length > 0 && (
                <span
                  className="px-1.5 rounded-full text-[10px] font-mono"
                  style={{ background: "rgba(251,191,36,0.18)", color: "var(--warn)" }}
                >
                  {gitStatus.files.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab("artifacts")}
              className="inline-flex items-center justify-center gap-1 py-1 rounded-md font-medium cursor-pointer transition-colors"
              style={{
                background: tab === "artifacts" ? "var(--bg-active)" : "transparent",
                color: tab === "artifacts" ? "var(--accent-bright)" : "var(--text-secondary)",
              }}
            >
              <Layers className="w-3.5 h-3.5" />
              产物
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg cursor-pointer xl:hidden"
            style={{ color: "var(--text-muted)" }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* TAB 1: FILES EXPLORER & VIEWER */}
        {tab === "files" && (
          <div className="flex-1 flex flex-col min-h-0">
            {openedFile ? (
              <div className="flex-1 flex flex-col min-h-0">
                {/* File Viewer Header */}
                <div
                  className="px-3 py-2 border-b flex items-center justify-between gap-2 shrink-0"
                  style={{ borderColor: "var(--border-subtle)", background: "var(--bg-surface)" }}
                >
                  <button
                    type="button"
                    onClick={() => setOpenedFile(null)}
                    className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer shrink-0"
                    style={{ color: "var(--accent-bright)" }}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    返回
                  </button>
                  <span
                    className="text-xs font-mono truncate flex-1 text-center"
                    title={openedFile.path}
                  >
                    {openedFile.name}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onMentionFile(toRelPath(openedFile.path))}
                      title="引用此文件到输入框 (@)"
                      className="p-1.5 rounded-lg cursor-pointer"
                      style={{ color: "var(--accent-cyan)" }}
                    >
                      <AtSign className="w-3.5 h-3.5" />
                    </button>
                    {(openedFile.kind === "text" || openedFile.kind === "markdown") && !editing && (
                      <button
                        type="button"
                        onClick={() => setEditing(true)}
                        title="编辑文件"
                        className="p-1.5 rounded-lg cursor-pointer"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {editing && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleSave}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-white cursor-pointer"
                        style={{ background: "var(--ok)" }}
                      >
                        {saving ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Save className="w-3 h-3" />
                        )}
                        保存
                      </button>
                    )}
                    {savedToast && (
                      <span className="text-[11px] inline-flex items-center gap-0.5" style={{ color: "var(--ok)" }}>
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                </div>

                {/* File Body */}
                <div className="flex-1 overflow-auto p-3" style={{ background: "var(--bg-code)" }}>
                  {openedFile.kind === "image" ? (
                    <img
                      src={`/api/fs/raw?path=${encodeURIComponent(openedFile.path)}${browseNodeId ? `&node=${encodeURIComponent(browseNodeId)}` : ""}`}
                      alt={openedFile.name}
                      className="max-w-full rounded-xl border mx-auto"
                      style={{ borderColor: "var(--border-subtle)" }}
                    />
                  ) : openedFile.kind === "binary" ? (
                    <div className="text-center py-12 text-xs" style={{ color: "var(--text-muted)" }}>
                      二进制文件 ({formatSize(openedFile.size)})，暂不支持文本预览
                    </div>
                  ) : editing ? (
                    <textarea
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      spellCheck={false}
                      className="w-full h-full min-h-[420px] bg-transparent outline-none font-mono text-xs leading-relaxed resize-none"
                      style={{ color: "var(--text-primary)" }}
                    />
                  ) : openedFile.kind === "markdown" ? (
                    <div className="p-1">
                      <MarkdownRenderer content={openedFile.content || ""} />
                    </div>
                  ) : (
                    <pre className="m-0 font-mono text-[12px] leading-relaxed whitespace-pre overflow-x-auto">
                      {openedFile.content}
                    </pre>
                  )}
                </div>
              </div>
            ) : (
              <>
                {/* Machine Switcher + Drives + Path Bar */}
                <div
                  className="px-3 py-2 border-b space-y-2 shrink-0"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  {/* Machine / Node Selector (only shown when PC Mode is enabled) */}
                  {pcMode && (
                    <div className="flex items-center gap-1 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleSwitchBrowseNode("")}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors"
                        style={{
                          background: !browseNodeId ? "var(--bg-active)" : "var(--bg-surface)",
                          borderColor: !browseNodeId ? "var(--border-accent)" : "var(--border-subtle)",
                          color: !browseNodeId ? "var(--accent-bright)" : "var(--text-secondary)",
                        }}
                      >
                        <Server className="w-3 h-3" />
                        Linux ({hostname || "server"})
                      </button>

                      {nodes.map((n) => {
                        const active = browseNodeId === n.id;
                        return (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => handleSwitchBrowseNode(n.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors"
                            style={{
                              background: active ? "rgba(52, 211, 153, 0.16)" : "var(--bg-surface)",
                              borderColor: active ? "rgba(52, 211, 153, 0.45)" : "var(--border-subtle)",
                              color: active ? "var(--ok)" : "var(--text-secondary)",
                            }}
                          >
                            <span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--ok)" }} />
                            <Monitor className="w-3 h-3" />
                            {n.name}
                          </button>
                        );
                      })}

                      {nodes.length === 0 && (
                        <span className="text-[10.5px] px-1.5" style={{ color: "var(--text-muted)" }}>
                          未检测到本地电脑（运行 start-local-node.ps1）
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => void onRefreshNodes()}
                        title="刷新在线电脑节点"
                        className="p-1 rounded-lg border cursor-pointer ml-auto"
                        style={{
                          background: "var(--bg-surface)",
                          borderColor: "var(--border-subtle)",
                          color: "var(--text-muted)",
                        }}
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {/* Direct Drive Chips (C:\ D:\ E:\ F:\) whenever PC Mode is on & browsing a PC node */}
                  {pcMode && browseNode && browseNode.drives.length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {browseNode.drives.map((drv) => {
                        const activeDrive =
                          !isDrivesView && browsePath.toUpperCase().startsWith(drv.toUpperCase());
                        return (
                          <button
                            key={drv}
                            type="button"
                            onClick={() => navigateToDir(drv, browseNode.id, true)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-mono font-semibold cursor-pointer transition-colors"
                            style={{
                              background: activeDrive ? "rgba(52, 211, 153, 0.16)" : "var(--bg-surface)",
                              borderColor: activeDrive ? "rgba(52, 211, 153, 0.45)" : "var(--border-subtle)",
                              color: activeDrive ? "var(--ok)" : "var(--text-primary)",
                            }}
                          >
                            <HardDrive className="w-3 h-3" style={{ color: "var(--ok)" }} />
                            {drv}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Quick shortcut to jump into online PC drives even while viewing Linux */}
                  {pcMode && !browseNode && nodes.length > 0 && nodes[0].drives.length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                        {nodes[0].name}:
                      </span>
                      {nodes[0].drives.map((drv) => (
                        <button
                          key={drv}
                          type="button"
                          onClick={() => navigateToDir(drv, nodes[0].id, true)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10.5px] font-mono font-semibold cursor-pointer hover:bg-[var(--bg-hover)]"
                          style={{
                            background: "var(--bg-surface)",
                            borderColor: "var(--border-subtle)",
                            color: "var(--ok)",
                          }}
                        >
                          <HardDrive className="w-2.5 h-2.5" />
                          {drv}
                        </button>
                      ))}
                    </div>
                  )}

                  <form
                    className="flex items-center gap-1.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const v = pathDraft.trim();
                      if (v) navigateToDir(v, browseNodeId, true);
                    }}
                  >
                    {parentPath && (
                      <button
                        type="button"
                        onClick={() => navigateToDir(parentPath, browseNodeId, parentPath !== "__DRIVES__")}
                        title={parentPath === "__DRIVES__" ? "返回磁盘列表" : "返回上级目录"}
                        className="p-1 rounded-lg border cursor-pointer"
                        style={{
                          background: "var(--bg-surface)",
                          borderColor: "var(--border-subtle)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <input
                      type="text"
                      value={isDrivesView ? "我的电脑（选择磁盘）" : pathDraft}
                      onChange={(e) => setPathDraft(e.target.value)}
                      readOnly={isDrivesView}
                      className="text-[11px] font-mono flex-1 px-2 py-1 rounded-lg border bg-transparent outline-none min-w-0"
                      style={{
                        background: "var(--bg-surface)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-primary)",
                      }}
                      title={browsePath}
                    />
                    <button
                      type="button"
                      onClick={() => loadDir(browsePath, browseNodeId)}
                      title="刷新当前目录"
                      className="p-1 rounded-lg border cursor-pointer"
                      style={{
                        background: "var(--bg-surface)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${fsLoading ? "animate-spin" : ""}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onTogglePcMode(!pcMode)}
                      title={pcMode ? "关闭本地电脑目录 (PC 模式)" : "开启本地电脑目录 (PC 模式)"}
                      className="p-1 rounded-lg border cursor-pointer transition-colors"
                      style={{
                        background: pcMode ? "rgba(52, 211, 153, 0.14)" : "var(--bg-surface)",
                        borderColor: pcMode ? "rgba(52, 211, 153, 0.45)" : "var(--border-subtle)",
                        color: pcMode ? "var(--ok)" : "var(--text-muted)",
                      }}
                    >
                      <Monitor className="w-3.5 h-3.5" />
                    </button>
                  </form>

                  {/* If streaming prevented auto-switching cwd, offer manual apply button */}
                  {!isDrivesView &&
                    browsePath &&
                    (browsePath.replace(/[/\\]+$/, "") !== cwd.replace(/[/\\]+$/, "") ||
                      browseNodeId !== nodeId) && (
                      <button
                        type="button"
                        onClick={() => onSelectWorkspace(browsePath, browseNodeId)}
                        className="w-full py-1 rounded-lg text-[11px] font-medium text-white cursor-pointer"
                        style={{ background: "var(--accent)" }}
                      >
                        将此目录设为当前编程工作区
                      </button>
                    )}

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={fsFilter}
                      onChange={(e) => setFsFilter(e.target.value)}
                      placeholder="过滤当前目录…"
                      className="flex-1 text-xs px-2.5 py-1 rounded-lg border bg-transparent outline-none"
                      style={{
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-primary)",
                      }}
                    />
                    <label
                      className="inline-flex items-center gap-1 text-[11px] cursor-pointer select-none"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <input
                        type="checkbox"
                        checked={showHidden}
                        onChange={(e) => setShowHidden(e.target.checked)}
                      />
                      隐藏项
                    </label>
                  </div>

                  {fsError && (
                    <div className="text-[11px]" style={{ color: "var(--err)" }}>
                      {fsError}
                    </div>
                  )}
                </div>

                {/* Entries List — click any folder/drive to open & immediately use as workspace */}
                <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                  {filteredEntries.map((entry) => (
                    <div
                      key={entry.path}
                      onClick={() =>
                        entry.is_dir
                          ? navigateToDir(entry.path, browseNodeId, true)
                          : openFile(entry.path)
                      }
                      className="group flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                    >
                      {isDrivesView ? (
                        <HardDrive className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--ok)" }} />
                      ) : entry.is_dir ? (
                        <Folder
                          className="w-3.5 h-3.5 shrink-0"
                          style={{ color: browseNodeId ? "var(--ok)" : "var(--accent-cyan)" }}
                        />
                      ) : [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"].includes(entry.ext) ? (
                        <ImageIcon className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--think)" }} />
                      ) : (
                        <FileCode2 className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--text-muted)" }} />
                      )}
                      <span className="truncate flex-1 font-mono text-[12px]">{entry.name}</span>
                      {!entry.is_dir && (
                        <>
                          <span className="text-[10.5px] font-mono shrink-0" style={{ color: "var(--text-muted)" }}>
                            {formatSize(entry.size)}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onMentionFile(toRelPath(entry.path));
                            }}
                            title="插入 @ 引用"
                            className="opacity-0 group-hover:opacity-100 p-0.5 rounded cursor-pointer"
                            style={{ color: "var(--accent-bright)" }}
                          >
                            <AtSign className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                  {!fsLoading && filteredEntries.length === 0 && (
                    <div className="py-10 text-center text-xs" style={{ color: "var(--text-muted)" }}>
                      目录为空
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 2: GIT STATUS & DIFF */}
        {tab === "git" && (
          <div className="flex-1 flex flex-col min-h-0">
            {!gitStatus?.is_repo ? (
              <div className="p-8 text-center space-y-2">
                <GitBranch className="w-7 h-7 mx-auto opacity-30" />
                <div className="text-xs" style={{ color: "var(--text-muted)" }}>
                  当前工作区不是 Git 仓库
                </div>
              </div>
            ) : selectedGitFile ? (
              <div className="flex-1 flex flex-col min-h-0">
                <div
                  className="px-3 py-2 border-b flex items-center justify-between gap-2 shrink-0"
                  style={{ borderColor: "var(--border-subtle)", background: "var(--bg-surface)" }}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedGitFile("")}
                    className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                    style={{ color: "var(--accent-bright)" }}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    变更列表
                  </button>
                  <span className="text-xs font-mono truncate">{selectedGitFile}</span>
                </div>
                <div className="flex-1 overflow-auto p-3 font-mono text-[11.5px] leading-relaxed" style={{ background: "var(--bg-code)" }}>
                  {diffLoading ? (
                    <div className="flex items-center gap-2 text-xs" style={{ color: "var(--text-muted)" }}>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      加载 Diff…
                    </div>
                  ) : (
                    diffText.split("\n").map((line, i) => {
                      let bg = "transparent";
                      let color = "var(--text-secondary)";
                      if (line.startsWith("+") && !line.startsWith("+++")) {
                        bg = "rgba(52, 211, 153, 0.12)";
                        color = "var(--ok)";
                      } else if (line.startsWith("-") && !line.startsWith("---")) {
                        bg = "rgba(248, 113, 113, 0.12)";
                        color = "var(--err)";
                      } else if (line.startsWith("@@")) {
                        color = "var(--accent-cyan)";
                      }
                      return (
                        <div key={i} className="px-1.5 whitespace-pre" style={{ background: bg, color }}>
                          {line || " "}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                <div
                  className="rounded-xl p-3 border flex items-center justify-between"
                  style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                >
                  <div className="flex items-center gap-2">
                    <GitBranch className="w-4 h-4" style={{ color: "var(--ok)" }} />
                    <div>
                      <div className="text-xs font-mono font-semibold">{gitStatus.branch}</div>
                      <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {gitStatus.dirty
                          ? `${gitStatus.files?.length || 0} 个变更文件`
                          : "工作树干净"}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onRefreshGit}
                    className="p-1.5 rounded-lg border cursor-pointer"
                    style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Changed Files */}
                {gitStatus.files && gitStatus.files.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider px-1" style={{ color: "var(--text-muted)" }}>
                      变更文件 (点击查看 Diff)
                    </div>
                    {gitStatus.files.map((f) => (
                      <button
                        key={f.path}
                        type="button"
                        onClick={() => loadDiff(f.path)}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-xs cursor-pointer hover:bg-[var(--bg-hover)] transition-colors"
                      >
                        <span
                          className="w-6 text-center font-mono text-[10.5px] font-bold rounded px-1 py-0.5 shrink-0"
                          style={{
                            background: f.untracked
                              ? "rgba(56, 189, 248, 0.15)"
                              : f.status.includes("D")
                                ? "rgba(248, 113, 113, 0.15)"
                                : "rgba(251, 191, 36, 0.15)",
                            color: f.untracked
                              ? "var(--accent-cyan)"
                              : f.status.includes("D")
                                ? "var(--err)"
                                : "var(--warn)",
                          }}
                        >
                          {f.status}
                        </span>
                        <span className="font-mono truncate flex-1">{f.path}</span>
                        <Eye className="w-3.5 h-3.5 opacity-50 shrink-0" />
                      </button>
                    ))}
                  </div>
                )}

                {/* Recent Commits */}
                {gitStatus.recent_commits && gitStatus.recent_commits.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider px-1" style={{ color: "var(--text-muted)" }}>
                      最近提交
                    </div>
                    {gitStatus.recent_commits.map((c) => (
                      <div
                        key={c.hash}
                        className="px-2.5 py-2 rounded-xl border text-xs space-y-0.5"
                        style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                      >
                        <div className="truncate font-medium">{c.subject}</div>
                        <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--text-muted)" }}>
                          <span className="font-mono" style={{ color: "var(--accent-cyan)" }}>{c.hash}</span>
                          <span>{c.time}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: SESSION ARTIFACTS & TOKEN TELEMETRY */}
        {tab === "artifacts" && (
          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            {/* Conversation ID & Transcript Path Card */}
            {sessionId && (
              <div
                className="rounded-xl p-3.5 border space-y-2"
                style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
              >
                <div className="text-xs font-semibold flex items-center gap-1.5">
                  <Hash className="w-3.5 h-3.5" style={{ color: "var(--accent-cyan)" }} />
                  <span>当前对话 ID</span>
                </div>
                <div
                  className="px-2.5 py-1.5 rounded-lg font-mono text-[11px] break-all select-all"
                  style={{ background: "var(--bg-elevated)", color: "var(--text-primary)" }}
                >
                  {sessionId}
                </div>
                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => copySessionText(sessionId, "id")}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors"
                    style={{
                      background: copiedField === "id" ? "rgba(52,211,153,0.14)" : "var(--bg-elevated)",
                      borderColor: copiedField === "id" ? "rgba(52,211,153,0.4)" : "var(--border-subtle)",
                      color: copiedField === "id" ? "var(--ok)" : "var(--text-primary)",
                    }}
                  >
                    {copiedField === "id" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedField === "id" ? "已复制 ID" : "复制对话 ID"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      copySessionText(
                        `~/.gemini/antigravity-cli/brain/${sessionId}/.system_generated/logs/transcript.jsonl`,
                        "path"
                      )
                    }
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors"
                    style={{
                      background: copiedField === "path" ? "rgba(52,211,153,0.14)" : "var(--bg-elevated)",
                      borderColor: copiedField === "path" ? "rgba(52,211,153,0.4)" : "var(--border-subtle)",
                      color: copiedField === "path" ? "var(--ok)" : "var(--text-secondary)",
                    }}
                  >
                    {copiedField === "path" ? <Check className="w-3 h-3" /> : <FileText className="w-3 h-3" />}
                    {copiedField === "path" ? "已复制路径" : "复制日志路径"}
                  </button>
                </div>
              </div>
            )}

            {/* Token Telemetry Card */}
            <div
              className="rounded-xl p-3.5 border space-y-3"
              style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
            >
              <div className="text-xs font-semibold flex items-center justify-between">
                <span>全会话累计 Token 与缓存</span>
                {totalIn > 0 && (
                  <span
                    className="text-[11px] font-mono px-2 py-0.5 rounded-full"
                    style={{
                      background: cacheHit >= 50 ? "rgba(52, 211, 153, 0.14)" : "rgba(251, 191, 36, 0.14)",
                      color: cacheHit >= 50 ? "var(--ok)" : "var(--warn)",
                    }}
                  >
                    缓存命中 {cacheHit}%
                  </span>
                )}
              </div>

              {/* Visual Cache Hit Bar */}
              {totalIn > 0 && (
                <div className="space-y-1">
                  <div
                    className="h-1.5 w-full rounded-full overflow-hidden"
                    style={{ background: "var(--bg-elevated)" }}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(100, cacheHit)}%`,
                        background: "linear-gradient(90deg, var(--ok), var(--accent-cyan))",
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] font-mono" style={{ color: "var(--text-muted)" }}>
                    <span>缓存 {formatTokens(cachedIn)}</span>
                    <span>未命中新入 {formatTokens(uncachedIn)}</span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2 rounded-lg" style={{ background: "var(--bg-elevated)" }}>
                  <div className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>总输入 (含缓存)</div>
                  <div className="font-mono font-semibold text-sm mt-0.5">
                    {formatTokens(totalIn)}
                  </div>
                </div>
                <div className="p-2 rounded-lg" style={{ background: "var(--bg-elevated)" }}>
                  <div className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>未命中新输入</div>
                  <div className="font-mono font-semibold text-sm mt-0.5" style={{ color: "var(--text-secondary)" }}>
                    {formatTokens(uncachedIn)}
                  </div>
                </div>
                <div className="p-2 rounded-lg" style={{ background: "var(--bg-elevated)" }}>
                  <div className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>缓存读取 Cache</div>
                  <div className="font-mono font-semibold text-sm mt-0.5" style={{ color: "var(--ok)" }}>
                    {formatTokens(cachedIn)}
                  </div>
                </div>
                <div className="p-2 rounded-lg" style={{ background: "var(--bg-elevated)" }}>
                  <div className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>输出 / 思考</div>
                  <div className="font-mono font-semibold text-sm mt-0.5" style={{ color: "var(--think)" }}>
                    {formatTokens(usage.output_tokens)}
                    {usage.thinking_tokens ? ` / ${formatTokens(usage.thinking_tokens)}` : ""}
                  </div>
                </div>
              </div>

              {ctxPct !== null && contextUsage && (
                <div className="pt-1 border-t space-y-1" style={{ borderColor: "var(--border-subtle)" }}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span style={{ color: "var(--text-muted)" }}>当前上下文窗口</span>
                    <span className="font-mono" style={{ color: "var(--text-secondary)" }}>
                      {formatTokens(contextUsage.used)} / {formatTokens(contextUsage.size)} ({ctxPct}%)
                    </span>
                  </div>
                  <div
                    className="h-1.5 w-full rounded-full overflow-hidden"
                    style={{ background: "var(--bg-elevated)" }}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${ctxPct}%`,
                        background: ctxPct > 80 ? "var(--err)" : "var(--accent)",
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Artifacts list */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider px-1" style={{ color: "var(--text-muted)" }}>
                会话产物 (Artifacts · {artifacts.length})
              </div>
              {artifacts.length === 0 ? (
                <div
                  className="rounded-xl p-6 border text-center text-xs"
                  style={{
                    background: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-muted)",
                  }}
                >
                  当前会话暂无 Artifacts 文件
                </div>
              ) : (
                artifacts.map((art) => (
                  <button
                    key={art.abs_path}
                    type="button"
                    onClick={() => {
                      setTab("files");
                      openFile(art.abs_path);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left text-xs cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <FileText className="w-4 h-4 shrink-0" style={{ color: "var(--accent-cyan)" }} />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium truncate">{art.name}</div>
                      <div className="text-[10.5px] font-mono truncate" style={{ color: "var(--text-muted)" }}>
                        {art.rel_path} · {formatSize(art.size)}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </aside>
    </>
  );
});
