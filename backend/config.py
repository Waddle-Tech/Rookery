from __future__ import annotations

import os
import secrets
from pathlib import Path

DATA_DIR = Path(os.getenv("DATA_DIR", "/data"))
DB_PATH = DATA_DIR / "rookery.db"
JWT_SECRET_FILE = DATA_DIR / "jwt.secret"
VAPID_FILE = DATA_DIR / "vapid.json"

APP_URL = os.getenv("APP_URL", "http://localhost:8000").rstrip("/")
VAPID_SUBJECT = os.getenv("VAPID_SUBJECT", "mailto:alerts@example.com")
ADMIN_USERNAME = os.getenv("ADMIN_USERNAME", "admin").strip().lower()
ADMIN_PASSWORD_ENV = os.getenv("ADMIN_PASSWORD", "")

TZ_NAME = os.getenv("TZ", "UTC")
COOKIE_NAME = "rookery_session"
COOKIE_MAX_AGE = 60 * 60 * 24 * 30  # 30 days
COOKIE_SECURE = os.getenv(
    "COOKIE_SECURE",
    "true" if APP_URL.startswith("https://") else "false",
).lower() == "true"

SIGNAL_API_URL_ENV = os.getenv("SIGNAL_API_URL", "http://signal-api:8080").rstrip("/")
SIGNAL_SENDER_NUMBER_ENV = os.getenv("SIGNAL_SENDER_NUMBER", "").strip()

SMS_ENABLED = os.getenv("SMS_ENABLED", "false").lower() == "true"
SMS_API_URL = os.getenv("SMS_API_URL", "").strip().rstrip("/")
SMS_TOKEN_URL = os.getenv("SMS_TOKEN_URL", "").strip()
SMS_CLIENT_ID = os.getenv("SMS_CLIENT_ID", "").strip()
SMS_CLIENT_SECRET = os.getenv("SMS_CLIENT_SECRET", "").strip()
SMS_SCOPE = os.getenv("SMS_SCOPE", "sms:send").strip()
SMS_API_TOKEN = os.getenv("SMS_API_TOKEN", "").strip()
SMS_BASIC_PASS = os.getenv("SMS_BASIC_PASS", "").strip()
SMS_TWILIO_TOKEN = os.getenv("SMS_TWILIO_TOKEN", "").strip()
SMS_FROM_NUMBER = os.getenv("SMS_FROM_NUMBER", "").strip()
SMS_TO_NUMBER = os.getenv("SMS_TO_NUMBER", "").strip()
SMS_MODE = os.getenv("SMS_MODE", "critical_only").strip().lower()

VAPID_PRIVATE_KEY_ENV = os.getenv("VAPID_PRIVATE_KEY", "").strip()
VAPID_PUBLIC_KEY_ENV = os.getenv("VAPID_PUBLIC_KEY", "").strip()

OIDC_ENABLED = os.getenv("OIDC_ENABLED", "false").lower() == "true"
OIDC_ISSUER_URL = os.getenv("OIDC_ISSUER_URL", "").strip().rstrip("/")
OIDC_CLIENT_ID = os.getenv("OIDC_CLIENT_ID", "").strip()
OIDC_CLIENT_SECRET = os.getenv("OIDC_CLIENT_SECRET", "").strip()
OIDC_SCOPES = os.getenv("OIDC_SCOPES", "openid email profile").strip()
OIDC_DISPLAY_NAME = os.getenv("OIDC_DISPLAY_NAME", "SSO").strip() or "SSO"
OIDC_AUTO_PROVISION = os.getenv("OIDC_AUTO_PROVISION", "false").lower() == "true"
OIDC_ADMIN_GROUP = os.getenv("OIDC_ADMIN_GROUP", "").strip()
OIDC_STATE_COOKIE = "rookery_oidc_state"


def ensure_data_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)


def load_or_create_jwt_secret() -> str:
    env_secret = os.getenv("JWT_SECRET", "").strip()
    if env_secret:
        return env_secret
    ensure_data_dir()
    if JWT_SECRET_FILE.exists():
        secret = JWT_SECRET_FILE.read_text(encoding="utf-8").strip()
        if secret:
            return secret
    secret = secrets.token_urlsafe(48)
    JWT_SECRET_FILE.write_text(secret, encoding="utf-8")
    try:
        os.chmod(JWT_SECRET_FILE, 0o600)
    except OSError:
        pass
    return secret


JWT_SECRET = load_or_create_jwt_secret()
