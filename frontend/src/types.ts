export type ThemeId = "linen" | "dusk" | "midnight";

export type PermissionMode = "bypass" | "auto" | "accept-edits" | "plan";

export interface ModelItem {
  id: string;
  label: string;
  group: string;
}

export interface AccountItem {
  index: number;
  id: string;
  email: string;
  plan: string;
  status: string;
  active: boolean;
}

export interface AccountsPayload {
  available: boolean;
  current_id?: string | null;
  current_email?: string | null;
  accounts: AccountItem[];
}

export interface TokenUsage {
  input_tokens?: number;
  output_tokens?: number;
  thinking_tokens?: number;
  cache_read_tokens?: number;
  total_tokens?: number;
}

export interface ToolCallItem {
  id: string;
  step_index?: number;
  name: string;
  parameters: Record<string, unknown>;
  output: string;
  status: "ACTIVE" | "DONE" | "ERROR" | string;
  error?: string | null;
  duration_seconds?: number;
}

export interface SubagentRun {
  type_name?: string;
  role?: string;
  conversation_id?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  tools?: ToolCallItem[];
  subagents?: SubagentRun[];
  model?: string;
  backend_model?: string;
  model_enum?: string;
  backend_display_name?: string;
  created_at?: string;
  status?: "STREAMING" | "DONE" | "ERROR" | "ABORTED" | string;
  error?: string;
  duration_seconds?: number;
  ttft_seconds?: number;
  gen_seconds?: number;
  tokens_per_sec?: number | null;
  live_tok_per_sec?: number | null;
  live_tokens?: number;
  stream_started_at?: number;
  usage?: TokenUsage;
}

export interface SessionSummary {
  id: string;
  title: string;
  preview: string;
  step_count: number;
  last_modified: string;
  last_user_input?: string;
  cwd: string;
  workspaces?: string[];
  workspace_name: string;
  status?: string;
  agent_name?: string;
  pinned?: boolean;
  archived?: boolean;
  running?: boolean;
  model?: string;
  effort?: string;
  mode?: string;
}

export interface ArtifactItem {
  name: string;
  rel_path: string;
  abs_path: string;
  size: number;
  mtime: number;
  ext: string;
}

export interface SessionDetail {
  id: string;
  title: string;
  cwd: string;
  workspaces: string[];
  model: string;
  effort: string;
  mode: string;
  pinned: boolean;
  last_modified: string;
  running?: boolean;
  messages: ChatMessage[];
  usage: TokenUsage;
  contextUsage?: { used: number; size: number } | null;
  artifacts: ArtifactItem[];
}

export interface OpenTab {
  tabId: string;
  sessionId: string | null; // null until first turn creates a conversation_id
  title: string;
  cwd: string;
  nodeId: string; // "" = Linux server, otherwise connected remote PC node id
  model: string;
  effort: string;
  mode: PermissionMode;
  messages: ChatMessage[];
  usage: TokenUsage;
  contextUsage?: { used: number; size: number } | null;
  artifacts: ArtifactItem[];
  loading: boolean;
  streaming: boolean;
  runKey: string | null;
  statusText?: string;
}

export interface RemoteNodeItem {
  id: string;
  name: string;
  os: string;
  default_cwd: string;
  drives: string[];
  agy_version: string;
  connected_at: number;
  online: boolean;
}

export interface FsEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  mtime: number;
  ext: string;
}

export interface FsListResponse {
  path: string;
  name: string;
  parent: string | null;
  is_drives?: boolean;
  entries: FsEntry[];
}

export interface FsSearchItem {
  name: string;
  rel_path: string;
  abs_path: string;
  ext: string;
}

export interface FileReadResponse {
  path: string;
  name: string;
  size: number;
  mtime: number;
  ext: string;
  mime: string;
  kind: "text" | "markdown" | "image" | "binary";
  content: string | null;
  truncated: boolean;
}

export interface GitFileItem {
  path: string;
  abs_path: string;
  xy: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
}

export interface GitStatusResponse {
  is_repo: boolean;
  repo_root?: string;
  branch?: string;
  files?: GitFileItem[];
  dirty?: boolean;
  recent_commits?: { hash: string; subject: string; time: string }[];
}

export interface SlashCommandItem {
  name: string;
  description: string;
  kind: "builtin" | "skill";
  scope?: string;
}

export interface UpdateHistoryEntry {
  time: string;
  trigger: string;
  ok: boolean;
  upgraded: boolean;
  from_version: string;
  to_version: string;
  output: string;
}

export interface UpdateStatusPayload {
  current_version: string;
  last_checked_at?: string;
  last_updated_at?: string;
  last_from_version?: string;
  last_to_version?: string;
  last_ok?: boolean;
  last_output?: string;
  schedule?: string;
  history?: UpdateHistoryEntry[];
}

export interface ActiveRunInfo {
  run_key: string;
  conversation_id: string;
  cwd: string;
  model: string;
  title?: string;
  started_at: number;
}

export interface BootstrapPayload {
  hostname: string;
  os: string;
  agy_version: string;
  default_cwd: string;
  models: ModelItem[];
  accounts: AccountsPayload;
  bookmarks: string[];
  cli_settings: Record<string, unknown>;
  active_runs?: ActiveRunInfo[];
  nodes?: RemoteNodeItem[];
  update_status?: UpdateStatusPayload;
}

export interface EcosystemPayload {
  mcp: { name: string; type: string; status: string; target: string }[];
  plugins: { name: string; status: string; version: string; source: string; components: string }[];
  skills: { name: string; command: string; description: string; scope: string; path: string }[];
  slash_commands: SlashCommandItem[];
  cli_settings: { path: string; exists: boolean; settings: Record<string, unknown> };
}

export interface SystemStats {
  hostname: string;
  os: string;
  cpu_count: number;
  load_1m: number | null;
  uptime_seconds: number | null;
  mem_total: number;
  mem_used: number;
  mem_avail: number;
  mem_percent: number | null;
  disk_total: number;
  disk_used: number;
  disk_free: number;
  disk_percent: number | null;
  active_runs: number;
}
