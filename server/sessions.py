#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Native Antigravity CLI session reader & metadata store.
Reads ~/.gemini/antigravity-cli/conversation_summaries.db (including FTS5)
and brain/<conversation_id>/.system_generated/logs/transcript.jsonl.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import urllib.parse
from pathlib import Path
from typing import Any, Optional

HOME_DIR = Path(os.path.expanduser("~"))
AGY_CLI_DIR = Path(os.environ.get("AGY_CLI_DIR", str(HOME_DIR / ".gemini" / "antigravity-cli")))
SUMMARIES_DB = AGY_CLI_DIR / "conversation_summaries.db"
BRAIN_DIR = AGY_CLI_DIR / "brain"
CONVERSATIONS_DIR = AGY_CLI_DIR / "conversations"

WEB_DATA_DIR = Path(os.environ.get("AGY_WEB_DATA_DIR", str(HOME_DIR / ".agy-web")))
WEB_DATA_DIR.mkdir(parents=True, exist_ok=True)
META_FILE = WEB_DATA_DIR / "meta.json"


def _load_web_meta() -> dict[str, Any]:
    if not META_FILE.exists():
        return {"sessions": {}, "bookmarks": [], "preferences": {}}
    try:
        data = json.loads(META_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            data.setdefault("sessions", {})
            data.setdefault("bookmarks", [])
            data.setdefault("preferences", {})
            return data
    except Exception:
        pass
    return {"sessions": {}, "bookmarks": [], "preferences": {}}


def _save_web_meta(meta: dict[str, Any]) -> None:
    tmp = META_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, META_FILE)


def get_web_meta() -> dict[str, Any]:
    return _load_web_meta()


