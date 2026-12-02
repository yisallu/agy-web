#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Native Antigravity CLI (`agy`) execution engine.
Powered by persistent `agy acp` (Agent Client Protocol) daemon for:
- Instant follow-up turns (zero 4.5s cold start!)
- Real-time `agent_thought_chunk` streaming during thinking (no 10s+ silent freeze!)
- Real-time `agent_message_chunk`, `tool_call`, `tool_call_update`, `usage_update`, `session_info_update`
- Clean `session/cancel` abort
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import time
from pathlib import Path
from typing import Any, AsyncIterator, Optional

from fastapi import Request

from .acp_client import AcpDaemon, AcpSessionError
from .sessions import get_latest_backend_model, update_session_meta
from .workspace import get_default_cwd


def find_agy_bin() -> str:
    env_bin = os.environ.get("AGY_BIN")
    if env_bin and Path(env_bin).exists():
        return env_bin
    found = shutil.which("agy")
    if found:
        return found
    for candidate in ("/root/.local/bin/agy", os.path.expanduser("~/.local/bin/agy")):
        if Path(candidate).exists():
            return candidate
    return "agy"


AGY_BIN = find_agy_bin()


def _build_env() -> dict[str, str]:
    env = dict(os.environ)
    if os.name != "nt":
        extra_bin = "/root/.local/bin:/usr/local/bin"
        env["PATH"] = f"{extra_bin}:{env.get('PATH', '')}"
        env.setdefault("HOME", os.path.expanduser("~"))
    return env


# Singleton persistent ACP daemon
_ACP = AcpDaemon(AGY_BIN, _build_env)

# Per-session execution locks & decoupled background run registry
_RUN_LOCKS: dict[str, asyncio.Lock] = {}
_ACTIVE_RUNS: dict[str, "BackgroundRun"] = {}
_RECENT_RUNS: dict[str, "BackgroundRun"] = {}
_BACKGROUND_TASKS: set[asyncio.Task[Any]] = set()
_ABORT_REQUESTS: set[str] = set()
_RECENT_TTL_SECONDS = 60.0

# Cached CLI introspection (models, version, mcp, plugins)
_CACHE: dict[str, tuple[float, Any]] = {}


def _get_lock(run_key: str) -> asyncio.Lock:
    if run_key not in _RUN_LOCKS:
        _RUN_LOCKS[run_key] = asyncio.Lock()
    return _RUN_LOCKS[run_key]


def _prune_recent_runs() -> None:
    now = time.time()
    for k, run in list(_RECENT_RUNS.items()):
        if run.finished_at and (now - run.finished_at) > _RECENT_TTL_SECONDS:
            _RECENT_RUNS.pop(k, None)


def kill_proc(proc: asyncio.subprocess.Process) -> None:
    try:
        if proc.returncode is None:
            proc.terminate()
    except Exception:
        pass
    try:
        if proc.returncode is None:
            proc.kill()
    except Exception:
        pass


async def restart_acp_daemon() -> None:
    """Restart ACP daemon (called after agy-switch account switch or agy update)."""
    await _ACP.restart()


def find_run(key_or_sid: str, include_recent: bool = False) -> Optional["BackgroundRun"]:
    if not key_or_sid:
        return None
    run = _ACTIVE_RUNS.get(key_or_sid)
    if run is not None:
        return run
    if include_recent:
        _prune_recent_runs()
        return _RECENT_RUNS.get(key_or_sid)
    return None


def abort_run(run_key: str) -> bool:
    if not run_key:
        return False
    _ABORT_REQUESTS.add(run_key)
    run = _ACTIVE_RUNS.get(run_key)
    if not run:
        # Fallback: scan by conversation_id / run_key
        for candidate in list(_ACTIVE_RUNS.values()):
            if candidate.run_key == run_key or candidate.conversation_id == run_key:
                run = candidate
                break
    if not run:
        return False
    if run.conversation_id:
        _ABORT_REQUESTS.add(run.conversation_id)
    run.request_abort()
    return True


