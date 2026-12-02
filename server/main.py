#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
AGY Web — Native Antigravity Coding Agent Web Workbench
FastAPI backend serving REST APIs, real-time SSE agent streaming,
native CLI session browsing, workspace explorer, Git diff inspector,
and Antigravity account/model/MCP/plugin/skill management.
"""

from __future__ import annotations

import asyncio
import base64
from contextlib import asynccontextmanager
import os
import platform
import shutil
import socket
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .auth import (
    COOKIE_MAX_AGE,
    COOKIE_NAME,
    check_password,
    get_configured_password,
    is_authenticated,
    make_cookie_token,
    render_login_page,
    unauthorized_response,
)

from .agy_runner import (
    AGY_BIN,
    abort_run,
    attach_agy_turn,
    get_active_runs,
    get_cli_version,
    invalidate_all_caches,
    invalidate_models_cache,
    list_mcp_servers,
    list_models,
    list_plugins,
    restart_acp_daemon,
    stream_agy_turn,
)
from .updater import load_update_status, run_update_async
from .config_hub import (
    get_accounts,
    list_skills,
    list_slash_commands,
    read_cli_settings,
    switch_account,
)
from .sessions import (
    BRAIN_DIR,
    delete_session_meta,
    get_web_meta,
    list_session_artifacts,
    list_sessions,
    load_transcript,
    save_bookmark,
    update_session_meta,
)
from .workspace import (
    get_default_cwd,
    get_git_diff,
    get_git_status,
    list_directory,
    read_file_content,
    search_workspace_files,
    write_file_content,
)
from .remote_nodes import node_hub

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    # Pre-warm agy CLI version and models cache in background so first page load is instant
    async def _warm():
        try:
            await asyncio.gather(list_models(), get_cli_version(), return_exceptions=True)
        except Exception:
            pass

    asyncio.create_task(_warm())
    yield


app = FastAPI(title="AGY Web — Antigravity Workbench", version="1.0.0", lifespan=_lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def auth_gate_middleware(request: Request, call_next: Any) -> Any:
    path = request.url.path
    # Public routes: login/logout, WebSocket node auth (handled in ws endpoint), and localhost health probe
    if path in ("/login", "/logout", "/ws/node"):
        return await call_next(request)
    if path in ("/api/health", "/api/update/refresh-cache") and request.client and request.client.host in ("127.0.0.1", "::1", "localhost"):
        return await call_next(request)
    if not is_authenticated(request):
        return unauthorized_response(request)
    response = await call_next(request)
    if path.startswith("/assets/") and response.status_code == 200:
        response.headers.setdefault("Cache-Control", "public, max-age=31536000, immutable")
    return response


@app.get("/login")
async def login_page(request: Request, next: str = "/") -> Any:
    if is_authenticated(request):
        safe_next = next if (next.startswith("/") and not next.startswith("//")) else "/"
        return RedirectResponse(url=safe_next, status_code=302)
    return HTMLResponse(render_login_page(next_url=next))


@app.post("/login")
async def login_submit(request: Request, password: str = Form(""), next: str = Form("/")) -> Any:
    configured = get_configured_password()
    safe_next = next if (next.startswith("/") and not next.startswith("//")) else "/"
    if not configured:
        return RedirectResponse(url=safe_next, status_code=302)
    if not check_password(password.strip(), configured):
        return HTMLResponse(render_login_page(next_url=safe_next, error="密码不正确，请重试"), status_code=401)
    resp = RedirectResponse(url=safe_next, status_code=302)
    is_https = request.headers.get("x-forwarded-proto") == "https" or request.url.scheme == "https"
    resp.set_cookie(
        key=COOKIE_NAME,
        value=make_cookie_token(configured),
        max_age=COOKIE_MAX_AGE,
        path="/",
        httponly=True,
        samesite="lax",
        secure=is_https,
    )
    return resp


@app.get("/logout")
async def logout_route() -> RedirectResponse:
    resp = RedirectResponse(url="/login", status_code=302)
    resp.delete_cookie(COOKIE_NAME, path="/")
    return resp


# ============================================================================
# Pydantic Request Models
# ============================================================================
class ChatRequest(BaseModel):
    prompt: str
    cwd: str = ""
    node: str = ""
    conversation_id: Optional[str] = None
    model: Optional[str] = None
    effort: Optional[str] = None
    mode: str = "bypass"  # bypass | auto | accept-edits | plan
    add_dirs: list[str] = []
    run_key: Optional[str] = None


class AbortRequest(BaseModel):
    run_key: str
    node: str = ""


class SessionPatchRequest(BaseModel):
    title: Optional[str] = None
    pinned: Optional[bool] = None
    archived: Optional[bool] = None
    cwd: Optional[str] = None
    model: Optional[str] = None
    effort: Optional[str] = None
    mode: Optional[str] = None


class FileWriteRequest(BaseModel):
    path: str
    content: str
    node: str = ""


class BookmarkRequest(BaseModel):
    path: str
    action: str = "add"  # add | remove


class MkdirRequest(BaseModel):
    path: str
    node: str = ""


class AccountSwitchRequest(BaseModel):
    target: str


# ============================================================================
# System & Config Endpoints
# ============================================================================
def _collect_system_stats(cwd: str = "") -> dict[str, Any]:
    """Lightweight stdlib host telemetry (RAM, CPU load, disk) for the dashboard."""
    mem_total = 0
    mem_used = 0
    mem_avail = 0
    load_1m: Optional[float] = None
    uptime_sec: Optional[int] = None
    cpu_count = os.cpu_count() or 1

    if os.name == "posix":
        # Linux /proc/meminfo
        try:
            info: dict[str, int] = {}
            with open("/proc/meminfo", "r", encoding="utf-8") as f:
                for line in f:
                    parts = line.split()
                    if len(parts) >= 2 and parts[1].isdigit():
                        info[parts[0].rstrip(":")] = int(parts[1]) * 1024
            mem_total = info.get("MemTotal", 0)
            mem_avail = info.get("MemAvailable", info.get("MemFree", 0))
            mem_used = max(0, mem_total - mem_avail)
        except Exception:
            pass
        try:
            with open("/proc/loadavg", "r", encoding="utf-8") as f:
                load_1m = round(float(f.read().split()[0]), 2)
        except Exception:
            try:
                load_1m = round(os.getloadavg()[0], 2)
            except Exception:
                pass
        try:
            with open("/proc/uptime", "r", encoding="utf-8") as f:
                uptime_sec = int(float(f.read().split()[0]))
        except Exception:
            pass
    elif os.name == "nt":
        try:
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                mem_total = int(stat.ullTotalPhys)
                mem_avail = int(stat.ullAvailPhys)
                mem_used = max(0, mem_total - mem_avail)
        except Exception:
            pass

    disk_total = 0
    disk_used = 0
    disk_free = 0
    try:
        probe = Path(cwd or get_default_cwd())
        if not probe.exists():
            probe = Path("/") if os.name == "posix" else Path.cwd()
        du = shutil.disk_usage(probe)
        disk_total, disk_used, disk_free = du.total, du.used, du.free
    except Exception:
        pass

    return {
        "hostname": socket.gethostname(),
        "os": platform.system(),
        "cpu_count": cpu_count,
        "load_1m": load_1m,
        "uptime_seconds": uptime_sec,
        "mem_total": mem_total,
        "mem_used": mem_used,
        "mem_avail": mem_avail,
        "mem_percent": round((mem_used / mem_total) * 100, 1) if mem_total > 0 else None,
        "disk_total": disk_total,
        "disk_used": disk_used,
        "disk_free": disk_free,
        "disk_percent": round((disk_used / disk_total) * 100, 1) if disk_total > 0 else None,
        "active_runs": len(get_active_runs()),
    }


@app.websocket("/ws/node")
async def ws_remote_node(websocket: WebSocket) -> None:
    await node_hub.handle_ws(websocket)


@app.get("/api/nodes")
async def api_nodes() -> dict[str, Any]:
    return {"nodes": node_hub.list_nodes()}


@app.get("/api/system/stats")
async def api_system_stats(cwd: str = "", node: str = "") -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(node, "system.stats", {"cwd": cwd})
    return _collect_system_stats(cwd)


@app.get("/api/health")
async def api_health() -> dict[str, Any]:
    return {
        "ok": True,
        "hostname": socket.gethostname(),
        "agy_bin": AGY_BIN,
        "agy_version": await get_cli_version(),
        "default_cwd": get_default_cwd(),
        "active_runs": get_active_runs(),
    }


@app.get("/api/bootstrap")
async def api_bootstrap() -> dict[str, Any]:
    models, version = await asyncio.gather(list_models(), get_cli_version())
    accounts = get_accounts()
    meta = get_web_meta()
    cli_settings = read_cli_settings()
    default_cwd = get_default_cwd()
    return {
        "hostname": socket.gethostname(),
        "os": os.name,
        "agy_version": version,
        "default_cwd": default_cwd,
        "models": models,
        "accounts": accounts,
        "bookmarks": meta.get("bookmarks", []),
        "cli_settings": cli_settings.get("settings", {}),
        "active_runs": get_active_runs(),
        "nodes": node_hub.list_nodes(),
        "update_status": {**load_update_status(), "current_version": version},
    }


@app.get("/api/update/status")
async def api_update_status() -> dict[str, Any]:
    ver = await get_cli_version()
    st = load_update_status()
    st["current_version"] = ver
    return st


@app.post("/api/update/run")
async def api_update_run() -> dict[str, Any]:
    res = await run_update_async(trigger="manual")
    if res.get("upgraded"):
        await restart_acp_daemon()
    models = await list_models(force=True)
    res["models"] = models
    return res


@app.post("/api/update/refresh-cache")
async def api_update_refresh_cache() -> dict[str, Any]:
    invalidate_all_caches()
    if not get_active_runs():
        await restart_acp_daemon()
    models, ver = await asyncio.gather(list_models(force=True), get_cli_version())
    return {"ok": True, "agy_version": ver, "models_count": len(models)}


@app.get("/api/models")
async def api_models(refresh: bool = False) -> dict[str, Any]:
    return {"models": await list_models(force=refresh)}


@app.get("/api/accounts")
async def api_accounts() -> dict[str, Any]:
    return get_accounts()


@app.post("/api/accounts/switch")
async def api_switch_account(body: AccountSwitchRequest) -> dict[str, Any]:
    res = switch_account(body.target)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=res.get("error", "切换账号失败"))
    await restart_acp_daemon()
    invalidate_models_cache()
    res["models"] = await list_models(force=True)
    return res


@app.get("/api/ecosystem")
async def api_ecosystem(cwd: str = "", refresh: bool = False) -> dict[str, Any]:
    return {
        "mcp": await list_mcp_servers(force=refresh),
        "plugins": await list_plugins(force=refresh),
        "skills": list_skills(cwd),
        "slash_commands": list_slash_commands(cwd),
        "cli_settings": read_cli_settings(),
    }


@app.get("/api/slash-commands")
async def api_slash_commands(cwd: str = "", node: str = "") -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(node, "slash.commands", {"cwd": cwd})
    return {"commands": list_slash_commands(cwd)}


# ============================================================================
# Sessions & Transcript Endpoints
# ============================================================================
@app.get("/api/sessions")
async def api_sessions(
    q: str = "",
    workspace: str = "",
    include_archived: bool = False,
    limit: int = 120,
    node: str = "",
) -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(
            node,
            "sessions.list",
            {"q": q, "workspace": workspace, "include_archived": include_archived, "limit": limit},
        )
    items = list_sessions(query=q, workspace=workspace, include_archived=include_archived, limit=limit)
    active_runs = get_active_runs()
    active = {r["conversation_id"] for r in active_runs if r.get("conversation_id")}
    existing_ids = set()
    for it in items:
        it["running"] = it["id"] in active
        existing_ids.add(it["id"])
    # Ensure brand-new in-flight sessions not yet flushed to SQLite still appear in sidebar
    if not q and not workspace:
        for r in active_runs:
            cid = r.get("conversation_id") or ""
            if cid and cid not in existing_ids:
                cwd_val = r.get("cwd") or ""
                ws_name = Path(cwd_val).name if cwd_val else "默认工作区"
                items.insert(
                    0,
                    {
                        "id": cid,
                        "title": r.get("title") or f"进行中的会话 {cid[:8]}",
                        "preview": "",
                        "step_count": 0,
                        "last_modified": "",
                        "cwd": cwd_val,
                        "workspace_name": ws_name,
                        "pinned": False,
                        "archived": False,
                        "running": True,
                        "model": r.get("model") or "",
                        "effort": "",
                        "mode": "",
                    },
                )
    return {"sessions": items}


@app.get("/api/sessions/{conv_id}")
async def api_session_detail(conv_id: str, node: str = "") -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(node, "sessions.detail", {"conv_id": conv_id})
    data = load_transcript(conv_id)
    active_runs = get_active_runs()
    active_map = {r["conversation_id"]: r for r in active_runs if r.get("conversation_id")}
    run_meta = active_map.get(conv_id)
    data["running"] = run_meta is not None
    if run_meta:
        if not data.get("cwd") and run_meta.get("cwd"):
            data["cwd"] = run_meta["cwd"]
        if not data.get("model") and run_meta.get("model"):
            data["model"] = run_meta["model"]
        if run_meta.get("title") and (not data.get("title") or data["title"].startswith("会话 ")):
            data["title"] = run_meta["title"]
    return data


@app.patch("/api/sessions/{conv_id}")
async def api_session_patch(conv_id: str, body: SessionPatchRequest, node: str = "") -> dict[str, Any]:
    patch = body.model_dump(exclude_unset=True)
    if node:
        return await node_hub.call_rpc(node, "sessions.patch", {"conv_id": conv_id, "patch": patch})
    updated = update_session_meta(conv_id, patch)
    return {"ok": True, "id": conv_id, "meta": updated}


@app.delete("/api/sessions/{conv_id}")
async def api_session_delete(conv_id: str, node: str = "") -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(node, "sessions.delete", {"conv_id": conv_id})
    delete_session_meta(conv_id)
    return {"ok": True, "id": conv_id}


@app.get("/api/sessions/{conv_id}/artifacts")
async def api_session_artifacts(conv_id: str, node: str = "") -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(node, "sessions.artifacts", {"conv_id": conv_id})
    return {"artifacts": list_session_artifacts(conv_id)}


# ============================================================================
# Real-time Agent Chat (SSE)
# ============================================================================
@app.post("/api/chat/stream")
async def api_chat_stream(body: ChatRequest, request: Request) -> StreamingResponse:
    if not body.prompt.strip():
        raise HTTPException(status_code=400, detail="Prompt 不能为空")
    if body.node:
        gen = node_hub.stream_chat(
            node_id=body.node,
            request=request,
            params={
                "prompt": body.prompt,
                "cwd": body.cwd,
                "conversation_id": body.conversation_id or None,
                "model": body.model or None,
                "effort": body.effort or None,
                "mode": body.mode or "bypass",
                "add_dirs": body.add_dirs,
                "run_key": body.run_key,
            },
        )
    else:
        gen = stream_agy_turn(
            request=request,
            prompt=body.prompt,
            cwd=body.cwd,
            conversation_id=body.conversation_id or None,
            model=body.model or None,
            effort=body.effort or None,
            mode=body.mode or "bypass",
            add_dirs=body.add_dirs,
            run_key=body.run_key,
        )
    return StreamingResponse(
        gen,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/chat/attach/{conv_id}")
async def api_chat_attach(conv_id: str, request: Request, node: str = "") -> StreamingResponse:
    if node:
        gen = node_hub.attach_chat(node_id=node, request=request, conv_id=conv_id)
    else:
        gen = attach_agy_turn(request=request, conv_or_key=conv_id)
    return StreamingResponse(
        gen,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/chat/active")
async def api_chat_active(node: str = "") -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(node, "chat.active", {})
    return {"active_runs": get_active_runs()}


@app.post("/api/chat/abort")
async def api_chat_abort(body: AbortRequest) -> dict[str, Any]:
    if body.node:
        return await node_hub.call_rpc(body.node, "chat.abort", {"run_key": body.run_key})
    killed = abort_run(body.run_key)
    return {"ok": True, "killed": killed, "run_key": body.run_key}


# ============================================================================
# Workspace Files, Upload, Directory Picker & Git Inspector
# ============================================================================
@app.get("/api/fs/list")
async def api_fs_list(path: str = "", show_hidden: bool = False, node: str = "") -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(node, "fs.list", {"path": path, "show_hidden": show_hidden})
    try:
        return list_directory(path or get_default_cwd(), show_hidden=show_hidden)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


@app.get("/api/fs/search")
async def api_fs_search(cwd: str = "", q: str = "", limit: int = 35, node: str = "") -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(node, "fs.search", {"cwd": cwd, "q": q, "limit": limit})
    return {"files": search_workspace_files(cwd or get_default_cwd(), query=q, limit=limit)}


@app.get("/api/fs/read")
async def api_fs_read(path: str = Query(...), node: str = "") -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(node, "fs.read", {"path": path})
    try:
        return read_file_content(path)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


@app.get("/api/fs/raw")
async def api_fs_raw(path: str = Query(...), node: str = "") -> Response:
    if node:
        data = await node_hub.call_rpc(node, "fs.raw", {"path": path})
        raw_bytes = base64.b64decode(data.get("content_b64") or "")
        return Response(content=raw_bytes, media_type=data.get("mime") or "application/octet-stream")
    target = Path(path).expanduser().resolve()
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")
    return FileResponse(str(target))


@app.post("/api/fs/write")
async def api_fs_write(body: FileWriteRequest) -> dict[str, Any]:
    if body.node:
        return await node_hub.call_rpc(body.node, "fs.write", {"path": body.path, "content": body.content})
    try:
        return {"ok": True, **write_file_content(body.path, body.content)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/fs/mkdir")
async def api_fs_mkdir(body: MkdirRequest) -> dict[str, Any]:
    if body.node:
        return await node_hub.call_rpc(body.node, "fs.mkdir", {"path": body.path})
    target = Path(body.path).expanduser().resolve()
    target.mkdir(parents=True, exist_ok=True)
    return {"ok": True, "path": str(target)}


@app.post("/api/fs/upload")
async def api_fs_upload(
    cwd: str = Form(...),
    subdir: str = Form(".agy-uploads"),
    node: str = Form(""),
    file: UploadFile = File(...),
) -> dict[str, Any]:
    data = await file.read()
    if node:
        return await node_hub.call_rpc(
            node,
            "fs.upload",
            {
                "cwd": cwd,
                "subdir": subdir,
                "filename": file.filename or "upload.bin",
                "content_b64": base64.b64encode(data).decode("ascii"),
            },
            timeout=60.0,
        )
    root = Path(cwd or get_default_cwd()).expanduser().resolve()
    dest_dir = root / subdir if subdir else root
    dest_dir.mkdir(parents=True, exist_ok=True)
    safe_name = Path(file.filename or "upload.bin").name
    dest = dest_dir / safe_name
    # Avoid overwriting existing file silently
    stem, suf = dest.stem, dest.suffix
    counter = 1
    while dest.exists():
        dest = dest_dir / f"{stem}_{counter}{suf}"
        counter += 1
    dest.write_bytes(data)
    rel = dest.relative_to(root).as_posix()
    return {
        "ok": True,
        "name": dest.name,
        "rel_path": rel,
        "abs_path": str(dest),
        "size": len(data),
    }


@app.post("/api/bookmarks")
async def api_bookmarks(body: BookmarkRequest) -> dict[str, Any]:
    return {"bookmarks": save_bookmark(body.path, body.action)}


@app.get("/api/git/status")
async def api_git_status(cwd: str = "", node: str = "") -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(node, "git.status", {"cwd": cwd})
    return get_git_status(cwd or get_default_cwd())


@app.get("/api/git/diff")
async def api_git_diff(cwd: str = "", file: str = "", staged: bool = False, node: str = "") -> dict[str, Any]:
    if node:
        return await node_hub.call_rpc(node, "git.diff", {"cwd": cwd, "file": file, "staged": staged})
    return get_git_diff(cwd or get_default_cwd(), file_path=file, staged=staged)


# ============================================================================
# Static Frontend SPA Serving
# ============================================================================
if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")


@app.get("/{full_path:path}")
async def serve_spa(full_path: str) -> Any:
    if full_path.startswith("api/"):
        return JSONResponse({"detail": "Not Found"}, status_code=404)
    if FRONTEND_DIST.exists():
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.exists() and candidate.is_file():
            headers = (
                {"Cache-Control": "public, max-age=31536000, immutable"}
                if full_path.startswith("assets/")
                else {"Cache-Control": "no-cache"}
            )
            return FileResponse(str(candidate), headers=headers)
        index_html = FRONTEND_DIST / "index.html"
        if index_html.exists():
            return FileResponse(str(index_html), headers={"Cache-Control": "no-cache, no-store, must-revalidate"})
    return JSONResponse(
        {"message": "AGY Web API is running. Build frontend (`cd frontend && npm run build`) to serve UI."},
        status_code=200,
    )
