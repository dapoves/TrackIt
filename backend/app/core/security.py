"""Encryption and token hashing helpers for BYOK API keys and MCP tokens."""

from __future__ import annotations

import hashlib
import secrets

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import get_settings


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
    """Generate a short human-friendly beta invite code."""
    return f"TRK-{secrets.token_hex(4).upper()}"
