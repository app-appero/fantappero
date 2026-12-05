# Voto statistico e fantavoto versionati — EP07-01 / EP07-02 / EP07-03

| Metadato | Valore |
| --- | --- |
| Card | EP07-01, EP07-02, EP07-03 |
| Modulo | `backend/src/fantasy_ratings/` |
| Dipendenze | EP00-05 (spike Rating Beta), EP04-05 (fixture/stats/eventi), EP06 (turni — contesto matchday) |
| Spike di riferimento | `experiments/rating_beta/` (`beta-v0.1`) |
| Requisiti | FR-SCO-01 (voto statistico), FR-SCO-02 (bonus/malus e fantavoto) |

## Ruolo

Persiste il **voto statistico FantApperò** per calciatore-partita con formula
**versionata**, **input** e **componenti** spiegabili (`fantasy_ratings/formula.py`):
base **6**, clamp **3–10**, pesi per ruolo P/D/C/A, gol/assist **esclusi** dal voto
statistico (contano solo nel bonus/malus, EP07-03).

La **soglia minuti** (EP07-02, `fantasy_ratings/eligibility.py`) è configurabile
per lega 1–30 (default 15, `league_rules.minutes_threshold`): sotto soglia il
calciatore resta senza voto salvo evento rilevante (gol, assist, rigore
sbagliato, autogol, espulsione) o portiere titolare.

Il **bonus/malus** (EP07-03, `fantasy_ratings/bonus.py`) applica gli eventi
ufficiali (FR-SCO-02) al voto statistico producendo il **fantavoto**.

Fuori scope: sostituzioni e formazione effettiva (EP07-04), punteggio squadra
e scontro diretto (EP07-05).

## Formula voto statistico `beta-v0.1`

| Parametro | Valore |
| --- | --- |
| `base` | 6.0 |
| `clamp` | 3.0 – 10.0 |
| `display_step` | 0.5 (solo se eleggibile) |
| Soglia minuti standard | 15, configurabile 1–30 per lega (`league_rules.minutes_threshold`) |
| Gol/assist in stats | mai componenti del voto statistico |

Ogni voto persistito contiene:

- `formula_json` — snapshot completo della versione usata;
- `input_json` — minuti, posizione, stats, flag evento rilevante, `stats_hash`;
- `components_json` — contributi per componente (`id`, `path`, `coeff`, `contribution`, …).

Il voto è ricostruibile come `clamp(base + Σ contributioni)`.

## Simulazione di una formula più severa (1/12/2026, sola lettura)

Dopo le proteste sui voti troppo alti («Isco 7,5 con ammonizione e squadra che perde») c'è un confronto
che **non cambia nessun voto**: `GET /fantasy-ratings/simulation` (solo operatore, `GLOBAL_OPERATE`;
parametri `q` = nome del calciatore e `minMatches` = partite minime per la tabella dei calciatori,
default 3). Rifà in memoria i voti globali già salvati con `beta-v0.1` (partite finite) e li confronta
con tre varianti cumulative; codice in `fantasy_ratings/simulation.py` (logica pura) e
`simulation_service.py` (caricamento dal database).

| Variante | Cosa cambia rispetto a oggi |
| --- | --- |
| `a` | La precisione dei passaggi (oggi fino a +0,8/+0,9 a chi passa bene, senza volume) si confronta con la mediana osservata del ruolo (difensori e centrocampisti), media = 0, con almeno 20 passaggi; ±0,5 al massimo |
| `b` | `a` + risultato della squadra: ±0,25 con 1 gol di scarto, ±0,5 con 2 o più (almeno 30 minuti); portiere e difensori −0,25 in più se la squadra subisce 3 o più gol |
| `c` | `b` + malus di gioco (dribbling subiti −0,06 ciascuno fino a −0,5; duelli persi −0,03 fino a −0,6; rigore causato −0,5) e le statistiche positive sommate non superano +2,0 |

La risposta contiene: distribuzioni per variante (media, mediana, quota di voti ≥ 7, ≥ 7,5, ≥ 8 e ≤ 5,5,
istogramma, per ruolo), il confronto con il voto del fornitore, la tabella per calciatore, le variazioni
più grandi per singola partita e, con `q`, tutte le partite del calciatore con le 4 versioni del voto e
dei fantavoti e la scomposizione. Il voto resta arrotondato a mezzo punto, il fantavoto è voto + bonus e
malus già salvati. La squadra del calciatore viene dalle sue statistiche di partita
(`player_match_stats.club_id`): il riepilogo salvato col voto non ha `team_provider_id`.

