from datetime import UTC, datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.core.auth import is_admin_email
from app.core.config import get_settings
from app.core.security import (
    check_rate_limit,
    generate_invite_code,
    validate_byok_base_url,
)
from app.engine.ledger_engine import AssetRef, EngineTx, PricePoint, compute_portfolio_analytics


def _dt(day: int) -> datetime:
    return datetime(2026, 1, day, 12, 0, tzinfo=UTC)


def test_oversell_emits_unmatched_sell_warning() -> None:
    assets = {"a1": AssetRef("a1", "US0000000001", "AAA", "Asset A", "STOCK", "EUR")}
    txs = [
        EngineTx(
            id="t1", broker="trade_republic", executed_at=_dt(1), tx_type="BUY",
            asset_id="a1", asset_class="STOCK", quantity=Decimal("1"),
            unit_price=Decimal("100"), price_currency="EUR",
            gross_amount=Decimal("100"), fee=Decimal("0"), tax_withheld=Decimal("0"),
            currency="EUR",
        ),
        EngineTx(
            id="t2", broker="trade_republic", executed_at=_dt(2), tx_type="SELL",
            asset_id="a1", asset_class="STOCK", quantity=Decimal("2"),
            unit_price=Decimal("150"), price_currency="EUR",
            gross_amount=Decimal("300"), fee=Decimal("0"), tax_withheld=Decimal("0"),
            currency="EUR",
        ),
    ]
    res = compute_portfolio_analytics(txs, assets, base_currency="EUR")
    assert len(res.realized_sales) == 1
    assert res.realized_sales[0].realized_pnl_base == Decimal("50")
    assert len(res.unmatched_sells) == 1
    assert res.unmatched_sells[0]["missing_qty"] == "1"
    assert res.unmatched_sells[0]["missing_proceeds_base"] == "150.00"
    assert any(w["code"] == "UNMATCHED_SELL" for w in res.data_warnings)


def test_transfer_out_consumes_lots_without_taxable_sale() -> None:
    assets = {"a1": AssetRef("a1", "US0000000001", "AAA", "Asset A", "STOCK", "EUR")}
    txs = [
        EngineTx(
            id="t1", broker="trade_republic", executed_at=_dt(1), tx_type="BUY",
            asset_id="a1", asset_class="STOCK", quantity=Decimal("5"),
            unit_price=Decimal("10"), price_currency="EUR",
            gross_amount=Decimal("50"), fee=Decimal("0"), tax_withheld=Decimal("0"),
            currency="EUR",
        ),
        EngineTx(
            id="t2", broker="trade_republic", executed_at=_dt(2), tx_type="TRANSFER_OUT",
            asset_id="a1", asset_class="STOCK", quantity=Decimal("3"),
            unit_price=None, price_currency=None,
            gross_amount=Decimal("0"), fee=Decimal("0"), tax_withheld=Decimal("0"),
            currency="EUR",
        ),
    ]
    res = compute_portfolio_analytics(txs, assets, base_currency="EUR")
    assert len(res.realized_sales) == 0
    assert len(res.positions) == 1
    assert res.positions[0].quantity == Decimal("2")
    assert res.positions[0].cost_basis_fifo_base == Decimal("20")


def test_split_scoped_to_single_broker_and_asset() -> None:
    assets = {
        "a1": AssetRef("a1", "US0000000001", "AAA", "Asset A", "STOCK", "EUR"),
        "b1": AssetRef("b1", "US0000000002", "BBB", "Asset B", "STOCK", "EUR"),
    }
    txs = [
        EngineTx(
            id="buy-tr-a", broker="trade_republic", executed_at=_dt(1), tx_type="BUY",
            asset_id="a1", asset_class="STOCK", quantity=Decimal("10"),
            unit_price=Decimal("10"), price_currency="EUR",
            gross_amount=Decimal("100"), fee=Decimal("0"), tax_withheld=Decimal("0"),
            currency="EUR",
        ),
        EngineTx(
            id="buy-t212-a", broker="trading212", executed_at=_dt(1), tx_type="BUY",
            asset_id="a1", asset_class="STOCK", quantity=Decimal("5"),
            unit_price=Decimal("10"), price_currency="EUR",
            gross_amount=Decimal("50"), fee=Decimal("0"), tax_withheld=Decimal("0"),
            currency="EUR",
        ),
        # 2:1 split reported ONLY in trade_republic
        EngineTx(
            id="sp-out", broker="trade_republic", executed_at=_dt(5), tx_type="SPLIT",
            asset_id="a1", asset_class="STOCK", quantity=Decimal("-10"),
            unit_price=None, price_currency=None,
            gross_amount=Decimal("0"), fee=Decimal("0"), tax_withheld=Decimal("0"),
            currency="EUR",
        ),
        EngineTx(
            id="sp-in", broker="trade_republic", executed_at=_dt(5), tx_type="SPLIT",
            asset_id="a1", asset_class="STOCK", quantity=Decimal("20"),
            unit_price=None, price_currency=None,
            gross_amount=Decimal("0"), fee=Decimal("0"), tax_withheld=Decimal("0"),
            currency="EUR",
        ),
        # Unrelated buy on b1
        EngineTx(
            id="buy-tr-b", broker="trade_republic", executed_at=_dt(2), tx_type="BUY",
            asset_id="b1", asset_class="STOCK", quantity=Decimal("4"),
            unit_price=Decimal("20"), price_currency="EUR",
            gross_amount=Decimal("80"), fee=Decimal("0"), tax_withheld=Decimal("0"),
            currency="EUR",
        ),
    ]
    res = compute_portfolio_analytics(txs, assets, base_currency="EUR")
    pos_a = next(p for p in res.positions if p.asset_id == "a1")
    assert pos_a.brokers["trade_republic"] == Decimal("20")
    assert pos_a.brokers["trading212"] == Decimal("5")
    assert pos_a.quantity == Decimal("25")
    assert pos_a.cost_basis_fifo_base == Decimal("150")


