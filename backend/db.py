from __future__ import annotations

import json
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from auth import hash_password
from config import (
    ADMIN_PASSWORD_ENV,
    ADMIN_USERNAME,
    DB_PATH,
    OIDC_ADMIN_GROUP,
    OIDC_AUTO_PROVISION,
    OIDC_CLIENT_ID,
    OIDC_DISPLAY_NAME,
    OIDC_ENABLED,
    OIDC_ISSUER_URL,
    OIDC_SCOPES,
    SIGNAL_API_URL_ENV,
    SIGNAL_SENDER_NUMBER_ENV,
    SMS_API_TOKEN,
    SMS_API_URL,
    SMS_CLIENT_ID,
    SMS_ENABLED,
    SMS_FROM_NUMBER,
    SMS_MODE,
    SMS_SCOPE,
    SMS_TOKEN_URL,
    SMS_TO_NUMBER,
    ensure_data_dir,
)

DEFAULT_CHANNELS = [
    ("uptime", "Uptime", "#FF6B00", "Service availability and uptime monitors", 1),
    ("infra", "Infra", "#E5484D", "Hosts, Prometheus Alertmanager, CPU/RAM/disk", 1),
    ("security", "Security", "#F59E0B", "Firewall bans, sign-ins, and security notices", 1),
    ("backups", "Backups", "#3B82F6", "Server and storage backup reports", 1),
    ("updates", "Updates", "#4CC38A", "Container and system update notices", 0),
    ("general", "General", "#A1A1A6", "Catch-all homelab and custom script alerts", 0),
]

DEFAULT_SETTINGS = {
    "signal_enabled": "false",
    "signal_api_url": SIGNAL_API_URL_ENV or "http://signal-api:8080",
    "signal_sender_number": SIGNAL_SENDER_NUMBER_ENV or "",
    "signal_mode": "fallback",  # fallback | critical_only | all
    "sms_enabled": "true" if SMS_ENABLED else "false",
    "sms_provider": "generic",  # generic | twilio
    "sms_auth_type": "oauth2" if SMS_TOKEN_URL else ("bearer" if SMS_API_TOKEN else "none"),
    "sms_api_url": SMS_API_URL,
    "sms_token_url": SMS_TOKEN_URL,
    "sms_client_id": SMS_CLIENT_ID,
    "sms_scope": SMS_SCOPE or "sms:send",
    "sms_basic_user": "",
    "sms_from_number": SMS_FROM_NUMBER,
    "sms_to_number": SMS_TO_NUMBER,
    "sms_payload_template": '{"fromNumber": "{from}", "toNumber": "{to}", "message": "{message}"}',
    "sms_twilio_sid": "",
    "sms_mode": SMS_MODE or "critical_only",  # off | fallback | critical_only | all
    "oidc_enabled": "true" if OIDC_ENABLED else "false",
    "oidc_issuer_url": OIDC_ISSUER_URL,
    "oidc_client_id": OIDC_CLIENT_ID,
    "oidc_scopes": OIDC_SCOPES or "openid email profile",
    "oidc_display_name": OIDC_DISPLAY_NAME or "SSO",
    "oidc_auto_provision": "true" if OIDC_AUTO_PROVISION else "false",
    "oidc_admin_group": OIDC_ADMIN_GROUP,
    "message_template": "[{severity}] #{channel} — {title}\n{message}",
    "dedup_window_sec": "120",
    "retention_days": "90",
    "app_name": "Rookery",
    "app_tagline": "Self-hosted alert hub and incident routing",
    "accent_color": "#FF6B00",
    "bg_color": "#000000",
    "card_color": "#111114",
    "logo_updated_at": "",
}