def get_active_runs() -> list[dict[str, Any]]:
    out = []
    seen: set[int] = set()
    for run in list(_ACTIVE_RUNS.values()):
        rid = id(run)
        if rid in seen or run.done:
            continue
        seen.add(rid)
        out.append(
            {
                "run_key": run.run_key,
                "conversation_id": run.conversation_id or "",
                "cwd": run.cwd or "",
                "model": run.model or "",
                "title": run.title or "",
                "started_at": run.started_at or 0,
            }
        )
    return out


async def _run_cli_text(args: list[str], timeout: float = 15.0) -> tuple[int, str, str]:
    proc = await asyncio.create_subprocess_exec(
        AGY_BIN,
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=_build_env(),
    )
    try:
        out_b, err_b = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        kill_proc(proc)
        return 124, "", "timeout"
    return (
        proc.returncode or 0,
        out_b.decode("utf-8", errors="replace"),
        err_b.decode("utf-8", errors="replace"),
    )


def _group_model(slug: str, label: str) -> str:
    s = slug.lower()
    if "neon" in s:
        return "Gemini 4 Neon"
    if "carbon" in s:
        return "Gemini 4 Carbon"
    if "argon" in s:
        return "Gemini 4 Argon"
    if "hydrogen" in s:
        return "Gemini 4 Hydrogen"
    if "orchestrator" in s:
        return "Orchestrator"
    if "flash" in s:
        return "Gemini Flash"
    if "claude-opus" in s:
        return "Claude Opus"
    if "claude-sonnet" in s:
        return "Claude Sonnet"
    if "gpt" in s:
        return "GPT / OSS"
    return "Other"


def invalidate_models_cache() -> None:
    _CACHE.pop("models", None)


def invalidate_all_caches() -> None:
    _CACHE.clear()


async def list_models(force: bool = False) -> list[dict[str, Any]]:
    now = time.time()
    cached = _CACHE.get("models")
    if not force and cached and now - cached[0] < 300:
        return cached[1]

    models: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    # 1. Include ACP catalog if already warmed (often richer than `agy models`)
    for m in _ACP.get_cached_models():
        mid = m.get("id") or ""
        lbl = m.get("label") or mid
        if mid and mid not in seen_ids:
            seen_ids.add(mid)
            models.append({"id": mid, "label": lbl, "group": _group_model(mid, lbl)})

    # 2. Merge with `agy models`
    rc, stdout, _ = await _run_cli_text(["models"], timeout=15.0)
    if rc == 0:
        for line in stdout.splitlines():
            line = line.strip()
            if not line or line.startswith("Fetching") or "\t" not in line:
                continue
            slug, label = line.split("\t", 1)
            slug = slug.strip()
            label = label.strip()
            if slug and slug not in seen_ids:
                seen_ids.add(slug)
                models.append({"id": slug, "label": label, "group": _group_model(slug, label)})

    if models:
        _CACHE["models"] = (now, models)
    elif cached:
        return cached[1]
    return models


async def get_cli_version() -> str:
    cached = _CACHE.get("version")
    if cached and time.time() - cached[0] < 600:
        return cached[1]
    rc, stdout, _ = await _run_cli_text(["--version"], timeout=10.0)
    ver = stdout.strip().splitlines()[-1].strip() if rc == 0 and stdout.strip() else "unknown"
    _CACHE["version"] = (time.time(), ver)
    return ver


