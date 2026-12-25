from datetime import UTC, date, datetime
from decimal import Decimal

from app.engine.ledger_engine import (
    AssetRef,
    CashflowPoint,
    EngineTx,
    PricePoint,
    compute_portfolio_analytics,
    compute_twr,
    compute_xirr,
)


def _asset(
    aid: str,
    ticker: str | None = None,
    isin: str | None = None,
    ccy: str = "EUR",
    cls: str = "STOCK",
) -> AssetRef:
    return AssetRef(
        id=aid,
        isin=isin,
        ticker=ticker,
        name=ticker or isin or aid,
        asset_class=cls,
        currency=ccy,
    )


def _tx(
    tid: str,
    dt: datetime,
    tx_type: str,
    asset_id: str | None = None,
    qty: str = "0",
    gross: str = "0",
    fee: str = "0",
    tax: str = "0",
    ccy: str = "EUR",
    unit_price: str | None = None,
    price_ccy: str | None = None,
    broker: str = "trade_republic",
    is_banking: bool = False,
    meta: dict | None = None,
) -> EngineTx:
    return EngineTx(
        id=tid,
        broker=broker,
        executed_at=dt,
        tx_type=tx_type,
        asset_id=asset_id,
        asset_class="STOCK" if asset_id else "CASH",
        quantity=Decimal(qty),
        unit_price=Decimal(unit_price) if unit_price else None,
        price_currency=price_ccy or ccy,
        gross_amount=Decimal(gross),
        fee=Decimal(fee),
        tax_withheld=Decimal(tax),
        currency=ccy,
        is_banking_activity=is_banking,
        raw_metadata=meta or {},
    )


def test_fifo_vs_average_cost_realized_and_unrealized() -> None:
    assets = {"a1": _asset("a1", ticker="AAPL", isin="US0378331005", ccy="EUR")}
    txs = [
        _tx("1", datetime(2026, 1, 1, tzinfo=UTC), "BUY", "a1", qty="2", gross="200", fee="2"),
        _tx("2", datetime(2026, 2, 1, tzinfo=UTC), "BUY", "a1", qty="2", gross="400", fee="2"),
        # Sell 2 shares @ 250 = 500 gross, fee 2 => 498 net proceeds
        _tx("3", datetime(2026, 3, 1, tzinfo=UTC), "SELL", "a1", qty="2", gross="500", fee="2"),
    ]
    res = compute_portfolio_analytics(
        txs,
        assets,
        price_lookup=lambda _: PricePoint(Decimal("250"), "EUR", date(2026, 4, 1), "market"),
        as_of=date(2026, 4, 1),
    )
    # FIFO sells lot 1 (cost 202) -> realized = 498 - 202 = 296
    assert res.total_realized_pnl == Decimal("296")
    pos = res.positions[0]
    assert pos.quantity == Decimal("2")
    # FIFO remaining lot is lot 2 (cost 402); Avg remaining cost is (202 + 402) / 2 = 302
    assert pos.cost_basis_fifo_base == Decimal("402")
    assert pos.cost_basis_avg_base == Decimal("302")
    assert pos.market_value_base == Decimal("500")
    assert pos.unrealized_pnl_fifo_base == Decimal("98")
    assert pos.unrealized_pnl_avg_base == Decimal("198")


