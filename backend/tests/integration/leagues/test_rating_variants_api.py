"""Varianti del calcolo voti per lega (5/12/2026): elenco, creazione, cambio, ricalcolo."""

from __future__ import annotations

from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.leagues.test_create_league import (
    _register_and_login,
)

from database.enums import LeagueAuditAction
from database.session import create_session_factory
from fantasy_ratings.models import RatingVariant
from leagues.models.competition import Competition
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent


@pytest.fixture
def db_session(db_url: str) -> Session:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


@pytest.fixture
def competition_ids(db_session: Session) -> list[str]:
    rows = db_session.scalars(select(Competition).order_by(Competition.name.asc())).all()
    assert len(rows) >= 3
    return [str(row.id) for row in rows[:3]]


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _create(
    client: TestClient, token: str, competition_ids: list[str], **extra: object
) -> dict[str, object]:
    response = client.post(
        "/leagues",
        headers=_auth(token),
        json={
            "name": "Lega varianti",
            "seasonYear": 2026,
            "competitionIds": competition_ids,
            **extra,
        },
    )
    return response


def test_list_variants_reads_the_table_with_details(client: TestClient) -> None:
    token, _ = _register_and_login(client, "variants.list@example.com")
    response = client.get("/leagues/rating-variants", headers=_auth(token))
    assert response.status_code == 200
    body = response.json()
    assert body["defaultCode"] == "variante_c"
    assert [item["code"] for item in body["variants"]] == ["variante_c", "formula_attuale"]
    for item in body["variants"]:
        assert item["name"] and item["summary"]
        assert len(item["description"]) > 200
        assert len(item["details"]) >= 5


def test_list_variants_requires_login(client: TestClient) -> None:
    assert client.get("/leagues/rating-variants").status_code in (401, 403)


