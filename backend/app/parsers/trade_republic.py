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

REQUIRED_HEADERS = {"datetime", "category", "type", "amount", "currency", "transaction_id"}

BANKING_TYPES = {
    "CARD_TRANSACTION",
    "CARD_TRANSACTION_INTERNATIONAL",
    "CARD_TRANSACTION_REFUND",
    "TRANSFER_INSTANT_INBOUND",
    "TRANSFER_INSTANT_OUTBOUND",
}


class TradeRepublicParser(BaseBrokerParser):
    """Parser for structured Trade Republic CSV exports."""

    broker = BrokerType.TRADE_REPUBLIC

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
            raw_dt = (row.get("datetime") or row.get("date") or "").strip()
            tr_type = (row.get("type") or "").strip().upper()
            if not raw_dt or not tr_type:
                skipped += 1
                continue

            executed_at = parse_iso_utc(raw_dt)
            category = (row.get("category") or "").strip().upper()
            tr_asset_class = (row.get("asset_class") or "").strip().upper()
            symbol = (row.get("symbol") or "").strip()
            name = (row.get("name") or "").strip() or None
            currency = (row.get("currency") or "EUR").strip().upper()
            ext_id = (row.get("transaction_id") or "").strip() or None
            description = (row.get("description") or "").strip() or None

            shares = parse_plain_decimal(row.get("shares"), Decimal("0")) or Decimal("0")
            price = parse_plain_decimal(row.get("price"))
            amount_raw = parse_plain_decimal(row.get("amount"), Decimal("0")) or Decimal("0")
            # Trade Republic exports fees and taxes as negative numbers
            fee = abs(parse_plain_decimal(row.get("fee"), Decimal("0")) or Decimal("0"))
            tax = abs(parse_plain_decimal(row.get("tax"), Decimal("0")) or Decimal("0"))
            orig_amount = parse_plain_decimal(row.get("original_amount"))
            orig_currency = (row.get("original_currency") or "").strip().upper() or None
            fx_rate = parse_plain_decimal(row.get("fx_rate"))

            tx_type = self._map_type(tr_type, shares, amount_raw)
            if tx_type is None:
                warnings.append(f"Row {idx}: unrecognized Trade Republic type {tr_type!r} skipped.")
                skipped += 1
                continue

            # Signed quantity only for corporate actions (splits/reverse splits)
            if tx_type in (TransactionType.SPLIT, TransactionType.CORPORATE_ACTION):
                quantity = shares
            else:
                quantity = abs(shares)

            isin_val = symbol.upper() if is_isin(symbol) else None
            ticker_val = symbol.upper() if symbol and not is_isin(symbol) else None
            asset_class = self._map_asset_class(tr_asset_class, tx_type)
            is_banking = tr_type in BANKING_TYPES

            raw_meta: dict[str, object] = {
                "tr_category": category,
                "tr_type": tr_type,
                "tr_asset_class": tr_asset_class,
                "account_type": (row.get("account_type") or "").strip() or None,
            }
            if tr_type in ("MIGRATION", "BENEFITS_SAVEBACK", "GIFT", "REVERSE_SPLIT"):
                raw_meta["subtype"] = tr_type
            mcc = (row.get("mcc_code") or "").strip()
            if mcc:
                raw_meta["mcc_code"] = mcc

            gross_amount = abs(amount_raw)
            if gross_amount == 0 and price is not None and quantity != 0:
                # For migrations/deliveries TR omits cash amount but supplies shares & price
                raw_meta["implied_value"] = str(abs(quantity) * price)

            transactions.append(
                ParsedTransaction(
                    executed_at=executed_at,
                    tx_type=tx_type,
                    asset_class=asset_class,
                    isin=isin_val,
                    ticker=ticker_val,
                    asset_name=name,
                    quantity=quantity,
                    unit_price=price,
                    price_currency=currency if price is not None else None,
                    gross_amount=gross_amount,
                    fee=fee,
                    tax_withheld=tax,
                    currency=currency,
                    original_amount=abs(orig_amount) if orig_amount is not None else None,
                    original_currency=orig_currency,
                    fx_rate=fx_rate,
                    external_id=ext_id,
                    is_banking_activity=is_banking,
                    notes=description,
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
    def _map_type(tr_type: str, shares: Decimal, amount: Decimal) -> TransactionType | None:
        mapping = {
            "BUY": TransactionType.BUY,
            "SELL": TransactionType.SELL,
            "DIVIDEND": TransactionType.DIVIDEND,
            "INTEREST_PAYMENT": TransactionType.INTEREST,
            "CUSTOMER_INPAYMENT": TransactionType.DEPOSIT,
            "CUSTOMER_INBOUND": TransactionType.DEPOSIT,
            "TRANSFER_INBOUND": TransactionType.DEPOSIT,
            "TRANSFER_INSTANT_INBOUND": TransactionType.DEPOSIT,
            "TRANSFER_INSTANT_OUTBOUND": TransactionType.WITHDRAWAL,
            "CARD_TRANSACTION": TransactionType.WITHDRAWAL,
            "CARD_TRANSACTION_INTERNATIONAL": TransactionType.WITHDRAWAL,
            "CARD_TRANSACTION_REFUND": TransactionType.DEPOSIT,
            "BENEFITS_SAVEBACK": TransactionType.DEPOSIT,
            "GIFT": TransactionType.DEPOSIT,
            "REVERSE_SPLIT": TransactionType.SPLIT,
            "SPLIT": TransactionType.SPLIT,
        }
        if tr_type in mapping:
            return mapping[tr_type]
        if tr_type == "MIGRATION":
            return TransactionType.TRANSFER_OUT if shares < 0 else TransactionType.TRANSFER_IN
        if tr_type == "FEE":
            return TransactionType.FEE
        if tr_type == "TAX":
            return TransactionType.TAX
        if amount > 0 and "OUTBOUND" not in tr_type:
            return None
        return None

    @staticmethod
    def _map_asset_class(tr_asset_class: str, tx_type: TransactionType) -> AssetClass:
        if tr_asset_class in ("FUND", "ETF"):
            return AssetClass.ETF
        if tr_asset_class == "STOCK":
            return AssetClass.STOCK
        if tr_asset_class == "CRYPTO":
            return AssetClass.CRYPTO
        if tr_asset_class == "BOND":
            return AssetClass.BOND
        if tr_asset_class == "COMMODITY":
            return AssetClass.COMMODITY
        if tx_type in (
            TransactionType.DEPOSIT,
            TransactionType.WITHDRAWAL,
            TransactionType.INTEREST,
        ):
            return AssetClass.CASH
        return AssetClass.OTHER
