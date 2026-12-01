"""Registro di «Ricalcola turno» con una formula a scelta (1.6).

Una riga per turno di lega ricalcolato (o fallito): chi, quando, lega, turno, formula di partenza
e di arrivo, motivo, esito. I voti di ogni formula restano in `player_match_ratings` (colonna
`formula_version`): qui non cambia nulla.

Revision ID: e7c3a9d1b405
Revises: d2b6f4a8c013
Create Date: 2026-12-01 18:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "e7c3a9d1b405"
down_revision: str | Sequence[str] | None = "d2b6f4a8c013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "round_formula_recalcs",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column(
            "at",
            sa.DateTime(timezone=True),
            server_default=sa.text("timezone('utc', now())"),
            nullable=False,
        ),
        sa.Column("actor_user_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("league_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("round_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("round_number", sa.Integer(), nullable=True),
        sa.Column("from_version", sa.Text(), nullable=True),
        sa.Column("to_version", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("message", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "status IN ('ok', 'failed')",
            name=op.f("ck_round_formula_recalcs_status"),
        ),
        sa.ForeignKeyConstraint(
            ["actor_user_id"],
            ["users.id"],
            name=op.f("fk_round_formula_recalcs_actor_user_id_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["league_id"],
            ["leagues.id"],
            name=op.f("fk_round_formula_recalcs_league_id_leagues"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["fantasy_rounds.id"],
            name=op.f("fk_round_formula_recalcs_round_id_fantasy_rounds"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_round_formula_recalcs")),
    )
    op.create_index(
        "ix_round_formula_recalcs_league_at",
        "round_formula_recalcs",
        ["league_id", "at"],
    )
    op.create_index("ix_round_formula_recalcs_at", "round_formula_recalcs", ["at"])


def downgrade() -> None:
    op.drop_index("ix_round_formula_recalcs_at", table_name="round_formula_recalcs")
    op.drop_index("ix_round_formula_recalcs_league_at", table_name="round_formula_recalcs")
    op.drop_table("round_formula_recalcs")