def update_session_meta(conv_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    meta = _load_web_meta()
    sessions = meta.setdefault("sessions", {})
    cur = sessions.get(conv_id, {})
    for key in ("title", "pinned", "archived", "cwd", "model", "effort", "mode"):
        if key in patch:
            if patch[key] is None:
                cur.pop(key, None)
            else:
                cur[key] = patch[key]
    sessions[conv_id] = cur
    _save_web_meta(meta)
    return cur


def delete_session_meta(conv_id: str) -> None:
    meta = _load_web_meta()
    sessions = meta.setdefault("sessions", {})
    cur = sessions.get(conv_id, {})
    cur["archived"] = True
    sessions[conv_id] = cur
    _save_web_meta(meta)


def save_bookmark(path_str: str, action: str = "add") -> list[str]:
    meta = _load_web_meta()
    bookmarks: list[str] = list(meta.get("bookmarks", []))
    norm = str(Path(path_str).resolve()) if path_str else ""
    if action == "remove":
        bookmarks = [b for b in bookmarks if b != path_str and b != norm]
    elif norm and norm not in bookmarks:
        bookmarks.insert(0, norm)
        bookmarks = bookmarks[:24]
    meta["bookmarks"] = bookmarks
    _save_web_meta(meta)
    return bookmarks


def uri_to_path(uri: str) -> str:
    if not uri:
        return ""
    if not uri.startswith("file://"):
        return uri
    parsed = urllib.parse.urlparse(uri)
    raw_path = urllib.parse.unquote(parsed.path)
    # Windows file:///D:/path -> D:/path
    if os.name == "nt" and re.match(r"^/[A-Za-z]:", raw_path):
        raw_path = raw_path[1:]
    return raw_path


def parse_workspace_uris(raw: str) -> list[str]:
    if not raw:
        return []
    try:
        arr = json.loads(raw)
        if isinstance(arr, list):
            return [uri_to_path(u) for u in arr if isinstance(u, str)]
    except Exception:
        pass
    return []


def _open_summaries_db() -> Optional[sqlite3.Connection]:
    if not SUMMARIES_DB.exists():
        return None
    try:
        uri = f"file:{SUMMARIES_DB.as_posix()}?mode=ro"
        conn = sqlite3.connect(uri, uri=True, timeout=2.0)
        conn.row_factory = sqlite3.Row
        return conn
    except Exception:
        try:
            conn = sqlite3.connect(str(SUMMARIES_DB), timeout=2.0)
            conn.row_factory = sqlite3.Row
            return conn
        except Exception:
            return None


def list_sessions(
    query: str = "",
    workspace: str = "",
    include_archived: bool = False,
    limit: int = 120,
) -> list[dict[str, Any]]:
    meta = _load_web_meta()
    meta_sessions: dict[str, dict[str, Any]] = meta.get("sessions", {})

    conn = _open_summaries_db()
    rows: list[dict[str, Any]] = []
    if conn is not None:
        try:
            q = (query or "").strip()
            if q:
                # Try FTS5 search first, fallback to LIKE
                matched_ids: list[str] = []
                try:
                    safe_q = re.sub(r'["\'*():^]', " ", q).strip()
                    fts_terms = " ".join(f'"{t}"*' for t in safe_q.split() if t)
                    if fts_terms:
                        cur = conn.execute(
                            """
                            SELECT DISTINCT conversation_id
                            FROM conversations_fts
                            WHERE conversations_fts MATCH ?
                            LIMIT ?
                            """,
                            (fts_terms, limit * 2),
                        )
                        matched_ids = [r[0] for r in cur.fetchall()]
                except Exception:
                    matched_ids = []

                if matched_ids:
                    placeholders = ",".join("?" for _ in matched_ids)
                    cur = conn.execute(
                        f"""
                        SELECT conversation_id, title, preview, step_count, last_modified_time,
                               workspace_uris, status, agent_name, parent_conversation_id,
                               nesting_depth, last_user_input_time
                        FROM conversation_summaries
                        WHERE (parent_conversation_id = '' OR parent_conversation_id IS NULL)
                          AND conversation_id IN ({placeholders})
                        ORDER BY last_modified_time DESC
                        LIMIT ?
                        """,
                        (*matched_ids, limit),
                    )
                    rows = [dict(r) for r in cur.fetchall()]
                else:
                    like = f"%{q}%"
                    cur = conn.execute(
                        """
                        SELECT conversation_id, title, preview, step_count, last_modified_time,
                               workspace_uris, status, agent_name, parent_conversation_id,
                               nesting_depth, last_user_input_time
                        FROM conversation_summaries
                        WHERE (parent_conversation_id = '' OR parent_conversation_id IS NULL)
                          AND (title LIKE ? OR preview LIKE ? OR workspace_uris LIKE ? OR conversation_id LIKE ?)
                        ORDER BY last_modified_time DESC
                        LIMIT ?
                        """,
                        (like, like, like, like, limit),
                    )
                    rows = [dict(r) for r in cur.fetchall()]
            else:
                cur = conn.execute(
                    """
                    SELECT conversation_id, title, preview, step_count, last_modified_time,
                           workspace_uris, status, agent_name, parent_conversation_id,
                           nesting_depth, last_user_input_time
                    FROM conversation_summaries
                    WHERE (parent_conversation_id = '' OR parent_conversation_id IS NULL)
                    ORDER BY last_modified_time DESC
                    LIMIT ?
                    """,
                    (limit,),
                )
                rows = [dict(r) for r in cur.fetchall()]
        finally:
            conn.close()

    results: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for r in rows:
        cid = r["conversation_id"]
        seen_ids.add(cid)
        m = meta_sessions.get(cid, {})
        archived = bool(m.get("archived", False))
        if archived and not include_archived:
            continue

        ws_list = parse_workspace_uris(r.get("workspace_uris") or "")
        primary_cwd = m.get("cwd") or (ws_list[0] if ws_list else "")

        if workspace:
            norm_ws = workspace.replace("\\", "/").rstrip("/").lower()
            norm_cwd = primary_cwd.replace("\\", "/").rstrip("/").lower()
            if norm_ws != norm_cwd:
                continue

        title = (m.get("title") or r.get("title") or "").strip()
        preview = _clean_user_request(r.get("preview") or "").strip()
        if not title:
            title = (preview[:48] + ("…" if len(preview) > 48 else "")) or f"会话 {cid[:8]}"

        results.append(
            {
                "id": cid,
                "title": title,
                "preview": preview[:140],
                "step_count": int(r.get("step_count") or 0),
                "last_modified": r.get("last_modified_time") or "",
                "last_user_input": r.get("last_user_input_time") or "",
                "cwd": primary_cwd,
                "workspaces": ws_list,
                "workspace_name": Path(primary_cwd).name if primary_cwd else "默认工作区",
                "status": r.get("status") or "",
                "agent_name": r.get("agent_name") or "",
                "pinned": bool(m.get("pinned", False)),
                "archived": archived,
                "model": m.get("model") or "",
                "effort": m.get("effort") or "",
                "mode": m.get("mode") or "",
            }
        )

    # Sort pinned first, preserving recency within each group
    results.sort(key=lambda item: (0 if item["pinned"] else 1, -(1 if item["last_modified"] else 0)))
    # Keep pinned sorted by last_modified desc and non-pinned by last_modified desc
    pinned = [x for x in results if x["pinned"]]
    normal = [x for x in results if not x["pinned"]]
    pinned.sort(key=lambda x: x["last_modified"], reverse=True)
    normal.sort(key=lambda x: x["last_modified"], reverse=True)
    return pinned + normal


def _clean_user_request(raw: str) -> str:
    if not raw:
        return ""
    m = re.search(r"<USER_REQUEST>\s*([\s\S]*?)\s*</USER_REQUEST>", raw)
    if m:
        return m.group(1).strip()
    # Strip trailing metadata tags if partially wrapped
    cleaned = re.sub(r"<ADDITIONAL_METADATA>[\s\S]*?</ADDITIONAL_METADATA>", "", raw)
    cleaned = re.sub(r"<USER_SETTINGS_CHANGE>[\s\S]*?</USER_SETTINGS_CHANGE>", "", cleaned)
    cleaned = re.sub(r"<SYSTEM_MESSAGE>[\s\S]*?</SYSTEM_MESSAGE>", "", cleaned)
    return cleaned.strip()


def _decode_pb(buf: bytes) -> dict[int, list[Any]]:
    """Lightweight protobuf wire-format decoder (no external proto deps)."""
    i, n = 0, len(buf)
    fields: dict[int, list[Any]] = {}
    while i < n:
        tag, shift = 0, 0
        while i < n:
            b = buf[i]
            i += 1
            tag |= (b & 0x7F) << shift
            if not (b & 0x80):
                break
            shift += 7
        fnum, wtype = tag >> 3, tag & 7
        if fnum <= 0:
            break
        if wtype == 0:
            val, shift = 0, 0
            while i < n:
                b = buf[i]
                i += 1
                val |= (b & 0x7F) << shift
                if not (b & 0x80):
                    break
                shift += 7
            fields.setdefault(fnum, []).append(val)
        elif wtype == 1:
            fields.setdefault(fnum, []).append(buf[i : i + 8])
            i += 8
        elif wtype == 2:
            ln, shift = 0, 0
            while i < n:
                b = buf[i]
                i += 1
                ln |= (b & 0x7F) << shift
                if not (b & 0x80):
                    break
                shift += 7
            if ln < 0 or i + ln > n:
                break
            fields.setdefault(fnum, []).append(buf[i : i + ln])
            i += ln
        elif wtype == 5:
            fields.setdefault(fnum, []).append(buf[i : i + 4])
            i += 4
        else:
            break
    return fields


def _parse_gen_metadata_blob(blob: bytes) -> dict[str, Any]:
    if not blob:
        return {}
    try:
        top = _decode_pb(blob)
        sub1_list = top.get(1)
        if not sub1_list or not isinstance(sub1_list[0], bytes):
            return {}
        sub1 = _decode_pb(sub1_list[0])
        endpoint_model = ""
        if 19 in sub1 and isinstance(sub1[19][0], bytes):
            endpoint_model = sub1[19][0].decode("utf-8", errors="replace").strip()
        display_name = ""
        if 21 in sub1 and isinstance(sub1[21][0], bytes):
            display_name = sub1[21][0].decode("utf-8", errors="replace").strip()
        kv: dict[str, str] = {}
        for raw_entry in sub1.get(20, []):
            if not isinstance(raw_entry, bytes):
                continue
            e = _decode_pb(raw_entry)
            k = e[1][0].decode("utf-8", errors="replace") if 1 in e and isinstance(e[1][0], bytes) else ""
            v = e[2][0].decode("utf-8", errors="replace") if 2 in e and isinstance(e[2][0], bytes) else ""
            if k:
                kv[k] = v
        step_idx: Optional[int] = None
        if "last_step_index" in kv:
            try:
                step_idx = int(kv["last_step_index"])
            except ValueError:
                pass
        return {
            "endpoint_model": endpoint_model,
            "model_enum": kv.get("model_enum", ""),
            "display_name": display_name,
            "last_step_index": step_idx,
            "request_id": kv.get("request_id", ""),
        }
    except Exception:
        return {}


def read_gen_metadata_list(conv_id: str) -> list[dict[str, Any]]:
    """Read real backend endpoint model metadata per generation from conversations/<conv_id>.db."""
    if not conv_id:
        return []
    db_path = CONVERSATIONS_DIR / f"{conv_id}.db"
    if not db_path.exists():
        return []
    conn: Optional[sqlite3.Connection] = None
    try:
        conn = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True, timeout=1.5)
        rows = conn.execute("SELECT idx, data FROM gen_metadata ORDER BY idx ASC").fetchall()
        out: list[dict[str, Any]] = []
        for idx, blob in rows:
            parsed = _parse_gen_metadata_blob(blob)
            if parsed.get("endpoint_model") or parsed.get("model_enum"):
                parsed["gen_idx"] = idx
                out.append(parsed)
        return out
    except Exception:
        return []
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def get_latest_backend_model(conv_id: str) -> dict[str, Any]:
    """Fast lookup of the latest generation's real backend endpoint_model & model_enum."""
    if not conv_id:
        return {}
    db_path = CONVERSATIONS_DIR / f"{conv_id}.db"
    if not db_path.exists():
        return {}
    conn: Optional[sqlite3.Connection] = None
    try:
        conn = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True, timeout=1.5)
        row = conn.execute("SELECT idx, data FROM gen_metadata ORDER BY idx DESC LIMIT 1").fetchone()
        if not row:
            return {}
        parsed = _parse_gen_metadata_blob(row[1])
        parsed["gen_idx"] = row[0]
        return parsed
    except Exception:
        return {}
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def _parse_tool_args(args: Any) -> dict[str, Any]:
    if not isinstance(args, dict):
        return {}
    parsed: dict[str, Any] = {}
    for k, v in args.items():
        if isinstance(v, str):
            # transcript.jsonl sometimes double-encodes string values with JSON quotes
            if len(v) >= 2 and v[0] == '"' and v[-1] == '"':
                try:
                    parsed[k] = json.loads(v)
                    continue
                except Exception:
                    pass
            elif len(v) >= 2 and v[0] in "[{":
                try:
                    parsed[k] = json.loads(v)
                    continue
                except Exception:
                    pass
        parsed[k] = v
    return parsed


