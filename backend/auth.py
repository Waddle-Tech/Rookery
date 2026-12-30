from __future__ import annotations

import base64
import hashlib
import logging
import secrets
import threading
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, HTTPException, Request, status

from config import APP_URL, COOKIE_MAX_AGE, COOKIE_NAME, JWT_SECRET

logger = logging.getLogger("rookery.auth")

_ph = PasswordHasher()
_argon_sem = threading.Semaphore(4)
_login_attempts: dict[str, list[float]] = defaultdict(list)
_login_lock = threading.Lock()
_LOGIN_WINDOW_SEC = 60.0
_LOGIN_MAX_ATTEMPTS = 10


def hash_password(password: str) -> str:
    return _ph.hash(password)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def verify_password(password_hash: str, password: str) -> bool:
    with _argon_sem:
        try:
            return _ph.verify(password_hash, password)
        except VerifyMismatchError:
            return False
        except Exception:
            return False


def check_login_rate_limit(client_ip: str) -> None:
    now = time.monotonic()
    with _login_lock:
        recent = [t for t in _login_attempts.get(client_ip, []) if now - t < _LOGIN_WINDOW_SEC]
        if len(recent) >= _LOGIN_MAX_ATTEMPTS:
            _login_attempts[client_ip] = recent
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many login attempts. Try again in a minute.",
            )
        recent.append(now)
        _login_attempts[client_ip] = recent


def create_session_token(user_id: int, username: str, role: str, token_version: int = 1) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "username": username,
        "role": role,
        "tv": token_version,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=COOKIE_MAX_AGE)).timestamp()),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def decode_session_token(token: str) -> dict[str, Any] | None:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None


def generate_source_token() -> tuple[str, str, str]:
    raw = f"wta_{secrets.token_urlsafe(32)}"
    return raw, hash_token(raw), raw[:10]


def verify_origin(request: Request) -> None:
    """Block cross-origin cookie-authenticated mutations from sibling subdomains."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    origin = request.headers.get("origin", "").strip()
    if not origin:
        return
    parsed_origin = urlparse(origin)
    origin_host = (parsed_origin.netloc or "").lower()
    allowed_hosts = {urlparse(APP_URL).netloc.lower()}
    req_host = (request.headers.get("host") or "").lower()
    if req_host:
        allowed_hosts.add(req_host)
    if origin_host and origin_host not in allowed_hosts:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cross-origin request blocked")


def get_current_user(request: Request) -> dict[str, Any]:
    from db import db_conn, serialize_user

    used_cookie = False
    token = request.cookies.get(COOKIE_NAME)
    if token:
        used_cookie = True
    else:
        auth_header = request.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            token = auth_header[7:].strip()
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")

    if used_cookie:
        verify_origin(request)

    payload = decode_session_token(token)
    if not payload or "sub" not in payload:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid session")

    with db_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (int(payload["sub"]),)).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
        if int(payload.get("tv", 1)) != int(row["token_version"]):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired")
        return serialize_user(row)


def require_admin(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if user.get("role") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required")
    return user


def authenticate_source(request: Request, token_override: str | None = None) -> dict[str, Any]:
    from db import db_conn, utc_now_iso

    raw_token = (token_override or "").strip()
    if not raw_token:
        auth_header = request.headers.get("Authorization", "")
        if auth_header.lower().startswith("bearer "):
            raw_token = auth_header[7:].strip()
        elif auth_header.lower().startswith("basic "):
            try:
                decoded = base64.b64decode(auth_header[6:].strip()).decode("utf-8")
                _, _, pw = decoded.partition(":")
                raw_token = pw.strip()
            except Exception:
                raw_token = ""
    if not raw_token:
        raw_token = request.query_params.get("token", "").strip()
    if not raw_token:
        raw_token = request.headers.get("X-Gotify-Key", "").strip()
    if not raw_token:
        raw_token = request.headers.get("X-WT-Token", "").strip()

    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing source token (Authorization: Bearer <token>)",
        )

    th = hash_token(raw_token)
    with db_conn() as conn:
        row = conn.execute(
            "SELECT * FROM sources WHERE token_hash = ? AND enabled = 1",
            (th,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or disabled source token")
        conn.execute(
            "UPDATE sources SET last_used_at = ? WHERE id = ?",
            (utc_now_iso(), row["id"]),
        )
        conn.commit()
        return dict(row)
