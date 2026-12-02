# Partite spostate fuori dal turno (2/12/2026)

Caso reale in produzione (pilota), 2/12/2026: il 10/11 il fornitore ha spostato due partite di Liga dal 5-8 febbraio
2027 al 2/12 (19:00 e 21:30). Erano agganciate (`fantasy_round_fixtures`) al turno 21 (finestra 5-9/2/2027) delle
leghe create prima del 10/11. Il blocco del turno si calcolava dalla prima partita agganciata **anche fuori dalle
date del turno** (`_reconcile_cutoff`, `compute_cutoff`): il turno di febbraio si apriva da solo, avvisava («Turno 21
aperto», promemoria) e il 2/12 alle 18:45 si sarebbe bloccato con la formazione automatica. Le leghe nate dopo il 10/11
non sono toccate: le due partite non sono agganciate al turno di febbraio.

Decisione di prodotto (Rosario): quando succede, **decide l'admin della lega** con **due pulsanti** («Salta il turno» e
«Escludi quei giocatori»). «Schiera subito» (`play_now`) **non si usa per ora** (problema col mercato aperto, decisione
del 3/12): vedi sotto. Il patto dei dati (tipi, percorsi, testi italiani) è in `packages/contracts/src/movedFixtures.ts`:
server, sito e app lo usano tale e quale. Questo documento dice cosa fa il server.

Codice: `backend/src/fantasy_turns/moved_fixtures.py` (rilevamento, scelta, scadenza), `moved_fixtures_skip.py`
(«Salta il turno»: rinomina il turno in «saltato», non sposta niente),
`moved_fixtures_router.py` / `moved_fixtures_schemas.py` (percorsi), `FantasyTurnService._reconcile_cutoff`
(aggancio), `fantasy_lineups/availability.py` (Formazione), `notifications/league_events.py` (avvisi). Tabella nuova
`moved_fixture_cases`, colonna nuova `fantasy_round_fixtures.moved_out_at`, motivo `moved_out`, migrazione
`a9d4c7e2f163`.

## Regole

1. **Partita «spostata fuori finestra».** Una partita agganciata a un turno il cui `kickoff_at` cade fuori da
   [`window_start_at`, `window_end_at`) (prima o dopo). Non lo sono: partite senza data, rinviate o annullate
   (`PST`, `CANC`, `ABD`, `AWD`, `WO`: le gestisce «Escludi partite non disputate»), già iniziate o concluse, già
   bloccate (`lock_latched_at`) o con il calcio d'inizio già passato. Si guardano solo i turni «in programma» o
   «aperti», non omologati e con il blocco non ancora trascorso.
2. **Rilevamento idempotente dentro la riconciliazione del turno** (la funzione che ricalcola il blocco,
   `_reconcile_cutoff`). Gira: nel giro orario «Sincronizza turni» (`fantasy_turns.ensure_upcoming` e il pulsante
   «Sincronizza turni»), quando si legge un turno, quando si legge o si salva una formazione. Nessun job nuovo, nessun
   job al minuto. Rilanciarla non cambia niente (nessun secondo caso, nessun secondo avviso).
3. **Tenuta: la partita esce subito dal turno** (scelta di sicurezza, vale finché nessuno decide e anche dopo
   «Escludi»): `excluded_at` valorizzato, motivo `moved_out`, segno `moved_out_at`. Così, senza altre modifiche:
   - il blocco si ricalcola sulle sole partite **dentro** la finestra (una partita con `moved_out_at` non conta mai
     per il blocco, nemmeno se un giorno fosse rimessa nel turno);
   - il turno non si apre per colpa loro: `_try_auto_open` rifiuta anche qualunque blocco fuori dalle date del turno
     e un turno con partite spostate si apre solo dopo i turni precedenti ancora da giocare (i turni già aperti
     restano);
   - niente avvisi: «Turno aperto», «Blocco formazione in arrivo» (`notify_turns_locking_soon`) e promemoria
     (`reminder_service`) ignorano un blocco fuori dalle date del turno (`cutoff_inside_window`); la formazione
     automatica al primo blocco segue il blocco ricalcolato;
   - **la validità del turno non si ricontrolla**: nessun passaggio a «saltato» per soglia partite
     (`_reevaluate_future_rounds_threshold` conta ancora le partite spostate), nessuna potatura per copertura
     (`_prune_invalid_rounds` salta i turni con un caso), il turno resta com'è anche se non copre più il 75%.
