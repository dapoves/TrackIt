"""Add market_symbol to assets for cached market-data lookup.

Revision ID: 0003_asset_market_symbol
Revises: 0002_enable_rls
Create Date: 2026-12-24

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0003_asset_market_symbol"
down_revision: str | None = "0002_enable_rls"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("assets", sa.Column("market_symbol", sa.String(length=40), nullable=True))


def downgrade() -> None:
    op.drop_column("assets", "market_symbol")
