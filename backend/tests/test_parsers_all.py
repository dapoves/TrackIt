from decimal import Decimal
from pathlib import Path

from app.parsers.base import AssetClass, BrokerType, TransactionType
from app.parsers.registry import detect_parser
from app.parsers.utils import parse_localized_datetime, parse_localized_money
from app.services.importer import find_crypto_overlaps

FIXTURES = Path(__file__).parent / "fixtures"


def test_localized_money_and_date_helpers() -> None:
    amount, ccy = parse_localized_money("66.883,42$")
    assert amount == Decimal("66883.42")
    assert ccy == "USD"

    amount_pos, ccy_pos = parse_localized_money("+ 58.503,94€")
    assert amount_pos == Decimal("58503.94")
    assert ccy_pos == "EUR"

    dt = parse_localized_datetime("11 feb 2026, 10:13:49")
    assert dt.year == 2026 and dt.month == 2 and dt.day == 11 and dt.hour == 10

    dt_dot = parse_localized_datetime("21.07.26")
    assert dt_dot.year == 2026 and dt_dot.month == 7 and dt_dot.day == 21


def test_trading212_parser() -> None:
    path = FIXTURES / "trading212_sample.csv"
    content = path.read_bytes()
    parser = detect_parser(path.name, content)
    assert parser is not None and parser.broker == BrokerType.TRADING_212

    result = parser.parse(content, path.name)
    assert len(result.transactions) == 7
    buy = result.transactions[1]
    assert buy.tx_type == TransactionType.BUY
    assert buy.isin == "US0378331005"
    assert buy.quantity == Decimal("1.5000000000")
    assert buy.gross_amount == Decimal("272.73")
    assert buy.fee == Decimal("0.41")
    assert buy.price_currency == "USD"
    assert buy.currency == "EUR"

    split_close, split_open = result.transactions[3], result.transactions[4]
    assert split_close.tx_type == TransactionType.SPLIT and split_close.quantity < 0
    assert split_open.tx_type == TransactionType.SPLIT and split_open.quantity > 0


def test_trade_republic_parser() -> None:
    path = FIXTURES / "trade_republic_sample.csv"
    content = path.read_bytes()
    parser = detect_parser(path.name, content)
    assert parser is not None and parser.broker == BrokerType.TRADE_REPUBLIC

    result = parser.parse(content, path.name)
    assert len(result.transactions) == 11

    etf_buy = result.transactions[1]
    assert etf_buy.tx_type == TransactionType.BUY
    assert etf_buy.asset_class == AssetClass.ETF
    assert etf_buy.isin == "IE00B4L5Y983"
    assert etf_buy.gross_amount == Decimal("200.00")

    stock_buy = result.transactions[2]
    assert stock_buy.fee == Decimal("1.00")  # normalized positive

    card_tx = result.transactions[3]
    assert card_tx.is_banking_activity is True
    assert card_tx.tx_type == TransactionType.WITHDRAWAL

    mig_out, mig_in = result.transactions[6], result.transactions[7]
    assert mig_out.tx_type == TransactionType.TRANSFER_OUT
    assert mig_in.tx_type == TransactionType.TRANSFER_IN

    saveback = result.transactions[10]
    assert saveback.tax_withheld == Decimal("0.95")  # normalized positive


