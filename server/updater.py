#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Periodic & on-demand Antigravity CLI (`agy`) updater with persistent status log.
Can be imported by FastAPI or invoked directly by systemd timer:
  python -m server.updater --auto
"""

from __future__ import annotations

import argparse
import asyncio
import datetime as dt
import json
import os
import subprocess
import urllib.request
from pathlib import Path
from typing import Any

from .agy_runner import AGY_BIN, _build_env, invalidate_all_caches

HOME_DIR = Path(os.path.expanduser("~"))
STATUS_FILE = Path(
    os.environ.get(
        "AGY_UPDATE_STATUS_FILE",
        str(Path(os.environ.get("AGY_WEB_DATA_DIR", str(HOME_DIR / ".agy-web"))) / "update_status.json"),
    )
)
STATUS_FILE.parent.mkdir(parents=True, exist_ok=True)


def _now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).astimezone().isoformat(timespec="seconds")


def load_update_status() -> dict[str, Any]:
    if not STATUS_FILE.exists():
        return {
            "current_version": "",
            "last_checked_at": "",
            "last_updated_at": "",
            "last_from_version": "",
            "last_to_version": "",
            "last_ok": True,
            "last_output": "",
            "schedule": "每 6 小时自动检测并更新 (systemd timer)",
            "history": [],
        }
    try:
        data = json.loads(STATUS_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            data.setdefault("history", [])
            data.setdefault("schedule", "每 6 小时自动检测并更新 (systemd timer)")
            return data
    except Exception:
        pass
    return {"history": [], "schedule": "每 6 小时自动检测并更新 (systemd timer)"}


def save_update_status(data: dict[str, Any]) -> None:
    STATUS_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATUS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, STATUS_FILE)


def _sync_get_version() -> str:
    try:
        res = subprocess.run(
            [AGY_BIN, "--version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            env=_build_env(),
        )
        if res.returncode == 0 and res.stdout.strip():
            return res.stdout.strip().splitlines()[-1].strip()
    except Exception:
        pass
    return "unknown"


def run_update_sync(trigger: str = "manual") -> dict[str, Any]:
    status = load_update_status()
    old_ver = _sync_get_version()
    now = _now_iso()

    try:
        res = subprocess.run(
            [AGY_BIN, "update"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
            env=_build_env(),
        )
        output = (res.stdout or "") + ("\n" + res.stderr if res.stderr else "")
        output = output.strip()
        ok = res.returncode == 0
    except Exception as exc:
        output = f"执行 agy update 失败: {exc}"
        ok = False

    new_ver = _sync_get_version()
    upgraded = bool(ok and old_ver != "unknown" and new_ver != "unknown" and new_ver != old_ver)

    status["current_version"] = new_ver if new_ver != "unknown" else old_ver
    status["last_checked_at"] = now
    status["last_ok"] = ok
    status["last_output"] = output[:1200]
    if upgraded:
        status["last_updated_at"] = now
        status["last_from_version"] = old_ver
        status["last_to_version"] = new_ver

    entry = {
        "time": now,
        "trigger": trigger,
        "ok": ok,
        "upgraded": upgraded,
        "from_version": old_ver,
        "to_version": new_ver,
        "output": output[:400],
    }
    history: list[dict[str, Any]] = list(status.get("history", []))
    # Always keep upgrades; avoid spamming identical no-op checks beyond 20 entries
    history.insert(0, entry)
    status["history"] = history[:25]

    save_update_status(status)
    invalidate_all_caches()
    return {
        "ok": ok,
        "upgraded": upgraded,
        "from_version": old_ver,
        "to_version": new_ver,
        "output": output,
        "status": status,
    }


async def run_update_async(trigger: str = "manual") -> dict[str, Any]:
    return await asyncio.to_thread(run_update_sync, trigger)


def _notify_local_server_refresh() -> None:
    try:
        req = urllib.request.Request(
            "http://127.0.0.1:30165/api/update/refresh-cache",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        urllib.request.urlopen(req, timeout=5).read()
    except Exception:
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description="AGY CLI updater")
    parser.add_argument("--auto", action="store_true", help="Mark trigger as scheduled auto update")
    args = parser.parse_args()
    res = run_update_sync(trigger="timer" if args.auto else "cli")
    _notify_local_server_refresh()
    print(
        json.dumps(
            {
                "ok": res["ok"],
                "upgraded": res["upgraded"],
                "from": res["from_version"],
                "to": res["to_version"],
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
