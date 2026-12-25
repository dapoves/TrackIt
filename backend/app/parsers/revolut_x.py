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
from app.parsers.utils import (
    decode_statement_text,
    parse_localized_datetime,
    parse_localized_money,
)

REQUIRED_HEADERS = {"Symbol", "Type", "Quantity", "Price", "Value", "Fees", "Date"}


class RevolutXParser(BaseBrokerParser):
    """Parser for Revolut X crypto CSV account statements (Spanish & English locales)."""

    broker = BrokerType.REVOLUT_X

    def can_parse(self, filename: str, content: bytes) -> bool:
        if not filename.lower().endswith(".csv"):
            return False
        text = decode_statement_text(content[:4096])
        first_line = text.splitlines()[0] if text.splitlines() else ""
        cols = {c.strip() for c in next(csv.reader([first_line]), [])}
        return REQUIRED_HEADERS.issubset(cols)

    def parse(self, content: bytes, filename: str) -> ParseResult:
        text = decode_statement_text(content)
        reader = csv.DictReader(StringIO(text))
        transactions: list[ParsedTransaction] = []
        warnings: list[str] = []
        skipped = 0

        for idx, row in enumerate(reader, start=2):
            symbol = (row.get("Symbol") or "").strip().upper()
            raw_type = (row.get("Type") or "").replace("\xa0", " ").strip()
            raw_date = (row.get("Date") or "").strip()

            if not symbol or not raw_type or not raw_date:
                skipped += 1
                continue

            try:
                executed_at = parse_localized_datetime(raw_date)
            except ValueError as exc:
                warnings.append(f"Row {idx}: {exc}, skipped.")
                skipped += 1
                continue

            qty_val, _ = parse_localized_money(row.get("Quantity"))
            price_val, price_ccy = parse_localized_money(row.get("Price"))
            value_val, value_ccy = parse_localized_money(row.get("Value"))
            fee_val, fee_ccy = parse_localized_money(row.get("Fees"))

            if value_val is None:
                warnings.append(f"Row {idx}: missing Value for {symbol} ({raw_type}), skipped.")
                skipped += 1
                continue

            currency = value_ccy or price_ccy or "USD"
            tx_type, asset_class, subtype = self._map_type(raw_type, symbol)
            if tx_type is None:
                warnings.append(f"Row {idx}: unrecognized Revolut X type {raw_type!r}, skipped.")
                skipped += 1
                continue

            raw_meta: dict[str, object] = {
                "raw_type": raw_type,
                "source_section": "revolut_x",
            }
            if subtype:
                raw_meta["subtype"] = subtype

            # Keep fee separate in metadata if denominated in a different currency than Value
            fee_normalized = Decimal("0")
            if fee_val is not None and fee_val != 0:
                if fee_ccy and fee_ccy != currency:
                    raw_meta["fee_original"] = {
                        "amount": str(abs(fee_val)),
                        "currency": fee_ccy,
                    }
                    warnings.append(
                        f"Row {idx}: fee currency {fee_ccy} differs from {currency}; "
                        "stored in raw_metadata['fee_original']."
                    )
                else:
                    fee_normalized = abs(fee_val)

            transactions.append(
                ParsedTransaction(
                    executed_at=executed_at,
                    tx_type=tx_type,
                    asset_class=asset_class,
                    ticker=symbol,
                    asset_name=symbol,
                    quantity=abs(qty_val) if qty_val is not None else Decimal("0"),
                    unit_price=abs(price_val) if price_val is not None else None,
                    price_currency=price_ccy or currency if price_val is not None else None,
                    gross_amount=abs(value_val),
                    fee=fee_normalized,
                    currency=currency,
                    is_banking_activity=False,
                    notes=raw_type,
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
    def _map_type(
        raw_type: str, symbol: str
    ) -> tuple[TransactionType | None, AssetClass, str | None]:
        low = raw_type.lower()
        fiat_codes = {"EUR", "USD", "GBP", "CHF", "CAD", "PLN", "RON", "SEK"}
        is_fiat = symbol in fiat_codes

        if "comprar - revolut x" in low or "buy - revolut x" in low:
            return TransactionType.BUY, AssetClass.CRYPTO, "revolut_x_buy"
        if "vender - revolut x" in low or "sell - revolut x" in low:
            return TransactionType.SELL, AssetClass.CRYPTO, "revolut_x_sell"
        if low in ("compra", "buy"):
            return (
                (TransactionType.FX_CONVERSION, AssetClass.CASH, "fx_buy")
                if is_fiat
                else (TransactionType.BUY, AssetClass.CRYPTO, "buy")
            )
        if low in ("venta", "sell"):
            return (
                (TransactionType.FX_CONVERSION, AssetClass.CASH, "fx_sell")
                if is_fiat
                else (TransactionType.SELL, AssetClass.CRYPTO, "sell")
            )
        if low in ("otro", "other", "top-up", "deposit"):
            return TransactionType.DEPOSIT, AssetClass.CASH, "cash_in"
        if "staking" in low:
            return TransactionType.STAKING_REWARD, AssetClass.CRYPTO, "staking"
        if "send" in low or "retir" in low or "withdraw" in low:
            cls = AssetClass.CASH if is_fiat else AssetClass.CRYPTO
            return TransactionType.WITHDRAWAL, cls, "out"
        return None, AssetClass.OTHER, None
