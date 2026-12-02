"""Partite spostate fuori dal turno (2/12/2026): casi, segno sul collegamento, motivo e audit.

Il fornitore sposta una partita agganciata a un turno fuori dalle date del turno: la partita esce
dal turno (`fantasy_round_fixtures.moved_out_at`, motivo `moved_out`) e l'admin della lega sceglie
cosa fare (`moved_fixture_cases`, un caso per turno di lega).

Revision ID: a9d4c7e2f163
Revises: e7c3a9d1b405
Create Date: 2026-12-02 11:30:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "a9d4c7e2f163"
down_revision: str | Sequence[str] | None = "e7c3a9d1b405"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_NEW_AUDIT_ACTIONS = (
    "fantasy_turn_moved_fixtures_detected",
    "fantasy_turn_moved_fixtures_decided",
)
_NEW_REASON = "moved_out"


def upgrade() -> None:
    for action in _NEW_AUDIT_ACTIONS:
        op.execute(f"ALTER TYPE league_audit_action ADD VALUE IF NOT EXISTS '{action}';")
    op.execute(f"ALTER TYPE fantasy_round_fixture_reason ADD VALUE IF NOT EXISTS '{_NEW_REASON}';")

    op.add_column(
        "fantasy_round_fixtures",
        sa.Column("moved_out_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_table(
        "moved_fixture_cases",
        sa.Column("round_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("league_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("detected_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.Text(), server_default=sa.text("'pending'"), nullable=False),
        sa.Column("policy", sa.Text(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decided_by_user_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("auto_applied", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("deadline_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('pending', 'decided')",
            name=op.f("ck_moved_fixture_cases_status"),
        ),
        sa.CheckConstraint(
            "policy IS NULL OR policy IN ('play_now', 'skip_turn', 'exclude_players')",
            name=op.f("ck_moved_fixture_cases_policy"),
        ),
        sa.ForeignKeyConstraint(
            ["decided_by_user_id"],
            ["users.id"],
            name=op.f("fk_moved_fixture_cases_decided_by_user_id_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["league_id"],
            ["leagues.id"],
            name=op.f("fk_moved_fixture_cases_league_id_leagues"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["fantasy_rounds.id"],
            name=op.f("fk_moved_fixture_cases_round_id_fantasy_rounds"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("round_id", name=op.f("pk_moved_fixture_cases")),
    )
    op.create_index("ix_moved_fixture_cases_league_id", "moved_fixture_cases", ["league_id"])
    op.create_index("ix_moved_fixture_cases_status", "moved_fixture_cases", ["status"])


def downgrade() -> None:
    op.drop_index("ix_moved_fixture_cases_status", table_name="moved_fixture_cases")
    op.drop_index("ix_moved_fixture_cases_league_id", table_name="moved_fixture_cases")
    op.drop_table("moved_fixture_cases")
    op.drop_column("fantasy_round_fixtures", "moved_out_at")
    # Le partite escluse perché spostate tornano al motivo di partenza: i valori enum di
    # Postgres non si possono rimuovere singolarmente (stessa convenzione delle altre migration).
    op.execute(
        "UPDATE fantasy_round_fixtures SET included_reason = 'window' "
        f"WHERE included_reason::text = '{_NEW_REASON}';"
    )
    actions = ", ".join(f"'{action}'" for action in _NEW_AUDIT_ACTIONS)
    op.execute(f"DELETE FROM league_audit_events WHERE action::text IN ({actions});")
