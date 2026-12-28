from __future__ import annotations

import base64
import json
import os

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from config import VAPID_FILE, VAPID_PRIVATE_KEY_ENV, VAPID_PUBLIC_KEY_ENV, ensure_data_dir

_cached_keys: tuple[str, str] | None = None


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _generate_vapid_keypair() -> tuple[str, str]:
    private_key = ec.generate_private_key(ec.SECP256R1())
    priv_num = private_key.private_numbers().private_value
    priv_bytes = priv_num.to_bytes(32, byteorder="big")
    pub_bytes = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint,
    )
    return _b64url(priv_bytes), _b64url(pub_bytes)


def get_vapid_keys() -> tuple[str, str]:
    """Return (private_key_b64url, public_key_b64url)."""
    global _cached_keys
    if _cached_keys is not None:
        return _cached_keys

    if VAPID_PRIVATE_KEY_ENV and VAPID_PUBLIC_KEY_ENV:
        _cached_keys = (VAPID_PRIVATE_KEY_ENV, VAPID_PUBLIC_KEY_ENV)
        return _cached_keys

    ensure_data_dir()
    if VAPID_FILE.exists():
        try:
            data = json.loads(VAPID_FILE.read_text(encoding="utf-8"))
            priv = str(data.get("private_key", "")).strip()
            pub = str(data.get("public_key", "")).strip()
            if priv and pub:
                _cached_keys = (priv, pub)
                return _cached_keys
        except Exception:
            pass

    priv, pub = _generate_vapid_keypair()
    VAPID_FILE.write_text(
        json.dumps({"private_key": priv, "public_key": pub}, indent=2),
        encoding="utf-8",
    )
    try:
        os.chmod(VAPID_FILE, 0o600)
    except OSError:
        pass
    _cached_keys = (priv, pub)
    return _cached_keys


def get_vapid_public_key() -> str:
    _, pub = get_vapid_keys()
    return pub


def get_vapid_private_key() -> str:
    priv, _ = get_vapid_keys()
    return priv
