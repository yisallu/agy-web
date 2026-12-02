import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Send,
  Square,
  Paperclip,
  ChevronDown,
  Cpu,
  ShieldCheck,
  Gauge,
  FileCode2,
  Terminal,
  Sparkles,
  Search,
  Loader2,
} from "lucide-react";
import { api } from "../api";
import type { FsSearchItem, ModelItem, PermissionMode, SlashCommandItem } from "../types";

interface ComposerProps {
  value: string;
  onChange: (val: string) => void;
  onSend: (prompt: string) => void;
  onAbort: () => void;
  streaming: boolean;
  cwd: string;
  nodeId: string;
  models: ModelItem[];
  selectedModel: string;
  onSelectModel: (id: string) => void;
  effort: string;
  onSelectEffort: (effort: string) => void;
  mode: PermissionMode;
  onSelectMode: (mode: PermissionMode) => void;
  slashCommands: SlashCommandItem[];
  placement?: "bottom" | "center";
}

const EFFORT_OPTIONS = [
  { id: "", label: "默认推理" },
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "XHigh" },
  { id: "max", label: "Max" },
];

const MODE_OPTIONS: { id: PermissionMode; label: string; desc: string }[] = [
  { id: "bypass", label: "完全放行", desc: "自动批准所有命令与文件改动" },
  { id: "auto", label: "智能自动", desc: "安全操作自动执行" },
  { id: "accept-edits", label: "自动编辑", desc: "自动批准文件修改" },
  { id: "plan", label: "规划模式", desc: "仅分析规划不直接修改" },
];

