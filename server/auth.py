#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Built-in HMAC Cookie Authentication Gate for AGY Web.
Activated automatically when AGY_WEB_PASSWORD or AGY_WEB_PASSWORD_FILE is configured.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import time
from pathlib import Path
from typing import Optional
from urllib.parse import quote

from fastapi import Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse

COOKIE_NAME = "agy_auth"
COOKIE_MAX_AGE = 400 * 24 * 60 * 60  # 400 days

_DATA_DIR = Path(os.environ.get("AGY_WEB_DATA_DIR", str(Path.home() / ".agy-web")))
_DATA_DIR.mkdir(parents=True, exist_ok=True)
_SECRET_FILE = Path(os.environ.get("AGY_WEB_SECRET_FILE", str(_DATA_DIR / "auth_secret")))


def _get_secret() -> bytes:
    env_sec = os.environ.get("AGY_WEB_AUTH_SECRET", "").strip()
    if env_sec:
        return env_sec.encode("utf-8")
    if _SECRET_FILE.exists():
        raw = _SECRET_FILE.read_text(encoding="utf-8").strip()
        if raw:
            return raw.encode("utf-8")
    generated = secrets.token_hex(32)
    try:
        _SECRET_FILE.write_text(generated, encoding="utf-8")
        if os.name != "nt":
            os.chmod(_SECRET_FILE, 0o600)
    except Exception:
        pass
    return generated.encode("utf-8")


def get_configured_password() -> Optional[str]:
    env_pw = os.environ.get("AGY_WEB_PASSWORD", "").strip()
    if env_pw:
        return env_pw
    pw_file_str = os.environ.get("AGY_WEB_PASSWORD_FILE", "").strip()
    if pw_file_str:
        p = Path(pw_file_str)
        if p.exists():
            val = p.read_text(encoding="utf-8").strip()
            if val:
                return val
    return None