def test_same_asset_and_cross_isin_splits_and_migration() -> None:
    assets = {
        "old": _asset("old", isin="ES0109260531"),
        "new": _asset("new", isin="ES0109260291"),
        "sndk": _asset("sndk", ticker="SNDK", isin="US80004C2008"),
    }
    txs = [
        _tx("1", datetime(2026, 1, 1, tzinfo=UTC), "BUY", "old", qty="25", gross="100"),
        # Internal custody migration should NOT alter cost basis or lot count
        _tx(
            "2",
            datetime(2026, 2, 1, tzinfo=UTC),
            "TRANSFER_OUT",
            "old",
            qty="25",
            meta={"subtype": "MIGRATION"},
        ),
        _tx(
            "3",
            datetime(2026, 2, 1, tzinfo=UTC),
            "TRANSFER_IN",
            "old",
            qty="25",
            meta={"subtype": "MIGRATION"},
        ),
        # 1:25 reverse split with ISIN change
        _tx("4", datetime(2026, 3, 1, tzinfo=UTC), "SPLIT", "old", qty="-25"),
        _tx("5", datetime(2026, 3, 1, tzinfo=UTC), "SPLIT", "new", qty="1"),
        # Same-asset 8:1 forward split
        _tx("6", datetime(2026, 4, 1, tzinfo=UTC), "BUY", "sndk", qty="2", gross="200"),
        _tx("7", datetime(2026, 5, 1, tzinfo=UTC), "SPLIT", "sndk", qty="-2"),
        _tx("8", datetime(2026, 5, 1, tzinfo=UTC), "SPLIT", "sndk", qty="16"),
        # Spin-off zero-cost
        _tx("9", datetime(2026, 6, 1, tzinfo=UTC), "CORPORATE_ACTION", "new", qty="0.5"),
    ]
    res = compute_portfolio_analytics(txs, assets, as_of=date(2026, 7, 1))
    by_id = {p.asset_id: p for p in res.positions}

    assert "old" not in by_id
    assert by_id["new"].quantity == Decimal("1.5")
    assert by_id["new"].cost_basis_fifo_base == Decimal("100")

    assert by_id["sndk"].quantity == Decimal("16")
    assert by_id["sndk"].cost_basis_fifo_base == Decimal("200")


def test_fx_impact_separation() -> None:
    assets = {"u1": _asset("u1", ticker="MSFT", ccy="USD")}
    txs = [
        _tx(
            "1",
            datetime(2026, 1, 1, tzinfo=UTC),
            "BUY",
            "u1",
            qty="1",
            gross="100",
            unit_price="100",
            price_ccy="USD",
            ccy="USD",
        )
    ]
    # Buy: 1 USD = 0.90 EUR (90 EUR). Today: 1 USD = 1.00 EUR, stock $100 -> +10 EUR FX gain
    def fx(f: str, t: str, d: date) -> Decimal:
        if f == "USD" and t == "EUR":
            return Decimal("0.90") if d == date(2026, 1, 1) else Decimal("1.00")
        return Decimal("1")

    res = compute_portfolio_analytics(
        txs,
        assets,
        base_currency="EUR",
        fx_lookup=fx,
        price_lookup=lambda _: PricePoint(Decimal("100"), "USD", date(2026, 6, 1), "market"),
        as_of=date(2026, 6, 1),
    )
    pos = res.positions[0]
    assert pos.market_value_base == Decimal("100")
    assert pos.cost_basis_fifo_base == Decimal("90")
    assert pos.asset_return_base == Decimal("0")
    assert pos.fx_impact_base == Decimal("10")


def test_banking_filter_and_income_rollup() -> None:
    assets = {"s1": _asset("s1", ticker="KO", ccy="EUR")}
    txs = [
        _tx("1", datetime(2026, 1, 1, tzinfo=UTC), "DEPOSIT", gross="1000"),
        _tx("2", datetime(2026, 1, 2, tzinfo=UTC), "WITHDRAWAL", gross="50", is_banking=True),
        _tx("3", datetime(2026, 2, 1, tzinfo=UTC), "DIVIDEND", "s1", gross="12", tax="1.8"),
        _tx("4", datetime(2026, 2, 1, tzinfo=UTC), "INTEREST", gross="3.5"),
    ]
    res_excl = compute_portfolio_analytics(txs, assets, include_banking=False)
    res_incl = compute_portfolio_analytics(txs, assets, include_banking=True)
    assert res_excl.total_withdrawals == Decimal("0")
    assert res_incl.total_withdrawals == Decimal("50")
    assert res_excl.total_dividends == Decimal("12")
    assert res_excl.total_interest == Decimal("3.5")
    assert res_excl.total_taxes == Decimal("1.8")


def test_xirr_and_twr_math() -> None:
    # Invest 1000 on Jan 1, worth 1100 exactly 1 year later => ~10% XIRR
    xirr = compute_xirr(
        [
            CashflowPoint(date(2025, 1, 1), Decimal("-1000")),
            CashflowPoint(date(2026, 1, 1), Decimal("1100")),
        ]
    )
    assert xirr is not None
    assert Decimal("9.9") <= xirr <= Decimal("10.1")

    # +10% followed by -10% => -1.00%
    twr = compute_twr([Decimal("0.10"), Decimal("-0.10")])
    assert twr == Decimal("-1.00")
