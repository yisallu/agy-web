import React, { useMemo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import hljs from "highlight.js/lib/common";
import { Check, Copy } from "lucide-react";

interface CodeBlockProps {
  className?: string;
  children?: React.ReactNode;
  streaming?: boolean;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const CodeBlock: React.FC<CodeBlockProps> = React.memo(({ className, children, streaming }) => {
  const [copied, setCopied] = useState(false);
  const raw = String(children ?? "").replace(/\n$/, "");
  const match = /language-([\w-+#.]+)/.exec(className || "");
  const lang = match ? match[1] : "";
  const isBlock = Boolean(match) || raw.includes("\n");

  const highlighted = useMemo(() => {
    if (!isBlock) return "";
    // Avoid expensive syntax highlighting on every chunk during active streaming when language is unknown or block is huge
    if (streaming && (!lang || raw.length > 12000)) {
      return escapeHtml(raw);
    }
    try {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(raw, { language: lang, ignoreIllegals: true }).value;
      }
      if (raw.length > 20000) {
        return escapeHtml(raw);
      }
      return hljs.highlightAuto(raw).value;
    } catch {
      return escapeHtml(raw);
    }
  }, [raw, lang, isBlock, streaming]);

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
      <pre className="m-0 p-3.5 overflow-x-auto text-[13.5px] leading-[1.65] font-mono">
        <code
          className="hljs"
          dangerouslySetInnerHTML={{ __html: highlighted }}
        />
      </pre>
    </div>
  );
});

const REMARK_PLUGINS = [remarkGfm];

const MD_COMPONENTS_STATIC: Components = {
  code({ className, children }) {
    return (
      <CodeBlock className={className} streaming={false}>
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
};

const MD_COMPONENTS_STREAMING: Components = {
  code({ className, children }) {
    return (
      <CodeBlock className={className} streaming={true}>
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
          remarkPlugins={REMARK_PLUGINS}
          components={streaming ? MD_COMPONENTS_STREAMING : MD_COMPONENTS_STATIC}
        >
          {content}
        </ReactMarkdown>
        {streaming && <span className="streaming-caret" />}
      </div>
    );
  }
);