def test_standalone_fee_tax_and_t212_embedded_fx_fee() -> None:
    assets = {"a1": AssetRef("a1", "US0000000001", "AAA", "Asset A", "STOCK", "USD")}
    txs = [
        EngineTx(
            id="t1", broker="trading212", executed_at=_dt(1), tx_type="BUY",
            asset_id="a1", asset_class="STOCK", quantity=Decimal("1"),
            unit_price=Decimal("100"), price_currency="USD",
            gross_amount=Decimal("90.50"), fee=Decimal("0.50"), tax_withheld=Decimal("0"),
            currency="EUR",
            raw_metadata={
                "fee_breakdown": {
                    "Currency conversion fee": {"amount": "0.50", "currency": "EUR"}
                }
            },
        ),
        EngineTx(
            id="t2", broker="interactive_brokers", executed_at=_dt(2), tx_type="FEE",
            asset_id=None, asset_class="CASH", quantity=Decimal("0"),
            unit_price=None, price_currency=None,
            gross_amount=Decimal("3.00"), fee=Decimal("0"), tax_withheld=Decimal("0"),
            currency="EUR",
        ),
        EngineTx(
            id="t3", broker="interactive_brokers", executed_at=_dt(3), tx_type="TAX",
            asset_id=None, asset_class="CASH", quantity=Decimal("0"),
            unit_price=None, price_currency=None,
            gross_amount=Decimal("1.25"), fee=Decimal("0"), tax_withheld=Decimal("0"),
            currency="EUR",
        ),
    ]
    missing_fx: set[str] = set()

    def fx_missing(f: str, t: str, _d) -> Decimal:
        if f != t:
            missing_fx.add(f"{f}/{t}")
        return Decimal("1")

    res = compute_portfolio_analytics(
        txs,
        assets,
        base_currency="EUR",
        fx_lookup=fx_missing,
        price_lookup=lambda _a: PricePoint(Decimal("100"), "USD", _dt(4).date(), "market"),
        missing_fx_pairs=missing_fx,
    )
    # T212 Gross Total already includes 0.50 FX fee -> cost basis stays 90.50 (NOT 91.00!)
    assert res.positions[0].cost_basis_fifo_base == Decimal("90.50")
    assert res.total_fees == Decimal("3.50")
    assert res.total_taxes == Decimal("1.25")
    assert "USD/EUR" in res.missing_fx_pairs
    assert res.positions[0].fx_missing is True


def test_ssrf_validator_invite_entropy_admin_verified_and_rate_limit(monkeypatch) -> None:
    for bad in (
        "http://api.openai.com/v1",
        "https://localhost/v1",
        "https://127.0.0.1/v1",
        "https://169.254.169.254/latest/meta-data",
        "https://user:pass@api.openai.com/v1",
    ):
        with pytest.raises(ValueError):
            validate_byok_base_url(bad)

    code = generate_invite_code()
    assert code.startswith("TRK-")
    assert len(code) == 23  # TRK-XXXX-XXXX-XXXX-XXXX (64 bits hex)

    settings = get_settings()
    monkeypatch.setattr(settings, "admin_emails", "admin@trackit.app")
    assert is_admin_email("admin@trackit.app", email_verified=False) is False
    assert is_admin_email("admin@trackit.app", email_verified=True) is True

    bucket = f"test:{datetime.now(UTC).timestamp()}"
    check_rate_limit(bucket, limit=2, window_sec=60.0)
    check_rate_limit(bucket, limit=2, window_sec=60.0)
    with pytest.raises(HTTPException) as exc_info:
        check_rate_limit(bucket, limit=2, window_sec=60.0)
    assert exc_info.value.status_code == 429
