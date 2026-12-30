from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

import httpx
from pywebpush import WebPushException, webpush

from config import (
    SMS_API_TOKEN,
    SMS_API_URL,
    SMS_BASIC_PASS,
    SMS_CLIENT_ID,
    SMS_CLIENT_SECRET,
    SMS_ENABLED,
    SMS_FROM_NUMBER,
    SMS_MODE,
    SMS_SCOPE,
    SMS_TOKEN_URL,
    SMS_TO_NUMBER,
    SMS_TWILIO_TOKEN,
    TZ_NAME,
    VAPID_SUBJECT,
)
from db import db_conn, get_settings, serialize_alert, utc_now_iso
from vapid import get_vapid_private_key

logger = logging.getLogger("rookery.delivery")

SEVERITY_RANK = {"info": 0, "warn": 1, "critical": 2}
DEFAULT_MESSAGE_TEMPLATE = "[{severity}] #{channel} — {title}\n{message}"
_PLACEHOLDER_RE = re.compile(r"\{([a-z_]+)\}")
_last_prune_day: str = ""
_sms_token: str | None = None
_sms_token_exp: float = 0.0
_sms_lock = asyncio.Lock()


def format_alert_message(
    template: str,
    alert: dict[str, Any],
    channel: dict[str, Any],
    max_msg: int = 400,
) -> str:
    values = {
        "severity": str(alert.get("severity", "info")).upper(),
        "channel": str(channel.get("name", "")),
        "source": str(alert.get("source_name", "")),
        "title": str(alert.get("title", "")),
        "message": str(alert.get("message", ""))[:max_msg],
        "url": str(alert.get("url") or ""),
    }
    tpl = template or DEFAULT_MESSAGE_TEMPLATE
    return _PLACEHOLDER_RE.sub(lambda m: values.get(m.group(1), m.group(0)), tpl).strip()


class SSEHub:
    """In-memory Server-Sent Events pub/sub hub."""

    def __init__(self) -> None:
        self._subscribers: set[tuple[asyncio.Queue[str], int, str]] = set()

    def subscribe(self, user_id: int, role: str) -> tuple[asyncio.Queue[str], int, str]:
        q: asyncio.Queue[str] = asyncio.Queue(maxsize=100)
        entry = (q, user_id, role)
        self._subscribers.add(entry)
        return entry

    def unsubscribe(self, entry: tuple[asyncio.Queue[str], int, str]) -> None:
        self._subscribers.discard(entry)

    async def broadcast(
        self,
        event: str,
        payload: dict[str, Any],
        allowed_user_ids: set[int] | None = None,
    ) -> None:
        msg = f"event: {event}\ndata: {json.dumps(payload)}\n\n"
        for q, uid, role in list(self._subscribers):
            if allowed_user_ids is not None and role != "admin" and uid not in allowed_user_ids:
                continue
            try:
                q.put_nowait(msg)
            except asyncio.QueueFull:
                pass


sse_hub = SSEHub()


def _safe_url(val: str | None) -> str | None:
    if not val:
        return None
    s = val.strip()
    if s.startswith("/") and not s.startswith("//"):
        return s[:1000]
    parsed = urlparse(s)
    if parsed.scheme in ("http", "https") and parsed.netloc:
        return s[:1000]
    return None


def _is_in_quiet_hours(start_str: str, end_str: str) -> bool:
    try:
        tz = ZoneInfo(TZ_NAME)
    except Exception:
        logger.warning("Unknown timezone %r; falling back to UTC for quiet hours", TZ_NAME)
        tz = timezone.utc
    now = datetime.now(tz)
    cur = now.hour * 60 + now.minute
    try:
        sh, sm = (int(x) for x in start_str.split(":", 1))
        eh, em = (int(x) for x in end_str.split(":", 1))
    except Exception:
        return False
    start_m = sh * 60 + sm
    end_m = eh * 60 + em
    if start_m == end_m:
        return False
    if start_m < end_m:
        return start_m <= cur < end_m
    return cur >= start_m or cur < end_m


def _is_muted(muted_until: str | None) -> bool:
    if not muted_until:
        return False
    try:
        dt = datetime.fromisoformat(muted_until)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt > datetime.now(timezone.utc)
    except Exception:
        return False


def get_channel_user_ids(channel_id: int) -> set[int]:
    with db_conn() as conn:
        rows = conn.execute(
            "SELECT user_id FROM user_channels WHERE channel_id = ?",
            (channel_id,),
        ).fetchall()
        return {int(r["user_id"]) for r in rows}


