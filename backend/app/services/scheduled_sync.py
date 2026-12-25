"""Scheduled background synchronization for official read-only broker APIs."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import AsyncSessionLocal
from app.models.connection import BrokerConnection
from app.parsers.base import BrokerType
from app.services.trading212_sync import Trading212RateLimitError, sync_trading212_connection

logger = logging.getLogger(__name__)

# Slight headroom below nominal periods so Hobby's 15-min jitter never skips a cycle.
SYNC_INTERVALS: dict[str, timedelta] = {
    "daily": timedelta(hours=20),
    "weekly": timedelta(days=6, hours=20),
    "monthly": timedelta(days=29, hours=20),
    "quarterly": timedelta(days=89, hours=20),
}


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


def is_connection_due_for_sync(conn: BrokerConnection, now: datetime) -> bool:
    """Return True when an enabled official-API connection should be synced now."""
    if (
        not conn.enabled
        or conn.sync_mode != "api_official"
        or not conn.credentials_encrypted
        or conn.schedule == "manual"
    ):
        return False

    # Always collect a previously queued Trading 212 CSV export on the next scheduled pass.
    if conn.pending_sync_ref:
        return True

    interval = SYNC_INTERVALS.get(conn.schedule)
    if interval is None:
        return False

    last_synced = _as_utc(conn.last_synced_at)
    if last_synced is None:
        return True

    return (now - last_synced) >= interval


async def run_due_broker_syncs(
    db: AsyncSession,
    *,
    now: datetime | None = None,
) -> dict[str, int]:
    """Run scheduled sync for every due API-connected broker across all users."""
    current = now or datetime.now(UTC)
    stmt = select(BrokerConnection).where(
        BrokerConnection.enabled.is_(True),
        BrokerConnection.sync_mode == "api_official",
        BrokerConnection.credentials_encrypted.is_not(None),
        BrokerConnection.schedule != "manual",
    )
    connections = (await db.execute(stmt)).scalars().all()

    stats = {
        "checked": len(connections),
        "due": 0,
        "completed": 0,
        "processing": 0,
        "rate_limited": 0,
        "errors": 0,
    }

    for conn in connections:
        if not is_connection_due_for_sync(conn, current):
            continue
        stats["due"] += 1

        if conn.broker != BrokerType.TRADING_212.value:
            continue

        try:
            res = await sync_trading212_connection(db, conn, conn.owner_id)
            if res.get("status") == "completed":
                stats["completed"] += 1
            else:
                stats["processing"] += 1
        except Trading212RateLimitError:
            conn.last_status = "processing" if conn.pending_sync_ref else conn.last_status
            conn.last_error = None
            await db.commit()
            stats["rate_limited"] += 1
        except ValueError as exc:
            conn.last_status = "failed"
            conn.last_error = str(exc)
            await db.commit()
            stats["errors"] += 1
            logger.warning("Scheduled sync failed for connection %s: %s", conn.id, exc)
        except Exception:
            conn.last_status = "failed"
            conn.last_error = "Error inesperado durante la sincronización programada."
            await db.commit()
            stats["errors"] += 1
            logger.exception("Unexpected error in scheduled sync for connection %s", conn.id)

    return stats


async def run_scheduled_sync_job() -> dict[str, int]:
    """Open an isolated DB session and execute all due scheduled broker syncs."""
    async with AsyncSessionLocal() as db:
        return await run_due_broker_syncs(db)
