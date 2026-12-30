from __future__ import annotations

import asyncio
import json
import logging
import platform
import re
import secrets
import sqlite3
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlencode, urlparse

import httpx
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from adapters import ADAPTERS
from auth import (
    authenticate_source,
    check_login_rate_limit,
    create_session_token,
    generate_source_token,
    get_current_user,
    hash_password,
    require_admin,
    verify_password,
)
from config import (
    CONFIG_FILE,
    COOKIE_MAX_AGE,
    COOKIE_NAME,
    COOKIE_SECURE,
    DATA_DIR,
    DB_PATH,
    OIDC_ADMIN_GROUP,
    OIDC_AUTO_PROVISION,
    OIDC_CLIENT_SECRET,
    OIDC_DISPLAY_NAME,
    OIDC_STATE_COOKIE,
    SMS_API_TOKEN,
    SMS_API_URL,
    SMS_BASIC_PASS,
    SMS_CLIENT_ID,
    SMS_CLIENT_SECRET,
    SMS_ENABLED,
    SMS_FROM_NUMBER,
    SMS_SCOPE,
    SMS_TOKEN_URL,
    SMS_TO_NUMBER,
    SMS_TWILIO_TOKEN,
    TZ_NAME,
)
from db import (
    FETCH_ALERT_SQL,
    db_conn,
    get_settings,
    init_db,
    serialize_alert,
    serialize_user,
    utc_now_iso,
)
from delivery import (
    dispatch_alert_notifications,
    get_channel_user_ids,
    ingest_alert,
    is_ignored_alert,
    prune_old_alerts,
    reset_sms_token_cache,
    send_signal_message,
    send_sms,
    send_webpush_to_subscriptions,
    sse_hub,
)
from vapid import get_vapid_public_key
from sso import (
    build_oidc_authorize_url,
    create_passkey_login_options,
    create_passkey_registration_options,
    exchange_oidc_code,
    get_effective_oidc_config,
    oidc_is_configured,
    oidc_redirect_uri,
    verify_passkey_login,
    verify_passkey_registration,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("rookery")

STATIC_DIR = Path(__file__).parent / "static"
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
LOGO_MIME_EXT = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/svg+xml": "svg",
}
LOGO_EXT_MIME = {ext: mime for mime, ext in LOGO_MIME_EXT.items()}
MAX_LOGO_BYTES = 2 * 1024 * 1024


def _find_brand_logo() -> Path | None:
    for ext in ("png", "jpg", "webp", "svg"):
        p = DATA_DIR / f"brand_logo.{ext}"
        if p.is_file():
            return p
    return None


def _clear_brand_logos() -> None:
    for ext in ("png", "jpg", "webp", "svg"):
        p = DATA_DIR / f"brand_logo.{ext}"
        if p.exists():
            p.unlink()


@asynccontextmanager
async def lifespan(app: FastAPI):
    generated_pw = init_db()
    if generated_pw:
        logger.warning("===================================================")
        logger.warning("BOOTSTRAPPED ADMIN USER CREATED — SAVE THIS NOW:")
        logger.warning("  Username: see ADMIN_USERNAME (default: admin)")
        logger.warning("  Password: %s", generated_pw)
        logger.warning("===================================================")
    get_vapid_public_key()
    prune_old_alerts()
    yield


APP_VERSION = "1.2.0"
REPO_URL = "https://github.com/Waddle-Tech/Rookery"
CHANGELOG_URL = "https://github.com/Waddle-Tech/Rookery/blob/main/CHANGELOG.md"
_UPDATE_CACHE_TTL_SEC = 6 * 3600
_update_cache: dict[str, Any] = {"ts": 0.0, "data": None}


def _parse_semver(v: str) -> tuple[int, ...]:
    nums = re.findall(r"\d+", v.lstrip("vV"))
    return tuple(int(n) for n in nums[:3]) if nums else (0,)


def _check_latest_release(force: bool = False) -> dict[str, Any]:
    now = time.monotonic()
    cached = _update_cache.get("data")
    if not force and cached is not None and (now - float(_update_cache.get("ts", 0.0))) < _UPDATE_CACHE_TTL_SEC:
        return cached
    result: dict[str, Any] = {
        "latest_version": None,
        "update_available": False,
        "release_url": f"{REPO_URL}/releases",
        "checked_at": utc_now_iso(),
    }
    try:
        with httpx.Client(timeout=4.0, follow_redirects=True) as client:
            resp = client.get(
                "https://api.github.com/repos/Waddle-Tech/Rookery/releases/latest",
                headers={"Accept": "application/vnd.github+json", "User-Agent": f"Rookery/{APP_VERSION}"},
            )
        if resp.status_code == 200:
            payload = resp.json()
            tag = str(payload.get("tag_name") or "").strip().lstrip("vV")
            if tag:
                result["latest_version"] = tag
                result["update_available"] = _parse_semver(tag) > _parse_semver(APP_VERSION)
                html_url = str(payload.get("html_url") or "").strip()
                if html_url.startswith("https://"):
                    result["release_url"] = html_url
    except Exception:
        pass
    _update_cache["ts"] = now
    _update_cache["data"] = result
    return result


app = FastAPI(title="Rookery", version=APP_VERSION, lifespan=lifespan)


# --- Pydantic Models ---

class LoginBody(BaseModel):
    username: str
    password: str


class PasskeyRegisterVerifyBody(BaseModel):
    challenge_id: str
    label: str = Field(default="Passkey", max_length=80)
    credential: dict[str, Any]


class PasskeyLoginOptionsBody(BaseModel):
    username: str | None = None


class PasskeyLoginVerifyBody(BaseModel):
    challenge_id: str
    credential: dict[str, Any]


class PasswordChangeBody(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8)


class UserPrefsBody(BaseModel):
    signal_number: str | None = None
    quiet_enabled: bool | None = None
    quiet_start: str | None = None
    quiet_end: str | None = None
    quiet_allow_critical: bool | None = None


class UserChannelPrefBody(BaseModel):
    subscribed: bool | None = None
    min_severity: str | None = None
    mute_minutes: int | None = None  # 0 clears mute, >0 mutes from now


class PushSubscribeBody(BaseModel):
    endpoint: str
    keys: dict[str, str]
    device_label: str = "Device"


class AdminUserCreateBody(BaseModel):
    username: str = Field(min_length=2, max_length=40)
    display_name: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=8)
    role: str = "member"
    signal_number: str = ""
    channel_ids: list[int] | None = None


class AdminUserChannelsBody(BaseModel):
    channel_ids: list[int]


class FolderCreateBody(BaseModel):
    name: str = Field(min_length=1, max_length=40)


class ChannelCreateBody(BaseModel):
    slug: str
    name: str
    color: str = "#FF6B00"
    description: str = ""
    signal_fallback: bool = False
    sms_enabled: bool = True
    folder: str = Field(default="", max_length=40)


class ChannelUpdateBody(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=40)
    description: str | None = Field(default=None, max_length=200)
    color: str | None = None
    signal_fallback: bool | None = None
    sms_enabled: bool | None = None
    folder: str | None = Field(default=None, max_length=40)


class AlertRuleCreateBody(BaseModel):
    channel_id: int | None = None
    match_text: str = Field(min_length=1, max_length=120)
    override_severity: str = ""
    push_action: str = "default"
    sms_action: str = "default"
    signal_action: str = "default"


class RuleToggleBody(BaseModel):
    channel_id: int
    match_text: str = Field(min_length=1, max_length=120)
    transport: str
    enabled: bool


