#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Workspace file explorer, code viewer/editor, fuzzy file index (@ mentions),
file upload, directory picker, and Git status/diff inspector.
"""

from __future__ import annotations

import mimetypes
import os
import subprocess
from pathlib import Path
from typing import Any, Optional

IGNORE_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".next",
    ".venv",
    "venv",
    "dist",
    "build",
    ".cache",
    ".pytest_cache",
    ".mypy_cache",
    ".turbo",
    "target",
}

MAX_READ_BYTES = 512 * 1024  # 512 KB text viewer limit
DRIVES_SENTINEL = "__DRIVES__"


def list_windows_drives() -> list[dict[str, Any]]:
    """Fast listing of mounted Windows drive letters (C:\\, D:\\, etc.)."""
    if os.name != "nt":
        return []
    drives: list[dict[str, Any]] = []
    try:
        import ctypes

        bitmask = ctypes.windll.kernel32.GetLogicalDrives()
        for i in range(26):
            if not (bitmask & (1 << i)):
                continue
            letter = chr(ord("A") + i)
            root = f"{letter}:\\"
            if not os.path.exists(root):
                continue
            drives.append(
                {
                    "name": f"{letter}:\\",
                    "path": root,
                    "is_dir": True,
                    "size": 0,
                    "mtime": 0,
                    "ext": "",
                }
            )
    except Exception:
        for letter in "CDEFGHIJKLMNOPQRSTUVWXYZ":
            root = f"{letter}:\\"
            if os.path.exists(root):
                drives.append(
                    {
                        "name": root,
                        "path": root,
                        "is_dir": True,
                        "size": 0,
                        "mtime": 0,
                        "ext": "",
                    }
                )
    return drives


def get_default_cwd() -> str:
    env_cwd = os.environ.get("AGY_WEB_DEFAULT_CWD")
    if env_cwd and Path(env_cwd).exists():
        return str(Path(env_cwd).resolve())
    if os.name == "nt":
        return str(Path.cwd().resolve())
    for candidate in ("/root", "/opt", os.path.expanduser("~")):
        if Path(candidate).exists():
            return candidate
    return str(Path.cwd().resolve())


def resolve_safe_path(root: str, rel_or_abs: str = "") -> Path:
    base = Path(root or get_default_cwd()).resolve()
    if not rel_or_abs:
        return base
    p = Path(rel_or_abs)
    if p.is_absolute():
        return p.resolve()
    return (base / rel_or_abs).resolve()


def list_directory(path_str: str, show_hidden: bool = False) -> dict[str, Any]:
    raw = (path_str or "").strip()
    if os.name == "nt":
        if raw == DRIVES_SENTINEL:
            return {
                "path": DRIVES_SENTINEL,
                "name": "我的电脑",
                "parent": None,
                "is_drives": True,
                "entries": list_windows_drives(),
            }
        # Normalize bare drive letter "D:" -> "D:\\" so Path doesn't resolve to CWD on D:
        if len(raw) == 2 and raw[1] == ":" and raw[0].isalpha():
            raw = f"{raw}\\"

    target = Path(raw or get_default_cwd()).expanduser().resolve()
    if not target.exists() or not target.is_dir():
        raise FileNotFoundError(f"目录不存在: {target}")

    entries: list[dict[str, Any]] = []
    try:
        for child in target.iterdir():
            name = child.name
            if not show_hidden and name.startswith(".") and name not in (".env", ".gitignore", ".agents"):
                continue
            try:
                is_dir = child.is_dir()
                stat = child.stat()
                entries.append(
                    {
                        "name": name,
                        "path": str(child),
                        "is_dir": is_dir,
                        "size": 0 if is_dir else stat.st_size,
                        "mtime": stat.st_mtime,
                        "ext": "" if is_dir else child.suffix.lower(),
                    }
                )
            except OSError:
                continue
    except PermissionError as exc:
        raise PermissionError(f"无权限访问目录: {target}") from exc

    entries.sort(key=lambda e: (0 if e["is_dir"] else 1, e["name"].lower()))
    if target.parent != target:
        parent: Optional[str] = str(target.parent)
    elif os.name == "nt":
        parent = DRIVES_SENTINEL
    else:
        parent = None
    return {
        "path": str(target),
        "name": target.name or str(target),
        "parent": parent,
        "entries": entries,
    }


def search_workspace_files(cwd: str, query: str = "", limit: int = 40) -> list[dict[str, Any]]:
    """Fast file index for `@` path autocomplete in Composer."""
    root = Path(cwd or get_default_cwd()).expanduser().resolve()
    if not root.exists() or not root.is_dir():
        return []

    q = (query or "").strip().lower()
    results: list[dict[str, Any]] = []
    scanned = 0
    max_scan = 4000

    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in IGNORE_DIRS and not d.startswith(".git")]
        rel_dir = Path(dirpath).relative_to(root)
        for fname in filenames:
            scanned += 1
            if scanned > max_scan:
                break
            rel_path = (rel_dir / fname).as_posix() if str(rel_dir) != "." else fname
            if not q or q in rel_path.lower():
                results.append(
                    {
                        "name": fname,
                        "rel_path": rel_path,
                        "abs_path": str(Path(dirpath) / fname),
                        "ext": Path(fname).suffix.lower(),
                    }
                )
                if len(results) >= limit:
                    return results
        if scanned > max_scan:
            break
    return results


def read_file_content(path_str: str) -> dict[str, Any]:
    target = Path(path_str).expanduser().resolve()
    if not target.exists() or not target.is_file():
        raise FileNotFoundError(f"文件不存在: {target}")

    stat = target.stat()
    mime, _ = mimetypes.guess_type(str(target))
    mime = mime or "application/octet-stream"
    ext = target.suffix.lower()

    is_image = mime.startswith("image/") or ext in {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".ico"}
    if is_image:
        return {
            "path": str(target),
            "name": target.name,
            "size": stat.st_size,
            "mtime": stat.st_mtime,
            "ext": ext,
            "mime": mime,
            "kind": "image",
            "content": None,
            "truncated": False,
        }

    raw = target.read_bytes()
    # Detect binary
    sample = raw[:4096]
    if b"\x00" in sample:
        return {
            "path": str(target),
            "name": target.name,
            "size": stat.st_size,
            "mtime": stat.st_mtime,
            "ext": ext,
            "mime": mime,
            "kind": "binary",
            "content": None,
            "truncated": False,
        }

    truncated = len(raw) > MAX_READ_BYTES
    text = raw[:MAX_READ_BYTES].decode("utf-8", errors="replace")
    return {
        "path": str(target),
        "name": target.name,
        "size": stat.st_size,
        "mtime": stat.st_mtime,
        "ext": ext,
        "mime": mime,
        "kind": "markdown" if ext in {".md", ".markdown"} else "text",
        "content": text,
        "truncated": truncated,
    }


def write_file_content(path_str: str, content: str) -> dict[str, Any]:
    target = Path(path_str).expanduser().resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    stat = target.stat()
    return {"path": str(target), "size": stat.st_size, "mtime": stat.st_mtime}


def _run_git(cwd: str, args: list[str], timeout: float = 6.0) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(
            ["git", *args],
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
        return proc.returncode, proc.stdout, proc.stderr
    except Exception as exc:
        return 1, "", str(exc)


def get_git_status(cwd: str) -> dict[str, Any]:
    root_path = Path(cwd or get_default_cwd()).expanduser().resolve()
    if not root_path.exists():
        return {"is_repo": False}

    rc, top, _ = _run_git(str(root_path), ["rev-parse", "--show-toplevel"])
    if rc != 0:
        return {"is_repo": False}

    repo_root = top.strip()
    _, branch_out, _ = _run_git(repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])
    branch = branch_out.strip() or "HEAD"

    _, status_out, _ = _run_git(repo_root, ["status", "--porcelain=v1", "-uall"])
    files: list[dict[str, Any]] = []
    for line in status_out.splitlines():
        if len(line) < 4:
            continue
        xy = line[:2]
        file_path = line[3:].strip()
        if " -> " in file_path:
            file_path = file_path.split(" -> ", 1)[1]
        staged = xy[0] not in (" ", "?")
        unstaged = xy[1] not in (" ",)
        status_label = xy.strip() or "?"
        files.append(
            {
                "path": file_path,
                "abs_path": str(Path(repo_root) / file_path),
                "xy": xy,
                "status": status_label,
                "staged": staged,
                "unstaged": unstaged,
                "untracked": xy == "??",
            }
        )

    _, log_out, _ = _run_git(repo_root, ["log", "-n", "6", "--pretty=format:%h\t%s\t%cr"])
    recent_commits = []
    for line in log_out.splitlines():
        parts = line.split("\t")
        if len(parts) == 3:
            recent_commits.append({"hash": parts[0], "subject": parts[1], "time": parts[2]})

    return {
        "is_repo": True,
        "repo_root": repo_root,
        "branch": branch,
        "files": files,
        "dirty": len(files) > 0,
        "recent_commits": recent_commits,
    }


def get_git_diff(cwd: str, file_path: str = "", staged: bool = False) -> dict[str, Any]:
    root_path = Path(cwd or get_default_cwd()).expanduser().resolve()
    rc, top, _ = _run_git(str(root_path), ["rev-parse", "--show-toplevel"])
    if rc != 0:
        return {"diff": "", "file": file_path}
    repo_root = top.strip()

    args = ["diff", "--no-color"]
    if staged:
        args.append("--cached")
    if file_path:
        args.extend(["--", file_path])
    _, out, _ = _run_git(repo_root, args, timeout=10.0)

    # If empty and file_path is untracked, build a pseudo-diff
    if not out.strip() and file_path:
        target = Path(repo_root) / file_path
        if target.exists() and target.is_file() and target.stat().st_size < MAX_READ_BYTES:
            try:
                lines = target.read_text(encoding="utf-8", errors="replace").splitlines()
                header = f"--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1,{len(lines)} @@\n"
                body = "\n".join(f"+{ln}" for ln in lines[:400])
                out = header + body
            except Exception:
                pass

    return {"diff": out, "file": file_path, "repo_root": repo_root}
