"""SportAPI7: legami partite e giocatori con gli id Sofascore (6/12/2026).

Revision ID: d5f7b9c1e264
Revises: c4e6a8b0d153
Create Date: 2026-12-06 12:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "d5f7b9c1e264"
down_revision: str | None = "c4e6a8b0d153"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _stamps() -> list[sa.Column]:
    return [
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("timezone('utc', now())"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("timezone('utc', now())"),
            nullable=False,
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "sportapi_fixture_links",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("fixture_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("sportapi_event_id", sa.Integer(), nullable=True),
        sa.Column("tournament_id", sa.Integer(), nullable=True),
        sa.Column("sportapi_season_id", sa.Integer(), nullable=True),
        sa.Column("event_start_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("matched_by", sa.String(length=32), nullable=True),
        sa.Column("home_name", sa.String(length=160), nullable=True),
        sa.Column("away_name", sa.String(length=160), nullable=True),
        sa.Column("last_link_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("checks_count", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("last_status", sa.String(length=16), nullable=True),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        *_stamps(),
        sa.ForeignKeyConstraint(
            ["fixture_id"],
            ["fixtures.id"],
            name=op.f("fk_sportapi_fixture_links_fixture_id_fixtures"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sportapi_fixture_links")),
        sa.UniqueConstraint("fixture_id", name="uq_sportapi_fixture_links_fixture_id"),
        sa.UniqueConstraint("sportapi_event_id", name="uq_sportapi_fixture_links_event_id"),
    )
    op.create_table(
        "sportapi_player_links",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("athlete_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("sportapi_player_id", sa.Integer(), nullable=False),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("confidence", sa.Float(), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=True),
        *_stamps(),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_sportapi_player_links_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sportapi_player_links")),
        sa.UniqueConstraint("athlete_id", name="uq_sportapi_player_links_athlete_id"),
        sa.UniqueConstraint("sportapi_player_id", name="uq_sportapi_player_links_player_id"),
    )


def downgrade() -> None:
    op.drop_table("sportapi_player_links")
    op.drop_table("sportapi_fixture_links")
