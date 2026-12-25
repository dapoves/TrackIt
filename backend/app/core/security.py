"""Encryption, token hashing, SSRF validation, and lightweight rate limiting helpers."""

from __future__ import annotations

import hashlib
import ipaddress
import secrets
import socket
import time
from collections import defaultdict, deque
from urllib.parse import urlparse

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, status

from app.core.config import get_settings

DEFAULT_MCP_SCOPES: list[str] = ["read:portfolio", "read:savings", "export"]

_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)
_RATE_MAX_KEYS = 2048


def _get_fernet() -> Fernet:
    key = get_settings().byok_encryption_key.strip()
    if not key or key.startswith("change-me"):
        raise ValueError(
            "BYOK_ENCRYPTION_KEY is not configured with a valid Fernet key."
        )
    return Fernet(key.encode("utf-8"))


def encrypt_secret(plaintext: str) -> str:
    """Encrypt an API key using Fernet authenticated symmetric encryption."""
    return _get_fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str) -> str:
    """Decrypt a previously encrypted API key."""
    try:
        return _get_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        raise ValueError("Unable to decrypt stored API key.") from exc


def mask_secret(plaintext: str) -> str:
    """Return a non-sensitive display hint showing only the last 4 characters."""
    cleaned = plaintext.strip()
    if len(cleaned) <= 4:
        return "••••"
    return f"••••{cleaned[-4:]}"


def generate_mcp_token() -> tuple[str, str, str]:
    """Generate a revocable personal MCP bearer token.

    Returns (plaintext_token, sha256_hash, prefix_hint).
    Plaintext is returned ONLY once upon creation and never persisted.
    """
    raw = f"tk_mcp_{secrets.token_urlsafe(32)}"
    digest = hash_token(raw)
    hint = f"{raw[:11]}...{raw[-4:]}"
    return raw, digest, hint


def hash_token(token: str) -> str:
    """Return SHA-256 hex digest of a bearer token."""
    return hashlib.sha256(token.strip().encode("utf-8")).hexdigest()


def generate_invite_code() -> str:
    """Generate a high-entropy (64-bit) human-friendly beta invite code."""
    raw = secrets.token_hex(8).upper()
    return f"TRK-{raw[:4]}-{raw[4:8]}-{raw[8:12]}-{raw[12:16]}"


def validate_byok_base_url(raw_url: str) -> str:
    """Validate an OpenAI-compatible BYOK base URL to prevent SSRF attacks."""
    cleaned = raw_url.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme != "https":
        raise ValueError("La base_url debe usar https://.")
    if parsed.username or parsed.password:
        raise ValueError("La base_url no puede incluir credenciales.")
    host = parsed.hostname
    if not host:
        raise ValueError("La base_url debe incluir un host válido.")
    low_host = host.lower()
    if low_host in ("localhost",) or low_host.endswith((".local", ".internal")):
        raise ValueError("Host interno no permitido en base_url.")

    port = parsed.port or 443
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError(f"No se pudo resolver el host {host!r}.") from exc

    if not infos:
        raise ValueError(f"El host {host!r} no devolvió direcciones válidas.")

    for info in infos:
        ip_str = info[4][0]
        ip_obj = ipaddress.ip_address(ip_str)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise ValueError("La base_url apunta a una red privada o reservada no permitida.")

    return cleaned


def check_rate_limit(bucket: str, limit: int, window_sec: float) -> None:
    """Best-effort sliding-window rate limiter (per-instance)."""
    now = time.monotonic()
    cutoff = now - window_sec
    if len(_RATE_BUCKETS) > _RATE_MAX_KEYS:
        stale = [k for k, dq in _RATE_BUCKETS.items() if not dq or dq[-1] < cutoff]
        for k in stale:
            _RATE_BUCKETS.pop(k, None)
    q = _RATE_BUCKETS[bucket]
    while q and q[0] < cutoff:
        q.popleft()
    if len(q) >= limit:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Demasiadas solicitudes. Espera un momento antes de reintentar.",
        )
    q.append(now)
