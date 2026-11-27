import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  FolderOpen,
  GitBranch,
  Terminal,
  Code2,
  FileSearch,
  Sparkles,
  Loader2,
} from "lucide-react";
import type { ChatMessage, GitStatusResponse } from "../types";
import { MessageItem } from "./MessageItem";

interface ChatCanvasProps {
  messages: ChatMessage[];
  loading: boolean;
  streaming: boolean;
  statusText?: string;
  cwd: string;
  gitStatus: GitStatusResponse | null;
  showBackendModel: boolean;
  onQuickPrompt: (prompt: string) => void;
  onEditResend: (messageId: string, newContent: string) => void;
  onOpenDirPicker: () => void;
}

const QUICK_CARDS = [
  {
    icon: FileSearch,
    title: "剖析当前项目架构",
    desc: "梳理目录结构、关键入口、依赖与运行方式",
    prompt: "请快速梳理当前工作区的项目目录结构、核心入口与运行方式，给出简明概览。",
  },
  {
    icon: Terminal,
    title: "巡检系统与服务状态",
    desc: "查看负载、磁盘、内存与活跃服务健康状况",
    prompt: "帮我检查当前主机的 CPU/内存/磁盘占用以及关键后台服务运行状态，汇总异常项。",
  },
  {
    icon: Code2,
    title: "代码审查与重构建议",
    desc: "扫描近期改动，发现潜在 Bug 与优化点",
    prompt: "检查当前仓库最近的 Git 变更与关键代码，指出潜在 Bug、安全隐患和重构建议。",
  },
  {
    icon: Sparkles,
    title: "直接进入规划模式 (/plan)",
    desc: "先对齐方案细节，再逐步落地实现",
    prompt: "/plan ",
    fillOnly: true,
  },
];

export const ChatCanvas: React.FC<ChatCanvasProps> = ({
  messages,
  loading,
  streaming,
  statusText,
  cwd,
  gitStatus,
  showBackendModel,
  onQuickPrompt,
  onEditResend,
  onOpenDirPicker,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const [showScrollBtn, setShowScrollBtn] = useState(false);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickRef.current = dist < 110;
    setShowScrollBtn(dist > 260);
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stickRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, streaming]);

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  if (loading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6">
        <Loader2 className="w-6 h-6 animate-spin" style={{ color: "var(--accent-cyan)" }} />
        <div className="text-xs" style={{ color: "var(--text-muted)" }}>
          正在加载原生 Antigravity 会话记录…
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 relative min-h-0 flex flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-3 sm:px-6 py-5"
      >
        {messages.length === 0 ? (
          <div className="max-w-[760px] mx-auto min-h-full flex flex-col items-center justify-center py-8 animate-fade-in">
            {/* Hero Emblem */}
            <div className="relative mb-5">
              <div
                className="absolute -inset-4 rounded-full blur-2xl opacity-45"
                style={{
                  background: "radial-gradient(circle, var(--accent), var(--accent-cyan) 60%, transparent)",
                }}
              />
              <div
                className="relative w-14 h-14 rounded-2xl flex items-center justify-center border"
                style={{
                  background: "linear-gradient(135deg, var(--accent), var(--accent-cyan))",
                  borderColor: "rgba(255,255,255,0.22)",
                  boxShadow: "0 12px 32px var(--accent-glow)",
                }}
              >
                <svg viewBox="0 0 24 24" className="w-8 h-8 text-white" fill="currentColor">
                  <path d="M12 3L20.5 19.5H15.6L12 12.2L8.4 19.5H3.5L12 3Z" />
                  <circle cx="12" cy="18.6" r="1.9" />
                </svg>
              </div>
            </div>

            <h1 className="hero-title text-2xl sm:text-[30px] text-center mb-2">
              Antigravity Web 工作台
            </h1>
            <p
              className="text-[13px] sm:text-[14px] text-center max-w-md mb-5 leading-relaxed tracking-[-0.008em]"
              style={{ color: "var(--text-secondary)" }}
            >
              原生直驱 <code className="font-mono text-[12.5px]">agy</code> CLI 引擎 · 实时流式思考与工具调用 · 随时接管终端历史会话
            </p>

            {/* Current Workspace Card */}
            <button
              type="button"
              onClick={onOpenDirPicker}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs mb-7 cursor-pointer transition-all hover:scale-[1.01]"
              style={{
                background: "var(--bg-surface)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            >
              <FolderOpen className="w-4 h-4 shrink-0" style={{ color: "var(--accent-cyan)" }} />
              <span className="font-mono">{cwd}</span>
              {gitStatus?.is_repo && gitStatus.branch && (
                <span
                  className="inline-flex items-center gap-1 pl-2 ml-1 border-l font-mono"
                  style={{ borderColor: "var(--border-subtle)", color: "var(--ok)" }}
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  {gitStatus.branch}
                </span>
              )}
              <span
                className="text-[11px] px-1.5 py-0.5 rounded-md ml-1"
                style={{ background: "var(--bg-elevated)", color: "var(--text-muted)" }}
              >
                切换
              </span>
            </button>

            {/* Starter Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
              {QUICK_CARDS.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.title}
                    type="button"
                    onClick={() => onQuickPrompt(card.prompt)}
                    className="group text-left p-4 rounded-2xl border transition-all cursor-pointer hover:-translate-y-0.5"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <div className="flex items-center gap-2.5 mb-1.5">
                      <span
                        className="w-7 h-7 rounded-lg flex items-center justify-center"
                        style={{
                          background: "var(--bg-active)",
                          color: "var(--accent-bright)",
                        }}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <span className="font-display text-[13.5px] font-semibold tracking-[-0.016em]">{card.title}</span>
                    </div>
                    <p className="text-xs leading-relaxed m-0" style={{ color: "var(--text-secondary)" }}>
                      {card.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="max-w-[880px] mx-auto space-y-5 pb-6">
            {messages.map((msg) => (
              <MessageItem
                key={msg.id}
                message={msg}
                canEdit={!streaming}
                showBackendModel={showBackendModel}
                onEditResend={onEditResend}
              />
            ))}
            {statusText && (
              <div
                className="text-center text-xs py-1.5 px-3 rounded-full mx-auto w-fit border"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                {statusText}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Floating Scroll-to-Bottom Button */}
      {showScrollBtn && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-4 right-6 w-9 h-9 rounded-full border flex items-center justify-center cursor-pointer transition-all hover:scale-105 z-20"
          style={{
            background: "var(--bg-elevated)",
            borderColor: "var(--border-default)",
            color: "var(--text-primary)",
            boxShadow: "var(--shadow-card)",
          }}
          title="回到底部"
        >
          <ArrowDown className="w-4 h-4" />
        </button>
      )}
    </div>
  );
};
