# Turni europei — EP06-01

| Metadato | Valore |
| --- | --- |
| Card | EP06-01, EP06-07 |
| Modulo | `backend/src/fantasy_turns/` |
| Dipendenze | EP04-05 (fixture), EP05-05 (composizione rosa — pattern motore) |
| FR | FR-TUR-01, cutoff/stato minimi di FR-TUR-02, rinvii/variazioni orario |

## Ruolo

Genera e consulta il **turno europeo FantApperò**: raggruppa le fixture reali dei
campionati selezionati dalla lega in una finestra temporale autonoma (weekend
ven–lun o infrasettimanale mar–gio, timezone `Europe/Rome`), calcola il **cutoff**
come primo kickoff incluso e espone uno **stato effettivo** coerente anche quando
gli orari provider cambiano.

I turni sono **calcolati automaticamente** dal sistema:

- alla **creazione lega** (task Celery `fantasy_turns.materialize_initial_for_league`,
  backfill full-season dalle fixture note — EP13-P04 riallineamento calendario);
- per le leghe `active` (job Celery `fantasy_turns.ensure_upcoming`, default orario;
  se la stagione è assente o parziale usa lo stesso backfill full-season);
- anche dopo sync fixture MVP.

Lo stesso job ricalcola cutoff e latch dei turni già materializzati
quando il provider sposta un orario. L’admin può forzare `POST …/turni/sincronizza`
o `POST …/ricalcola-cutoff`. La generazione manuale resta disponibile come
strumento avanzato.

**Pianificazione vs giocabilità (EP13-P04).** Con rose vuote i turni strutturali
nascono comunque dalle fixture (numerazione stagionale stabile). Con giocatori
in rosa vale la soglia di copertura formazione. Il calendario H2H richiede rose
complete (`league_rosters_complete`), indipendentemente dallo stato asta.

Il motore regole puro (`fantasy_turns/rules.py` + `@fantappero/contracts` `fantasyTurns`)
è condiviso tra API e UI; le decisioni autoritative restano sul server.

Fuori scope: mosse scoring/risultati. Il lock per-calciatore è in [`fantasy_lineups.md`](./fantasy_lineups.md)
(EP06-03). I moduli, lo schieramento e le tre mosse tattiche (EP06-05) sono nello
stesso documento. I rinvii e le variazioni orario (EP06-07) ricalcolano il cutoff
senza sbloccare lock o mosse già consumate.

## Entità

| Tabella | Vincoli | Note |
| --- | --- | --- |
| `fantasy_rounds` | unique `(league_id, number)` | `kind` weekend/midweek; `status` scheduled/open/locked/skipped |
| `fantasy_round_fixtures` | unique `(round_id, fixture_id)`; unique parziale attiva `(league_id, fixture_id)` | Soft-exclude via `excluded_at`; `observed_kickoff_at` / `lock_latched_at` per rinvii (EP06-07) |
| `league_rules.min_fixtures_per_round` | 10–40, default 25 | Soglia Standard Master §5.1 |

## Regole

| Tema | Comportamento |
| --- | --- |
| Finestra weekend | Ven 00:00 → Mar 00:00 (esclusivo) Europe/Rome |
| Finestra midweek | Mar 00:00 → Ven 00:00 (esclusivo) Europe/Rome |
| Eleggibilità | Campionati della lega + `season_year`, kickoff in finestra, status ≠ `CANC`, non già assegnata |
| Soglia | Se count &lt; min → turno `skipped` con motivo visibile |
| Cutoff | `min(kickoff_at)` delle fixture ancora live; kickoff simultanei → stesso cutoff |
| Rinvio / cambio orario | Cutoff può slittare in avanti solo se l'istante precedente **non** è ancora trascorso. Dopo il cutoff originale, un orario più tardi **non** riapre la finestra. |
| Partita spostata fuori finestra | Una partita agganciata il cui kickoff cade fuori da [`window_start_at`, `window_end_at`) esce dal turno (`excluded_at`, motivo `moved_out`) e **non conta per il cutoff**; il turno non si apre né avvisa per colpa sua, la validità non si ricontrolla e l'admin della lega sceglie cosa fare: vedi `docs/api/moved_fixtures.md`. |
| Lock fixture | Alla prima scadenza dell'orario osservato (o status live/FT) il lock si **aggancia** (`lock_latched_at`). PST/CANC prima di quell'istante restano sbloccati. |
| Mosse già consumate | Il ricalcolo non rimborsa né cancella `tactical_moves` già applicate. |
| Stato effettivo | `open` + `now >= cutoff` → trattato come `locked` |
| Mutazioni | Esclusione/rigenerazione solo in `scheduled` |

