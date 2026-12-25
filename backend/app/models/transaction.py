import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Numeric, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

FIN_NUM = Numeric(28, 12)


def _utcnow() -> datetime:
    return datetime.now(UTC)


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        UniqueConstraint(
            "broker_account_id", "fingerprint", name="uq_transactions_account_fingerprint"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    broker_account_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("broker_accounts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    import_batch_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("import_batches.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    asset_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("assets.id", ondelete="SET NULL"), index=True
    )

    fingerprint: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    external_id: Mapped[str | None] = mapped_column(String(128))
    executed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    tx_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    asset_class: Mapped[str] = mapped_column(String(24), nullable=False, default="OTHER")

    quantity: Mapped[Decimal] = mapped_column(FIN_NUM, nullable=False, default=Decimal("0"))
    unit_price: Mapped[Decimal | None] = mapped_column(FIN_NUM)
    price_currency: Mapped[str | None] = mapped_column(String(10))
    gross_amount: Mapped[Decimal] = mapped_column(FIN_NUM, nullable=False)
    fee: Mapped[Decimal] = mapped_column(FIN_NUM, nullable=False, default=Decimal("0"))
    tax_withheld: Mapped[Decimal] = mapped_column(FIN_NUM, nullable=False, default=Decimal("0"))
    currency: Mapped[str] = mapped_column(String(10), nullable=False)

    original_amount: Mapped[Decimal | None] = mapped_column(FIN_NUM)
    original_currency: Mapped[str | None] = mapped_column(String(10))
    fx_rate: Mapped[Decimal | None] = mapped_column(FIN_NUM)

    is_banking_activity: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, index=True
    )
    notes: Mapped[str | None] = mapped_column(Text)
    raw_metadata: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow
    )
