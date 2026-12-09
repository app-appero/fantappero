# Squadre fantasy, rosa, crediti, import CSV, composizione e storico — EP05-01 … EP05-06

| Metadato | Valore |
| --- | --- |
| Card | EP05-01, EP05-02, EP05-03, EP05-04, EP05-05, EP05-06 |
| Modulo | `backend/src/fantasy_teams/` |
| Dipendenze | EP03-05 (lifecycle lega), EP04-04 (listone / athletes) |

## Ruolo

Persiste una **squadra fantasy per partecipante** con slot rosa fissi e **esclusività di lega**.
Il **saldo crediti** è ricostruibile da un **ledger append-only** con causali: nessun aggiornamento
diretto opaco del saldo.

Ogni partecipante con `roster:edit` può **assegnare/liberare** calciatori **sulla propria rosa**,
indicando il **credito di acquisto**. L’admin può farlo su **qualsiasi** squadra e registrare
aggiustamenti crediti manuali, oppure **importare rose da CSV** con anteprima e conferma atomica.

**EP05-05** applica i limiti di composizione **configurabili** da `league_rules`
(Standard MVP: 35 = 3P–11D–11C–10A), la diversità campionati (≥3) e lo stato **Convalidata**.
Rosa incompleta ammessa in asta; obbligatoria completa all’avvio stagione (`auction → active`).

**EP05-06** conserva **intervalli di possesso** append-only e **snapshot immutabili per numero di turno**,
così un risultato storico resta ricostruibile dopo rilasci, mercato o trasferimenti successivi.
Il modulo turni europei (EP06) non è anticipato: lo snapshot usa un `roundNumber` intero.

Fuori scope: mercato/asta/scambi, scoring.
I turni europei vivono in [`fantasy_turns.md`](./fantasy_turns.md) (EP06-01).
La formazione per turno vive in [`fantasy_lineups.md`](./fantasy_lineups.md) (EP06-02).

## Entità

| Tabella | Vincoli | Note |
| --- | --- | --- |
| `fantasy_teams` | 1:1 su `membership_id`; `composition_status` ∈ incomplete/invalid/validated | `validated_at` quando Convalidata |
| `fantasy_roster_slots` | unique `(fantasy_team_id, slot_index)`; unique parziale `(league_id, athlete_id)` dove assegnato; `purchase_credits >= 0` se presente | Stato corrente; slot vuoti alla nascita squadra |
| `credit_accounts` | 1:1 su `fantasy_team_id`; `balance >= 0`; `version` optimistic | Saldo aggiornato solo via ledger |
| `credit_ledger_entries` | unique `(account_id, transaction_id)`; append-only | Causali: `initial_allocation`, `admin_adjustment`, `roster_purchase`, `roster_release_refund` |
| `roster_import_sessions` | status `draft`/`confirmed`; payload anteprima JSONB | Nessuna scrittura rosa/crediti in draft |
| `roster_ownership_intervals` | unique parziale attivo `(league_id, athlete_id)` e `(fantasy_team_id, slot_index)`; `released_at IS NULL OR >= acquired_at` | Append-only; `source` ∈ manual/csv_import/admin |
| `roster_turn_snapshots` | unique `(league_id, round_number)`; `round_number >= 1` | Immutabile dopo creazione; idempotente |
| `roster_turn_snapshot_entries` | unique `(snapshot_id, fantasy_team_id, slot_index)` | Slot pieni al momento dello snapshot |

Alla creazione squadra (o backfill migrazione) viene registrata l'allocazione iniziale pari a
`league_rules.total_credits`. Assegnazione con `purchaseCredits > 0` addebita il ledger;
rilascio rimborsa l’eventuale credito di acquisto e **chiude** l’intervallo di possesso.

## Storico rosa e snapshot (EP05-06)

