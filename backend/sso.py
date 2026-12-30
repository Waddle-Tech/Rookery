from __future__ import annotations

import base64
import hashlib
import json
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlencode, urlparse

import httpx
import jwt
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from config import (
    APP_URL,
    JWT_SECRET,
    OIDC_ADMIN_GROUP,
    OIDC_AUTO_PROVISION,
    OIDC_CLIENT_ID,
    OIDC_CLIENT_SECRET,
    OIDC_DISPLAY_NAME,
    OIDC_ENABLED,
    OIDC_ISSUER_URL,
    OIDC_SCOPES,
)

_CHALLENGE_TTL_SEC = 300.0
_challenges: dict[str, tuple[bytes, int | None, float]] = {}
_challenge_lock = threading.Lock()

_oidc_discovery_cache: dict[str, Any] = {}
_oidc_discovery_exp: float = 0.0
_oidc_discovery_issuer: str = ""
_oidc_jwks_clients: dict[str, jwt.PyJWKClient] = {}


def rp_id_from_url(url: str = APP_URL) -> str:
    return (urlparse(url).hostname or "localhost").lower()


def _prune_challenges(now: float) -> None:
    expired = [cid for cid, (_, _, exp) in _challenges.items() if exp <= now]
    for cid in expired:
        _challenges.pop(cid, None)


def create_passkey_registration_options(
    user: dict[str, Any],
    existing_cred_ids: list[str],
    rp_name: str = "Rookery",
) -> tuple[str, dict[str, Any]]:
    exclude = [
        PublicKeyCredentialDescriptor(id=base64url_to_bytes(cid))
        for cid in existing_cred_ids
        if cid
    ]
    options = generate_registration_options(
        rp_id=rp_id_from_url(),
        rp_name=rp_name or "Rookery",
        user_id=str(user["id"]).encode("utf-8"),
        user_name=user["username"],
        user_display_name=user.get("display_name") or user["username"],
        exclude_credentials=exclude,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.PREFERRED,
            user_verification=UserVerificationRequirement.PREFERRED,
        ),
    )
    cid = secrets.token_urlsafe(24)
    now = time.monotonic()
    with _challenge_lock:
        _prune_challenges(now)
        _challenges[cid] = (options.challenge, int(user["id"]), now + _CHALLENGE_TTL_SEC)
    return cid, json.loads(options_to_json(options))


def verify_passkey_registration(
    challenge_id: str,
    user_id: int,
    credential: dict[str, Any],
) -> tuple[str, bytes, int, list[str]]:
    with _challenge_lock:
        entry = _challenges.pop(challenge_id, None)
    if not entry:
        raise ValueError("Passkey challenge expired or invalid")
    expected_challenge, expected_uid, exp = entry
    if time.monotonic() > exp or expected_uid != int(user_id):
        raise ValueError("Passkey challenge expired or invalid")

    verification = verify_registration_response(
        credential=credential,
        expected_challenge=expected_challenge,
        expected_origin=APP_URL,
        expected_rp_id=rp_id_from_url(),
    )
    transports = (credential.get("response") or {}).get("transports") or []
    if not isinstance(transports, list):
        transports = []
    return (
        bytes_to_base64url(verification.credential_id),
        verification.credential_public_key,
        int(verification.sign_count),
        [str(t) for t in transports[:8]],
    )


def create_passkey_login_options(
    allow_cred_ids: list[str] | None = None,
) -> tuple[str, dict[str, Any]]:
    allow = [
        PublicKeyCredentialDescriptor(id=base64url_to_bytes(cid))
        for cid in (allow_cred_ids or [])
        if cid
    ]
    options = generate_authentication_options(
        rp_id=rp_id_from_url(),
        allow_credentials=allow or None,
        user_verification=UserVerificationRequirement.PREFERRED,
    )
    cid = secrets.token_urlsafe(24)
    now = time.monotonic()
    with _challenge_lock:
        _prune_challenges(now)
        _challenges[cid] = (options.challenge, None, now + _CHALLENGE_TTL_SEC)
    return cid, json.loads(options_to_json(options))