async def list_mcp_servers(force: bool = False) -> list[dict[str, Any]]:
    now = time.time()
    cached = _CACHE.get("mcp")
    if not force and cached and now - cached[0] < 120:
        return cached[1]

    rc, stdout, _ = await _run_cli_text(["mcp", "list"], timeout=12.0)
    servers: list[dict[str, Any]] = []
    if rc == 0:
        lines = [ln.rstrip() for ln in stdout.splitlines() if ln.strip()]
        for ln in lines:
            if ln.startswith("NAME") or ln.startswith("---") or "No MCP" in ln:
                continue
            parts = re.split(r"\s{2,}", ln.strip())
            if len(parts) >= 3:
                servers.append(
                    {
                        "name": parts[0],
                        "type": parts[1],
                        "status": parts[2],
                        "target": parts[3] if len(parts) > 3 else "",
                    }
                )
    _CACHE["mcp"] = (now, servers)
    return servers


async def list_plugins(force: bool = False) -> list[dict[str, Any]]:
    now = time.time()
    cached = _CACHE.get("plugins")
    if not force and cached and now - cached[0] < 120:
        return cached[1]

    rc, stdout, _ = await _run_cli_text(["plugin", "list"], timeout=12.0)
    plugins: list[dict[str, Any]] = []
    if rc == 0:
        current: Optional[dict[str, Any]] = None
        for ln in stdout.splitlines():
            m = re.match(r"^-\s+([^\s(]+)\s+\(([^)]+)\)", ln.strip())
            if m:
                if current:
                    plugins.append(current)
                status_parts = [p.strip() for p in m.group(2).split(",")]
                current = {
                    "name": m.group(1),
                    "status": status_parts[0] if status_parts else "enabled",
                    "version": status_parts[1] if len(status_parts) > 1 else "",
                    "source": "",
                    "components": "",
                }
            elif current:
                s = ln.strip()
                if s.startswith("Source:"):
                    current["source"] = s.split(":", 1)[1].strip()
                elif s.startswith("Components:"):
                    current["components"] = s.split(":", 1)[1].strip()
        if current:
            plugins.append(current)
    _CACHE["plugins"] = (now, plugins)
    return plugins


def _extract_tool_output(u: dict[str, Any]) -> tuple[str, Optional[str]]:
    raw_out = u.get("rawOutput")
    err_msg: Optional[str] = None
    out_str = ""

    if isinstance(raw_out, dict):
        if raw_out.get("error"):
            err_val = raw_out["error"]
            err_msg = err_val.get("message") if isinstance(err_val, dict) else str(err_val)
        if "output" in raw_out and raw_out["output"] is not None:
            out_str = str(raw_out["output"])
        elif not err_msg:
            out_str = json.dumps(raw_out, ensure_ascii=False, indent=2)
    elif isinstance(raw_out, str):
        out_str = raw_out

    if not out_str:
        content = u.get("content")
        if isinstance(content, list):
            parts = []
            for item in content:
                if isinstance(item, dict):
                    c = item.get("content")
                    if isinstance(c, dict) and c.get("text"):
                        parts.append(str(c["text"]))
                    elif item.get("text"):
                        parts.append(str(item["text"]))
            out_str = "\n".join(parts)

    if len(out_str) > 16000:
        out_str = out_str[:16000] + "\n…[输出过长已截断]"
    return out_str, err_msg


