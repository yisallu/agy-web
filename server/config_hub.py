#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Antigravity native ecosystem manager:
- agy-switch Google account switcher (kr server & custom paths)
- Skills & Slash commands discovery (~/.gemini/config/skills + workspace .agents/skills)
- CLI settings.json inspection
"""

from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path
from typing import Any

HOME_DIR = Path(os.path.expanduser("~"))
AGY_CLI_DIR = Path(os.environ.get("AGY_CLI_DIR", str(HOME_DIR / ".gemini" / "antigravity-cli")))
AGY_ACCOUNTS_DIR = Path(os.environ.get("AGY_ACCOUNTS_DIR", "/root/.agy-accounts"))
AGY_SWITCH_BIN = os.environ.get("AGY_SWITCH_BIN", "/usr/local/bin/agy-switch")
GLOBAL_SKILLS_DIR = HOME_DIR / ".gemini" / "config" / "skills"

BUILTIN_SLASH_COMMANDS = [
    {"name": "/plan", "description": "先制定详细分步执行计划再动手", "kind": "builtin"},
    {"name": "/boost", "description": "启动多视角深度思考与严谨验证模式", "kind": "builtin"},
    {"name": "/goal", "description": "长程自主攻坚模式，持续验证直到目标彻底达成", "kind": "builtin"},
    {"name": "/compact", "description": "压缩总结当前上下文，释放窗口空间", "kind": "builtin"},
    {"name": "/grill-me", "description": "通过交互式追问对齐需求与设计决策", "kind": "builtin"},
    {"name": "/learn", "description": "将本次纠偏或经验沉淀为持久化规则或技能", "kind": "builtin"},
    {"name": "/browser", "description": "调度浏览器子代理执行网页交互与 UI 实机验收", "kind": "builtin"},
    {"name": "/teamwork", "description": "启用多 Agent 协作模式并行处理大型工程", "kind": "builtin"},
    {"name": "/context", "description": "查看当前会话的上下文 Token 分布状态", "kind": "builtin"},
]


def get_accounts() -> dict[str, Any]:
    """Read agy-switch account pool if installed on the host."""
    idx_file = AGY_ACCOUNTS_DIR / "index.json"
    if not idx_file.exists():
        return {"available": False, "current_id": None, "current_email": None, "accounts": []}

    try:
        idx = json.loads(idx_file.read_text(encoding="utf-8"))
        # Determine live active account via agy-switch current or live token
        current_id = idx.get("current") or idx.get("current_id") or ""
        current_email = ""
        if Path(AGY_SWITCH_BIN).exists():
            try:
                res = subprocess.run(
                    [AGY_SWITCH_BIN, "current"],
                    capture_output=True,
                    text=True,
                    timeout=5,
                )
                if res.returncode == 0:
                    out = res.stdout.strip()
                    m = re.search(r"[\w.+-]+@[\w.-]+", out)
                    if m:
                        current_email = m.group(0)
            except Exception:
                pass

        raw_accounts = idx.get("accounts") if isinstance(idx, dict) else idx
        if not isinstance(raw_accounts, list):
            raw_accounts = []

        accounts = []
        for i, item in enumerate(raw_accounts, start=1):
            aid = item.get("id") or ""
            email = item.get("email") or ""
            plan = item.get("plan") or item.get("tier") or ""
            status = item.get("status") or "ok"
            # Read full per-account record for richer fields if missing
            rec_file = AGY_ACCOUNTS_DIR / f"{aid}.json"
            if rec_file.exists():
                try:
                    rec = json.loads(rec_file.read_text(encoding="utf-8"))
                    email = email or rec.get("email") or ""
                    plan = plan or rec.get("plan") or rec.get("subscription_tier") or ""
                    status = rec.get("status") or status
                except Exception:
                    pass
            is_active = bool(
                (current_email and email.lower() == current_email.lower())
                or (current_id and aid == current_id)
            )
            if is_active:
                current_id = aid
                current_email = email
            accounts.append(
                {
                    "index": i,
                    "id": aid,
                    "email": email,
                    "plan": plan,
                    "status": status,
                    "active": is_active,
                }
            )
        return {
            "available": True,
            "current_id": current_id,
            "current_email": current_email,
            "accounts": accounts,
        }
    except Exception as exc:
        return {"available": False, "error": str(exc), "accounts": []}


def switch_account(target: str) -> dict[str, Any]:
    if not Path(AGY_SWITCH_BIN).exists():
        return {"ok": False, "error": "当前主机未安装 agy-switch"}
    try:
        res = subprocess.run(
            [AGY_SWITCH_BIN, "use", str(target)],
            capture_output=True,
            text=True,
            timeout=15,
        )
        if res.returncode != 0:
            return {"ok": False, "error": (res.stderr or res.stdout or "切换失败").strip()}
        info = get_accounts()
        return {"ok": True, "output": res.stdout.strip(), **info}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def _parse_skill_frontmatter(skill_md: Path) -> tuple[str, str]:
    name = skill_md.parent.name
    desc = ""
    try:
        text = skill_md.read_text(encoding="utf-8", errors="replace")[:2048]
        m = re.match(r"^---\s*\n([\s\S]*?)\n---", text)
        if m:
            fm = m.group(1)
            nm = re.search(r"^name:\s*(.+)$", fm, re.MULTILINE)
            dm = re.search(r"^description:\s*(.+)$", fm, re.MULTILINE)
            if nm:
                name = nm.group(1).strip().strip("\"'")
            if dm:
                desc = dm.group(1).strip().strip("\"'")
    except Exception:
        pass
    return name, desc


def list_skills(cwd: str = "") -> list[dict[str, Any]]:
    skills: list[dict[str, Any]] = []
    seen: set[str] = set()

    roots: list[tuple[str, Path]] = [("global", GLOBAL_SKILLS_DIR)]
    if cwd:
        roots.append(("workspace", Path(cwd) / ".agents" / "skills"))

    for scope, base in roots:
        if not base.exists() or not base.is_dir():
            continue
        try:
            for child in sorted(base.iterdir()):
                md = child / "SKILL.md"
                if md.exists():
                    name, desc = _parse_skill_frontmatter(md)
                    if name in seen:
                        continue
                    seen.add(name)
                    skills.append(
                        {
                            "name": name,
                            "command": f"/{name}",
                            "description": desc,
                            "scope": scope,
                            "path": str(md),
                        }
                    )
        except Exception:
            continue
    return skills


def list_slash_commands(cwd: str = "") -> list[dict[str, Any]]:
    cmds = list(BUILTIN_SLASH_COMMANDS)
    for sk in list_skills(cwd):
        cmds.append(
            {
                "name": sk["command"],
                "description": sk["description"] or f"自定义技能 ({sk['scope']})",
                "kind": "skill",
                "scope": sk["scope"],
            }
        )
    return cmds


def read_cli_settings() -> dict[str, Any]:
    path = AGY_CLI_DIR / "settings.json"
    if not path.exists():
        return {"path": str(path), "exists": False, "settings": {}}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return {"path": str(path), "exists": True, "settings": data}
    except Exception as exc:
        return {"path": str(path), "exists": True, "error": str(exc), "settings": {}}