def verify_passkey_login(
    challenge_id: str,
    credential: dict[str, Any],
    stored_public_key: bytes,
    stored_sign_count: int,
) -> int:
    with _challenge_lock:
        entry = _challenges.pop(challenge_id, None)
    if not entry:
        raise ValueError("Passkey challenge expired or invalid")
    expected_challenge, _, exp = entry
    if time.monotonic() > exp:
        raise ValueError("Passkey challenge expired or invalid")

    verification = verify_authentication_response(
        credential=credential,
        expected_challenge=expected_challenge,
        expected_origin=APP_URL,
        expected_rp_id=rp_id_from_url(),
        credential_public_key=stored_public_key,
        credential_current_sign_count=int(stored_sign_count),
    )
    return int(verification.new_sign_count)


# --- OIDC Single Sign-On (Authorization Code + PKCE S256) ---

def get_effective_oidc_config(settings: dict[str, str] | None = None) -> dict[str, Any]:
    s = settings or {}
    enabled_raw = s.get("oidc_enabled")
    if enabled_raw is None or enabled_raw == "":
        enabled = OIDC_ENABLED
    else:
        enabled = str(enabled_raw).strip().lower() in ("1", "true", "yes", "on")
    issuer = (s.get("oidc_issuer_url") or OIDC_ISSUER_URL or "").strip().rstrip("/")
    client_id = (s.get("oidc_client_id") or OIDC_CLIENT_ID or "").strip()
    scopes = (s.get("oidc_scopes") or OIDC_SCOPES or "openid email profile").strip()
    display_name = (s.get("oidc_display_name") or OIDC_DISPLAY_NAME or "SSO").strip() or "SSO"
    auto_raw = s.get("oidc_auto_provision")
    if auto_raw is None or auto_raw == "":
        auto_provision = OIDC_AUTO_PROVISION
    else:
        auto_provision = str(auto_raw).strip().lower() in ("1", "true", "yes", "on")
    admin_group = (s.get("oidc_admin_group") or OIDC_ADMIN_GROUP or "").strip()
    return {
        "enabled": enabled,
        "issuer_url": issuer,
        "client_id": client_id,
        "client_secret": OIDC_CLIENT_SECRET,
        "scopes": scopes,
        "display_name": display_name,
        "auto_provision": auto_provision,
        "admin_group": admin_group,
    }


def oidc_is_configured(settings: dict[str, str] | None = None) -> bool:
    cfg = get_effective_oidc_config(settings)
    return bool(cfg["enabled"] and cfg["issuer_url"] and cfg["client_id"])


def oidc_redirect_uri() -> str:
    return f"{APP_URL}/api/v1/auth/oidc/callback"


async def _get_oidc_discovery(issuer_url: str) -> dict[str, Any]:
    global _oidc_discovery_cache, _oidc_discovery_exp, _oidc_discovery_issuer
    now = time.monotonic()
    if _oidc_discovery_cache and _oidc_discovery_issuer == issuer_url and now < _oidc_discovery_exp:
        return _oidc_discovery_cache
    url = f"{issuer_url.rstrip('/')}/.well-known/openid-configuration"
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(url)
        resp.raise_for_status()
        doc = resp.json()
    _oidc_discovery_cache = doc
    _oidc_discovery_issuer = issuer_url
    _oidc_discovery_exp = now + 3600.0
    return doc


def _pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


