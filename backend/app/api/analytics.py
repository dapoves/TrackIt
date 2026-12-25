from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import BetaUser
from app.core.security import check_rate_limit
from app.db.session import get_db
from app.models.asset import Asset
from app.services.analytics import (
    _compute_cash_ledger,
    build_portfolio_history,
    build_position_detail,
    build_reconciliation,
    compute_daily_changes,
    compute_deep_diversification,
    run_portfolio_engine,
    serialize_overview,
    serialize_positions,
    sync_all_market_data,
)
from app.services.market_data import load_fx_lookup, sync_asset_metadata

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/overview")
async def get_overview(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    base_currency: Annotated[str, Query()] = "EUR",
    include_banking: Annotated[bool, Query()] = False,
) -> dict[str, Any]:
    res, _, _ = await run_portfolio_engine(
        db, base_currency=base_currency, include_banking=include_banking, owner_id=user.id
    )
    _, d_base, d_pct = await compute_daily_changes(db, res, base_currency=base_currency)

    fx_table = await load_fx_lookup(db)
    base_ccy = base_currency.upper()

    def fx_at(from_ccy: str, _on_dt: Any) -> Decimal:
        f = from_ccy.upper()
        if f == base_ccy:
            return Decimal("1")
        series = fx_table.get((f, base_ccy))
        return series[-1][1] if series else Decimal("1")

    today = datetime.now(UTC).date()
    cash_by_date, cash_sources = await _compute_cash_ledger(
        db, base_ccy, fx_at, [today], owner_id=user.id
    )
    cash_map = cash_by_date.get(today, {})

    # Net money deployed into investments (cost basis adjusted by realized P&L)
    money_invested_net = (
        res.total_market_value - res.total_unrealized_pnl_fifo - res.total_realized_pnl
    )
    return serialize_overview(
        res,
        daily_change_base=d_base,
        daily_change_pct=d_pct,
        cash_by_broker=cash_map,
        cash_sources=cash_sources,
        money_invested_net=money_invested_net,
    )


@router.get("/history")
async def get_history(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    period: Annotated[str, Query(pattern="^(1M|3M|YTD|1Y|ALL)$")] = "1Y",
    base_currency: Annotated[str, Query()] = "EUR",
    benchmark: Annotated[str | None, Query()] = None,
) -> dict[str, Any]:
    return await build_portfolio_history(
        db, period=period, base_currency=base_currency, benchmark=benchmark, owner_id=user.id
    )


@router.get("/positions")
async def get_positions(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    base_currency: Annotated[str, Query()] = "EUR",
    method: Annotated[str, Query(pattern="^(fifo|avg)$")] = "fifo",
    include_banking: Annotated[bool, Query()] = False,
) -> dict[str, Any]:
    res, _, _ = await run_portfolio_engine(
        db, base_currency=base_currency, include_banking=include_banking, owner_id=user.id
    )
    daily_changes, _, _ = await compute_daily_changes(db, res, base_currency=base_currency)
    return {
        "base_currency": res.base_currency,
        "method": method,
        "positions": serialize_positions(res, method=method, daily_changes=daily_changes),
        "closed_positions": res.closed_positions_pnl,
    }


@router.get("/positions/{asset_id}")
async def get_position_detail(
    asset_id: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    base_currency: Annotated[str, Query()] = "EUR",
) -> dict[str, Any]:
    detail = await build_position_detail(
        db, asset_id, base_currency=base_currency, owner_id=user.id
    )
    if detail is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found.")
    return detail


@router.get("/realized")
async def get_realized_sales(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    base_currency: Annotated[str, Query()] = "EUR",
    year: Annotated[int | None, Query()] = None,
) -> dict[str, Any]:
    res, _, _ = await run_portfolio_engine(db, base_currency=base_currency, owner_id=user.id)
    sales = [s for s in res.realized_sales if year is None or s.sold_at.year == year]
    total_pnl = sum((s.realized_pnl_base for s in sales), Decimal("0"))
    return {
        "base_currency": res.base_currency,
        "year": year,
        "total_realized_pnl": str(total_pnl.quantize(Decimal("0.01"))),
        "count": len(sales),
        "sales": [
            {
                "tx_id": s.tx_id,
                "sold_at": s.sold_at.isoformat(),
                "acquired_at": s.acquired_at.isoformat(),
                "broker": s.broker,
                "asset": s.asset_label,
                "asset_name": s.asset_name,
                "isin": s.isin,
                "ticker": s.ticker,
                "quantity": str(s.quantity.normalize()),
                "proceeds_base": str(s.proceeds_base.quantize(Decimal("0.01"))),
                "cost_basis_base": str(s.cost_basis_base.quantize(Decimal("0.01"))),
                "fee_base": str(s.fee_base.quantize(Decimal("0.01"))),
                "realized_pnl_base": str(s.realized_pnl_base.quantize(Decimal("0.01"))),
            }
            for s in sales
        ],
    }


@router.get("/income")
async def get_income(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    base_currency: Annotated[str, Query()] = "EUR",
    include_banking: Annotated[bool, Query()] = False,
) -> dict[str, Any]:
    res, _, _ = await run_portfolio_engine(
        db, base_currency=base_currency, include_banking=include_banking, owner_id=user.id
    )
    return {
        "base_currency": res.base_currency,
        "totals": {
            "dividends": str(res.total_dividends.quantize(Decimal("0.01"))),
            "interest": str(res.total_interest.quantize(Decimal("0.01"))),
            "fees": str(res.total_fees.quantize(Decimal("0.01"))),
            "taxes": str(res.total_taxes.quantize(Decimal("0.01"))),
        },
        "by_month": res.income_by_month,
        "by_broker": {
            brk: {k: str(v.quantize(Decimal("0.01"))) for k, v in vals.items()}
            for brk, vals in res.income_by_broker.items()
        },
    }


@router.get("/diversification")
async def get_diversification(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    base_currency: Annotated[str, Query()] = "EUR",
) -> dict[str, Any]:
    res, _, _ = await run_portfolio_engine(db, base_currency=base_currency, owner_id=user.id)
    asset_rows = (await db.execute(select(Asset))).scalars().all()
    assets_by_id = {str(a.id): a for a in asset_rows}
    deep = compute_deep_diversification(res.positions, assets_by_id, res.total_market_value)
    return {
        "base_currency": res.base_currency,
        "total_market_value": str(res.total_market_value.quantize(Decimal("0.01"))),
        **res.diversification,
        **deep,
    }


@router.post("/sync-metadata")
async def trigger_metadata_sync(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    force: Annotated[bool, Query()] = False,
) -> dict[str, Any]:
    check_rate_limit(f"meta-sync:{user.id or 'local'}", limit=5, window_sec=60.0)
    assets = (await db.execute(select(Asset))).scalars().all()
    return await sync_asset_metadata(db, list(assets), force=force)


@router.get("/reconciliation")
async def get_reconciliation(
    db: Annotated[AsyncSession, Depends(get_db)],
    user: BetaUser,
    base_currency: Annotated[str, Query()] = "EUR",
) -> dict[str, Any]:
    res, pos_snaps, _ = await run_portfolio_engine(
        db, base_currency=base_currency, owner_id=user.id
    )
    return {"items": await build_reconciliation(db, res, pos_snaps, owner_id=user.id)}


@router.post("/sync-market-data")
async def trigger_market_sync(
    db: Annotated[AsyncSession, Depends(get_db)],
    _user: BetaUser,
    base_currency: Annotated[str, Query()] = "EUR",
) -> dict[str, Any]:
    return await sync_all_market_data(db, base_currency=base_currency)