class SourceUpdateBody(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    adapter: str | None = None
    default_channel_id: int | None = None
    maintenance_mode: bool | None = None
    auto_resolve: bool | None = None


class SourceCreateBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    adapter: str = "generic"
    default_channel_id: int | None = None
    auto_resolve: bool = True


class SettingsUpdateBody(BaseModel):
    signal_enabled: str | None = None
    signal_api_url: str | None = None
    signal_sender_number: str | None = None
    signal_mode: str | None = None
    sms_enabled: str | None = None
    sms_provider: str | None = None
    sms_auth_type: str | None = None
    sms_api_url: str | None = None
    sms_token_url: str | None = None
    sms_client_id: str | None = None
    sms_scope: str | None = None
    sms_basic_user: str | None = None
    sms_from_number: str | None = None
    sms_to_number: str | None = None
    sms_payload_template: str | None = None
    sms_twilio_sid: str | None = None
    sms_mode: str | None = None
    oidc_enabled: str | None = None
    oidc_issuer_url: str | None = None
    oidc_client_id: str | None = None
    oidc_scopes: str | None = None
    oidc_display_name: str | None = None
    oidc_auto_provision: str | None = None
    oidc_admin_group: str | None = None
    message_template: str | None = None
    dedup_window_sec: str | None = None
    retention_days: str | None = None
    app_name: str | None = None
    app_tagline: str | None = None
    accent_color: str | None = None
    bg_color: str | None = None
    card_color: str | None = None


class SignalTestBody(BaseModel):
    recipient: str | None = None
    message: str = "Rookery test message via Signal backup channel"


class TestAlertBody(BaseModel):
    channel_slug: str = "general"
    severity: str = "warn"
    title: str = "Rookery test notification"
    message: str = "Live feed, SSE stream, and Web Push routing check"


# --- Helpers ---

def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


async def _transition_alert(alert_id: int, new_status: str, user: dict[str, Any]) -> dict[str, Any]:
    with db_conn() as conn:
        row = conn.execute("SELECT id, channel_id FROM alerts WHERE id = ?", (alert_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Alert not found")
        if user["role"] != "admin":
            allowed = conn.execute(
                "SELECT 1 FROM user_channels WHERE user_id = ? AND channel_id = ?",
                (user["id"], row["channel_id"]),
            ).fetchone()
            if not allowed:
                raise HTTPException(status_code=403, detail="No access to this channel")
        now = utc_now_iso()
        if new_status == "acked":
            conn.execute(
                "UPDATE alerts SET status = 'acked', acked_at = ?, acked_by = ?, updated_at = ? WHERE id = ?",
                (now, user["username"], now, alert_id),
            )
        else:
            conn.execute(
                "UPDATE alerts SET status = 'resolved', resolved_at = ?, updated_at = ? WHERE id = ?",
                (now, now, alert_id),
            )
        conn.commit()
        updated = conn.execute(f"{FETCH_ALERT_SQL} WHERE a.id = ?", (alert_id,)).fetchone()
        data = serialize_alert(updated)
    await sse_hub.broadcast("alert_update", data, allowed_user_ids=get_channel_user_ids(row["channel_id"]))
    return {"alert": data}


# --- Health ---

@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "service": "rookery", "version": APP_VERSION}


def _build_about_payload(refresh: bool = False) -> dict[str, Any]:
    with db_conn() as conn:
        settings = get_settings(conn)
    upd = _check_latest_release(force=refresh)
    signal_ok = settings.get("signal_enabled", "false").lower() == "true" and bool(
        (settings.get("signal_sender_number") or "").strip()
    )
    sms_ok = SMS_ENABLED or settings.get("sms_enabled", "false").lower() == "true"
    return {
        "version": APP_VERSION,
        "latest_version": upd["latest_version"],
        "update_available": upd["update_available"],
        "release_url": upd["release_url"],
        "checked_at": upd["checked_at"],
        "repo_url": REPO_URL,
        "changelog_url": CHANGELOG_URL,
        "license": "AGPL-3.0",
        "config_source": "config.yaml" if CONFIG_FILE.is_file() else "env",
        "has_custom_logo": _find_brand_logo() is not None,
        "delivery": {
            "push": True,
            "sms": bool(sms_ok),
            "signal": bool(signal_ok),
            "signal_mode": settings.get("signal_mode", "fallback"),
            "sms_mode": settings.get("sms_mode", "critical_only"),
        },
        "auth": {
            "passkeys": True,
            "oidc": oidc_is_configured(settings),
        },
    }


@app.get("/api/v1/about")
def get_about(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return _build_about_payload(refresh=False)


@app.get("/api/v1/admin/about")
def get_admin_about(
    refresh: bool = Query(False),
    admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    data = _build_about_payload(refresh=refresh)
    db_size = DB_PATH.stat().st_size if DB_PATH.is_file() else 0
    with db_conn() as conn:
        counts = {
            "users": conn.execute("SELECT COUNT(*) FROM users").fetchone()[0],
            "channels": conn.execute("SELECT COUNT(*) FROM channels").fetchone()[0],
            "folders": conn.execute("SELECT COUNT(*) FROM folders").fetchone()[0],
            "sources": conn.execute("SELECT COUNT(*) FROM sources").fetchone()[0],
            "alerts": conn.execute("SELECT COUNT(*) FROM alerts").fetchone()[0],
            "push_subscriptions": conn.execute("SELECT COUNT(*) FROM push_subscriptions").fetchone()[0],
            "passkeys": conn.execute("SELECT COUNT(*) FROM passkeys").fetchone()[0],
        }
    return {
        **data,
        "config_file": str(CONFIG_FILE),
        "db_size_bytes": db_size,
        "python_version": platform.python_version(),
        "tz": TZ_NAME,
        "counts": counts,
    }


# --- Auth ---

@app.post("/api/v1/auth/login")
def login(body: LoginBody, request: Request, response: Response) -> dict[str, Any]:
    ip = _client_ip(request)
    check_login_rate_limit(ip)
    uname = body.username.strip().lower()
    with db_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (uname,)).fetchone()
        if not row or not verify_password(row["password_hash"], body.password):
            logger.warning("Failed login for user=%r from ip=%s", uname, ip)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password")
        token = create_session_token(row["id"], row["username"], row["role"], int(row["token_version"]))
        response.set_cookie(
            key=COOKIE_NAME,
            value=token,
            httponly=True,
            secure=COOKIE_SECURE,
            samesite="lax",
            max_age=COOKIE_MAX_AGE,
            path="/",
        )
        return {"user": serialize_user(row)}


@app.post("/api/v1/auth/logout")
def logout(response: Response) -> dict[str, str]:
    response.delete_cookie(
        key=COOKIE_NAME,
        path="/",
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
    )
    return {"status": "logged_out"}


@app.get("/api/v1/auth/me")
def me(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": user}


def _set_session_cookie(response: Response, user_row: Any) -> None:
    token = create_session_token(
        user_row["id"], user_row["username"], user_row["role"], int(user_row["token_version"])
    )
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=COOKIE_MAX_AGE,
        path="/",
    )


@app.get("/api/v1/auth/providers")
def auth_providers() -> dict[str, Any]:
    with db_conn() as conn:
        settings = get_settings(conn)
    cfg = get_effective_oidc_config(settings)
    return {
        "passkey_enabled": True,
        "oidc_enabled": bool(cfg["enabled"] and cfg["issuer_url"] and cfg["client_id"]),
        "oidc_display_name": cfg["display_name"],
    }


# --- Passkeys (WebAuthn / FIDO2) ---

@app.get("/api/v1/auth/passkeys")
def list_passkeys(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    with db_conn() as conn:
        rows = conn.execute(
            "SELECT id, label, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY id DESC",
            (user["id"],),
        ).fetchall()
        return {"passkeys": [dict(r) for r in rows]}


@app.delete("/api/v1/auth/passkeys/{passkey_id}")
def delete_passkey(passkey_id: int, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, str]:
    with db_conn() as conn:
        cur = conn.execute(
            "DELETE FROM passkeys WHERE id = ? AND user_id = ?",
            (passkey_id, user["id"]),
        )
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Passkey not found")
        return {"status": "deleted"}


@app.post("/api/v1/auth/passkeys/register/options")
def passkey_register_options(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    with db_conn() as conn:
        rows = conn.execute(
            "SELECT credential_id FROM passkeys WHERE user_id = ?",
            (user["id"],),
        ).fetchall()
        settings = get_settings(conn)
    rp_name = settings.get("app_name") or "Rookery"
    cid, options = create_passkey_registration_options(
        user,
        [r["credential_id"] for r in rows],
        rp_name=rp_name,
    )
    return {"challenge_id": cid, "options": options}


@app.post("/api/v1/auth/passkeys/register/verify")
def passkey_register_verify(
    body: PasskeyRegisterVerifyBody,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    try:
        cred_id, pub_key, sign_count, transports = verify_passkey_registration(
            body.challenge_id, int(user["id"]), body.credential
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Passkey registration failed: {exc}")
    label = (body.label or "Passkey").strip()[:80] or "Passkey"
    now = utc_now_iso()
    with db_conn() as conn:
        try:
            cur = conn.execute(
                """
                INSERT INTO passkeys (user_id, credential_id, public_key, sign_count, label, transports_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (user["id"], cred_id, pub_key, sign_count, label, json.dumps(transports), now),
            )
            conn.commit()
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="This passkey is already registered")
        row = conn.execute(
            "SELECT id, label, created_at, last_used_at FROM passkeys WHERE id = ?",
            (cur.lastrowid,),
        ).fetchone()
        return {"passkey": dict(row)}


@app.post("/api/v1/auth/passkeys/login/options")
def passkey_login_options(
    body: PasskeyLoginOptionsBody,
    request: Request,
) -> dict[str, Any]:
    check_login_rate_limit(_client_ip(request))
    allow_ids: list[str] = []
    if body.username and body.username.strip():
        uname = body.username.strip().lower()
        with db_conn() as conn:
            u = conn.execute("SELECT id FROM users WHERE username = ?", (uname,)).fetchone()
            if u:
                rows = conn.execute(
                    "SELECT credential_id FROM passkeys WHERE user_id = ?",
                    (u["id"],),
                ).fetchall()
                allow_ids = [r["credential_id"] for r in rows]
    cid, options = create_passkey_login_options(allow_ids or None)
    return {"challenge_id": cid, "options": options}


@app.post("/api/v1/auth/passkeys/login/verify")
def passkey_login_verify(
    body: PasskeyLoginVerifyBody,
    request: Request,
    response: Response,
) -> dict[str, Any]:
    check_login_rate_limit(_client_ip(request))
    cred_id = str(body.credential.get("id") or body.credential.get("rawId") or "").strip()
    if not cred_id:
        raise HTTPException(status_code=400, detail="Missing passkey credential ID")
    with db_conn() as conn:
        pk = conn.execute("SELECT * FROM passkeys WHERE credential_id = ?", (cred_id,)).fetchone()
        if not pk:
            raise HTTPException(status_code=401, detail="Passkey not recognized")
        try:
            new_count = verify_passkey_login(
                body.challenge_id,
                body.credential,
                bytes(pk["public_key"]),
                int(pk["sign_count"]),
            )
        except Exception as exc:
            raise HTTPException(status_code=401, detail=f"Passkey verification failed: {exc}")
        conn.execute(
            "UPDATE passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?",
            (new_count, utc_now_iso(), pk["id"]),
        )
        conn.commit()
        user_row = conn.execute("SELECT * FROM users WHERE id = ?", (pk["user_id"],)).fetchone()
        if not user_row:
            raise HTTPException(status_code=401, detail="User not found")
        _set_session_cookie(response, user_row)
        return {"user": serialize_user(user_row)}


# --- OIDC Single Sign-On ---

@app.get("/api/v1/auth/oidc/login")
async def oidc_login():
    with db_conn() as conn:
        settings = get_settings(conn)
    if not oidc_is_configured(settings):
        raise HTTPException(status_code=404, detail="OIDC SSO is not enabled")
    try:
        auth_url, state_jwt = await build_oidc_authorize_url(settings)
    except Exception as exc:
        logger.warning("OIDC login redirect failed: %s", exc)
        return RedirectResponse(url=f"/?{urlencode({'auth_error': 'Could not reach SSO provider'})}", status_code=302)
    resp = RedirectResponse(url=auth_url, status_code=302)
    resp.set_cookie(
        key=OIDC_STATE_COOKIE,
        value=state_jwt,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=300,
        path="/api/v1/auth/oidc",
    )
    return resp


@app.get("/api/v1/auth/oidc/callback")
async def oidc_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
):
    with db_conn() as conn:
        settings = get_settings(conn)
    cfg = get_effective_oidc_config(settings)
    if not (cfg["enabled"] and cfg["issuer_url"] and cfg["client_id"]):
        return RedirectResponse(url="/?auth_error=OIDC+is+not+enabled", status_code=302)
    if error:
        return RedirectResponse(url=f"/?{urlencode({'auth_error': error[:120]})}", status_code=302)
    if not code or not state:
        return RedirectResponse(url="/?auth_error=Missing+OIDC+code+or+state", status_code=302)

    state_cookie = request.cookies.get(OIDC_STATE_COOKIE, "")
    try:
        info = await exchange_oidc_code(code, state, state_cookie, settings)
    except Exception as exc:
        logger.warning("OIDC callback failed: %s", exc)
        return RedirectResponse(url=f"/?{urlencode({'auth_error': str(exc)[:120]})}", status_code=302)

    is_admin_group = bool(cfg["admin_group"] and cfg["admin_group"] in info["groups"])
    with db_conn() as conn:
        user_row = conn.execute("SELECT * FROM users WHERE oidc_sub = ?", (info["sub"],)).fetchone()
        if not user_row:
            # Link to an existing account matching username (or email)
            user_row = conn.execute(
                "SELECT * FROM users WHERE username = ? OR (? != '' AND username = ?)",
                (info["username"], info["email"], info["email"]),
            ).fetchone()
            if user_row:
                conn.execute("UPDATE users SET oidc_sub = ? WHERE id = ?", (info["sub"], user_row["id"]))
                conn.commit()
                user_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_row["id"],)).fetchone()
        if not user_row:
            if not cfg["auto_provision"]:
                return RedirectResponse(
                    url=f"/?{urlencode({'auth_error': 'No matching account. Ask an admin to create your user.'})}",
                    status_code=302,
                )
            role = "admin" if is_admin_group else "member"
            # Generate an unusable random password hash for SSO-only accounts
            cur = conn.execute(
                """
                INSERT INTO users (username, display_name, password_hash, role, oidc_sub, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (info["username"], info["display_name"], hash_password(secrets.token_urlsafe(32)), role, info["sub"], utc_now_iso()),
            )
            uid = cur.lastrowid
            for ch in conn.execute("SELECT id FROM channels").fetchall():
                conn.execute(
                    "INSERT OR IGNORE INTO user_channels (user_id, channel_id, subscribed, min_severity) VALUES (?, ?, 1, 'info')",
                    (uid, ch["id"]),
                )
            conn.commit()
            user_row = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
        elif is_admin_group and user_row["role"] != "admin":
            conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (user_row["id"],))
            conn.commit()
            user_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_row["id"],)).fetchone()

    resp = RedirectResponse(url="/", status_code=302)
    resp.delete_cookie(key=OIDC_STATE_COOKIE, path="/api/v1/auth/oidc")
    _set_session_cookie(resp, user_row)
    return resp


@app.post("/api/v1/auth/password")
def change_password(
    body: PasswordChangeBody,
    response: Response,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    with db_conn() as conn:
        row = conn.execute("SELECT password_hash, token_version FROM users WHERE id = ?", (user["id"],)).fetchone()
        if not row or not verify_password(row["password_hash"], body.current_password):
            raise HTTPException(status_code=400, detail="Current password is incorrect")
        new_tv = int(row["token_version"]) + 1
        conn.execute(
            "UPDATE users SET password_hash = ?, token_version = ? WHERE id = ?",
            (hash_password(body.new_password), new_tv, user["id"]),
        )
        conn.commit()
    # Issue a fresh cookie for this session so the user stays signed in while old sessions expire
    token = create_session_token(user["id"], user["username"], user["role"], new_tv)
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=COOKIE_MAX_AGE,
        path="/",
    )
    return {"status": "updated"}


# --- SSE Stream ---

@app.get("/api/v1/stream")
async def stream(request: Request, user: dict[str, Any] = Depends(get_current_user)):
    entry = sse_hub.subscribe(user["id"], user["role"])
    queue = entry[0]

    async def event_gen():
        try:
            yield ": connected\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=25.0)
                    yield msg
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            sse_hub.unsubscribe(entry)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# --- Channels & User Preferences ---

@app.get("/api/v1/channels")
def list_user_channels(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    with db_conn() as conn:
        if user["role"] == "admin":
            rows = conn.execute(
                """
                SELECT c.*,
                       COALESCE(uc.subscribed, 1) AS subscribed,
                       COALESCE(uc.min_severity, 'info') AS min_severity,
                       uc.muted_until,
                       (SELECT COUNT(*) FROM alerts a WHERE a.channel_id = c.id AND a.status = 'firing') AS firing_count,
                       (SELECT COUNT(*) FROM alerts a WHERE a.channel_id = c.id) AS total_count
                FROM channels c
                LEFT JOIN user_channels uc ON uc.channel_id = c.id AND uc.user_id = ?
                ORDER BY c.id ASC
                """,
                (user["id"],),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT c.*,
                       uc.subscribed,
                       uc.min_severity,
                       uc.muted_until,
                       (SELECT COUNT(*) FROM alerts a WHERE a.channel_id = c.id AND a.status = 'firing') AS firing_count,
                       (SELECT COUNT(*) FROM alerts a WHERE a.channel_id = c.id) AS total_count
                FROM channels c
                JOIN user_channels uc ON uc.channel_id = c.id AND uc.user_id = ?
                ORDER BY c.id ASC
                """,
                (user["id"],),
            ).fetchall()
        channels = [
            {
                "id": r["id"],
                "slug": r["slug"],
                "name": r["name"],
                "color": r["color"],
                "description": r["description"],
                "signal_fallback": bool(r["signal_fallback"]),
                "sms_enabled": bool(r["sms_enabled"]) if "sms_enabled" in r.keys() else True,
                "folder": r["folder"] if "folder" in r.keys() else "",
                "subscribed": bool(r["subscribed"]),
                "min_severity": r["min_severity"],
                "muted_until": r["muted_until"],
                "firing_count": r["firing_count"],
                "total_count": r["total_count"],
            }
            for r in rows
        ]
        return {"channels": channels}


@app.put("/api/v1/me/preferences")
def update_my_prefs(body: UserPrefsBody, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    updates: list[str] = []
    params: list[Any] = []
    if body.signal_number is not None:
        updates.append("signal_number = ?")
        params.append(body.signal_number.strip()[:30])
    if body.quiet_enabled is not None:
        updates.append("quiet_enabled = ?")
        params.append(1 if body.quiet_enabled else 0)
    if body.quiet_start is not None:
        qs = body.quiet_start.strip()
        if not TIME_RE.match(qs):
            raise HTTPException(status_code=400, detail="quiet_start must be HH:MM (24-hour)")
        updates.append("quiet_start = ?")
        params.append(qs)
    if body.quiet_end is not None:
        qe = body.quiet_end.strip()
        if not TIME_RE.match(qe):
            raise HTTPException(status_code=400, detail="quiet_end must be HH:MM (24-hour)")
        updates.append("quiet_end = ?")
        params.append(qe)
    if body.quiet_allow_critical is not None:
        updates.append("quiet_allow_critical = ?")
        params.append(1 if body.quiet_allow_critical else 0)

    with db_conn() as conn:
        if updates:
            params.append(user["id"])
            conn.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = ?", params)
            conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
        return {"user": serialize_user(row)}


@app.put("/api/v1/me/channels/{channel_id}")
def update_my_channel_pref(
    channel_id: int,
    body: UserChannelPrefBody,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    with db_conn() as conn:
        uc = conn.execute(
            "SELECT * FROM user_channels WHERE user_id = ? AND channel_id = ?",
            (user["id"], channel_id),
        ).fetchone()
        if not uc:
            if user["role"] == "admin":
                try:
                    conn.execute(
                        "INSERT INTO user_channels (user_id, channel_id, subscribed, min_severity) VALUES (?, ?, 1, 'info')",
                        (user["id"], channel_id),
                    )
                except sqlite3.IntegrityError:
                    raise HTTPException(status_code=400, detail="Invalid channel_id")
            else:
                raise HTTPException(status_code=403, detail="No access to this channel")
        updates: list[str] = []
        params: list[Any] = []
        if body.subscribed is not None:
            updates.append("subscribed = ?")
            params.append(1 if body.subscribed else 0)
        if body.min_severity is not None and body.min_severity in {"info", "warn", "critical"}:
            updates.append("min_severity = ?")
            params.append(body.min_severity)
        if body.mute_minutes is not None:
            if body.mute_minutes <= 0:
                updates.append("muted_until = NULL")
            else:
                until = (datetime.now(timezone.utc) + timedelta(minutes=body.mute_minutes)).replace(microsecond=0).isoformat()
                updates.append("muted_until = ?")
                params.append(until)
        if updates:
            params.extend([user["id"], channel_id])
            conn.execute(
                f"UPDATE user_channels SET {', '.join(updates)} WHERE user_id = ? AND channel_id = ?",
                params,
            )
            conn.commit()
        return {"status": "updated"}


# --- Alerts Feed & Actions ---

@app.get("/api/v1/alerts")
def list_alerts(
    channel: str | None = None,
    folder: str | None = None,
    severity: str | None = None,
    status_filter: str | None = Query(None, alias="status"),
    q: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_conn() as conn:
        where: list[str] = []
        params: list[Any] = []

        if user["role"] != "admin":
            where.append("a.channel_id IN (SELECT channel_id FROM user_channels WHERE user_id = ?)")
            params.append(user["id"])

        if folder and folder.strip():
            where.append("c.folder = ?")
            params.append(folder.strip())
        elif channel and channel != "all":
            where.append("c.slug = ?")
            params.append(channel.strip().lower())
        if severity and severity in {"info", "warn", "critical"}:
            where.append("a.severity = ?")
            params.append(severity)
        if status_filter == "active":
            where.append("a.status IN ('firing', 'acked')")
        elif status_filter and status_filter in {"firing", "acked", "resolved"}:
            where.append("a.status = ?")
            params.append(status_filter)
        if q and q.strip():
            like = f"%{q.strip()}%"
            where.append("(a.title LIKE ? OR a.message LIKE ? OR a.source_name LIKE ?)")
            params.extend([like, like, like])

        where_sql = f"WHERE {' AND '.join(where)}" if where else ""
        rows = conn.execute(
            f"{FETCH_ALERT_SQL} {where_sql} ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?",
            [*params, limit, offset],
        ).fetchall()
        total = conn.execute(
            f"SELECT COUNT(*) FROM alerts a JOIN channels c ON c.id = a.channel_id {where_sql}",
            params,
        ).fetchone()[0]
        return {"alerts": [serialize_alert(r) for r in rows], "total": total}


@app.post("/api/v1/alerts/{alert_id}/ack")
async def ack_alert(alert_id: int, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return await _transition_alert(alert_id, "acked", user)


@app.post("/api/v1/alerts/{alert_id}/resolve")
async def resolve_alert(alert_id: int, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return await _transition_alert(alert_id, "resolved", user)


@app.post("/api/v1/alerts/{alert_id}/ignore")
async def ignore_alert(alert_id: int, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, str]:
    with db_conn() as conn:
        row = conn.execute(
            "SELECT id, channel_id, title, external_key FROM alerts WHERE id = ?",
            (alert_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Alert not found")
        if user["role"] != "admin":
            allowed = conn.execute(
                "SELECT 1 FROM user_channels WHERE user_id = ? AND channel_id = ?",
                (user["id"], row["channel_id"]),
            ).fetchone()
            if not allowed:
                raise HTTPException(status_code=403, detail="No access to this channel")
        ext_key = row["external_key"] or None
        existing = conn.execute(
            """
            SELECT id FROM ignored_rules
            WHERE channel_id = ? AND title = ? AND COALESCE(external_key, '') = COALESCE(?, '')
            LIMIT 1
            """,
            (row["channel_id"], row["title"], ext_key),
        ).fetchone()
        now = utc_now_iso()
        if not existing:
            conn.execute(
                """
                INSERT INTO ignored_rules (channel_id, title, external_key, created_by, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (row["channel_id"], row["title"], ext_key, user["username"], now),
            )
        if ext_key:
            conn.execute(
                """
                UPDATE alerts SET status = 'resolved', resolved_at = ?, updated_at = ?
                WHERE channel_id = ? AND status IN ('firing', 'acked')
                  AND (id = ? OR title = ? OR external_key = ?)
                """,
                (now, now, row["channel_id"], alert_id, row["title"], ext_key),
            )
        else:
            conn.execute(
                """
                UPDATE alerts SET status = 'resolved', resolved_at = ?, updated_at = ?
                WHERE channel_id = ? AND status IN ('firing', 'acked')
                  AND (id = ? OR title = ?)
                """,
                (now, now, row["channel_id"], alert_id, row["title"]),
            )
        conn.commit()
    await sse_hub.broadcast("alert_update", {"id": alert_id, "status": "resolved"}, allowed_user_ids=get_channel_user_ids(row["channel_id"]))
    return {"status": "ignored"}


@app.get("/api/v1/rules")
def list_alert_rules(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    with db_conn() as conn:
        rows = conn.execute(
            """
            SELECT r.*, c.name AS channel_name, c.color AS channel_color
            FROM alert_rules r
            LEFT JOIN channels c ON c.id = r.channel_id
            ORDER BY r.id DESC
            """
        ).fetchall()
        return {"rules": [dict(r) for r in rows]}


@app.post("/api/v1/rules")
def create_alert_rule(body: AlertRuleCreateBody, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    match_text = body.match_text.strip()[:120]
    if not match_text:
        raise HTTPException(status_code=400, detail="match_text cannot be empty")
    if body.override_severity not in {"", "info", "warn", "critical"}:
        raise HTTPException(status_code=400, detail="Invalid override_severity")
    if body.push_action not in {"default", "force", "suppress"}:
        raise HTTPException(status_code=400, detail="Invalid push_action")
    if body.sms_action not in {"default", "force", "suppress"}:
        raise HTTPException(status_code=400, detail="Invalid sms_action")
    if body.signal_action not in {"default", "force", "suppress"}:
        raise HTTPException(status_code=400, detail="Invalid signal_action")
    with db_conn() as conn:
        try:
            cur = conn.execute(
                """
                INSERT INTO alert_rules (channel_id, match_text, override_severity, push_action, sms_action, signal_action, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (body.channel_id, match_text, body.override_severity, body.push_action, body.sms_action, body.signal_action, utc_now_iso()),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=400, detail="Invalid channel_id")
        conn.commit()
        row = conn.execute(
            """
            SELECT r.*, c.name AS channel_name, c.color AS channel_color
            FROM alert_rules r
            LEFT JOIN channels c ON c.id = r.channel_id
            WHERE r.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        return {"rule": dict(row)}


@app.post("/api/v1/rules/toggle")
def toggle_alert_rule(body: RuleToggleBody, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    col_map = {"push": "push_action", "sms": "sms_action", "signal": "signal_action"}
    col = col_map.get(body.transport.lower())
    if not col:
        raise HTTPException(status_code=400, detail="transport must be push, sms, or signal")
    match_text = body.match_text.strip()[:120]
    if not match_text:
        raise HTTPException(status_code=400, detail="match_text cannot be empty")
    action_val = "force" if body.enabled else "suppress"
    with db_conn() as conn:
        existing = conn.execute(
            "SELECT id FROM alert_rules WHERE channel_id = ? AND LOWER(match_text) = LOWER(?) ORDER BY id DESC LIMIT 1",
            (body.channel_id, match_text),
        ).fetchone()
        if existing:
            conn.execute(f"UPDATE alert_rules SET {col} = ? WHERE id = ?", (action_val, existing["id"]))
            rid = existing["id"]
        else:
            vals = {"push_action": "default", "sms_action": "default", "signal_action": "default"}
            vals[col] = action_val
            try:
                cur = conn.execute(
                    """
                    INSERT INTO alert_rules (channel_id, match_text, override_severity, push_action, sms_action, signal_action, created_at)
                    VALUES (?, ?, '', ?, ?, ?, ?)
                    """,
                    (body.channel_id, match_text, vals["push_action"], vals["sms_action"], vals["signal_action"], utc_now_iso()),
                )
            except sqlite3.IntegrityError:
                raise HTTPException(status_code=400, detail="Invalid channel_id")
            rid = cur.lastrowid
        conn.commit()
        row = conn.execute(
            """
            SELECT r.*, c.name AS channel_name, c.color AS channel_color
            FROM alert_rules r
            LEFT JOIN channels c ON c.id = r.channel_id
            WHERE r.id = ?
            """,
            (rid,),
        ).fetchone()
        return {"rule": dict(row)}


@app.put("/api/v1/rules/{rule_id}")
def update_alert_rule(
    rule_id: int,
    body: AlertRuleCreateBody,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    match_text = body.match_text.strip()[:120]
    if not match_text:
        raise HTTPException(status_code=400, detail="match_text cannot be empty")
    if body.override_severity not in {"", "info", "warn", "critical"}:
        raise HTTPException(status_code=400, detail="Invalid override_severity")
    if body.push_action not in {"default", "force", "suppress"}:
        raise HTTPException(status_code=400, detail="Invalid push_action")
    if body.sms_action not in {"default", "force", "suppress"}:
        raise HTTPException(status_code=400, detail="Invalid sms_action")
    if body.signal_action not in {"default", "force", "suppress"}:
        raise HTTPException(status_code=400, detail="Invalid signal_action")
    with db_conn() as conn:
        existing = conn.execute("SELECT id FROM alert_rules WHERE id = ?", (rule_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Rule not found")
        try:
            conn.execute(
                """
                UPDATE alert_rules
                SET channel_id = ?, match_text = ?, override_severity = ?,
                    push_action = ?, sms_action = ?, signal_action = ?
                WHERE id = ?
                """,
                (
                    body.channel_id,
                    match_text,
                    body.override_severity,
                    body.push_action,
                    body.sms_action,
                    body.signal_action,
                    rule_id,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=400, detail="Invalid channel_id")
        conn.commit()
        row = conn.execute(
            """
            SELECT r.*, c.name AS channel_name, c.color AS channel_color
            FROM alert_rules r
            LEFT JOIN channels c ON c.id = r.channel_id
            WHERE r.id = ?
            """,
            (rule_id,),
        ).fetchone()
        return {"rule": dict(row)}


@app.delete("/api/v1/rules/{rule_id}")
def delete_alert_rule(rule_id: int, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, str]:
    with db_conn() as conn:
        conn.execute("DELETE FROM alert_rules WHERE id = ?", (rule_id,))
        conn.commit()
        return {"status": "deleted"}


@app.get("/api/v1/ignored")
def list_ignored_rules(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    with db_conn() as conn:
        if user["role"] == "admin":
            rows = conn.execute(
                """
                SELECT r.*, c.slug AS channel_slug, c.name AS channel_name, c.color AS channel_color
                FROM ignored_rules r
                JOIN channels c ON c.id = r.channel_id
                ORDER BY r.id DESC
                """
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT r.*, c.slug AS channel_slug, c.name AS channel_name, c.color AS channel_color
                FROM ignored_rules r
                JOIN channels c ON c.id = r.channel_id
                WHERE r.channel_id IN (SELECT channel_id FROM user_channels WHERE user_id = ?)
                ORDER BY r.id DESC
                """,
                (user["id"],),
            ).fetchall()
        return {"rules": [dict(r) for r in rows]}


@app.delete("/api/v1/ignored/{rule_id}")
def delete_ignored_rule(rule_id: int, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, str]:
    with db_conn() as conn:
        row = conn.execute("SELECT id, channel_id FROM ignored_rules WHERE id = ?", (rule_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Ignored rule not found")
        if user["role"] != "admin":
            allowed = conn.execute(
                "SELECT 1 FROM user_channels WHERE user_id = ? AND channel_id = ?",
                (user["id"], row["channel_id"]),
            ).fetchone()
            if not allowed:
                raise HTTPException(status_code=403, detail="No access to this channel")
        conn.execute("DELETE FROM ignored_rules WHERE id = ?", (rule_id,))
        conn.commit()
        return {"status": "deleted"}


@app.delete("/api/v1/alerts/{alert_id}")
def delete_alert(alert_id: int, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, str]:
    with db_conn() as conn:
        conn.execute("DELETE FROM alerts WHERE id = ?", (alert_id,))
        conn.commit()
        return {"status": "deleted"}


@app.post("/api/v1/alerts/test")
async def send_test_alert(body: TestAlertBody, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    alert, channel, deduped = ingest_alert(
        channel_slug=body.channel_slug,
        title=body.title,
        message=body.message,
        severity=body.severity,
        status="firing",
        source_id=None,
        source_name="Rookery Test",
        tags=["test"],
    )
    await dispatch_alert_notifications(alert, channel, deduped=deduped)
    return {"alert": alert}


# --- Web Push (VAPID) ---

@app.get("/api/v1/push/vapid-public-key")
def vapid_public_key(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, str]:
    return {"public_key": get_vapid_public_key()}


@app.post("/api/v1/push/subscribe")
def push_subscribe(
    body: PushSubscribeBody,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    p256dh = body.keys.get("p256dh", "").strip()
    auth_key = body.keys.get("auth", "").strip()
    if not body.endpoint or not p256dh or not auth_key:
        raise HTTPException(status_code=400, detail="Invalid push subscription payload")
    ua = request.headers.get("user-agent", "")[:250]
    with db_conn() as conn:
        conn.execute(
            """
            INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, device_label, user_agent, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(endpoint) DO UPDATE SET
                user_id = excluded.user_id,
                p256dh = excluded.p256dh,
                auth = excluded.auth,
                device_label = excluded.device_label,
                user_agent = excluded.user_agent
            """,
            (user["id"], body.endpoint, p256dh, auth_key, body.device_label[:80], ua, utc_now_iso()),
        )
        conn.commit()
        return {"status": "subscribed"}


@app.get("/api/v1/push/subscriptions")
def list_push_subscriptions(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    with db_conn() as conn:
        rows = conn.execute(
            "SELECT id, endpoint, device_label, user_agent, created_at, last_success_at FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC",
            (user["id"],),
        ).fetchall()
        return {"subscriptions": [dict(r) for r in rows]}


@app.delete("/api/v1/push/subscriptions/{sub_id}")
def delete_push_subscription(sub_id: int, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, str]:
    with db_conn() as conn:
        conn.execute(
            "DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?",
            (sub_id, user["id"]),
        )
        conn.commit()
        return {"status": "deleted"}


@app.post("/api/v1/push/test")
async def test_push(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    with db_conn() as conn:
        subs = [dict(r) for r in conn.execute("SELECT * FROM push_subscriptions WHERE user_id = ?", (user["id"],)).fetchall()]
    if not subs:
        raise HTTPException(status_code=400, detail="No push devices registered for your account yet")
    sent, failed = await send_webpush_to_subscriptions(
        subs,
        {
            "id": 0,
            "title": "Rookery push check",
            "body": "Web Push delivery is active on this device",
            "severity": "info",
            "status": "firing",
            "channel_slug": "general",
            "channel_name": "General",
            "url": "/",
            "tag": "rookery-push-test",
        },
    )
    return {"sent": sent, "failed": failed}


# --- Inbound Webhook Intake (Source Bearer Token) ---

async def _process_intake(
    request: Request,
    adapter_name: str,
    forced_channel: str | None = None,
    token_override: str | None = None,
) -> dict[str, Any]:
    source = authenticate_source(request, token_override=token_override)
    body_bytes = await request.body()
    headers = dict(request.headers)

    default_channel = forced_channel or "general"
    if not forced_channel and source.get("default_channel_id"):
        with db_conn() as conn:
            r = conn.execute("SELECT slug FROM channels WHERE id = ?", (source["default_channel_id"],)).fetchone()
            if r:
                default_channel = r["slug"]

    parser = ADAPTERS.get(adapter_name, ADAPTERS["generic"])
    inputs = parser(body_bytes, headers, default_channel)
    allow_auto_resolve = bool(source.get("auto_resolve", 1))
    created: list[dict[str, Any]] = []
    ignored = 0
    for item in inputs:
        target_slug = forced_channel or item.channel_slug or default_channel
        if is_ignored_alert(target_slug, item.title, item.external_key):
            ignored += 1
            continue
        alert, ch, deduped = ingest_alert(
            channel_slug=target_slug,
            title=item.title,
            message=item.message,
            severity=item.severity,
            status=item.status if allow_auto_resolve else "firing",
            source_id=source["id"],
            source_name=source["name"],
            external_key=item.external_key if allow_auto_resolve else None,
            url=item.url,
            tags=item.tags,
        )
        await dispatch_alert_notifications(
            alert,
            ch,
            deduped=deduped,
            maintenance=bool(source.get("maintenance_mode")),
        )
        created.append(alert)
    return {"accepted": len(created), "ignored": ignored, "alerts": created}


@app.post("/api/v1/notify/{channel_slug}")
@app.post("/ntfy/{channel_slug}")
async def notify_channel(channel_slug: str, request: Request) -> dict[str, Any]:
    return await _process_intake(request, "generic", forced_channel=channel_slug.strip().lower())


@app.post("/message")
async def gotify_message(request: Request) -> dict[str, Any]:
    return await _process_intake(request, "gotify")


@app.post("/api/v1/hooks/discord/{token}")
async def hook_discord_dropin(token: str, request: Request) -> dict[str, Any]:
    return await _process_intake(request, "discord", token_override=token)


@app.post("/api/v1/hooks/{adapter}")
async def hook_adapter(adapter: str, request: Request) -> dict[str, Any]:
    name = adapter.strip().lower()
    if name not in ADAPTERS:
        raise HTTPException(status_code=404, detail=f"Unknown adapter '{name}'")
    return await _process_intake(request, name)


# --- Admin: Users ---

@app.get("/api/v1/admin/users")
def admin_list_users(admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    with db_conn() as conn:
        rows = conn.execute("SELECT * FROM users ORDER BY id ASC").fetchall()
        ch_rows = conn.execute("SELECT user_id, channel_id FROM user_channels").fetchall()
        sub_rows = conn.execute(
            "SELECT user_id, COUNT(*) AS cnt FROM push_subscriptions GROUP BY user_id"
        ).fetchall()
        ch_map: dict[int, list[int]] = {}
        for cr in ch_rows:
            ch_map.setdefault(cr["user_id"], []).append(cr["channel_id"])
        sub_map = {sr["user_id"]: sr["cnt"] for sr in sub_rows}

        users = []
        for r in rows:
            u = serialize_user(r)
            u["channel_ids"] = ch_map.get(r["id"], [])
            u["push_device_count"] = sub_map.get(r["id"], 0)
            users.append(u)
        return {"users": users}


@app.post("/api/v1/admin/users")
def admin_create_user(body: AdminUserCreateBody, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    uname = body.username.strip().lower()
    role = "admin" if body.role == "admin" else "member"
    with db_conn() as conn:
        if conn.execute("SELECT id FROM users WHERE username = ?", (uname,)).fetchone():
            raise HTTPException(status_code=409, detail="Username already exists")
        cur = conn.execute(
            """
            INSERT INTO users (username, display_name, password_hash, role, signal_number, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (uname, body.display_name.strip(), hash_password(body.password), role, body.signal_number.strip(), utc_now_iso()),
        )
        uid = cur.lastrowid
        ch_ids = body.channel_ids
        if ch_ids is None:
            ch_ids = [r["id"] for r in conn.execute("SELECT id FROM channels").fetchall()]
        try:
            for cid in ch_ids:
                conn.execute(
                    "INSERT OR IGNORE INTO user_channels (user_id, channel_id, subscribed, min_severity) VALUES (?, ?, 1, 'info')",
                    (uid, cid),
                )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=400, detail="Invalid channel_id in channel_ids")
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
        u = serialize_user(row)
        u["channel_ids"] = ch_ids
        return {"user": u}


@app.put("/api/v1/admin/users/{user_id}/channels")
def admin_set_user_channels(
    user_id: int,
    body: AdminUserChannelsBody,
    admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, str]:
    with db_conn() as conn:
        if not conn.execute("SELECT 1 FROM users WHERE id = ?", (user_id,)).fetchone():
            raise HTTPException(status_code=404, detail="User not found")
        target = set(body.channel_ids)
        existing = {
            r["channel_id"]
            for r in conn.execute("SELECT channel_id FROM user_channels WHERE user_id = ?", (user_id,)).fetchall()
        }
        try:
            for cid in existing - target:
                conn.execute("DELETE FROM user_channels WHERE user_id = ? AND channel_id = ?", (user_id, cid))
            for cid in target - existing:
                conn.execute(
                    "INSERT OR IGNORE INTO user_channels (user_id, channel_id, subscribed, min_severity) VALUES (?, ?, 1, 'info')",
                    (user_id, cid),
                )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=400, detail="Invalid channel_id in channel_ids")
        conn.commit()
        return {"status": "updated"}


@app.delete("/api/v1/admin/users/{user_id}")
def admin_delete_user(user_id: int, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, str]:
    if user_id == admin["id"]:
        raise HTTPException(status_code=400, detail="Cannot delete your own admin account")
    with db_conn() as conn:
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
        return {"status": "deleted"}


# --- Admin: Folders ---

@app.get("/api/v1/folders")
def list_folders(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    with db_conn() as conn:
        rows = conn.execute(
            """
            SELECT f.id, f.name,
                   (SELECT COUNT(*) FROM channels c WHERE c.folder = f.name) AS channel_count
            FROM folders f
            ORDER BY LOWER(f.name) ASC, f.id ASC
            """
        ).fetchall()
        return {"folders": [dict(r) for r in rows]}


@app.post("/api/v1/admin/folders")
def admin_create_folder(body: FolderCreateBody, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    name = body.name.strip()[:40]
    if not name:
        raise HTTPException(status_code=400, detail="Folder name cannot be empty")
    with db_conn() as conn:
        if conn.execute("SELECT id FROM folders WHERE LOWER(name) = LOWER(?)", (name,)).fetchone():
            raise HTTPException(status_code=409, detail="Folder already exists")
        cur = conn.execute(
            "INSERT INTO folders (name, created_at) VALUES (?, ?)",
            (name, utc_now_iso()),
        )
        fid = cur.lastrowid
        conn.commit()
        return {"folder": {"id": fid, "name": name, "channel_count": 0}}


@app.delete("/api/v1/admin/folders/{folder_id}")
def admin_delete_folder(folder_id: int, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, str]:
    with db_conn() as conn:
        row = conn.execute("SELECT id, name FROM folders WHERE id = ?", (folder_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Folder not found")
        conn.execute("UPDATE channels SET folder = '' WHERE folder = ?", (row["name"],))
        conn.execute("DELETE FROM folders WHERE id = ?", (folder_id,))
        conn.commit()
        return {"status": "deleted"}


# --- Admin: Channels ---

@app.get("/api/v1/admin/channels")
def admin_list_channels(admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    with db_conn() as conn:
        rows = conn.execute("SELECT * FROM channels ORDER BY id ASC").fetchall()
        return {"channels": [{**dict(r), "signal_fallback": bool(r["signal_fallback"]), "sms_enabled": bool(r["sms_enabled"]) if "sms_enabled" in r.keys() else True} for r in rows]}


@app.post("/api/v1/admin/channels")
def admin_create_channel(body: ChannelCreateBody, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    slug = body.slug.strip().lower()
    if not SLUG_RE.match(slug):
        raise HTTPException(status_code=400, detail="Slug must be lowercase letters, numbers, and hyphens")
    with db_conn() as conn:
        if conn.execute("SELECT id FROM channels WHERE slug = ?", (slug,)).fetchone():
            raise HTTPException(status_code=409, detail="Channel slug already exists")
        folder_name = body.folder.strip()[:40]
        now = utc_now_iso()
        if folder_name:
            conn.execute("INSERT OR IGNORE INTO folders (name, created_at) VALUES (?, ?)", (folder_name, now))
        cur = conn.execute(
            "INSERT INTO channels (slug, name, color, description, signal_fallback, sms_enabled, folder, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                slug,
                body.name.strip()[:40],
                body.color.strip()[:16],
                body.description.strip()[:200],
                1 if body.signal_fallback else 0,
                1 if body.sms_enabled else 0,
                folder_name,
                now,
            ),
        )
        cid = cur.lastrowid
        for ar in conn.execute("SELECT id FROM users WHERE role = 'admin'").fetchall():
            conn.execute(
                "INSERT OR IGNORE INTO user_channels (user_id, channel_id, subscribed, min_severity) VALUES (?, ?, 1, 'info')",
                (ar["id"], cid),
            )
        conn.commit()
        row = conn.execute("SELECT * FROM channels WHERE id = ?", (cid,)).fetchone()
        return {"channel": {**dict(row), "signal_fallback": bool(row["signal_fallback"]), "sms_enabled": bool(row["sms_enabled"]) if "sms_enabled" in row.keys() else True}}


@app.put("/api/v1/admin/channels/{channel_id}")
def admin_update_channel(
    channel_id: int,
    body: ChannelUpdateBody,
    admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    updates: list[str] = []
    params: list[Any] = []
    if body.name is not None:
        n = body.name.strip()[:40]
        if not n:
            raise HTTPException(status_code=400, detail="Channel name cannot be empty")
        updates.append("name = ?")
        params.append(n)
    if body.description is not None:
        updates.append("description = ?")
        params.append(body.description.strip()[:200])
    if body.color is not None:
        c = body.color.strip()
        if not HEX_COLOR_RE.match(c):
            raise HTTPException(status_code=400, detail="color must be a 6-digit hex color (e.g. #FF6B00)")
        updates.append("color = ?")
        params.append(c)
    if body.signal_fallback is not None:
        updates.append("signal_fallback = ?")
        params.append(1 if body.signal_fallback else 0)
    if body.sms_enabled is not None:
        updates.append("sms_enabled = ?")
        params.append(1 if body.sms_enabled else 0)
    if body.folder is not None:
        updates.append("folder = ?")
        params.append(body.folder.strip()[:40])

    with db_conn() as conn:
        existing = conn.execute("SELECT id FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Channel not found")
        if body.folder is not None:
            fname = body.folder.strip()[:40]
            if fname:
                conn.execute("INSERT OR IGNORE INTO folders (name, created_at) VALUES (?, ?)", (fname, utc_now_iso()))
        if updates:
            params.append(channel_id)
            conn.execute(f"UPDATE channels SET {', '.join(updates)} WHERE id = ?", params)
            conn.commit()
        row = conn.execute("SELECT * FROM channels WHERE id = ?", (channel_id,)).fetchone()
        return {"channel": {**dict(row), "signal_fallback": bool(row["signal_fallback"]), "sms_enabled": bool(row["sms_enabled"]) if "sms_enabled" in row.keys() else True}}


@app.delete("/api/v1/admin/channels/{channel_id}")
def admin_delete_channel(channel_id: int, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, str]:
    with db_conn() as conn:
        row = conn.execute("SELECT slug FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Channel not found")
        if row["slug"] == "general":
            raise HTTPException(status_code=400, detail="Cannot delete the default 'general' channel")
        count = conn.execute("SELECT COUNT(*) FROM channels").fetchone()[0]
        if count <= 1:
            raise HTTPException(status_code=400, detail="Cannot delete the last remaining channel")
        conn.execute("DELETE FROM channels WHERE id = ?", (channel_id,))
        conn.commit()
        return {"status": "deleted"}


# --- Admin: Webhook Sources ---

@app.get("/api/v1/admin/sources")
def admin_list_sources(admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    with db_conn() as conn:
        rows = conn.execute(
            """
            SELECT s.id, s.name, s.adapter, s.default_channel_id, s.token_prefix,
                   s.enabled, s.maintenance_mode, s.auto_resolve, s.last_used_at, s.created_at, c.slug AS default_channel_slug
            FROM sources s
            LEFT JOIN channels c ON c.id = s.default_channel_id
            ORDER BY s.id DESC
            """
        ).fetchall()
        return {"sources": [{**dict(r), "enabled": bool(r["enabled"]), "maintenance_mode": bool(r["maintenance_mode"]), "auto_resolve": bool(r["auto_resolve"])} for r in rows]}


@app.post("/api/v1/admin/sources")
def admin_create_source(body: SourceCreateBody, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    adapter = body.adapter.strip().lower()
    if adapter not in ADAPTERS:
        raise HTTPException(status_code=400, detail="Unknown adapter")
    raw_token, token_hash, token_prefix = generate_source_token()
    with db_conn() as conn:
        try:
            cur = conn.execute(
                """
                INSERT INTO sources (name, adapter, default_channel_id, token_hash, token_prefix, enabled, auto_resolve, created_at)
                VALUES (?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (body.name.strip(), adapter, body.default_channel_id, token_hash, token_prefix, 1 if body.auto_resolve else 0, utc_now_iso()),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=400, detail="Invalid default_channel_id")
        conn.commit()
        row = conn.execute(
            """
            SELECT s.id, s.name, s.adapter, s.default_channel_id, s.token_prefix,
                   s.enabled, s.maintenance_mode, s.auto_resolve, s.last_used_at, s.created_at, c.slug AS default_channel_slug
            FROM sources s
            LEFT JOIN channels c ON c.id = s.default_channel_id
            WHERE s.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        return {"source": {**dict(row), "enabled": bool(row["enabled"]), "maintenance_mode": bool(row["maintenance_mode"]), "auto_resolve": bool(row["auto_resolve"])}, "token": raw_token}


@app.put("/api/v1/admin/sources/{source_id}")
def admin_update_source(
    source_id: int,
    body: SourceUpdateBody,
    admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    updates: list[str] = []
    params: list[Any] = []
    if body.name is not None:
        nm = body.name.strip()[:80]
        if not nm:
            raise HTTPException(status_code=400, detail="Source name cannot be empty")
        updates.append("name = ?")
        params.append(nm)
    if body.adapter is not None:
        ad = body.adapter.strip().lower()
        if ad not in ADAPTERS:
            raise HTTPException(status_code=400, detail="Unknown adapter")
        updates.append("adapter = ?")
        params.append(ad)
    if body.default_channel_id is not None:
        updates.append("default_channel_id = ?")
        params.append(body.default_channel_id)
    if body.maintenance_mode is not None:
        updates.append("maintenance_mode = ?")
        params.append(1 if body.maintenance_mode else 0)
    if body.auto_resolve is not None:
        updates.append("auto_resolve = ?")
        params.append(1 if body.auto_resolve else 0)

    with db_conn() as conn:
        row = conn.execute("SELECT id FROM sources WHERE id = ?", (source_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Source not found")
        if updates:
            params.append(source_id)
            try:
                conn.execute(f"UPDATE sources SET {', '.join(updates)} WHERE id = ?", params)
            except sqlite3.IntegrityError:
                raise HTTPException(status_code=400, detail="Invalid default_channel_id")
            conn.commit()
        updated = conn.execute(
            """
            SELECT s.id, s.name, s.adapter, s.default_channel_id, s.token_prefix,
                   s.enabled, s.maintenance_mode, s.auto_resolve, s.last_used_at, s.created_at, c.slug AS default_channel_slug
            FROM sources s
            LEFT JOIN channels c ON c.id = s.default_channel_id
            WHERE s.id = ?
            """,
            (source_id,),
        ).fetchone()
        return {"source": {**dict(updated), "enabled": bool(updated["enabled"]), "maintenance_mode": bool(updated["maintenance_mode"]), "auto_resolve": bool(updated["auto_resolve"])}}


@app.post("/api/v1/admin/sources/{source_id}/rotate")
def admin_rotate_source_token(
    source_id: int,
    admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    raw_token, token_hash, token_prefix = generate_source_token()
    with db_conn() as conn:
        row = conn.execute("SELECT id FROM sources WHERE id = ?", (source_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Source not found")
        conn.execute(
            "UPDATE sources SET token_hash = ?, token_prefix = ? WHERE id = ?",
            (token_hash, token_prefix, source_id),
        )
        conn.commit()
        updated = conn.execute(
            """
            SELECT s.id, s.name, s.adapter, s.default_channel_id, s.token_prefix,
                   s.enabled, s.maintenance_mode, s.auto_resolve, s.last_used_at, s.created_at, c.slug AS default_channel_slug
            FROM sources s
            LEFT JOIN channels c ON c.id = s.default_channel_id
            WHERE s.id = ?
            """,
            (source_id,),
        ).fetchone()
        return {"source": {**dict(updated), "enabled": bool(updated["enabled"]), "maintenance_mode": bool(updated["maintenance_mode"]), "auto_resolve": bool(updated["auto_resolve"])}, "token": raw_token}


@app.delete("/api/v1/admin/sources/{source_id}")
def admin_delete_source(source_id: int, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, str]:
    with db_conn() as conn:
        conn.execute("DELETE FROM sources WHERE id = ?", (source_id,))
        conn.commit()
        return {"status": "deleted"}


# --- Admin: Settings & Signal Backup ---

SMS_SECRET_KEYS = ("sms_client_secret", "sms_api_token", "sms_basic_pass", "sms_twilio_token", "oidc_client_secret")


def _sanitize_settings_for_ui(settings: dict[str, str]) -> dict[str, str]:
    out = dict(settings)
    # Show non-secret env fallbacks in the UI when DB values are empty
    for key, env_val in (
        ("sms_api_url", SMS_API_URL),
        ("sms_token_url", SMS_TOKEN_URL),
        ("sms_client_id", SMS_CLIENT_ID),
        ("sms_scope", SMS_SCOPE),
        ("sms_from_number", SMS_FROM_NUMBER),
        ("sms_to_number", SMS_TO_NUMBER),
    ):
        if not out.get(key) and env_val:
            out[key] = env_val
    out["sms_has_secret"] = "true" if SMS_CLIENT_SECRET else "false"
    out["sms_has_api_token"] = "true" if SMS_API_TOKEN else "false"
    out["sms_has_basic_pass"] = "true" if SMS_BASIC_PASS else "false"
    out["sms_has_twilio_token"] = "true" if SMS_TWILIO_TOKEN else "false"
    out["oidc_has_secret"] = "true" if OIDC_CLIENT_SECRET else "false"
    out["oidc_redirect_uri"] = oidc_redirect_uri()
    for sk in SMS_SECRET_KEYS:
        out.pop(sk, None)
    return out


@app.get("/api/v1/admin/settings")
def admin_get_settings(admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    with db_conn() as conn:
        return {"settings": _sanitize_settings_for_ui(get_settings(conn))}


@app.put("/api/v1/admin/settings")
def admin_update_settings(body: SettingsUpdateBody, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    data = body.model_dump(exclude_none=True)
    if "signal_mode" in data and data["signal_mode"] not in {"off", "fallback", "critical_only", "all"}:
        raise HTTPException(status_code=400, detail="signal_mode must be off, fallback, critical_only, or all")
    if "sms_mode" in data and data["sms_mode"] not in {"off", "fallback", "critical_only", "all"}:
        raise HTTPException(status_code=400, detail="sms_mode must be off, fallback, critical_only, or all")
    if "sms_provider" in data and data["sms_provider"] not in {"generic", "twilio"}:
        raise HTTPException(status_code=400, detail="sms_provider must be generic or twilio")
    if "sms_auth_type" in data and data["sms_auth_type"] not in {"oauth2", "bearer", "basic", "none"}:
        raise HTTPException(status_code=400, detail="sms_auth_type must be oauth2, bearer, basic, or none")
    for uk in ("sms_api_url", "sms_token_url", "oidc_issuer_url"):
        if uk in data and data[uk].strip():
            u = data[uk].strip()
            p = urlparse(u)
            if p.scheme not in ("http", "https") or not p.netloc:
                raise HTTPException(status_code=400, detail=f"{uk} must be http(s) with a valid host")
            data[uk] = u
    if "sms_payload_template" in data and data["sms_payload_template"].strip():
        try:
            parsed = json.loads(data["sms_payload_template"])
            if not isinstance(parsed, (dict, list)):
                raise ValueError("must be object or array")
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid sms_payload_template JSON: {exc}")
    if "message_template" in data and len(data["message_template"]) > 500:
        raise HTTPException(status_code=400, detail="message_template must be 500 characters or less")
    if "app_name" in data and len(data["app_name"].strip()) > 40:
        raise HTTPException(status_code=400, detail="app_name must be 40 characters or less")
    if "app_tagline" in data and len(data["app_tagline"].strip()) > 120:
        raise HTTPException(status_code=400, detail="app_tagline must be 120 characters or less")
    for ck in ("accent_color", "bg_color", "card_color"):
        if ck in data and not HEX_COLOR_RE.match(data[ck].strip()):
            raise HTTPException(status_code=400, detail=f"{ck} must be a 6-digit hex color (e.g. #FF6B00)")
    if "signal_api_url" in data:
        u = data["signal_api_url"].strip()
        p = urlparse(u)
        if p.scheme not in ("http", "https") or not p.netloc:
            raise HTTPException(status_code=400, detail="signal_api_url must be http(s) with a valid host")
        data["signal_api_url"] = u.rstrip("/")
    if "dedup_window_sec" in data:
        try:
            v = int(data["dedup_window_sec"])
            if v < 0:
                raise ValueError()
            data["dedup_window_sec"] = str(v)
        except ValueError:
            raise HTTPException(status_code=400, detail="dedup_window_sec must be an integer >= 0")
    if "retention_days" in data:
        try:
            v = int(data["retention_days"])
            if v < 1:
                raise ValueError()
            data["retention_days"] = str(v)
        except ValueError:
            raise HTTPException(status_code=400, detail="retention_days must be an integer >= 1")

    sms_changed = False
    with db_conn() as conn:
        for k, v in data.items():
            val = str(v).strip()
            if k in SMS_SECRET_KEYS and not val:
                continue
            if k.startswith("sms_"):
                sms_changed = True
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (k, val),
            )
        conn.commit()
        if sms_changed:
            reset_sms_token_cache()
        return {"settings": _sanitize_settings_for_ui(get_settings(conn))}


@app.post("/api/v1/admin/signal/test")
async def admin_test_signal(body: SignalTestBody, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    with db_conn() as conn:
        settings = get_settings(conn)
    recipient = (body.recipient or admin.get("signal_number") or "").strip()
    if not recipient:
        raise HTTPException(status_code=400, detail="Enter a recipient phone number (e.g., +15551234567)")
    ok, info = await send_signal_message(
        settings.get("signal_api_url", ""),
        settings.get("signal_sender_number", ""),
        [recipient],
        body.message,
    )
    if not ok:
        raise HTTPException(status_code=502, detail=f"Signal send failed: {info}")
    return {"status": "sent", "detail": info}


@app.post("/api/v1/admin/sms/test")
async def admin_test_sms(admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    ok, info = await send_sms("SMS test notification.")
    if not ok:
        raise HTTPException(status_code=400, detail=info)
    return {"status": "sent", "detail": info}


# --- Branding (Public Read + Admin Upload) ---

@app.get("/api/v1/brand")
def get_brand() -> dict[str, Any]:
    with db_conn() as conn:
        settings = get_settings(conn)
    logo = _find_brand_logo()
    ver = settings.get("logo_updated_at", "")
    logo_url = f"/api/v1/brand/logo?v={ver}" if logo else None
    return {
        "app_name": settings.get("app_name") or "Rookery",
        "app_tagline": settings.get("app_tagline") or "Self-hosted alert hub and incident routing",
        "accent_color": settings.get("accent_color") or "#FF6B00",
        "bg_color": settings.get("bg_color") or "#000000",
        "card_color": settings.get("card_color") or "#111114",
        "has_logo": logo is not None,
        "logo_url": logo_url,
    }


@app.get("/api/v1/brand/logo")
def get_brand_logo():
    logo = _find_brand_logo()
    if not logo:
        raise HTTPException(status_code=404, detail="No custom logo uploaded")
    ext = logo.suffix.lstrip(".").lower()
    return FileResponse(
        str(logo),
        media_type=LOGO_EXT_MIME.get(ext, "application/octet-stream"),
        headers={
            "Content-Security-Policy": "sandbox",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "public, max-age=3600",
        },
    )


@app.post("/api/v1/admin/brand/logo")
async def upload_brand_logo(request: Request, admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    ctype = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    ext = LOGO_MIME_EXT.get(ctype)
    if not ext:
        raise HTTPException(status_code=400, detail="Unsupported logo type (use PNG, JPEG, WebP, or SVG)")
    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="Empty file")
    if len(body) > MAX_LOGO_BYTES:
        raise HTTPException(status_code=413, detail="Logo must be 2 MB or smaller")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    _clear_brand_logos()
    target = DATA_DIR / f"brand_logo.{ext}"
    target.write_bytes(body)
    ver = utc_now_iso()
    with db_conn() as conn:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('logo_updated_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (ver,),
        )
        conn.commit()
    return {"status": "uploaded", "logo_url": f"/api/v1/brand/logo?v={ver}"}


@app.delete("/api/v1/admin/brand/logo")
def delete_brand_logo(admin: dict[str, Any] = Depends(require_admin)) -> dict[str, str]:
    _clear_brand_logos()
    with db_conn() as conn:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('logo_updated_at', '') ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )
        conn.commit()
    return {"status": "deleted"}


# --- Dynamic PWA Manifest & Persistent Icons ---

_BRAND_FALLBACK_ICONS = {
    "apple-touch-icon.png",
    "favicon-32x32.png",
    "icon-96x96.png",
    "icon-192x192.png",
    "icon-512x512.png",
}


def _serve_icon_file(path: Path) -> FileResponse:
    ext = path.suffix.lstrip(".").lower()
    headers = {
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
    }
    if ext == "svg":
        headers["Content-Security-Policy"] = "sandbox"
    return FileResponse(
        str(path),
        media_type=LOGO_EXT_MIME.get(ext, "application/octet-stream"),
        headers=headers,
    )


@app.get("/manifest.webmanifest")
def get_manifest() -> JSONResponse:
    with db_conn() as conn:
        settings = get_settings(conn)
    app_name = settings.get("app_name") or "Rookery"
    app_tagline = settings.get("app_tagline") or "Self-hosted alert hub and incident routing"
    bg_color = settings.get("bg_color") or "#000000"
    logo = _find_brand_logo()
    ver = settings.get("logo_updated_at", "")
    if logo:
        ext = logo.suffix.lstrip(".").lower()
        mime = LOGO_EXT_MIME.get(ext, "image/png")
        logo_src = f"/api/v1/brand/logo?v={ver}" if ver else "/api/v1/brand/logo"
        icons = [
            {"src": logo_src, "sizes": "192x192", "type": mime, "purpose": "any maskable"},
            {"src": logo_src, "sizes": "512x512", "type": mime, "purpose": "any maskable"},
        ]
    else:
        icons = [
            {"src": "/icons/icon-192x192.png", "sizes": "192x192", "type": "image/png", "purpose": "any maskable"},
            {"src": "/icons/icon-512x512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"},
        ]
    manifest = {
        "name": app_name,
        "short_name": app_name[:12] if len(app_name) > 12 else app_name,
        "description": app_tagline,
        "start_url": "/",
        "scope": "/",
        "display": "standalone",
        "orientation": "portrait-primary",
        "background_color": bg_color,
        "theme_color": bg_color,
        "icons": icons,
    }
    return JSONResponse(
        manifest,
        media_type="application/manifest+json",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/icons/{icon_name:path}")
def get_icon(icon_name: str):
    if not icon_name or ".." in Path(icon_name).parts:
        raise HTTPException(status_code=404, detail="Icon not found")
    # 1. Explicit persistent override under /data/icons/
    custom_root = (DATA_DIR / "icons").resolve()
    custom_file = (custom_root / icon_name).resolve()
    if custom_root in custom_file.parents and custom_file.is_file():
        return _serve_icon_file(custom_file)
    # 2. Fall back to uploaded /data/brand_logo.* for app icons (never badge-96x96.png)
    if icon_name in _BRAND_FALLBACK_ICONS:
        logo = _find_brand_logo()
        if logo and logo.is_file():
            ext = logo.suffix.lstrip(".").lower()
            if icon_name.startswith("icon-") or ext in ("png", "jpg", "webp"):
                return _serve_icon_file(logo)
    # 3. Built-in static fallback
    static_root = (STATIC_DIR / "icons").resolve()
    static_file = (static_root / icon_name).resolve()
    if static_root in static_file.parents and static_file.is_file():
        return _serve_icon_file(static_file)
    raise HTTPException(status_code=404, detail="Icon not found")


# --- Static PWA & SPA Fallback ---

if (STATIC_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(STATIC_DIR / "assets")), name="assets")


@app.get("/{full_path:path}")
def spa_fallback(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API endpoint not found")
    candidate = (STATIC_DIR / full_path).resolve()
    if full_path and STATIC_DIR.resolve() in candidate.parents and candidate.is_file():
        headers = {}
        if full_path in {"sw.js", "manifest.webmanifest", "index.html"}:
            headers["Cache-Control"] = "no-cache"
        return FileResponse(str(candidate), headers=headers)
    index_file = STATIC_DIR / "index.html"
    if index_file.is_file():
        return FileResponse(str(index_file), headers={"Cache-Control": "no-cache"})
    return JSONResponse({"service": "rookery", "message": "Frontend not built yet."})
