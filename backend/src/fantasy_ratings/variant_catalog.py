"""Varianti del calcolo voti scelte dalla lega: letture e valori di partenza (5/12/2026).

Le varianti stanno nella tabella `rating_variants` (non nel codice): aggiungerne una nuova è una
riga in tabella. Il codice conosce solo la CHIAVE che seleziona la regola di calcolo
(`rating_variants.formula_version`, una versione di `fantasy_ratings.config.FORMULA_CONFIGS`),
quindi una variante con la stessa regola di un'altra si aggiunge senza toccare il codice. I testi
delle due varianti di oggi sono nella migrazione `b3e5a7c9d142`.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from fantasy_ratings.config import DEFAULT_FORMULA_VERSION, known_formula_versions
from fantasy_ratings.models import RatingVariant

#: Variante di tutte le leghe esistenti e di chi non ne sceglie una alla creazione.
DEFAULT_RATING_VARIANT_CODE = "variante_c"


def list_active_variants(session: Session) -> list[RatingVariant]:
    """Le varianti che si possono scegliere, nell'ordine della tabella."""
    return list(
        session.scalars(
            select(RatingVariant)
            .where(RatingVariant.is_active.is_(True))
            .order_by(RatingVariant.sort_order, RatingVariant.code)
        ).all()
    )


def get_variant(session: Session, code: str) -> RatingVariant | None:
    return session.get(RatingVariant, code)


def league_formula_version(session: Session, league_id: UUID) -> str:
    """La formula dei voti scelta da una lega (la predefinita se la variante non si legge)."""
    from leagues.models.league import League

    version = session.scalar(
        select(RatingVariant.formula_version)
        .join(League, League.rating_variant_code == RatingVariant.code)
        .where(League.id == league_id)
    )
    if version is None or version not in known_formula_versions():
        return DEFAULT_FORMULA_VERSION
    return version
