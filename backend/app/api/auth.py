"""Auth configuration, user profile, invite redemption, and admin legacy claim endpoints."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import AdminUser, CurrentUser, is_admin_email, resolve_user_role
from app.core.config import get_settings
from app.core.security import check_rate_limit
from app.db.session import get_db
from app.models.ai import (
    AIConversation,
    AIProviderKey,
    BetaInvite,
    InviteRedemption,
    MCPToken,
    UserProfile,
)
from app.models.portfolio import Portfolio
from app.models.preferences import MerchantCategoryRule, UserPreference

router = APIRouter(prefix="/auth", tags=["auth"])


class RedeemInvitePayload(BaseModel):
    code: str
    display_name: str | None = None


class UpdateProfilePayload(BaseModel):
    display_name: str


@router.get("/config")
async def get_auth_config() -> dict[str, Any]:
    """Public auth mode discovery endpoint for the frontend."""
    settings = get_settings()
    return {
        "auth_required": settings.auth_required,
        "beta_invite_required": settings.beta_invite_required,
        "supabase_configured": bool(settings.supabase_url and settings.supabase_publishable_key),
    }


async def _count_unclaimed_legacy(db: AsyncSession) -> int:
    total = 0
    for model in (
        Portfolio,
        MerchantCategoryRule,
        UserPreference,
        AIProviderKey,
        AIConversation,
        MCPToken,
    ):
        cnt = (
            await db.execute(
                select(func.count()).select_from(model).where(model.owner_id.is_(None))
            )
        ).scalar_one()
        total += int(cnt)
    return total


@router.get("/me")
async def get_me(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Return current user profile, beta invite status, and role."""
    settings = get_settings()
    if user.is_local_dev or user.id is None:
        return {
            "id": None,
            "email": None,
            "display_name": "Modo local",
            "role": "admin",
            "has_profile": True,
            "needs_invite": False,
            "is_local_dev": True,
            "legacy_unclaimed_count": 0,
        }

    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user.id))
    ).scalar_one_or_none()
    admin_flag = is_admin_email(user.email, email_verified=user.email_verified)

    if profile is None and admin_flag:
        profile = UserProfile(
            user_id=user.id,
            email=user.email,
            display_name=(user.email or "Admin").split("@")[0][:60],
            role="admin",
        )
        db.add(profile)
        await db.commit()
    elif profile is not None and admin_flag and profile.role != "admin":
        profile.role = "admin"
        await db.commit()

    role, has_profile = await resolve_user_role(db, user)
    needs_invite = bool(
        settings.auth_required and settings.beta_invite_required and not has_profile
    )
    legacy_count = await _count_unclaimed_legacy(db) if role == "admin" else 0

    return {
        "id": str(user.id),
        "email": user.email,
        "display_name": (profile.display_name if profile and profile.display_name else None)
        or (user.email or "Usuario").split("@")[0],
        "role": role,
        "has_profile": has_profile,
        "needs_invite": needs_invite,
        "is_local_dev": False,
        "legacy_unclaimed_count": legacy_count,
    }


@router.put("/profile")
async def update_profile(
    payload: UpdateProfilePayload,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    if user.is_local_dev or user.id is None:
        return {"display_name": payload.display_name.strip()[:120] or "Modo local"}

    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user.id))
    ).scalar_one_or_none()
    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profile not found. Redeem an invite first.",
        )
    profile.display_name = payload.display_name.strip()[:120] or profile.display_name
    await db.commit()
    return {"display_name": profile.display_name}


@router.post("/redeem-invite")
async def redeem_invite(
    payload: RedeemInvitePayload,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Atomically redeem a beta invite code and activate the authenticated user's profile."""
    if user.is_local_dev or user.id is None:
        return {"status": "ok", "role": "admin", "already_active": True}

    check_rate_limit(f"redeem:{user.id}", limit=10, window_sec=60.0)

    existing = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user.id))
    ).scalar_one_or_none()
    if existing is not None:
        return {"status": "ok", "role": existing.role, "already_active": True}

    code = payload.code.strip().upper()
    inv = (
        await db.execute(select(BetaInvite).where(BetaInvite.code == code).with_for_update())
    ).scalar_one_or_none()
    if inv is None or not inv.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Código de invitación inválido o desactivado.",
        )
    if inv.expires_at and inv.expires_at < datetime.now(UTC):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El código de invitación ha expirado.",
        )
    if inv.uses_count >= inv.max_uses:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El código de invitación ya alcanzó el límite de usos.",
        )
    if inv.email and user.email and inv.email.lower() != user.email.strip().lower():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Este código está reservado para otro correo electrónico.",
        )

    role = "admin" if is_admin_email(user.email, email_verified=user.email_verified) else "member"
    inv.uses_count += 1
    db.add(
        InviteRedemption(
            invite_id=inv.id,
            user_id=user.id,
            email=user.email,
        )
    )
    profile = UserProfile(
        user_id=user.id,
        email=user.email,
        display_name=(
            payload.display_name.strip()[:120]
            if payload.display_name and payload.display_name.strip()
            else (user.email or "Usuario").split("@")[0][:120]
        ),
        role=role,
        invite_code_used=inv.code,
    )
    db.add(profile)
    await db.commit()

    return {
        "status": "redeemed",
        "role": role,
        "display_name": profile.display_name,
        "invite_code": inv.code,
    }


@router.post("/claim-legacy")
async def claim_legacy_data(
    user: AdminUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Assign existing single-user (owner_id IS NULL) rows to the authenticated admin account."""
    if user.is_local_dev or user.id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Sign in with a real Supabase admin account before claiming local data.",
        )

    claimed: dict[str, int] = {}
    for label, model in (
        ("portfolios", Portfolio),
        ("merchant_category_rules", MerchantCategoryRule),
        ("user_preferences", UserPreference),
        ("ai_provider_keys", AIProviderKey),
        ("ai_conversations", AIConversation),
        ("mcp_tokens", MCPToken),
    ):
        res = await db.execute(
            update(model).where(model.owner_id.is_(None)).values(owner_id=user.id)
        )
        claimed[label] = int(res.rowcount or 0)

    await db.commit()
    return {"status": "claimed", "owner_id": str(user.id), "counts": claimed}
