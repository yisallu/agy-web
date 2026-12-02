import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Brain,
  ChevronRight,
  Copy,
  Check,
  Sparkles,
  User,
  Pencil,
  AlertTriangle,
  Clock,
  Cpu,
  Zap,
  ArrowDown,
  Send,
  X,
  Server,
} from "lucide-react";
import type { ChatMessage } from "../types";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { ToolCallCard } from "./ToolCallCard";

function formatTokens(n?: number): string {
  if (!n) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function estimateStrTokens(s?: string): number {
  if (!s) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk++;
    } else {
      other++;
    }
  }
  return Math.round(cjk * 0.72 + other * 0.28);
}

function speedColor(tps: number): string {
  if (tps >= 50) return "#0ea5e9";
  if (tps >= 30) return "#10b981";
  if (tps >= 15) return "#f59e0b";
  return "#f43f5e";
}

function isVariantOrDowngraded(requested?: string, actual?: string): boolean {
  if (!actual) return false;
  const a = actual.toLowerCase();
  // Common slowed / variant / test suffixes or clear mismatch from requested family
  if (/(-n|-slow|-lite|-mini|-preview|-exp|-test|-fallback)$/.test(a)) {
    return true;
  }
  if (!requested) return false;
  const r = requested
    .toLowerCase()
    .replace(/-(low|medium|high|xhigh|max|thinking)$/, "");
  return !a.startsWith(r) && !r.startsWith(a);
}

interface MessageItemProps {
  message: ChatMessage;
  canEdit?: boolean;
  showBackendModel?: boolean;
  onEditResend?: (messageId: string, newContent: string) => void;
}

