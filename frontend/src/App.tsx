import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, streamChat } from "./api";
import type {
  AccountsPayload,
  ChatMessage,
  GitStatusResponse,
  ModelItem,
  OpenTab,
  PermissionMode,
  SessionSummary,
  SlashCommandItem,
  ThemeId,
  ToolCallItem,
  UpdateStatusPayload,
} from "./types";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { ChatCanvas } from "./components/ChatCanvas";
import { Composer } from "./components/Composer";
import { RightPanel } from "./components/RightPanel";
import { DirectoryPickerModal } from "./components/DirectoryPickerModal";
import { SettingsModal, type SettingsTabId } from "./components/SettingsModal";

function uid(prefix = "tab"): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function getInitialTheme(): ThemeId {
  const saved = localStorage.getItem("agy-web-theme");
  if (saved === "obsidian" || saved === "daylight" || saved === "starfield") return saved;
  return "obsidian";
}

function createEmptyTab(cwd: string, model: string): OpenTab {
  return {
    tabId: uid("tab"),
    sessionId: null,
    title: "新对话",
    cwd,
    model,
    effort: "",
    mode: "bypass",
    messages: [],
    usage: {},
    artifacts: [],
    loading: false,
    streaming: false,
    runKey: null,
  };
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<ThemeId>(getInitialTheme);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => window.innerWidth >= 1024);
  const [rightOpen, setRightOpen] = useState<boolean>(() => window.innerWidth >= 1380);

  // Host & ecosystem metadata
  const [hostname, setHostname] = useState("");
  const [agyVersion, setAgyVersion] = useState("");
  const [defaultCwd, setDefaultCwd] = useState("");
  const [models, setModels] = useState<ModelItem[]>([]);
  const [accounts, setAccounts] = useState<AccountsPayload>({ available: false, accounts: [] });
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [slashCommands, setSlashCommands] = useState<SlashCommandItem[]>([]);

  // Sessions list
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState("");

  // Multi-tab state
  const [tabs, setTabs] = useState<OpenTab[]>(() => [createEmptyTab("", "")]);
  const [activeTabId, setActiveTabId] = useState<string>(() => "");
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  // Git & modals
  const [gitStatus, setGitStatus] = useState<GitStatusResponse | null>(null);
  const [dirPickerOpen, setDirPickerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId | undefined>(undefined);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusPayload | null>(null);
  const [seenVersion, setSeenVersion] = useState<string>(() => localStorage.getItem("agy-seen-version") || "");
  const [showBackendModel, setShowBackendModel] = useState<boolean>(
    () => localStorage.getItem("agy-web-show-backend-model") === "1"
  );

  const handleToggleShowBackendModel = (val: boolean) => {
    setShowBackendModel(val);
    localStorage.setItem("agy-web-show-backend-model", val ? "1" : "0");
  };

  const abortControllers = useRef<Record<string, AbortController>>({});

  // Ensure activeTabId always points to a valid tab
  const activeTab = useMemo(() => {
    return tabs.find((t) => t.tabId === activeTabId) || tabs[0];
  }, [tabs, activeTabId]);

  useEffect(() => {
    if (!activeTabId && tabs.length > 0) {
      setActiveTabId(tabs[0].tabId);
    }
  }, [tabs, activeTabId]);

  // Apply theme to <html data-theme="...">
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("agy-web-theme", theme);
  }, [theme]);

  const updateTab = useCallback((tabId: string, updater: (prev: OpenTab) => OpenTab) => {
    setTabs((prev) => prev.map((t) => (t.tabId === tabId ? updater(t) : t)));
  }, []);

  const refreshSessions = useCallback(async (q = "") => {
    try {
      const res = await api.sessions(q);
      setSessions(res.sessions);
    } catch {
      // ignore
    }
  }, []);

  const refreshGit = useCallback(async (cwd: string) => {
    if (!cwd) {
      setGitStatus(null);
      return;
    }
    try {
      const res = await api.gitStatus(cwd);
      setGitStatus(res);
    } catch {
      setGitStatus(null);
    }
  }, []);

  // Initial bootstrap
  useEffect(() => {
    let cancelled = false;
    api
      .bootstrap()
      .then((data) => {
        if (cancelled) return;
        setHostname(data.hostname);
        setAgyVersion(data.agy_version);
        setDefaultCwd(data.default_cwd);
        setModels(data.models);
        setAccounts(data.accounts);
        setBookmarks(data.bookmarks || []);
        if (data.update_status) {
          setUpdateStatus(data.update_status);
        }

        const preferredModel =
          localStorage.getItem("agy-web-model") ||
          data.models.find((m) => m.id.includes("gemini-4-neon-high"))?.id ||
          data.models[0]?.id ||
          "";

        setTabs((prev) => {
          if (prev.length === 1 && !prev[0].sessionId && !prev[0].cwd) {
            return [{ ...prev[0], cwd: data.default_cwd, model: preferredModel }];
          }
          return prev;
        });
      })
      .catch(() => {
        // ignore
      });

    refreshSessions("");
    return () => {
      cancelled = true;
    };
  }, [refreshSessions]);

  // Debounced search sessions
  useEffect(() => {
    const timer = setTimeout(() => {
      refreshSessions(searchQuery);
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery, refreshSessions]);

  // Refresh Git & Slash commands when active tab's cwd changes
  useEffect(() => {
    const cwd = activeTab?.cwd || defaultCwd;
    if (!cwd) return;
    refreshGit(cwd);
    api
      .slashCommands(cwd)
      .then((r) => setSlashCommands(r.commands))
      .catch(() => {});
  }, [activeTab?.cwd, defaultCwd, refreshGit]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSidebarOpen(true);
        setTimeout(() => document.getElementById("agy-sidebar-search")?.focus(), 40);
      } else if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (e.key.toLowerCase() === "j") {
        e.preventDefault();
        setRightOpen((v) => !v);
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        handleNewTab();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const defaultModelId = useMemo(() => {
    return (
      localStorage.getItem("agy-web-model") ||
      models.find((m) => m.id.includes("gemini-4-neon-high"))?.id ||
      models[0]?.id ||
      ""
    );
  }, [models]);

  const handleNewTab = useCallback(
    (cwdOverride?: string) => {
      const targetCwd = cwdOverride || activeTab?.cwd || defaultCwd;
      const newTab = createEmptyTab(targetCwd, activeTab?.model || defaultModelId);
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.tabId);
    },
    [activeTab?.cwd, activeTab?.model, defaultCwd, defaultModelId]
  );

  const handleCloseTab = (tabId: string) => {
    if (tabs.length <= 1) return;
    const idx = tabs.findIndex((t) => t.tabId === tabId);
    const nextTabs = tabs.filter((t) => t.tabId !== tabId);
    setTabs(nextTabs);
    if (activeTabId === tabId) {
      const fallback = nextTabs[Math.max(0, idx - 1)] || nextTabs[0];
      setActiveTabId(fallback.tabId);
    }
  };

  const handleSelectSession = async (session: SessionSummary) => {
    // If already open in a tab, focus it
    const existing = tabs.find((t) => t.sessionId === session.id);
    if (existing) {
      setActiveTabId(existing.tabId);
      return;
    }

    // Reuse active tab if it's brand-new empty, otherwise open a new tab
    const reuseActive = activeTab && !activeTab.sessionId && activeTab.messages.length === 0;
    const targetTabId = reuseActive ? activeTab.tabId : uid("tab");

    const placeholder: OpenTab = {
      tabId: targetTabId,
      sessionId: session.id,
      title: session.title,
      cwd: session.cwd || defaultCwd,
      model: session.model || activeTab?.model || defaultModelId,
      effort: session.effort || "",
      mode: (session.mode as PermissionMode) || "bypass",
      messages: [],
      usage: {},
      artifacts: [],
      loading: true,
      streaming: false,
      runKey: null,
    };

    if (reuseActive) {
      updateTab(targetTabId, () => placeholder);
    } else {
      setTabs((prev) => [...prev, placeholder]);
    }
    setActiveTabId(targetTabId);

    try {
      const detail = await api.sessionDetail(session.id);
      updateTab(targetTabId, (prev) => ({
        ...prev,
        title: detail.title || prev.title,
        cwd: detail.cwd || prev.cwd,
        model: detail.model || prev.model,
        effort: detail.effort || prev.effort,
        mode: (detail.mode as PermissionMode) || prev.mode,
        messages: detail.messages || [],
        usage: detail.usage || {},
        artifacts: detail.artifacts || [],
        loading: false,
      }));
    } catch {
      updateTab(targetTabId, (prev) => ({ ...prev, loading: false }));
    }
  };

  const handleSend = async (
    displayPrompt: string,
    options?: {
      wirePrompt?: string;
      baseMessages?: ChatMessage[];
      forceNewSession?: boolean;
    }
  ) => {
    if (!activeTab || activeTab.streaming) return;
    const tabId = activeTab.tabId;
    const cwd = activeTab.cwd || defaultCwd;
    const forceNew = Boolean(options?.forceNewSession);
    const effectiveSessionId = forceNew ? null : activeTab.sessionId;
    const runKey = effectiveSessionId || uid("run");
    const wirePrompt = options?.wirePrompt ?? displayPrompt;

    const userMsg: ChatMessage = {
      id: uid("u"),
      role: "user",
      content: displayPrompt,
      created_at: new Date().toISOString(),
    };

    const assistantMsgId = uid("a");
    const assistantPlaceholder: ChatMessage = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      thinking: "",
      tools: [],
      model: activeTab.model,
      created_at: new Date().toISOString(),
      status: "STREAMING",
      stream_started_at: Date.now(),
    };

    setDrafts((prev) => ({ ...prev, [tabId]: "" }));

    updateTab(tabId, (prev) => {
      const base = options?.baseMessages ?? prev.messages;
      return {
        ...prev,
        sessionId: effectiveSessionId,
        title: base.length === 0 ? displayPrompt.slice(0, 36) : prev.title,
        messages: [...base, userMsg, assistantPlaceholder],
        usage: forceNew ? {} : prev.usage,
        artifacts: forceNew ? [] : prev.artifacts,
        streaming: true,
        runKey,
        statusText: "",
      };
    });

    const controller = new AbortController();
    abortControllers.current[tabId] = controller;

    const patchAssistant = (fn: (m: ChatMessage) => ChatMessage) => {
      updateTab(tabId, (prev) => ({
        ...prev,
        messages: prev.messages.map((m) => (m.id === assistantMsgId ? fn(m) : m)),
      }));
    };

    await streamChat(
      {
        prompt: wirePrompt,
        cwd,
        conversation_id: effectiveSessionId,
        model: activeTab.model || undefined,
        effort: activeTab.effort || undefined,
        mode: activeTab.mode || "bypass",
        run_key: runKey,
      },
      {
        onEvent: (ev) => {
          const type = String(ev.type || "");
          if (type === "init") {
            const cid = String(ev.conversation_id || "");
            const modelName = String(ev.model || "");
            updateTab(tabId, (prev) => ({
              ...prev,
              sessionId: cid || prev.sessionId,
              runKey: cid || prev.runKey,
              cwd: String(ev.cwd || "") || prev.cwd,
            }));
            if (modelName) {
              patchAssistant((m) => ({ ...m, model: modelName }));
            }
          } else if (type === "status") {
            updateTab(tabId, (prev) => ({ ...prev, statusText: String(ev.message || "") }));
          } else if (type === "thinking") {
            const text = String(ev.text || "");
            const liveTps = typeof ev.live_tok_per_sec === "number" ? ev.live_tok_per_sec : undefined;
            const liveToks = typeof ev.live_tokens === "number" ? ev.live_tokens : undefined;
            const ttft = typeof ev.ttft_seconds === "number" ? ev.ttft_seconds : undefined;
            patchAssistant((m) => ({
              ...m,
              thinking: (m.thinking || "") + text,
              live_tok_per_sec: liveTps !== undefined ? liveTps : m.live_tok_per_sec,
              live_tokens: liveToks !== undefined ? liveToks : m.live_tokens,
              ttft_seconds: ttft !== undefined ? ttft : m.ttft_seconds,
            }));
          } else if (type === "delta") {
            const text = String(ev.text || "");
            const liveTps = typeof ev.live_tok_per_sec === "number" ? ev.live_tok_per_sec : undefined;
            const liveToks = typeof ev.live_tokens === "number" ? ev.live_tokens : undefined;
            const ttft = typeof ev.ttft_seconds === "number" ? ev.ttft_seconds : undefined;
            patchAssistant((m) => ({
              ...m,
              content: (m.content || "") + text,
              live_tok_per_sec: liveTps !== undefined ? liveTps : m.live_tok_per_sec,
              live_tokens: liveToks !== undefined ? liveToks : m.live_tokens,
              ttft_seconds: ttft !== undefined ? ttft : m.ttft_seconds,
            }));
          } else if (type === "usage") {
            const liveTps = typeof ev.live_tok_per_sec === "number" ? ev.live_tok_per_sec : undefined;
            const liveToks = typeof ev.live_tokens === "number" ? ev.live_tokens : undefined;
            const u = (ev.usage as Record<string, number>) || {};
            patchAssistant((m) => ({
              ...m,
              live_tok_per_sec: liveTps !== undefined ? liveTps : m.live_tok_per_sec,
              live_tokens: liveToks !== undefined ? liveToks : m.live_tokens,
              usage: Object.keys(u).length ? u : m.usage,
            }));
          } else if (type === "title") {
            const newTitle = String(ev.title || "").trim();
            if (newTitle) {
              updateTab(tabId, (prev) => ({ ...prev, title: newTitle }));
            }
          } else if (type === "context_usage") {
            const used = typeof ev.used === "number" ? ev.used : 0;
            const size = typeof ev.size === "number" ? ev.size : 0;
            if (size > 0) {
              updateTab(tabId, (prev) => ({ ...prev, contextUsage: { used, size } }));
            }
          } else if (type === "backend_model") {
            const bm = String(ev.backend_model || "");
            const me = String(ev.model_enum || "");
            const bd = String(ev.backend_display_name || "");
            if (bm || me) {
              patchAssistant((m) => ({
                ...m,
                backend_model: bm || m.backend_model,
                model_enum: me || m.model_enum,
                backend_display_name: bd || m.backend_display_name,
              }));
            }
          } else if (type === "tool") {
            const stepIdx = ev.step_index as number | undefined;
            const toolCallId = ev.tool_call_id ? String(ev.tool_call_id) : "";
            const toolItem: ToolCallItem = {
              id: toolCallId || `tool-${stepIdx ?? uid("t")}`,
              step_index: stepIdx,
              name: String(ev.name || "tool"),
              parameters: (ev.parameters as Record<string, unknown>) || {},
              output: String(ev.output || ""),
              status: String(ev.state || "ACTIVE"),
              error: ev.error ? String(ev.error) : null,
              duration_seconds:
                typeof ev.duration_seconds === "number" ? ev.duration_seconds : undefined,
            };
            patchAssistant((m) => {
              const list = [...(m.tools || [])];
              const existingIdx = list.findIndex((t) => t.id === toolItem.id);
              if (existingIdx >= 0) {
                list[existingIdx] = {
                  ...list[existingIdx],
                  ...toolItem,
                  parameters:
                    Object.keys(toolItem.parameters).length > 0
                      ? toolItem.parameters
                      : list[existingIdx].parameters,
                  output: toolItem.output || list[existingIdx].output,
                };
              } else {
                list.push(toolItem);
              }
              return { ...m, tools: list };
            });
          } else if (type === "result") {
            const cid = String(ev.conversation_id || "");
            const status = String(ev.status || "SUCCESS");
            const resp = String(ev.response || "");
            const err = String(ev.error || "");
            const usage = (ev.usage as Record<string, number>) || {};
            const dur = typeof ev.duration_seconds === "number" ? ev.duration_seconds : undefined;
            const ttft = typeof ev.ttft_seconds === "number" ? ev.ttft_seconds : undefined;
            const genSec = typeof ev.gen_seconds === "number" ? ev.gen_seconds : undefined;
            const tps = typeof ev.tokens_per_sec === "number" ? ev.tokens_per_sec : undefined;
            const backendModel = String(ev.backend_model || "");
            const modelEnum = String(ev.model_enum || "");
            const backendDisplay = String(ev.backend_display_name || "");

            patchAssistant((m) => ({
              ...m,
              content: m.content || resp,
              status: status === "SUCCESS" ? "DONE" : status,
              error: err || m.error,
              duration_seconds: dur,
              ttft_seconds: ttft ?? m.ttft_seconds,
              gen_seconds: genSec ?? m.gen_seconds,
              tokens_per_sec: tps ?? m.live_tok_per_sec ?? null,
              backend_model: backendModel || m.backend_model,
              model_enum: modelEnum || m.model_enum,
              backend_display_name: backendDisplay || m.backend_display_name,
              usage: Object.keys(usage).length ? usage : m.usage,
            }));

            updateTab(tabId, (prev) => {
              const hasUsage = Object.keys(usage).length > 0;
              const nextUsage = hasUsage
                ? {
                    input_tokens: (prev.usage.input_tokens || 0) + (usage.input_tokens || 0),
                    output_tokens: (prev.usage.output_tokens || 0) + (usage.output_tokens || 0),
                    thinking_tokens: (prev.usage.thinking_tokens || 0) + (usage.thinking_tokens || 0),
                    cache_read_tokens: (prev.usage.cache_read_tokens || 0) + (usage.cache_read_tokens || 0),
                    total_tokens: (prev.usage.total_tokens || 0) + (usage.total_tokens || 0),
                  }
                : prev.usage;
              return {
                ...prev,
                sessionId: cid || prev.sessionId,
                usage: nextUsage,
                statusText: "",
              };
            });

            if (cid) {
              api
                .sessionDetail(cid)
                .then((d) => {
                  updateTab(tabId, (prev) => ({
                    ...prev,
                    title: d.title || prev.title,
                    artifacts: d.artifacts || prev.artifacts,
                    usage:
                      d.usage && ((d.usage.input_tokens || 0) + (d.usage.cache_read_tokens || 0)) > 0
                        ? d.usage
                        : prev.usage,
                  }));
                })
                .catch(() => {});
            }
          } else if (type === "aborted") {
            patchAssistant((m) => ({ ...m, status: "ABORTED" }));
          } else if (type === "error") {
            patchAssistant((m) => ({
              ...m,
              status: "ERROR",
              error: String(ev.message || "执行出错"),
            }));
          }
        },
        onError: (err) => {
          patchAssistant((m) => ({ ...m, status: "ERROR", error: err.message }));
        },
        onDone: () => {
          delete abortControllers.current[tabId];
          updateTab(tabId, (prev) => ({
            ...prev,
            streaming: false,
            runKey: null,
            statusText: "",
            messages: prev.messages.map((m) =>
              m.id === assistantMsgId && m.status === "STREAMING" ? { ...m, status: "DONE" } : m
            ),
          }));
          refreshSessions(searchQuery);
          refreshGit(cwd);
        },
      },
      controller.signal
    );
  };

  const handleEditResend = async (messageId: string, newContent: string) => {
    if (!activeTab || activeTab.streaming) return;
    const idx = activeTab.messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return;

    const kept = activeTab.messages.slice(0, idx);
    let wirePrompt = newContent;
    if (kept.length > 0) {
      const historyLines = kept.map((m) => {
        const roleLabel = m.role === "user" ? "User" : "Assistant";
        const body = (m.content || "").slice(0, 4000);
        return `[${roleLabel}]\n${body}`;
      });
      wirePrompt =
        `以下是本次分支之前的对话上下文（请基于此上下文直接回应用户修改后的最新消息，不要重复或提及这段上下文包裹格式）：\n\n` +
        `<prior_conversation>\n${historyLines.join("\n\n")}\n</prior_conversation>\n\n` +
        `用户修改后的最新消息：\n${newContent}`;
    }

    await handleSend(newContent, {
      wirePrompt,
      baseMessages: kept,
      forceNewSession: true,
    });
  };

  const handleAbort = async () => {
    if (!activeTab) return;
    const key = activeTab.runKey || activeTab.sessionId;
    if (key) {
      api.abortChat(key).catch(() => {});
    }
    abortControllers.current[activeTab.tabId]?.abort();
    updateTab(activeTab.tabId, (prev) => ({
      ...prev,
      streaming: false,
      runKey: null,
      statusText: "",
    }));
  };

  const handleSwitchAccount = async (target: string) => {
    const res = await api.switchAccount(target);
    setAccounts({
      available: res.available,
      current_id: res.current_id,
      current_email: res.current_email,
      accounts: res.accounts,
    });
    const refreshed = await api.models(true).catch(() => null);
    if (refreshed?.models?.length) {
      setModels(refreshed.models);
    }
  };

  const handlePinSession = async (s: SessionSummary) => {
    await api.patchSession(s.id, { pinned: !s.pinned });
    refreshSessions(searchQuery);
  };

  const handleRenameSession = async (s: SessionSummary, title: string) => {
    await api.patchSession(s.id, { title });
    setTabs((prev) => prev.map((t) => (t.sessionId === s.id ? { ...t, title } : t)));
    refreshSessions(searchQuery);
  };

  const handleArchiveSession = async (s: SessionSummary) => {
    await api.deleteSession(s.id);
    refreshSessions(searchQuery);
  };

  const handleSelectDirectory = (newPath: string) => {
    if (!activeTab) return;
    updateTab(activeTab.tabId, (prev) => ({ ...prev, cwd: newPath }));
    if (activeTab.sessionId) {
      api.patchSession(activeTab.sessionId, { cwd: newPath }).catch(() => {});
    }
  };

  const handleToggleBookmark = async (path: string, action: "add" | "remove") => {
    const res = await api.bookmark(path, action);
    setBookmarks(res.bookmarks);
  };

  const currentDraft = activeTab ? drafts[activeTab.tabId] || "" : "";
  const setCurrentDraft = (val: string) => {
    if (!activeTab) return;
    setDrafts((prev) => ({ ...prev, [activeTab.tabId]: val }));
  };

  const handleMentionFile = (relPath: string) => {
    const sep = currentDraft && !currentDraft.endsWith(" ") && !currentDraft.endsWith("\n") ? " " : "";
    setCurrentDraft(`${currentDraft}${sep}@${relPath} `);
  };

  const openSettings = (tab?: SettingsTabId) => {
    setSettingsTab(tab);
    setSettingsOpen(true);
    if (tab === "update" && agyVersion) {
      localStorage.setItem("agy-seen-version", agyVersion);
      setSeenVersion(agyVersion);
    }
  };

  const handleRunUpdate = async () => {
    const res = await api.runUpdate();
    if (res.status) {
      setUpdateStatus(res.status);
    }
    if (res.to_version && res.to_version !== "unknown") {
      setAgyVersion(res.to_version);
      localStorage.setItem("agy-seen-version", res.to_version);
      setSeenVersion(res.to_version);
    }
    if (res.models && res.models.length > 0) {
      setModels(res.models);
    }
    return res;
  };

  const hasFreshUpdate = Boolean(
    updateStatus?.last_to_version &&
      updateStatus?.last_from_version &&
      updateStatus.last_to_version !== updateStatus.last_from_version &&
      updateStatus.last_to_version === agyVersion &&
      seenVersion !== agyVersion
  );

  const currentCwd = activeTab?.cwd || defaultCwd;

  return (
    <div className="h-full w-full flex overflow-hidden relative">
      {/* Starfield Atmospheric Layer */}
      <div className="starfield-backdrop">
        <div className="starfield-nebula" />
        <div className="starfield-stars" />
      </div>

      {/* Left Sidebar */}
      <Sidebar
        open={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        sessions={sessions}
        activeSessionId={activeTab?.sessionId || null}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onRefresh={() => refreshSessions(searchQuery)}
        onNewChat={handleNewTab}
        onSelectSession={handleSelectSession}
        onPinSession={handlePinSession}
        onRenameSession={handleRenameSession}
        onArchiveSession={handleArchiveSession}
        onOpenSettings={(tab) => openSettings(tab)}
        agyVersion={agyVersion}
        hasFreshUpdate={hasFreshUpdate}
        hostname={hostname}
      />

      {/* Center Column */}
      <div className="flex-1 flex flex-col min-w-0 relative z-10">
        <TopBar
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
          rightOpen={rightOpen}
          onToggleRight={() => setRightOpen((v) => !v)}
          tabs={tabs}
          activeTabId={activeTab?.tabId || ""}
          onSelectTab={setActiveTabId}
          onCloseTab={handleCloseTab}
          onNewTab={() => handleNewTab()}
          activeSessionId={activeTab?.sessionId || null}
          currentCwd={currentCwd}
          gitStatus={gitStatus}
          onOpenDirPicker={() => setDirPickerOpen(true)}
          accounts={accounts}
          onSwitchAccount={handleSwitchAccount}
          theme={theme}
          onChangeTheme={setTheme}
          onOpenSettings={() => openSettings()}
        />

        {hasFreshUpdate && updateStatus && (
          <div
            className="px-4 py-1.5 border-b flex items-center justify-between gap-3 text-xs animate-fade-in"
            style={{
              background: "rgba(52, 211, 153, 0.1)",
              borderColor: "rgba(52, 211, 153, 0.28)",
              color: "var(--ok)",
            }}
          >
            <span className="truncate">
              AGY CLI 已自动更新：
              <strong className="font-mono">
                v{updateStatus.last_from_version} → v{updateStatus.last_to_version}
              </strong>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openSettings("update")}
                className="underline cursor-pointer font-medium"
              >
                查看详情
              </button>
              <button
                type="button"
                onClick={() => {
                  localStorage.setItem("agy-seen-version", agyVersion);
                  setSeenVersion(agyVersion);
                }}
                className="opacity-75 hover:opacity-100 cursor-pointer"
              >
                知道了
              </button>
            </div>
          </div>
        )}

        <ChatCanvas
          messages={activeTab?.messages || []}
          loading={Boolean(activeTab?.loading)}
          streaming={Boolean(activeTab?.streaming)}
          statusText={activeTab?.statusText}
          cwd={currentCwd}
          gitStatus={gitStatus}
          showBackendModel={showBackendModel}
          onQuickPrompt={(p) => {
            if (p.endsWith(" ")) {
              setCurrentDraft(p);
            } else {
              handleSend(p);
            }
          }}
          onEditResend={handleEditResend}
          onOpenDirPicker={() => setDirPickerOpen(true)}
        />

        <Composer
          value={currentDraft}
          onChange={setCurrentDraft}
          onSend={handleSend}
          onAbort={handleAbort}
          streaming={Boolean(activeTab?.streaming)}
          cwd={currentCwd}
          models={models}
          selectedModel={activeTab?.model || defaultModelId}
          onSelectModel={(id) => {
            localStorage.setItem("agy-web-model", id);
            if (activeTab) {
              updateTab(activeTab.tabId, (prev) => ({ ...prev, model: id }));
            }
          }}
          effort={activeTab?.effort || ""}
          onSelectEffort={(ef) => {
            if (activeTab) {
              updateTab(activeTab.tabId, (prev) => ({ ...prev, effort: ef }));
            }
          }}
          mode={activeTab?.mode || "bypass"}
          onSelectMode={(md) => {
            if (activeTab) {
              updateTab(activeTab.tabId, (prev) => ({ ...prev, mode: md }));
            }
          }}
          slashCommands={slashCommands}
        />
      </div>

      {/* Right Workspace Inspector */}
      <RightPanel
        open={rightOpen}
        onClose={() => setRightOpen(false)}
        sessionId={activeTab?.sessionId || null}
        cwd={currentCwd}
        gitStatus={gitStatus}
        onRefreshGit={() => refreshGit(currentCwd)}
        artifacts={activeTab?.artifacts || []}
        usage={activeTab?.usage || {}}
        contextUsage={activeTab?.contextUsage || null}
        onMentionFile={handleMentionFile}
      />

      {/* Modals */}
      <DirectoryPickerModal
        open={dirPickerOpen}
        initialPath={currentCwd}
        bookmarks={bookmarks}
        onClose={() => setDirPickerOpen(false)}
        onSelect={handleSelectDirectory}
        onToggleBookmark={handleToggleBookmark}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
        cwd={currentCwd}
        accounts={accounts}
        onSwitchAccount={handleSwitchAccount}
        models={models}
        onRefreshModels={async () => {
          const r = await api.models(true);
          setModels(r.models);
        }}
        selectedModel={activeTab?.model || defaultModelId}
        onSelectModel={(id) => {
          localStorage.setItem("agy-web-model", id);
          if (activeTab) {
            updateTab(activeTab.tabId, (prev) => ({ ...prev, model: id }));
          }
        }}
        showBackendModel={showBackendModel}
        onToggleShowBackendModel={handleToggleShowBackendModel}
        updateStatus={updateStatus}
        onRunUpdate={handleRunUpdate}
      />
    </div>
  );
};