def load_transcript(conv_id: str) -> dict[str, Any]:
    """
    Parse ~/.gemini/antigravity-cli/brain/<conv_id>/.system_generated/logs/transcript.jsonl
    into structured conversation turns & messages ready for the frontend.
    """
    brain_path = BRAIN_DIR / conv_id
    transcript_path = brain_path / ".system_generated" / "logs" / "transcript.jsonl"
    full_path = brain_path / ".system_generated" / "logs" / "transcript_full.jsonl"

    meta = _load_web_meta().get("sessions", {}).get(conv_id, {})

    # Lookup summary row for metadata
    summary_info: dict[str, Any] = {}
    conn = _open_summaries_db()
    if conn is not None:
        try:
            row = conn.execute(
                """
                SELECT conversation_id, title, preview, step_count, last_modified_time,
                       workspace_uris, status, agent_name
                FROM conversation_summaries
                WHERE conversation_id = ?
                """,
                (conv_id,),
            ).fetchone()
            if row:
                summary_info = dict(row)
        finally:
            conn.close()

    ws_list = parse_workspace_uris(summary_info.get("workspace_uris") or "")
    cwd = meta.get("cwd") or (ws_list[0] if ws_list else "")
    title = (meta.get("title") or summary_info.get("title") or "").strip()

    steps: list[dict[str, Any]] = []
    target_file = transcript_path if transcript_path.exists() else full_path
    if target_file.exists():
        try:
            with target_file.open("r", encoding="utf-8", errors="replace") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        steps.append(json.loads(line))
                    except Exception:
                        continue
        except Exception:
            pass

    # Read real backend endpoint model metadata per step from conversations/<conv_id>.db
    gen_meta_list = read_gen_metadata_list(conv_id)
    gen_by_step: dict[int, dict[str, Any]] = {}
    for gm in gen_meta_list:
        sidx = gm.get("last_step_index")
        if isinstance(sidx, int):
            gen_by_step[sidx] = gm

    def _lookup_backend_meta(step_idx: Any) -> dict[str, Any]:
        if not gen_meta_list:
            return {}
        if isinstance(step_idx, int):
            if step_idx in gen_by_step:
                return gen_by_step[step_idx]
            # Find nearest prior generation metadata with last_step_index <= step_idx
            candidates = [g for g in gen_meta_list if isinstance(g.get("last_step_index"), int) and g["last_step_index"] <= step_idx]
            if candidates:
                return candidates[-1]
        return gen_meta_list[-1]

    messages: list[dict[str, Any]] = []
    current_assistant: Optional[dict[str, Any]] = None
    pending_tool_queue: list[dict[str, Any]] = []
    total_usage = {
        "input_tokens": 0,
        "output_tokens": 0,
        "thinking_tokens": 0,
        "cache_read_tokens": 0,
        "total_tokens": 0,
    }
    last_model = meta.get("model") or ""

    def flush_assistant() -> None:
        nonlocal current_assistant, pending_tool_queue
        if current_assistant is not None:
            messages.append(current_assistant)
            current_assistant = None
            pending_tool_queue = []

    for step in steps:
        st_type = step.get("type") or ""
        source = step.get("source") or ""
        created_at = step.get("created_at") or ""
        step_index = step.get("step_index")

        if st_type == "USER_INPUT" and source == "USER_EXPLICIT":
            flush_assistant()
            text = _clean_user_request(step.get("content") or "")
            if not text:
                continue
            messages.append(
                {
                    "id": f"u-{step_index}",
                    "role": "user",
                    "content": text,
                    "created_at": created_at,
                    "media": step.get("media") or [],
                }
            )
            continue

        if st_type == "PLANNER_RESPONSE":
            if current_assistant is None:
                bm = _lookup_backend_meta(step_index)
                current_assistant = {
                    "id": f"a-{step_index}",
                    "role": "assistant",
                    "content": "",
                    "thinking": "",
                    "tools": [],
                    "model": step.get("model") or last_model,
                    "backend_model": bm.get("endpoint_model") or "",
                    "model_enum": bm.get("model_enum") or "",
                    "backend_display_name": bm.get("display_name") or "",
                    "created_at": created_at,
                    "status": "DONE",
                    "usage": {
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "thinking_tokens": 0,
                        "cache_read_tokens": 0,
                        "total_tokens": 0,
                    },
                }
            else:
                bm = _lookup_backend_meta(step_index)
                if bm.get("endpoint_model"):
                    current_assistant["backend_model"] = bm["endpoint_model"]
                if bm.get("model_enum"):
                    current_assistant["model_enum"] = bm["model_enum"]
                if bm.get("display_name"):
                    current_assistant["backend_display_name"] = bm["display_name"]
            if step.get("model"):
                last_model = step["model"]
                current_assistant["model"] = last_model

            in_tok = int(step.get("input_tokens") or 0)
            out_tok = int(step.get("output_tokens") or 0)
            cache_tok = int(step.get("cache_read_tokens") or 0)
            think_tok = int(step.get("thinking_tokens") or 0)
            current_assistant["usage"]["input_tokens"] += in_tok
            current_assistant["usage"]["output_tokens"] += out_tok
            current_assistant["usage"]["cache_read_tokens"] += cache_tok
            current_assistant["usage"]["thinking_tokens"] += think_tok
            current_assistant["usage"]["total_tokens"] += in_tok + out_tok

            total_usage["input_tokens"] += in_tok
            total_usage["output_tokens"] += out_tok
            total_usage["cache_read_tokens"] += cache_tok
            total_usage["thinking_tokens"] += think_tok
            total_usage["total_tokens"] += in_tok + out_tok

            thinking = (step.get("thinking") or "").strip()
            if thinking:
                if current_assistant["thinking"]:
                    current_assistant["thinking"] += "\n\n---\n\n" + thinking
                else:
                    current_assistant["thinking"] = thinking

            content = (step.get("content") or "").strip()
            if content:
                if current_assistant["content"]:
                    current_assistant["content"] += "\n\n" + content
                else:
                    current_assistant["content"] = content

            tool_calls = step.get("tool_calls") or []
            for idx, tc in enumerate(tool_calls):
                name = tc.get("name") or "tool"
                # Hide purely internal focus updates if noisy? Keep them compactly or skip update_focus
                t_item = {
                    "id": f"t-{step_index}-{idx}",
                    "name": name,
                    "parameters": _parse_tool_args(tc.get("args") or {}),
                    "output": "",
                    "status": "DONE",
                    "error": None,
                }
                current_assistant["tools"].append(t_item)
                pending_tool_queue.append(t_item)
            continue

        # Tool output steps (GENERIC / COMMAND_STATUS / etc.)
        if current_assistant is not None and pending_tool_queue and st_type not in ("USER_INPUT", "PLANNER_RESPONSE", "CHECKPOINT"):
            raw_out = step.get("content") or ""
            target_tool = pending_tool_queue.pop(0)
            target_tool["output"] = raw_out[:12000] + ("\n…[已截断]" if len(raw_out) > 12000 else "")
            if step.get("status") == "ERROR":
                target_tool["status"] = "ERROR"
                target_tool["error"] = raw_out[:600]

    flush_assistant()

    # Collect artifacts inside brain/<conv_id>/ (excluding .system_generated)
    artifacts = list_session_artifacts(conv_id)

    if not title and messages:
        first_u = next((m["content"] for m in messages if m["role"] == "user"), "")
        title = (first_u[:48] + ("…" if len(first_u) > 48 else "")) or f"会话 {conv_id[:8]}"

    return {
        "id": conv_id,
        "title": title or f"会话 {conv_id[:8]}",
        "cwd": cwd,
        "workspaces": ws_list,
        "model": last_model,
        "effort": meta.get("effort") or "",
        "mode": meta.get("mode") or "",
        "pinned": bool(meta.get("pinned", False)),
        "last_modified": summary_info.get("last_modified_time") or "",
        "messages": messages,
        "usage": total_usage,
        "artifacts": artifacts,
    }


def list_session_artifacts(conv_id: str) -> list[dict[str, Any]]:
    brain_path = BRAIN_DIR / conv_id
    if not brain_path.exists() or not brain_path.is_dir():
        return []
    items: list[dict[str, Any]] = []
    for p in sorted(brain_path.rglob("*")):
        if ".system_generated" in p.parts:
            continue
        if p.is_file():
            rel = p.relative_to(brain_path).as_posix()
            stat = p.stat()
            items.append(
                {
                    "name": p.name,
                    "rel_path": rel,
                    "abs_path": str(p),
                    "size": stat.st_size,
                    "mtime": stat.st_mtime,
                    "ext": p.suffix.lower(),
                }
            )
    return items
