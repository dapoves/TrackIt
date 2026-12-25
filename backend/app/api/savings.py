from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import BetaUser
from app.db.session import get_db
from app.services.savings import (
    SAVINGS_CATEGORIES,
    build_savings_summary,
    list_savings_transactions,
    upsert_merchant_rule,
)

router = APIRouter(prefix="/savings", tags=["savings"])


class MerchantRulePayload(BaseModel):
    merchant: str
    category: str


@router.get("/summary")
async def get_savings_summary(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    month: Annotated[str | None, Query()] = None,
    include_transfers: Annotated[bool, Query()] = False,
) -> dict[str, Any]:
    return await build_savings_summary(
        db, month=month, include_transfers=include_transfers, owner_id=user.id
    )


@router.get("/transactions")
async def get_savings_transactions(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    month: Annotated[str | None, Query()] = None,
    category: Annotated[str | None, Query()] = None,
    broker: Annotated[str | None, Query()] = None,
    search: Annotated[str | None, Query()] = None,
    include_transfers: Annotated[bool, Query()] = False,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
) -> dict[str, Any]:
    items = await list_savings_transactions(
        db,
        month=month,
        category=category,
        broker=broker,
        search=search,
        include_transfers=include_transfers,
        limit=limit,
        owner_id=user.id,
    )
    return {"categories": SAVINGS_CATEGORIES, "items": items}


@router.put("/merchant-rules")
async def save_merchant_rule(
    payload: MerchantRulePayload,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, str]:
    return await upsert_merchant_rule(db, payload.merchant, payload.category, owner_id=user.id)
