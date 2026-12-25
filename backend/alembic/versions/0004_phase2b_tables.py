"""Add benchmark_history, merchant_category_rules, and user_preferences tables with RLS.

Revision ID: 0004_phase2b_tables
Revises: 0003_asset_market_symbol
Create Date: 2026-12-24

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0004_phase2b_tables"
down_revision: str | None = "0003_asset_market_symbol"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "benchmark_history",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("symbol", sa.String(length=24), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("price_date", sa.Date(), nullable=False),
        sa.Column("close_price", sa.Numeric(precision=28, scale=12), nullable=False),
        sa.Column("currency", sa.String(length=10), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_benchmark_history")),
        sa.UniqueConstraint("symbol", "price_date", name="uq_benchmark_symbol_date"),
    )
    op.create_index(
        op.f("ix_benchmark_history_price_date"), "benchmark_history", ["price_date"], unique=False
    )
    op.create_index(
        op.f("ix_benchmark_history_symbol"), "benchmark_history", ["symbol"], unique=False
    )

    op.create_table(
        "merchant_category_rules",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("merchant_key", sa.String(length=180), nullable=False),
        sa.Column("display_name", sa.String(length=180), nullable=False),
        sa.Column("category", sa.String(length=64), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_merchant_category_rules")),
        sa.UniqueConstraint("merchant_key", name="uq_merchant_category_rules_key"),
    )
    op.create_index(
        op.f("ix_merchant_category_rules_merchant_key"),
        "merchant_category_rules",
        ["merchant_key"],
        unique=False,
    )

    op.create_table(
        "user_preferences",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("pref_key", sa.String(length=64), nullable=False),
        sa.Column("pref_value", sa.String(length=120), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_user_preferences")),
        sa.UniqueConstraint("pref_key", name="uq_user_preferences_key"),
    )
    op.create_index(
        op.f("ix_user_preferences_pref_key"), "user_preferences", ["pref_key"], unique=False
    )

    for tbl in ("benchmark_history", "merchant_category_rules", "user_preferences"):
        op.execute(f"ALTER TABLE public.{tbl} ENABLE ROW LEVEL SECURITY;")


def downgrade() -> None:
    op.drop_index(op.f("ix_user_preferences_pref_key"), table_name="user_preferences")
    op.drop_table("user_preferences")
    op.drop_index(
        op.f("ix_merchant_category_rules_merchant_key"), table_name="merchant_category_rules"
    )
    op.drop_table("merchant_category_rules")
    op.drop_index(op.f("ix_benchmark_history_symbol"), table_name="benchmark_history")
    op.drop_index(op.f("ix_benchmark_history_price_date"), table_name="benchmark_history")
    op.drop_table("benchmark_history")
