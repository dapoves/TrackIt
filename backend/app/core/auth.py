"""Optional Supabase Auth JWT verification, tenant helpers, and beta access guards.

When AUTH_REQUIRED=false (local single-user development), endpoints operate on
the default local workspace with current_user_id=None and local admin privileges.
When AUTH_REQUIRED=true (beta / production), requests must include a valid
Supabase Auth Bearer token verified against SUPABASE_URL/auth/v1/user.
"""

from __future__ import annotations

import hashlib
import time
import uuid
from dataclasses import dataclass
from typing import Annotated, Any

import httpx
from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.session import get_db
from app.models.ai import UserProfile

_TOKEN_CACHE_TTL_SEC = 60.0
_TOKEN_CACHE_MAX = 256
_token_cache: dict[str, tuple[float, uuid.UUID, str | None, bool]] = {}


def owner_filter(column: Any, owner_id: uuid.UUID | None) -> Any:
    """Return a strict SQLAlchemy predicate scoping a row to owner_id (or NULL in local dev)."""
    if owner_id is None:
        return column.is_(None)
    return column == owner_id


@dataclass(frozen=True)
class AuthenticatedUser:
    id: uuid.UUID | None
    email: str | None = None
    email_verified: bool = False
    is_local_dev: bool = False


def _cache_key(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _get_cached_user(token: str) -> tuple[uuid.UUID, str | None, bool] | None:
    entry = _token_cache.get(_cache_key(token))
    if not entry:
        return None
    expires_at, uid, email, verified = entry
    if time.monotonic() > expires_at:
        _token_cache.pop(_cache_key(token), None)
        return None
    return uid, email, verified


def _set_cached_user(token: str, uid: uuid.UUID, email: str | None, verified: bool) -> None:
    if len(_token_cache) >= _TOKEN_CACHE_MAX:
        now = time.monotonic()
        expired = [k for k, (exp, _, _, _) in _token_cache.items() if exp <= now]
        for k in expired:
            _token_cache.pop(k, None)
        if len(_token_cache) >= _TOKEN_CACHE_MAX:
            _token_cache.pop(next(iter(_token_cache)))
    _token_cache[_cache_key(token)] = (
        time.monotonic() + _TOKEN_CACHE_TTL_SEC,
        uid,
        email,
        verified,
    )


async def get_current_user(
    authorization: Annotated[str | None, Header()] = None,
) -> AuthenticatedUser:
    settings = get_settings()

    if not settings.auth_required and not authorization:
        return AuthenticatedUser(id=None, email=None, email_verified=True, is_local_dev=True)

    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Bearer authorization token.",
        )

    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Empty Bearer token.",
        )

    cached = _get_cached_user(token)
    if cached is not None:
        return AuthenticatedUser(
            id=cached[0], email=cached[1], email_verified=cached[2], is_local_dev=False
        )

    if not settings.supabase_url or not settings.supabase_publishable_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase Auth is not configured on the backend.",
        )

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{settings.supabase_url.rstrip('/')}/auth/v1/user",
                headers={
                    "Authorization": f"Bearer {token}",
                    "apikey": settings.supabase_publishable_key,
                },
            )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to reach Supabase Auth: {exc}",
        ) from exc

    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session token.",
        )

    data = resp.json()
    raw_id = data.get("id")
    uid = uuid.UUID(raw_id) if raw_id else None
    email = data.get("email")
    email_verified = bool(data.get("email_confirmed_at") or data.get("confirmed_at"))
    if uid is not None:
        _set_cached_user(token, uid, email, email_verified)
    return AuthenticatedUser(
        id=uid, email=email, email_verified=email_verified, is_local_dev=False
    )


CurrentUser = Annotated[AuthenticatedUser, Depends(get_current_user)]


def is_admin_email(email: str | None, *, email_verified: bool = True) -> bool:
    if not email or not email_verified:
        return False
    return email.strip().lower() in get_settings().admin_emails_set


async def resolve_user_role(db: AsyncSession, user: AuthenticatedUser) -> tuple[str, bool]:
    """Return (role, has_profile) for the authenticated user."""
    if user.is_local_dev or user.id is None:
        return "admin", True

    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user.id))
    ).scalar_one_or_none()
    if is_admin_email(user.email, email_verified=user.email_verified):
        return "admin", True
    if profile is not None:
        return profile.role, True
    return "member", False


async def require_beta_user(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AuthenticatedUser:
    """Require an active beta profile (or admin/local dev) when invite gating is enabled."""
    settings = get_settings()
    if user.is_local_dev or not settings.auth_required or not settings.beta_invite_required:
        return user
    _, has_profile = await resolve_user_role(db, user)
    if not has_profile:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="INVITE_REQUIRED",
        )
    return user


async def require_admin_user(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AuthenticatedUser:
    """Require local dev mode or admin privileges (via ADMIN_EMAILS or user_profiles.role)."""
    role, _ = await resolve_user_role(db, user)
    if role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required.",
        )
    return user


BetaUser = Annotated[AuthenticatedUser, Depends(require_beta_user)]
AdminUser = Annotated[AuthenticatedUser, Depends(require_admin_user)]