def test_revolut_x_and_consolidated_overlap_detection() -> None:
    rx_path = FIXTURES / "revolut_x_sample.csv"
    rx_content = rx_path.read_bytes()
    rx_parser = detect_parser(rx_path.name, rx_content)
    assert rx_parser is not None and rx_parser.broker == BrokerType.REVOLUT_X
    rx_result = rx_parser.parse(rx_content, rx_path.name)
    assert len(rx_result.transactions) == 5

    btc_buy = rx_result.transactions[3]
    assert btc_buy.tx_type == TransactionType.BUY
    assert btc_buy.asset_class == AssetClass.CRYPTO
    assert btc_buy.ticker == "BTC"
    assert btc_buy.quantity == Decimal("0.00200000")
    assert btc_buy.currency == "USD"
    assert btc_buy.fee == Decimal("0.10")

    # FX row with mismatched fee currency keeps fee in raw_metadata
    fx_buy = rx_result.transactions[1]
    assert fx_buy.tx_type == TransactionType.FX_CONVERSION
    assert fx_buy.fee == Decimal("0.99")
    rev_path = FIXTURES / "revolut_consolidated_sample.csv"
    rev_content = rev_path.read_bytes()
    rev_parser = detect_parser(rev_path.name, rev_content)
    assert rev_parser is not None and rev_parser.broker == BrokerType.REVOLUT
    rev_result = rev_parser.parse(rev_content, rev_path.name)

    assert len(rev_result.position_snapshots) == 2
    assert len(rev_result.cash_snapshots) == 1
    assert len(rev_result.transactions) == 6  # 3 bank + 1 sell + 2 buys

    refs = [
        (t.ticker or "", t.tx_type.value, t.executed_at, t.quantity)
        for t in rx_result.transactions
        if t.asset_class == AssetClass.CRYPTO
    ]
    overlaps = find_crypto_overlaps(rev_result.transactions, refs)
    # BTC sell and BTC buy match Revolut X; ETH buy does NOT overlap
    assert len(overlaps) == 2
    overlapping_tickers = {rev_result.transactions[i].ticker for i in overlaps}
    assert overlapping_tickers == {"BTC"}


def test_grouped_fifo_sell_overlap_detection() -> None:
    from datetime import UTC, datetime

    from app.parsers.base import ParsedTransaction

    ref_dt = datetime(2026, 7, 21, 16, 1, 3, tzinfo=UTC)
    refs = [("BTC", TransactionType.SELL.value, ref_dt, Decimal("0.00300000"))]

    lots = [
        ParsedTransaction(
            executed_at=datetime(2026, 7, 21, 0, 0, 0, tzinfo=UTC),
            tx_type=TransactionType.SELL,
            asset_class=AssetClass.CRYPTO,
            ticker="BTC",
            quantity=Decimal("0.00100000"),
            gross_amount=Decimal("60"),
            currency="EUR",
        ),
        ParsedTransaction(
            executed_at=datetime(2026, 7, 21, 0, 0, 0, tzinfo=UTC),
            tx_type=TransactionType.SELL,
            asset_class=AssetClass.CRYPTO,
            ticker="BTC",
            quantity=Decimal("0.00200000"),
            gross_amount=Decimal("120"),
            currency="EUR",
        ),
        ParsedTransaction(
            executed_at=datetime(2026, 12, 21, 0, 0, 0, tzinfo=UTC),
            tx_type=TransactionType.BUY,
            asset_class=AssetClass.CRYPTO,
            ticker="ETH",
            quantity=Decimal("0.10000000"),
            gross_amount=Decimal("200"),
            currency="EUR",
        ),
    ]
    overlaps = find_crypto_overlaps(lots, refs)
    assert overlaps == [0, 1]


def test_ibkr_parser() -> None:
    path = FIXTURES / "ibkr_sample.csv"
    content = path.read_bytes()
    parser = detect_parser(path.name, content)
    assert parser is not None and parser.broker == BrokerType.INTERACTIVE_BROKERS

    result = parser.parse(content, path.name)
    assert len(result.position_snapshots) == 1
    pos = result.position_snapshots[0]
    assert pos.ticker == "TSTX"
    assert pos.isin == "CA0000000001"
    assert pos.quantity == Decimal("10")
    assert pos.currency == "CAD"

    assert len(result.cash_snapshots) == 1
    assert result.cash_snapshots[0].amount == Decimal("100.50")
    assert result.fx_rates["CAD"] == Decimal("0.650000")

    assert len(result.transactions) == 1
    trade = result.transactions[0]
    assert trade.tx_type == TransactionType.BUY
    assert trade.isin == "CA0000000001"
    assert trade.fee == Decimal("1.00")
