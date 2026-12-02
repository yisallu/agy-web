#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
AGY Web Local PC Node Agent (Zero-Upload Reverse WebSocket Bridge).

Runs lightweight on your local computer (Windows/macOS/Linux) and connects
outbound to your remote AGY Web portal (e.g. wss://pov.sysmeng.com/ws/node).
Allows instant browsing of local drives (C:\\, D:\\, E:\\), file viewing/editing,
Git diff inspection, and native `agy acp` coding directly on your local disk
without uploading any project files to the remote server.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import mimetypes
import os
import platform
import re
import shutil
import socket
import sys
import time
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlencode

# Ensure repo root is importable
ROOT_DIR = Path(__file__).resolve().parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import websockets

from server.agy_runner import abort_run, attach_agy_turn, get_active_runs, get_cli_version, stream_agy_turn
from server.config_hub import list_slash_commands
from server.sessions import (
    delete_session_meta,
    list_session_artifacts,
    list_sessions,
    load_transcript,
    update_session_meta,
)
from server.workspace import (
    DRIVES_SENTINEL,
    get_default_cwd,
    get_git_diff,
    get_git_status,
    list_directory,
    list_windows_drives,
    read_file_content,
    search_workspace_files,
    write_file_content,
)


def _collect_local_stats(cwd: str = "") -> dict[str, Any]:
    mem_total = 0
    mem_used = 0
    mem_avail = 0
    load_1m: Optional[float] = None
    cpu_count = os.cpu_count() or 1

    if os.name == "nt":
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
    else:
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
            load_1m = round(os.getloadavg()[0], 2)
        except Exception:
            pass

    disk_total = disk_used = disk_free = 0
    try:
        probe = Path(cwd) if cwd and cwd != DRIVES_SENTINEL else Path.cwd()
        if not probe.exists():
            probe = Path("D:\\") if os.name == "nt" and Path("D:\\").exists() else Path.cwd()
        du = shutil.disk_usage(probe)
        disk_total, disk_used, disk_free = du.total, du.used, du.free
    except Exception:
        pass

    return {
        "hostname": socket.gethostname(),
        "os": platform.system(),
        "cpu_count": cpu_count,
        "load_1m": load_1m,
        "uptime_seconds": None,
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


class _FakeRequest:
    """Minimal request adapter for stream_agy_turn."""

    def __init__(self) -> None:
        self.disconnected = False

    async def is_disconnected(self) -> bool:
        return self.disconnected


def _handle_rpc_sync(method: str, params: dict[str, Any]) -> Any:
    if method == "system.stats":
        return _collect_local_stats(str(params.get("cwd") or ""))

    if method == "fs.list":
        path = str(params.get("path") or "")
        show_hidden = bool(params.get("show_hidden", False))
        if not path and os.name == "nt":
            path = DRIVES_SENTINEL
        return list_directory(path, show_hidden=show_hidden)

    if method == "fs.search":
        cwd = str(params.get("cwd") or get_default_cwd())
        q = str(params.get("q") or "")
        limit = int(params.get("limit") or 35)
        return {"files": search_workspace_files(cwd, query=q, limit=limit)}

    if method == "fs.read":
        return read_file_content(str(params.get("path") or ""))

    if method == "fs.raw":
        target = Path(str(params.get("path") or "")).expanduser().resolve()
        if not target.exists() or not target.is_file():
            raise FileNotFoundError("文件不存在")
        if target.stat().st_size > 20 * 1024 * 1024:
            raise ValueError("文件超过 20MB 预览限制")
        mime, _ = mimetypes.guess_type(str(target))
        raw = target.read_bytes()
        return {
            "mime": mime or "application/octet-stream",
            "content_b64": base64.b64encode(raw).decode("ascii"),
        }

    if method == "fs.write":
        res = write_file_content(str(params.get("path") or ""), str(params.get("content") or ""))
        return {"ok": True, **res}

    if method == "fs.mkdir":
        target = Path(str(params.get("path") or "")).expanduser().resolve()
        target.mkdir(parents=True, exist_ok=True)
        return {"ok": True, "path": str(target)}

    if method == "fs.upload":
        cwd = str(params.get("cwd") or get_default_cwd())
        subdir = str(params.get("subdir") or ".agy-uploads")
        filename = str(params.get("filename") or "upload.bin")
        data = base64.b64decode(str(params.get("content_b64") or ""))
        root = Path(cwd).expanduser().resolve()
        dest_dir = root / subdir if subdir else root
        dest_dir.mkdir(parents=True, exist_ok=True)
        safe_name = Path(filename).name
        dest = dest_dir / safe_name
        stem, suf = dest.stem, dest.suffix
        counter = 1
        while dest.exists():
            dest = dest_dir / f"{stem}_{counter}{suf}"
            counter += 1
        dest.write_bytes(data)
        return {
            "ok": True,
            "name": dest.name,
            "rel_path": dest.relative_to(root).as_posix(),
            "abs_path": str(dest),
            "size": len(data),
        }

    if method == "git.status":
        return get_git_status(str(params.get("cwd") or get_default_cwd()))

    if method == "git.diff":
        return get_git_diff(
            str(params.get("cwd") or get_default_cwd()),
            file_path=str(params.get("file") or ""),
            staged=bool(params.get("staged", False)),
        )

    if method == "slash.commands":
        return {"commands": list_slash_commands(str(params.get("cwd") or ""))}

    if method == "sessions.list":
        q_str = str(params.get("q") or "")
        ws_str = str(params.get("workspace") or "")
        items = list_sessions(
            query=q_str,
            workspace=ws_str,
            include_archived=bool(params.get("include_archived", False)),
            limit=int(params.get("limit") or 120),
        )
        active_runs = get_active_runs()
        active = {r["conversation_id"] for r in active_runs if r.get("conversation_id")}
        existing_ids = set()
        for it in items:
            it["running"] = it["id"] in active
            existing_ids.add(it["id"])
        if not q_str and not ws_str:
            for r in active_runs:
                cid = r.get("conversation_id") or ""
                if cid and cid not in existing_ids:
                    cwd_val = r.get("cwd") or ""
                    items.insert(
                        0,
                        {
                            "id": cid,
                            "title": r.get("title") or f"进行中的会话 {cid[:8]}",
                            "preview": "",
                            "step_count": 0,
                            "last_modified": "",
                            "cwd": cwd_val,
                            "workspace_name": Path(cwd_val).name if cwd_val else "默认工作区",
                            "pinned": False,
                            "archived": False,
                            "running": True,
                            "model": r.get("model") or "",
                            "effort": "",
                            "mode": "",
                        },
                    )
        return {"sessions": items}

    if method == "sessions.detail":
        conv_id = str(params.get("conv_id") or "")
        data = load_transcript(conv_id)
        active_map = {r["conversation_id"]: r for r in get_active_runs() if r.get("conversation_id")}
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

    if method == "sessions.patch":
        conv_id = str(params.get("conv_id") or "")
        patch = params.get("patch") or {}
        updated = update_session_meta(conv_id, patch)
        return {"ok": True, "id": conv_id, "meta": updated}

    if method == "sessions.delete":
        conv_id = str(params.get("conv_id") or "")
        delete_session_meta(conv_id)
        return {"ok": True, "id": conv_id}

    if method == "sessions.artifacts":
        conv_id = str(params.get("conv_id") or "")
        return {"artifacts": list_session_artifacts(conv_id)}

    if method == "chat.active":
        return {"active_runs": get_active_runs()}

    if method == "chat.abort":
        rk = str(params.get("run_key") or "")
        return {"ok": True, "killed": abort_run(rk), "run_key": rk}

    raise ValueError(f"未知的 RPC 方法: {method}")


def _resolve_default_cwd(explicit_cwd: str) -> str:
    if explicit_cwd and Path(explicit_cwd).exists():
        return str(Path(explicit_cwd).resolve())
    if os.name == "nt":
        for d in ("D:\\", "C:\\"):
            if Path(d).exists():
                return d
    return str(Path.cwd().resolve())


def _log(msg: str) -> None:
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    if sys.stdout is not None:
        try:
            print(line, flush=True)
        except Exception:
            pass
    try:
        log_dir = Path.home() / ".agy-web"
        log_dir.mkdir(parents=True, exist_ok=True)
        with (log_dir / "local-agent.log").open("a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def _read_token(cli_token: str) -> str:
    if cli_token:
        return cli_token.lstrip("\ufeff").strip()
    env_tok = os.environ.get("AGY_NODE_TOKEN", "").lstrip("\ufeff").strip()
    if env_tok:
        return env_tok
    token_file = ROOT_DIR / ".agy-node-token"
    if token_file.exists():
        return token_file.read_text(encoding="utf-8-sig").strip()
    return ""


async def run_agent(url: str, token: str, node_id: str, display_name: str, default_cwd: str) -> None:
    backoff = 1.0
    agy_ver = await get_cli_version()

    while True:
        drives = [d["path"] for d in list_windows_drives()] if os.name == "nt" else ["/"]
        connect_url = url
        if token:
            sep = "&" if "?" in connect_url else "?"
            connect_url = f"{connect_url}{sep}{urlencode({'token': token})}"

        try:
            _log(f"正在连接 {url} (节点: {node_id}, 盘符: {', '.join(drives)}) ...")
            async with websockets.connect(
                connect_url,
                max_size=32 * 1024 * 1024,
                ping_interval=20,
                ping_timeout=20,
            ) as ws:
                backoff = 1.0
                send_lock = asyncio.Lock()
                stream_reqs: dict[str, tuple[_FakeRequest, str, asyncio.Task[Any]]] = {}

                async def send_json(obj: dict[str, Any]) -> None:
                    async with send_lock:
                        await ws.send(json.dumps(obj, ensure_ascii=False))

                await send_json(
                    {
                        "type": "hello",
                        "node_id": node_id,
                        "name": display_name,
                        "os": platform.system(),
                        "default_cwd": default_cwd,
                        "drives": drives,
                        "agy_version": agy_ver,
                    }
                )

                _log("已上线！网页端现在可直接浏览本地盘符并零上传编程。")

                async def handle_rpc_msg(msg: dict[str, Any]) -> None:
                    req_id = str(msg.get("req_id") or "")
                    method = str(msg.get("method") or "")
                    params = msg.get("params") or {}
                    try:
                        data = await asyncio.to_thread(_handle_rpc_sync, method, params)
                        await send_json({"type": "rpc_res", "req_id": req_id, "ok": True, "data": data})
                    except FileNotFoundError as exc:
                        await send_json(
                            {"type": "rpc_res", "req_id": req_id, "ok": False, "status_code": 404, "error": str(exc)}
                        )
                    except PermissionError as exc:
                        await send_json(
                            {"type": "rpc_res", "req_id": req_id, "ok": False, "status_code": 403, "error": str(exc)}
                        )
                    except Exception as exc:
                        await send_json(
                            {"type": "rpc_res", "req_id": req_id, "ok": False, "status_code": 400, "error": str(exc)}
                        )

                async def handle_stream_msg(msg: dict[str, Any]) -> None:
                    stream_id = str(msg.get("stream_id") or "")
                    p = msg.get("params") or {}
                    fake_req = _FakeRequest()
                    run_key = str(p.get("run_key") or p.get("conversation_id") or stream_id)
                    cur_task = asyncio.current_task()
                    if cur_task is not None:
                        stream_reqs[stream_id] = (fake_req, run_key, cur_task)
                    try:
                        async for chunk in stream_agy_turn(
                            request=fake_req,  # type: ignore[arg-type]
                            prompt=str(p.get("prompt") or ""),
                            cwd=str(p.get("cwd") or default_cwd),
                            conversation_id=p.get("conversation_id") or None,
                            model=p.get("model") or None,
                            effort=p.get("effort") or None,
                            mode=str(p.get("mode") or "bypass"),
                            add_dirs=list(p.get("add_dirs") or []),
                            run_key=run_key,
                        ):
                            if fake_req.disconnected:
                                break
                            await send_json({"type": "stream_chunk", "stream_id": stream_id, "chunk": chunk})
                    except asyncio.CancelledError:
                        # Detached subscriber only; background run keeps executing!
                        return
                    except Exception as exc:
                        err_sse = f"data: {json.dumps({'type': 'error', 'message': str(exc)}, ensure_ascii=False)}\n\n"
                        try:
                            await send_json({"type": "stream_chunk", "stream_id": stream_id, "chunk": err_sse})
                        except Exception:
                            pass
                    finally:
                        stream_reqs.pop(stream_id, None)
                        if not fake_req.disconnected:
                            try:
                                await send_json({"type": "stream_end", "stream_id": stream_id})
                            except Exception:
                                pass

                async def handle_attach_msg(msg: dict[str, Any]) -> None:
                    stream_id = str(msg.get("stream_id") or "")
                    conv_id = str(msg.get("conv_id") or "")
                    fake_req = _FakeRequest()
                    cur_task = asyncio.current_task()
                    if cur_task is not None:
                        stream_reqs[stream_id] = (fake_req, conv_id, cur_task)
                    try:
                        async for chunk in attach_agy_turn(
                            request=fake_req,  # type: ignore[arg-type]
                            conv_or_key=conv_id,
                        ):
                            if fake_req.disconnected:
                                break
                            await send_json({"type": "stream_chunk", "stream_id": stream_id, "chunk": chunk})
                    except asyncio.CancelledError:
                        return
                    except Exception as exc:
                        err_sse = f"data: {json.dumps({'type': 'error', 'message': str(exc)}, ensure_ascii=False)}\n\n"
                        try:
                            await send_json({"type": "stream_chunk", "stream_id": stream_id, "chunk": err_sse})
                        except Exception:
                            pass
                    finally:
                        stream_reqs.pop(stream_id, None)
                        if not fake_req.disconnected:
                            try:
                                await send_json({"type": "stream_end", "stream_id": stream_id})
                            except Exception:
                                pass

                async for raw in ws:
                    try:
                        msg = json.loads(raw)
                    except Exception:
                        continue
                    mtype = msg.get("type")
                    if mtype == "rpc":
                        asyncio.create_task(handle_rpc_msg(msg))
                    elif mtype == "stream_start":
                        asyncio.create_task(handle_stream_msg(msg))
                    elif mtype == "stream_attach":
                        asyncio.create_task(handle_attach_msg(msg))
                    elif mtype == "stream_detach":
                        sid = str(msg.get("stream_id") or "")
                        entry = stream_reqs.get(sid)
                        if entry:
                            # Only detach this WS stream forwarder — keep BackgroundRun alive!
                            entry[0].disconnected = True
                            entry[2].cancel()
                    elif mtype == "stream_cancel":
                        sid = str(msg.get("stream_id") or "")
                        entry = stream_reqs.get(sid)
                        if entry:
                            entry[0].disconnected = True
                            abort_run(entry[1])
                            entry[2].cancel()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            _log(f"连接断开 ({exc})，{backoff:.0f}s 后自动重连...")
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 10.0)


def main() -> None:
    host = socket.gethostname()
    safe_id = re.sub(r"[^a-zA-Z0-9_-]+", "-", host).strip("-").lower() or "local-pc"

    parser = argparse.ArgumentParser(description="AGY Web 本地电脑直连节点（零上传）")
    parser.add_argument(
        "--url",
        default=os.environ.get("AGY_NODE_URL", "wss://pov.sysmeng.com/ws/node"),
        help="远端 AGY Web WebSocket 地址 (默认: wss://pov.sysmeng.com/ws/node)",
    )
    parser.add_argument("--token", default="", help="远端 AGY Web 登录密码或 AGY_WEB_NODE_TOKEN")
    parser.add_argument("--id", default=os.environ.get("AGY_NODE_ID", safe_id), help="节点唯一 ID")
    parser.add_argument("--name", default=os.environ.get("AGY_NODE_NAME", host), help="网页端显示的电脑名称")
    parser.add_argument("--cwd", default="", help="默认工作目录（Windows 默认 D:\\）")
    args = parser.parse_args()

    token = _read_token(args.token)
    default_cwd = _resolve_default_cwd(args.cwd)

    try:
        asyncio.run(run_agent(args.url, token, args.id, args.name, default_cwd))
    except KeyboardInterrupt:
        print("\n已停止本地节点。", flush=True)


if __name__ == "__main__":
    main()
