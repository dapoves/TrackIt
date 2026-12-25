"""Create broker_connections table for statement cadence and future API/email sync.

Revision ID: 0008_broker_connections
Revises: 0007_audit_hardening
Create Date: 2026-12-25

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0008_broker_connections"
down_revision: str | None = "0007_audit_hardening"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "broker_connections",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("owner_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("broker", sa.String(length=40), nullable=False),
        sa.Column("sync_mode", sa.String(length=24), nullable=False, server_default="manual"),
        sa.Column("schedule", sa.String(length=24), nullable=False, server_default="monthly"),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_status", sa.String(length=24), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_broker_connections")),
    )
    op.execute(
        "ALTER TABLE public.broker_connections "
        "ADD CONSTRAINT uq_broker_connections_owner_broker "
        "UNIQUE NULLS NOT DISTINCT (owner_id, broker);"
    )
    op.create_index(
        op.f("ix_broker_connections_owner_id"),
        "broker_connections",
        ["owner_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_broker_connections_broker"),
        "broker_connections",
        ["broker"],
        unique=False,
    )
    op.execute("ALTER TABLE public.broker_connections ENABLE ROW LEVEL SECURITY;")


def downgrade() -> None:
    op.drop_index(op.f("ix_broker_connections_broker"), table_name="broker_connections")
    op.drop_index(op.f("ix_broker_connections_owner_id"), table_name="broker_connections")
    op.drop_table("broker_connections")
