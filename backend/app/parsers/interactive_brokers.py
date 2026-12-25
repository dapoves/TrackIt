import csv
from datetime import UTC, datetime
from decimal import Decimal
from io import StringIO
from typing import Any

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
    is_isin,
    parse_localized_datetime,
    parse_plain_decimal,
)

SECTION_ALIASES: dict[str, str] = {
    "statement": "statement",
    "financial instrument information": "instruments",
    "información de instrumento financiero": "instruments",
    "open positions": "open_positions",
    "posiciones abiertas": "open_positions",
    "cash report": "cash_report",
    "informe de efectivo": "cash_report",
    "net asset value": "nav",
    "valor liquidativo": "nav",
    "exchange rate": "fx_rates",
    "base currency exchange rate": "fx_rates",
    "tipo de cambio en divisa base": "fx_rates",
    "trades": "trades",
    "operaciones": "trades",
    "deposits & withdrawals": "deposits",
    "depósitos y retiradas": "deposits",
    "dividends": "dividends",
    "dividendos": "dividends",
    "withholding tax": "withholding_tax",
    "impuesto retenido": "withholding_tax",
    "interest": "interest",
    "intereses": "interest",
    "fees": "fees",
    "comisiones": "fees",
}


class InteractiveBrokersParser(BaseBrokerParser):
    """Parser for Interactive Brokers Activity Statements (CSV / .plain / .txt, EN & ES)."""

    broker = BrokerType.INTERACTIVE_BROKERS

    def can_parse(self, filename: str, content: bytes) -> bool:
        ext_ok = filename.lower().endswith((".csv", ".plain", ".txt"))
        if not ext_ok:
            return False
        head = decode_statement_text(content[:2048])
        return "Statement,Header" in head and "Interactive Brokers" in head

    def parse(self, content: bytes, filename: str) -> ParseResult:
        text = decode_statement_text(content)
        reader = csv.reader(StringIO(text))

        # First pass: group rows paired with the active Header at the time each Data row was read
        # (IBKR emits a separate Header row for Stocks vs. Forex inside 'Operaciones'/'Trades'.)
        sections: dict[str, list[tuple[list[str], list[str]]]] = {}
        active_headers: dict[str, list[str]] = {}
        unknown_data_sections: dict[str, int] = {}
        ignored_meta_sections = {
            "account information",
            "información de cuenta",
            "change in nav",
            "cambio en el valor liquidativo",
            "mark-to-market performance summary",
            "resumen de rendimiento a precio de mercado",
            "realized & unrealized performance summary",
            "resumen de rendimiento realizado y no realizado",
            "notes/legal notes",
            "notas/avisos legales",
            "codes",
            "códigos",
            "total p/l for statement period",
            "instrument information",
        }
        nav_twr: str | None = None

        for row in reader:
            if len(row) < 2:
                continue
            raw_sec = row[0].strip().lower()
            sec = SECTION_ALIASES.get(raw_sec)
            if sec is None:
                if row[1].strip() == "Data" and raw_sec not in ignored_meta_sections:
                    unknown_data_sections[row[0].strip()] = (
                        unknown_data_sections.get(row[0].strip(), 0) + 1
                    )
                continue
            kind = row[1].strip()
            if kind == "Header":
                # NAV has a second Header row for TWR
                if sec == "nav" and len(row) == 3 and "rendimiento" in row[2].lower():
                    nav_twr = "next"
                else:
                    active_headers[sec] = [c.strip() for c in row[2:]]
            elif kind == "Data":
                if sec == "nav" and nav_twr == "next":
                    nav_twr = row[2].strip() if len(row) > 2 else None
                else:
                    sections.setdefault(sec, []).append(
                        (active_headers.get(sec, []), [c.strip() for c in row[2:]])
                    )

        broker_meta: dict[str, Any] = {}
        for _, row in sections.get("statement", []):
            if len(row) >= 2:
                broker_meta[row[0].lower()] = row[1]
        if nav_twr and nav_twr != "next":
            broker_meta["twr_reported"] = nav_twr

        as_of = self._extract_as_of(broker_meta)

        # Build instrument lookup table (Symbol -> metadata)
        instruments: dict[str, dict[str, str]] = {}
        for inst_hdr, row in sections.get("instruments", []):
            d = self._row_to_dict(inst_hdr, row)
            sym = (d.get("Símbolo") or d.get("Symbol") or "").upper()
            if not sym:
                continue
            sec_id = (d.get("Id. de seguridad") or d.get("Security ID") or "").upper()
            instruments[sym] = {
                "name": d.get("Descripción") or d.get("Description") or sym,
                "conid": d.get("Conid") or "",
                "isin": sec_id if is_isin(sec_id) else "",
                "exchange": d.get("Merc. de cotización") or d.get("Listing Exch") or "",
                "asset_cat": d.get("Categoría de activo") or d.get("Asset Category") or "",
            }

        # FX rates to base currency
        fx_rates: dict[str, Decimal] = {}
        for _, row in sections.get("fx_rates", []):
            if len(row) >= 2:
                ccy = row[0].upper()
                rate = parse_plain_decimal(row[1])
                if ccy and rate is not None:
                    fx_rates[ccy] = rate

        # Cash snapshots (ending cash per currency)
        cash_snapshots: list[CashSnapshot] = []
        for cash_hdr, row in sections.get("cash_report", []):
            d = self._row_to_dict(cash_hdr, row)
            label = d.get("Resumen de divisa") or d.get("Currency Summary") or ""
            ccy = (d.get("Divisa") or d.get("Currency") or "").upper()
            if label.lower() in ("efectivo final", "ending cash") and len(ccy) == 3:
                total = parse_plain_decimal(d.get("Total"))
                if total is not None:
                    cash_snapshots.append(
                        CashSnapshot(
                            as_of=as_of,
                            currency=ccy,
                            amount=total,
                            label=label,
                        )
                    )

        # Open position snapshots
        position_snapshots: list[PositionSnapshot] = []
        for pos_hdr, row in sections.get("open_positions", []):
            d = self._row_to_dict(pos_hdr, row)
            disc = (d.get("DataDiscriminator") or "").lower()
            if disc != "summary":
                continue
            sym = (d.get("Símbolo") or d.get("Symbol") or "").upper()
            qty = parse_plain_decimal(d.get("Cantidad") or d.get("Quantity"))
            if not sym or qty is None:
                continue
            inst = instruments.get(sym, {})
            ccy = (d.get("Divisa") or d.get("Currency") or "EUR").upper()
            cat = (
                d.get("Categoría de activo")
                or d.get("Asset Category")
                or inst.get("asset_cat", "")
            )
            position_snapshots.append(
                PositionSnapshot(
                    as_of=as_of,
                    asset_class=self._map_asset_class(cat),
                    isin=inst.get("isin") or None,
                    ticker=sym,
                    asset_name=inst.get("name") or sym,
                    exchange=inst.get("exchange") or None,
                    conid=inst.get("conid") or None,
                    quantity=qty,
                    cost_price=parse_plain_decimal(d.get("Precio de coste") or d.get("Cost Price")),
                    cost_basis=parse_plain_decimal(d.get("Base de coste") or d.get("Cost Basis")),
                    close_price=parse_plain_decimal(
                        d.get("Precio de cierre") or d.get("Close Price")
                    ),
                    market_value=parse_plain_decimal(d.get("Valor") or d.get("Value")),
                    unrealized_pnl=parse_plain_decimal(
                        d.get("PyG no realizadas") or d.get("Unrealized P/L")
                    ),
                    currency=ccy,
                )
            )

        # Transactions (present on statements covering trading activity)
        transactions: list[ParsedTransaction] = []
        warnings: list[str] = []
        skipped = 0

        self._parse_trades(sections, instruments, transactions, warnings)
        self._parse_cash_events(sections.get("deposits", []), "deposit", transactions)
        self._parse_cash_events(sections.get("dividends", []), "dividend", transactions)
        self._parse_cash_events(sections.get("withholding_tax", []), "tax", transactions)
        self._parse_cash_events(sections.get("interest", []), "interest", transactions)
        self._parse_cash_events(sections.get("fees", []), "fee", transactions)

        if not transactions and position_snapshots:
            warnings.append(
                "This IBKR statement contains open position snapshots but no Trades/Cash rows. "
                "Export an annual Activity Statement (with Trades enabled) to import full history."
            )
        if unknown_data_sections:
            summary = ", ".join(
                f"{name} ({cnt})" for name, cnt in sorted(unknown_data_sections.items())[:8]
            )
            warnings.append(
                f"IBKR secciones no reconocidas omitidas: {summary}."
            )

        return ParseResult(
            broker=self.broker,
            source_filename=filename,
            transactions=transactions,
            position_snapshots=position_snapshots,
            cash_snapshots=cash_snapshots,
            fx_rates=fx_rates,
            broker_metadata=broker_meta,
            warnings=warnings,
            skipped_rows=skipped,
        )

    def _parse_trades(
        self,
        sections: dict[str, list[tuple[list[str], list[str]]]],
        instruments: dict[str, dict[str, str]],
        out: list[ParsedTransaction],
        warnings: list[str],
    ) -> None:
        for hdr, row in sections.get("trades", []):
            d = self._row_to_dict(hdr, row)
            disc = (d.get("DataDiscriminator") or "").lower()
            if disc and disc != "order":
                continue
            sym = (d.get("Símbolo") or d.get("Symbol") or "").upper()
            raw_dt = d.get("Fecha/Hora") or d.get("Date/Time") or ""
            qty = parse_plain_decimal(d.get("Cantidad") or d.get("Quantity"))
            price = parse_plain_decimal(
                d.get("Precio trans.") or d.get("Precio T.") or d.get("T. Price")
            )
            proceeds = parse_plain_decimal(
                d.get("Productos") or d.get("Resultados") or d.get("Proceeds")
            )
            comm = parse_plain_decimal(
                d.get("Tarifa/com.")
                or d.get("Comisión/Tarifa")
                or d.get("Com. entrante EUR")
                or d.get("Comm/Fee"),
                Decimal("0"),
            )
            ccy = (d.get("Divisa") or d.get("Currency") or "EUR").upper()
            cat = d.get("Categoría de activo") or d.get("Asset Category") or ""
            code = d.get("Código") or d.get("Code") or ""

            if not sym or not raw_dt or qty is None or proceeds is None:
                continue

            try:
                executed_at = parse_localized_datetime(raw_dt.replace(", ", " "))
            except ValueError as exc:
                warnings.append(f"IBKR trade skipped ({sym}): {exc}")
                continue

            asset_class = self._map_asset_class(cat)
            if asset_class == AssetClass.CASH or "." in sym and "fórex" in cat.lower():
                tx_type = TransactionType.FX_CONVERSION
                qty_out = qty
                fee_out = Decimal("0")
            else:
                tx_type = TransactionType.BUY if qty > 0 else TransactionType.SELL
                qty_out = abs(qty)
                fee_out = abs(comm or Decimal("0"))

            inst = instruments.get(sym, {})
            meta: dict[str, Any] = {
                "source_section": "trades",
                "conid": inst.get("conid") or None,
                "ibkr_category": cat,
                "ibkr_code": code or None,
            }
            if tx_type == TransactionType.FX_CONVERSION and comm and comm != 0:
                meta["comm_eur"] = str(abs(comm))

            out.append(
                ParsedTransaction(
                    executed_at=executed_at,
                    tx_type=tx_type,
                    asset_class=asset_class,
                    isin=inst.get("isin") or None,
                    ticker=sym,
                    asset_name=inst.get("name") or sym,
                    quantity=qty_out,
                    unit_price=abs(price) if price is not None else None,
                    price_currency=ccy if price is not None else None,
                    gross_amount=abs(proceeds),
                    fee=fee_out,
                    currency=ccy,
                    is_banking_activity=False,
                    notes=f"IBKR {tx_type.value} {sym}",
                    raw_metadata=meta,
                )
            )

    @staticmethod
    def _parse_cash_events(
        entries: list[tuple[list[str], list[str]]],
        kind: str,
        out: list[ParsedTransaction],
    ) -> None:
        for hdr, row in entries:
            if not row:
                continue
            d = InteractiveBrokersParser._row_to_dict(hdr, row)
            ccy = (d.get("Divisa") or d.get("Currency") or "").upper()
            if not ccy or "total" in ccy.lower():
                continue
            raw_dt = (
                d.get("Fecha de liquidación")
                or d.get("Fecha")
                or d.get("Settle Date")
                or d.get("Date")
                or ""
            )
            desc = d.get("Descripción") or d.get("Description") or kind
            amt = parse_plain_decimal(
                d.get("Cantidad") or d.get("Importe") or d.get("Amount")
            )
            if not raw_dt or amt is None:
                continue
            try:
                executed_at = parse_localized_datetime(raw_dt)
            except ValueError:
                continue

            if kind == "deposit":
                tx_type = TransactionType.DEPOSIT if amt >= 0 else TransactionType.WITHDRAWAL
            elif kind == "dividend":
                tx_type = TransactionType.DIVIDEND
            elif kind == "tax":
                tx_type = TransactionType.TAX
            elif kind == "interest":
                tx_type = TransactionType.INTEREST
            else:
                tx_type = TransactionType.FEE

            out.append(
                ParsedTransaction(
                    executed_at=executed_at,
                    tx_type=tx_type,
                    asset_class=AssetClass.CASH,
                    gross_amount=abs(amt),
                    currency=ccy,
                    is_banking_activity=False,
                    notes=desc,
                    raw_metadata={"source_section": kind},
                )
            )

    @staticmethod
    def _row_to_dict(header: list[str], row: list[str]) -> dict[str, str]:
        return {header[i]: row[i] for i in range(min(len(header), len(row)))}

    @staticmethod
    def _map_asset_class(cat: str) -> AssetClass:
        low = cat.lower()
        if "etf" in low:
            return AssetClass.ETF
        if "stock" in low or "accion" in low or "acción" in low:
            return AssetClass.STOCK
        if "crypto" in low or "cripto" in low:
            return AssetClass.CRYPTO
        if "bond" in low or "bono" in low:
            return AssetClass.BOND
        if "forex" in low or "fórex" in low or "cash" in low or "efectivo" in low:
            return AssetClass.CASH
        return AssetClass.OTHER

    @staticmethod
    def _extract_as_of(meta: dict[str, Any]) -> datetime:
        period = str(meta.get("period") or "").strip()
        if period:
            end_part = period.split("-")[-1].strip()
            try:
                return parse_localized_datetime(end_part)
            except ValueError:
                pass
        return datetime.now(UTC)
