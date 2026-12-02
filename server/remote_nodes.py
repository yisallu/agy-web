#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Remote PC Node Hub (Reverse WebSocket Bridge).
Allows local computers (e.g. Windows PC with C:\\, D:\\, E:\\ drives) to connect
outbound to the Linux AGY Web portal over WebSocket, enabling instant zero-upload
directory browsing, file inspection/editing, Git diff, and native `agy acp`
execution directly on the local machine from any browser or phone.
"""

from __future__ import annotations

import asyncio
import json
import os
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Optional

from fastapi import HTTPException, Request, WebSocket, WebSocketDisconnect

from .auth import check_password, get_configured_password


class NodeRpcError(RuntimeError):
    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


@dataclass
class ConnectedNode:
    node_id: str
    name: str
    os_name: str
    default_cwd: str
    drives: list[str]
    agy_version: str
    ws: WebSocket
    connected_at: float = field(default_factory=time.time)
    send_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    pending_rpcs: dict[str, asyncio.Future[dict[str, Any]]] = field(default_factory=dict)
    active_streams: dict[str, asyncio.Queue[Optional[str]]] = field(default_factory=dict)

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "id": self.node_id,
            "name": self.name,
            "os": self.os_name,
            "default_cwd": self.default_cwd,
            "drives": self.drives,
            "agy_version": self.agy_version,
            "connected_at": self.connected_at,
            "online": True,
        }

    async def send_json(self, payload: dict[str, Any]) -> None:
        async with self.send_lock:
            await self.ws.send_text(json.dumps(payload, ensure_ascii=False))

    def fail_all_pending(self, reason: str) -> None:
        for fut in list(self.pending_rpcs.values()):
            if not fut.done():
                fut.set_exception(NodeRpcError(reason, status_code=503))
        self.pending_rpcs.clear()

        err_sse = f"data: {json.dumps({'type': 'error', 'message': reason}, ensure_ascii=False)}\n\n"
        for q in list(self.active_streams.values()):
            q.put_nowait(err_sse)
            q.put_nowait(None)
        self.active_streams.clear()


class RemoteNodeHub:
    def __init__(self) -> None:
        self._nodes: dict[str, ConnectedNode] = {}

    def verify_node_token(self, token: str) -> bool:
        explicit = os.environ.get("AGY_WEB_NODE_TOKEN", "").strip()
        if explicit:
            return check_password(token.strip(), explicit)
        pw = get_configured_password()
        if not pw:
            return True
        return check_password(token.strip(), pw)

    def list_nodes(self) -> list[dict[str, Any]]:
        out = [n.to_public_dict() for n in self._nodes.values()]
        out.sort(key=lambda x: x["name"].lower())
        return out

    def get_node(self, node_id: str) -> ConnectedNode:
        node = self._nodes.get(node_id)
        if not node:
            raise HTTPException(
                status_code=503,
                detail=f"本地节点「{node_id}」当前未在线，请先在本地电脑启动 start-local-node.ps1",
            )
        return node

    async def call_rpc(
        self,
        node_id: str,
        method: str,
        params: Optional[dict[str, Any]] = None,
        timeout: float = 30.0,
    ) -> Any:
        node = self.get_node(node_id)
        req_id = uuid.uuid4().hex
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        node.pending_rpcs[req_id] = fut
        try:
            await node.send_json(
                {
                    "type": "rpc",
                    "req_id": req_id,
                    "method": method,
                    "params": params or {},
                }
            )
            resp = await asyncio.wait_for(fut, timeout=timeout)
        except asyncio.TimeoutError:
            raise HTTPException(status_code=504, detail=f"本地节点响应超时 ({method})")
        except NodeRpcError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc))
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"与本地节点通信失败: {exc}")
        finally:
            node.pending_rpcs.pop(req_id, None)

        if not resp.get("ok"):
            status_code = int(resp.get("status_code") or 400)
            raise HTTPException(status_code=status_code, detail=str(resp.get("error") or "本地节点执行失败"))
        return resp.get("data")

    async def _relay_node_stream(
        self,
        node: ConnectedNode,
        request: Request,
        start_payload: dict[str, Any],
    ) -> AsyncIterator[str]:
        stream_id = uuid.uuid4().hex
        q: asyncio.Queue[Optional[str]] = asyncio.Queue()
        node.active_streams[stream_id] = q
        try:
            await node.send_json({**start_payload, "stream_id": stream_id})
            while True:
                try:
                    chunk = await asyncio.wait_for(q.get(), timeout=2.0)
                except asyncio.TimeoutError:
                    if await request.is_disconnected():
                        # Only detach this browser subscriber; NEVER cancel the remote background run!
                        try:
                            await node.send_json({"type": "stream_detach", "stream_id": stream_id})
                        except Exception:
                            pass
                        break
                    yield ": ping\n\n"
                    continue
                if chunk is None:
                    break
                yield chunk
        except (asyncio.CancelledError, GeneratorExit):
            try:
                await node.send_json({"type": "stream_detach", "stream_id": stream_id})
            except Exception:
                pass
            return
        finally:
            node.active_streams.pop(stream_id, None)

    async def stream_chat(
        self,
        node_id: str,
        request: Request,
        params: dict[str, Any],
    ) -> AsyncIterator[str]:
        node = self.get_node(node_id)
        async for chunk in self._relay_node_stream(
            node,
            request,
            {"type": "stream_start", "params": params},
        ):
            yield chunk

    async def attach_chat(
        self,
        node_id: str,
        request: Request,
        conv_id: str,
    ) -> AsyncIterator[str]:
        node = self.get_node(node_id)
        async for chunk in self._relay_node_stream(
            node,
            request,
            {"type": "stream_attach", "conv_id": conv_id},
        ):
            yield chunk

    async def handle_ws(self, ws: WebSocket) -> None:
        # Authenticate via Authorization header or query token
        auth_header = ws.headers.get("authorization", "")
        token = ""
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
        if not token:
            token = (ws.query_params.get("token") or "").strip()

        if not self.verify_node_token(token):
            await ws.close(code=4401, reason="Unauthorized")
            return

        await ws.accept()
        node: Optional[ConnectedNode] = None
        try:
            raw_hello = await asyncio.wait_for(ws.receive_text(), timeout=15.0)
            hello = json.loads(raw_hello)
            if hello.get("type") != "hello":
                await ws.close(code=4400, reason="Expected hello")
                return

            node_id = str(hello.get("node_id") or hello.get("name") or "local-pc").strip()[:64]
            if not node_id:
                node_id = "local-pc"

            # Replace previous stale socket for the same node_id cleanly
            old = self._nodes.get(node_id)
            if old and old.ws is not ws:
                old.fail_all_pending("本地节点重新连接")
                try:
                    await old.ws.close(code=4000, reason="Replaced by newer connection")
                except Exception:
                    pass

            node = ConnectedNode(
                node_id=node_id,
                name=str(hello.get("name") or node_id),
                os_name=str(hello.get("os") or "Windows"),
                default_cwd=str(hello.get("default_cwd") or ""),
                drives=[str(d) for d in (hello.get("drives") or [])],
                agy_version=str(hello.get("agy_version") or ""),
                ws=ws,
            )
            self._nodes[node_id] = node
            await node.send_json({"type": "welcome", "node_id": node_id})

            while True:
                raw = await ws.receive_text()
                msg = json.loads(raw)
                mtype = msg.get("type")

                if mtype == "ping":
                    await node.send_json({"type": "pong", "ts": time.time()})
                elif mtype == "rpc_res":
                    req_id = str(msg.get("req_id") or "")
                    fut = node.pending_rpcs.get(req_id)
                    if fut and not fut.done():
                        fut.set_result(msg)
                elif mtype == "stream_chunk":
                    sid = str(msg.get("stream_id") or "")
                    q = node.active_streams.get(sid)
                    if q is not None:
                        q.put_nowait(str(msg.get("chunk") or ""))
                elif mtype == "stream_end":
                    sid = str(msg.get("stream_id") or "")
                    q = node.active_streams.get(sid)
                    if q is not None:
                        q.put_nowait(None)
                elif mtype == "meta_update":
                    if "drives" in msg:
                        node.drives = [str(d) for d in (msg.get("drives") or [])]
                    if "agy_version" in msg:
                        node.agy_version = str(msg.get("agy_version") or node.agy_version)
        except WebSocketDisconnect:
            pass
        except Exception:
            pass
        finally:
            if node and self._nodes.get(node.node_id) is node:
                del self._nodes[node.node_id]
                node.fail_all_pending(f"本地节点「{node.name}」连接已断开")


node_hub = RemoteNodeHub()