Prima misura sulle 20 partite vere del corpus offline (523 voti): oggi media 6,94, il 68% dei voti è ≥ 7
e nessuno ≤ 5,5; variante C: media 6,29, ≥ 7 20%, ≤ 5,5 16%. La variante C è diventata la formula
`beta-v0.2` (sezione sotto), che si applica turno per turno con «Ricalcola turno» e si può togliere.

## Registro delle formule e `beta-v0.2` (1.6, 1/12/2026)

Le formule note sono nel registro di `fantasy_ratings/config.py` (`FORMULA_REGISTRY`, `FORMULA_CONFIGS`); nessuna si
cancella. `GET /admin/formule` (permesso `global:operate`) le elenca con `version`, `label`, `description`,
`introducedOn` e `isDefault`.

| Versione | Nome | Creata il | Predefinita |
| --- | --- | --- | --- |
| `beta-v0.1` | Formula attuale | 12/11/2026 | **sì**: è quella dei turni nuovi |
| `beta-v0.2` | Nuova formula (variante C) | 01/12/2026 | no: si applica solo con «Ricalcola turno» |

`default_formula_config()` resta `beta-v0.1`. `beta-v0.2` ha gli stessi pesi per ruolo di `beta-v0.1` più le regole
della variante C, che stanno in funzioni pure condivise con la simulazione (`fantasy_ratings/variant_rules.py`):
`stricter_formula.py` le applica ai componenti del motore (`formula.compute_rating`), la simulazione le richiama con i
perni osservati, quindi i due non possono divergere.

| Regola di `beta-v0.2` | Valore |
| --- | --- |
| Precisione dei passaggi (D e C) | `2,0 × (precisione − perno)`, tetto ±0,5, solo con almeno 20 passaggi; sostituisce `pass_accuracy` di oggi |
| **Perno** | **fisso 0,82** per D e C, nella configurazione (`stricter_rules.pass_accuracy_pivots`), non calcolato dai dati |
| Risultato della squadra | ±0,25 con 1 gol di scarto, ±0,5 con 2 o più, almeno 30 minuti; P/D −0,25 in più con 3+ gol subiti. Solo a partita finita con risultato noto |
| Malus di gioco | dribbling subiti −0,06 (max 0,5, D/C), duelli persi −0,03 (max 0,6, D/C/A), rigore causato −0,5 (max 1,0) |
| Tetto | le statistiche positive sommate non superano +2,0 (si riducono in proporzione) |

Il voto salvato con `beta-v0.2` ha `formula_version = "beta-v0.2"`, lo snapshot `formula_json` con `stricter_rules`
e i componenti `pass_accuracy_vs_median`, `dribbled_past`, `duels_lost`, `penalty_committed`, `team_result`; resta
ricostruibile come `clamp(base + Σ contributi)`. Il motore calcola le due versioni **una accanto all'altra**: la
chiave unica di `player_match_ratings` include `formula_version`, quindi scrivere `beta-v0.2` non tocca i voti di
`beta-v0.1` (e viceversa). Test «d'oro»: stessi voti di `simulate(row, "c", pivots)` con gli stessi perni.

**Quale formula vale per un turno**: `fantasy_ratings.round_formula.formula_version_for_round(session, turno)` — turno
omologato → la sua `homologation_formula_version`, altrimenti la predefinita. Da lì passano la somma dei punti degli
scontri (`leagues.scoring_service`), i punteggi del turno (`fantasy_ratings.round_scores`), le formazioni effettive
(`fantasy_lineups.substitution_service`) e l'omologazione. Anche la scheda calciatore legge il voto di ogni partita con
la formula del turno di quella lega che la contiene (`formula_versions_for_fixtures`, nello stesso modulo). Restano sulla
formula predefinita le letture globali senza lega: listone, storico della carriera, valore di mercato, le formazioni IA,
le statistiche della stagione (`current_season`), la funzione di contesto dell'assistente
(`ai_assistant.feature_store`) e l'impronta dei dati del valore di mercato. Dal 5/12/2026 la formula scelta dalla lega si legge in quella funzione (sezione sotto). Come si applica a un turno e come si torna indietro: [`round_recalc.md`](./round_recalc.md).

