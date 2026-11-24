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

# Per-session execution locks & active run registry
_RUN_LOCKS: dict[str, asyncio.Lock] = {}
_ACTIVE_RUNS: dict[str, dict[str, Any]] = {}
_ABORT_REQUESTS: set[str] = set()

# Cached CLI introspection (models, version, mcp, plugins)
_CACHE: dict[str, tuple[float, Any]] = {}


def _get_lock(run_key: str) -> asyncio.Lock:
    if run_key not in _RUN_LOCKS:
        _RUN_LOCKS[run_key] = asyncio.Lock()
    return _RUN_LOCKS[run_key]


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


def abort_run(run_key: str) -> bool:
    _ABORT_REQUESTS.add(run_key)
    info = _ACTIVE_RUNS.get(run_key)
    if not info:
        return False
    sid = info.get("conversation_id") or ""
    if sid:
        _ABORT_REQUESTS.add(sid)
        try:
            asyncio.create_task(_ACP.cancel_session(sid))
            return True
        except Exception:
            pass
    proc = info.get("proc")
    if proc:
        kill_proc(proc)
        return True
    return False


def get_active_runs() -> list[dict[str, Any]]:
    out = []
    seen: set[str] = set()
    for key, info in list(_ACTIVE_RUNS.items()):
        cid = info.get("conversation_id") or key
        if cid in seen:
            continue
        seen.add(cid)
        out.append(
            {
                "run_key": key,
                "conversation_id": info.get("conversation_id") or "",
                "cwd": info.get("cwd") or "",
                "model": info.get("model") or "",
                "started_at": info.get("started_at") or 0,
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
    Execute one turn over persistent `agy acp` with real-time streaming of:
    - thinking (`agent_thought_chunk`)
    - assistant text (`agent_message_chunk`)
    - tool calls (`tool_call` / `tool_call_update`)
    - live title (`session_info_update`) & context usage (`usage_update`)
    - exact final usage + TTFT + tokens/sec
    """
    effective_cwd = cwd if (cwd and Path(cwd).exists()) else get_default_cwd()
    key = run_key or conversation_id or f"new-{int(time.time() * 1000)}"
    lock = _get_lock(key)

    def sse(payload: dict[str, Any]) -> str:
        return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"

    if lock.locked():
        yield sse({"type": "status", "message": "当前会话正在执行上一轮任务，正在等待完成…"})

    async with lock:
        _ABORT_REQUESTS.discard(key)
        t_turn_start = time.monotonic()

        yield sse(
            {
                "type": "start",
                "run_key": key,
                "conversation_id": conversation_id or "",
                "cwd": effective_cwd,
                "model": model or "",
                "mode": mode,
            }
        )

        # Ensure ACP session is ready
        try:
            sid = await _ACP.ensure_session(effective_cwd, conversation_id)
        except Exception as exc:
            # Retry once after restarting daemon if it died
            try:
                await _ACP.restart()
                sid = await _ACP.ensure_session(effective_cwd, conversation_id)
            except Exception as exc2:
                yield sse({"type": "error", "message": f"无法连接 agy ACP 引擎: {exc2 or exc}"})
                return

        if model:
            await _ACP.set_model(sid, model)
        if mode and mode != "bypass":
            await _ACP.set_mode(sid, mode)

        update_session_meta(
            sid,
            {
                "cwd": effective_cwd,
                "model": model or "",
                "effort": effort or "",
                "mode": mode,
            },
        )

        run_info = {
            "conversation_id": sid,
            "cwd": effective_cwd,
            "model": model or "",
            "started_at": time.time(),
        }
        _ACTIVE_RUNS[key] = run_info
        _ACTIVE_RUNS[sid] = run_info

        yield sse(
            {
                "type": "init",
                "conversation_id": sid,
                "cwd": effective_cwd,
                "model": model or "",
                "permission_mode": mode,
            }
        )

        q = _ACP.subscribe(sid)
        prompt_task = asyncio.create_task(
            _ACP.rpc(
                "session/prompt",
                {"sessionId": sid, "prompt": [{"type": "text", "text": prompt}]},
                timeout=0,  # no hard timeout for long agent tasks
            )
        )

        t_first_token: Optional[float] = None
        t_last_token: Optional[float] = None
        tool_starts: dict[str, float] = {}
        aborted = False
        collected_text: list[str] = []
        last_emitted_backend: str = ""
        prev_gen_idx = get_latest_backend_model(sid).get("gen_idx", -1)

        try:
            while True:
                if key in _ABORT_REQUESTS or sid in _ABORT_REQUESTS:
                    aborted = True
                    await _ACP.cancel_session(sid)
                    break

                if await request.is_disconnected():
                    aborted = True
                    await _ACP.cancel_session(sid)
                    break

                # Wait for either next update in queue OR prompt_task completion
                if prompt_task.done() and q.empty():
                    break

                try:
                    update = await asyncio.wait_for(q.get(), timeout=0.4)
                except asyncio.TimeoutError:
                    if prompt_task.done() and q.empty():
                        break
                    yield ": ping\n\n"
                    continue

                if update.get("__eof__"):
                    yield sse({"type": "error", "message": update.get("error") or "ACP 连接中断", "conversation_id": sid})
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
                        yield sse(
                            {
                                "type": "thinking",
                                "text": text,
                                "ttft_seconds": round(t_first_token - t_turn_start, 2),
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
                        yield sse(
                            {
                                "type": "delta",
                                "text": text,
                                "ttft_seconds": round(t_first_token - t_turn_start, 2),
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

                    yield sse(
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
                        yield sse({"type": "title", "conversation_id": sid, "title": title})

                elif utype == "usage_update":
                    used = update.get("used")
                    size = update.get("size")
                    if used is not None and size is not None:
                        yield sse({"type": "context_usage", "used": used, "size": size})
                    bm = get_latest_backend_model(sid)
                    if bm.get("endpoint_model") and (
                        bm.get("gen_idx", -1) != prev_gen_idx or bm["endpoint_model"] != last_emitted_backend
                    ):
                        prev_gen_idx = bm.get("gen_idx", prev_gen_idx)
                        last_emitted_backend = bm["endpoint_model"]
                        yield sse(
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
                yield sse({"type": "aborted", "conversation_id": sid})
            else:
                resp = await prompt_task
                if "error" in resp:
                    err = resp["error"]
                    msg = err.get("message") if isinstance(err, dict) else str(err)
                    yield sse({"type": "error", "message": msg, "conversation_id": sid})
                else:
                    res = resp.get("result") or {}
                    raw_usage = res.get("usage") or {}
                    in_toks = int(raw_usage.get("inputTokens") or 0)
                    out_toks = int(raw_usage.get("outputTokens") or 0)
                    cache_toks = int(raw_usage.get("cachedReadTokens") or 0)
                    think_toks = int(raw_usage.get("thoughtTokens") or 0)
                    total_toks = int(raw_usage.get("totalTokens") or (in_toks + out_toks))

                    now_m = time.monotonic()
                    total_dur = round(now_m - t_turn_start, 2)
                    ttft_val = round(t_first_token - t_turn_start, 2) if t_first_token is not None else total_dur
                    if t_first_token is not None and t_last_token is not None and (t_last_token - t_first_token) >= 0.15:
                        gen_val = round(t_last_token - t_first_token, 2)
                    else:
                        gen_val = round(max(total_dur, 0.1), 2)

                    # Total generated tokens (in ACP, check whether outputTokens includes thoughtTokens)
                    eff_out = out_toks if out_toks >= think_toks else (out_toks + think_toks)
                    tps_val = round(eff_out / max(gen_val, 0.1), 1) if eff_out > 0 else None

                    stop_reason = str(res.get("stopReason") or "end_turn")
                    status = "ABORTED" if stop_reason == "cancelled" else "SUCCESS"

                    # Read real backend endpoint model ID (e.g. gemini-3.8-flash-n / MODEL_PLACEHOLDER_M320)
                    # directly from conversations/<sid>.db gen_metadata
                    backend_meta = get_latest_backend_model(sid)
                    if not backend_meta.get("endpoint_model"):
                        await asyncio.sleep(0.15)
                        backend_meta = get_latest_backend_model(sid)

                    yield sse(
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
            yield sse({"type": "error", "message": str(exc), "conversation_id": sid})
        finally:
            _ACP.unsubscribe(sid, q)
            _ACTIVE_RUNS.pop(key, None)
            _ACTIVE_RUNS.pop(sid, None)
            _ABORT_REQUESTS.discard(key)
            _ABORT_REQUESTS.discard(sid)
