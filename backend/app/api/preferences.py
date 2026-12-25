from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import BetaUser, owner_filter
from app.db.session import get_db
from app.models.preferences import UserPreference

router = APIRouter(prefix="/preferences", tags=["preferences"])

DEFAULTS = {
    "base_currency": "EUR",
    "default_benchmark": "^GSPC",
    "theme": "dark",
}


class PreferencesUpdate(BaseModel):
    base_currency: str | None = None
    default_benchmark: str | None = None
    theme: str | None = None


@router.get("")
async def get_preferences(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, str]:
    rows = (
        await db.execute(
            select(UserPreference).where(owner_filter(UserPreference.owner_id, user.id))
        )
    ).scalars().all()
    out = dict(DEFAULTS)
    for r in rows:
        out[r.pref_key] = r.pref_value
    return out


@router.put("")
async def update_preferences(
    payload: PreferencesUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, str]:
    updates = payload.model_dump(exclude_none=True)
    for key, val in updates.items():
        if key not in DEFAULTS:
            continue
        stmt = pg_insert(UserPreference).values(
            owner_id=user.id, pref_key=key, pref_value=str(val)[:120]
        )
        stmt = stmt.on_conflict_do_update(
            constraint="uq_user_preferences_owner_key",
            set_={"pref_value": stmt.excluded.pref_value},
        )
        await db.execute(stmt)
    if updates:
        await db.commit()
    return await get_preferences(db, user)