4. **Turno già aperto per il blocco sbagliato.** Se il vecchio blocco veniva da fuori finestra, il nuovo blocco (sulle
   sole partite dentro) è oltre l'orizzonte di apertura e **nessuno ha salvato formazioni**: torna «in programma»
   (`opens_at` e `closes_at` azzerati) e si **ritirano gli avvisi** partiti per quel blocco («Turno aperto» e
   promemoria): senza, il dedup impedirebbe l'avviso giusto quando il turno si aprirà davvero. Se ci sono formazioni
   salvate il turno **resta aperto** (il blocco però si sposta alle partite dentro la finestra).
5. **Un caso per turno di lega** (`moved_fixture_cases`, chiave = id del turno): `pending` finché l'admin sceglie,
   poi `decided`. Scadenza `deadlineAt` = primo calcio d'inizio spostato **meno il margine di blocco della lega**; se
   la partita viene spostata di nuovo la scadenza la segue. Se il fornitore rimette la partita dentro le date del turno
   mentre il caso è ancora `pending`, le partite tornano nel turno e il caso si chiude (nessuna scelta da fare).
6. **Scadenza «pigra».** Se l'admin non decide entro `deadlineAt` il sistema applica `exclude_players`
   (`autoApplied=true`, nessun `decidedBy`). Si valuta a ogni riconciliazione del turno (anche leggendo o salvando una
   formazione), a ogni lettura dei tre percorsi e nel giro orario: non dipende da un job al minuto. Idempotente. Se la
   scadenza è già passata al momento del rilevamento decide subito il sistema, con un solo avviso.
