from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.session import get_db
from app.parsers.base import BrokerType

router = APIRouter(prefix="/health", tags=["health"])


@router.get("")
async def health_check() -> dict[str, object]:
    """Return service status, default base currency, and supported brokers."""
    settings = get_settings()
    return {
        "status": "ok",
        "service": "trackit-backend",
        "default_base_currency": settings.default_base_currency,
        "supported_brokers": [broker.value for broker in BrokerType],
    }


@router.get("/db")
async def database_health_check(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, str]:
    """Verify live connectivity to PostgreSQL."""
    try:
        await db.execute(text("SELECT 1"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Database connection failed: {exc}",
        ) from exc
    return {"status": "ok", "database": "connected"}
