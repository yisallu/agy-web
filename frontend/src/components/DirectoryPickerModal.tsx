import React, { useEffect, useState } from "react";
import {
  Folder,
  ArrowUp,
  Star,
  FolderPlus,
  X,
  Check,
  Loader2,
} from "lucide-react";
import { api } from "../api";
import type { FsEntry } from "../types";

interface DirectoryPickerModalProps {
  open: boolean;
  initialPath: string;
  bookmarks: string[];
  onClose: () => void;
  onSelect: (path: string) => void;
  onToggleBookmark: (path: string, action: "add" | "remove") => void;
}

export const DirectoryPickerModal: React.FC<DirectoryPickerModalProps> = ({
  open,
  initialPath,
  bookmarks,
  onClose,
  onSelect,
  onToggleBookmark,
}) => {
  const [currentPath, setCurrentPath] = useState(initialPath);
  const [inputPath, setInputPath] = useState(initialPath);
  const [parent, setParent] = useState<string | null>(null);
  const [dirs, setDirs] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [newDirName, setNewDirName] = useState("");
  const [creating, setCreating] = useState(false);

  const load = async (target: string) => {
    setLoading(true);
    setError("");
    try {
      const res = await api.fsList(target, false);
      setCurrentPath(res.path);
      setInputPath(res.path);
      setParent(res.parent);
      setDirs(res.entries.filter((e) => e.is_dir));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      load(initialPath);
    }
  }, [open, initialPath]);

  if (!open) return null;

  const isBookmarked = bookmarks.includes(currentPath);

  const handleCreateDir = async () => {
    const name = newDirName.trim();
    if (!name) return;
    const sep = currentPath.includes("\\") ? "\\" : "/";
    const full = `${currentPath.replace(/[/\\]+$/, "")}${sep}${name}`;
    try {
      await api.fsMkdir(full);
      setNewDirName("");
      setCreating(false);
      await load(full);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border overflow-hidden animate-fade-in flex flex-col max-h-[82vh]"
        style={{
          background: "var(--bg-elevated)",
          borderColor: "var(--border-default)",
          boxShadow: "var(--shadow-pop)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-4 py-3 border-b flex items-center justify-between"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Folder className="w-4 h-4" style={{ color: "var(--accent-cyan)" }} />
            选择工作区目录
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg cursor-pointer"
            style={{ color: "var(--text-muted)" }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Path Input */}
        <div
          className="p-3 border-b space-y-2.5"
          style={{ borderColor: "var(--border-subtle)", background: "var(--bg-surface)" }}
        >
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (inputPath.trim()) load(inputPath.trim());
            }}
          >
            {parent && (
              <button
                type="button"
                onClick={() => load(parent)}
                title="上级目录"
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
              className="flex-1 px-3 py-2 rounded-xl border text-xs font-mono bg-transparent outline-none"
              style={{ borderColor: "var(--border-default)", color: "var(--text-primary)" }}
            />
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
            <button
              type="button"
              onClick={() => setCreating((v) => !v)}
              title="新建子文件夹"
              className="p-2 rounded-xl border cursor-pointer"
              style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
            >
              <FolderPlus className="w-4 h-4" />
            </button>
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

          {bookmarks.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {bookmarks.map((bm) => (
                <button
                  key={bm}
                  type="button"
                  onClick={() => load(bm)}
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

        {/* Subdirectories */}
        <div className="flex-1 overflow-y-auto p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 min-h-[240px]">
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
                onClick={() => load(d.path)}
                className="flex items-center gap-2 px-3 py-2 rounded-xl border text-left text-xs cursor-pointer transition-colors hover:bg-white/5"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <Folder className="w-4 h-4 shrink-0" style={{ color: "var(--accent-cyan)" }} />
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
          <span className="text-xs font-mono truncate" style={{ color: "var(--text-secondary)" }}>
            {currentPath}
          </span>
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
              onClick={() => {
                onSelect(currentPath);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
              style={{
                background: "linear-gradient(135deg, var(--accent), var(--accent-cyan))",
              }}
            >
              <Check className="w-3.5 h-3.5" />
              选择此目录
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
