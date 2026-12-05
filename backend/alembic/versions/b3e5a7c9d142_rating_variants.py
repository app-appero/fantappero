"""Varianti del calcolo voti scelte dalla lega (5/12/2026).

Tabella `rating_variants` (codice, nome, descrizione, ordine, attiva, chiave della formula) con le
due varianti di oggi, e colonna `leagues.rating_variant_code`: tutte le leghe esistenti ricevono la
variante C. Nuova azione di audit per il cambio della variante.

I testi delle due varianti sono scritti guardando come funzionano davvero le due formule
(`fantasy_ratings/config.py`, `variant_rules.py`). Una variante nuova si aggiunge con una riga in
tabella, senza toccare il codice.

Revision ID: b3e5a7c9d142
Revises: a9d4c7e2f163
Create Date: 2026-12-05 08:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b3e5a7c9d142"
down_revision: str | Sequence[str] | None = "a9d4c7e2f163"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_NEW_AUDIT_ACTION = "league_rating_variant_changed"
_DEFAULT_CODE = "variante_c"

_SEED_VARIANTS = [
    {
        "code": "formula_attuale",
        "name": "Formula classica",
        "summary": "Voti più generosi: contano solo le statistiche del singolo giocatore.",
        "description": (
            "Il voto parte da 6 e sale o scende in base alle statistiche della partita del "
            "giocatore, con pesi diversi per portieri, difensori, centrocampisti e attaccanti "
            "(parate, passaggi chiave, contrasti, intercetti, dribbling riusciti, tiri in "
            "porta, falli commessi). Il risultato è arrotondato al mezzo punto ed è sempre "
            "tra 3 e 10. Non conta se la squadra ha vinto o perso. È la formula usata dalle "
            "leghe fino al 1° dicembre 2026."
        ),
        "details": [
            "Il voto parte da 6 e va da 3 a 10, arrotondato al mezzo punto.",
            "Ogni statistica ha un peso e un limite: ad esempio parate per il portiere, "
            "contrasti e intercetti per i difensori, passaggi chiave e dribbling per i "
            "centrocampisti, tiri in porta per gli attaccanti.",
            "La precisione dei passaggi di difensori e centrocampisti può valere fino a "
            "+0,8 / +0,9 punti a chi passa bene, anche con pochi passaggi.",
            "Il risultato della squadra non cambia il voto.",
            "Dribbling subiti, duelli persi e rigori causati non tolgono punti (restano "
            "i falli commessi).",
            "Gol, assist, ammonizioni ed espulsioni si sommano al voto come bonus e malus "
            "(uguali in tutte le varianti).",
            "Con le partite di prova la media dei voti è circa 6,9 e circa 7 voti su 10 "
            "arrivano a 7 o più.",
        ],
        "sort_order": 20,
        "is_active": True,
        "formula_version": "beta-v0.1",
    },
    {
        "code": _DEFAULT_CODE,
        "name": "Variante C (più severa)",
        "summary": "Voti più severi: pesa il risultato della squadra e i malus di gioco.",
        "description": (
            "Parte dagli stessi pesi della formula classica ma è più severa. I passaggi "
            "contano solo se la precisione è sopra la media (82%) e con almeno 20 passaggi. "
            "Il risultato della squadra sposta il voto: sale con la vittoria e scende con la "
            "sconfitta, e portieri e difensori perdono altri punti se la squadra subisce "
            "3 gol o più. Dribbling subiti, duelli persi e rigori causati tolgono punti, e "
            "le statistiche positive sommate non possono superare +2,0. Il voto è sempre "
            "tra 3 e 10, arrotondato al mezzo punto."
        ),
        "details": [
            "Precisione dei passaggi (difensori e centrocampisti): si confronta con l'82% "
            "e conta al massimo ±0,5, solo con almeno 20 passaggi. Sotto la media toglie "
            "punti, non ne regala più.",
            "Risultato della squadra (per chi gioca almeno 30 minuti): +0,25 / -0,25 con "
            "1 gol di scarto, +0,5 / -0,5 con 2 o più gol di scarto.",
            "Portiere e difensori: altri -0,25 se la squadra subisce 3 gol o più.",
            "Dribbling subiti (difensori e centrocampisti): -0,06 ciascuno, fino a -0,5.",
            "Duelli persi (difensori, centrocampisti e attaccanti): -0,03 ciascuno, fino a -0,6.",
            "Rigore causato: -0,5 ciascuno, fino a -1.",
            "Tetto: le statistiche positive sommate non superano +2,0.",
            "Gol, assist, ammonizioni ed espulsioni si sommano al voto come bonus e malus "
            "(uguali in tutte le varianti).",
            "Con le partite di prova la media dei voti scende a circa 6,3 e solo 2 voti su "
            "10 arrivano a 7 o più.",
        ],
        "sort_order": 10,
        "is_active": True,
        "formula_version": "beta-v0.2",
    },
]


def upgrade() -> None:
    op.execute(f"ALTER TYPE league_audit_action ADD VALUE IF NOT EXISTS '{_NEW_AUDIT_ACTION}';")

    table = op.create_table(
        "rating_variants",
        sa.Column("code", sa.String(length=40), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column(
            "details",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("sort_order", sa.Integer(), server_default=sa.text("100"), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("formula_version", sa.String(length=40), nullable=False),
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
        sa.PrimaryKeyConstraint("code", name=op.f("pk_rating_variants")),
    )
    op.bulk_insert(table, _SEED_VARIANTS)

    # Le leghe che già esistono ricevono la variante C (valore di partenza della colonna).
    op.add_column(
        "leagues",
        sa.Column(
            "rating_variant_code",
            sa.String(length=40),
            server_default=sa.text(f"'{_DEFAULT_CODE}'"),
            nullable=False,
        ),
    )
    op.execute(f"UPDATE leagues SET rating_variant_code = '{_DEFAULT_CODE}'")
    op.create_foreign_key(
        op.f("fk_leagues_rating_variant_code_rating_variants"),
        "leagues",
        "rating_variants",
        ["rating_variant_code"],
        ["code"],
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("fk_leagues_rating_variant_code_rating_variants"), "leagues", type_="foreignkey"
    )
    op.drop_column("leagues", "rating_variant_code")
    op.drop_table("rating_variants")
    # I valori enum di Postgres non si possono rimuovere singolarmente: si tolgono gli eventi.
    op.execute(f"DELETE FROM league_audit_events WHERE action::text = '{_NEW_AUDIT_ACTION}';")
