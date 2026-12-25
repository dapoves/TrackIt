import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import AdminUser
from app.core.security import check_rate_limit, generate_invite_code
from app.db.session import get_db
from app.models.ai import BetaInvite

router = APIRouter(prefix="/invites", tags=["invites"])


class InviteCreatePayload(BaseModel):
    email: str | None = None
    note: str | None = None
    max_uses: int = Field(default=1, ge=1, le=50)
    expires_in_days: int | None = Field(default=30, ge=1, le=365)


class InviteValidatePayload(BaseModel):
    code: str


@router.get("")
async def list_invites(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: AdminUser,
) -> dict[str, Any]:
    rows = (
        await db.execute(select(BetaInvite).order_by(BetaInvite.created_at.desc()))
    ).scalars().all()
    return {
        "invites": [
            {
                "id": str(inv.id),
                "code": inv.code,
                "email": inv.email,
                "note": inv.note,
                "max_uses": inv.max_uses,
                "uses_count": inv.uses_count,
                "is_active": inv.is_active,
                "expires_at": inv.expires_at.isoformat() if inv.expires_at else None,
                "created_at": inv.created_at.isoformat(),
            }
            for inv in rows
        ]
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_invite(
    payload: InviteCreatePayload,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: AdminUser,
) -> dict[str, Any]:
    expires = (
        datetime.now(UTC) + timedelta(days=payload.expires_in_days)
        if payload.expires_in_days
        else None
    )
    inv = BetaInvite(
        code=generate_invite_code(),
        email=payload.email.strip().lower() if payload.email else None,
        note=payload.note.strip()[:200] if payload.note else None,
        max_uses=payload.max_uses,
        expires_at=expires,
        created_by=admin.id,
    )
    db.add(inv)
    await db.commit()
    return {
        "id": str(inv.id),
        "code": inv.code,
        "email": inv.email,
        "note": inv.note,
        "max_uses": inv.max_uses,
        "expires_at": inv.expires_at.isoformat() if inv.expires_at else None,
    }


@router.post("/validate")
async def validate_invite(
    payload: InviteValidatePayload,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Validate whether a beta invite code can be redeemed (generic failure message)."""
    client_ip = (
        request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        or (request.client.host if request.client else "unknown")
    )
    check_rate_limit(f"inv_val:{client_ip}", limit=15, window_sec=60.0)
    code = payload.code.strip().upper()
    inv = (
        await db.execute(select(BetaInvite).where(BetaInvite.code == code))
    ).scalar_one_or_none()
    if (
        inv is None
        or not inv.is_active
        or (inv.expires_at and inv.expires_at < datetime.now(UTC))
        or inv.uses_count >= inv.max_uses
    ):
        return {"valid": False, "reason": "Código no válido o no disponible."}
    return {"valid": True, "code": inv.code, "email_restricted": bool(inv.email)}


@router.delete("/{invite_id}")
async def revoke_invite(
    invite_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: AdminUser,
) -> dict[str, str]:
    inv = await db.get(BetaInvite, invite_id)
    if inv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite not found.")
    inv.is_active = False
    await db.commit()
    return {"status": "revoked", "id": str(invite_id)}
