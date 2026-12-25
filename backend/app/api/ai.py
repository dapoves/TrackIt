import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import BetaUser, owner_filter
from app.core.security import (
    check_rate_limit,
    decrypt_secret,
    encrypt_secret,
    mask_secret,
    validate_byok_base_url,
)
from app.db.session import get_db
from app.models.ai import AIConversation, AIMessage, AIProviderKey
from app.services.ai_copilot import PROVIDER_CATALOG, run_copilot_turn
from app.services.portfolio_tools import build_export_context

router = APIRouter(prefix="/ai", tags=["ai"])

VALID_PROVIDERS = {p["id"]: p for p in PROVIDER_CATALOG}


class ProviderKeyPayload(BaseModel):
    provider: str
    api_key: str
    default_model: str | None = None
    base_url: str | None = None


class ConversationCreatePayload(BaseModel):
    title: str = "Nueva conversación"
    provider: str = "gemini"
    model: str | None = None


class MessageCreatePayload(BaseModel):
    content: str


@router.get("/providers")
async def list_providers() -> dict[str, Any]:
    """List supported BYOK AI providers and recommended models."""
    return {"providers": PROVIDER_CATALOG}


@router.get("/keys")
async def list_provider_keys(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, Any]:
    """Return configured BYOK providers with masked hints only (never plaintext keys)."""
    rows = (
        (
            await db.execute(
                select(AIProviderKey)
                .where(owner_filter(AIProviderKey.owner_id, user.id))
                .order_by(AIProviderKey.provider)
            )
        )
        .scalars()
        .all()
    )
    return {
        "keys": [
            {
                "provider": r.provider,
                "key_hint": r.key_hint,
                "default_model": r.default_model,
                "base_url": r.base_url,
                "is_active": r.is_active,
                "updated_at": r.updated_at.isoformat(),
            }
            for r in rows
        ]
    }