7. **Una scelta già fatta non si cambia** (409), nemmeno se la prende il sistema. **Unica eccezione**: dopo
   la scelta automatica del sistema (`exclude_players`, `autoApplied=true`) l'admin può ancora scegliere
   **«Salta il turno»**, **una sola volta** e solo finché il turno non è iniziato (vedi sotto): la sua scelta
   sostituisce quella del sistema (`autoApplied=false`, `decidedBy` = l'admin). Qualunque altra scelta dopo
   quella automatica è 409 `moved_fixtures_already_decided`, e lo è anche «Salta il turno» a turno iniziato.

## Le scelte (`MovedFixturePolicy`)

`options[]` di ogni caso ha **due scelte**, in quest'ordine:

| Scelta | Stato | Cosa fa |
| --- | --- | --- |
| `skip_turn` («Salta il turno») | **Disponibile** finché il turno non è iniziato | Il turno diventa `skipped` («Turno saltato», motivo «Partite spostate: turno saltato dall'admin»). **Non scala niente**: nessuna giornata si sposta, la numerazione dei turni non cambia, il calendario resta com'è. Vedi «Salta il turno» sotto. |
| `exclude_players` («Escludi quei giocatori») | **Disponibile** | Le partite spostate restano fuori dal turno. I calciatori dei club che non hanno più partite nel turno non si possono schierare: in Formazione compaiono disabilitati con la «i» (`unavailableInfo`). Il turno resta com'è (nessun ricontrollo di soglia o copertura). Chi era già in formazione resta. Vedi «Escludi quei giocatori» sotto. |

**`play_now` («Schiera subito») non si usa** (decisione di Rosario, 3/12/2026: problema col mercato aperto). Il valore
resta nel tipo del patto (`MovedFixturePolicy`, vincolo della tabella `moved_fixture_cases`, schema delle richieste)
per non rompere i client già installati, ma: l'API **non lo elenca** in `options[]`, sito e app **non lo mostrano**
(nessun pulsante e nessun «Disponibile a breve»), e una scelta `play_now` ricevuta dal server è **409**
`moved_fixtures_policy_unavailable` («Questa scelta non è disponibile per questo turno.»), senza cambiare niente.

## «Salta il turno» (`skip_turn`)

Rosario (3/12): il turno **non si gioca**. Si rinomina il turno in «saltato», con il motivo visibile, e basta. Codice:
`backend/src/fantasy_turns/moved_fixtures_skip.py` (`skip_blocker`, `apply_skip`), chiamato da
`MovedFixturesService.decide`. È lo stesso stato `skipped` che ha già un turno sotto soglia partite o sotto il 75%.

### Cosa fa

Tutto in **una sola transazione** (con la scelta, il registro di controllo e gli avvisi; se qualcosa fallisce non cambia nulla):

1. il turno diventa `skipped` con `skip_reason = "Partite spostate: turno saltato dall'admin"`, `cutoff_at = null`,
   `closes_at = null`. In Turni e Formazione si legge «Turno N — Turno saltato» con il motivo e il «?» («Perché un turno
   è saltato?», terzo motivo: la scelta dell'admin). Aperto senza formazioni → `skipped`; con formazioni salvate le
   formazioni **restano** ma non contano mai;
2. **non scala niente**: nessuna giornata del calendario fantallenatori si sposta (né ancorato né storico), la
   numerazione dei turni non cambia (`_renumber_league_rounds` ordina per finestra, il turno saltato tiene la sua
   posizione), nessun'altra riga del calendario viene toccata (scontri, finestre, risultati, impronta delle finestre) e la
   stagione va avanti. **La giornata ospitata dal turno saltato non si gioca**: nessuna sfida, nessun risultato, nessun
   punto per nessuno; le altre giornate non cambiano;
3. le partite spostate restano escluse dal turno saltato; l'avviso «Turno aperto» già partito si ritira;
4. il turno saltato **non torna in programma** da solo quando le partite bastano di nuovo (`_materialize_window` e
   `_reevaluate_future_rounds_threshold` lo lasciano com'è, riconoscendolo dal caso con `policy = skip_turn`);
5. avvisi: «Turno N saltato» a tutti i membri, «scelta fatta» agli altri admin;
6. se la giornata saltata era l'**ultima** ancora da omologare, la stagione si chiude (`try_conclude_league_if_season_complete`).

### Conseguenze di un turno saltato (verificate con test)

- **Notifiche**: nessun «Turno aperto» (il turno non si apre, e quello già partito si ritira), nessun «Scadenza formazione
  in arrivo» / «Blocco formazione in arrivo» (`reminder_service`, `lock_reminder_service`, `notify_turns_locking_soon`
  guardano solo i turni aperti), nemmeno dal giro orario «Sincronizza turni».
- **Formazione**: nessuna formazione automatica al primo blocco (`turn_start.settle_started_turns` esclude i turni
  saltati) e nessuna formazione «a 0 punti» (`fallback_service` gira solo dal calcolo, che rifiuta il turno saltato).
- **Voti e risultati**: nessun voto da calcolare (`live_pipeline`, `round_repair_service` escludono i turni saltati);
  il calcolo manuale («Calcola giornata corrente», `calculate_league_round`) e il calcolo dei risultati
  (`compute_round_results`) rifiutano un turno saltato con l'errore `turn_skipped`: nessun risultato né punto sulla
  giornata che ospita. Nello scontro di quella giornata (`GET .../calendario/scontri/{slotId}`) non compaiono formazioni
  né punteggi, nemmeno quella salvata, e niente «LIVE».
- **«Ricalcola turno»** non lo propone (`round_formula_recalc_service`: «Turno saltato: non ha partite da ricalcolare.»).
- **Calendario e classifica**: la classifica non cambia (conta solo gli scontri con risultato finale). Il calendario
  H2H mostra la giornata ospitata dal turno saltato come «Turno saltato», senza risultati; la «prossima giornata» (menù
  di Turni › Giornate, sito e app) è la prima non conclusa **e non saltata**; il turno predefinito (conto alla
  rovescia, Turni, Formazione) è il primo non concluso **e non saltato** (`resolve_default_turn`, QA del 2/12).
- **Stagione**: una giornata ospitata da un turno saltato non tiene aperta la stagione (`season_conclude`).
- **Mercato**: un turno saltato non è «in corso»: non ferma il mercato (`round_freeze` guarda i turni aperti o chiusi).
- **Scheda admin**: il caso risulta `decided` («Deciso: Salta il turno da <nome>»), senza pulsanti.
- **«Aggiorna calendario»** (operatore): il turno saltato non è più una finestra valida; se la sua giornata non ha
  risultati `realign_round_numbers` la toglie (resta un buco nei numeri, nessun'altra giornata cambia). Il calendario
  generato di nuovo da zero (solo se non ha risultati e non è confermato in una lega attiva) parte dalle sole finestre
  giocabili, come per ogni turno saltato. Fino ad allora la schermata admin del calendario può dire «Anteprima non
  aggiornata» (l'impronta delle finestre non coincide più): è un'indicazione, non un errore.

### Quando NON è disponibile (`available=false`, nessuna scrittura)

Non conta più il calendario (storico o ancorato, giornate giocate, finestre libere a fine stagione): **finché il caso è in
attesa si può sempre scegliere**, tranne se il turno è già iniziato. Motivi, in quest'ordine:

| Motivo (`unavailableReason`) | Quando |
| --- | --- |
| «Il turno è già iniziato: non si può più saltare.» | turno non più `scheduled`/`open`, omologato, blocco trascorso o partita già bloccata (ci sarebbero formazioni e voti veri) |
| «Il turno è già saltato.» | turno già `skipped` |
| «La scelta è già stata fatta e non si può cambiare.» | caso già deciso (tranne dopo la scelta automatica, a turno non iniziato) |

La verifica (`skip_blocker`) non scrive niente nemmeno in memoria, ed è ripetuta sulle righe bloccate al momento della scelta.

## «Escludi quei giocatori» (`exclude_players`): chi è indisponibile

Regola voluta: l'indisponibilità segue il **club reale attuale** del calciatore (`moved_out_athlete_ids` →
`club_by_athlete`: prima il club del listone, poi la rosa reale attiva), non chi lo possiede nel fantacalcio. Un club è
«spostato» se ha una partita spostata fuori dal turno **e nessun'altra partita nel turno** (`moved_out_club_ids`).

- se il calciatore cambia club reale e va in un club che gioca nel turno, **torna disponibile**;
- se va in un altro club con la partita spostata e nessun'altra nel turno, **resta indisponibile**;
- se cambia solo fantallenatore (scambio o mercato), **resta indisponibile**: il club reale non cambia;
- sotto il 75% di copertura il turno **resta valido** (nessuna potatura, nessun «saltato»);
- chi era già in formazione resta, e la formazione si può salvare ancora.

Coperto da `backend/tests/integration/fantasy_lineups/test_moved_fixtures_lineup.py`.

## Percorsi

Come nel patto (`movedFixtures.ts`). Percorsi con segmenti statici dichiarati prima di quelli con parametri.

- `GET /leagues/{leagueId}/partite-spostate` — **admin della lega** (`league:admin`) → `{ cases: MovedFixturesCase[] }`.
  Una riga per turno con partite spostate, dalla più recente. `options[]` ha **le due scelte** (`skip_turn`,
  `exclude_players`; mai `play_now`): `exclude_players` è `available=true`; `skip_turn` è `available=true` finché il turno
  non è iniziato, altrimenti `false` con il motivo («Il turno è già iniziato: non si può più saltare.», «Il turno è già
  saltato.», «La scelta è già stata fatta e non si può cambiare.»). Non scrive nulla.
- `POST /leagues/{leagueId}/partite-spostate/{roundId}/decisione` — **admin della lega**, corpo `{ policy }` →
  `MovedFixturesCase` (stato `decided`, `decidedByName`, `decidedAt`). Errori: **404** `moved_fixtures_case_not_found`
  (nessun caso per quel turno in questa lega), **409** `moved_fixtures_already_decided` («La scelta è già stata fatta e
  non si può cambiare.», anche se nel frattempo ha deciso il sistema; fa eccezione «Salta il turno» dopo la scelta
  automatica, a turno non iniziato), **409** `moved_fixtures_policy_unavailable` (per `skip_turn` il motivo specifico di
  `options[]`; per `play_now` «Questa scelta non è disponibile per questo turno.»), **422** scelta sconosciuta, **403**
  per un membro semplice, **401** senza sessione.
- `GET /leagues/{leagueId}/partite-spostate/stato` — **membri** (`matchday:view`) →
  `{ pendingCount, cases: [{ roundId, roundNumber, status, policy, fixturesCount }] }`. Solo per l'avviso in Formazione
  e Turni: niente nomi, niente scadenze.

Stati: `pending` (Da decidere) e `decided` (Deciso; con `autoApplied=true` «Deciso dal sistema perché nessuno ha
scelto in tempo»).

## Formazione

La risposta di Formazione (`GET .../turni/{roundId}/formazione` e le risposte di salvataggio, bozza, copia) ha due campi
nuovi opzionali (anche in `LineupContext`, `packages/contracts/src/fantasyLineups.ts`):

- `unavailableAthleteIds: string[]` — chi oggi non si può schierare in quel turno (gli stessi con `selectionBlocked`
  in `roster`: nessuna partita, partita rinviata, assente confermato, partita spostata);
- `unavailableReasons: Record<string, "fixture_moved">` — il motivo tipizzato, per id calciatore. Oggi solo
  `fixture_moved`: il club del calciatore ha la partita spostata fuori dalle date del turno.

Per questi calciatori la rosa ha anche `selectionBlocked=true`, `probableHint="unavailable"` e
`probableNote` = «La partita del suo club è stata spostata fuori da questo turno: non conta qui e non si può
schierare.», quindi anche le versioni di app già installate li mostrano disabilitati. Non possono entrare tra i titolari
(`player_unavailable`, 400, con il motivo nel messaggio); chi era già in formazione resta. Valgono sia con il caso
`pending` sia con `exclude_players`.

## Avvisi agli admin

«Admin della lega» = i proprietari (`LeagueMemberRole.OWNER`), come per «La lega è al completo». Categoria
`formazione`, dedup come «Turno aperto» (`moved_fixtures:{roundId}:{userId}`), nessuna voce nuova nelle preferenze.

- `lega.partite_spostate` v1, **«Partite spostate: scegli cosa fare»** — quando nasce il caso, una sola volta per caso e
  admin: «Turno N, partite spostate fuori dalle date del turno: Casa–Ospite, … Scegli entro X ore: se non scegli, i
  giocatori di quelle partite non si potranno schierare.» Link all'Amministrazione lega (`/lega/amministrazione`).
- `lega.partite_spostate_deciso` v1: **«Partite spostate: deciso dal sistema»** a tutti gli admin quando scade la
  scelta; **«Partite spostate: scelta fatta»** agli **altri** admin quando decide un admin.

- `turni.saltato_admin` v1, **«Turno N saltato»** — a **tutti i membri** della lega quando l'admin sceglie «Salta il
  turno» («Per le partite spostate l'admin ha deciso di saltare il turno: non si gioca e non conta per nessuno.»); una
  sola volta per turno e membro (dedup `turn_skipped_by_admin:{roundId}:{userId}`). Categoria `formazione`, link a
  Turni (`/turni`). Gli **altri admin** ricevono anche «Partite spostate: scelta fatta»; se prima aveva deciso il
  sistema, questo avviso ha un dedup suo (`moved_fixtures_decided:{roundId}:{userId}:admin`) e arriva comunque.

Registro di controllo (audit di lega): `fantasy_turn_moved_fixtures_detected` (rilevamento, ripristino, ritorno a «in
programma») e `fantasy_turn_moved_fixtures_decided` (scelta, con `autoApplied`; per «Salta il turno» anche `skipReason`
e `withdrawnNotifications`, e `replacesAutomatic` se sostituisce la scelta del sistema).

## Dopo la pubblicazione sul pilota

1. Applicare la migrazione `a9d4c7e2f163` (aggiunge la tabella, la colonna e due valori di enum).
2. Il giro orario (`fantasy_turns.ensure_upcoming`, ogni ora) rileva da solo; per non aspettare, lanciare
   **«Sincronizza turni»** dall'area operatore (`POST /admin/turni/sincronizza`, «Esegui» del job nel pannello): per
   ogni lega con il turno 21 le due partite escono dal turno, il blocco torna a febbraio, il turno aperto senza
   formazioni torna «in programma» e gli admin ricevono l'avviso. Va fatto **prima delle 18:45 del 2/12**: dopo il
   blocco sbagliato il turno risulterebbe già bloccato e non si recupera da solo.
3. Controllare in Amministrazione lega (o con `GET .../partite-spostate`) che il caso sia `pending` e, se serve,
   decidere `exclude_players` a mano.
