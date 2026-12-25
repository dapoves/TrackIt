import csv
from decimal import Decimal
from io import StringIO

from app.parsers.base import (
    AssetClass,
    BaseBrokerParser,
    BrokerType,
    ParsedTransaction,
    ParseResult,
    TransactionType,
)
from app.parsers.utils import decode_statement_text, is_isin, parse_iso_utc, parse_plain_decimal

REQUIRED_HEADERS = {"Action", "Time (UTC)", "Gross Total", "Currency (Gross Total)"}
LEGACY_REQUIRED_HEADERS = {"Action", "Time", "Total", "Currency (Total)"}


class Trading212Parser(BaseBrokerParser):
    """Parser for Trading 212 CSV account history exports."""

    broker = BrokerType.TRADING_212

    def can_parse(self, filename: str, content: bytes) -> bool:
        if not filename.lower().endswith(".csv"):
            return False
        text = decode_statement_text(content[:4096])
        first_line = text.splitlines()[0] if text.splitlines() else ""
        cols = {c.strip() for c in next(csv.reader([first_line]), [])}
        return REQUIRED_HEADERS.issubset(cols) or LEGACY_REQUIRED_HEADERS.issubset(cols)

    def parse(self, content: bytes, filename: str) -> ParseResult:
        text = decode_statement_text(content)
        reader = csv.DictReader(StringIO(text))
        transactions: list[ParsedTransaction] = []
        warnings: list[str] = []
        skipped = 0

        for idx, row in enumerate(reader, start=2):
            action = (row.get("Action") or "").strip()
            if not action:
                skipped += 1
                continue

            tx_type, direction = self._map_action(action)
            if tx_type is None:
                warnings.append(f"Row {idx}: unrecognized Trading 212 action {action!r} skipped.")
                skipped += 1
                continue

            raw_time = (row.get("Time (UTC)") or row.get("Time") or "").strip()
            if not raw_time:
                warnings.append(f"Row {idx}: missing timestamp, skipped.")
                skipped += 1
                continue

            executed_at = parse_iso_utc(raw_time)
            isin_raw = (row.get("ISIN") or "").strip()
            ticker_raw = (row.get("Ticker") or "").strip()
            name_raw = (row.get("Name") or "").strip() or None
            ext_id = (row.get("ID") or "").strip() or None
            notes = (row.get("Notes") or "").strip() or None

            gross_raw = parse_plain_decimal(row.get("Gross Total") or row.get("Total"))
            if gross_raw is None:
                warnings.append(f"Row {idx}: missing Gross Total for {action!r}, skipped.")
                skipped += 1
                continue

            currency = (
                (row.get("Currency (Gross Total)") or row.get("Currency (Total)") or "EUR")
                .strip()
                .upper()
            )
            shares_raw = parse_plain_decimal(row.get("No. of shares"), Decimal("0")) or Decimal("0")
            unit_price = parse_plain_decimal(row.get("Price / share"))
            price_currency = (row.get("Currency (Price / share)") or "").strip().upper() or None
            fx_rate = parse_plain_decimal(row.get("Exchange rate"))
            result_pnl = parse_plain_decimal(row.get("Result"))
            result_ccy = (row.get("Currency (Result)") or "").strip().upper() or None

            # Normalize quantity: unsigned for trades, signed for split close/open
            if tx_type == TransactionType.SPLIT:
                quantity = -abs(shares_raw) if direction == "out" else abs(shares_raw)
            else:
                quantity = abs(shares_raw)

            # Sum same-currency fees; keep foreign-currency fee components in metadata
            fee_total = Decimal("0")
            tax_total = Decimal("0")
            fee_breakdown: dict[str, dict[str, str]] = {}

            for col, ccy_col, is_tax in (
                ("Charge amount", "Currency (Charge amount)", False),
                ("Deposit fee", "Currency (Deposit fee)", False),
                ("Currency conversion fee", "Currency (Currency conversion fee)", False),
                ("French transaction tax", "Currency (French transaction tax)", True),
                ("Withholding tax", "Currency (Withholding tax)", True),
            ):
                val = parse_plain_decimal(row.get(col))
                if val is None or val == 0:
                    continue
                val_ccy = (row.get(ccy_col) or currency).strip().upper()
                fee_breakdown[col] = {"amount": str(abs(val)), "currency": val_ccy}
                if val_ccy == currency:
                    if is_tax:
                        tax_total += abs(val)
                    else:
                        fee_total += abs(val)
                else:
                    warnings.append(
                        f"Row {idx}: {col} currency {val_ccy} differs from {currency}; "
                        "stored in raw_metadata."
                    )

            asset_class = self._infer_asset_class(tx_type, isin_raw, ticker_raw, name_raw)
            raw_meta: dict[str, object] = {"action": action}
            if direction:
                raw_meta["direction"] = direction
            if result_pnl is not None:
                raw_meta["broker_result"] = str(result_pnl)
                raw_meta["broker_result_currency"] = result_ccy
            if fee_breakdown:
                raw_meta["fee_breakdown"] = fee_breakdown

            original_amount: Decimal | None = None
            original_currency: str | None = None
            if (
                price_currency
                and price_currency != currency
                and unit_price is not None
                and quantity != 0
            ):
                original_amount = abs(quantity) * unit_price
                original_currency = price_currency

            transactions.append(
                ParsedTransaction(
                    executed_at=executed_at,
                    tx_type=tx_type,
                    asset_class=asset_class,
                    isin=isin_raw if is_isin(isin_raw) else None,
                    ticker=ticker_raw or None,
                    asset_name=name_raw,
                    quantity=quantity,
                    unit_price=unit_price,
                    price_currency=price_currency,
                    gross_amount=abs(gross_raw),
                    fee=fee_total,
                    tax_withheld=tax_total,
                    currency=currency,
                    original_amount=original_amount,
                    original_currency=original_currency,
                    fx_rate=fx_rate,
                    external_id=ext_id,
                    is_banking_activity=False,
                    notes=notes,
                    raw_metadata=raw_meta,
                )
            )

        return ParseResult(
            broker=self.broker,
            source_filename=filename,
            transactions=transactions,
            warnings=warnings,
            skipped_rows=skipped,
        )

    @staticmethod
    def _map_action(action: str) -> tuple[TransactionType | None, str | None]:
        low = action.lower()
        if low in ("market buy", "limit buy", "stop buy"):
            return TransactionType.BUY, "in"
        if low in ("market sell", "limit sell", "stop sell"):
            return TransactionType.SELL, "out"
        if low == "deposit":
            return TransactionType.DEPOSIT, "in"
        if low == "withdrawal":
            return TransactionType.WITHDRAWAL, "out"
        if low.startswith("dividend"):
            return TransactionType.DIVIDEND, "in"
        if "interest" in low:
            return TransactionType.INTEREST, "in"
        if low == "stock split close":
            return TransactionType.SPLIT, "out"
        if low == "stock split open":
            return TransactionType.SPLIT, "in"
        if low in ("spin off", "stock acquisition", "stock distribution"):
            return TransactionType.CORPORATE_ACTION, "in"
        if low == "currency conversion":
            return TransactionType.FX_CONVERSION, None
        if low in ("result adjustment", "fee"):
            return TransactionType.FEE, "out"
        return None, None

    @staticmethod
    def _infer_asset_class(
        tx_type: TransactionType,
        isin_raw: str,
        ticker_raw: str,
        name_raw: str | None,
    ) -> AssetClass:
        if tx_type in (
            TransactionType.DEPOSIT,
            TransactionType.WITHDRAWAL,
            TransactionType.INTEREST,
        ):
            return AssetClass.CASH
        if not isin_raw and not ticker_raw:
            return AssetClass.CASH
        if name_raw and any(tag in name_raw.upper() for tag in ("ETF", "UCITS", "INDEX FUND")):
            return AssetClass.ETF
        return AssetClass.STOCK