@router.put("/keys")
async def upsert_provider_key(
    payload: ProviderKeyPayload,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, Any]:
    """Encrypt and store a user's personal API key."""
    prov = payload.provider.strip().lower()
    if prov not in VALID_PROVIDERS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported provider {prov!r}. Use one of {sorted(VALID_PROVIDERS)}.",
        )
    api_key = payload.api_key.strip()
    if len(api_key) < 8:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="API key appears too short.",
        )

    try:
        encrypted = encrypt_secret(api_key)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=str(exc),
        ) from exc

    default_model = (payload.default_model or VALID_PROVIDERS[prov]["default_model"]).strip()
    safe_base_url: str | None = None
    if payload.base_url and payload.base_url.strip():
        try:
            safe_base_url = validate_byok_base_url(payload.base_url)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc
    hint = mask_secret(api_key)
    now = datetime.now(UTC)

    stmt = pg_insert(AIProviderKey).values(
        owner_id=user.id,
        provider=prov,
        encrypted_api_key=encrypted,
        key_hint=hint,
        default_model=default_model,
        base_url=safe_base_url,
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    stmt = stmt.on_conflict_do_update(
        constraint="uq_ai_provider_keys_owner_provider",
        set_={
            "encrypted_api_key": stmt.excluded.encrypted_api_key,
            "key_hint": stmt.excluded.key_hint,
            "default_model": stmt.excluded.default_model,
            "base_url": stmt.excluded.base_url,
            "is_active": True,
            "updated_at": now,
        },
    )
    await db.execute(stmt)
    await db.commit()
    return {
        "provider": prov,
        "key_hint": hint,
        "default_model": default_model,
        "base_url": safe_base_url,
        "is_active": True,
    }


@router.delete("/keys/{provider}")
async def delete_provider_key(
    provider: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, str]:
    prov = provider.strip().lower()
    row = (
        await db.execute(
            select(AIProviderKey).where(
                owner_filter(AIProviderKey.owner_id, user.id),
                AIProviderKey.provider == prov,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Key not found.")
    await db.delete(row)
    await db.commit()
    return {"status": "deleted", "provider": prov}


@router.get("/conversations")
async def list_conversations(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, Any]:
    rows = (
        await db.execute(
            select(AIConversation)
            .where(owner_filter(AIConversation.owner_id, user.id))
            .order_by(AIConversation.updated_at.desc())
        )
    ).scalars().all()
    return {
        "conversations": [
            {
                "id": str(c.id),
                "title": c.title,
                "provider": c.provider,
                "model": c.model,
                "updated_at": c.updated_at.isoformat(),
            }
            for c in rows
        ]
    }


@router.post("/conversations", status_code=status.HTTP_201_CREATED)
async def create_conversation(
    payload: ConversationCreatePayload,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, Any]:
    prov = payload.provider.strip().lower()
    if prov not in VALID_PROVIDERS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported provider.")
    model = (payload.model or VALID_PROVIDERS[prov]["default_model"]).strip()
    conv = AIConversation(
        owner_id=user.id,
        title=payload.title.strip()[:160] or "Nueva conversación",
        provider=prov,
        model=model,
    )
    db.add(conv)
    await db.commit()
    return {
        "id": str(conv.id),
        "title": conv.title,
        "provider": conv.provider,
        "model": conv.model,
        "created_at": conv.created_at.isoformat(),
    }


@router.get("/conversations/{conv_id}")
async def get_conversation(
    conv_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, Any]:
    conv = (
        await db.execute(
            select(AIConversation).where(
                AIConversation.id == conv_id,
                owner_filter(AIConversation.owner_id, user.id),
            )
        )
    ).scalar_one_or_none()
    if conv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found.")
    msgs = (
        await db.execute(
            select(AIMessage)
            .where(AIMessage.conversation_id == conv.id)
            .order_by(AIMessage.created_at.asc())
        )
    ).scalars().all()
    return {
        "id": str(conv.id),
        "title": conv.title,
        "provider": conv.provider,
        "model": conv.model,
        "messages": [
            {
                "id": str(m.id),
                "role": m.role,
                "content": m.content,
                "tool_calls_log": m.tool_calls_log,
                "created_at": m.created_at.isoformat(),
            }
            for m in msgs
        ],
    }


@router.delete("/conversations/{conv_id}")
async def delete_conversation(
    conv_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, str]:
    conv = (
        await db.execute(
            select(AIConversation).where(
                AIConversation.id == conv_id,
                owner_filter(AIConversation.owner_id, user.id),
            )
        )
    ).scalar_one_or_none()
    if conv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found.")
    await db.delete(conv)
    await db.commit()
    return {"status": "deleted", "id": str(conv_id)}


@router.post("/conversations/{conv_id}/messages")
async def send_message(
    conv_id: uuid.UUID,
    payload: MessageCreatePayload,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, Any]:
    check_rate_limit(f"ai_msg:{user.id or 'local'}", limit=20, window_sec=60.0)
    conv = (
        await db.execute(
            select(AIConversation).where(
                AIConversation.id == conv_id,
                owner_filter(AIConversation.owner_id, user.id),
            )
        )
    ).scalar_one_or_none()
    if conv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found.")

    text = payload.content.strip()
    if not text:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Message is empty.")

    key_row = (
        await db.execute(
            select(AIProviderKey).where(
                owner_filter(AIProviderKey.owner_id, user.id),
                AIProviderKey.provider == conv.provider,
                AIProviderKey.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if key_row is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"No active API key configured for provider {conv.provider!r}.",
        )

    try:
        api_key = decrypt_secret(key_row.encrypted_api_key)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=str(exc),
        ) from exc

    user_msg = AIMessage(conversation_id=conv.id, role="user", content=text, tool_calls_log=[])
    db.add(user_msg)
    await db.flush()

    msgs = (
        await db.execute(
            select(AIMessage)
            .where(AIMessage.conversation_id == conv.id)
            .order_by(AIMessage.created_at.asc())
        )
    ).scalars().all()
    history = [{"role": m.role, "content": m.content} for m in msgs]

    try:
        reply_text, tool_log = await run_copilot_turn(
            db,
            provider=conv.provider,
            api_key=api_key,
            model=conv.model,
            history=history,
            base_url=key_row.base_url,
            owner_id=user.id,
        )
    except Exception as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"AI provider call failed: {exc}",
        ) from exc

    assistant_msg = AIMessage(
        conversation_id=conv.id,
        role="assistant",
        content=reply_text,
        tool_calls_log=tool_log,
    )
    db.add(assistant_msg)
    if conv.title == "Nueva conversación":
        conv.title = text[:60]
    conv.updated_at = datetime.now(UTC)
    await db.commit()

    return {
        "user_message_id": str(user_msg.id),
        "assistant_message": {
            "id": str(assistant_msg.id),
            "role": "assistant",
            "content": reply_text,
            "tool_calls_log": tool_log,
            "created_at": assistant_msg.created_at.isoformat(),
        },
    }


@router.get("/export-context")
async def export_context(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    fmt: Annotated[str, Query(alias="format", pattern="^(markdown|json)$")] = "markdown",
    base_currency: Annotated[str, Query()] = "EUR",
) -> dict[str, Any]:
    """Export a paste-ready Markdown or structured JSON snapshot for any external AI chat."""
    return await build_export_context(db, fmt=fmt, base_currency=base_currency, owner_id=user.id)
