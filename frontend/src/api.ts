import type {
  AccountsPayload,
  BootstrapPayload,
  EcosystemPayload,
  FileReadResponse,
  FsListResponse,
  FsSearchItem,
  GitStatusResponse,
  ModelItem,
  SessionDetail,
  SessionSummary,
  SlashCommandItem,
  UpdateStatusPayload,
} from "./types";

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const data = await res.json();
      if (data?.detail) msg = String(data.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  bootstrap: () => jsonFetch<BootstrapPayload>("/api/bootstrap"),

  models: (refresh = false) =>
    jsonFetch<{ models: ModelItem[] }>(`/api/models?refresh=${refresh ? "true" : "false"}`),

  accounts: () => jsonFetch<AccountsPayload>("/api/accounts"),

  switchAccount: (target: string) =>
    jsonFetch<AccountsPayload & { ok: boolean; output?: string }>("/api/accounts/switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target }),
    }),

  ecosystem: (cwd = "", refresh = false) =>
    jsonFetch<EcosystemPayload>(
      `/api/ecosystem?cwd=${encodeURIComponent(cwd)}&refresh=${refresh ? "true" : "false"}`
    ),

  updateStatus: () => jsonFetch<UpdateStatusPayload>("/api/update/status"),

  runUpdate: () =>
    jsonFetch<{
      ok: boolean;
      upgraded: boolean;
      from_version: string;
      to_version: string;
      output: string;
      status: UpdateStatusPayload;
      models?: ModelItem[];
    }>("/api/update/run", { method: "POST" }),

  slashCommands: (cwd = "") =>
    jsonFetch<{ commands: SlashCommandItem[] }>(
      `/api/slash-commands?cwd=${encodeURIComponent(cwd)}`
    ),

  sessions: (q = "", workspace = "") =>
    jsonFetch<{ sessions: SessionSummary[] }>(
      `/api/sessions?q=${encodeURIComponent(q)}&workspace=${encodeURIComponent(workspace)}`
    ),

  sessionDetail: (id: string) => jsonFetch<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`),

  patchSession: (id: string, patch: Record<string, unknown>) =>
    jsonFetch<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),

  deleteSession: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  abortChat: (runKey: string) =>
    jsonFetch<{ ok: boolean; killed: boolean }>("/api/chat/abort", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ run_key: runKey }),
    }),

  fsList: (path = "", showHidden = false) =>
    jsonFetch<FsListResponse>(
      `/api/fs/list?path=${encodeURIComponent(path)}&show_hidden=${showHidden ? "true" : "false"}`
    ),

  fsSearch: (cwd: string, q = "") =>
    jsonFetch<{ files: FsSearchItem[] }>(
      `/api/fs/search?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(q)}`
    ),

  fsRead: (path: string) =>
    jsonFetch<FileReadResponse>(`/api/fs/read?path=${encodeURIComponent(path)}`),

  fsWrite: (path: string, content: string) =>
    jsonFetch<{ ok: boolean; size: number }>("/api/fs/write", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, content }),
    }),

  fsMkdir: (path: string) =>
    jsonFetch<{ ok: boolean; path: string }>("/api/fs/mkdir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    }),

  fsUpload: async (cwd: string, file: File) => {
    const fd = new FormData();
    fd.append("cwd", cwd);
    fd.append("file", file);
    const res = await fetch("/api/fs/upload", { method: "POST", body: fd });
    if (!res.ok) throw new Error(`上传失败: ${res.status}`);
    return res.json() as Promise<{
      ok: boolean;
      name: string;
      rel_path: string;
      abs_path: string;
      size: number;
    }>;
  },

  bookmark: (path: string, action: "add" | "remove" = "add") =>
    jsonFetch<{ bookmarks: string[] }>("/api/bookmarks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, action }),
    }),

  gitStatus: (cwd: string) =>
    jsonFetch<GitStatusResponse>(`/api/git/status?cwd=${encodeURIComponent(cwd)}`),

  gitDiff: (cwd: string, file = "", staged = false) =>
    jsonFetch<{ diff: string; file: string }>(
      `/api/git/diff?cwd=${encodeURIComponent(cwd)}&file=${encodeURIComponent(file)}&staged=${staged ? "true" : "false"}`
    ),
};

export interface StreamCallbacks {
  onEvent: (ev: Record<string, unknown>) => void;
  onError: (err: Error) => void;
  onDone: () => void;
}

export async function streamChat(
  payload: {
    prompt: string;
    cwd: string;
    conversation_id?: string | null;
    model?: string;
    effort?: string;
    mode?: string;
    run_key?: string;
  },
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  try {
    const res = await fetch("/api/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok || !res.body) {
      let errText = `请求失败 (${res.status})`;
      try {
        const d = await res.json();
        if (d?.detail) errText = String(d.detail);
      } catch {
        // ignore
      }
      throw new Error(errText);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const parts = buffer.split("\n\n");
      buffer = parts.pop() || "";

      for (const chunk of parts) {
        const lines = chunk.split("\n");
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith("data:")) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          try {
            const ev = JSON.parse(jsonStr);
            callbacks.onEvent(ev);
          } catch {
            // ignore malformed event
          }
        }
      }
    }
    callbacks.onDone();
  } catch (err) {
    if ((err as Error)?.name === "AbortError") {
      callbacks.onDone();
      return;
    }
    callbacks.onError(err instanceof Error ? err : new Error(String(err)));
  }
}
