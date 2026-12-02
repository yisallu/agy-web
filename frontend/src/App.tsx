import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, GitBranch } from "lucide-react";
import { api, attachChat, streamChat, type StreamCallbacks } from "./api";
import type {
  AccountsPayload,
  ActiveRunInfo,
  ChatMessage,
  GitStatusResponse,
  ModelItem,
  OpenTab,
  PermissionMode,
  RemoteNodeItem,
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
  if (saved === "linen" || saved === "dusk" || saved === "midnight") return saved;
  return "midnight";
}

const SAVED_TABS_KEY = "agy-web-open-tabs-v1";

interface SavedTabsState {
  activeSessionId: string | null;
  activeNodeId: string;
  tabs: { sessionId: string; nodeId: string; title: string; cwd: string }[];
}

function loadSavedTabs(): SavedTabsState | null {
  try {
    const raw = localStorage.getItem(SAVED_TABS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedTabsState;
    if (!parsed || !Array.isArray(parsed.tabs)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveTabsState(tabs: OpenTab[], activeTabId: string): void {
  try {
    const withSession = tabs
      .filter((t) => Boolean(t.sessionId))
      .slice(-8)
      .map((t) => ({
        sessionId: t.sessionId!,
        nodeId: t.nodeId || "",
        title: t.title || "会话",
        cwd: t.cwd || "",
      }));
    const active = tabs.find((t) => t.tabId === activeTabId);
    const payload: SavedTabsState = {
      activeSessionId: active?.sessionId || null,
      activeNodeId: active?.nodeId || "",
      tabs: withSession,
    };
    localStorage.setItem(SAVED_TABS_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

function createEmptyTab(cwd: string, model: string, nodeId = ""): OpenTab {
  return {
    tabId: uid("tab"),
    sessionId: null,
    title: "新对话",
    cwd,
    nodeId,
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
  const [rightOpen, setRightOpen] = useState<boolean>(() => window.innerWidth >= 1024);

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

  // Git, remote PC nodes & modals
  const [nodes, setNodes] = useState<RemoteNodeItem[]>([]);
  const [gitStatus, setGitStatus] = useState<GitStatusResponse | null>(null);
  const [dirPickerOpen, setDirPickerOpen] = useState(false);
  const [dirPickerPreset, setDirPickerPreset] = useState<{ nodeId: string; path: string } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId | undefined>(undefined);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusPayload | null>(null);
  const [seenVersion, setSeenVersion] = useState<string>(() => localStorage.getItem("agy-seen-version") || "");
  const [showBackendModel, setShowBackendModel] = useState<boolean>(
    () => localStorage.getItem("agy-web-show-backend-model") === "1"
  );
  const [pcMode, setPcMode] = useState<boolean>(
    () => localStorage.getItem("agy-web-pc-mode") === "1"
  );

  const handleToggleShowBackendModel = (val: boolean) => {
    setShowBackendModel(val);
    localStorage.setItem("agy-web-show-backend-model", val ? "1" : "0");
  };

  const abortControllers = useRef<Record<string, AbortController>>({});
  const bootstrappedRef = useRef(false);
  const searchQueryRef = useRef(searchQuery);
  searchQueryRef.current = searchQuery;

  // Ensure activeTabId always points to a valid tab
  const activeTab = useMemo(() => {
    return tabs.find((t) => t.tabId === activeTabId) || tabs[0];
  }, [tabs, activeTabId]);

  useEffect(() => {
    if (!activeTabId && tabs.length > 0) {
      setActiveTabId(tabs[0].tabId);
    }
  }, [tabs, activeTabId]);

  // Persist open session tabs so closing & reopening the page restores the conversation
  useEffect(() => {
    if (!bootstrappedRef.current) return;
    saveTabsState(tabs, activeTabId);
  }, [tabs, activeTabId]);

  // Apply theme to <html data-theme="...">
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("agy-web-theme", theme);
  }, [theme]);

  const updateTab = useCallback((tabId: string, updater: (prev: OpenTab) => OpenTab) => {
    setTabs((prev) => prev.map((t) => (t.tabId === tabId ? updater(t) : t)));
  }, []);

  const refreshNodes = useCallback(async () => {
    try {
      const res = await api.nodes();
      setNodes(res.nodes || []);
    } catch {
      // ignore
    }
  }, []);

  const refreshSessions = useCallback(async (q = "", nodeId = "") => {
    try {
      const res = await api.sessions(q, "", nodeId);
      setSessions(res.sessions);
    } catch {
      // ignore
    }
  }, []);

  const refreshGit = useCallback(async (cwd: string, nodeId = "") => {
    if (!cwd) {
      setGitStatus(null);
      return;
    }
    try {
      const res = await api.gitStatus(cwd, nodeId);
      setGitStatus(res);
    } catch {
      setGitStatus(null);
    }
  }, []);

  // Unified SSE stream processor with 50ms batched text flushing (eliminates per-token GPU/React thrash)
  const createStreamCallbacks = useCallback(
    (opts: {
      tabId: string;
      initialAssistantMsgId: string;
      nodeId: string;
      cwd: string;
      initialSessionId: string | null;
      controller: AbortController;
      onReconnectNeeded?: (sessionId: string, cwd: string) => void;
    }): StreamCallbacks => {
      const { tabId, nodeId, controller } = opts;
      let assistantMsgId = opts.initialAssistantMsgId;
      let currentSessionId = opts.initialSessionId || "";
      let currentCwd = opts.cwd;
      let terminalReceived = false;

      let pendingThinking = "";
      let pendingDelta = "";
      let pendingLiveTps: number | undefined;
      let pendingLiveToks: number | undefined;
      let pendingTtft: number | undefined;
      let flushTimer: number | null = null;

      const patchAssistant = (fn: (m: ChatMessage) => ChatMessage) => {
        const targetId = assistantMsgId;
        updateTab(tabId, (prev) => ({
          ...prev,
          messages: prev.messages.map((m) => (m.id === targetId ? fn(m) : m)),
        }));
      };

      const flushTextBuffer = () => {
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
        if (
          !pendingThinking &&
          !pendingDelta &&
          pendingLiveTps === undefined &&
          pendingLiveToks === undefined &&
          pendingTtft === undefined
        ) {
          return;
        }
        const addThink = pendingThinking;
        const addDelta = pendingDelta;
        const liveTps = pendingLiveTps;
        const liveToks = pendingLiveToks;
        const ttft = pendingTtft;
        pendingThinking = "";
        pendingDelta = "";
        pendingLiveTps = undefined;
        pendingLiveToks = undefined;
        pendingTtft = undefined;

        patchAssistant((m) => ({
          ...m,
          thinking: addThink ? (m.thinking || "") + addThink : m.thinking,
          content: addDelta ? (m.content || "") + addDelta : m.content,
          live_tok_per_sec: liveTps !== undefined ? liveTps : m.live_tok_per_sec,
          live_tokens: liveToks !== undefined ? liveToks : m.live_tokens,
          ttft_seconds: ttft !== undefined ? ttft : m.ttft_seconds,
        }));
      };

      const scheduleTextFlush = () => {
        if (flushTimer !== null) return;
        const delay = document.hidden ? 250 : 50;
        flushTimer = window.setTimeout(flushTextBuffer, delay);
      };

      return {
        onEvent: (ev) => {
          const type = String(ev.type || "");
          if (type === "thinking") {
            const text = String(ev.text || "");
            if (text) pendingThinking += text;
            if (typeof ev.live_tok_per_sec === "number") pendingLiveTps = ev.live_tok_per_sec;
            if (typeof ev.live_tokens === "number") pendingLiveToks = ev.live_tokens;
            if (typeof ev.ttft_seconds === "number") pendingTtft = ev.ttft_seconds;
            scheduleTextFlush();
            return;
          }
          if (type === "delta") {
            const text = String(ev.text || "");
            if (text) pendingDelta += text;
            if (typeof ev.live_tok_per_sec === "number") pendingLiveTps = ev.live_tok_per_sec;
            if (typeof ev.live_tokens === "number") pendingLiveToks = ev.live_tokens;
            if (typeof ev.ttft_seconds === "number") pendingTtft = ev.ttft_seconds;
            scheduleTextFlush();
            return;
          }

          // Flush buffered text before any structural/terminal event to preserve strict ordering
          flushTextBuffer();

          if (type === "idle") {
            terminalReceived = true;
            const cid = String(ev.conversation_id || currentSessionId);
            updateTab(tabId, (prev) => ({
              ...prev,
              streaming: false,
              runKey: null,
              statusText: "",
            }));
            if (cid) {
              api
                .sessionDetail(cid, nodeId)
                .then((d) => {
                  updateTab(tabId, (prev) => ({
                    ...prev,
                    title: d.title || prev.title,
                    cwd: d.cwd || prev.cwd,
                    messages: d.messages || prev.messages,
                    usage: d.usage || prev.usage,
                    artifacts: d.artifacts || prev.artifacts,
                    streaming: false,
                    runKey: null,
                  }));
                })
                .catch(() => {});
            }
          } else if (type === "snapshot") {
            const cid = String(ev.conversation_id || currentSessionId);
            if (cid) currentSessionId = cid;
            if (ev.cwd) currentCwd = String(ev.cwd);
            const snapPrompt = String(ev.prompt || "").trim();
            const snapTools = Array.isArray(ev.tools)
              ? (ev.tools as Record<string, unknown>[]).map((t) => ({
                  id: String(t.id || uid("t")),
                  name: String(t.name || "tool"),
                  parameters: (t.parameters as Record<string, unknown>) || {},
                  output: String(t.output || ""),
                  status: String(t.status || "ACTIVE"),
                  error: t.error ? String(t.error) : null,
                  duration_seconds:
                    typeof t.duration_seconds === "number" ? t.duration_seconds : undefined,
                }))
              : [];
            const startedSec = typeof ev.started_at === "number" ? ev.started_at : Date.now() / 1000;
            const liveMsgId = uid("a");
            assistantMsgId = liveMsgId;

            const snapAssistant: ChatMessage = {
              id: liveMsgId,
              role: "assistant",
              content: String(ev.content || ""),
              thinking: String(ev.thinking || ""),
              tools: snapTools,
              model: String(ev.model || ""),
              backend_model: String(ev.backend_model || ""),
              model_enum: String(ev.model_enum || ""),
              backend_display_name: String(ev.backend_display_name || ""),
              created_at: new Date(startedSec * 1000).toISOString(),
              status: "STREAMING",
              ttft_seconds: typeof ev.ttft_seconds === "number" ? ev.ttft_seconds : undefined,
              stream_started_at: Math.round(startedSec * 1000),
            };

            const ctxObj = ev.context_usage as { used?: number; size?: number } | null | undefined;
            const snapCtx =
              ctxObj && typeof ctxObj.used === "number" && typeof ctxObj.size === "number" && ctxObj.size > 0
                ? { used: ctxObj.used, size: ctxObj.size }
                : undefined;

            updateTab(tabId, (prev) => {
              const msgs = [...prev.messages];
              const last = msgs[msgs.length - 1];
              const prevLast = msgs[msgs.length - 2];

              if (last?.status === "STREAMING" && last.role === "assistant") {
                msgs[msgs.length - 1] = snapAssistant;
              } else if (
                snapPrompt &&
                last?.role === "assistant" &&
                prevLast?.role === "user" &&
                prevLast.content.trim() === snapPrompt
              ) {
                // Transcript already flushed partial assistant steps for this in-flight turn
                msgs[msgs.length - 1] = snapAssistant;
              } else if (snapPrompt && last?.role === "user" && last.content.trim() === snapPrompt) {
                msgs.push(snapAssistant);
              } else {
                if (snapPrompt) {
                  msgs.push({
                    id: uid("u"),
                    role: "user",
                    content: snapPrompt,
                    created_at: new Date(startedSec * 1000).toISOString(),
                  });
                }
                msgs.push(snapAssistant);
              }

              return {
                ...prev,
                sessionId: cid || prev.sessionId,
                runKey: String(ev.run_key || cid || prev.runKey || ""),
                title: String(ev.title || "").trim() || prev.title,
                cwd: String(ev.cwd || "") || prev.cwd,
                model: String(ev.model || "") || prev.model,
                statusText: String(ev.status_text || ""),
                contextUsage: snapCtx || prev.contextUsage,
                messages: msgs,
                streaming: true,
                loading: false,
              };
            });
          } else if (type === "init") {
            const cid = String(ev.conversation_id || "");
            if (cid) currentSessionId = cid;
            if (ev.cwd) currentCwd = String(ev.cwd);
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
            terminalReceived = true;
            const cid = String(ev.conversation_id || currentSessionId);
            if (cid) currentSessionId = cid;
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
                .sessionDetail(cid, nodeId)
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
            terminalReceived = true;
            patchAssistant((m) => ({ ...m, status: "ABORTED" }));
          } else if (type === "error") {
            terminalReceived = true;
            patchAssistant((m) => ({
              ...m,
              status: "ERROR",
              error: String(ev.message || "执行出错"),
            }));
          }
        },
        onError: (err) => {
          flushTextBuffer();
          if (abortControllers.current[tabId] === controller) {
            delete abortControllers.current[tabId];
          }
          // Transient network disconnect while background run continues: try auto-reattaching
          if (!controller.signal.aborted && currentSessionId && opts.onReconnectNeeded) {
            opts.onReconnectNeeded(currentSessionId, currentCwd);
            return;
          }
          patchAssistant((m) => ({ ...m, status: "ERROR", error: err.message }));
          updateTab(tabId, (prev) => ({ ...prev, streaming: false, runKey: null, statusText: "" }));
        },
        onDone: () => {
          flushTextBuffer();
          if (abortControllers.current[tabId] === controller) {
            delete abortControllers.current[tabId];
          }
          // If SSE stream closed unexpectedly without terminal event (e.g. proxy timeout), re-attach
          if (!terminalReceived && !controller.signal.aborted && currentSessionId && opts.onReconnectNeeded) {
            opts.onReconnectNeeded(currentSessionId, currentCwd);
            return;
          }
          const targetId = assistantMsgId;
          updateTab(tabId, (prev) => ({
            ...prev,
            streaming: false,
            runKey: null,
            statusText: "",
            messages: prev.messages.map((m) =>
              m.id === targetId && m.status === "STREAMING" ? { ...m, status: "DONE" } : m
            ),
          }));
          refreshSessions(searchQueryRef.current, nodeId);
          refreshGit(currentCwd, nodeId);
        },
      };
    },
    [refreshGit, refreshSessions, updateTab]
  );

  // Re-attach to an in-flight background conversation seamlessly
  const attachToSession = useCallback(
    (tabId: string, sessionId: string, nodeId: string, cwd: string, retryCount = 0) => {
      if (!sessionId) return;
      // Detach any existing browser-side listener on this tab (never aborts backend!)
      abortControllers.current[tabId]?.abort();
      const controller = new AbortController();
      abortControllers.current[tabId] = controller;

      updateTab(tabId, (prev) => ({
        ...prev,
        streaming: true,
        runKey: prev.runKey || sessionId,
        statusText: retryCount > 0 ? "连接波动，正在重新接管后台对话…" : prev.statusText || "",
      }));

      const callbacks = createStreamCallbacks({
        tabId,
        initialAssistantMsgId: "",
        nodeId,
        cwd,
        initialSessionId: sessionId,
        controller,
        onReconnectNeeded:
          retryCount < 3
            ? (sid, nextCwd) => {
                window.setTimeout(() => {
                  if (!controller.signal.aborted) {
                    attachToSession(tabId, sid, nodeId, nextCwd, retryCount + 1);
                  }
                }, 900);
              }
            : undefined,
      });

      void attachChat(sessionId, nodeId, callbacks, controller.signal);
    },
    [createStreamCallbacks, updateTab]
  );

  // Initial bootstrap & restore previously open session / in-flight background runs
  useEffect(() => {
    let cancelled = false;
    api
      .bootstrap()
      .then(async (data) => {
        if (cancelled) return;
        setHostname(data.hostname);
        setAgyVersion(data.agy_version);
        setDefaultCwd(data.default_cwd);
        setModels(data.models);
        setAccounts(data.accounts);
        setBookmarks(data.bookmarks || []);
        setNodes(data.nodes || []);
        if (data.update_status) {
          setUpdateStatus(data.update_status);
        }

        const preferredModel =
          localStorage.getItem("agy-web-model") ||
          data.models.find((m) => m.id.includes("gemini-4-neon-high"))?.id ||
          data.models[0]?.id ||
          "";

        const activeRuns: ActiveRunInfo[] = data.active_runs || [];
        const activeRunIds = new Set(activeRuns.map((r) => r.conversation_id).filter(Boolean));
        const saved = loadSavedTabs();

        // Build restored tabs list if user previously had open sessions OR if there are running background sessions
        const restoreList: { sessionId: string; nodeId: string; title: string; cwd: string }[] = [];
        const seenKeys = new Set<string>();
        if (saved && saved.tabs.length > 0) {
          for (const st of saved.tabs) {
            const k = `${st.nodeId}:${st.sessionId}`;
            if (st.sessionId && !seenKeys.has(k)) {
              seenKeys.add(k);
              restoreList.push(st);
            }
          }
        }
        // Also ensure any active server background run is surfaced if no saved tab exists
        if (restoreList.length === 0 && activeRuns.length > 0) {
          for (const r of activeRuns) {
            if (!r.conversation_id) continue;
            const k = `:${r.conversation_id}`;
            if (!seenKeys.has(k)) {
              seenKeys.add(k);
              restoreList.push({
                sessionId: r.conversation_id,
                nodeId: "",
                title: r.title || `进行中的会话 ${r.conversation_id.slice(0, 8)}`,
                cwd: r.cwd || data.default_cwd,
              });
            }
          }
        }

        if (restoreList.length > 0) {
          const restoredTabs: OpenTab[] = restoreList.map((rt) => ({
            tabId: uid("tab"),
            sessionId: rt.sessionId,
            title: rt.title || "会话",
            cwd: rt.cwd || data.default_cwd,
            nodeId: rt.nodeId || "",
            model: preferredModel,
            effort: "",
            mode: "bypass",
            messages: [],
            usage: {},
            artifacts: [],
            loading: true,
            streaming: activeRunIds.has(rt.sessionId) && !rt.nodeId,
            runKey: activeRunIds.has(rt.sessionId) && !rt.nodeId ? rt.sessionId : null,
          }));

          const targetActive =
            restoredTabs.find(
              (t) =>
                saved?.activeSessionId &&
                t.sessionId === saved.activeSessionId &&
                t.nodeId === (saved.activeNodeId || "")
            ) || restoredTabs[restoredTabs.length - 1];

          setTabs(restoredTabs);
          setActiveTabId(targetActive.tabId);
          bootstrappedRef.current = true;

          // Load details for all restored tabs and automatically attach to any running ones
          for (const rt of restoredTabs) {
            const sid = rt.sessionId!;
            api
              .sessionDetail(sid, rt.nodeId)
              .then((detail) => {
                if (cancelled) return;
                const isRunning = Boolean(detail.running || (!rt.nodeId && activeRunIds.has(sid)));
                updateTab(rt.tabId, (prev) => ({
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
                if (isRunning) {
                  attachToSession(rt.tabId, sid, rt.nodeId, detail.cwd || rt.cwd || data.default_cwd);
                }
              })
              .catch(() => {
                if (cancelled) return;
                updateTab(rt.tabId, (prev) => ({ ...prev, loading: false, streaming: false }));
              });
          }
        } else {
          setTabs((prev) => {
            if (prev.length === 1 && !prev[0].sessionId && !prev[0].cwd) {
              return [{ ...prev[0], cwd: data.default_cwd, model: preferredModel }];
            }
            return prev;
          });
          bootstrappedRef.current = true;
        }
      })
      .catch(() => {
        bootstrappedRef.current = true;
      });

    refreshSessions("", "");
    return () => {
      cancelled = true;
    };
  }, [attachToSession, refreshSessions, updateTab]);

  // Low-frequency sidebar refresh while any session is running in background (pauses when hidden)
  const hasAnyRunning = useMemo(
    () => tabs.some((t) => t.streaming) || sessions.some((s) => s.running),
    [tabs, sessions]
  );

  useEffect(() => {
    if (!hasAnyRunning) return;
    const nodeId = activeTab?.nodeId || "";
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshSessions(searchQueryRef.current, nodeId);
      }
    }, 10000);
    return () => window.clearInterval(timer);
  }, [hasAnyRunning, activeTab?.nodeId, refreshSessions]);

  const handleTogglePcMode = useCallback(
    (val: boolean) => {
      setPcMode(val);
      localStorage.setItem("agy-web-pc-mode", val ? "1" : "0");
      if (val) {
        void refreshNodes();
      } else {
        setTabs((prev) =>
          prev.map((t) =>
            t.nodeId
              ? { ...t, nodeId: "", cwd: defaultCwd || "/root" }
              : t
          )
        );
      }
    },
    [defaultCwd, refreshNodes]
  );

  // Poll connected PC nodes only when PC Mode is enabled
  useEffect(() => {
    if (!pcMode) return;
    void refreshNodes();
    const nodeTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshNodes();
      }
    }, 8000);
    return () => window.clearInterval(nodeTimer);
  }, [pcMode, refreshNodes]);

  // Debounced search sessions (scoped to active tab's machine node)
  useEffect(() => {
    const nodeId = activeTab?.nodeId || "";
    const timer = setTimeout(() => {
      refreshSessions(searchQuery, nodeId);
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery, activeTab?.nodeId, refreshSessions]);

  // Refresh Git & Slash commands when active tab's cwd or node changes
  useEffect(() => {
    const nodeId = activeTab?.nodeId || "";
    const cwd = activeTab?.cwd || defaultCwd;
    if (!cwd) return;
    refreshGit(cwd, nodeId);
    api
      .slashCommands(cwd, nodeId)
      .then((r) => setSlashCommands(r.commands))
      .catch(() => {});
  }, [activeTab?.cwd, activeTab?.nodeId, defaultCwd, refreshGit]);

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
      const targetNode = activeTab?.nodeId || "";
      const newTab = createEmptyTab(targetCwd, activeTab?.model || defaultModelId, targetNode);
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.tabId);
    },
    [activeTab?.cwd, activeTab?.nodeId, activeTab?.model, defaultCwd, defaultModelId]
  );

  // Global keyboard shortcuts (properly memoized dependencies)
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
  }, [handleNewTab]);

  const handleCloseTab = useCallback(
    (tabId: string) => {
      // Only detach browser SSE listener; NEVER abort the background conversation on server!
      if (abortControllers.current[tabId]) {
        abortControllers.current[tabId].abort();
        delete abortControllers.current[tabId];
      }
      setTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.findIndex((t) => t.tabId === tabId);
        const nextTabs = prev.filter((t) => t.tabId !== tabId);
        if (activeTabId === tabId) {
          const fallback = nextTabs[Math.max(0, idx - 1)] || nextTabs[0];
          setActiveTabId(fallback.tabId);
        }
        return nextTabs;
      });
    },
    [activeTabId]
  );

  const handleSelectSession = useCallback(
    async (session: SessionSummary) => {
      const nodeId = activeTab?.nodeId || "";
      // If already open in a tab, focus it (and attach if running in background)
      const existing = tabs.find((t) => t.sessionId === session.id && t.nodeId === nodeId);
      if (existing) {
        setActiveTabId(existing.tabId);
        if (session.running && !existing.streaming) {
          attachToSession(existing.tabId, session.id, nodeId, existing.cwd || session.cwd || defaultCwd);
        }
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
        nodeId,
        model: session.model || activeTab?.model || defaultModelId,
        effort: session.effort || "",
        mode: (session.mode as PermissionMode) || "bypass",
        messages: [],
        usage: {},
        artifacts: [],
        loading: true,
        streaming: Boolean(session.running),
        runKey: session.running ? session.id : null,
      };

      if (reuseActive) {
        updateTab(targetTabId, () => placeholder);
      } else {
        setTabs((prev) => [...prev, placeholder]);
      }
      setActiveTabId(targetTabId);

      try {
        const detail = await api.sessionDetail(session.id, nodeId);
        const isRunning = Boolean(detail.running || session.running);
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
        if (isRunning) {
          attachToSession(targetTabId, session.id, nodeId, detail.cwd || session.cwd || defaultCwd);
        }
      } catch {
        updateTab(targetTabId, (prev) => ({ ...prev, loading: false, streaming: false }));
      }
    },
    [activeTab, attachToSession, defaultCwd, defaultModelId, tabs, updateTab]
  );

  const handleSend = useCallback(
    async (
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
      const nodeId = activeTab.nodeId || "";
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

      const callbacks = createStreamCallbacks({
        tabId,
        initialAssistantMsgId: assistantMsgId,
        nodeId,
        cwd,
        initialSessionId: effectiveSessionId,
        controller,
        onReconnectNeeded: (sid, nextCwd) => {
          window.setTimeout(() => {
            if (!controller.signal.aborted) {
              attachToSession(tabId, sid, nodeId, nextCwd, 1);
            }
          }, 900);
        },
      });

      await streamChat(
        {
          prompt: wirePrompt,
          cwd,
          node: nodeId || undefined,
          conversation_id: effectiveSessionId,
          model: activeTab.model || undefined,
          effort: activeTab.effort || undefined,
          mode: activeTab.mode || "bypass",
          run_key: runKey,
        },
        callbacks,
        controller.signal
      );
    },
    [activeTab, attachToSession, createStreamCallbacks, defaultCwd, updateTab]
  );

  const handleEditResend = useCallback(
    async (messageId: string, newContent: string) => {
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
    },
    [activeTab, handleSend]
  );

  const handleAbort = useCallback(async () => {
    if (!activeTab) return;
    const key = activeTab.runKey || activeTab.sessionId;
    if (key) {
      api.abortChat(key, activeTab.nodeId || "").catch(() => {});
    }
    abortControllers.current[activeTab.tabId]?.abort();
    updateTab(activeTab.tabId, (prev) => ({
      ...prev,
      streaming: false,
      runKey: null,
      statusText: "",
    }));
  }, [activeTab, updateTab]);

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
    const nid = activeTab?.nodeId || "";
    await api.patchSession(s.id, { pinned: !s.pinned }, nid);
    refreshSessions(searchQuery, nid);
  };

  const handleRenameSession = async (s: SessionSummary, title: string) => {
    const nid = activeTab?.nodeId || "";
    await api.patchSession(s.id, { title }, nid);
    setTabs((prev) => prev.map((t) => (t.sessionId === s.id ? { ...t, title } : t)));
    refreshSessions(searchQuery, nid);
  };

  const handleArchiveSession = async (s: SessionSummary) => {
    const nid = activeTab?.nodeId || "";
    await api.deleteSession(s.id, nid);
    refreshSessions(searchQuery, nid);
  };

  const handleSelectDirectory = (newPath: string, newNodeId = activeTab?.nodeId || "") => {
    if (!activeTab) return;
    const nodeChanged = newNodeId !== (activeTab.nodeId || "");
    updateTab(activeTab.tabId, (prev) => ({
      ...prev,
      cwd: newPath,
      nodeId: newNodeId,
      // Switching to a different machine starts a clean session unless already empty
      ...(nodeChanged && prev.messages.length === 0 ? { sessionId: null } : {}),
    }));
    if (activeTab.sessionId && !nodeChanged) {
      api.patchSession(activeTab.sessionId, { cwd: newPath }, newNodeId).catch(() => {});
    }
  };

  const openDirPicker = (presetNodeId?: string, presetPath?: string) => {
    if (presetNodeId !== undefined) {
      setDirPickerPreset({ nodeId: presetNodeId, path: presetPath ?? "" });
    } else {
      setDirPickerPreset(null);
    }
    setDirPickerOpen(true);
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
  const currentNodeId = activeTab?.nodeId || "";
  const activeNode = useMemo(
    () => nodes.find((n) => n.id === currentNodeId) || null,
    [nodes, currentNodeId]
  );
  const isEmptyHome = !activeTab?.loading && (activeTab?.messages.length || 0) === 0;

  return (
    <div className="h-full w-full flex overflow-hidden relative">
      {/* Calm Ambient Backdrop */}
      <div className="ambient-backdrop" aria-hidden="true" />

      {/* Left Sidebar */}
      <Sidebar
        open={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        sessions={sessions}
        activeSessionId={activeTab?.sessionId || null}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onRefresh={() => refreshSessions(searchQuery, currentNodeId)}
        onNewChat={handleNewTab}
        onSelectSession={handleSelectSession}
        onPinSession={handlePinSession}
        onRenameSession={handleRenameSession}
        onArchiveSession={handleArchiveSession}
        onOpenSettings={(tab) => openSettings(tab)}
        agyVersion={agyVersion}
        hasFreshUpdate={hasFreshUpdate}
        hostname={activeNode ? `${activeNode.name} (PC)` : hostname}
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
          activeNode={activeNode}
          gitStatus={gitStatus}
          onOpenDirPicker={() => openDirPicker()}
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

        <div
          className={
            isEmptyHome
              ? "flex-1 min-h-0 flex flex-col justify-center pb-[min(7vh,56px)] relative z-10"
              : "flex-1 min-h-0 flex flex-col relative z-10"
          }
        >
          <ChatCanvas
            messages={activeTab?.messages || []}
            loading={Boolean(activeTab?.loading)}
            streaming={Boolean(activeTab?.streaming)}
            statusText={activeTab?.statusText}
            showBackendModel={showBackendModel}
            onEditResend={handleEditResend}
            isEmptyHome={isEmptyHome}
          />

          <Composer
            value={currentDraft}
            onChange={setCurrentDraft}
            onSend={handleSend}
            onAbort={handleAbort}
            streaming={Boolean(activeTab?.streaming)}
            cwd={currentCwd}
            nodeId={currentNodeId}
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
            placement={isEmptyHome ? "center" : "bottom"}
          />

          {isEmptyHome && (
            <div className="px-4 sm:px-6 pt-3.5 shrink-0 relative z-10 animate-fade-in">
              <div className="max-w-[740px] mx-auto flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 text-[12px]">
                <button
                  type="button"
                  onClick={() => openDirPicker(currentNodeId, currentCwd)}
                  title={`当前工作区: ${currentCwd || "/root"}\n点击切换目录`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {activeNode ? (
                    <>
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ background: "var(--ok)" }}
                      />
                      <span style={{ color: "var(--text-secondary)" }}>{activeNode.name}</span>
                      <span className="opacity-40">·</span>
                    </>
                  ) : (
                    <FolderOpen className="w-3.5 h-3.5 opacity-70 shrink-0" />
                  )}
                  <span className="font-mono max-w-[320px] truncate">{currentCwd || "/root"}</span>
                </button>

                {gitStatus?.is_repo && gitStatus.branch && (
                  <button
                    type="button"
                    onClick={() => setRightOpen(true)}
                    title="在右侧面板查看 Git 状态"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-full font-mono text-[11.5px] cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <GitBranch className="w-3 h-3 opacity-75" style={{ color: "var(--ok)" }} />
                    <span>{gitStatus.branch}</span>
                    {(gitStatus.files?.length || 0) > 0 && (
                      <span className="opacity-75">· {gitStatus.files?.length}</span>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right Workspace Inspector */}
      <RightPanel
        open={rightOpen}
        onClose={() => setRightOpen(false)}
        sessionId={activeTab?.sessionId || null}
        cwd={currentCwd}
        nodeId={currentNodeId}
        hostname={hostname}
        defaultServerCwd={defaultCwd}
        nodes={pcMode ? nodes : []}
        pcMode={pcMode}
        onTogglePcMode={handleTogglePcMode}
        streaming={Boolean(activeTab?.streaming)}
        gitStatus={gitStatus}
        onRefreshGit={() => refreshGit(currentCwd, currentNodeId)}
        onRefreshNodes={refreshNodes}
        onSelectWorkspace={handleSelectDirectory}
        artifacts={activeTab?.artifacts || []}
        usage={activeTab?.usage || {}}
        contextUsage={activeTab?.contextUsage || null}
        onMentionFile={handleMentionFile}
      />

      {/* Modals */}
      <DirectoryPickerModal
        open={dirPickerOpen}
        initialPath={dirPickerPreset ? dirPickerPreset.path : currentCwd}
        initialNodeId={dirPickerPreset ? dirPickerPreset.nodeId : currentNodeId}
        hostname={hostname}
        defaultServerCwd={defaultCwd}
        nodes={pcMode ? nodes : []}
        pcMode={pcMode}
        bookmarks={bookmarks}
        onRefreshNodes={refreshNodes}
        onClose={() => {
          setDirPickerOpen(false);
          setDirPickerPreset(null);
        }}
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
        pcMode={pcMode}
        onTogglePcMode={handleTogglePcMode}
        updateStatus={updateStatus}
        onRunUpdate={handleRunUpdate}
      />
    </div>
  );
};
