"""Nomi delle varianti del calcolo voti più chiari (5/12/2026, richiesta di Rosario).

«Variante C (più severa)» diventa «Voti severi» e «Formula classica» diventa «Voti classici». Il
codice (`variante_c`, `formula_attuale`) e la formula collegata non cambiano: solo il nome mostrato.

Revision ID: c4e6a8b0d153
Revises: b3e5a7c9d142
Create Date: 2026-12-05 12:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "c4e6a8b0d153"
down_revision: str | None = "b3e5a7c9d142"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("UPDATE rating_variants SET name = 'Voti severi' WHERE code = 'variante_c'")
    op.execute("UPDATE rating_variants SET name = 'Voti classici' WHERE code = 'formula_attuale'")


def downgrade() -> None:
    op.execute(
        "UPDATE rating_variants SET name = 'Variante C (più severa)' WHERE code = 'variante_c'"
    )
    op.execute("UPDATE rating_variants SET name = 'Formula classica' WHERE code = 'formula_attuale'")
