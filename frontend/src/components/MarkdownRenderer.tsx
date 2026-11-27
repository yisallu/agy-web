import React, { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import hljs from "highlight.js/lib/common";
import { Check, Copy } from "lucide-react";

interface CodeBlockProps {
  className?: string;
  children?: React.ReactNode;
}

const CodeBlock: React.FC<CodeBlockProps> = ({ className, children }) => {
  const [copied, setCopied] = useState(false);
  const raw = String(children ?? "").replace(/\n$/, "");
  const match = /language-([\w-+#.]+)/.exec(className || "");
  const lang = match ? match[1] : "";
  const isBlock = Boolean(match) || raw.includes("\n");

  const highlighted = useMemo(() => {
    if (!isBlock) return "";
    try {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(raw, { language: lang, ignoreIllegals: true }).value;
      }
      return hljs.highlightAuto(raw).value;
    } catch {
      return raw
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    }
  }, [raw, lang, isBlock]);

  if (!isBlock) {
    return <code>{children}</code>;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(raw);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="my-3 overflow-hidden rounded-xl border"
      style={{
        background: "var(--bg-code)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div
        className="flex items-center justify-between px-3.5 py-1.5 text-xs border-b select-none"
        style={{
          background: "var(--bg-code-header)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-muted)",
        }}
      >
        <span className="font-mono uppercase tracking-wider text-[11px]">
          {lang || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] transition-colors cursor-pointer"
          style={{ color: copied ? "var(--ok)" : "var(--text-secondary)" }}
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? "已复制" : "复制"}
        </button>
      </div>
      <pre className="m-0 p-3.5 overflow-x-auto text-[12.8px] leading-[1.65] font-mono">
        <code
          className="hljs"
          dangerouslySetInnerHTML={{ __html: highlighted }}
        />
      </pre>
    </div>
  );
};

interface MarkdownRendererProps {
  content: string;
  streaming?: boolean;
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = React.memo(
  ({ content, streaming }) => {
    return (
      <div className="agy-markdown">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            code({ className, children, ...props }) {
              return (
                <CodeBlock className={className} {...props}>
                  {children}
                </CodeBlock>
              );
            },
            pre({ children }) {
              return <>{children}</>;
            },
            a({ href, children }) {
              return (
                <a href={href} target="_blank" rel="noreferrer">
                  {children}
                </a>
              );
            },
          }}
        >
          {content}
        </ReactMarkdown>
        {streaming && <span className="streaming-caret" />}
      </div>
    );
  }
);