def _send_single_webpush(sub: dict[str, Any], payload_str: str) -> tuple[bool, int | None]:
    try:
        webpush(
            subscription_info={
                "endpoint": sub["endpoint"],
                "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]},
            },
            data=payload_str,
            vapid_private_key=get_vapid_private_key(),
            vapid_claims={"sub": VAPID_SUBJECT},
            ttl=86400,
            timeout=10,
        )
        return True, 201
    except WebPushException as exc:
        status_code = exc.response.status_code if exc.response is not None else None
        logger.warning("WebPush failed (status=%s) for %s: %s", status_code, sub["endpoint"][:60], exc)
        return False, status_code
    except Exception as exc:
        logger.warning("WebPush unexpected error: %s", exc)
        return False, None


async def send_webpush_to_subscriptions(
    subs: list[dict[str, Any]],
    payload: dict[str, Any],
) -> tuple[int, int]:
    """Send a Web Push notification concurrently to subscriptions. Returns (sent, failed)."""
    if not subs:
        return 0, 0
    payload_str = json.dumps(payload)
    results = await asyncio.gather(
        *(asyncio.to_thread(_send_single_webpush, sub, payload_str) for sub in subs)
    )
    sent = 0
    failed = 0
    stale_ids: list[int] = []
    ok_ids: list[int] = []

    for sub, (ok, status_code) in zip(subs, results):
        if ok:
            sent += 1
            ok_ids.append(sub["id"])
        else:
            failed += 1
            if status_code in (404, 410):
                stale_ids.append(sub["id"])

    if stale_ids or ok_ids:
        with db_conn() as conn:
            now = utc_now_iso()
            for sid in ok_ids:
                conn.execute("UPDATE push_subscriptions SET last_success_at = ? WHERE id = ?", (now, sid))
            for sid in stale_ids:
                conn.execute("DELETE FROM push_subscriptions WHERE id = ?", (sid,))
            conn.commit()
    return sent, failed