## API

| Metodo | Percorso | Permesso |
| --- | --- | --- |
| `GET` | `/leagues/{id}/turni` | `matchday:view` |
| `GET` | `/leagues/{id}/turni/{roundId}` | `matchday:view` (ricalcola cutoff in lettura) |
| `POST` | `/leagues/{id}/turni/sincronizza` | `league:admin` — assicura turni upcoming (idempotente, auto-open) |
| `POST` | `/leagues/{id}/turni/anteprima` | `league:admin` |
| `POST` | `/leagues/{id}/turni` | `league:admin` — genera manuale (scheduled o skipped) |
| `POST` | `/leagues/{id}/turni/{roundId}/apri` | `league:admin` |
| `POST` | `/leagues/{id}/turni/{roundId}/escludi-fixture` | `league:admin` |
| `POST` | `/leagues/{id}/turni/{roundId}/ricalcola-cutoff` | `league:admin` |

Body generazione/anteprima:

```json
{ "kind": "weekend", "anchorDate": "2026-08-15" }
```

## UI

- Web `/turni` — due tab: **Calendario fantallenatori** (H2H confermato + risultati) e
  **Turni europei** (lista/dettaglio, raggruppamento per competizione, sync admin).
- Turno predefinito (apertura di Turni e Formazione, e turno di riferimento di
  `GET /leagues/{id}/formazione/prossimo-blocco`): il primo turno non concluso
  (`matchStatus` ≠ `completed`) in ordine di numero; se sono tutti conclusi,
  l'ultimo. Un turno `skipped` non concluso non prende il posto del turno
  giocabile che viene dopo: vince il primo turno non concluso e non saltato.
  Se dopo il turno saltato sono tutti conclusi, o restano solo turni saltati,
  vale la scelta di prima (il primo non concluso). Stessa regola nel sito/app
  (`resolveDefaultEuropeanTurn`) e nel backend (`resolve_default_turn`).
  Un turno non concluso con la finestra finita da oltre 2 giorni (es. una partita
  `INT`/`SUSP` rimasta ferma) e un turno finito prima della creazione della lega
  non sono mai il turno predefinito (bug pilota 4/12). Una partita sospesa non vale
  come terminata: se la lega non l'ha esclusa il turno resta suo e si ricalcola quando
  la partita viene giocata.
- Etichetta «Giornata» (5/12): ogni turno dell'elenco ha `beforeLeagueCreation` (finito
  prima della creazione della lega: non si mostra nei menù) e `leagueRoundNumber`
  (1 = primo turno disputato dalla lega, poi 2, 3…; `null` prima). Solo etichetta: i
  dati e i link restano sul numero del turno europeo. Sito e app scrivono
  «Giornata 2 · Turno europeo 13» (`leagueTurnName`) e non mostrano i turni precedenti.
- Dettaglio scontro: `/turni/scontro/{slotId}` — confronto formazioni + fantavoti + esito.
- Live polling su tab europei (`useLiveTurnPolling`), tab H2H e dettaglio scontro
  finché il turno collegato è open/locked e non omologato.
- Mobile tab Turni — stessi flussi essenziali europei; calendario H2H in lettura
  (dettaglio scontro: stub/link documentato verso web se non implementato).

## Verifica

```bash
docker compose --env-file infra/local/.env.example build api
docker compose --env-file infra/local/.env.example run --rm api \
  python -m alembic upgrade head

docker compose --env-file infra/local/.env.example --profile test run --rm api \
  sh -lc 'DATABASE_URL="$TEST_DATABASE_URL" python -m pytest tests/unit/fantasy_turns tests/integration/fantasy_turns -ra'
```

## Automazione

| Env | Default | Ruolo |
| --- | --- | --- |
| `FANTASY_TURNS_AUTO_GENERATE_ENABLED` | `true` | Abilita beat + enqueue post-sync fixture |
| `FANTASY_TURNS_AUTO_GENERATE_INTERVAL_SECONDS` | `3600` | Frequenza job |
| `FANTASY_TURNS_HORIZON_DAYS` | `14` | Orizzonte weekend/midweek da materializzare |