## Varianti del calcolo voti scelte dalla lega (5/12/2026)

Ogni lega ha una **variante del calcolo voti** (`leagues.rating_variant_code`). Le varianti stanno nella tabella
`rating_variants` (non nel codice): `code`, `name`, `summary` (una riga), `description` (spiegazione in italiano
semplice), `details` (elenco «cosa cambia»), `sort_order`, `is_active` e `formula_version`, la chiave che seleziona la
regola di calcolo nel codice (`FORMULA_CONFIGS`). **Aggiungere una variante = una riga in tabella**; una variante con la
stessa regola di un'altra punta alla stessa `formula_version`. Oggi sono due (migrazione `b3e5a7c9d142`):

| Codice | Nome | Formula | Ordine |
| --- | --- | --- | --- |
| `variante_c` | Variante C (più severa) | `beta-v0.2` | 10 (proposta di partenza) |
| `formula_attuale` | Formula classica | `beta-v0.1` | 20 |

**Leghe esistenti**: la migrazione le imposta TUTTE su `variante_c`. Le leghe nuove nascono con la variante scelta alla
creazione, o con `variante_c` se il campo manca.

Percorsi (contratto in `packages/contracts/src/ratingVariants.ts`):

- `GET /leagues/rating-variants` (utente con `league:view`): le varianti **attive** con i testi, più `defaultCode`.
- `POST /leagues` accetta `ratingVariantCode` (facoltativo; 400 `rating_variant_invalid` se non esiste o non è attiva).
- `GET /leagues/{id}` e `GET /leagues/{id}/amministrazione` rispondono con `ratingVariant` (la scelta attuale, con i dettagli).
- `PUT /leagues/{id}/amministrazione/variante-voti` `{ratingVariantCode, recalcMode}` (amministratore di lega) →
  `{ratingVariant, recalcMode, roundsToRecalc, jobId, message}`.
  - `recalcMode = "from_next"`: cambia solo la variante. Vale dai turni non ancora conclusi: la formula di un turno
    **omologato** resta quella con cui è stato omologato (`formula_version_for_round`); gli altri turni (da giocare, in
    corso, provvisori) usano la formula della variante della lega, e anche i voti nuovi (`compute_fixture_ratings` con
    `league_id` senza formula esplicita).
  - `recalcMode = "all"`: cambia la variante e mette in coda il **ricalcolo di tutti i turni già finiti** della lega che
    non hanno già la formula di arrivo, con lo stesso meccanismo di «Ricalcola turno» (`recalc_rounds_formula_task`,
    stesso blocco «un solo ricalcolo alla volta», stesse regole: voti già salvati riusati, nessuna notifica, registro
    `round_formula_recalcs` con il motivo «Cambio della variante di calcolo voti…»). `jobId` è il lavoro in coda
    (`roundsToRecalc` = turni messi in coda; 0 e `jobId` nullo se non c'è nulla da rifare). Se un altro ricalcolo è in
    corso: 409 `round_recalc_already_running` e la variante **non** cambia; 503 `round_recalc_lock_unavailable`; 502
    `round_recalc_dispatch_failed` (la variante torna com'era). Errori di validazione: 400 `rating_variant_invalid`.
  - Il cambio è scritto nell'audit della lega (`league_rating_variant_changed`, con variante di partenza e di arrivo,
    modalità e turni).

Restano sulla formula predefinita (`beta-v0.1`) le letture globali senza lega (listone, storico, valori di mercato,
statistiche della stagione, formazioni IA), come prima.

## Bonus e malus `bonus-beta-v0.1` (FR-SCO-02)

| Evento | Valore | Ruolo |
| --- | --- | --- |
| Gol | +3 | tutti |
| Assist | +1 | tutti |
| Ammonizione | −0,5 | tutti |
| Espulsione | −1 | tutti |
| Autogol | −2 | tutti |
| Rigore sbagliato | −3 | tutti |
| Rigore parato | +3 | solo P |
| Gol subito | −1 per gol | solo P |
| Porta inviolata | +1 | solo P (0 gol subiti) |

Regole:

- ogni componente legge un campo statistico aggregato già deduplicato dal
  provider (o un conteggio di `match_event` attivi con `provider_event_key`
  univoco per l'autogol): nessun evento è contato due volte;
- un rigore segnato è già incluso in `goals.total` (bonus gol), non riceve un
  bonus "rigore segnato" separato, per non duplicare l'evento;
- **decisione aperta** (FR-SCO-02, da chiudere nel regolamento esecutivo):
  doppia ammonizione/espulsione nello stesso episodio. Default Beta
  `red_supersedes_yellow` — si applica solo il malus espulsione;
- il bonus/malus si applica solo se il voto statistico è eleggibile (EP07-02);
  un calciatore senza voto non riceve bonus/malus.

Ogni voto persistito contiene inoltre:

- `bonus_malus_json` — componenti bonus/malus (`id`, `count`, `unit_value`, `contribution`);
- `bonus_malus_total` — somma dei componenti;
- `fantasy_score` — `display + bonus_malus_total` (fantavoto), `null` se non eleggibile;
- `bonus_config_version` — versione della configurazione bonus/malus usata.

## Entità

| Tabella | Vincoli | Note |
| --- | --- | --- |
| `player_match_ratings` | unique `(fixture_id, athlete_provider_id, formula_version)` | Upsert idempotente per hash stats; colonne bonus/malus aggiunte in EP07-03; le righe di `beta-v0.1` e `beta-v0.2` convivono |
| `round_formula_recalcs` | — | Registro di «Ricalcola turno» (1.6): una riga per turno di lega, vedi [`round_recalc.md`](./round_recalc.md) |

## API (permesso `global:operate`)

| Metodo | Path | Descrizione |
| --- | --- | --- |
| `POST` | `/fantasy-ratings/compute` | Calcola e persiste i voti di una fixture |
| `GET` | `/fantasy-ratings/fixtures/{fixtureId}` | Elenco voti con formula, input e componenti |
| `GET` | `/admin/formule` | Registro delle formule (`beta-v0.1`, `beta-v0.2`) |

Body compute (uno dei due campi):

```json
{ "fixtureProviderId": 1035055 }
```

Risposta:

```json
{
  "fixtureId": "…",
  "fixtureProviderId": 1035055,
  "formulaVersion": "beta-v0.1",
  "created": 22,
  "updated": 0,
  "unchanged": 0,
  "removed": 0,
  "votes": 22
}
```

## Job asincrono

Task Celery: `fantasy_ratings.compute_fixture`

Argomenti opzionali: `fixture_id` (UUID string) oppure `fixture_provider_id` (int).

## Metriche

| Nome | Label | Significato |
| --- | --- | --- |
| `fantasy_ratings_compute_runs_total` | `version`, `result` | Esecuzioni compute |
| `fantasy_ratings_compute_votes_total` | `result` | created/updated/unchanged/removed |
| `fantasy_ratings_compute_duration_seconds` | `version` | Durata compute |

## Verifica

```bash
docker compose --env-file infra/local/.env.example --profile test up -d postgres-test

docker compose --env-file infra/local/.env.example run --rm api sh -lc \
  'DATABASE_URL="$TEST_DATABASE_URL" python -m pytest tests/unit/fantasy_ratings tests/integration/fantasy_ratings -ra'

docker compose --env-file infra/local/.env.example run --rm api sh -lc \
  'DATABASE_URL="$TEST_DATABASE_URL" python -m pytest tests/integration/database/test_migrations.py -ra'
```

Golden test: stesso sottoinsieme del corpus EP00-02 (`1035055`) dello spike
`experiments/rating_beta/tests/test_golden.py`, esteso in EP07-03 con casi
bonus/malus reali (rigore parato/sbagliato, autogol, doppia ammonizione ed
espulsione) sulla stessa fixture.

## Relazioni

- Spike offline: [`experiments/rating_beta/README.md`](../../experiments/rating_beta/README.md)
- Fixture sync: [`../operations/sports_fixtures_sync.md`](../operations/sports_fixtures_sync.md)
- Turni europei: [`fantasy_turns.md`](./fantasy_turns.md)
- Omologazione: se la fixture appartiene a un turno già omologato in
  qualunque lega, il ricalcolo è bloccato — vedi
  [`fantasy_turns_homologation.md`](./fantasy_turns_homologation.md)