| Contesto | Comportamento |
| --- | --- |
| Assign / CSV | Apre (o aggiorna prezzo) intervallo; se sostituisce, chiude il precedente nella stessa TX |
| Release | Imposta `released_at` sull’intervallo attivo |
| As-of | Ricostruisce la rosa con `acquired_at <= t AND (released_at IS NULL OR released_at > t)` |
| Snapshot turno | Congela gli slot pieni correnti; sopravvive a release successivi |
| Calendario H2H | Se presente, `roundNumber` non può superare `round_count`; altrimenti solo `>= 1` |

## Composizione rosa (EP05-05 / FR-ROS-02)

Validazione lato server su ruoli effettivi del listone (override lega inclusi):

| Contesto | Regola |
| --- | --- |
| Durante asta (`draft`/`configuring`/`auction`) | Incompleta ammessa; **non** si può superare il tetto per ruolo |
| Avvio stagione (`auction → active`) | Rosa completa: totale e conteggi P–D–C–A esatti + ≥3 campionati rappresentati |
| Assegnazione / CSV | Rifiuta `role_quota_exceeded` e `role_unresolved` |

Lo stato `validated` aggiorna `composition_status` / `validated_at` e produce audit
`fantasy_roster_composition_validated`. La risposta `GET …/rosa` include `composition` con
conteggi, limiti, errori aggregati e stato.

I blocker lifecycle `fantasy_teams_not_configured` / `credits_not_configured` non sono più
placeholder: verificano rose e conti reali.

## API

| Metodo | Percorso | Permesso |
| --- | --- | --- |
| `GET` | `/leagues/{id}/rosa` | `roster:view` — rosa del chiamante (creazione lazy) + composizione |
| `GET` | `/leagues/{id}/squadre` | `roster:view` — elenco squadre (`compositionStatus`) |
| `GET` | `/leagues/{id}/occupazione-rosa` | `roster:view` — mappa atleta→squadra per UI listone |
| `GET` | `/leagues/{id}/squadre/{teamId}/giocatori` | `roster:view` — rosa corrente di una squadra (scambi) |
| `GET` | `/leagues/{id}/crediti` | `roster:view` — saldo + `reconstructedBalance` |
| `GET` | `/leagues/{id}/crediti/movimenti` | `roster:view` — ledger immutabile |
| `GET` | `/leagues/{id}/rosa/storico` | `roster:view` — intervalli possesso (`activeOnly` opzionale) |
| `GET` | `/leagues/{id}/rosa/as-of?at=` | `roster:view` — ricostruzione rosa a timestamp UTC |
| `GET` | `/leagues/{id}/rosa/snapshot-turni` | `roster:view` — elenco snapshot |
| `GET` | `/leagues/{id}/rosa/snapshot-turni/{roundNumber}` | `roster:view` — dettaglio (`teamId` opzionale) |
| `POST` | `/leagues/{id}/amministrazione/rosa/snapshot-turni` | `league:admin` — crea snapshot idempotente (`roundNumber`) |
| `GET` | `/leagues/{id}/amministrazione/squadre/{teamId}/rosa/storico` | `league:admin` |
| `POST` | `/leagues/{id}/amministrazione/crediti/movimenti` | `league:admin` — aggiustamento idempotente (`transactionId`) |
| `POST` | `/leagues/{id}/amministrazione/squadre` | `league:admin` — assicura squadra+slot+conto per ogni iscritto |
| `POST` | `/leagues/{id}/amministrazione/squadre/{teamId}/rosa/random` | `league:admin` — riempie slot vuoti di un fantallenatore IA con calciatori liberi random (1 credito/giocatore di default) |
| `GET` | `/leagues/{id}/amministrazione/squadre/{teamId}` | `league:admin` — dettaglio rosa per inserimento multi-squadra |
| `GET` | `/leagues/{id}/amministrazione/squadre/{teamId}/crediti` | `league:admin` — saldo + ledger di una squadra |
| `PUT` | `/leagues/{id}/amministrazione/squadre/{teamId}/slot/{slotIndex}` | `roster:edit` — assegna calciatore (`athleteId`, `purchaseCredits`); solo propria squadra se non admin |
| `DELETE` | `/leagues/{id}/amministrazione/squadre/{teamId}/slot/{slotIndex}` | `roster:edit` — libera slot (+ rimborso); solo propria squadra se non admin |
| `GET` | `/leagues/{id}/amministrazione/import-csv/modello` | `league:admin` — modello. `?formato=xlsx` (default admin) oppure `csv` |
| `GET` | `/leagues/{id}/amministrazione/rose/excel?teamId=` | `league:admin` — export `.xlsx` di UNA squadra: Calciatore, Crediti |
| `GET` | `/leagues/{id}/amministrazione/rose/excel-tutte` | `league:admin` — export `.xlsx` di TUTTE le squadre: un foglio per allenatore (FR-ROS-EXP-BULK) |
| `POST` | `/leagues/{id}/amministrazione/import-csv/anteprima` | `league:admin` — upload CSV o `.xlsx` di UNA squadra (`teamId` obbligatorio per Excel), anteprima senza write |
| `POST` | `/leagues/{id}/amministrazione/import-csv/anteprima-massiva` | `league:admin` — upload `.xlsx` con un foglio per allenatore, anteprima senza write (FR-ROS-IMP-BULK) |
| `POST` | `/leagues/{id}/amministrazione/import-csv/anteprima-testo` | `league:admin` — stesso flusso con testo JSON (`csvText`) |
| `POST` | `/leagues/{id}/amministrazione/import-csv/{importId}/conferma` | `league:admin` — applica atomico (sia singolo che massivo); idempotente se già confirmed |