def _sse_line(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


class BackgroundRun:
    """
    Decoupled background agent turn runner.
    Runs to completion inside its own asyncio.Task regardless of HTTP client disconnects
    (closing/refreshing browser tabs or mobile screen sleep).
    Supports zero, one, or multiple concurrent SSE subscribers and atomic snapshot + tail attach.
    Only explicit `request_abort()` (user clicking Stop) cancels the underlying ACP turn.
    """

    def __init__(
        self,
        *,
        run_key: str,
        prompt: str,
        cwd: str,
        requested_conversation_id: Optional[str],
        model: Optional[str],
        effort: Optional[str],
        mode: str,
        add_dirs: Optional[list[str]],
    ) -> None:
        self.run_key = run_key
        self.prompt = prompt
        self.cwd = cwd
        self.requested_conversation_id = requested_conversation_id
        self.conversation_id = requested_conversation_id or ""
        self.model = model or ""
        self.effort = effort or ""
        self.mode = mode or "bypass"
        self.add_dirs = list(add_dirs or [])

        self.started_at = time.time()
        self.t_turn_start = time.monotonic()
        self.done = False
        self.finished_at = 0.0
        self.abort_requested = False

        # Live accumulated state for atomic snapshot replay on reconnect/attach
        self.title = ""
        self.status_text = ""
        self._thinking_parts: list[str] = []
        self._content_parts: list[str] = []
        self.tools: list[dict[str, Any]] = []
        self._tool_index: dict[str, int] = {}
        self.ttft_seconds: Optional[float] = None
        self.context_usage: Optional[dict[str, Any]] = None
        self.backend_model = ""
        self.model_enum = ""
        self.backend_display_name = ""
        self.final_event: Optional[dict[str, Any]] = None

        self._subscribers: set[asyncio.Queue[Optional[dict[str, Any]]]] = set()
        self._task: Optional[asyncio.Task[None]] = None

    def start(self) -> None:
        if self._task is not None:
            return
        task = asyncio.create_task(self._run(), name=f"agy-bg-run-{self.run_key}")
        self._task = task
        _BACKGROUND_TASKS.add(task)
        task.add_done_callback(_BACKGROUND_TASKS.discard)

    def request_abort(self) -> None:
        self.abort_requested = True
        sid = self.conversation_id
        if sid:
            try:
                t = asyncio.create_task(_ACP.cancel_session(sid))
                _BACKGROUND_TASKS.add(t)
                t.add_done_callback(_BACKGROUND_TASKS.discard)
            except Exception:
                pass

    def build_snapshot(self) -> dict[str, Any]:
        return {
            "type": "snapshot",
            "run_key": self.run_key,
            "conversation_id": self.conversation_id,
            "prompt": self.prompt,
            "cwd": self.cwd,
            "model": self.model,
            "mode": self.mode,
            "title": self.title,
            "status_text": self.status_text,
            "started_at": self.started_at,
            "thinking": "".join(self._thinking_parts),
            "content": "".join(self._content_parts),
            "tools": [dict(t) for t in self.tools],
            "ttft_seconds": self.ttft_seconds,
            "context_usage": dict(self.context_usage) if self.context_usage else None,
            "backend_model": self.backend_model,
            "model_enum": self.model_enum,
            "backend_display_name": self.backend_display_name,
            "done": self.done,
        }

    def subscribe(
        self, include_snapshot: bool = False
    ) -> tuple[Optional[dict[str, Any]], asyncio.Queue[Optional[dict[str, Any]]]]:
        """Atomically capture snapshot (optional) and subscribe to all subsequent events."""
        q: asyncio.Queue[Optional[dict[str, Any]]] = asyncio.Queue()
        snap = self.build_snapshot() if include_snapshot else None
        if self.done:
            if self.final_event is not None:
                q.put_nowait(self.final_event)
            q.put_nowait(None)
        else:
            self._subscribers.add(q)
        return snap, q

    def unsubscribe(self, q: asyncio.Queue[Optional[dict[str, Any]]]) -> None:
        self._subscribers.discard(q)

    def _publish(self, event: dict[str, Any]) -> None:
        etype = event.get("type")
        if etype == "init":
            cid = str(event.get("conversation_id") or "")
            if cid:
                self.conversation_id = cid
            if event.get("cwd"):
                self.cwd = str(event["cwd"])
            if event.get("model"):
                self.model = str(event["model"])
        elif etype == "status":
            self.status_text = str(event.get("message") or "")
        elif etype == "thinking":
            txt = str(event.get("text") or "")
            if txt:
                self._thinking_parts.append(txt)
            if isinstance(event.get("ttft_seconds"), (int, float)):
                self.ttft_seconds = float(event["ttft_seconds"])
        elif etype == "delta":
            txt = str(event.get("text") or "")
            if txt:
                self._content_parts.append(txt)
            if isinstance(event.get("ttft_seconds"), (int, float)):
                self.ttft_seconds = float(event["ttft_seconds"])
        elif etype == "tool":
            tc_id = str(event.get("tool_call_id") or "")
            item = {
                "id": tc_id or f"tc-{len(self.tools)}",
                "name": str(event.get("name") or "tool"),
                "parameters": event.get("parameters") if isinstance(event.get("parameters"), dict) else {},
                "output": str(event.get("output") or ""),
                "status": str(event.get("state") or "ACTIVE"),
                "error": event.get("error"),
                "duration_seconds": event.get("duration_seconds"),
            }
            idx = self._tool_index.get(item["id"])
            if idx is not None:
                prev = self.tools[idx]
                merged = {
                    **prev,
                    **item,
                    "parameters": item["parameters"] if item["parameters"] else prev.get("parameters") or {},
                    "output": item["output"] or prev.get("output") or "",
                }
                self.tools[idx] = merged
            else:
                self._tool_index[item["id"]] = len(self.tools)
                self.tools.append(item)
        elif etype == "title":
            t = str(event.get("title") or "").strip()
            if t:
                self.title = t
        elif etype == "context_usage":
            used = event.get("used")
            size = event.get("size")
            if isinstance(used, (int, float)) and isinstance(size, (int, float)) and size > 0:
                self.context_usage = {"used": used, "size": size}
        elif etype == "backend_model":
            if event.get("backend_model"):
                self.backend_model = str(event["backend_model"])
            if event.get("model_enum"):
                self.model_enum = str(event["model_enum"])
            if event.get("backend_display_name"):
                self.backend_display_name = str(event["backend_display_name"])
        elif etype in ("result", "aborted", "error"):
            self.status_text = ""
            self.final_event = event

        for q in list(self._subscribers):
            q.put_nowait(event)

    def _finish(self) -> None:
        self.done = True
        self.finished_at = time.time()
        for q in list(self._subscribers):
            q.put_nowait(None)
        self._subscribers.clear()

        if _ACTIVE_RUNS.get(self.run_key) is self:
            _ACTIVE_RUNS.pop(self.run_key, None)
        if self.conversation_id and _ACTIVE_RUNS.get(self.conversation_id) is self:
            _ACTIVE_RUNS.pop(self.conversation_id, None)

        _RECENT_RUNS[self.run_key] = self
        if self.conversation_id:
            _RECENT_RUNS[self.conversation_id] = self
        _prune_recent_runs()

        _ABORT_REQUESTS.discard(self.run_key)
        if self.conversation_id:
            _ABORT_REQUESTS.discard(self.conversation_id)

    async def _run(self) -> None:
        lock_key = self.requested_conversation_id or self.run_key
        lock = _get_lock(lock_key)

        if lock.locked():
            self._publish({"type": "status", "message": "当前会话正在执行上一轮任务，正在等待完成…"})

        sid = self.requested_conversation_id or ""
        q: Optional[asyncio.Queue[dict[str, Any]]] = None
        try:
            async with lock:
                _ABORT_REQUESTS.discard(self.run_key)
                if sid:
                    _ABORT_REQUESTS.discard(sid)
                self.started_at = time.time()
                self.t_turn_start = time.monotonic()
                self.status_text = ""

                # Register early by run_key so abort works even during session initialization
                _ACTIVE_RUNS[self.run_key] = self
                if sid:
                    _ACTIVE_RUNS[sid] = self

                self._publish(
                    {
                        "type": "start",
                        "run_key": self.run_key,
                        "conversation_id": sid,
                        "cwd": self.cwd,
                        "model": self.model,
                        "mode": self.mode,
                    }
                )

                if self.abort_requested or self.run_key in _ABORT_REQUESTS or (sid and sid in _ABORT_REQUESTS):
                    self._publish({"type": "aborted", "conversation_id": sid})
                    return

                # Ensure ACP session is ready
                try:
                    sid = await _ACP.ensure_session(self.cwd, self.requested_conversation_id)
                except Exception as exc:
                    try:
                        await _ACP.restart()
                        sid = await _ACP.ensure_session(self.cwd, self.requested_conversation_id)
                    except Exception as exc2:
                        self._publish({"type": "error", "message": f"无法连接 agy ACP 引擎: {exc2 or exc}"})
                        return

                self.conversation_id = sid
                _ACTIVE_RUNS[self.run_key] = self
                _ACTIVE_RUNS[sid] = self

                if self.model:
                    await _ACP.set_model(sid, self.model)
                if self.mode and self.mode != "bypass":
                    await _ACP.set_mode(sid, self.mode)

                update_session_meta(
                    sid,
                    {
                        "cwd": self.cwd,
                        "model": self.model,
                        "effort": self.effort,
                        "mode": self.mode,
                    },
                )

                self._publish(
                    {
                        "type": "init",
                        "conversation_id": sid,
                        "cwd": self.cwd,
                        "model": self.model,
                        "permission_mode": self.mode,
                    }
                )

                q = _ACP.subscribe(sid)
                prompt_task = asyncio.create_task(
                    _ACP.rpc(
                        "session/prompt",
                        {"sessionId": sid, "prompt": [{"type": "text", "text": self.prompt}]},
                        timeout=0,  # no hard timeout for long agent tasks
                    )
                )

                t_first_token: Optional[float] = None
                t_last_token: Optional[float] = None
                tool_starts: dict[str, float] = {}
                aborted = False
                collected_text: list[str] = []
                last_emitted_backend = ""
                prev_gen_idx = get_latest_backend_model(sid).get("gen_idx", -1)

                while True:
                    if (
                        self.abort_requested
                        or self.run_key in _ABORT_REQUESTS
                        or sid in _ABORT_REQUESTS
                    ):
                        aborted = True
                        await _ACP.cancel_session(sid)
                        break

                    if prompt_task.done() and q.empty():
                        break

                    try:
                        update = await asyncio.wait_for(q.get(), timeout=0.35)
                    except asyncio.TimeoutError:
                        if prompt_task.done() and q.empty():
                            break
                        continue

                    if update.get("__eof__"):
                        self._publish(
                            {
                                "type": "error",
                                "message": update.get("error") or "ACP 连接中断",
                                "conversation_id": sid,
                            }
                        )
                        return

                    utype = update.get("sessionUpdate") or ""

                    if utype == "agent_thought_chunk":
                        content = update.get("content") or {}
                        text = content.get("text") or ""
                        if text:
                            now_m = time.monotonic()
                            if t_first_token is None:
                                t_first_token = now_m
                            t_last_token = now_m
                            self._publish(
                                {
                                    "type": "thinking",
                                    "text": text,
                                    "ttft_seconds": round(t_first_token - self.t_turn_start, 2),
                                }
                            )

                    elif utype == "agent_message_chunk":
                        content = update.get("content") or {}
                        text = content.get("text") or ""
                        if text:
                            now_m = time.monotonic()
                            if t_first_token is None:
                                t_first_token = now_m
                            t_last_token = now_m
                            collected_text.append(text)
                            self._publish(
                                {
                                    "type": "delta",
                                    "text": text,
                                    "ttft_seconds": round(t_first_token - self.t_turn_start, 2),
                                }
                            )

                    elif utype in ("tool_call", "tool_call_update"):
                        tc_id = str(update.get("toolCallId") or f"tc-{int(time.time() * 1000)}")
                        tname = str(update.get("name") or update.get("title") or "tool")
                        raw_status = str(update.get("status") or "in_progress").lower()
                        if utype == "tool_call" and tc_id not in tool_starts:
                            tool_starts[tc_id] = time.monotonic()

                        dur: Optional[float] = None
                        if raw_status in ("completed", "done", "failed", "error"):
                            if tc_id in tool_starts:
                                dur = round(time.monotonic() - tool_starts[tc_id], 2)

                        out_str, err_msg = _extract_tool_output(update)
                        if raw_status in ("failed", "error") and not err_msg:
                            err_msg = out_str[:400] or "工具执行失败"

                        state = (
                            "ERROR"
                            if err_msg or raw_status in ("failed", "error")
                            else ("DONE" if raw_status in ("completed", "done") else "ACTIVE")
                        )
                        params = update.get("args") or update.get("rawInput") or {}
                        if not isinstance(params, dict):
                            params = {"input": params}

                        self._publish(
                            {
                                "type": "tool",
                                "tool_call_id": tc_id,
                                "state": state,
                                "name": tname,
                                "parameters": params,
                                "output": out_str,
                                "error": err_msg,
                                "duration_seconds": dur,
                            }
                        )

                    elif utype == "session_info_update":
                        title = (update.get("title") or "").strip()
                        if title:
                            self._publish({"type": "title", "conversation_id": sid, "title": title})

                    elif utype == "usage_update":
                        used = update.get("used")
                        size = update.get("size")
                        if used is not None and size is not None:
                            self._publish({"type": "context_usage", "used": used, "size": size})
                        bm = get_latest_backend_model(sid)
                        if bm.get("endpoint_model") and (
                            bm.get("gen_idx", -1) != prev_gen_idx or bm["endpoint_model"] != last_emitted_backend
                        ):
                            prev_gen_idx = bm.get("gen_idx", prev_gen_idx)
                            last_emitted_backend = bm["endpoint_model"]
                            self._publish(
                                {
                                    "type": "backend_model",
                                    "backend_model": bm["endpoint_model"],
                                    "model_enum": bm.get("model_enum") or "",
                                    "backend_display_name": bm.get("display_name") or "",
                                }
                            )

                # Collect final RPC response
                if aborted:
                    try:
                        await asyncio.wait_for(prompt_task, timeout=3.0)
                    except Exception:
                        prompt_task.cancel()
                    self._publish({"type": "aborted", "conversation_id": sid})
                else:
                    resp = await prompt_task
                    if "error" in resp:
                        err = resp["error"]
                        msg = err.get("message") if isinstance(err, dict) else str(err)
                        self._publish({"type": "error", "message": msg, "conversation_id": sid})
                    else:
                        res = resp.get("result") or {}
                        raw_usage = res.get("usage") or {}
                        in_toks = int(raw_usage.get("inputTokens") or 0)
                        out_toks = int(raw_usage.get("outputTokens") or 0)
                        cache_toks = int(raw_usage.get("cachedReadTokens") or 0)
                        think_toks = int(raw_usage.get("thoughtTokens") or 0)
                        total_toks = int(raw_usage.get("totalTokens") or (in_toks + out_toks))

                        now_m = time.monotonic()
                        total_dur = round(now_m - self.t_turn_start, 2)
                        ttft_val = (
                            round(t_first_token - self.t_turn_start, 2)
                            if t_first_token is not None
                            else total_dur
                        )
                        if (
                            t_first_token is not None
                            and t_last_token is not None
                            and (t_last_token - t_first_token) >= 0.15
                        ):
                            gen_val = round(t_last_token - t_first_token, 2)
                        else:
                            gen_val = round(max(total_dur, 0.1), 2)

                        eff_out = out_toks if out_toks >= think_toks else (out_toks + think_toks)
                        tps_val = round(eff_out / max(gen_val, 0.1), 1) if eff_out > 0 else None

                        stop_reason = str(res.get("stopReason") or "end_turn")
                        status = "ABORTED" if stop_reason == "cancelled" else "SUCCESS"

                        backend_meta = get_latest_backend_model(sid)
                        if not backend_meta.get("endpoint_model"):
                            await asyncio.sleep(0.15)
                            backend_meta = get_latest_backend_model(sid)

                        self._publish(
                            {
                                "type": "result",
                                "conversation_id": sid,
                                "status": status,
                                "response": "".join(collected_text),
                                "error": "",
                                "duration_seconds": total_dur,
                                "backend_model": backend_meta.get("endpoint_model") or "",
                                "model_enum": backend_meta.get("model_enum") or "",
                                "backend_display_name": backend_meta.get("display_name") or "",
                                "usage": {
                                    "input_tokens": in_toks,
                                    "output_tokens": eff_out,
                                    "thinking_tokens": think_toks,
                                    "cache_read_tokens": cache_toks,
                                    "total_tokens": total_toks,
                                },
                                "ttft_seconds": ttft_val,
                                "gen_seconds": gen_val,
                                "tokens_per_sec": tps_val,
                            }
                        )
        except Exception as exc:
            self._publish({"type": "error", "message": str(exc), "conversation_id": sid})
        finally:
            if sid and q is not None:
                _ACP.unsubscribe(sid, q)
            self._finish()


async def _consume_run_sse(
    request: Request,
    run: BackgroundRun,
    sub_q: asyncio.Queue[Optional[dict[str, Any]]],
    initial_snapshot: Optional[dict[str, Any]] = None,
) -> AsyncIterator[str]:
    """
    Forward SSE events from a decoupled BackgroundRun to a single HTTP client.
    When the client disconnects (tab closed / refreshed / network dropped), this generator
    cleanly unsubscribes WITHOUT cancelling or aborting the BackgroundRun.
    """
    try:
        if initial_snapshot is not None:
            yield _sse_line(initial_snapshot)
        while True:
            try:
                ev = await asyncio.wait_for(sub_q.get(), timeout=2.0)
            except asyncio.TimeoutError:
                if await request.is_disconnected():
                    break
                yield ": ping\n\n"
                continue
            if ev is None:
                break
            yield _sse_line(ev)
    except (asyncio.CancelledError, GeneratorExit):
        # Client disconnected — leave BackgroundRun running undisturbed!
        return
    finally:
        run.unsubscribe(sub_q)


async def stream_agy_turn(
    request: Request,
    prompt: str,
    cwd: str,
    conversation_id: Optional[str] = None,
    model: Optional[str] = None,
    effort: Optional[str] = None,
    mode: str = "bypass",
    add_dirs: Optional[list[str]] = None,
    run_key: Optional[str] = None,
) -> AsyncIterator[str]:
    """
    Launch a decoupled BackgroundRun over persistent `agy acp` and stream its SSE events.
    Closing the webpage only detaches this SSE subscriber; the background task continues
    to completion unless explicitly aborted via `/api/chat/abort`.
    """
    effective_cwd = cwd if (cwd and Path(cwd).exists()) else get_default_cwd()
    key = run_key or conversation_id or f"new-{int(time.time() * 1000)}"

    run = BackgroundRun(
        run_key=key,
        prompt=prompt,
        cwd=effective_cwd,
        requested_conversation_id=conversation_id,
        model=model,
        effort=effort,
        mode=mode,
        add_dirs=add_dirs,
    )
    # Subscribe BEFORE starting the background task so zero initial events are missed
    _, sub_q = run.subscribe(include_snapshot=False)
    run.start()

    async for chunk in _consume_run_sse(request, run, sub_q):
        yield chunk


async def attach_agy_turn(
    request: Request,
    conv_or_key: str,
) -> AsyncIterator[str]:
    """
    Re-attach to an in-flight (or just-finished) BackgroundRun for `conv_or_key`.
    Sends an atomic snapshot of everything produced so far in the turn, followed by live chunks.
    """
    run = find_run(conv_or_key, include_recent=True)
    if run is None:
        yield _sse_line({"type": "idle", "conversation_id": conv_or_key})
        return

    snap, sub_q = run.subscribe(include_snapshot=True)
    async for chunk in _consume_run_sse(request, run, sub_q, initial_snapshot=snap):
        yield chunk
