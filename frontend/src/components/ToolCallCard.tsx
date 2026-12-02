import React, { useState } from "react";
import {
  Terminal,
  FileText,
  FilePenLine,
  Search,
  Globe,
  FolderOpen,
  Bot,
  Wrench,
  ChevronRight,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import type { ToolCallItem } from "../types";

function getToolMeta(tool: ToolCallItem) {
  const name = tool.name || "tool";
  const p = tool.parameters || {};
  const str = (keys: string[]) => {
    for (const k of keys) {
      const v = p[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  };

  if (name === "run_command" || name === "bash") {
    const cmd = str(["CommandLine", "command", "cmd"]);
    return {
      icon: Terminal,
      label: "执行命令",
      summary: cmd ? `$ ${cmd}` : "shell command",
      accent: "var(--accent-cyan)",
    };
  }
  if (name === "view_file" || name === "read_file") {
    const path = str(["AbsolutePath", "Path", "path", "file"]);
    return {
      icon: FileText,
      label: "读取文件",
      summary: path || "file",
      accent: "var(--accent-bright)",
    };
  }
  if (
    name === "write_to_file" ||
    name === "write_file" ||
    name === "replace_file_content" ||
    name === "multi_replace_file_content" ||
    name === "edit_file"
  ) {
    const path = str(["TargetFile", "Path", "path", "file"]);
    return {
      icon: FilePenLine,
      label: name.includes("write") ? "写入文件" : "编辑文件",
      summary: path || "file edit",
      accent: "var(--ok)",
    };
  }
  if (name === "grep_search" || name === "find_by_name") {
    const q = str(["Query", "Pattern", "query", "SearchPath"]);
    return {
      icon: Search,
      label: name === "grep_search" ? "代码检索" : "查找文件",
      summary: q || "search",
      accent: "var(--warn)",
    };
  }
  if (name === "list_dir") {
    const dir = str(["DirectoryPath", "path"]);
    return {
      icon: FolderOpen,
      label: "浏览目录",
      summary: dir || ".",
      accent: "var(--text-secondary)",
    };
  }
  if (name === "search_web" || name === "read_url_content") {
    const q = str(["query", "Url", "url"]);
    return {
      icon: Globe,
      label: name === "search_web" ? "联网搜索" : "读取网页",
      summary: q || "web",
      accent: "var(--accent-cyan)",
    };
  }
  if (name.includes("subagent")) {
    const role = str(["Role", "TypeName", "Prompt"]);
    return {
      icon: Bot,
      label: "子代理",
      summary: role || name,
      accent: "var(--think)",
    };
  }
  const firstVal = Object.values(p).find((v) => typeof v === "string" && v.trim()) as
    | string
    | undefined;
  return {
    icon: Wrench,
    label: name,
    summary: firstVal ? firstVal.slice(0, 80) : "",
    accent: "var(--text-secondary)",
  };
}

export const ToolCallCard: React.FC<{ tool: ToolCallItem }> = React.memo(({ tool }) => {
  const [open, setOpen] = useState(false);
  const meta = getToolMeta(tool);
  const Icon = meta.icon;
  const isActive = tool.status === "ACTIVE";
  const isError = tool.status === "ERROR" || Boolean(tool.error);

  const paramKeys = Object.keys(tool.parameters || {});
  const hasDetails = paramKeys.length > 0 || Boolean(tool.output) || Boolean(tool.error);

  return (
    <div
      className="rounded-xl border transition-colors overflow-hidden"
      style={{
        background: "var(--bg-surface)",
        borderColor: isError
          ? "rgba(248, 113, 113, 0.35)"
          : isActive
            ? "var(--border-accent)"
            : "var(--border-subtle)",
      }}
    >
      <button
        type="button"
        onClick={() => hasDetails && setOpen((v) => !v)}
        className="w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors cursor-pointer"
        style={{ background: open ? "var(--bg-hover)" : "transparent" }}
      >
        <ChevronRight
          className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
            open ? "rotate-90" : ""
          }`}
          style={{ color: "var(--text-muted)", opacity: hasDetails ? 1 : 0.25 }}
        />
        <span
          className="inline-flex items-center justify-center w-6 h-6 rounded-lg shrink-0"
          style={{
            background: "var(--bg-elevated)",
            color: meta.accent,
          }}
        >
          <Icon className="w-3.5 h-3.5" />
        </span>

        <span
          className="text-xs font-medium shrink-0"
          style={{ color: "var(--text-primary)" }}
        >
          {meta.label}
        </span>

        {meta.summary && (
          <span
            className="text-xs font-mono truncate flex-1 min-w-0"
            style={{ color: "var(--text-secondary)" }}
            title={meta.summary}
          >
            {meta.summary}
          </span>
        )}

        <div className="flex items-center gap-2 shrink-0 ml-auto">
          {typeof tool.duration_seconds === "number" && tool.duration_seconds > 0 && (
            <span className="text-[11px] font-mono" style={{ color: "var(--text-muted)" }}>
              {tool.duration_seconds.toFixed(2)}s
            </span>
          )}
          {isActive ? (
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ background: "var(--accent-cyan)", boxShadow: "0 0 6px var(--accent-cyan)" }}
              title="工具执行中"
            />
          ) : isError ? (
            <XCircle className="w-3.5 h-3.5" style={{ color: "var(--err)" }} />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
          )}
        </div>
      </button>

      {open && hasDetails && (
        <div
          className="px-3.5 py-2.5 border-t space-y-2.5 text-xs font-mono"
          style={{
            borderColor: "var(--border-subtle)",
            background: "var(--bg-code)",
          }}
        >
          {paramKeys.length > 0 && (
            <div>
              <div
                className="text-[10px] uppercase tracking-wider mb-1 font-sans font-semibold"
                style={{ color: "var(--text-muted)" }}
              >
                参数 ({tool.name})
              </div>
              <pre
                className="m-0 p-2.5 rounded-lg overflow-x-auto max-h-52 text-[12px] leading-relaxed"
                style={{
                  background: "var(--bg-surface)",
                  color: "var(--text-secondary)",
                }}
              >
                {JSON.stringify(tool.parameters, null, 2)}
              </pre>
            </div>
          )}

          {tool.error && (
            <div>
              <div
                className="text-[10px] uppercase tracking-wider mb-1 font-sans font-semibold"
                style={{ color: "var(--err)" }}
              >
                错误
              </div>
              <pre
                className="m-0 p-2.5 rounded-lg overflow-x-auto max-h-60 text-[12px] leading-relaxed whitespace-pre-wrap"
                style={{
                  background: "rgba(248, 113, 113, 0.08)",
                  color: "var(--err)",
                }}
              >
                {tool.error}
              </pre>
            </div>
          )}

          {tool.output && (
            <div>
              <div
                className="text-[10px] uppercase tracking-wider mb-1 font-sans font-semibold"
                style={{ color: "var(--text-muted)" }}
              >
                输出
              </div>
              <pre
                className="m-0 p-2.5 rounded-lg overflow-x-auto max-h-80 text-[12px] leading-relaxed whitespace-pre-wrap"
                style={{
                  background: "var(--bg-surface)",
                  color: "var(--text-primary)",
                }}
              >
                {tool.output}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
