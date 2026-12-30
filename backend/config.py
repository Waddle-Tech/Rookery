from __future__ import annotations

import os
import re
import secrets
from pathlib import Path
from typing import Any

import yaml

DATA_DIR = Path(os.getenv("DATA_DIR", "/data"))
CONFIG_FILE = Path(os.getenv("CONFIG_FILE", str(DATA_DIR / "config.yaml")))
DB_PATH = DATA_DIR / "rookery.db"
JWT_SECRET_FILE = DATA_DIR / "jwt.secret"
VAPID_FILE = DATA_DIR / "vapid.json"

_ENV_RE = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-(.*?))?\}")


def _expand_env(obj: Any) -> Any:
    if isinstance(obj, str):
        def _repl(match: re.Match[str]) -> str:
            var, default = match.group(1), match.group(2)
            val = os.getenv(var)
            if val is not None and val != "":
                return val
            return default or ""
        return _ENV_RE.sub(_repl, obj)
    if isinstance(obj, dict):
        return {k: _expand_env(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_expand_env(v) for v in obj]
    return obj


def _load_yaml_config(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise RuntimeError(f"Failed to parse {path}: {exc}") from exc
    if data is None:
        return {}
    if not isinstance(data, dict):
        raise RuntimeError(f"Invalid config file {path}: top-level YAML must be a mapping")
    return _expand_env(data)


_YAML_CFG: dict[str, Any] = _load_yaml_config(CONFIG_FILE)


def _yaml_get(*path: str) -> Any:
    cur: Any = _YAML_CFG
    for key in path:
        if not isinstance(cur, dict) or key not in cur:
            return None
        cur = cur[key]
    return cur


def _cfg_str(env_key: str, *yaml_path: str, default: str = "") -> str:
    env_val = os.getenv(env_key)
    if env_val is not None and env_val.strip() != "":
        return env_val.strip()
    val = _yaml_get(*yaml_path)
    if val is not None:
        return str(val).strip()
    return default


def _cfg_bool(env_key: str, *yaml_path: str, default: bool) -> bool:
    env_val = os.getenv(env_key)
    if env_val is not None and env_val.strip() != "":
        return env_val.strip().lower() in ("1", "true", "yes", "on")
    val = _yaml_get(*yaml_path)
    if val is not None:
        if isinstance(val, bool):
            return val
        return str(val).strip().lower() in ("1", "true", "yes", "on")
    return default


APP_URL = _cfg_str("APP_URL", "app_url", default="http://localhost:8000").rstrip("/")
VAPID_SUBJECT = _cfg_str("VAPID_SUBJECT", "vapid_subject", default="mailto:alerts@example.com")
ADMIN_USERNAME = _cfg_str("ADMIN_USERNAME", "admin", "username", default="admin").lower()
ADMIN_PASSWORD_ENV = _cfg_str("ADMIN_PASSWORD", "admin", "password", default="")

TZ_NAME = _cfg_str("TZ", "tz", default="UTC")
COOKIE_NAME = "rookery_session"
COOKIE_MAX_AGE = 60 * 60 * 24 * 30  # 30 days
COOKIE_SECURE = _cfg_bool(
    "COOKIE_SECURE",
    "cookie_secure",
    default=APP_URL.startswith("https://"),
)

SIGNAL_API_URL_ENV = _cfg_str("SIGNAL_API_URL", "signal", "api_url", default="http://signal-api:8080").rstrip("/")
SIGNAL_SENDER_NUMBER_ENV = _cfg_str("SIGNAL_SENDER_NUMBER", "signal", "sender_number", default="")

SMS_ENABLED = _cfg_bool("SMS_ENABLED", "sms", "enabled", default=False)
SMS_API_URL = _cfg_str("SMS_API_URL", "sms", "api_url", default="").rstrip("/")
SMS_TOKEN_URL = _cfg_str("SMS_TOKEN_URL", "sms", "token_url", default="")
SMS_CLIENT_ID = _cfg_str("SMS_CLIENT_ID", "sms", "client_id", default="")
SMS_CLIENT_SECRET = _cfg_str("SMS_CLIENT_SECRET", "sms", "client_secret", default="")
SMS_SCOPE = _cfg_str("SMS_SCOPE", "sms", "scope", default="sms:send")
SMS_API_TOKEN = _cfg_str("SMS_API_TOKEN", "sms", "api_token", default="")
SMS_BASIC_PASS = _cfg_str("SMS_BASIC_PASS", "sms", "basic_pass", default="")
SMS_TWILIO_TOKEN = _cfg_str("SMS_TWILIO_TOKEN", "sms", "twilio_token", default="")
SMS_FROM_NUMBER = _cfg_str("SMS_FROM_NUMBER", "sms", "from_number", default="")
SMS_TO_NUMBER = _cfg_str("SMS_TO_NUMBER", "sms", "to_number", default="")
SMS_MODE = _cfg_str("SMS_MODE", "sms", "mode", default="critical_only").lower()

VAPID_PRIVATE_KEY_ENV = _cfg_str("VAPID_PRIVATE_KEY", "vapid", "private_key", default="")
VAPID_PUBLIC_KEY_ENV = _cfg_str("VAPID_PUBLIC_KEY", "vapid", "public_key", default="")

OIDC_ENABLED = _cfg_bool("OIDC_ENABLED", "oidc", "enabled", default=False)
OIDC_ISSUER_URL = _cfg_str("OIDC_ISSUER_URL", "oidc", "issuer_url", default="").rstrip("/")
OIDC_CLIENT_ID = _cfg_str("OIDC_CLIENT_ID", "oidc", "client_id", default="")
OIDC_CLIENT_SECRET = _cfg_str("OIDC_CLIENT_SECRET", "oidc", "client_secret", default="")
OIDC_SCOPES = _cfg_str("OIDC_SCOPES", "oidc", "scopes", default="openid email profile")
OIDC_DISPLAY_NAME = _cfg_str("OIDC_DISPLAY_NAME", "oidc", "display_name", default="SSO") or "SSO"
OIDC_AUTO_PROVISION = _cfg_bool("OIDC_AUTO_PROVISION", "oidc", "auto_provision", default=False)
OIDC_ADMIN_GROUP = _cfg_str("OIDC_ADMIN_GROUP", "oidc", "admin_group", default="")
OIDC_STATE_COOKIE = "rookery_oidc_state"


def ensure_data_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)


def load_or_create_jwt_secret() -> str:
    env_secret = _cfg_str("JWT_SECRET", "jwt_secret", default="")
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