def make_cookie_token(password: str) -> str:
    issued = str(int(time.time()))
    secret = _get_secret()
    # Bind token to password hash so changing password immediately invalidates old cookies
    pw_hash = hashlib.sha256(password.encode("utf-8")).hexdigest()[:16]
    payload = f"{issued}.{pw_hash}"
    sig = hmac.new(secret, payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def verify_cookie_token(token: str, password: str) -> bool:
    if not token:
        return False
    parts = token.split(".")
    if len(parts) != 3:
        return False
    issued_s, pw_hash, sig = parts
    try:
        issued = int(issued_s)
    except ValueError:
        return False
    now = int(time.time())
    if issued > now + 60 or (now - issued) > COOKIE_MAX_AGE:
        return False
    expected_pw_hash = hashlib.sha256(password.encode("utf-8")).hexdigest()[:16]
    if not hmac.compare_digest(pw_hash, expected_pw_hash):
        return False
    payload = f"{issued_s}.{pw_hash}"
    expected_sig = hmac.new(_get_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(sig, expected_sig)


def check_password(candidate: str, configured: str) -> bool:
    return hmac.compare_digest(candidate.encode("utf-8"), configured.encode("utf-8"))


def is_authenticated(request: Request) -> bool:
    pw = get_configured_password()
    if not pw:
        return True
    token = request.cookies.get(COOKIE_NAME, "")
    return verify_cookie_token(token, pw)


def render_login_page(next_url: str = "/", error: str = "") -> str:
    safe_next = next_url if (next_url.startswith("/") and not next_url.startswith("//")) else "/"
    err_html = (
        f'<div class="err">{error}</div>'
        if error
        else ""
    )
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>登录 · AGY Web 工作台</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%236366f1'/%3E%3Cstop offset='100%25' stop-color='%2338bdf8'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='64' height='64' rx='16' fill='%230b0e17'/%3E%3Cpath d='M32 12L50 48H39.5L32 32.5L24.5 48H14L32 12Z' fill='url(%23g)'/%3E%3Ccircle cx='32' cy='46' r='4.5' fill='%2338bdf8'/%3E%3C/svg%3E" />
  <style>
    :root {{ color-scheme: dark; }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background:
        radial-gradient(620px 420px at 22% 18%, rgba(99, 102, 241, 0.16), transparent 68%),
        radial-gradient(580px 440px at 80% 82%, rgba(56, 189, 248, 0.14), transparent 70%),
        #0b0e14;
      color: #f5f5f7;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei UI", sans-serif;
      font-optical-sizing: auto;
      font-kerning: normal;
      font-synthesis-weight: none;
      font-feature-settings: "cv02", "cv03", "cv04", "cv11", "ss01", "kern";
      letter-spacing: -0.011em;
      text-rendering: optimizeLegibility;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
      padding: 20px;
    }}
    input, button {{
      font-family: inherit;
      font-feature-settings: inherit;
      letter-spacing: inherit;
      -webkit-font-smoothing: antialiased;
    }}
    .card {{
      width: 100%;
      max-width: 390px;
      padding: 32px 28px 28px;
      border-radius: 22px;
      background: rgba(19, 23, 34, 0.84);
      border: 1px solid rgba(255, 255, 255, 0.09);
      backdrop-filter: blur(22px);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.52);
    }}
    .logo-wrap {{
      display: flex;
      justify-content: center;
      margin-bottom: 18px;
    }}
    .logo {{
      width: 52px;
      height: 52px;
      border-radius: 16px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: linear-gradient(135deg, #6366f1, #38bdf8);
      box-shadow: 0 10px 28px rgba(99, 102, 241, 0.34);
    }}
    h1 {{
      margin: 0 0 6px;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", "PingFang SC", "Noto Sans SC", sans-serif;
      font-size: 21px;
      font-weight: 600;
      text-align: center;
      letter-spacing: -0.028em;
      background: linear-gradient(180deg, #ffffff 20%, rgba(235, 240, 255, 0.8) 100%);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
    }}
    .sub {{
      margin: 0 0 24px;
      font-size: 13px;
      color: #9da6b8;
      text-align: center;
      line-height: 1.5;
    }}
    label {{
      display: block;
      font-size: 12px;
      color: #9da6b8;
      margin-bottom: 8px;
      font-weight: 500;
    }}
    input[type="password"] {{
      width: 100%;
      padding: 12px 14px;
      border-radius: 13px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(11, 14, 20, 0.78);
      color: #f5f5f7;
      font-size: 14px;
      outline: none;
      transition: border-color 0.15s, box-shadow 0.15s;
    }}
    input[type="password"]:focus {{
      border-color: rgba(99, 102, 241, 0.65);
      box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.22);
    }}
    button {{
      margin-top: 16px;
      width: 100%;
      padding: 12px 16px;
      border: none;
      border-radius: 13px;
      font-size: 14px;
      font-weight: 600;
      color: #fff;
      cursor: pointer;
      background: linear-gradient(135deg, #6366f1, #38bdf8);
      box-shadow: 0 8px 24px rgba(99, 102, 241, 0.32);
      transition: transform 0.12s, opacity 0.15s;
    }}
    button:hover {{ opacity: 0.94; }}
    button:active {{ transform: scale(0.985); }}
    .err {{
      margin-bottom: 14px;
      padding: 10px 12px;
      border-radius: 11px;
      font-size: 12.5px;
      color: #fca5a5;
      background: rgba(248, 113, 113, 0.12);
      border: 1px solid rgba(248, 113, 113, 0.32);
    }}
    .foot {{
      margin-top: 18px;
      text-align: center;
      font-size: 11.5px;
      color: #68738a;
    }}
  </style>
</head>
<body>
  <form class="card" method="POST" action="/login">
    <div class="logo-wrap">
      <div class="logo">
        <svg viewBox="0 0 24 24" width="28" height="28" fill="white">
          <path d="M12 3L20.5 19.5H15.6L12 12.2L8.4 19.5H3.5L12 3Z" />
          <circle cx="12" cy="18.6" r="1.9" />
        </svg>
      </div>
    </div>
    <h1>AGY Web 工作台</h1>
    <p class="sub">输入访问密码以进入 Antigravity 原生开发工作台</p>
    {err_html}
    <input type="hidden" name="next" value="{safe_next}" />
    <label for="pw">访问密码</label>
    <input id="pw" name="password" type="password" autocomplete="current-password" placeholder="请输入密码…" required autofocus />
    <button type="submit">进入工作台</button>
    <div class="foot">登录态有效期 400 天 · HttpOnly 安全 Cookie</div>
  </form>
</body>
</html>"""


def unauthorized_response(request: Request) -> JSONResponse | RedirectResponse:
    path = request.url.path
    if path.startswith("/api/"):
        return JSONResponse({"detail": "Authentication required"}, status_code=401)
    nxt = path + (f"?{request.url.query}" if request.url.query else "")
    return RedirectResponse(url=f"/login?next={quote(nxt, safe='/?=&')}", status_code=302)