export const Composer: React.FC<ComposerProps> = React.memo(({
  value,
  onChange,
  onSend,
  onAbort,
  streaming,
  cwd,
  nodeId,
  models,
  selectedModel,
  onSelectModel,
  effort,
  onSelectEffort,
  mode,
  onSelectMode,
  slashCommands,
  placement = "bottom",
}) => {
  const isCentered = placement === "center";
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);

  const [focused, setFocused] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  // Model dropdown
  const [modelOpen, setModelOpen] = useState(false);
  const [modelFilter, setModelFilter] = useState("");

  // Popover state: slash commands ("/") or file mentions ("@")
  const [mentionMode, setMentionMode] = useState<"slash" | "file" | null>(null);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionStart, setMentionStart] = useState(0);
  const [fileResults, setFileResults] = useState<FsSearchItem[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value, placement]);

  // Close model menu on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node)) {
        setModelOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  // Fetch file suggestions when @ mention active
  useEffect(() => {
    if (mentionMode !== "file" || !cwd) {
      setFileResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .fsSearch(cwd, mentionQuery, nodeId)
        .then((res) => {
          if (!cancelled) {
            setFileResults(res.files.slice(0, 14));
            setActiveIdx(0);
          }
        })
        .catch(() => {
          if (!cancelled) setFileResults([]);
        });
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mentionMode, mentionQuery, cwd]);

  const filteredSlash = useMemo(() => {
    if (mentionMode !== "slash") return [];
    const q = mentionQuery.toLowerCase();
    return slashCommands
      .filter((c) => c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q))
      .slice(0, 12);
  }, [mentionMode, mentionQuery, slashCommands]);

  const groupedModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    const list = q
      ? models.filter(
          (m) =>
            m.id.toLowerCase().includes(q) ||
            m.label.toLowerCase().includes(q) ||
            m.group.toLowerCase().includes(q)
        )
      : models;
    const map = new Map<string, ModelItem[]>();
    for (const m of list) {
      if (!map.has(m.group)) map.set(m.group, []);
      map.get(m.group)!.push(m);
    }
    return Array.from(map.entries());
  }, [models, modelFilter]);

  const currentModelLabel = useMemo(() => {
    const found = models.find((m) => m.id === selectedModel);
    return found ? found.label : selectedModel || "默认模型";
  }, [models, selectedModel]);

  const detectMention = (text: string, cursor: number) => {
    const before = text.slice(0, cursor);
    // Slash command at start of input or start of line
    const slashMatch = before.match(/(?:^|\n)(\/[^\s]*)$/);
    if (slashMatch) {
      setMentionMode("slash");
      setMentionQuery(slashMatch[1].slice(1));
      setMentionStart(cursor - slashMatch[1].length);
      setActiveIdx(0);
      return;
    }
    // @ file mention
    const atMatch = before.match(/(?:^|[\s(])(@[^\s@]*)$/);
    if (atMatch) {
      setMentionMode("file");
      setMentionQuery(atMatch[1].slice(1));
      setMentionStart(cursor - atMatch[1].length);
      setActiveIdx(0);
      return;
    }
    setMentionMode(null);
  };

  const applyMention = (replacement: string) => {
    const el = textareaRef.current;
    const cursor = el ? el.selectionStart : value.length;
    const next = value.slice(0, mentionStart) + replacement + " " + value.slice(cursor);
    onChange(next);
    setMentionMode(null);
    requestAnimationFrame(() => {
      if (el) {
        const pos = mentionStart + replacement.length + 1;
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const items = mentionMode === "slash" ? filteredSlash : mentionMode === "file" ? fileResults : [];
    if (mentionMode && items.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => (i + 1) % items.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) => (i - 1 + items.length) % items.length);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        if (mentionMode === "slash") {
          applyMention((items[activeIdx] as SlashCommandItem).name);
        } else {
          applyMention(`@${(items[activeIdx] as FsSearchItem).rel_path}`);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionMode(null);
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!streaming && value.trim()) {
        onSend(value.trim());
      }
    }
  };

  const uploadFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (arr.length === 0 || !cwd) return;
    setUploading(true);
    try {
      const refs: string[] = [];
      for (const f of arr) {
        const res = await api.fsUpload(cwd, f, nodeId);
        refs.push(`@${res.rel_path}`);
      }
      const sep = value && !value.endsWith(" ") && !value.endsWith("\n") ? " " : "";
      onChange(`${value}${sep}${refs.join(" ")} `);
      textareaRef.current?.focus();
    } catch (err) {
      alert(`上传失败: ${(err as Error).message}`);
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      e.preventDefault();
      uploadFiles(files);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      uploadFiles(e.dataTransfer.files);
    }
  };

  const mentionItemsCount =
    mentionMode === "slash" ? filteredSlash.length : mentionMode === "file" ? fileResults.length : 0;

  return (
    <div
      className={
        isCentered
          ? "px-3 sm:px-6 py-0 shrink-0 relative z-20"
          : "px-3 sm:px-6 pb-3.5 pt-1 shrink-0 relative z-20"
      }
    >
      <div className={isCentered ? "max-w-[740px] mx-auto relative" : "max-w-[880px] mx-auto relative"}>
        {/* Slash / @ Mention Autocomplete Popover */}
        {mentionMode && mentionItemsCount > 0 && (
          <div
            className={
              isCentered
                ? "absolute top-full left-0 right-0 mt-2 rounded-2xl border p-1.5 z-40 animate-fade-in max-h-[min(15rem,34vh)] overflow-y-auto"
                : "absolute bottom-full left-0 right-0 mb-2 rounded-2xl border p-1.5 z-40 animate-fade-in max-h-64 overflow-y-auto"
            }
            style={{
              background: "var(--bg-elevated)",
              borderColor: "var(--border-default)",
              boxShadow: "var(--shadow-pop)",
            }}
          >
            <div
              className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider flex items-center justify-between"
              style={{ color: "var(--text-muted)" }}
            >
              <span>{mentionMode === "slash" ? "斜杠命令 & Skills" : "引用工作区文件 (@)"}</span>
              <span className="font-mono">↑↓ 选择 · Enter / Tab 插入</span>
            </div>

            {mentionMode === "slash" &&
              filteredSlash.map((cmd, idx) => (
                <button
                  key={cmd.name}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyMention(cmd.name);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs cursor-pointer transition-colors"
                  style={{
                    background: idx === activeIdx ? "var(--bg-active)" : "transparent",
                  }}
                >
                  {cmd.kind === "skill" ? (
                    <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--think)" }} />
                  ) : (
                    <Terminal className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent-cyan)" }} />
                  )}
                  <span className="font-mono font-semibold shrink-0" style={{ color: "var(--text-primary)" }}>
                    {cmd.name}
                  </span>
                  <span className="truncate text-[11.5px]" style={{ color: "var(--text-secondary)" }}>
                    {cmd.description}
                  </span>
                </button>
              ))}

            {mentionMode === "file" &&
              fileResults.map((f, idx) => (
                <button
                  key={f.abs_path}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyMention(`@${f.rel_path}`);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs cursor-pointer transition-colors"
                  style={{
                    background: idx === activeIdx ? "var(--bg-active)" : "transparent",
                  }}
                >
                  <FileCode2 className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent-bright)" }} />
                  <span className="font-mono truncate" style={{ color: "var(--text-primary)" }}>
                    {f.rel_path}
                  </span>
                </button>
              ))}
          </div>
        )}

        {/* Composer Card */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className="rounded-2xl border transition-all duration-150"
          style={{
            background: "var(--bg-glass)",
            borderColor: dragActive
              ? "var(--accent-cyan)"
              : focused
                ? "var(--border-accent)"
                : "var(--border-default)",
            boxShadow: focused
              ? "0 0 0 3px var(--accent-glow), var(--shadow-card)"
              : "var(--shadow-card)",
          }}
        >
          <textarea
            ref={textareaRef}
            rows={isCentered ? 2 : 1}
            value={value}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onPaste={handlePaste}
            onChange={(e) => {
              onChange(e.target.value);
              detectMention(e.target.value, e.target.selectionStart);
            }}
            onKeyDown={handleKeyDown}
            placeholder={isCentered ? "" : "…"}
            className="w-full resize-none bg-transparent outline-none px-4 pt-3.5 pb-2 text-[15.5px] leading-[1.64] max-h-[220px]"
            style={{ color: "var(--text-primary)" }}
          />

          {/* Bottom Controls Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Model Picker */}
              <div className="relative" ref={modelMenuRef}>
                <button
                  type="button"
                  onClick={() => setModelOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-xs cursor-pointer transition-colors"
                  style={{
                    background: "var(--bg-surface)",
                    borderColor: modelOpen ? "var(--border-accent)" : "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  <Cpu className="w-3.5 h-3.5" style={{ color: "var(--accent-cyan)" }} />
                  <span className="max-w-[165px] truncate font-medium">{currentModelLabel}</span>
                  <ChevronDown className="w-3 h-3 opacity-60" />
                </button>

                {modelOpen && (
                  <div
                    className={
                      isCentered
                        ? "absolute top-full left-0 mt-2 w-80 max-w-[90vw] rounded-2xl border p-2 z-50 animate-fade-in"
                        : "absolute bottom-full left-0 mb-2 w-80 max-w-[90vw] rounded-2xl border p-2 z-50 animate-fade-in"
                    }
                    style={{
                      background: "var(--bg-elevated)",
                      borderColor: "var(--border-default)",
                      boxShadow: "var(--shadow-pop)",
                    }}
                  >
                    <div
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border mb-2"
                      style={{
                        background: "var(--bg-surface)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <Search className="w-3.5 h-3.5" style={{ color: "var(--text-muted)" }} />
                      <input
                        autoFocus
                        type="text"
                        value={modelFilter}
                        onChange={(e) => setModelFilter(e.target.value)}
                        placeholder="筛选模型…"
                        className="w-full bg-transparent outline-none text-xs"
                        style={{ color: "var(--text-primary)" }}
                      />
                    </div>
                    <div
                      className={
                        isCentered
                          ? "max-h-[min(15rem,32vh)] overflow-y-auto space-y-2 pr-0.5"
                          : "max-h-72 overflow-y-auto space-y-2 pr-0.5"
                      }
                    >
                      {groupedModels.map(([group, list]) => (
                        <div key={group}>
                          <div
                            className="px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {group}
                          </div>
                          <div className="space-y-0.5 mt-0.5">
                            {list.map((m) => {
                              const active = m.id === selectedModel;
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => {
                                    onSelectModel(m.id);
                                    setModelOpen(false);
                                    setModelFilter("");
                                  }}
                                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-left cursor-pointer transition-colors"
                                  style={{
                                    background: active ? "var(--bg-active)" : "transparent",
                                    color: active ? "var(--accent-bright)" : "var(--text-primary)",
                                  }}
                                >
                                  <span className="truncate font-medium">{m.label}</span>
                                  <span className="text-[10px] font-mono opacity-55 ml-2 shrink-0">
                                    {m.id.split("-").slice(-1)[0]}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Effort Picker */}
              <div
                className="inline-flex items-center gap-1 px-2 py-1 rounded-xl border text-xs"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                <Gauge className="w-3.5 h-3.5" style={{ color: "var(--think)" }} />
                <select
                  value={effort}
                  onChange={(e) => onSelectEffort(e.target.value)}
                  className="bg-transparent outline-none text-xs cursor-pointer"
                  style={{ color: "var(--text-primary)" }}
                  title="推理深度 (Effort)"
                >
                  {EFFORT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id} style={{ background: "var(--bg-elevated)" }}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Permission Mode Picker */}
              <div
                className="inline-flex items-center gap-1 px-2 py-1 rounded-xl border text-xs"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                <ShieldCheck
                  className="w-3.5 h-3.5"
                  style={{ color: mode === "bypass" ? "var(--ok)" : "var(--warn)" }}
                />
                <select
                  value={mode}
                  onChange={(e) => onSelectMode(e.target.value as PermissionMode)}
                  className="bg-transparent outline-none text-xs cursor-pointer"
                  style={{ color: "var(--text-primary)" }}
                  title="执行权限模式"
                >
                  {MODE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id} style={{ background: "var(--bg-elevated)" }}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Right Action Buttons */}
            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) uploadFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                title="上传文件或图片到当前工作区"
                className="p-2 rounded-xl border cursor-pointer transition-colors"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Paperclip className="w-4 h-4" />
                )}
              </button>

              {streaming ? (
                <button
                  type="button"
                  onClick={onAbort}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer transition-transform active:scale-95"
                  style={{
                    background: "linear-gradient(135deg, #ef4444, #f97316)",
                    boxShadow: "0 4px 16px rgba(239, 68, 68, 0.35)",
                  }}
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  停止
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!value.trim()}
                  onClick={() => value.trim() && onSend(value.trim())}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                  style={{
                    background: "linear-gradient(135deg, var(--accent), var(--accent-cyan))",
                    boxShadow: value.trim() ? "0 4px 16px var(--accent-glow)" : "none",
                  }}
                >
                  <Send className="w-3.5 h-3.5" />
                  发送
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
