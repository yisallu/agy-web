import React, { useEffect, useState } from "react";
import {
  X,
  UserCircle2,
  Cpu,
  Plug,
  Puzzle,
  Sparkles,
  Keyboard,
  RefreshCw,
  Check,
  Loader2,
  ArrowUpCircle,
  Sliders,
  Server,
  Monitor,
} from "lucide-react";
import { api } from "../api";
import type { AccountsPayload, EcosystemPayload, ModelItem, UpdateStatusPayload } from "../types";

export type SettingsTabId = "accounts" | "models" | "prefs" | "update" | "mcp" | "plugins" | "skills" | "keys";

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTabId;
  onClose: () => void;
  cwd: string;
  accounts: AccountsPayload;
  onSwitchAccount: (target: string) => Promise<void>;
  models: ModelItem[];
  onRefreshModels: () => Promise<void>;
  selectedModel: string;
  onSelectModel: (id: string) => void;
  showBackendModel: boolean;
  onToggleShowBackendModel: (val: boolean) => void;
  pcMode: boolean;
  onTogglePcMode: (val: boolean) => void;
  updateStatus: UpdateStatusPayload | null;
  onRunUpdate: () => Promise<{ ok: boolean; upgraded: boolean; from_version: string; to_version: string; output: string }>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab,
  onClose,
  cwd,
  accounts,
  onSwitchAccount,
  models,
  onRefreshModels,
  selectedModel,
  onSelectModel,
  showBackendModel,
  onToggleShowBackendModel,
  pcMode,
  onTogglePcMode,
  updateStatus,
  onRunUpdate,
}) => {
  const [tab, setTab] = useState<SettingsTabId>(
    initialTab || (accounts.available ? "accounts" : "models")
  );
  const [eco, setEco] = useState<EcosystemPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateMsg, setUpdateMsg] = useState("");

  useEffect(() => {
    if (open && initialTab) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  const loadEco = async (refresh = false) => {
    setLoading(true);
    try {
      const data = await api.ecosystem(cwd, refresh);
      setEco(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && !eco) {
      loadEco(false);
    }
  }, [open]);

  if (!open) return null;

  const navItems = [
    { id: "accounts" as const, label: "账号池", icon: UserCircle2 },
    { id: "models" as const, label: `模型 (${models.length})`, icon: Cpu },
    { id: "prefs" as const, label: "界面偏好", icon: Sliders },
    { id: "update" as const, label: "版本更新", icon: ArrowUpCircle },
    { id: "mcp" as const, label: "MCP 服务器", icon: Plug },
    { id: "plugins" as const, label: "插件", icon: Puzzle },
    { id: "skills" as const, label: "Skills 技能", icon: Sparkles },
    { id: "keys" as const, label: "快捷键", icon: Keyboard },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-2xl border overflow-hidden animate-fade-in flex flex-col max-h-[84vh]"
        style={{
          background: "var(--bg-elevated)",
          borderColor: "var(--border-default)",
          boxShadow: "var(--shadow-pop)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-5 py-3.5 border-b flex items-center justify-between"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="font-semibold text-sm flex items-center gap-2">
            <Sparkles className="w-4 h-4" style={{ color: "var(--accent-cyan)" }} />
            Antigravity 控制中心
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                loadEco(true);
                onRefreshModels();
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs cursor-pointer"
              style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              刷新
            </button>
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

        {/* Body */}
        <div className="flex-1 flex flex-col sm:flex-row min-h-0 overflow-hidden">
          {/* Left Nav */}
          <div
            className="sm:w-44 p-2 border-b sm:border-b-0 sm:border-r flex sm:flex-col gap-1 overflow-x-auto shrink-0"
            style={{ borderColor: "var(--border-subtle)", background: "var(--bg-surface)" }}
          >
            {navItems.map((it) => {
              const Icon = it.icon;
              const active = tab === it.id;
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => setTab(it.id)}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors shrink-0"
                  style={{
                    background: active ? "var(--bg-active)" : "transparent",
                    color: active ? "var(--accent-bright)" : "var(--text-secondary)",
                  }}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {it.label}
                </button>
              );
            })}
          </div>

          {/* Right Content */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {tab === "accounts" && (
              <div className="space-y-2.5">
                <div className="text-xs" style={{ color: "var(--text-secondary)" }}>
                  通过原生 <code className="font-mono">agy-switch</code> 一键热切换 Google 账号额度，无需重启服务。
                </div>
                {!accounts.available || accounts.accounts.length === 0 ? (
                  <div
                    className="rounded-xl p-6 border text-center text-xs"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-muted)",
                    }}
                  >
                    当前主机未检测到 agy-switch 多账号池，使用当前默认 AGY CLI 登录态。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {accounts.accounts.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border"
                        style={{
                          background: a.active ? "var(--bg-active)" : "var(--bg-surface)",
                          borderColor: a.active ? "var(--border-accent)" : "var(--border-subtle)",
                        }}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-mono font-semibold truncate">{a.email}</div>
                          <div className="text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                            #{a.index} · {a.plan || "Antigravity"} · 状态: {a.status}
                          </div>
                        </div>
                        {a.active ? (
                          <span
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium shrink-0"
                            style={{ background: "rgba(52,211,153,0.14)", color: "var(--ok)" }}
                          >
                            <Check className="w-3.5 h-3.5" />
                            当前使用
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={switching}
                            onClick={async () => {
                              setSwitching(true);
                              try {
                                await onSwitchAccount(a.id);
                              } finally {
                                setSwitching(false);
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer shrink-0"
                            style={{
                              background: "var(--bg-elevated)",
                              borderColor: "var(--border-default)",
                              color: "var(--text-primary)",
                            }}
                          >
                            {switching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "切换"}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === "models" && (
              <div className="space-y-3">
                <div
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border"
                  style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Server className="w-4 h-4 shrink-0" style={{ color: "var(--accent-cyan)" }} />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold">显示真实后端模型 ID</div>
                      <div className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>
                        在每条回复顶部常驻显示底层端点模型（如 gemini-3.8-flash-n · M318）；关闭时悬停模型名仍可查看
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showBackendModel}
                    onClick={() => onToggleShowBackendModel(!showBackendModel)}
                    className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer"
                    style={{
                      background: showBackendModel ? "var(--accent)" : "var(--border-strong)",
                    }}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                        showBackendModel ? "translate-x-4.5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {models.map((m) => {
                  const active = m.id === selectedModel;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onSelectModel(m.id)}
                      className="flex flex-col gap-0.5 px-3 py-2.5 rounded-xl border text-left cursor-pointer transition-colors"
                      style={{
                        background: active ? "var(--bg-active)" : "var(--bg-surface)",
                        borderColor: active ? "var(--border-accent)" : "var(--border-subtle)",
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold truncate">{m.label}</span>
                        {active && <Check className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--ok)" }} />}
                      </div>
                      <span className="text-[11px] font-mono truncate" style={{ color: "var(--text-muted)" }}>
                        {m.id}
                      </span>
                    </button>
                  );
                })}
                </div>
              </div>
            )}

            {tab === "prefs" && (
              <div className="space-y-2.5">
                <div
                  className="flex items-center justify-between gap-4 px-4 py-3.5 rounded-xl border"
                  style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                >
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <Server className="w-3.5 h-3.5" style={{ color: "var(--accent-cyan)" }} />
                      显示真实后端模型 ID 徽章
                    </div>
                    <div className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                      开启后会在每条 AI 回复顶部展示底层实际路由的后端端点模型与内部枚举（如 <code className="font-mono">gemini-3.8-flash-n · M318</code>），遇到降速/变体模型自动标黄。关闭可保持界面更清爽（鼠标悬停原模型名仍可随时偷看）。
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showBackendModel}
                    onClick={() => onToggleShowBackendModel(!showBackendModel)}
                    className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer"
                    style={{
                      background: showBackendModel ? "var(--accent)" : "var(--border-strong)",
                    }}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                        showBackendModel ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                <div
                  className="flex items-center justify-between gap-4 px-4 py-3.5 rounded-xl border"
                  style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                >
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <Monitor className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
                      本地电脑直连（PC 模式）
                    </div>
                    <div className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                      开启后在右侧文件面板显示已连接的本地电脑与磁盘目录（C:\ / D:\ 等），关闭后完全隐藏所有本地电脑入口，保持界面清爽。
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pcMode}
                    onClick={() => onTogglePcMode(!pcMode)}
                    className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer"
                    style={{
                      background: pcMode ? "var(--ok)" : "var(--border-strong)",
                    }}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                        pcMode ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}

            {tab === "update" && (
              <div className="space-y-3">
                <div
                  className="rounded-xl p-4 border flex flex-wrap items-center justify-between gap-3"
                  style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                >
                  <div className="space-y-1">
                    <div className="text-sm font-semibold flex items-center gap-2">
                      <span>Antigravity CLI</span>
                      <span
                        className="px-2 py-0.5 rounded-full font-mono text-xs"
                        style={{ background: "var(--bg-active)", color: "var(--accent-bright)" }}
                      >
                        v{updateStatus?.current_version || "unknown"}
                      </span>
                    </div>
                    <div className="text-xs" style={{ color: "var(--text-secondary)" }}>
                      自动策略：{updateStatus?.schedule || "每 6 小时自动检测并更新"}
                    </div>
                    {updateStatus?.last_checked_at && (
                      <div className="text-[11px] font-mono" style={{ color: "var(--text-muted)" }}>
                        上次检测：{updateStatus.last_checked_at.replace("T", " ")}
                        {updateStatus.last_updated_at
                          ? ` · 最近升级：v${updateStatus.last_from_version} → v${updateStatus.last_to_version}`
                          : ""}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={updating}
                    onClick={async () => {
                      setUpdating(true);
                      setUpdateMsg("");
                      try {
                        const r = await onRunUpdate();
                        setUpdateMsg(
                          r.upgraded
                            ? `已成功升级：v${r.from_version} → v${r.to_version}`
                            : r.ok
                              ? `当前已是最新版本 (v${r.to_version})`
                              : `更新异常：${r.output}`
                        );
                      } catch (err) {
                        setUpdateMsg(`更新失败：${(err as Error).message}`);
                      } finally {
                        setUpdating(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                    style={{
                      background: "linear-gradient(135deg, var(--accent), var(--accent-cyan))",
                    }}
                  >
                    {updating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ArrowUpCircle className="w-3.5 h-3.5" />
                    )}
                    {updating ? "正在检测更新…" : "立即检查并更新"}
                  </button>
                </div>

                {updateMsg && (
                  <div
                    className="rounded-xl px-3.5 py-2.5 border text-xs"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border-accent)",
                      color: "var(--text-primary)",
                    }}
                  >
                    {updateMsg}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider px-1" style={{ color: "var(--text-muted)" }}>
                    自动/手动更新记录 ({updateStatus?.history?.length || 0})
                  </div>
                  {!updateStatus?.history?.length ? (
                    <div
                      className="rounded-xl p-6 border text-center text-xs"
                      style={{
                        background: "var(--bg-surface)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-muted)",
                      }}
                    >
                      暂无更新记录，可点击上方「立即检查并更新」或等待定时任务执行
                    </div>
                  ) : (
                    updateStatus.history.map((item, idx) => (
                      <div
                        key={`${item.time}-${idx}`}
                        className="px-3.5 py-2.5 rounded-xl border text-xs space-y-1"
                        style={{
                          background: item.upgraded ? "rgba(52, 211, 153, 0.08)" : "var(--bg-surface)",
                          borderColor: item.upgraded ? "rgba(52, 211, 153, 0.35)" : "var(--border-subtle)",
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-mono">
                            <span
                              className="px-1.5 py-0.5 rounded text-[10.5px]"
                              style={{
                                background: item.upgraded
                                  ? "rgba(52,211,153,0.18)"
                                  : item.ok
                                    ? "var(--bg-elevated)"
                                    : "rgba(248,113,113,0.16)",
                                color: item.upgraded
                                  ? "var(--ok)"
                                  : item.ok
                                    ? "var(--text-secondary)"
                                    : "var(--err)",
                              }}
                            >
                              {item.upgraded ? "已升级" : item.ok ? "已是最新" : "失败"}
                            </span>
                            <span>
                              v{item.from_version} → v{item.to_version}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono" style={{ color: "var(--text-muted)" }}>
                            {item.trigger === "timer" ? "定时" : "手动"} · {item.time.replace("T", " ")}
                          </span>
                        </div>
                        {item.output && (
                          <div className="text-[11px] font-mono truncate" style={{ color: "var(--text-muted)" }}>
                            {item.output.replace(/\n+/g, " · ")}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {tab === "mcp" && (
              <div className="space-y-2">
                {!eco?.mcp.length ? (
                  <div className="py-10 text-center text-xs" style={{ color: "var(--text-muted)" }}>
                    暂未配置 MCP 服务器（可通过 CLI 运行 <code>agy mcp add</code> 添加）
                  </div>
                ) : (
                  eco.mcp.map((s) => (
                    <div
                      key={s.name}
                      className="px-3.5 py-3 rounded-xl border space-y-1"
                      style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold">{s.name}</span>
                        <span
                          className="px-2 py-0.5 rounded-full text-[10.5px]"
                          style={{
                            background: s.status === "enabled" ? "rgba(52,211,153,0.14)" : "var(--bg-elevated)",
                            color: s.status === "enabled" ? "var(--ok)" : "var(--text-muted)",
                          }}
                        >
                          {s.type} · {s.status}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono truncate" style={{ color: "var(--text-muted)" }}>
                        {s.target}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === "plugins" && (
              <div className="space-y-2">
                {!eco?.plugins.length ? (
                  <div className="py-10 text-center text-xs" style={{ color: "var(--text-muted)" }}>
                    暂无已安装的插件
                  </div>
                ) : (
                  eco.plugins.map((p) => (
                    <div
                      key={p.name}
                      className="px-3.5 py-3 rounded-xl border space-y-1"
                      style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold">
                          {p.name} {p.version && <span className="opacity-60">v{p.version}</span>}
                        </span>
                        <span
                          className="px-2 py-0.5 rounded-full text-[10.5px]"
                          style={{ background: "rgba(52,211,153,0.14)", color: "var(--ok)" }}
                        >
                          {p.status}
                        </span>
                      </div>
                      {p.components && (
                        <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
                          组件: {p.components}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === "skills" && (
              <div className="space-y-2">
                {!eco?.skills.length ? (
                  <div className="py-10 text-center text-xs" style={{ color: "var(--text-muted)" }}>
                    暂无已发现的自定义 Skills
                  </div>
                ) : (
                  eco.skills.map((sk) => (
                    <div
                      key={sk.name}
                      className="px-3.5 py-2.5 rounded-xl border space-y-1"
                      style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold" style={{ color: "var(--accent-bright)" }}>
                          {sk.command}
                        </span>
                        <span className="text-[10.5px] uppercase font-mono" style={{ color: "var(--text-muted)" }}>
                          {sk.scope}
                        </span>
                      </div>
                      {sk.description && (
                        <div className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                          {sk.description}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === "keys" && (
              <div className="space-y-2 text-xs">
                {[
                  ["Ctrl + K", "聚焦左侧历史会话全文搜索"],
                  ["Ctrl + N", "新建独立会话标签页"],
                  ["Ctrl + B", "展开 / 收起左侧会话栏"],
                  ["Ctrl + J", "展开 / 收起右侧文件与 Git 检视器"],
                  ["Enter / Shift+Enter", "发送消息 / 换行"],
                  ["/ 或 @", "在输入框中呼出斜杠命令或工作区文件补全"],
                ].map(([k, desc]) => (
                  <div
                    key={k}
                    className="flex items-center justify-between px-3.5 py-2.5 rounded-xl border"
                    style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                  >
                    <span style={{ color: "var(--text-secondary)" }}>{desc}</span>
                    <kbd
                      className="px-2 py-0.5 rounded-md border font-mono text-[11px]"
                      style={{ background: "var(--bg-elevated)", borderColor: "var(--border-default)" }}
                    >
                      {k}
                    </kbd>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
