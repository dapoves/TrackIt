import hashlib
import json
from abc import ABC, abstractmethod
from datetime import UTC, datetime
from decimal import Decimal
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field, field_validator


class BrokerType(StrEnum):
    TRADE_REPUBLIC = "trade_republic"
    REVOLUT = "revolut"
    REVOLUT_X = "revolut_x"
    INTERACTIVE_BROKERS = "interactive_brokers"
    TRADING_212 = "trading212"


class TransactionType(StrEnum):
    BUY = "BUY"
    SELL = "SELL"
    DIVIDEND = "DIVIDEND"
    INTEREST = "INTEREST"
    DEPOSIT = "DEPOSIT"
    WITHDRAWAL = "WITHDRAWAL"
    FEE = "FEE"
    TAX = "TAX"
    FX_CONVERSION = "FX_CONVERSION"
    STAKING_REWARD = "STAKING_REWARD"
    TRANSFER_IN = "TRANSFER_IN"
    TRANSFER_OUT = "TRANSFER_OUT"
    SPLIT = "SPLIT"
    CORPORATE_ACTION = "CORPORATE_ACTION"


class AssetClass(StrEnum):
    STOCK = "STOCK"
    ETF = "ETF"
    CRYPTO = "CRYPTO"
    CASH = "CASH"
    COMMODITY = "COMMODITY"
    BOND = "BOND"
    OTHER = "OTHER"


def _normalize_decimal(value: Decimal | None) -> str | None:
    """Format a Decimal canonically so equivalent values hash identically."""
    if value is None:
        return None
    if value == 0:
        return "0"
    normalized = value.normalize()
    return format(normalized, "f")


class ParsedTransaction(BaseModel):
    """Canonical transaction record emitted by every broker statement parser."""

    executed_at: datetime
    tx_type: TransactionType
    asset_class: AssetClass = AssetClass.OTHER
    isin: str | None = None
    ticker: str | None = None
    asset_name: str | None = None
    quantity: Decimal = Decimal("0")
    unit_price: Decimal | None = None
    price_currency: str | None = None
    gross_amount: Decimal
    fee: Decimal = Decimal("0")
    tax_withheld: Decimal = Decimal("0")
    currency: str
    original_amount: Decimal | None = None
    original_currency: str | None = None
    fx_rate: Decimal | None = None
    external_id: str | None = None
    is_banking_activity: bool = False
    notes: str | None = None
    raw_metadata: dict[str, Any] = Field(default_factory=dict)

    @field_validator("executed_at")
    @classmethod
    def ensure_utc(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value.astimezone(UTC)

    @field_validator("currency")
    @classmethod
    def normalize_currency(cls, value: str) -> str:
        cleaned = value.strip().upper()
        if not (3 <= len(cleaned) <= 10):
            raise ValueError("currency must be between 3 and 10 characters")
        return cleaned

    @field_validator("price_currency", "original_currency")
    @classmethod
    def normalize_optional_currency(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None

    @field_validator("isin", "ticker")
    @classmethod
    def normalize_upper_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None

    def compute_fingerprint(self, broker: BrokerType, occurrence_index: int = 0) -> str:
        """Compute a deterministic SHA-256 fingerprint for idempotent imports.

        When `external_id` is absent and a statement has multiple identical fills in the
        same second, passing `occurrence_index` (0, 1, 2, ...) keeps every legitimate row.
        `occurrence_index=0` omits the field so existing ledger hashes stay identical.
        """
        if self.external_id:
            payload: dict[str, Any] = {
                "broker": broker.value,
                "external_id": self.external_id.strip(),
            }
        else:
            payload = {
                "broker": broker.value,
                "executed_at": self.executed_at.astimezone(UTC).isoformat(timespec="seconds"),
                "tx_type": self.tx_type.value,
                "isin": self.isin,
                "ticker": self.ticker,
                "quantity": _normalize_decimal(self.quantity),
                "unit_price": _normalize_decimal(self.unit_price),
                "gross_amount": _normalize_decimal(self.gross_amount),
                "fee": _normalize_decimal(self.fee),
                "tax_withheld": _normalize_decimal(self.tax_withheld),
                "currency": self.currency,
            }
            if occurrence_index > 0:
                payload["occurrence"] = occurrence_index

        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


class PositionSnapshot(BaseModel):
    """Broker-reported point-in-time holding used for reconciliation."""

    as_of: datetime
    asset_class: AssetClass = AssetClass.OTHER
    isin: str | None = None
    ticker: str | None = None
    asset_name: str | None = None
    exchange: str | None = None
    conid: str | None = None
    quantity: Decimal
    cost_price: Decimal | None = None
    cost_basis: Decimal | None = None
    close_price: Decimal | None = None
    market_value: Decimal | None = None
    unrealized_pnl: Decimal | None = None
    currency: str

    @field_validator("as_of")
    @classmethod
    def ensure_utc(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value.astimezone(UTC)

    @field_validator("currency")
    @classmethod
    def normalize_currency(cls, value: str) -> str:
        return value.strip().upper()

    @field_validator("isin", "ticker")
    @classmethod
    def normalize_upper_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None


class CashSnapshot(BaseModel):
    """Broker-reported point-in-time cash balance per currency."""

    as_of: datetime
    currency: str
    amount: Decimal
    label: str | None = None

    @field_validator("as_of")
    @classmethod
    def ensure_utc(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value.astimezone(UTC)

    @field_validator("currency")
    @classmethod
    def normalize_currency(cls, value: str) -> str:
        return value.strip().upper()


class ParseResult(BaseModel):
    """Output returned by a broker parser for a single uploaded statement."""

    broker: BrokerType
    source_filename: str
    transactions: list[ParsedTransaction] = Field(default_factory=list)
    position_snapshots: list[PositionSnapshot] = Field(default_factory=list)
    cash_snapshots: list[CashSnapshot] = Field(default_factory=list)
    fx_rates: dict[str, Decimal] = Field(default_factory=dict)
    broker_metadata: dict[str, Any] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)
    skipped_rows: int = 0


class BaseBrokerParser(ABC):
    """Abstract interface implemented by each broker statement parser."""

    broker: BrokerType

    @abstractmethod
    def can_parse(self, filename: str, content: bytes) -> bool:
        """Return True if this parser recognizes the uploaded statement."""

    @abstractmethod
    def parse(self, content: bytes, filename: str) -> ParseResult:
        """Parse statement bytes into normalized ParsedTransaction records."""