export const MessageItem: React.FC<MessageItemProps> = React.memo(
  ({ message, canEdit = true, showBackendModel = false, onEditResend }) => {
    const [copied, setCopied] = useState(false);
    const [copiedBackend, setCopiedBackend] = useState(false);
    const [thinkOpen, setThinkOpen] = useState(false);
    const [editing, setEditing] = useState(false);
    const [editDraft, setEditDraft] = useState(message.content || "");
    const [nowTick, setNowTick] = useState(() => Date.now());
    const [smoothTps, setSmoothTps] = useState<number | null>(null);

  const isStreaming = message.status === "STREAMING";
  const isUser = message.role === "user";

  const estTokens = useMemo(() => {
    if (!isStreaming) return 0;
    return (
      estimateStrTokens(message.content) +
      estimateStrTokens(message.thinking) +
      (message.tools ? message.tools.length * 18 : 0)
    );
  }, [isStreaming, message.content, message.thinking, message.tools?.length]);
  const latestTokensRef = useRef(0);
  latestTokensRef.current = estTokens;
  const samplesRef = useRef<{ t: number; tok: number }[]>([]);
  const firstTokTimeRef = useRef<number | null>(null);

  // Low-overhead 500ms sliding-window speedometer while streaming (pauses when tab hidden)
  useEffect(() => {
    if (!isStreaming) {
      samplesRef.current = [];
      firstTokTimeRef.current = null;
      setSmoothTps(null);
      return;
    }
    const timer = setInterval(() => {
      if (document.hidden) return;
      const now = Date.now();
      setNowTick(now);
      const tok = latestTokensRef.current;
      if (tok <= 0) return;

      if (firstTokTimeRef.current === null) {
        firstTokTimeRef.current = now;
      }
      const arr = samplesRef.current;
      arr.push({ t: now, tok });
      // Keep 3s rolling window
      const cutoff = now - 3000;
      while (arr.length > 2 && arr[0].t < cutoff) {
        arr.shift();
      }
      const oldest = arr[0];
      const dt = (now - oldest.t) / 1000;
      const dTok = tok - oldest.tok;
      let instant: number | null = null;
      if (dt >= 0.4 && dTok > 0) {
        instant = dTok / dt;
      } else {
        const totalDt = (now - firstTokTimeRef.current) / 1000;
        if (totalDt >= 0.3) {
          instant = tok / totalDt;
        }
      }
      if (instant !== null && Number.isFinite(instant)) {
        setSmoothTps((prev) => (prev === null ? instant : prev * 0.55 + instant! * 0.45));
      }
    }, 500);
    return () => clearInterval(timer);
  }, [isStreaming]);

  const copyContent = async () => {
    try {
      await navigator.clipboard.writeText(message.content || "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  if (isUser) {
    const submitEdit = () => {
      const trimmed = editDraft.trim();
      if (!trimmed || !onEditResend) return;
      setEditing(false);
      onEditResend(message.id, trimmed);
    };

    if (editing) {
      return (
        <div className="flex justify-end animate-fade-in">
          <div
            className="w-full max-w-[88%] md:max-w-[82%] rounded-2xl border p-3 space-y-2.5"
            style={{
              background: "var(--bg-elevated)",
              borderColor: "var(--border-accent)",
              boxShadow: "0 0 0 3px var(--accent-glow)",
            }}
          >
            <textarea
              autoFocus
              rows={Math.min(Math.max(editDraft.split("\n").length, 2), 10)}
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setEditing(false);
                  setEditDraft(message.content || "");
                } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  submitEdit();
                }
              }}
              className="w-full bg-transparent outline-none resize-y text-[15.5px] leading-[1.68] tracking-[-0.011em]"
              style={{ color: "var(--text-primary)" }}
            />
            <div className="flex items-center justify-between gap-2 pt-1 border-t" style={{ borderColor: "var(--border-subtle)" }}>
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                保存后将从此条起重新生成回复 · Ctrl+Enter 提交
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setEditDraft(message.content || "");
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs cursor-pointer"
                  style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                >
                  <X className="w-3.5 h-3.5" />
                  取消
                </button>
                <button
                  type="button"
                  disabled={!editDraft.trim()}
                  onClick={submitEdit}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold text-white cursor-pointer disabled:opacity-45"
                  style={{
                    background: "linear-gradient(135deg, var(--accent), var(--accent-cyan))",
                  }}
                >
                  <Send className="w-3.5 h-3.5" />
                  保存并重新生成
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="flex justify-end animate-fade-in group">
        <div className="max-w-[85%] md:max-w-[78%] flex flex-col items-end gap-1">
          <div
            className="rounded-2xl rounded-tr-md px-4 py-3 border text-[15.5px] leading-[1.68] tracking-[-0.011em] whitespace-pre-wrap break-words"
            style={{
              background: "var(--bg-user-bubble)",
              borderColor: "var(--border-accent)",
              color: "var(--text-primary)",
            }}
          >
            {message.content}
          </div>
          <div className="flex items-center gap-2.5 px-1 opacity-0 group-hover:opacity-100 transition-opacity">
            {canEdit && onEditResend && (
              <button
                type="button"
                onClick={() => {
                  setEditDraft(message.content || "");
                  setEditing(true);
                }}
                className="inline-flex items-center gap-1 text-[11px] cursor-pointer hover:underline"
                style={{ color: "var(--accent-bright)" }}
              >
                <Pencil className="w-3 h-3" />
                编辑
              </button>
            )}
            <button
              type="button"
              onClick={copyContent}
              className="inline-flex items-center gap-1 text-[11px] cursor-pointer hover:underline"
              style={{ color: "var(--text-muted)" }}
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copied ? "已复制" : "复制"}
            </button>
            <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: "var(--text-muted)" }}>
              <User className="w-3 h-3" />你
            </span>
          </div>
        </div>
      </div>
    );
  }

  const tools = (message.tools || []).filter((t) => t.name !== "update_focus");
  const hasThinking = Boolean(message.thinking && message.thinking.trim());
  const usage = message.usage;
  // In agy CLI/ACP, input_tokens is uncached new input; total prompt input = input_tokens + cache_read_tokens
  const uncachedIn = usage?.input_tokens || 0;
  const cachedIn = usage?.cache_read_tokens || 0;
  const totalPromptIn = uncachedIn + cachedIn;
  const cacheRate = totalPromptIn > 0 && cachedIn > 0 ? Math.round((cachedIn / totalPromptIn) * 100) : 0;

  return (
    <div className="flex items-start gap-3 animate-fade-in group">
      {/* Assistant Emblem */}
      <div
        className="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center border mt-0.5"
        style={{
          background:
            "linear-gradient(135deg, rgba(99, 102, 241, 0.22), rgba(56, 189, 248, 0.16))",
          borderColor: "var(--border-accent)",
          color: "var(--accent-bright)",
        }}
      >
        <Sparkles className="w-4 h-4" />
      </div>

      <div className="flex-1 min-w-0 space-y-2.5">
        {/* Header Metadata Row */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-display font-semibold tracking-[-0.02em]" style={{ color: "var(--text-strong)" }}>
            Antigravity
          </span>
          {message.model && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[11px] border"
              style={{
                background: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
              title={
                message.backend_model
                  ? `前端所选: ${message.model}\n真实后端: ${message.backend_model}${message.model_enum ? ` (${message.model_enum})` : ""}`
                  : `前端所选模型: ${message.model}`
              }
            >
              <Cpu className="w-3 h-3" style={{ color: "var(--accent-cyan)" }} />
              {message.model}
            </span>
          )}
          {showBackendModel && message.backend_model && (() => {
            const flagged = isVariantOrDowngraded(message.model, message.backend_model);
            const tip = [
              `真实后端端点模型: ${message.backend_model}`,
              message.model_enum ? `内部枚举: ${message.model_enum}` : "",
              message.backend_display_name ? `展示名: ${message.backend_display_name}` : "",
              "点击复制真实模型 ID",
            ]
              .filter(Boolean)
              .join("\n");
            return (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const txt = message.model_enum
                      ? `${message.backend_model} (${message.model_enum})`
                      : message.backend_model!;
                    await navigator.clipboard.writeText(txt);
                    setCopiedBackend(true);
                    setTimeout(() => setCopiedBackend(false), 1400);
                  } catch {
                    // ignore
                  }
                }}
                title={tip}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[11px] border cursor-pointer transition-colors"
                style={{
                  background: flagged ? "rgba(251, 191, 36, 0.12)" : "rgba(52, 211, 153, 0.1)",
                  borderColor: flagged ? "rgba(251, 191, 36, 0.42)" : "rgba(52, 211, 153, 0.35)",
                  color: flagged ? "var(--warn)" : "var(--ok)",
                }}
              >
                <Server className="w-3 h-3 shrink-0" />
                <span>{copiedBackend ? "已复制" : message.backend_model}</span>
                {message.model_enum && !copiedBackend && (
                  <span className="opacity-70 text-[10px]">
                    · {message.model_enum.replace("MODEL_PLACEHOLDER_", "")}
                  </span>
                )}
              </button>
            );
          })()}
          {isStreaming && (
            <>
              <span
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium"
                style={{
                  background: "var(--bg-active)",
                  color: "var(--accent-bright)",
                }}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ background: "var(--accent-cyan)" }}
                />
                执行中
              </span>
              {estTokens > 0 ? (
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                  <span
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    <ArrowDown className="w-3 h-3" style={{ color: "var(--accent-cyan)" }} />
                    {estTokens}
                  </span>
                  {smoothTps !== null && smoothTps > 0 && (
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold text-white transition-colors duration-200"
                      style={{ background: speedColor(smoothTps) }}
                    >
                      <Zap className="w-3 h-3" />
                      {smoothTps.toFixed(1)} t/s
                    </span>
                  )}
                  {typeof message.ttft_seconds === "number" && (
                    <span style={{ color: "var(--text-muted)" }}>
                      TTFT {message.ttft_seconds.toFixed(1)}s
                    </span>
                  )}
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[11px] border"
                  style={{
                    background: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-muted)",
                  }}
                >
                  <Clock className="w-3 h-3" />
                  思考中{" "}
                  {message.stream_started_at
                    ? `${Math.max(0, (nowTick - message.stream_started_at) / 1000).toFixed(1)}s`
                    : "…"}
                </span>
              )}
            </>
          )}
          {message.status === "ABORTED" && (
            <span
              className="px-2 py-0.5 rounded-full text-[11px]"
              style={{ background: "rgba(251, 191, 36, 0.14)", color: "var(--warn)" }}
            >
              已手动中止
            </span>
          )}
        </div>

        {/* Collapsible Thinking Chain */}
        {hasThinking && (
          <div
            className="rounded-xl border overflow-hidden"
            style={{
              background: "var(--bg-surface)",
              borderColor: isStreaming ? "rgba(192, 132, 252, 0.35)" : "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              onClick={() => setThinkOpen((v) => !v)}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs text-left cursor-pointer transition-colors"
              style={{ background: thinkOpen ? "var(--bg-hover)" : "transparent" }}
            >
              <ChevronRight
                className={`w-3.5 h-3.5 transition-transform ${thinkOpen ? "rotate-90" : ""}`}
                style={{ color: "var(--text-muted)" }}
              />
              <Brain className="w-3.5 h-3.5" style={{ color: "var(--think)" }} />
              <span className="font-medium" style={{ color: "var(--think)" }}>
                {isStreaming && !message.content ? "正在深度思考…" : "思考过程"}
              </span>
              <span className="text-[11px] ml-auto font-mono" style={{ color: "var(--text-muted)" }}>
                {message.thinking!.length} 字
              </span>
            </button>
            {thinkOpen && (
              <div
                className="px-3.5 py-2.5 border-t text-xs leading-relaxed whitespace-pre-wrap max-h-72 overflow-y-auto"
                style={{
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-secondary)",
                  background: "var(--bg-code)",
                }}
              >
                {message.thinking}
              </div>
            )}
          </div>
        )}

        {/* Tool Calls */}
        {tools.length > 0 && (
          <div className="space-y-1.5">
            {tools.map((t) => (
              <ToolCallCard key={t.id} tool={t} />
            ))}
          </div>
        )}

        {/* Main Markdown Response */}
        {(message.content || isStreaming) && (
          <div
            className="rounded-2xl rounded-tl-md px-4 py-3.5 border"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            {message.content ? (
              <MarkdownRenderer content={message.content} streaming={isStreaming} />
            ) : (
              <div className="flex items-center gap-2 text-xs" style={{ color: "var(--text-muted)" }}>
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ background: "var(--accent-cyan)" }}
                />
                等待模型响应…
              </div>
            )}
          </div>
        )}

        {/* Error Box */}
        {message.error && (
          <div
            className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 border text-xs leading-relaxed"
            style={{
              background: "rgba(248, 113, 113, 0.08)",
              borderColor: "rgba(248, 113, 113, 0.35)",
              color: "var(--err)",
            }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="whitespace-pre-wrap break-all">{message.error}</span>
          </div>
        )}

        {/* Footer Actions & Token Metrics */}
        {!isStreaming && (
          <div
            className="flex flex-wrap items-center gap-3 px-1 text-[11px]"
            style={{ color: "var(--text-muted)" }}
          >
            {message.content && (
              <button
                type="button"
                onClick={copyContent}
                className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                style={{ color: copied ? "var(--ok)" : "var(--text-muted)" }}
              >
                {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copied ? "已复制" : "复制回复"}
              </button>
            )}
            {typeof message.tokens_per_sec === "number" && message.tokens_per_sec > 0 && (
              <span
                className="inline-flex items-center gap-1 font-mono font-semibold px-2 py-0.5 rounded-md text-white"
                style={{ background: speedColor(message.tokens_per_sec) }}
                title="精确生成速率 (Output Tokens / 生成耗时)"
              >
                <Zap className="w-3 h-3" />
                {message.tokens_per_sec.toFixed(1)} t/s
              </span>
            )}
            {typeof message.ttft_seconds === "number" && message.ttft_seconds > 0 && (
              <span className="font-mono" title="首字响应延迟 (Time to First Token)">
                TTFT {message.ttft_seconds.toFixed(1)}s
              </span>
            )}
            {typeof message.duration_seconds === "number" && message.duration_seconds > 0 && (
              <span className="inline-flex items-center gap-1 font-mono">
                <Clock className="w-3 h-3" />
                {message.duration_seconds.toFixed(1)}s
              </span>
            )}
            {usage && (totalPromptIn > 0 || usage.output_tokens) ? (
              <span
                className="font-mono"
                title={`总输入: ${totalPromptIn.toLocaleString()} (未缓存新输入 ${uncachedIn.toLocaleString()} + 缓存命中 ${cachedIn.toLocaleString()}) · 输出: ${(usage.output_tokens || 0).toLocaleString()}`}
              >
                总入 {formatTokens(totalPromptIn)}
                {cacheRate > 0 ? ` (缓存 ${cacheRate}%)` : ""} · 出 {formatTokens(usage.output_tokens)}
                {usage.thinking_tokens ? ` · 思考 ${formatTokens(usage.thinking_tokens)}` : ""}
              </span>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
});
