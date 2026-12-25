"""Add encrypted API credentials fields to broker_connections.

Revision ID: 0009_connection_credentials
Revises: 0008_broker_connections
Create Date: 2026-12-25

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0009_connection_credentials"
down_revision: str | None = "0008_broker_connections"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "broker_connections",
        sa.Column("credentials_encrypted", sa.Text(), nullable=True),
    )
    op.add_column(
        "broker_connections",
        sa.Column("credential_hint", sa.String(length=80), nullable=True),
    )
    op.add_column(
        "broker_connections",
        sa.Column("pending_sync_ref", sa.String(length=120), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("broker_connections", "pending_sync_ref")
    op.drop_column("broker_connections", "credential_hint")
    op.drop_column("broker_connections", "credentials_encrypted")
