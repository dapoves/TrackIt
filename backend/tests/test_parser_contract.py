from datetime import UTC, datetime, timedelta, timezone
from decimal import Decimal

from app.parsers.base import AssetClass, BrokerType, ParsedTransaction, TransactionType
from app.services.importer import compute_batch_fingerprints


def test_parsed_transaction_coerces_naive_datetime_to_utc() -> None:
    tx = ParsedTransaction(
        executed_at=datetime(2026, 5, 10, 14, 30, 0),
        tx_type=TransactionType.BUY,
        asset_class=AssetClass.ETF,
        isin="ie00b4l5y983",
        ticker="iwda",
        quantity=Decimal("2.5"),
        unit_price=Decimal("100.00"),
        gross_amount=Decimal("250.00"),
        currency="eur",
    )

    assert tx.executed_at.tzinfo == UTC
    assert tx.isin == "IE00B4L5Y983"
    assert tx.ticker == "IWDA"
    assert tx.currency == "EUR"


def test_fingerprint_is_deterministic_across_decimal_scale_and_tz() -> None:
    tx_a = ParsedTransaction(
        executed_at=datetime(2026, 5, 10, 16, 30, 0, tzinfo=timezone(timedelta(hours=2))),
        tx_type=TransactionType.BUY,
        asset_class=AssetClass.STOCK,
        isin="US0378331005",
        ticker="AAPL",
        quantity=Decimal("1.5000"),
        unit_price=Decimal("210.50"),
        gross_amount=Decimal("315.7500"),
        fee=Decimal("0.00"),
        currency="USD",
    )
    tx_b = ParsedTransaction(
        executed_at=datetime(2026, 5, 10, 14, 30, 0, tzinfo=UTC),
        tx_type=TransactionType.BUY,
        asset_class=AssetClass.STOCK,
        isin="US0378331005",
        ticker="AAPL",
        quantity=Decimal("1.5"),
        unit_price=Decimal("210.5"),
        gross_amount=Decimal("315.75"),
        fee=Decimal("-0.0"),
        currency="USD",
    )

    assert tx_a.compute_fingerprint(BrokerType.TRADING_212) == tx_b.compute_fingerprint(
        BrokerType.TRADING_212
    )


def test_fingerprint_changes_when_amount_or_broker_differs() -> None:
    tx_a = ParsedTransaction(
        executed_at=datetime(2026, 5, 10, 14, 30, 0, tzinfo=UTC),
        tx_type=TransactionType.DIVIDEND,
        isin="US0378331005",
        gross_amount=Decimal("10.50"),
        currency="USD",
    )
    tx_b = tx_a.model_copy(update={"gross_amount": Decimal("10.51")})

    fp_a = tx_a.compute_fingerprint(BrokerType.INTERACTIVE_BROKERS)
    fp_b = tx_b.compute_fingerprint(BrokerType.INTERACTIVE_BROKERS)
    fp_other_broker = tx_a.compute_fingerprint(BrokerType.REVOLUT)

    assert fp_a != fp_b
    assert fp_a != fp_other_broker


def test_occurrence_index_preserves_identical_same_second_fills_and_is_backcompat() -> None:
    fill = ParsedTransaction(
        executed_at=datetime(2026, 6, 1, 10, 0, 0, tzinfo=UTC),
        tx_type=TransactionType.BUY,
        asset_class=AssetClass.STOCK,
        isin="US0378331005",
        ticker="AAPL",
        quantity=Decimal("1"),
        unit_price=Decimal("200"),
        gross_amount=Decimal("200"),
        currency="USD",
    )
    fps = compute_batch_fingerprints(BrokerType.INTERACTIVE_BROKERS, [fill, fill.model_copy()])
    assert len(fps) == 2
    assert fps[0] == fill.compute_fingerprint(BrokerType.INTERACTIVE_BROKERS)
    assert fps[0] != fps[1]
    # Re-importing the exact same statement yields identical hashes (idempotent)
    assert compute_batch_fingerprints(BrokerType.INTERACTIVE_BROKERS, [fill, fill]) == fps

    # Rows with the same external_id still collapse as duplicates
    ext_tx = fill.model_copy(update={"external_id": "EXT-123"})
    ext_fps = compute_batch_fingerprints(BrokerType.TRADING_212, [ext_tx, ext_tx.model_copy()])
    assert ext_fps[0] == ext_fps[1]
