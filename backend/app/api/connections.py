from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import BetaUser, owner_filter
from app.db.session import get_db
from app.models.connection import BrokerConnection
from app.models.import_batch import ImportBatch
from app.models.portfolio import BrokerAccount, Portfolio
from app.models.snapshot import CashSnapshotRecord, PositionSnapshotRecord
from app.models.transaction import Transaction
from app.parsers.base import BrokerType

router = APIRouter(prefix="/connections", tags=["connections"])

SUPPORTED_BROKERS: tuple[BrokerType, ...] = (
    BrokerType.TRADE_REPUBLIC,
    BrokerType.TRADING_212,
    BrokerType.REVOLUT_X,
    BrokerType.REVOLUT,
    BrokerType.INTERACTIVE_BROKERS,
)

OFFICIAL_API_BROKERS: set[str] = {
    BrokerType.TRADING_212.value,
    BrokerType.INTERACTIVE_BROKERS.value,
    BrokerType.REVOLUT_X.value,
}

SCHEDULE_DAYS: dict[str, int] = {
    "weekly": 7,
    "monthly": 30,
    "quarterly": 90,
}

ScheduleValue = Literal["manual", "weekly", "monthly", "quarterly"]
SyncModeValue = Literal["manual", "api_official", "email_inbound", "aggregator"]


class ConnectionUpdateRequest(BaseModel):
    schedule: ScheduleValue | None = None
    enabled: bool | None = None
    notes: str | None = Field(default=None, max_length=300)


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