### CSV (EP05-04 / FR-ROS-03)

Colonne: `squadra,provider_id,nome,crediti`.

Matching: `provider_id` prioritario; altrimenti il nome del listone, oppure solo il cognome se è
univoco. Il confronto ignora maiuscole, accenti e spazi doppi (`normalize_athlete_name`, anche la
İ e la ı turche: "A. Bayindir" trova "A. Bayındır") e gira sempre su tutto il listone della lega,
così ogni omonimo diventa un candidato ("toni fernandez" con due Toni Fernández → ambiguo).
Ambiguità → status `ambiguous` + candidati con `role` (ruolo nella lega), `clubName` e
`competitionName`, risolvibili in conferma via `resolutions: [{rowNumber, athleteId}]`.
Una riga ambigua è un avviso, non un errore: non entra in `errorCount` ma in `ambiguousCount`;
`canConfirm` resta `false` finché ce n'è una, e la conferma senza scelta risponde
`import_has_ambiguities`. Una conferma rifiutata (`import_has_ambiguities`, `import_has_errors`)
non salva niente, nemmeno le scelte inviate: l'anteprima resta quella del file e la conferma dopo
usa le sue scelte (QA 20-21/11). I nomi con la codifica rovinata (`JovanoviÄ\x87`) o con i
riferimenti dell'HTML (`D. O&apos;Shea`, QA 21/11) si confrontano già riparati: `D. O'Shea` nel
file trova `D. O&apos;Shea` salvato.

Vincoli server (stessi dell’inserimento manuale): esclusività lega, crediti ≥ 0, saldo non negativo,
slot liberi, tetti ruolo P–D–C–A. Diversità campionati e completezza valgono all’avvio stagione.

Conferma: un solo evento audit `fantasy_roster_csv_imported`; nessuna scrittura rosa/crediti in anteprima.

### Excel massivo — un foglio per allenatore (FR-ROS-EXP-BULK / FR-ROS-IMP-BULK)

Export (`/rose/excel-tutte`): un workbook con un foglio per squadra della lega, stesse colonne
`Calciatore`/`Crediti` dell'export singolo. Il **titolo del foglio è il nome pubblico
dell'allenatore** (nickname se impostato, altrimenti nome visualizzato — stessa regola di
`User.display_name`), reso univoco e Excel-safe (niente `\ / ? * [ ] :`, max 31 caratteri;
duplicati disambiguati con ` (2)`, ` (3)`, ...). Lega senza squadre → un foglio segnaposto
`Nessuna squadra` (un workbook non può avere zero fogli).

Import (`/import-csv/anteprima-massiva`): accetta solo `.xlsx`, un foglio per allenatore. Ogni
foglio viene confrontato (case-insensitive) con i nomi foglio calcolati dall'export per le
squadre correnti della lega:

- foglio riconosciuto → le sue righe entrano nell'anteprima con `squadra` impostata al vero
  `team.name` (stessa pipeline di risoluzione/validazione del CSV multi-squadra con colonna
  `squadra`, incluso lo "skip silenzioso" delle righe Excel senza match; le righe ambigue
  restano invece `ambiguous`, da risolvere scegliendo il candidato);
- foglio **non** riconosciuto → ignorato silenziosamente, nessuna riga, nessun errore; il suo
  nome finisce in `skippedSheets` nella risposta di anteprima (utile solo per un eventuale avviso
  informativo in UI, non blocca la conferma);
- se **nessun** foglio combacia, l'anteprima fallisce con `xlsx_bulk_no_match`;
- file non `.xlsx` → `xlsx_required`.

La conferma (`{importId}/conferma`) è l'endpoint esistente, invariato: opera per riga
(`fantasyTeamId` + `slotIndex`) quindi assegna automaticamente più squadre in un'unica chiamata
atomica, sia per l'import singolo che per quello massivo.

## UI

- Web `/rosa` e Mobile tab Rosa: inserimento manuale, crediti, composizione P/D/C/A, «Assicura squadre».
- Sezione **Storico**: intervalli di possesso e snapshot per turno; admin può creare snapshot.
- **Rose Excel (admin):** su web e app, modello, export e import `.xlsx` della squadra selezionata,
  oppure export/import massivo di tutte le rose (un foglio per allenatore, vedi sopra).
  Colonne del file: `Calciatore`, `Crediti`. Niente nome squadra e niente `provider_id`.
  Il nome può essere quello del listone (`L. Martinez`) oppure solo il cognome (`Martinez`).
  Maiuscole, minuscole e accenti non contano. Se non si trova, la riga resta in anteprima come
  ignorata e non scrive nulla. Se il nome corrisponde a più calciatori (decisione 19-20/11),
  l'anteprima mostra i candidati con ruolo, squadra e campionato: si sceglie quello giusto (menu
  a tendina sul web, elenco da toccare nell'app) e «Conferma» si abilita solo quando ogni nome
  ambiguo ha la sua scelta. Il riepilogo conta a parte errori, nomi ambigui e avvisi.
  Il CSV resta accettato dall’anteprima con le colonne `squadra,provider_id,nome,crediti`.

## Metriche e audit

- Metriche: `fantasy_roster_ownership_total{result}`, `fantasy_roster_snapshot_total{result}`.
- Audit: `fantasy_roster_ownership_closed`, `fantasy_roster_turn_snapshot_created`.

## Verifica

```bash
docker compose --env-file infra/local/.env.example run --rm api \
  python -m alembic upgrade head

docker compose --env-file infra/local/.env.example --profile test run --rm api \
  sh -lc 'DATABASE_URL="$TEST_DATABASE_URL" python -m pytest tests/unit/fantasy_teams tests/integration/fantasy_teams -ra'
```

## Scheda calciatore: «Contro chi gioca» (1.7)

`GET /leagues/{id}/calciatori/{athleteId}?roundId={turnoId}` (permesso `roster:view`).

Il parametro `roundId` è facoltativo. Con un turno della lega la risposta ha in più `matchups`,
una voce per ogni partita del turno per il club del calciatore (senza orario):

| Campo | Significato |
| --- | --- |
| `fixtureId` | partita |
| `opponentName` | avversario |
| `homeAway` | `home` (casa) o `away` (trasferta) |
| `status` | `scheduled`, `live`, `finished` |
| `ownGoals`, `opponentGoals` | gol del club e dell'avversario; `null` se non iniziata |
| `minute` | minuto, solo se `live` e già noto |

`matchups` è `[]` se il club non gioca nel turno («Non gioca in questo turno») e `null` senza
`roundId`, con un turno di un'altra lega o se il club del calciatore non è noto. Il campo è solo
aggiunto: i client senza `roundId` ricevono la risposta di prima (`matchups: null`).