async def send_signal_message(
    signal_api_url: str,
    sender_number: str,
    recipients: list[str],
    message: str,
) -> tuple[bool, str]:
    if not signal_api_url or not sender_number or not recipients:
        return False, "Signal API URL, sender number, or recipients missing"
    parsed = urlparse(signal_api_url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return False, "Signal API URL must be http(s) with a valid host"
    endpoint = f"{signal_api_url.rstrip('/')}/v2/send"
    body = {
        "message": message,
        "number": sender_number,
        "recipients": recipients,
    }
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(endpoint, json=body)
            if 200 <= resp.status_code < 300:
                return True, f"Sent to {len(recipients)} recipient(s)"
            return False, f"HTTP {resp.status_code}: {resp.text[:240]}"
    except Exception as exc:
        return False, str(exc)


def reset_sms_token_cache() -> None:
    global _sms_token, _sms_token_exp
    _sms_token = None
    _sms_token_exp = 0.0


def _render_json_payload(template_str: str, frm: str, to: str, msg: str) -> tuple[Any, str]:
    raw = (template_str or "").strip() or '{"fromNumber": "{from}", "toNumber": "{to}", "message": "{message}"}'
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        return None, f"Invalid SMS JSON payload template: {exc}"
    if not isinstance(parsed, (dict, list)):
        return None, "SMS JSON payload template must be an object or array"
    vals = {"from": frm, "to": to, "message": msg}

    def _sub(node: Any) -> Any:
        if isinstance(node, str):
            return _PLACEHOLDER_RE.sub(lambda m: vals.get(m.group(1), m.group(0)), node)
        if isinstance(node, list):
            return [_sub(x) for x in node]
        if isinstance(node, dict):
            return {k: _sub(v) for k, v in node.items()}
        return node

    return _sub(parsed), ""


async def _get_sms_token(
    client: httpx.AsyncClient,
    token_url: str,
    client_id: str,
    client_secret: str,
    scope: str,
    force_refresh: bool = False,
) -> tuple[str | None, str]:
    global _sms_token, _sms_token_exp
    async with _sms_lock:
        if not force_refresh and _sms_token and time.monotonic() < _sms_token_exp:
            return _sms_token, ""
        parsed = urlparse(token_url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return None, "SMS token URL must be http(s) with a valid host"
        try:
            data: dict[str, str] = {
                "grant_type": "client_credentials",
                "client_id": client_id,
                "client_secret": client_secret,
            }
            if scope:
                data["scope"] = scope
            resp = await client.post(token_url, data=data)
            if not (200 <= resp.status_code < 300):
                return None, f"Token HTTP {resp.status_code}: {resp.text[:240]}"
            body = resp.json()
            token = body.get("access_token")
            if not token:
                return None, "Token response missing access_token"
            expires_in = int(body.get("expires_in") or 300)
            _sms_token = token
            _sms_token_exp = time.monotonic() + max(30, expires_in - 60)
            return token, ""
        except Exception as exc:
            return None, str(exc)


async def send_sms(
    message: str,
    to_number: str | None = None,
    settings: dict[str, str] | None = None,
) -> tuple[bool, str]:
    if settings is None:
        with db_conn() as conn:
            settings = get_settings(conn)

    provider = (settings.get("sms_provider") or "generic").strip().lower()
    frm = (settings.get("sms_from_number") or SMS_FROM_NUMBER).strip()
    target = (to_number or settings.get("sms_to_number") or SMS_TO_NUMBER).strip()
    if not (frm and target):
        return False, "SMS from number or to number missing"

    if provider == "twilio":
        sid = (settings.get("sms_twilio_sid") or "").strip()
        tok = SMS_TWILIO_TOKEN
        if not (sid and tok):
            return False, "Twilio Account SID or SMS_TWILIO_TOKEN (.env) missing"
        endpoint = f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json"
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    endpoint,
                    data={"From": frm, "To": target, "Body": message},
                    auth=(sid, tok),
                )
                if 200 <= resp.status_code < 300:
                    return True, f"Sent SMS to {target}"
                return False, f"Twilio HTTP {resp.status_code}: {resp.text[:240]}"
        except Exception as exc:
            return False, str(exc)

    api_url = (settings.get("sms_api_url") or SMS_API_URL).strip()
    if not api_url:
        return False, "SMS API URL missing"
    parsed = urlparse(api_url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return False, "SMS API URL must be http(s) with a valid host"

    payload, err = _render_json_payload(settings.get("sms_payload_template") or "", frm, target, message)
    if err:
        return False, err

    auth_type = (settings.get("sms_auth_type") or "").strip().lower()
    token_url = (settings.get("sms_token_url") or SMS_TOKEN_URL).strip()
    client_id = (settings.get("sms_client_id") or SMS_CLIENT_ID).strip()
    client_secret = SMS_CLIENT_SECRET
    scope = (settings.get("sms_scope") or SMS_SCOPE).strip()
    static_token = SMS_API_TOKEN
    basic_user = (settings.get("sms_basic_user") or "").strip()
    basic_pass = SMS_BASIC_PASS
    if not auth_type:
        auth_type = "oauth2" if token_url else ("bearer" if static_token else "none")

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            if auth_type == "oauth2":
                if not (token_url and client_id and client_secret):
                    return False, "OAuth2 token URL, client ID, or client secret missing"
                for attempt in range(2):
                    token, terr = await _get_sms_token(
                        client, token_url, client_id, client_secret, scope, force_refresh=(attempt == 1)
                    )
                    if not token:
                        return False, terr
                    resp = await client.post(
                        api_url,
                        json=payload,
                        headers={"Authorization": f"Bearer {token}"},
                    )
                    if resp.status_code == 401 and attempt == 0:
                        continue
                    if 200 <= resp.status_code < 300:
                        return True, f"Sent SMS to {target}"
                    return False, f"HTTP {resp.status_code}: {resp.text[:240]}"
                return False, "HTTP 401 after token refresh"

            headers: dict[str, str] = {}
            auth_pair: tuple[str, str] | None = None
            if auth_type == "bearer" and static_token:
                headers["Authorization"] = f"Bearer {static_token}"
            elif auth_type == "basic" and basic_user:
                auth_pair = (basic_user, basic_pass)

            resp = await client.post(api_url, json=payload, headers=headers, auth=auth_pair)
            if 200 <= resp.status_code < 300:
                return True, f"Sent SMS to {target}"
            return False, f"HTTP {resp.status_code}: {resp.text[:240]}"
    except Exception as exc:
        return False, str(exc)


def match_alert_rule(channel_id: int, title: str, message: str) -> dict[str, Any] | None:
    """Return highest-priority matching routing rule (channel-specific before global)."""
    haystack = f"{title} {message}".lower()
    with db_conn() as conn:
        rows = conn.execute(
            """
            SELECT * FROM alert_rules
            WHERE channel_id IS NULL OR channel_id = ?
            ORDER BY (channel_id IS NULL) ASC, id DESC
            """,
            (channel_id,),
        ).fetchall()
    for r in rows:
        needle = (r["match_text"] or "").strip().lower()
        if needle and needle in haystack:
            return dict(r)
    return None


async def dispatch_alert_notifications(
    alert: dict[str, Any],
    channel: dict[str, Any],
    deduped: bool = False,
    maintenance: bool = False,
) -> None:
    """Fan out SSE, Web Push, and optional Signal backup for an alert."""
    with db_conn() as conn:
        settings = get_settings(conn)
        rows = conn.execute(
            """
            SELECT u.*,
                   COALESCE(uc.subscribed, 1) AS subscribed,
                   COALESCE(uc.min_severity, 'info') AS min_severity,
                   uc.muted_until
            FROM users u
            LEFT JOIN user_channels uc ON uc.user_id = u.id AND uc.channel_id = ?
            WHERE u.role = 'admin' OR uc.user_id IS NOT NULL
            """,
            (channel["id"],),
        ).fetchall()

        allowed_uids = {int(r["id"]) for r in rows}

        # Deduplicated repeats update open PWAs silently without spamming push/Signal
        if deduped:
            await sse_hub.broadcast("alert_update", alert, allowed_user_ids=allowed_uids)
            return

        notify_uids: list[int] = []
        signal_recipients: list[str] = []
        severity = alert["severity"]
        alert_rank = SEVERITY_RANK.get(severity, 0)
        is_resolved = alert["status"] == "resolved"

        for r in rows:
            if not r["subscribed"]:
                continue
            min_rank = SEVERITY_RANK.get(r["min_severity"], 0)
            if not is_resolved and alert_rank < min_rank:
                continue
            if _is_muted(r["muted_until"]):
                continue
            if r["quiet_enabled"] and _is_in_quiet_hours(r["quiet_start"], r["quiet_end"]):
                if not (r["quiet_allow_critical"] and severity == "critical"):
                    continue

            notify_uids.append(int(r["id"]))
            sig_num = (r["signal_number"] or "").strip()
            if sig_num:
                signal_recipients.append(sig_num)

        target_push_subs: list[dict[str, Any]] = []
        if notify_uids:
            placeholders = ",".join("?" for _ in notify_uids)
            subs = conn.execute(
                f"SELECT * FROM push_subscriptions WHERE user_id IN ({placeholders})",
                notify_uids,
            ).fetchall()
            target_push_subs = [dict(s) for s in subs]

    # 1. Real-time SSE update for open PWAs
    await sse_hub.broadcast("alert", alert, allowed_user_ids=allowed_uids)

    msg_tpl = settings.get("message_template") or DEFAULT_MESSAGE_TEMPLATE
    rule = match_alert_rule(channel["id"], alert["title"], alert["message"])
    push_action = (rule or {}).get("push_action") or "default"
    sig_action = (rule or {}).get("signal_action") or "default"
    sms_action = (rule or {}).get("sms_action") or "default"

    should_send_push = bool(target_push_subs) and not is_resolved and push_action != "suppress"

    # Compute Signal decision
    signal_enabled = settings.get("signal_enabled", "false").lower() == "true"
    should_send_signal = False
    if signal_enabled and signal_recipients and not is_resolved:
        if sig_action == "suppress":
            should_send_signal = False
        elif sig_action == "force":
            should_send_signal = True
        else:
            mode = settings.get("signal_mode", "fallback")
            should_send_signal = (
                mode == "all"
                or (mode == "critical_only" and severity == "critical")
                or (mode == "fallback" and not should_send_push and bool(channel.get("signal_fallback", 0)))
            )

    # Compute SMS decision
    sms_enabled = (settings.get("sms_enabled") or ("true" if SMS_ENABLED else "false")).lower() == "true"
    sms_to = (settings.get("sms_to_number") or SMS_TO_NUMBER).strip()
    sms_mode = (settings.get("sms_mode") or SMS_MODE or "critical_only").lower()
    ch_sms_on = bool(channel.get("sms_enabled", 1))
    should_send_sms = False
    if sms_enabled and sms_to and sms_mode != "off" and notify_uids and not is_resolved:
        if sms_action == "suppress":
            should_send_sms = False
        elif sms_action == "force":
            should_send_sms = True
        elif ch_sms_on:
            should_send_sms = (
                sms_mode == "all"
                or (sms_mode == "critical_only" and severity == "critical")
                or (sms_mode == "fallback" and not should_send_push)
            )

    # Configuration mode: record what would have been sent, hold Push, SMS & Signal
    if maintenance and not is_resolved:
        would: list[str] = []
        if should_send_push:
            would.append("Push")
        if should_send_sms:
            would.append("SMS")
        if should_send_signal:
            would.append("Signal")
        marker = f"maintenance:{','.join(would) if would else 'none'}"
        with db_conn() as conn:
            conn.execute("UPDATE alerts SET would_notify = ? WHERE id = ?", (marker, alert["id"]))
            conn.commit()
        alert["would_notify"] = marker
        await sse_hub.broadcast("alert_update", alert, allowed_user_ids=allowed_uids)
        return

    # 2. Concurrent Web Push (VAPID)
    sent = 0
    if should_send_push:
        push_payload = {
            "id": alert["id"],
            "title": alert["title"],
            "body": alert["message"][:240] or f"#{channel['name']}",
            "severity": severity,
            "status": alert["status"],
            "channel_slug": channel["slug"],
            "channel_name": channel["name"],
            "url": f"/?channel={channel['slug']}",
            "tag": alert.get("external_key") or f"rookery-alert-{alert['id']}",
        }
        sent, _ = await send_webpush_to_subscriptions(target_push_subs, push_payload)

    # Re-evaluate fallback transports if Push failed to deliver to any device
    if sent == 0 and should_send_push and not is_resolved:
        if signal_enabled and signal_recipients and sig_action == "default" and settings.get("signal_mode", "fallback") == "fallback" and bool(channel.get("signal_fallback", 0)):
            should_send_signal = True
        if sms_enabled and sms_to and sms_mode == "fallback" and sms_action == "default" and ch_sms_on and notify_uids:
            should_send_sms = True

    # 3. Optional Signal delivery
    if should_send_signal:
        sig_msg = format_alert_message(msg_tpl, alert, channel, max_msg=600)
        ok, info = await send_signal_message(
            settings.get("signal_api_url", ""),
            settings.get("signal_sender_number", ""),
            signal_recipients,
            sig_msg,
        )
        if not ok:
            logger.warning("Signal send failed: %s", info)

    # 4. Optional SMS gateway
    if should_send_sms:
        sms_msg = format_alert_message(msg_tpl, alert, channel, max_msg=400)
        ok, info = await send_sms(sms_msg, to_number=sms_to, settings=settings)
        if not ok:
            logger.warning("SMS send failed: %s", info)


def prune_old_alerts() -> int:
    with db_conn() as conn:
        try:
            settings = get_settings(conn)
            days = max(1, int(settings.get("retention_days", "90") or "90"))
            cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).replace(microsecond=0).isoformat()
            cur = conn.execute("DELETE FROM alerts WHERE created_at < ?", (cutoff,))
            conn.commit()
            return cur.rowcount or 0
        except Exception:
            return 0


def ingest_alert(
    channel_slug: str,
    title: str,
    message: str,
    severity: str,
    status: str,
    source_id: int | None,
    source_name: str,
    external_key: str | None = None,
    url: str | None = None,
    tags: list[str] | None = None,
) -> tuple[dict[str, Any], dict[str, Any], bool]:
    """Store, deduplicate, or auto-resolve an alert. Returns (alert, channel, deduped)."""
    global _last_prune_day
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    if _last_prune_day != today:
        _last_prune_day = today
        prune_old_alerts()

    safe_url = _safe_url(url)

    with db_conn() as conn:
        now = utc_now_iso()
        ch = conn.execute("SELECT * FROM channels WHERE slug = ?", (channel_slug,)).fetchone()
        if not ch:
            ch = conn.execute("SELECT * FROM channels WHERE slug = 'general'").fetchone()
        if not ch:
            ch = conn.execute("SELECT * FROM channels ORDER BY id ASC LIMIT 1").fetchone()
        if not ch:
            raise RuntimeError("No channels exist in database")
        ch_dict = dict(ch)

        # Apply routing rule severity override before dedup/insert
        rule = match_alert_rule(ch_dict["id"], title, message)
        if rule and rule.get("override_severity") in SEVERITY_RANK:
            severity = rule["override_severity"]

        # Auto-resolve existing open alert scoped to channel/source
        if status == "resolved" and external_key:
            if source_id is not None:
                existing = conn.execute(
                    """
                    SELECT * FROM alerts
                    WHERE external_key = ? AND channel_id = ? AND source_id = ? AND status IN ('firing', 'acked')
                    ORDER BY id DESC LIMIT 1
                    """,
                    (external_key, ch_dict["id"], source_id),
                ).fetchone()
            else:
                existing = conn.execute(
                    """
                    SELECT * FROM alerts
                    WHERE external_key = ? AND channel_id = ? AND status IN ('firing', 'acked')
                    ORDER BY id DESC LIMIT 1
                    """,
                    (external_key, ch_dict["id"]),
                ).fetchone()
            if existing:
                conn.execute(
                    """
                    UPDATE alerts
                    SET status = 'resolved', resolved_at = ?, updated_at = ?, message = ?
                    WHERE id = ?
                    """,
                    (now, now, message or existing["message"], existing["id"]),
                )
                conn.commit()
                updated = conn.execute("SELECT * FROM alerts WHERE id = ?", (existing["id"],)).fetchone()
                actual_ch = conn.execute("SELECT * FROM channels WHERE id = ?", (updated["channel_id"],)).fetchone()
                actual_ch_dict = dict(actual_ch) if actual_ch else ch_dict
                return serialize_alert(updated, actual_ch_dict), actual_ch_dict, False

        # Deduplicate repeated firing alerts within dedup window
        settings = get_settings(conn)
        try:
            dedup_sec = max(0, int(settings.get("dedup_window_sec", "120") or "120"))
        except ValueError:
            dedup_sec = 120
        if status == "firing" and dedup_sec > 0:
            cutoff = (datetime.now(timezone.utc) - timedelta(seconds=dedup_sec)).replace(microsecond=0).isoformat()
            if external_key:
                dup = conn.execute(
                    """
                    SELECT * FROM alerts
                    WHERE external_key = ? AND channel_id = ? AND status = 'firing' AND updated_at >= ?
                    ORDER BY id DESC LIMIT 1
                    """,
                    (external_key, ch_dict["id"], cutoff),
                ).fetchone()
            else:
                dup = conn.execute(
                    """
                    SELECT * FROM alerts
                    WHERE channel_id = ? AND title = ? AND status = 'firing' AND updated_at >= ?
                    ORDER BY id DESC LIMIT 1
                    """,
                    (ch_dict["id"], title, cutoff),
                ).fetchone()
            if dup:
                conn.execute(
                    """
                    UPDATE alerts
                    SET occurrence_count = occurrence_count + 1, updated_at = ?, message = ?
                    WHERE id = ?
                    """,
                    (now, message or dup["message"], dup["id"]),
                )
                conn.commit()
                updated = conn.execute("SELECT * FROM alerts WHERE id = ?", (dup["id"],)).fetchone()
                return serialize_alert(updated, ch_dict), ch_dict, True

        cur = conn.execute(
            """
            INSERT INTO alerts (
                channel_id, source_id, source_name, title, message, severity, status,
                external_key, url, tags_json, created_at, updated_at, resolved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                ch_dict["id"],
                source_id,
                source_name,
                title,
                message,
                severity if severity in SEVERITY_RANK else "info",
                "resolved" if status == "resolved" else "firing",
                external_key,
                safe_url,
                json.dumps(tags or []),
                now,
                now,
                now if status == "resolved" else None,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM alerts WHERE id = ?", (cur.lastrowid,)).fetchone()
        return serialize_alert(row, ch_dict), ch_dict, False


def is_ignored_alert(channel_slug: str, title: str, external_key: str | None) -> bool:
    with db_conn() as conn:
        ch = conn.execute("SELECT id FROM channels WHERE slug = ?", (channel_slug,)).fetchone()
        if not ch:
            ch = conn.execute("SELECT id FROM channels WHERE slug = 'general'").fetchone()
        if not ch:
            return False
        if external_key:
            hit = conn.execute(
                """
                SELECT 1 FROM ignored_rules
                WHERE channel_id = ? AND (title = ? OR (external_key IS NOT NULL AND external_key != '' AND external_key = ?))
                LIMIT 1
                """,
                (ch["id"], title, external_key),
            ).fetchone()
        else:
            hit = conn.execute(
                "SELECT 1 FROM ignored_rules WHERE channel_id = ? AND title = ? LIMIT 1",
                (ch["id"], title),
            ).fetchone()
        return hit is not None
