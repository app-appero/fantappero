# Fixture, eventi, lineup e statistiche — EP04-05

| Metadato | Valore |
| --- | --- |
| Card | EP04-05 |
| Modulo | `backend/src/sports_data/fixtures/` |
| Dipendenze | EP00 (matrice/corpus/normalizzazione), EP01 (DB/observability), EP04-01 (adapter), EP04-02 (catalogo) |
| ADR | [`../adr/ADR-0001-sports-data-provider-boundary.md`](../adr/ADR-0001-sports-data-provider-boundary.md), [`../adr/ADR-0002-sports-event-precedence.md`](../adr/ADR-0002-sports-event-precedence.md) |

## Ruolo

Ingerisce in modo **idempotente** il calendario partite e i dettagli (eventi, lineup ufficiali, statistiche giocatore), con snapshot grezzi e normalizzazione scoring (EP00-03). Gli UUID interni restano stabili; le sync ripetute non duplicano eventi; le correzioni provider sono rilevate (update / retract / restore).

Fuori scope: scheduler polling oltre le sync on-demand (EP04-06 — [`sports_scheduler.md`](./sports_scheduler.md)), applicazione fantavoto / omologazione, API utente, injuries/availability.

## Entità

| Tabella | Chiave idempotenza | Fonte |
| --- | --- | --- |
| `fixtures` | `provider_id` | `/fixtures` |
| `match_events` | `provider_event_key` | `/fixtures/events` + normalizzazione scoring |
| `official_lineups` | `(fixture_id, club_id)` | `/fixtures/lineups` |
| `official_lineup_entries` | `(lineup_id, athlete_provider_id)` | startXI / substitutes |
| `player_match_stats` | `(fixture_id, athlete_provider_id)` | `/fixtures/players` |

`provider_event_key` riusa la composizione EP00-03 (`events|…|primary` per timeline; chiavi scoring con role `goal`/`assist` o prefisso `players|` per stats-only).

Eventi timeline assenti nel payload successivo vengono marcati `is_active=false` + `retracted_at` (correzione). Un re-sync che li riporta li riattiva (`events_corrected`).

Un gol (o rigore segnato) di punteggio che viene ritirato manda «Gol annullato» / «Assist annullato» a chi aveva ricevuto la notifica originale (dettagli, finestra di 24 ore e limiti in `docs/api/notifications.md`, § «Gol annullato» e «Assist annullato»). Un gol solo **ricodificato** dal fornitore (assist aggiunto o cambiato, recupero o minuto corretti: la chiave della riga cambia, la vecchia si ritira, ne nasce una nuova) non è un annullamento e non manda un secondo «Gol di…»: il gol sostituto si cerca fra i gol comparsi nello stesso giro (`FreshGoal`, `_take_fresh_goal`, stesso marcatore entro 5 minuti) e fra quelli già attivi (`_take_recoded_goal`, stesso marcatore entro 1 minuto); un gol annullato da un Var dello stesso calciatore avvisa comunque (`goal_cancelled_by_var_of_player`). Dettagli e scelte in `docs/api/notifications.md`, § «Gol di…» e «Assist di…» una sola volta per gol vero. Quale gol annulla un Var (calciatore nominato; ripiego «stessa squadra» solo con un candidato e se il calciatore nominato non ha già un gol salvato) è nella stessa pagina, § «Quale gol annulla un Var»: `sync_fixture_details` legge i marcatori già salvati (anche ritirati) prima di scrivere e li passa a `without_disallowed_goals` e a `normalize_scoring_events`.

Una formazione ufficiale che **nasce** (riga nuova in `official_lineups`) manda «Formazioni ufficiali» a chi ha in rosa calciatori della partita, ma solo quando ci sono le formazioni di tutte e due le squadre e la partita non è finita (29/11; regole e limiti in `docs/api/notifications.md`, § «Formazioni ufficiali»). Una formazione riletta o corretta non manda nulla. Nessuna chiamata nuova al fornitore.

Stagioni storiche assenti nel catalogo corrente possono essere **create al bisogno** (`is_current=false`) quando il calendario referencia un `season` non ancora in `sport_seasons`.

## Flusso

1. **Prerequisito:** catalogo competizioni/club sincronizzato (EP04-02).
2. Persistenza snapshot grezzo (opzionale, EP04-01).
3. Upsert `fixtures` da `/fixtures`.
4. Upsert eventi timeline + normalizzazione scoring; retract dei primary mancanti.
5. Upsert lineup e entry; upsert stats con `stats_hash` per rilevare correzioni.

```python
from sports_data.fixtures import FixtureDetailBatch, sync_fixtures
# sync_fixtures(session, fixtures_envelopes=[...], detail_batches=[...])
```

## Metriche e log

| Nome | Tipo | Label |
| --- | --- | --- |
| `fixture_sync_runs_total` | counter | `provider`, `status` |
| `fixture_sync_entities_total` | counter | `provider`, `entity`, `result` |
| `fixture_sync_duration_seconds` | histogram | `provider` |

`entity`: `fixtures` \| `events` \| `lineups` \| `lineup_entries` \| `stats` \| `athletes` \| `seasons`  
`result`: `created` \| `updated` \| `unchanged` \| `corrected` \| `retracted` \| `skipped_missing_club` \| …

Log strutturati: `fixture_sync_ok`, `fixture_sync_failed` — senza chiave API né PII.

## Operazioni

```bash
# Migrazioni
docker compose --env-file infra/local/.env.example run --rm api \
  python -m alembic upgrade head

# Catalogo (prerequisito)
docker compose --env-file infra/local/.env.example run --rm api \
  python scripts/sync_sports_catalog.py --from-fixtures

# Fixture offline (match campione West Ham–Chelsea 1035055)
docker compose --env-file infra/local/.env.example run --rm api \
  python scripts/sync_sports_fixtures.py --from-fixtures

# Live (richiede API_FOOTBALL_KEY nel .env locale, non committare)
docker compose --env-file infra/local/.env.example run --rm api \
  python scripts/sync_sports_fixtures.py --from-provider --max-fixtures-per-league 5

# Task Celery on-demand (lo schedule automatico è EP04-06 — vedi sports_scheduler.md)
# sports_data.sync_mvp_fixtures
# sports_data.poll_live_window / poll_pre_match_window / poll_post_match_window / poll_late_corrections_window
```

## Verifica

```bash
docker compose --env-file infra/local/.env.example run --rm api \
  python -m pytest tests/unit/sports_data/test_fixture_mapping.py -ra

docker compose --env-file infra/local/.env.example --profile test run --rm api \
  python -m pytest tests/integration/sports_data/test_fixture_sync.py -ra
```

## Evidenza card EP04-05

- Sync ripetuta: UUID fixture stabili, `events_created=0` al secondo passaggio.
- Correzione: rimozione evento → `events_retracted`; modifica commenti/stats → `events_corrected` / `stats_corrected`.
- Mapping unitario su corpus EP00-02 (`matches/39/1035055`).
