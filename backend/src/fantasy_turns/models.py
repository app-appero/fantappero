"""ORM models for european fantasy turns (EP06-01)."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    Enum,
    ForeignKey,
    Index,
    Integer,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from database.base import Base, TimestampMixin, UUIDPrimaryKeyMixin
from database.enums import (
    FantasyRoundFixtureReason,
    FantasyRoundHomologationStatus,
    FantasyTurnKind,
    FantasyTurnStatus,
)
from database.types import UTCDateTime

if TYPE_CHECKING:
    from auth.models.user import User
    from leagues.models.league import League
    from sports_data.fixtures.models import Fixture


class FantasyRound(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """FantApperò european turn grouping real fixtures in a temporal window."""

    __tablename__ = "fantasy_rounds"
    __table_args__ = (
        UniqueConstraint("league_id", "number", name="uq_fantasy_rounds_league_number"),
        CheckConstraint("number >= 1", name="ck_fantasy_rounds_number"),
        CheckConstraint(
            "window_end_at > window_start_at",
            name="ck_fantasy_rounds_window_order",
        ),
        Index("ix_fantasy_rounds_league_id", "league_id"),
        Index("ix_fantasy_rounds_status", "status"),
        Index(
            "ix_fantasy_rounds_window",
            "league_id",
            "window_start_at",
            "window_end_at",
        ),
    )

    league_id: Mapped[UUID] = mapped_column(
        ForeignKey("leagues.id", ondelete="CASCADE"),
        nullable=False,
    )
    number: Mapped[int] = mapped_column(Integer, nullable=False)
    kind: Mapped[FantasyTurnKind] = mapped_column(
        Enum(
            FantasyTurnKind,
            name="fantasy_turn_kind",
            native_enum=True,
            create_constraint=True,
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
    )
    window_start_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    window_end_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    opens_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    closes_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    cutoff_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    status: Mapped[FantasyTurnStatus] = mapped_column(
        Enum(
            FantasyTurnStatus,
            name="fantasy_turn_status",
            native_enum=True,
            create_constraint=True,
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
        server_default=text("'scheduled'"),
    )
    skip_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    generated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    homologation_status: Mapped[FantasyRoundHomologationStatus] = mapped_column(
        Enum(
            FantasyRoundHomologationStatus,
            name="fantasy_round_homologation_status",
            native_enum=True,
            create_constraint=True,
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
        server_default=text("'provisional'"),
    )
    homologated_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    homologated_by_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    homologation_formula_version: Mapped[str | None] = mapped_column(Text, nullable=True)

    league: Mapped[League] = relationship()
    homologated_by: Mapped[User | None] = relationship()
    fixtures: Mapped[list[FantasyRoundFixture]] = relationship(
        back_populates="round",
        cascade="all, delete-orphan",
    )


class FantasyRoundFixture(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Link between a fantasy turn and a real sports fixture."""

    __tablename__ = "fantasy_round_fixtures"
    __table_args__ = (
        UniqueConstraint(
            "round_id",
            "fixture_id",
            name="uq_fantasy_round_fixtures_round_fixture",
        ),
        Index("ix_fantasy_round_fixtures_round_id", "round_id"),
        Index("ix_fantasy_round_fixtures_league_id", "league_id"),
        Index("ix_fantasy_round_fixtures_fixture_id", "fixture_id"),
        Index(
            "uq_fantasy_round_fixtures_active_league_fixture",
            "league_id",
            "fixture_id",
            unique=True,
            postgresql_where=text("excluded_at IS NULL"),
        ),
    )

    round_id: Mapped[UUID] = mapped_column(
        ForeignKey("fantasy_rounds.id", ondelete="CASCADE"),
        nullable=False,
    )
    league_id: Mapped[UUID] = mapped_column(
        ForeignKey("leagues.id", ondelete="CASCADE"),
        nullable=False,
    )
    fixture_id: Mapped[UUID] = mapped_column(
        ForeignKey("fixtures.id", ondelete="RESTRICT"),
        nullable=False,
    )
    included_reason: Mapped[FantasyRoundFixtureReason] = mapped_column(
        Enum(
            FantasyRoundFixtureReason,
            name="fantasy_round_fixture_reason",
            native_enum=True,
            create_constraint=True,
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
        server_default=text("'window'"),
    )
    excluded_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    excluded_by_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    observed_kickoff_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    lock_latched_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    #: Quando il fornitore ha spostato la partita fuori dalle date del turno (partite spostate,
    #: 2/12/2026): il segno resta anche se la scelta dell'admin la rimette nel turno
    #: («Schiera subito»). Una partita con questo segno non conta mai per il blocco del turno.
    moved_out_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)

    round: Mapped[FantasyRound] = relationship(back_populates="fixtures")
    fixture: Mapped[Fixture] = relationship()
    excluded_by: Mapped[User | None] = relationship()