@router.get("")
async def list_connections(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, Any]:
    """Return freshness, import stats, and schedule config for all supported brokers."""
    now = datetime.now(UTC)

    conn_rows = (
        await db.execute(
            select(BrokerConnection).where(owner_filter(BrokerConnection.owner_id, user.id))
        )
    ).scalars().all()
    conn_by_broker = {c.broker: c for c in conn_rows}

    # Aggregate import batch stats per broker scoped to user's portfolios
    batch_stats_stmt = (
        select(
            ImportBatch.broker,
            func.count(ImportBatch.id),
            func.max(ImportBatch.created_at),
        )
        .join(BrokerAccount, BrokerAccount.id == ImportBatch.broker_account_id)
        .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
        .where(owner_filter(Portfolio.owner_id, user.id))
        .group_by(ImportBatch.broker)
    )
    batch_stats: dict[str, tuple[int, datetime | None]] = {
        row[0]: (int(row[1]), _as_utc(row[2]))
        for row in (await db.execute(batch_stats_stmt)).all()
    }

    # Latest batch per broker (for warning count / status)
    latest_batches_stmt = (
        select(ImportBatch)
        .join(BrokerAccount, BrokerAccount.id == ImportBatch.broker_account_id)
        .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
        .where(owner_filter(Portfolio.owner_id, user.id))
        .order_by(ImportBatch.created_at.desc())
    )
    latest_batch_by_broker: dict[str, ImportBatch] = {}
    for b in (await db.execute(latest_batches_stmt)).scalars().all():
        latest_batch_by_broker.setdefault(b.broker, b)

    # Transaction counts and latest executed_at per broker
    tx_stats_stmt = (
        select(
            BrokerAccount.broker,
            func.count(Transaction.id),
            func.max(Transaction.executed_at),
        )
        .join(BrokerAccount, BrokerAccount.id == Transaction.broker_account_id)
        .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
        .where(owner_filter(Portfolio.owner_id, user.id))
        .group_by(BrokerAccount.broker)
    )
    tx_stats: dict[str, tuple[int, datetime | None]] = {
        row[0]: (int(row[1]), _as_utc(row[2]))
        for row in (await db.execute(tx_stats_stmt)).all()
    }

    # Latest snapshot dates per broker (covers snapshot-only statements)
    pos_snap_stmt = (
        select(BrokerAccount.broker, func.max(PositionSnapshotRecord.as_of))
        .join(BrokerAccount, BrokerAccount.id == PositionSnapshotRecord.broker_account_id)
        .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
        .where(owner_filter(Portfolio.owner_id, user.id))
        .group_by(BrokerAccount.broker)
    )
    pos_snap_max: dict[str, datetime | None] = {
        row[0]: _as_utc(row[1]) for row in (await db.execute(pos_snap_stmt)).all()
    }

    cash_snap_stmt = (
        select(BrokerAccount.broker, func.max(CashSnapshotRecord.as_of))
        .join(BrokerAccount, BrokerAccount.id == CashSnapshotRecord.broker_account_id)
        .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
        .where(owner_filter(Portfolio.owner_id, user.id))
        .group_by(BrokerAccount.broker)
    )
    cash_snap_max: dict[str, datetime | None] = {
        row[0]: _as_utc(row[1]) for row in (await db.execute(cash_snap_stmt)).all()
    }

    items: list[dict[str, Any]] = []
    connected_count = 0
    due_count = 0

    for broker_enum in SUPPORTED_BROKERS:
        broker = broker_enum.value
        conn = conn_by_broker.get(broker)
        batch_count, last_import_at = batch_stats.get(broker, (0, None))
        tx_count, last_tx_at = tx_stats.get(broker, (0, None))
        latest_batch = latest_batch_by_broker.get(broker)

        event_candidates = [
            dt for dt in (last_tx_at, pos_snap_max.get(broker), cash_snap_max.get(broker)) if dt
        ]
        last_event_at = max(event_candidates) if event_candidates else None

        schedule = conn.schedule if conn else "monthly"
        sync_mode = conn.sync_mode if conn else "manual"
        enabled = conn.enabled if conn else True
        last_synced_at = _as_utc(conn.last_synced_at) if conn else None
        last_warnings_count = (
            len(latest_batch.warnings) if latest_batch and latest_batch.warnings else 0
        )
        last_batch_status = latest_batch.status if latest_batch else None
        last_error = conn.last_error if conn else None

        is_connected = batch_count > 0 or last_synced_at is not None
        if is_connected:
            connected_count += 1

        reference_dt = max(
            [dt for dt in (last_import_at, last_synced_at) if dt],
            default=None,
        )
        days_since_import = (
            max(0, (now - reference_dt).days) if reference_dt is not None else None
        )
        days_since_event = (
            max(0, (now - last_event_at).days) if last_event_at is not None else None
        )

        interval_days = SCHEDULE_DAYS.get(schedule)
        next_due_at: str | None = None
        is_due = False
        if is_connected and enabled and interval_days is not None and reference_dt is not None:
            due_dt = reference_dt + timedelta(days=interval_days)
            next_due_at = due_dt.isoformat()
            is_due = now >= due_dt

        if not is_connected:
            freshness_status = "not_connected"
        elif last_error or last_batch_status == "failed":
            freshness_status = "error"
        elif is_due:
            freshness_status = "due"
            due_count += 1
        else:
            freshness_status = "up_to_date"

        items.append(
            {
                "broker": broker,
                "sync_mode": sync_mode,
                "schedule": schedule,
                "enabled": enabled,
                "notes": conn.notes if conn else None,
                "supports_official_api": broker in OFFICIAL_API_BROKERS,
                "is_connected": is_connected,
                "freshness_status": freshness_status,
                "batch_count": batch_count,
                "tx_count": tx_count,
                "last_import_at": last_import_at.isoformat() if last_import_at else None,
                "last_synced_at": last_synced_at.isoformat() if last_synced_at else None,
                "last_event_at": last_event_at.isoformat() if last_event_at else None,
                "recommended_from_date": (
                    last_event_at.date().isoformat() if last_event_at else None
                ),
                "days_since_import": days_since_import,
                "days_since_event": days_since_event,
                "next_due_at": next_due_at,
                "last_warnings_count": last_warnings_count,
                "last_error": last_error,
            }
        )

    return {
        "connections": items,
        "summary": {
            "connected_count": connected_count,
            "due_count": due_count,
            "total_supported": len(SUPPORTED_BROKERS),
        },
    }


@router.put("/{broker}")
async def update_connection(
    broker: str,
    payload: ConnectionUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, Any]:
    """Update schedule or enabled state for a broker connection."""
    valid_brokers = {b.value for b in SUPPORTED_BROKERS}
    if broker not in valid_brokers:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Unsupported broker.",
        )

    conn = (
        await db.execute(
            select(BrokerConnection).where(
                owner_filter(BrokerConnection.owner_id, user.id),
                BrokerConnection.broker == broker,
            )
        )
    ).scalar_one_or_none()

    if conn is None:
        conn = BrokerConnection(
            owner_id=user.id,
            broker=broker,
            sync_mode="manual",
            schedule=payload.schedule or "monthly",
            enabled=payload.enabled if payload.enabled is not None else True,
            notes=payload.notes,
        )
        db.add(conn)
    else:
        if payload.schedule is not None:
            conn.schedule = payload.schedule
        if payload.enabled is not None:
            conn.enabled = payload.enabled
        if payload.notes is not None:
            conn.notes = payload.notes

    await db.commit()
    await db.refresh(conn)
    return {
        "broker": conn.broker,
        "sync_mode": conn.sync_mode,
        "schedule": conn.schedule,
        "enabled": conn.enabled,
        "notes": conn.notes,
        "updated_at": conn.updated_at.isoformat(),
    }
