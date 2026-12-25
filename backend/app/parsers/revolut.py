import csv
from datetime import UTC, datetime
from decimal import Decimal
from io import StringIO

from app.parsers.base import (
    AssetClass,
    BaseBrokerParser,
    BrokerType,
    CashSnapshot,
    ParsedTransaction,
    ParseResult,
    PositionSnapshot,
    TransactionType,
)
from app.parsers.utils import (
    decode_statement_text,
    parse_localized_datetime,
    parse_localized_money,
)


class RevolutParser(BaseBrokerParser):
    """Parser for Revolut consolidated CSV v2 statements (Spanish & English).

    Extracts:
    - EUR current account transactions (marked as banking activity unless investment transfer)
    - Crypto acquisitions & FIFO sales (marked with source_section='crypto_consolidated'
      so imports can reconcile overlap against Revolut X)
    - Crypto year-end position snapshots
    - Bank closing cash balance when available
    """

    broker = BrokerType.REVOLUT

    def can_parse(self, filename: str, content: bytes) -> bool:
        name = filename.lower()
        if not name.endswith(".csv"):
            return False
        text = decode_statement_text(content[:4096]).lower()
        markers = (
            "cuentas corrientes resúmenes",
            "crypto resúmenes",
            "investment services resúmenes",
            "current accounts summary",
            "consolidated-statement",
        )
        return any(m in text for m in markers) or "consolidated-statement" in name

    def parse(self, content: bytes, filename: str) -> ParseResult:
        text = decode_statement_text(content)
        rows = list(csv.reader(StringIO(text)))

        transactions: list[ParsedTransaction] = []
        position_snapshots: list[PositionSnapshot] = []
        cash_snapshots: list[CashSnapshot] = []
        warnings: list[str] = []
        skipped = 0

        snapshot_as_of = self._extract_snapshot_date(filename)
        mode: str | None = None
        current_ccy = "EUR"
        saw_investment_services = False

        for idx, row in enumerate(rows, start=1):
            cells = [c.strip() for c in row]
            non_empty = [c for c in cells if c]
            if not non_empty:
                continue

            first = cells[0]
            first_low = first.lower()

            if first.startswith("---"):
                mode = None
                continue

            if (
                "investment services resúmenes" in first_low
                or "investment services summary" in first_low
            ):
                saw_investment_services = True
                mode = None
                continue

            # Detect account currency header like "Cuenta personal (EUR)"
            if "cuenta personal (" in first_low and ")" in first:
                current_ccy = first.split("(")[1].split(")")[0].strip().upper()
                continue

            # Closing bank balance in summary
            if len(cells) >= 4 and cells[2].lower() == "saldo de cierre":
                bal, bal_ccy = parse_localized_money(cells[3])
                if bal is not None:
                    cash_snapshots.append(
                        CashSnapshot(
                            as_of=snapshot_as_of,
                            currency=bal_ccy or current_ccy,
                            amount=bal,
                            label="Revolut personal closing balance",
                        )
                    )
                continue

            # Switch table parsing modes on exact section headers
            if (
                first_low == "descripción y símbolo"
                and len(cells) >= 4
                and "unidades en cartera" in cells[1].lower()
            ):
                mode = "crypto_positions"
                continue
            if first_low == "fecha" and len(cells) >= 8 and "entradas/salidas" in cells[3].lower():
                mode = "bank_tx"
                continue
            if first_low == "fecha (de venta)" and len(cells) >= 11:
                mode = "crypto_sells"
                continue
            if first_low == "fecha de compra" and len(cells) >= 6:
                mode = "crypto_buys"
                continue

            if first_low == "total":
                mode = None
                continue

            if mode == "crypto_positions":
                qty, _ = parse_localized_money(cells[1])
                price, price_ccy = parse_localized_money(cells[2])
                value, value_ccy = parse_localized_money(cells[3])
                if qty is not None and first:
                    position_snapshots.append(
                        PositionSnapshot(
                            as_of=snapshot_as_of,
                            asset_class=AssetClass.CRYPTO,
                            ticker=first.upper(),
                            asset_name=first.upper(),
                            quantity=qty,
                            close_price=price,
                            market_value=value,
                            currency=value_ccy or price_ccy or "EUR",
                        )
                    )
                else:
                    skipped += 1

            elif mode == "bank_tx":
                if len(cells) < 8:
                    skipped += 1
                    continue
                try:
                    executed_at = parse_localized_datetime(cells[0])
                except ValueError:
                    skipped += 1
                    continue

                desc = cells[1]
                category = cells[2]
                amt, amt_ccy = parse_localized_money(cells[3])
                tax_w, _ = parse_localized_money(cells[5])
                tax_o, _ = parse_localized_money(cells[6])
                fee, _ = parse_localized_money(cells[7])
                if amt is None:
                    skipped += 1
                    continue

                tx_type = TransactionType.DEPOSIT if amt >= 0 else TransactionType.WITHDRAWAL
                is_broker_transfer = any(
                    k in desc.lower()
                    for k in ("ibkr", "interactive brokers", "trading 212", "trade republic")
                )

                transactions.append(
                    ParsedTransaction(
                        executed_at=executed_at,
                        tx_type=tx_type,
                        asset_class=AssetClass.CASH,
                        gross_amount=abs(amt),
                        fee=abs(fee) if fee is not None else Decimal("0"),
                        tax_withheld=(
                            (abs(tax_w) if tax_w else Decimal("0"))
                            + (abs(tax_o) if tax_o else Decimal("0"))
                        ),
                        currency=amt_ccy or current_ccy,
                        is_banking_activity=not is_broker_transfer,
                        notes=desc,
                        raw_metadata={
                            "source_section": "bank_current_account",
                            "revolut_category": category,
                            "is_broker_transfer": is_broker_transfer,
                        },
                    )
                )

            elif mode == "crypto_sells":
                if len(cells) < 11:
                    skipped += 1
                    continue
                try:
                    sell_dt = parse_localized_datetime(cells[0])
                except ValueError:
                    skipped += 1
                    continue
                buy_date_raw = cells[1]
                symbol = cells[2].upper()
                qty, _ = parse_localized_money(cells[4])
                sell_price, sell_ccy = parse_localized_money(cells[5])
                sell_val, val_ccy = parse_localized_money(cells[7])
                buy_val, _ = parse_localized_money(cells[8])
                pnl, _ = parse_localized_money(cells[9])
                fee, _ = parse_localized_money(cells[10])

                if qty is None or sell_val is None:
                    warnings.append(f"Row {idx}: incomplete Revolut crypto sale, skipped.")
                    skipped += 1
                    continue

                transactions.append(
                    ParsedTransaction(
                        executed_at=sell_dt,
                        tx_type=TransactionType.SELL,
                        asset_class=AssetClass.CRYPTO,
                        ticker=symbol,
                        asset_name=symbol,
                        quantity=abs(qty),
                        unit_price=abs(sell_price) if sell_price is not None else None,
                        price_currency=sell_ccy or val_ccy or "EUR",
                        gross_amount=abs(sell_val),
                        fee=abs(fee) if fee is not None else Decimal("0"),
                        currency=val_ccy or sell_ccy or "EUR",
                        is_banking_activity=False,
                        notes=f"Revolut crypto sale (lot acquired {buy_date_raw})",
                        raw_metadata={
                            "source_section": "crypto_consolidated",
                            "date_precision": "day",
                            "matched_buy_date": buy_date_raw,
                            "cost_basis_reported": (
                                str(abs(buy_val)) if buy_val is not None else None
                            ),
                            "realized_pnl_reported": str(pnl) if pnl is not None else None,
                        },
                    )
                )

            elif mode == "crypto_buys":
                if len(cells) < 6:
                    skipped += 1
                    continue
                try:
                    buy_dt = parse_localized_datetime(cells[0])
                except ValueError:
                    skipped += 1
                    continue
                symbol = cells[1].upper()
                qty, _ = parse_localized_money(cells[2])
                unit_price, price_ccy = parse_localized_money(cells[3])
                buy_val, val_ccy = parse_localized_money(cells[4])
                fee, _ = parse_localized_money(cells[5])

                if qty is None or buy_val is None:
                    warnings.append(f"Row {idx}: incomplete Revolut crypto buy, skipped.")
                    skipped += 1
                    continue

                transactions.append(
                    ParsedTransaction(
                        executed_at=buy_dt,
                        tx_type=TransactionType.BUY,
                        asset_class=AssetClass.CRYPTO,
                        ticker=symbol,
                        asset_name=symbol,
                        quantity=abs(qty),
                        unit_price=abs(unit_price) if unit_price is not None else None,
                        price_currency=price_ccy or val_ccy or "EUR",
                        gross_amount=abs(buy_val),
                        fee=abs(fee) if fee is not None else Decimal("0"),
                        currency=val_ccy or price_ccy or "EUR",
                        is_banking_activity=False,
                        notes="Revolut crypto acquisition",
                        raw_metadata={
                            "source_section": "crypto_consolidated",
                            "date_precision": "day",
                        },
                    )
                )

        if any(
            tx.raw_metadata.get("source_section") == "crypto_consolidated" for tx in transactions
        ):
            warnings.append(
                "Consolidated Revolut statement includes crypto acquisitions/sales. "
                "Check the overlap report before committing alongside Revolut X."
            )
        if saw_investment_services:
            warnings.append(
                "La sección de acciones/ETFs de Revolut (Investment Services) no se importa "
                "todavía desde este extracto consolidado; expórtala aparte si tienes acciones."
            )

        return ParseResult(
            broker=self.broker,
            source_filename=filename,
            transactions=transactions,
            position_snapshots=position_snapshots,
            cash_snapshots=cash_snapshots,
            broker_metadata={"as_of": snapshot_as_of.isoformat()},
            warnings=warnings,
            skipped_rows=skipped,
        )

    @staticmethod
    def _extract_snapshot_date(filename: str) -> datetime:
        """Read the statement end date from Revolut filename (..._YYYY-MM-DD_...)."""
        import re

        dates = re.findall(r"\d{4}-\d{2}-\d{2}", filename)
        if dates:
            return datetime.fromisoformat(dates[-1]).replace(tzinfo=UTC)
        return datetime.now(UTC)