def test_create_league_defaults_to_variant_c(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    token, _ = _register_and_login(client, "variants.default@example.com")
    response = _create(client, token, competition_ids)
    assert response.status_code == 201
    body = response.json()
    assert body["ratingVariant"]["code"] == "variante_c"
    assert body["ratingVariant"]["details"]
    league = db_session.get(League, UUID(body["id"]))
    assert league is not None and league.rating_variant_code == "variante_c"


def test_create_league_with_chosen_variant(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    token, _ = _register_and_login(client, "variants.choice@example.com")
    response = _create(client, token, competition_ids, ratingVariantCode="formula_attuale")
    assert response.status_code == 201
    body = response.json()
    assert body["ratingVariant"]["code"] == "formula_attuale"
    league = db_session.get(League, UUID(body["id"]))
    assert league is not None and league.rating_variant_code == "formula_attuale"
    again = client.get(f"/leagues/{body['id']}", headers=_auth(token))
    assert again.json()["ratingVariant"]["name"] == "Formula classica"


def test_create_league_rejects_unknown_or_inactive_variant(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    token, _ = _register_and_login(client, "variants.invalid@example.com")
    unknown = _create(client, token, competition_ids, ratingVariantCode="non_esiste")
    assert unknown.status_code == 400
    assert unknown.json()["code"] == "rating_variant_invalid"

    variant = db_session.get(RatingVariant, "formula_attuale")
    variant.is_active = False
    db_session.commit()
    try:
        inactive = _create(client, token, competition_ids, ratingVariantCode="formula_attuale")
        assert inactive.status_code == 400
        listed = client.get("/leagues/rating-variants", headers=_auth(token)).json()
        assert [item["code"] for item in listed["variants"]] == ["variante_c"]
    finally:
        variant.is_active = True
        db_session.commit()


def test_new_variant_is_one_row_without_code_changes(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    """Aggiungere una variante = una riga in tabella (stessa regola di un'altra, nome nuovo)."""
    db_session.add(
        RatingVariant(
            code="variante_c_bis",
            name="Variante C, seconda edizione",
            summary="Stessa regola della C con un altro nome.",
            description="Descrizione di prova.",
            details=["Un punto", "Un altro punto"],
            sort_order=5,
            is_active=True,
            formula_version="beta-v0.2",
        )
    )
    db_session.commit()
    try:
        token, _ = _register_and_login(client, "variants.newrow@example.com")
        listed = client.get("/leagues/rating-variants", headers=_auth(token)).json()
        assert listed["variants"][0]["code"] == "variante_c_bis"
        response = _create(client, token, competition_ids, ratingVariantCode="variante_c_bis")
        assert response.status_code == 201
        assert response.json()["ratingVariant"]["name"] == "Variante C, seconda edizione"
    finally:
        db_session.execute(text("DELETE FROM leagues WHERE rating_variant_code = 'variante_c_bis'"))
        db_session.execute(text("DELETE FROM rating_variants WHERE code = 'variante_c_bis'"))
        db_session.commit()


def test_admin_panel_shows_variant_and_admin_can_change_from_next(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    token, _ = _register_and_login(client, "variants.admin@example.com")
    league_id = _create(client, token, competition_ids).json()["id"]

    panel = client.get(f"/leagues/{league_id}/amministrazione", headers=_auth(token))
    assert panel.status_code == 200
    assert panel.json()["ratingVariant"]["code"] == "variante_c"

    changed = client.put(
        f"/leagues/{league_id}/amministrazione/variante-voti",
        headers=_auth(token),
        json={"ratingVariantCode": "formula_attuale", "recalcMode": "from_next"},
    )
    assert changed.status_code == 200
    body = changed.json()
    assert body["ratingVariant"]["code"] == "formula_attuale"
    assert body["recalcMode"] == "from_next"
    assert body["roundsToRecalc"] == 0 and body["jobId"] is None
    assert "non ancora conclusi" in body["message"]

    db_session.expire_all()
    league = db_session.get(League, UUID(league_id))
    assert league is not None and league.rating_variant_code == "formula_attuale"
    audit = db_session.scalars(
        select(LeagueAuditEvent).where(
            LeagueAuditEvent.league_id == UUID(league_id),
            LeagueAuditEvent.action == LeagueAuditAction.LEAGUE_RATING_VARIANT_CHANGED,
        )
    ).all()
    assert len(audit) == 1
    assert audit[0].details["from"] == "variante_c" and audit[0].details["to"] == "formula_attuale"

    # Con «tutte» ma nessun turno finito: nessun ricalcolo, nessun lavoro in coda.
    back = client.put(
        f"/leagues/{league_id}/amministrazione/variante-voti",
        headers=_auth(token),
        json={"ratingVariantCode": "variante_c", "recalcMode": "all"},
    )
    assert back.status_code == 200
    assert back.json()["roundsToRecalc"] == 0 and back.json()["jobId"] is None


def test_change_rejects_invalid_variant_and_mode(
    client: TestClient, competition_ids: list[str]
) -> None:
    token, _ = _register_and_login(client, "variants.badchange@example.com")
    league_id = _create(client, token, competition_ids).json()["id"]
    url = f"/leagues/{league_id}/amministrazione/variante-voti"
    unknown = client.put(
        url,
        headers=_auth(token),
        json={"ratingVariantCode": "non_esiste", "recalcMode": "from_next"},
    )
    assert unknown.status_code == 400 and unknown.json()["code"] == "rating_variant_invalid"
    bad_mode = client.put(
        url,
        headers=_auth(token),
        json={"ratingVariantCode": "variante_c", "recalcMode": "forse"},
    )
    assert bad_mode.status_code == 422


def test_only_league_admin_can_change_variant(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    owner_token, _ = _register_and_login(client, "variants.owner@example.com")
    other_token, _ = _register_and_login(client, "variants.other@example.com")
    league_id = _create(client, owner_token, competition_ids).json()["id"]
    response = client.put(
        f"/leagues/{league_id}/amministrazione/variante-voti",
        headers=_auth(other_token),
        json={"ratingVariantCode": "formula_attuale", "recalcMode": "from_next"},
    )
    assert response.status_code in (403, 404)
    db_session.expire_all()
    league = db_session.get(League, UUID(league_id))
    assert league is not None and league.rating_variant_code == "variante_c"
