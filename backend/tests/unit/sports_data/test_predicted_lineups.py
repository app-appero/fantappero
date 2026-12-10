"""Formazioni probabili: abbinamento dei nomi e regola di blocco delle assenze."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

from sports_data.predicted.names import SquadPlayer, clubs_match, match_squad_player, normalize_club
from sports_data.predicted.validate import blocks_selection


def test_club_aliases_do_not_use_fotmob_ids() -> None:
    assert clubs_match("Juventus", "Juventus FC")
    assert clubs_match("Bayer Leverkusen", "Bayer 04 Leverkusen")
    assert clubs_match("Manchester United", "Man United")
    assert clubs_match("AC Milan", "Milan")
    assert not clubs_match("Inter", "Milan")
    assert normalize_club("Paris Saint-Germain") == "paris saint germain"


def test_player_match_is_unique_or_nothing() -> None:
    kylian = uuid4()
    silva_a = uuid4()
    silva_b = uuid4()
    squad = [
        SquadPlayer(kylian, "Kylian Mbappé", "Kylian", "Mbappé"),
        SquadPlayer(silva_a, "Thiago Silva", "Thiago", "Silva"),
        SquadPlayer(silva_b, "Fabio Silva", "Fabio", "Silva"),
    ]
    assert match_squad_player("K. Mbappé", squad) == kylian
    assert match_squad_player("Silva", squad) is None


def test_player_without_known_given_name_still_matches_unique_surname() -> None:
    """Bug: un titolare con anagrafica incompleta in rosa (solo cognome in
    `canonical_name`, `first_name`/`last_name` non popolati) non veniva mai
    abbinato alle formazioni probabili, anche con cognome univoco in rosa:
    il filtro per iniziale/nome proprio scartava l'unico candidato valido
    perché non riusciva a confermarne il nome proprio. Un compagno con
    anagrafica completa continuava ad abbinarsi normalmente, facendo
    sembrare il problema specifico di quel singolo giocatore (es. "Simeone
    titolare ma non illuminato in formazione" mentre un altro titolare sì).
    """
    simeone = uuid4()
    other_starter = uuid4()
    squad = [
        # Anagrafica incompleta: solo il cognome, come può capitare per
        # alcuni atleti sincronizzati dal roster.
        SquadPlayer(simeone, "Simeone", None, None),
        SquadPlayer(other_starter, "Hakan Çalhanoğlu", "Hakan", "Çalhanoğlu"),
    ]
    # Iniziale + cognome (lo schema più comune nelle formazioni probabili).
    assert match_squad_player("G. Simeone", squad) == simeone
    # Nome completo + cognome.
    assert match_squad_player("Giovanni Simeone", squad) == simeone
    # Il compagno con anagrafica completa deve continuare a funzionare.
    assert match_squad_player("H. Çalhanoğlu", squad) == other_starter
    # Il cognome resta comunque ambiguo se compare più di una volta.
    squad_ambiguous = squad + [SquadPlayer(uuid4(), "Simeone", None, None)]
    assert match_squad_player("G. Simeone", squad_ambiguous) is None


def test_player_match_maps_dotless_turkish_i() -> None:
    """QA 19-20/11: la ı turca senza punto diventava uno spazio, quindi "A. Bayindir"
    non trovava "Altay Bayındır" (stesso confronto senza accenti dell'import rose)."""
    keeper = uuid4()
    squad = [SquadPlayer(keeper, "Altay Bayındır", "Altay", "Bayındır")]
    assert match_squad_player("A. Bayindir", squad) == keeper
    assert match_squad_player("Altay Bayindir", squad) == keeper
    assert match_squad_player("Bayindir", squad) == keeper


def test_any_certain_absence_blocks_but_doubtful_does_not() -> None:
    kickoff = datetime(2026, 10, 20, 18, 0, tzinfo=UTC)
    for kind in ("other", "international duty", None):
        assert blocks_selection(
            mapped=True,
            unavailability_type=kind,
            uncertain=False,
            expected_return_at=None,
            kickoff_at=kickoff,
        )
    assert not blocks_selection(
        mapped=True,
        unavailability_type="doubtful",
        uncertain=False,
        expected_return_at=None,
        kickoff_at=kickoff,
    )


def test_doubtful_does_not_block_and_suspension_does() -> None:
    kickoff = datetime(2026, 10, 20, 18, 0, tzinfo=UTC)
    assert not blocks_selection(
        mapped=True,
        unavailability_type="injury",
        uncertain=True,
        expected_return_at=None,
        kickoff_at=kickoff,
    )
    assert blocks_selection(
        mapped=True,
        unavailability_type="suspension",
        uncertain=False,
        expected_return_at=datetime(2026, 11, 8, 17, 0, tzinfo=UTC),
        kickoff_at=kickoff,
    )
    assert not blocks_selection(
        mapped=False,
        unavailability_type="suspension",
        uncertain=False,
        expected_return_at=None,
        kickoff_at=kickoff,
    )
    assert not blocks_selection(
        mapped=True,
        unavailability_type="suspension",
        uncertain=False,
        expected_return_at=datetime(2026, 10, 18, 17, 0, tzinfo=UTC),
        kickoff_at=kickoff,
    )
