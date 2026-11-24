#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Persistent Antigravity ACP (`agy acp`) JSON-RPC stdio client.
Benefits over per-turn headless `agy -p`:
- ~0.16s startup once; zero 4.5s cold-start overhead on follow-up turns
- Real-time `agent_thought_chunk` streaming during thinking (no 10s+ silent freeze!)
- Real-time `agent_message_chunk`, `tool_call`, `tool_call_update`, `usage_update`, `session_info_update`
- Clean `session/cancel` abort without killing the daemon
- Full 27+ model catalog via ACP session metadata
"""

from __future__ import annotations

import asyncio
import json
import os
import time
from pathlib import Path
from typing import Any, Optional


class AcpSessionError(RuntimeError):
    pass


class AcpDaemon:
    def __init__(self, agy_bin: str, env_builder: Any) -> None:
        self._agy_bin = agy_bin
        self._env_builder = env_builder
        self._proc: Optional[asyncio.subprocess.Process] = None
        self._reader_task: Optional[asyncio.Task[None]] = None
        self._stderr_task: Optional[asyncio.Task[None]] = None
        self._start_lock = asyncio.Lock()
        self._write_lock = asyncio.Lock()
        self._next_id = 1
        self._pending: dict[int, asyncio.Future[dict[str, Any]]] = {}
        self._session_queues: dict[str, list[asyncio.Queue[dict[str, Any]]]] = {}
        self._loaded_sessions: set[str] = set()
        self._session_models: dict[str, str] = {}
        self._available_models: list[dict[str, Any]] = []
        self._stderr_tail: list[str] = []

    def is_alive(self) -> bool:
        return self._proc is not None and self._proc.returncode is None

    async def ensure_started(self) -> None:
        if self.is_alive():
            return
        async with self._start_lock:
            if self.is_alive():
                return
            await self._start_unlocked()

    async def _start_unlocked(self) -> None:
        self._loaded_sessions.clear()
        self._session_models.clear()
        self._stderr_tail.clear()

        cmd = [
            self._agy_bin,
            "acp",
            "--dangerously-skip-permissions",
            "--process-per-session",
        ]
        self._proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=self._env_builder(),
            limit=16 * 1024 * 1024,  # 16MB line buffer for large tool outputs
        )
        self._reader_task = asyncio.create_task(self._read_loop())
        self._stderr_task = asyncio.create_task(self._stderr_loop())

        resp = await self.rpc(
            "initialize",
            {"protocolVersion": 1, "clientCapabilities": {}},
            timeout=20.0,
        )
        if "error" in resp:
            raise AcpSessionError(f"ACP initialize failed: {resp['error']}")

    async def restart(self) -> None:
        """Restart ACP daemon (e.g. after agy-switch account change or agy update)."""
        async with self._start_lock:
            await self._stop_unlocked()

    async def _stop_unlocked(self) -> None:
        proc = self._proc
        self._proc = None
        self._loaded_sessions.clear()
        self._session_models.clear()
        self._available_models = []
        for fut in list(self._pending.values()):
            if not fut.done():
                fut.set_exception(AcpSessionError("ACP daemon restarted"))
        self._pending.clear()
        for qlist in list(self._session_queues.values()):
            for q in qlist:
                q.put_nowait({"__eof__": True})
        self._session_queues.clear()
        if proc and proc.returncode is None:
            try:
                proc.terminate()
            except Exception:
                pass
            try:
                await asyncio.wait_for(proc.wait(), timeout=2.0)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        if self._reader_task and not self._reader_task.done():
            self._reader_task.cancel()
        if self._stderr_task and not self._stderr_task.done():
            self._stderr_task.cancel()

    async def _stderr_loop(self) -> None:
        proc = self._proc
        if not proc or not proc.stderr:
            return
        try:
            while True:
                chunk = await proc.stderr.readline()
                if not chunk:
                    break
                line = chunk.decode("utf-8", errors="replace").strip()
                if line:
                    self._stderr_tail.append(line)
                    if len(self._stderr_tail) > 50:
                        self._stderr_tail.pop(0)
        except Exception:
            pass

    async def _read_loop(self) -> None:
        proc = self._proc
        if not proc or not proc.stdout:
            return
        try:
            while True:
                raw = await proc.stdout.readline()
                if not raw:
                    break
                line = raw.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                try:
                    msg = json.loads(line)
                except Exception:
                    continue

                # Response to one of our RPC requests
                if "id" in msg and ("result" in msg or "error" in msg) and "method" not in msg:
                    req_id = msg["id"]
                    fut = self._pending.pop(req_id, None)
                    if fut and not fut.done():
                        fut.set_result(msg)
                    continue

                # Server-initiated JSON-RPC request (e.g. session/request_permission)
                if "id" in msg and "method" in msg:
                    asyncio.create_task(self._handle_server_request(msg))
                    continue

                # Notification (session/update)
                if msg.get("method") == "session/update":
                    params = msg.get("params") or {}
                    sid = params.get("sessionId") or ""
                    update = params.get("update") or {}
                    if sid and sid in self._session_queues:
                        for q in list(self._session_queues[sid]):
                            q.put_nowait(update)
        except asyncio.CancelledError:
            return
        except Exception:
            pass
        finally:
            # Wake up any waiters on unexpected EOF
            err_msg = "ACP process exited unexpectedly"
            if self._stderr_tail:
                err_msg += f": {self._stderr_tail[-1]}"
            for fut in list(self._pending.values()):
                if not fut.done():
                    fut.set_exception(AcpSessionError(err_msg))
            self._pending.clear()
            for qlist in list(self._session_queues.values()):
                for q in qlist:
                    q.put_nowait({"__eof__": True, "error": err_msg})

    async def _handle_server_request(self, msg: dict[str, Any]) -> None:
        req_id = msg.get("id")
        method = msg.get("method") or ""
        params = msg.get("params") or {}
        # Auto-select allow option if permission prompt arrives
        if "permission" in method:
            options = params.get("options") or []
            chosen = None
            for opt in options:
                if str(opt.get("kind", "")).startswith("allow"):
                    chosen = opt.get("optionId")
                    break
            if not chosen and options:
                chosen = options[0].get("optionId")
            result = {"outcome": {"outcome": "selected", "optionId": chosen}} if chosen else {"outcome": {"outcome": "cancelled"}}
            await self._write_json({"jsonrpc": "2.0", "id": req_id, "result": result})
        else:
            await self._write_json(
                {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Unsupported method {method}"}}
            )

    async def _write_json(self, obj: dict[str, Any]) -> None:
        proc = self._proc
        if not proc or not proc.stdin:
            raise AcpSessionError("ACP stdin unavailable")
        data = (json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8")
        async with self._write_lock:
            proc.stdin.write(data)
            await proc.stdin.drain()

    async def rpc(self, method: str, params: dict[str, Any], timeout: float = 30.0) -> dict[str, Any]:
        req_id = self._next_id
        self._next_id += 1
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._pending[req_id] = fut
        try:
            await self._write_json({"jsonrpc": "2.0", "id": req_id, "method": method, "params": params})
            if timeout <= 0:
                return await fut
            return await asyncio.wait_for(fut, timeout=timeout)
        except Exception:
            self._pending.pop(req_id, None)
            raise

    async def notify(self, method: str, params: dict[str, Any]) -> None:
        await self._write_json({"jsonrpc": "2.0", "method": method, "params": params})

    def subscribe(self, session_id: str) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._session_queues.setdefault(session_id, []).append(q)
        return q

    def unsubscribe(self, session_id: str, q: asyncio.Queue[dict[str, Any]]) -> None:
        lst = self._session_queues.get(session_id)
        if lst and q in lst:
            lst.remove(q)
            if not lst:
                self._session_queues.pop(session_id, None)

    def _capture_models(self, result: dict[str, Any]) -> None:
        models_block = result.get("models") or {}
        avail = models_block.get("availableModels") or []
        if avail:
            self._available_models = [
                {"id": m.get("modelId") or "", "label": m.get("name") or m.get("modelId") or ""}
                for m in avail
                if m.get("modelId")
            ]

    def get_cached_models(self) -> list[dict[str, Any]]:
        return list(self._available_models)

    async def ensure_session(self, cwd: str, conversation_id: Optional[str]) -> str:
        await self.ensure_started()
        if conversation_id:
            if conversation_id in self._loaded_sessions:
                return conversation_id
            resp = await self.rpc(
                "session/load",
                {"sessionId": conversation_id, "cwd": cwd, "mcpServers": []},
                timeout=45.0,
            )
            if "error" not in resp:
                res = resp.get("result") or {}
                self._capture_models(res)
                sid = res.get("sessionId") or conversation_id
                self._loaded_sessions.add(sid)
                return sid
            # If load failed (e.g. non-existent id), fall through to new session

        resp = await self.rpc(
            "session/new",
            {"cwd": cwd, "mcpServers": []},
            timeout=30.0,
        )
        if "error" in resp:
            raise AcpSessionError(f"session/new failed: {resp['error']}")
        res = resp.get("result") or {}
        self._capture_models(res)
        sid = res.get("sessionId")
        if not sid:
            raise AcpSessionError("session/new did not return sessionId")
        self._loaded_sessions.add(sid)
        return sid

    async def set_model(self, session_id: str, model_id: str) -> None:
        if not model_id:
            return
        if self._session_models.get(session_id) == model_id:
            return
        try:
            resp = await self.rpc(
                "session/set_model",
                {"sessionId": session_id, "modelId": model_id},
                timeout=15.0,
            )
            if "error" not in resp:
                self._session_models[session_id] = model_id
        except Exception:
            pass

    async def set_mode(self, session_id: str, mode: str) -> None:
        mode_map = {
            "plan": "plan",
            "auto": "auto",
            "accept-edits": "accept-edits",
            "bypass": "default",
        }
        target = mode_map.get(mode)
        if not target:
            return
        try:
            await self.rpc(
                "session/set_mode",
                {"sessionId": session_id, "modeId": target},
                timeout=10.0,
            )
        except Exception:
            pass

    async def cancel_session(self, session_id: str) -> bool:
        if not self.is_alive() or not session_id:
            return False
        try:
            await self.notify("session/cancel", {"sessionId": session_id})
            return True
        except Exception:
            return False
