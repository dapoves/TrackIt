import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import DateTime, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def _utcnow() -> datetime:
    return datetime.now(UTC)


class Asset(Base):
    __tablename__ = "assets"
    __table_args__ = (
        UniqueConstraint("isin", name="uq_assets_isin"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    isin: Mapped[str | None] = mapped_column(String(12), index=True)
    ticker: Mapped[str | None] = mapped_column(String(32), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    asset_class: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    currency: Mapped[str] = mapped_column(String(10), nullable=False, default="EUR")
    exchange: Mapped[str | None] = mapped_column(String(32))
    conid: Mapped[str | None] = mapped_column(String(32))
    market_symbol: Mapped[str | None] = mapped_column(String(40))
    sector: Mapped[str | None] = mapped_column(String(64))
    industry: Mapped[str | None] = mapped_column(String(120))
    country: Mapped[str | None] = mapped_column(String(64))
    fund_family: Mapped[str | None] = mapped_column(String(120))
    sector_weights: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    top_holdings: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)
    metadata_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow
    )
