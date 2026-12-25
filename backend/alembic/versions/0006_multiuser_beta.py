"""Multi-user beta isolation: owner_id scoping, profiles, and invite redemptions.

Revision ID: 0006_multiuser_beta
Revises: 0005_phase3_ai_mcp_auth
Create Date: 2026-12-25

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0006_multiuser_beta"
down_revision: str | None = "0005_phase3_ai_mcp_auth"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 1. Add owner_id to merchant_category_rules and scope uniqueness per owner
    op.add_column(
        "merchant_category_rules",
        sa.Column("owner_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.create_index(
        op.f("ix_merchant_category_rules_owner_id"),
        "merchant_category_rules",
        ["owner_id"],
        unique=False,
    )
    op.drop_constraint(
        "uq_merchant_category_rules_key", "merchant_category_rules", type_="unique"
    )
    op.execute(
        "ALTER TABLE public.merchant_category_rules "
        "ADD CONSTRAINT uq_merchant_category_rules_owner_key "
        "UNIQUE NULLS NOT DISTINCT (owner_id, merchant_key);"
    )

    # 2. Add owner_id to user_preferences and scope uniqueness per owner
    op.add_column(
        "user_preferences",
        sa.Column("owner_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.create_index(
        op.f("ix_user_preferences_owner_id"),
        "user_preferences",
        ["owner_id"],
        unique=False,
    )
    op.drop_constraint("uq_user_preferences_key", "user_preferences", type_="unique")
    op.execute(
        "ALTER TABLE public.user_preferences "
        "ADD CONSTRAINT uq_user_preferences_owner_key "
        "UNIQUE NULLS NOT DISTINCT (owner_id, pref_key);"
    )

    # 3. Scope ai_provider_keys uniqueness per (owner_id, provider)
    op.drop_constraint("uq_ai_provider_keys_provider", "ai_provider_keys", type_="unique")
    op.execute(
        "ALTER TABLE public.ai_provider_keys "
        "ADD CONSTRAINT uq_ai_provider_keys_owner_provider "
        "UNIQUE NULLS NOT DISTINCT (owner_id, provider);"
    )

    # 4. User profiles table (maps Supabase auth.users.id -> role + beta invite status)
    op.create_table(
        "user_profiles",
        sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("email", sa.String(length=200), nullable=True),
        sa.Column("display_name", sa.String(length=120), nullable=True),
        sa.Column("role", sa.String(length=24), nullable=False, server_default="member"),
        sa.Column("invite_code_used", sa.String(length=32), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_user_profiles")),
    )
    op.create_index(op.f("ix_user_profiles_email"), "user_profiles", ["email"], unique=False)

    # 5. Invite redemptions audit table
    op.create_table(
        "invite_redemptions",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("invite_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("email", sa.String(length=200), nullable=True),
        sa.Column("redeemed_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["invite_id"],
            ["beta_invites.id"],
            name=op.f("fk_invite_redemptions_invite_id_beta_invites"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_invite_redemptions")),
        sa.UniqueConstraint("user_id", name="uq_invite_redemptions_user"),
    )
    op.create_index(
        op.f("ix_invite_redemptions_invite_id"), "invite_redemptions", ["invite_id"], unique=False
    )
    op.create_index(
        op.f("ix_invite_redemptions_user_id"), "invite_redemptions", ["user_id"], unique=False
    )

    for tbl in ("user_profiles", "invite_redemptions"):
        op.execute(f"ALTER TABLE public.{tbl} ENABLE ROW LEVEL SECURITY;")


def downgrade() -> None:
    op.drop_index(op.f("ix_invite_redemptions_user_id"), table_name="invite_redemptions")
    op.drop_index(op.f("ix_invite_redemptions_invite_id"), table_name="invite_redemptions")
    op.drop_table("invite_redemptions")
    op.drop_index(op.f("ix_user_profiles_email"), table_name="user_profiles")
    op.drop_table("user_profiles")

    op.drop_constraint(
        "uq_ai_provider_keys_owner_provider", "ai_provider_keys", type_="unique"
    )
    op.create_unique_constraint(
        "uq_ai_provider_keys_provider", "ai_provider_keys", ["provider"]
    )

    op.drop_constraint("uq_user_preferences_owner_key", "user_preferences", type_="unique")
    op.create_unique_constraint("uq_user_preferences_key", "user_preferences", ["pref_key"])
    op.drop_index(op.f("ix_user_preferences_owner_id"), table_name="user_preferences")
    op.drop_column("user_preferences", "owner_id")

    op.drop_constraint(
        "uq_merchant_category_rules_owner_key", "merchant_category_rules", type_="unique"
    )
    op.create_unique_constraint(
        "uq_merchant_category_rules_key", "merchant_category_rules", ["merchant_key"]
    )
    op.drop_index(
        op.f("ix_merchant_category_rules_owner_id"), table_name="merchant_category_rules"
    )
    op.drop_column("merchant_category_rules", "owner_id")