Task: `fantasy_turns.ensure_upcoming` — leghe `active`; se non esistono turni o
restano finestre con fixture senza turno esegue il backfill full-season
(`materialize_full_season`), altrimenti l'orizzonte breve; non persiste `skipped`
in attesa di più partite sul percorso breve (riprova al giro successivo);
rispetta `auto_open` del chiamante. Dopo la materializzazione ricalcola cutoff e
lock dei turni già esistenti (rinvii / variazioni orario, EP06-07) senza
sbloccare azioni già consumate. Con `auto_open` apre poi ogni turno `scheduled`
il cui blocco cade entro `FANTASY_TURNS_HORIZON_DAYS`, anche se esisteva già
(per esempio creato dal task iniziale della lega): lo stesso vale per
`POST /leagues/{id}/turni/sincronizza`. Task iniziale post-creazione:
`fantasy_turns.materialize_initial_for_league` (`auto_open=false`).

## Metriche

- `fantasy_turn_generated_total` (`success` / `skipped` / `duplicate_window` / `upgraded`)
- `fantasy_turn_ensure_total`
- `fantasy_turn_opened_total`
- `fantasy_turn_fixture_excluded_total`
- `fantasy_turn_cutoff_recalculated_total`

## Dettaglio partita live (EP13-P04)

`GET /leagues/{league_id}/turni/{round_id}/partite/{fixture_id}` — permesso
`matchday:view`. Espone ciò che il backend ha già normalizzato: risultato,
stato partita, **formazioni ufficiali** (`official_lineups`, con modulo,
titolari e panchina) e **cronologia eventi** (`match_events`). I client non
contattano mai il provider (ADR-0001).

La partita deve appartenere al turno richiesto: senza quel vincolo un id
qualsiasi permetterebbe di leggere fixture fuori dalla lega. Fixture non
collegata al turno ⇒ `fixture_not_found`.

Regole di presentazione, in `fantasy_turns/live_view.py` (modulo puro):

- **Eventi ritrattati esclusi.** Un evento con `is_active = false` o
  `retracted_at` valorizzato sparisce dalla timeline: una correzione tardiva
  non deve lasciare a schermo un gol annullato.
- **Ordinamento** per minuto, poi recupero, poi id (deterministico). Gli
  eventi senza minuto vanno in coda, non al minuto zero.
- **Formazione assente ≠ formazione vuota**: `homeLineup`/`awayLineup` sono
  `null` finché il provider non pubblica la distinta.
- **Nessun valore di comodo**: un punteggio non noto resta `null`, non `0`.

### Stato del feed

`feedState` e `feedStateLabel` compaiono sia sul dettaglio sia su ogni riga
della lista, insieme a `updatedAt`.

| Stato | Quando |
| --- | --- |
| `fresh` | Aggiornato da meno di 2 min, oppure partita non in corso (non deve aggiornarsi) |
| `delayed` | Partita live, ultimo aggiornamento fra 2 e 10 min |
| `stale` | Partita live, ultimo aggiornamento oltre 10 min |
| `degraded` | Aggregato di turno: solo una parte delle partite è in ritardo o ferma |
| `unavailable` | Nessun dato normalizzato |

**È un'inferenza, non un fatto registrato.** Il progetto non traccia l'esito di
ogni sincronizzazione: lo stato è derivato da `Fixture.updated_at` confrontato
con lo stato partita. Serve a dire all'utente quanto fidarsi di ciò che vede,
non a diagnosticare il provider. Registrare gli esiti di sync resta un
miglioramento possibile.

### Polling

Web e mobile riusano il backoff esistente (15s → 120s) e **sospendono** il
polling quando la schermata non è attiva: `AppState` su mobile, `document.hidden`
sul web — quest'ultimo aggiunto da EP13-P04, prima la scheda in secondo piano
continuava a interrogare l'API.

## Rischi residui

- Numerazione turni: dal calendario adattivo (EP13-P03) l'abbinamento H2H↔europeo
  è **esplicito e per finestra temporale**, persistito in
  `league_calendar_round_windows`. Un turno `skipped` non consuma più una giornata
  H2H. Il vecchio criterio `FantasyRound.number == LeagueCalendarSlot.round_number`
  resta solo come fallback per i calendari generati prima. Vedi
  [`leagues.md`](./leagues.md) — «Calendario adattivo sulle finestre europee».
- Timezone lega non ancora modellata: default `Europe/Rome`.
- Leghe non ancora `active` non ricevono turni automatici (serve attivazione o sync manuale).
- Il latch usa lo snapshot `observed_kickoff_at` (impostato in generazione). Un ricalcolo **prima** del fischio adotta il nuovo orario; uno **dopo** aggancia il lock e non riapre la finestra. Tra sync provider e job/`GET` il cutoff persistito può restare stantio per pochi minuti.
