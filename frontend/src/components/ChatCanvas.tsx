import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, Loader2 } from "lucide-react";
import type { ChatMessage } from "../types";
import { MessageItem } from "./MessageItem";

interface ChatCanvasProps {
  messages: ChatMessage[];
  loading: boolean;
  streaming: boolean;
  statusText?: string;
  showBackendModel: boolean;
  onEditResend: (messageId: string, newContent: string) => void;
  isEmptyHome?: boolean;
}

export const ChatCanvas: React.FC<ChatCanvasProps> = React.memo(({
  messages,
  loading,
  streaming,
  statusText,
  showBackendModel,
  onEditResend,
  isEmptyHome,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const rafScrollRef = useRef<number | null>(null);
  const [showScrollBtn, setShowScrollBtn] = useState(false);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickRef.current = dist < 110;
    const shouldShow = dist > 260;
    setShowScrollBtn((prev) => (prev === shouldShow ? prev : shouldShow));
  };

  useEffect(() => {
    if (!stickRef.current || document.hidden) return;
    if (rafScrollRef.current !== null) return;
    rafScrollRef.current = requestAnimationFrame(() => {
      rafScrollRef.current = null;
      const el = scrollRef.current;
      if (el && stickRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    });
  }, [messages, streaming]);

  useEffect(() => {
    return () => {
      if (rafScrollRef.current !== null) {
        cancelAnimationFrame(rafScrollRef.current);
      }
    };
  }, []);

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

  if (isEmptyHome || messages.length === 0) {
    return null;
  }

  return (
    <div className="flex-1 relative min-h-0 flex flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-3 sm:px-6 py-5"
      >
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
});