class MovedFixtureCase(Base):
    """«Partite spostate» (2/12/2026): un caso per turno di lega con partite spostate fuori turno.

    Quando il fornitore sposta una partita agganciata a un turno fuori dalle date del turno, le
    partite spostate escono subito dal turno (``FantasyRoundFixture.moved_out_at``, motivo
    ``moved_out``) e il caso resta «in attesa» (``pending``) finché l'admin della lega sceglie
    (``policy``) o scade ``deadline_at`` (primo calcio d'inizio spostato meno il margine di
    blocco): allora vale la scelta di sicurezza ``exclude_players`` (``auto_applied``).

    La chiave è l'id del turno di lega: un caso per turno.
    """

    __tablename__ = "moved_fixture_cases"
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'decided')", name="status"),
        CheckConstraint(
            "policy IS NULL OR policy IN ('play_now', 'skip_turn', 'exclude_players')",
            name="policy",
        ),
        Index("ix_moved_fixture_cases_league_id", "league_id"),
        Index("ix_moved_fixture_cases_status", "status"),
    )

    round_id: Mapped[UUID] = mapped_column(
        ForeignKey("fantasy_rounds.id", ondelete="CASCADE"),
        primary_key=True,
    )
    league_id: Mapped[UUID] = mapped_column(
        ForeignKey("leagues.id", ondelete="CASCADE"),
        nullable=False,
    )
    detected_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    #: ``pending`` (l'admin deve scegliere) o ``decided``.
    status: Mapped[str] = mapped_column(Text, nullable=False, server_default=text("'pending'"))
    #: ``play_now``, ``skip_turn`` o ``exclude_players``; ``None`` finché è in attesa.
    policy: Mapped[str | None] = mapped_column(Text, nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    decided_by_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    #: Vero se ha deciso il sistema (scelta di sicurezza) perché l'admin non ha scelto in tempo.
    auto_applied: Mapped[bool] = mapped_column(nullable=False, server_default=text("false"))
    deadline_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)

    round: Mapped[FantasyRound] = relationship()
    decided_by: Mapped[User | None] = relationship()


class RoundFormulaRecalc(Base, UUIDPrimaryKeyMixin):
    """Registro di «Ricalcola turno» (1.6): una riga per turno di lega ricalcolato (o fallito).

    Chi, quando, quale lega e turno, con quale formula era calcolato (`from_version`) e con quale
    è stato ricalcolato (`to_version`), il motivo scritto dall'operatore e l'esito.
    """

    __tablename__ = "round_formula_recalcs"
    __table_args__ = (
        CheckConstraint("status IN ('ok', 'failed')", name="status"),
        Index("ix_round_formula_recalcs_league_at", "league_id", "at"),
        Index("ix_round_formula_recalcs_at", "at"),
    )

    at: Mapped[datetime] = mapped_column(
        UTCDateTime(),
        nullable=False,
        server_default=text("timezone('utc', now())"),
    )
    actor_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    league_id: Mapped[UUID] = mapped_column(
        ForeignKey("leagues.id", ondelete="CASCADE"),
        nullable=False,
    )
    round_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("fantasy_rounds.id", ondelete="SET NULL"),
        nullable=True,
    )
    round_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    #: Formula del turno prima del ricalcolo (`None` se non risultava).
    from_version: Mapped[str | None] = mapped_column(Text, nullable=True)
    to_version: Mapped[str] = mapped_column(Text, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    #: `ok` o `failed`.
    status: Mapped[str] = mapped_column(Text, nullable=False)
    message: Mapped[str | None] = mapped_column(Text, nullable=True)

    actor: Mapped[User | None] = relationship()
    league: Mapped[League] = relationship()
