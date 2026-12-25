"""Add sector, country, and ETF look-through metadata columns to assets.

Revision ID: 0010_asset_metadata
Revises: 0009_connection_credentials
Create Date: 2026-12-25

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0010_asset_metadata"
down_revision: str | None = "0009_connection_credentials"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("assets", sa.Column("sector", sa.String(length=64), nullable=True))
    op.add_column("assets", sa.Column("industry", sa.String(length=120), nullable=True))
    op.add_column("assets", sa.Column("country", sa.String(length=64), nullable=True))
    op.add_column("assets", sa.Column("fund_family", sa.String(length=120), nullable=True))
    op.add_column(
        "assets",
        sa.Column("sector_weights", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.add_column(
        "assets",
        sa.Column("top_holdings", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.add_column(
        "assets",
        sa.Column("metadata_updated_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("assets", "metadata_updated_at")
    op.drop_column("assets", "top_holdings")
    op.drop_column("assets", "sector_weights")
    op.drop_column("assets", "fund_family")
    op.drop_column("assets", "country")
    op.drop_column("assets", "industry")
    op.drop_column("assets", "sector")
