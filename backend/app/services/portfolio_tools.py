"""Read-only portfolio tool registry shared by BOTH the BYOK Copilot and the MCP server.

Every tool returns JSON-serializable data computed directly from the Canonical Ledger
using the exact same Decimal analytics engine as the web dashboard.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.asset import Asset
from app.services.analytics import (
    _compute_cash_ledger,
    build_position_detail,
    build_reconciliation,
    compute_daily_changes,
    compute_deep_diversification,
    run_portfolio_engine,
    serialize_overview,
    serialize_positions,
)
from app.services.market_data import load_fx_lookup
from app.services.savings import build_savings_summary

TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "name": "get_portfolio_overview",
        "description": (
            "Return consolidated portfolio overview: total wealth (invested + cash), "
            "net money invested, gain vs. not investing, unrealized/realized P&L, FX impact, "
            "XIRR, dividends, interest, fees, taxes, and daily change."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "base_currency": {
                    "type": "string",
                    "description": "Base reporting currency (default EUR).",
                }
            },
        },
    },
    {
        "name": "get_positions",
        "description": (
            "List open portfolio positions (and closed positions P&L summary). "
            "Supports FIFO or Weighted Average Cost ('avg'), optional broker/class filter."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "method": {"type": "string", "enum": ["fifo", "avg"]},
                "asset_class": {"type": "string", "enum": ["ETF", "STOCK", "CRYPTO"]},
                "broker": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200},
                "base_currency": {"type": "string"},
            },
        },
    },
    {
        "name": "get_position_detail",
        "description": (
            "Inspect one asset in detail by ticker, ISIN, asset_id, or partial name: "
            "returns open FIFO lots, broker breakdown, FX impact, and recent transactions."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Asset ticker, ISIN, name, or UUID."},
                "base_currency": {"type": "string"},
            },
            "required": ["query"],
        },
    },
    {
        "name": "get_realized_sales",
        "description": "List FIFO realized sales (gains/losses) for tax analysis.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "year": {"type": "integer", "description": "Tax year, e.g. 2026."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 300},
                "base_currency": {"type": "string"},
            },
        },
    },
    {
        "name": "get_income_and_fees",
        "description": (
            "Return dividends, interest, withholding taxes, and broker fees "
            "grouped by month and by broker."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {"base_currency": {"type": "string"}},
        },
    },
    {
        "name": "get_diversification",
        "description": (
            "Return portfolio weights by asset class, broker, currency, top 15 holdings, "
            "sector (with ETF look-through), country, region, and merged underlying ETF+direct "
            "exposure with coverage percentages."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {"base_currency": {"type": "string"}},
        },
    },
    {
        "name": "get_savings_summary",
        "description": (
            "Return personal cashflow summary (income, expenses, net savings, savings rate, "
            "and spending by category) for a given month (YYYY-MM) or 'all'."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "month": {"type": "string", "description": "YYYY-MM or 'all'."},
                "include_transfers": {"type": "boolean"},
            },
        },
    },
    {
        "name": "get_reconciliation",
        "description": (
            "Compare engine-computed live share/crypto quantities against official broker "
            "snapshots (IBKR, Revolut)."
        ),
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "export_portfolio_context",
        "description": (
            "Generate a complete snapshot of the portfolio (overview, diversification, top "
            "positions, income, and reconciliation) in Markdown or JSON."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "format": {"type": "string", "enum": ["markdown", "json"]},
                "base_currency": {"type": "string"},
            },
        },
    },
]


async def _compute_full_overview(
    db: AsyncSession,
    base_currency: str = "EUR",
    owner_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    res, _, _ = await run_portfolio_engine(
        db, base_currency=base_currency, owner_id=owner_id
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
        db, base_ccy, fx_at, [today], owner_id=owner_id
    )
    money_invested_net = (
        res.total_market_value - res.total_unrealized_pnl_fifo - res.total_realized_pnl
    )
    return serialize_overview(
        res,
        daily_change_base=d_base,
        daily_change_pct=d_pct,
        cash_by_broker=cash_by_date.get(today, {}),
        cash_sources=cash_sources,
        money_invested_net=money_invested_net,
    )


async def build_export_context(
    db: AsyncSession,
    *,
    fmt: str = "markdown",
    base_currency: str = "EUR",
    owner_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Build a paste-ready Markdown or structured JSON snapshot of the user's portfolio."""
    overview = await _compute_full_overview(db, base_currency=base_currency, owner_id=owner_id)
    res, pos_snaps, _ = await run_portfolio_engine(
        db, base_currency=base_currency, owner_id=owner_id
    )
    daily_changes, _, _ = await compute_daily_changes(db, res, base_currency=base_currency)
    positions = serialize_positions(res, method="fifo", daily_changes=daily_changes)
    recon = await build_reconciliation(db, res, pos_snaps, owner_id=owner_id)
    savings = await build_savings_summary(db, owner_id=owner_id)

    payload: dict[str, Any] = {
        "generated_at": datetime.now(UTC).isoformat(),
        "overview": overview,
        "diversification": res.diversification,
        "positions": positions,
        "closed_positions": res.closed_positions_pnl,
        "income_by_broker": {
            b: {k: str(v.quantize(Decimal("0.01"))) for k, v in vals.items()}
            for b, vals in res.income_by_broker.items()
        },
        "reconciliation": recon,
        "savings_overview": {
            "income": savings["income"],
            "expenses": savings["expenses"],
            "net_savings": savings["net_savings"],
            "savings_rate_pct": savings["savings_rate_pct"],
            "top_categories": savings["by_category"][:8],
        },
    }
    if fmt == "json":
        return {"format": "json", "data": payload}

    lines = [
        f"# TrackIt Portfolio Context ({overview['base_currency']})",
        f"Generated: {payload['generated_at']}",
        "",
        "## Overview",
        f"- **Total wealth (invested + cash)**: {overview['total_wealth']} {base_currency}",
        f"- **Invested value**: {overview['total_market_value']} {base_currency}",
        f"- **Cash total**: {overview['total_cash']} {base_currency}",
        f"- **Net money invested**: {overview['money_invested_net']} {base_currency}",
        f"- **Gain vs. not investing**: {overview['invest_diff_base']} {base_currency}"
        f" ({overview['invest_diff_pct']}%)",
        f"- **Unrealized P&L (FIFO)**: {overview['total_unrealized_pnl_fifo']} {base_currency}"
        f" ({overview['total_unrealized_pct']}%)",
        f"- **Realized P&L (FIFO)**: {overview['total_realized_pnl']} {base_currency}",
        f"- **Asset return / FX impact**: {overview['total_asset_return']} /"
        f" {overview['total_fx_impact']} {base_currency}",
        f"- **XIRR**: {overview['xirr_pct']}%",
        f"- **Dividends / Interest / Fees / Taxes**: {overview['total_dividends']} /"
        f" {overview['total_interest']} / {overview['total_fees']} / {overview['total_taxes']}",
        f"- **Savings rate (all time)**: {savings['savings_rate_pct']}%"
        f" (net {savings['net_savings']} {base_currency})",
        "",
        "## Diversification",
        "- By class: "
        + ", ".join(
            f"{x['key']} {x['weight_pct']}%" for x in res.diversification["by_asset_class"]
        ),
        "- By broker: "
        + ", ".join(f"{x['key']} {x['weight_pct']}%" for x in res.diversification["by_broker"]),
        "- By currency: "
        + ", ".join(f"{x['key']} {x['weight_pct']}%" for x in res.diversification["by_currency"]),
        "",
        f"## Open Positions ({len(positions)})",
        "| Name | Ticker/ISIN | Class | Qty | Value | P&L (FIFO) | % | Weight |",
        "| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for p in positions[:50]:
        sym = p["ticker"] or p["isin"] or "—"
        lines.append(
            f"| {p['name']} | {sym} | {p['asset_class']} | {p['quantity']} | "
            f"{p['market_value_base']} | {p['unrealized_pnl_base']} | "
            f"{p['unrealized_pnl_pct']}% | {p['weight_pct']}% |"
        )
    if len(positions) > 50:
        lines.append(f"... ({len(positions) - 50} smaller positions omitted)")

    return {"format": "markdown", "markdown": "\n".join(lines)}


async def execute_portfolio_tool(
    db: AsyncSession,
    name: str,
    arguments: dict[str, Any] | None = None,
    *,
    owner_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Dispatch a read-only portfolio tool by name, strictly scoped to owner_id."""
    args = arguments or {}
    base_currency = str(args.get("base_currency") or "EUR").upper()

    if name == "get_portfolio_overview":
        return await _compute_full_overview(db, base_currency=base_currency, owner_id=owner_id)

    if name == "get_positions":
        method = str(args.get("method") or "fifo").lower()
        if method not in ("fifo", "avg"):
            method = "fifo"
        res, _, _ = await run_portfolio_engine(
            db, base_currency=base_currency, owner_id=owner_id
        )
        daily_changes, _, _ = await compute_daily_changes(db, res, base_currency=base_currency)
        items = serialize_positions(res, method=method, daily_changes=daily_changes)
        asset_class = args.get("asset_class")
        broker = args.get("broker")
        if asset_class:
            items = [p for p in items if p["asset_class"] == str(asset_class).upper()]
        if broker:
            items = [p for p in items if str(broker) in p["brokers"]]
        limit = int(args.get("limit") or 100)
        return {
            "base_currency": base_currency,
            "method": method,
            "total_matching": len(items),
            "positions": items[:limit],
            "closed_positions": res.closed_positions_pnl[:30],
        }

    if name == "get_position_detail":
        query = str(args.get("query") or "").strip()
        if not query:
            return {"error": "query is required"}
        res, _, _ = await run_portfolio_engine(
            db, base_currency=base_currency, owner_id=owner_id
        )
        q_low = query.lower()
        match = next(
            (
                p
                for p in res.positions
                if p.asset_id == query
                or (p.ticker and p.ticker.lower() == q_low)
                or (p.isin and p.isin.lower() == q_low)
            ),
            None,
        ) or next((p for p in res.positions if q_low in p.name.lower()), None)
        if match is None:
            return {"error": f"No open position found matching {query!r}."}
        detail = await build_position_detail(
            db, match.asset_id, base_currency=base_currency, owner_id=owner_id
        )
        return detail or {"error": "Asset not found."}

    if name == "get_realized_sales":
        year = args.get("year")
        limit = int(args.get("limit") or 150)
        res, _, _ = await run_portfolio_engine(
            db, base_currency=base_currency, owner_id=owner_id
        )
        sales = [s for s in res.realized_sales if year is None or s.sold_at.year == int(year)]
        total_pnl = sum((s.realized_pnl_base for s in sales), Decimal("0"))
        return {
            "base_currency": base_currency,
            "year": year,
            "total_realized_pnl": str(total_pnl.quantize(Decimal("0.01"))),
            "count": len(sales),
            "sales": [
                {
                    "sold_at": s.sold_at.isoformat(),
                    "acquired_at": s.acquired_at.isoformat(),
                    "broker": s.broker,
                    "asset_name": s.asset_name,
                    "symbol": s.asset_label,
                    "quantity": str(s.quantity.normalize()),
                    "proceeds_base": str(s.proceeds_base.quantize(Decimal("0.01"))),
                    "cost_basis_base": str(s.cost_basis_base.quantize(Decimal("0.01"))),
                    "fee_base": str(s.fee_base.quantize(Decimal("0.01"))),
                    "realized_pnl_base": str(s.realized_pnl_base.quantize(Decimal("0.01"))),
                }
                for s in sales[:limit]
            ],
        }

    if name == "get_income_and_fees":
        res, _, _ = await run_portfolio_engine(
            db, base_currency=base_currency, owner_id=owner_id
        )
        return {
            "base_currency": base_currency,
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

    if name == "get_diversification":
        res, _, _ = await run_portfolio_engine(
            db, base_currency=base_currency, owner_id=owner_id
        )
        asset_rows = (await db.execute(select(Asset))).scalars().all()
        assets_by_id = {str(a.id): a for a in asset_rows}
        deep = compute_deep_diversification(res.positions, assets_by_id, res.total_market_value)
        return {
            "base_currency": base_currency,
            "total_market_value": str(res.total_market_value.quantize(Decimal("0.01"))),
            **res.diversification,
            **deep,
        }

    if name == "get_savings_summary":
        month = args.get("month")
        include_transfers = bool(args.get("include_transfers", False))
        return await build_savings_summary(
            db,
            month=str(month) if month else None,
            include_transfers=include_transfers,
            owner_id=owner_id,
        )

    if name == "get_reconciliation":
        res, pos_snaps, _ = await run_portfolio_engine(
            db, base_currency=base_currency, owner_id=owner_id
        )
        return {"items": await build_reconciliation(db, res, pos_snaps, owner_id=owner_id)}

    if name == "export_portfolio_context":
        fmt = str(args.get("format") or "markdown").lower()
        return await build_export_context(
            db,
            fmt="json" if fmt == "json" else "markdown",
            base_currency=base_currency,
            owner_id=owner_id,
        )

    return {"error": f"Unknown tool: {name}"}
