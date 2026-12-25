from typing import Annotated, Any

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import BetaUser, owner_filter
from app.db.session import get_db
from app.models.portfolio import BrokerAccount, Portfolio
from app.models.snapshot import CashSnapshotRecord, PositionSnapshotRecord
from app.models.transaction import Transaction

router = APIRouter(prefix="/portfolios", tags=["portfolios"])


@router.get("/summary")
async def portfolio_summary(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
) -> dict[str, Any]:
    """Return a high-level summary of the Canonical Ledger contents for the current user."""
    portfolios = (
        await db.execute(select(Portfolio).where(owner_filter(Portfolio.owner_id, user.id)))
    ).scalars().all()
    accounts = (
        await db.execute(
            select(BrokerAccount)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, user.id))
        )
    ).scalars().all()
    asset_count = (
        await db.execute(
            select(func.count(func.distinct(Transaction.asset_id)))
            .join(BrokerAccount, BrokerAccount.id == Transaction.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, user.id), Transaction.asset_id.is_not(None))
        )
    ).scalar_one()

    tx_by_broker_stmt = (
        select(BrokerAccount.broker, Transaction.tx_type, func.count(Transaction.id))
        .join(BrokerAccount, BrokerAccount.id == Transaction.broker_account_id)
        .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
        .where(owner_filter(Portfolio.owner_id, user.id))
        .group_by(BrokerAccount.broker, Transaction.tx_type)
    )
    tx_rows = (await db.execute(tx_by_broker_stmt)).all()
    by_broker: dict[str, dict[str, int]] = {}
    total_txs = 0
    for broker, tx_type, cnt in tx_rows:
        by_broker.setdefault(broker, {})[tx_type] = cnt
        total_txs += cnt

    pos_snaps = (
        (
            await db.execute(
                select(PositionSnapshotRecord)
                .join(BrokerAccount, BrokerAccount.id == PositionSnapshotRecord.broker_account_id)
                .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
                .where(owner_filter(Portfolio.owner_id, user.id))
                .order_by(PositionSnapshotRecord.as_of.desc())
            )
        )
        .scalars()
        .all()
    )
    cash_snaps = (
        await db.execute(
            select(CashSnapshotRecord)
            .join(BrokerAccount, BrokerAccount.id == CashSnapshotRecord.broker_account_id)
            .join(Portfolio, Portfolio.id == BrokerAccount.portfolio_id)
            .where(owner_filter(Portfolio.owner_id, user.id))
            .order_by(CashSnapshotRecord.as_of.desc())
        )
    ).scalars().all()

    return {
        "portfolios": [
            {"id": str(p.id), "name": p.name, "base_currency": p.base_currency} for p in portfolios
        ],
        "broker_accounts": [
            {"id": str(a.id), "broker": a.broker, "label": a.label} for a in accounts
        ],
        "asset_count": asset_count,
        "total_transactions": total_txs,
        "transactions_by_broker": by_broker,
        "position_snapshots": [
            {
                "ticker": s.ticker,
                "isin": s.isin,
                "asset_name": s.asset_name,
                "asset_class": s.asset_class,
                "quantity": str(s.quantity),
                "market_value": str(s.market_value) if s.market_value is not None else None,
                "currency": s.currency,
                "as_of": s.as_of.isoformat(),
            }
            for s in pos_snaps
        ],
        "cash_snapshots": [
            {
                "currency": c.currency,
                "amount": str(c.amount),
                "label": c.label,
                "as_of": c.as_of.isoformat(),
            }
            for c in cash_snaps
        ],
    }