FETCH_ALERT_SQL = (
    "SELECT a.*, c.slug AS channel_slug, c.name AS channel_name, c.color AS channel_color "
    "FROM alerts a JOIN channels c ON c.id = a.channel_id"
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def get_conn() -> sqlite3.Connection:
    ensure_data_dir()
    conn = sqlite3.connect(str(DB_PATH), timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def db_conn() -> Iterator[sqlite3.Connection]:
    conn = get_conn()
    try:
        yield conn
    finally:
        conn.close()


def init_db() -> str | None:
    """Create schema, enable WAL once, and seed defaults. Returns generated bootstrap password if created."""
    generated_pw: str | None = None
    with db_conn() as conn:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                display_name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'member',
                token_version INTEGER NOT NULL DEFAULT 1,
                signal_number TEXT DEFAULT '',
                quiet_enabled INTEGER NOT NULL DEFAULT 0,
                quiet_start TEXT NOT NULL DEFAULT '22:00',
                quiet_end TEXT NOT NULL DEFAULT '07:00',
                quiet_allow_critical INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS folders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS channels (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                slug TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                color TEXT NOT NULL DEFAULT '#FF6B00',
                description TEXT NOT NULL DEFAULT '',
                signal_fallback INTEGER NOT NULL DEFAULT 0,
                sms_enabled INTEGER NOT NULL DEFAULT 1,
                folder TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS user_channels (
                user_id INTEGER NOT NULL,
                channel_id INTEGER NOT NULL,
                subscribed INTEGER NOT NULL DEFAULT 1,
                min_severity TEXT NOT NULL DEFAULT 'info',
                muted_until TEXT,
                PRIMARY KEY (user_id, channel_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS sources (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                adapter TEXT NOT NULL DEFAULT 'generic',
                default_channel_id INTEGER,
                token_hash TEXT NOT NULL UNIQUE,
                token_prefix TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                maintenance_mode INTEGER NOT NULL DEFAULT 0,
                auto_resolve INTEGER NOT NULL DEFAULT 1,
                last_used_at TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (default_channel_id) REFERENCES channels(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS alerts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                channel_id INTEGER NOT NULL,
                source_id INTEGER,
                source_name TEXT NOT NULL DEFAULT 'manual',
                title TEXT NOT NULL,
                message TEXT NOT NULL DEFAULT '',
                severity TEXT NOT NULL DEFAULT 'info',
                status TEXT NOT NULL DEFAULT 'firing',
                external_key TEXT,
                url TEXT,
                tags_json TEXT NOT NULL DEFAULT '[]',
                would_notify TEXT NOT NULL DEFAULT '',
                occurrence_count INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                acked_at TEXT,
                acked_by TEXT,
                resolved_at TEXT,
                FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
                FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE SET NULL
            );

            CREATE INDEX IF NOT EXISTS idx_alerts_channel_created ON alerts(channel_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_alerts_status_severity ON alerts(status, severity);
            CREATE INDEX IF NOT EXISTS idx_alerts_external_key ON alerts(external_key);

            CREATE TABLE IF NOT EXISTS ignored_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                channel_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                external_key TEXT,
                created_by TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_ignored_channel_title ON ignored_rules(channel_id, title);
            CREATE INDEX IF NOT EXISTS idx_ignored_channel_key ON ignored_rules(channel_id, external_key);

            CREATE TABLE IF NOT EXISTS push_subscriptions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                endpoint TEXT NOT NULL UNIQUE,
                p256dh TEXT NOT NULL,
                auth TEXT NOT NULL,
                device_label TEXT NOT NULL DEFAULT 'Device',
                user_agent TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                last_success_at TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS alert_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                channel_id INTEGER,
                match_text TEXT NOT NULL,
                override_severity TEXT NOT NULL DEFAULT '',
                push_action TEXT NOT NULL DEFAULT 'default',
                sms_action TEXT NOT NULL DEFAULT 'default',
                signal_action TEXT NOT NULL DEFAULT 'default',
                created_at TEXT NOT NULL,
                FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS passkeys (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                credential_id TEXT NOT NULL UNIQUE,
                public_key BLOB NOT NULL,
                sign_count INTEGER NOT NULL DEFAULT 0,
                label TEXT NOT NULL DEFAULT 'Passkey',
                transports_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL,
                last_used_at TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys(user_id);
            """
        )

        # Safe migrations for existing DBs
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "token_version" not in cols:
            conn.execute("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1")
        if "oidc_sub" not in cols:
            conn.execute("ALTER TABLE users ADD COLUMN oidc_sub TEXT")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_oidc_sub ON users(oidc_sub) WHERE oidc_sub IS NOT NULL")
        ch_cols = {r["name"] for r in conn.execute("PRAGMA table_info(channels)").fetchall()}
        if "folder" not in ch_cols:
            conn.execute("ALTER TABLE channels ADD COLUMN folder TEXT NOT NULL DEFAULT ''")
        if "sms_enabled" not in ch_cols:
            conn.execute("ALTER TABLE channels ADD COLUMN sms_enabled INTEGER NOT NULL DEFAULT 1")
        src_cols = {r["name"] for r in conn.execute("PRAGMA table_info(sources)").fetchall()}
        if "maintenance_mode" not in src_cols:
            conn.execute("ALTER TABLE sources ADD COLUMN maintenance_mode INTEGER NOT NULL DEFAULT 0")
        if "auto_resolve" not in src_cols:
            conn.execute("ALTER TABLE sources ADD COLUMN auto_resolve INTEGER NOT NULL DEFAULT 1")
        al_cols = {r["name"] for r in conn.execute("PRAGMA table_info(alerts)").fetchall()}
        if "would_notify" not in al_cols:
            conn.execute("ALTER TABLE alerts ADD COLUMN would_notify TEXT NOT NULL DEFAULT ''")
        ar_cols = {r["name"] for r in conn.execute("PRAGMA table_info(alert_rules)").fetchall()}
        if "push_action" not in ar_cols:
            conn.execute("ALTER TABLE alert_rules ADD COLUMN push_action TEXT NOT NULL DEFAULT 'default'")
        now = utc_now_iso()
        conn.execute(
            "INSERT OR IGNORE INTO folders (name, created_at) SELECT DISTINCT folder, ? FROM channels WHERE folder != ''",
            (now,),
        )

        now = utc_now_iso()
        for slug, name, color, desc, sig in DEFAULT_CHANNELS:
            conn.execute(
                """
                INSERT OR IGNORE INTO channels (slug, name, color, description, signal_fallback, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (slug, name, color, desc, sig, now),
            )

        for k, v in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (k, v),
            )
        conn.execute(
            "DELETE FROM settings WHERE key IN ('sms_client_secret', 'sms_api_token', 'sms_basic_pass', 'sms_twilio_token', 'oidc_client_secret')"
        )

        user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if user_count == 0:
            pw = ADMIN_PASSWORD_ENV or secrets.token_urlsafe(14)
            if not ADMIN_PASSWORD_ENV:
                generated_pw = pw
            cur = conn.execute(
                """
                INSERT INTO users (username, display_name, password_hash, role, created_at)
                VALUES (?, ?, ?, 'admin', ?)
                """,
                (ADMIN_USERNAME, ADMIN_USERNAME.capitalize(), hash_password(pw), now),
            )
            admin_id = cur.lastrowid
            for r in conn.execute("SELECT id FROM channels").fetchall():
                conn.execute(
                    """
                    INSERT OR IGNORE INTO user_channels (user_id, channel_id, subscribed, min_severity)
                    VALUES (?, ?, 1, 'info')
                    """,
                    (admin_id, r["id"]),
                )

        conn.commit()
    return generated_pw


def get_settings(conn: sqlite3.Connection) -> dict[str, str]:
    rows = conn.execute("SELECT key, value FROM settings").fetchall()
    data = dict(DEFAULT_SETTINGS)
    for r in rows:
        data[r["key"]] = r["value"]
    return data


def serialize_alert(row: sqlite3.Row, channel: dict[str, Any] | None = None) -> dict[str, Any]:
    tags: list[str] = []
    try:
        parsed = json.loads(row["tags_json"] or "[]")
        if isinstance(parsed, list):
            tags = [str(t) for t in parsed]
    except Exception:
        pass

    keys = row.keys()
    return {
        "id": row["id"],
        "channel_id": row["channel_id"],
        "channel_slug": channel["slug"] if channel else (row["channel_slug"] if "channel_slug" in keys else ""),
        "channel_name": channel["name"] if channel else (row["channel_name"] if "channel_name" in keys else ""),
        "channel_color": channel["color"] if channel else (row["channel_color"] if "channel_color" in keys else "#FF6B00"),
        "source_id": row["source_id"],
        "source_name": row["source_name"],
        "title": row["title"],
        "message": row["message"],
        "severity": row["severity"],
        "status": row["status"],
        "external_key": row["external_key"],
        "url": row["url"],
        "tags": tags,
        "would_notify": row["would_notify"] if "would_notify" in keys else "",
        "occurrence_count": row["occurrence_count"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "acked_at": row["acked_at"],
        "acked_by": row["acked_by"],
        "resolved_at": row["resolved_at"],
    }


def serialize_user(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "username": row["username"],
        "display_name": row["display_name"],
        "role": row["role"],
        "signal_number": row["signal_number"] or "",
        "quiet_enabled": bool(row["quiet_enabled"]),
        "quiet_start": row["quiet_start"],
        "quiet_end": row["quiet_end"],
        "quiet_allow_critical": bool(row["quiet_allow_critical"]),
        "created_at": row["created_at"],
    }
