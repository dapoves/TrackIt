"""Enable Row Level Security on all public tables.

TrackIt accesses PostgreSQL through the FastAPI backend (privileged connection),
so enabling RLS with no public policies blocks unauthenticated PostgREST access
via the publishable/anon key. Per-user policies will be added in Phase 3.

Revision ID: 0002_enable_rls
Revises: 21b1cdc5a642
Create Date: 2026-12-24

"""

from collections.abc import Sequence

from alembic import op

revision: str = "0002_enable_rls"
down_revision: str | None = "21b1cdc5a642"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = (
    "alembic_version",
    "portfolios",
    "broker_accounts",
    "assets",
    "import_batches",
    "transactions",
    "position_snapshots",
    "cash_snapshots",
    "fx_rates",
    "price_history",
)


def upgrade() -> None:
    for table in TABLES:
        op.execute(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY;")


def downgrade() -> None:
    for table in TABLES:
        op.execute(f"ALTER TABLE public.{table} DISABLE ROW LEVEL SECURITY;")