async def build_oidc_authorize_url(settings: dict[str, str] | None = None) -> tuple[str, str]:
    cfg = get_effective_oidc_config(settings)
    doc = await _get_oidc_discovery(cfg["issuer_url"])
    auth_endpoint = doc["authorization_endpoint"]
    state = secrets.token_urlsafe(24)
    nonce = secrets.token_urlsafe(24)
    verifier, challenge = _pkce_pair()

    params = {
        "response_type": "code",
        "client_id": cfg["client_id"],
        "redirect_uri": oidc_redirect_uri(),
        "scope": cfg["scopes"],
        "state": state,
        "nonce": nonce,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    now = datetime.now(timezone.utc)
    state_jwt = jwt.encode(
        {
            "state": state,
            "nonce": nonce,
            "verifier": verifier,
            "exp": int((now + timedelta(seconds=300)).timestamp()),
        },
        JWT_SECRET,
        algorithm="HS256",
    )
    return f"{auth_endpoint}?{urlencode(params)}", state_jwt


async def exchange_oidc_code(
    code: str,
    state: str,
    state_cookie_jwt: str,
    settings: dict[str, str] | None = None,
) -> dict[str, Any]:
    cfg = get_effective_oidc_config(settings)
    if not state_cookie_jwt:
        raise ValueError("Missing OIDC state cookie")
    try:
        state_data = jwt.decode(state_cookie_jwt, JWT_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise ValueError("Expired or invalid OIDC state")
    if not secrets.compare_digest(str(state_data.get("state", "")), state):
        raise ValueError("OIDC state mismatch")

    doc = await _get_oidc_discovery(cfg["issuer_url"])
    token_endpoint = doc["token_endpoint"]
    token_payload = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": oidc_redirect_uri(),
        "client_id": cfg["client_id"],
        "code_verifier": state_data["verifier"],
    }
    if cfg["client_secret"]:
        token_payload["client_secret"] = cfg["client_secret"]

    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.post(token_endpoint, data=token_payload)
        if not (200 <= resp.status_code < 300):
            raise ValueError(f"OIDC token exchange failed (HTTP {resp.status_code})")
        tokens = resp.json()

        id_token = tokens.get("id_token")
        if not id_token:
            raise ValueError("OIDC provider did not return an id_token")

        jwks_uri = doc["jwks_uri"]
        jwk_client = _oidc_jwks_clients.get(jwks_uri)
        if jwk_client is None:
            jwk_client = jwt.PyJWKClient(jwks_uri)
            _oidc_jwks_clients[jwks_uri] = jwk_client
        signing_key = jwk_client.get_signing_key_from_jwt(id_token)
        claims = jwt.decode(
            id_token,
            signing_key.key,
            algorithms=["RS256", "RS384", "RS512", "ES256", "ES384", "ES512"],
            audience=cfg["client_id"],
            issuer=doc.get("issuer") or cfg["issuer_url"],
        )

        if not secrets.compare_digest(str(claims.get("nonce", "")), str(state_data.get("nonce", ""))):
            raise ValueError("OIDC nonce mismatch")

        # Fall back to userinfo if preferred_username/email are not in id_token
        if not (claims.get("preferred_username") or claims.get("email")) and doc.get("userinfo_endpoint") and tokens.get("access_token"):
            ui_resp = await client.get(
                doc["userinfo_endpoint"],
                headers={"Authorization": f"Bearer {tokens['access_token']}"},
            )
            if 200 <= ui_resp.status_code < 300:
                ui = ui_resp.json()
                for k in ("preferred_username", "email", "name", "groups"):
                    if k not in claims and k in ui:
                        claims[k] = ui[k]

    sub = str(claims.get("sub") or "").strip()
    if not sub:
        raise ValueError("OIDC token missing sub claim")
    raw_username = str(claims.get("preferred_username") or claims.get("email") or sub).strip().lower()
    display_name = str(claims.get("name") or raw_username).strip()[:80]
    raw_groups = claims.get("groups") or []
    groups = [str(g) for g in raw_groups] if isinstance(raw_groups, list) else []
    return {
        "sub": sub,
        "username": raw_username[:64],
        "email": str(claims.get("email") or "").strip().lower(),
        "display_name": display_name,
        "groups": groups,
    }
