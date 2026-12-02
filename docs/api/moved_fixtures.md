# Partite spostate fuori dal turno (2/12/2026)

Caso reale in produzione (pilota), 2/12/2026: il 10/11 il fornitore ha spostato due partite di Liga dal 5-8 febbraio
2027 al 2/12 (19:00 e 21:30). Erano agganciate (`fantasy_round_fixtures`) al turno 21 (finestra 5-9/2/2027) delle
leghe create prima del 10/11. Il blocco del turno si calcolava dalla prima partita agganciata **anche fuori dalle
date del turno** (`_reconcile_cutoff`, `compute_cutoff`): il turno di febbraio si apriva da solo, avvisava («Turno 21
aperto», promemoria) e il 2/12 alle 18:45 si sarebbe bloccato con la formazione automatica. Le leghe nate dopo il 10/11
non sono toccate: le due partite non sono agganciate al turno di febbraio.

Decisione di prodotto (Rosario): quando succede, **decide l'admin della lega** con tre pulsanti. Il patto dei dati
(tipi, percorsi, testi italiani) è in `packages/contracts/src/movedFixtures.ts`: server, sito e app lo usano tale e
quale. Questo documento dice cosa fa il server.

Codice: `backend/src/fantasy_turns/moved_fixtures.py` (rilevamento, scelta, scadenza), `moved_fixtures_skip.py`
(«Salta il turno»: simulazione a secco e applicazione),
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

## Le tre scelte (`MovedFixturePolicy`)

| Scelta | Stato | Cosa fa |
| --- | --- | --- |
| `exclude_players` («Escludi quei giocatori») | **Disponibile** | Le partite spostate restano fuori dal turno. I calciatori dei club che non hanno più partite nel turno non si possono schierare: in Formazione compaiono disabilitati con la «i» (`unavailableInfo`). Il turno resta com'è (nessun ricontrollo di soglia o copertura). Chi era già in formazione resta. |
| `play_now` («Schiera subito») | **NON ancora disponibile** (`available=false`, «Disponibile a breve.») | Previsto: le partite restano nel turno, i giocatori si schierano ora e si bloccano al loro calcio d'inizio, il resto fino al blocco normale. Non implementato perché cambia troppe regole del turno senza poterle verificare in tempo (vedi sotto). |
| `skip_turn` («Salta il turno») | **Disponibile per lega** (`available` dipende dalla simulazione a secco; se non si può, `available=false` con il motivo specifico) | Il turno diventa `skipped` («Partite spostate: turno saltato dall'admin») e le giornate del calendario fantallenatori ancora da giocare scalano di una finestra. Vedi «Salta il turno» sotto. |

Perché `play_now` non c'è ancora:

- `play_now` apre il turno adesso e lo lascia aperto con le partite di dicembre già in gioco. Il turno risulterebbe
  «iniziato»: la regola di inizio turno (`settle_started_turns`), la formazione automatica al primo blocco e il calcolo
  live (`process_live_fantasy_rounds`) guardano le partite agganciate e potrebbero scattare per tutte le squadre il
  2/12. Va verificato prima di offrirlo. Servono inoltre: blocco per calciatore a turno aperto anche per queste
  partite e l'avviso a chi li ha in rosa.

Il server rifiuta una scelta non disponibile con **409** `moved_fixtures_policy_unavailable` e lo stesso testo di `options[].unavailableReason`.

## «Salta il turno» (`skip_turn`)

Rosario: il turno **non si gioca** e le giornate del calendario fantallenatori successive scalano di una finestra
(«il 21 diventa il 22 di prima»). Codice: `backend/src/fantasy_turns/moved_fixtures_skip.py` (`plan_skip` a secco,
`apply_skip`), chiamato da `MovedFixturesService.decide`.

### Come sono legate giornate e finestre (risposta alla verifica sul codice)

Oggi esistono due tipi di calendario fantallenatori (`leagues/calendar_round_mapping.py`):

| Tipo | Come si riconosce | Abbinamento giornata ↔ turno | Un turno `skipped` (soglia non raggiunta) |
| --- | --- | --- | --- |
| **Storico** (per numero) | nessuna riga in `league_calendar_round_windows` | `FantasyRound.number == LeagueCalendarSlot.round_number` | la giornata con quel numero **non è mai giocabile** (resta senza finestra, **non scala**) |
| **Ancorato** (EP13-P03) | una riga per giornata in `league_calendar_round_windows` (giornata → finestra) | per finestra; il numero della giornata è quello del turno che la ospita (`realign_round_numbers`) | alla generazione i turni `skipped` **non entrano** (`LeagueCalendarService._european_rounds`): la sequenza degli scontri **scala** sulle finestre giocabili (per questo i numeri delle giornate hanno un buco dove c'è un turno saltato). Il motore (`plan_calendar`) dà **una giornata a ogni finestra valida (1:1)**: nessuna finestra in più in fondo alla stagione |

Un turno che diventa `skipped` **dopo** la generazione non fa scalare niente da solo: la soglia non salta i turni già in un
calendario confermato (`_confirmed_calendar_windows`) e, se capitasse comunque, `realign_round_numbers` toglie la giornata
(se senza risultati) lasciando un buco nella rotazione. «Salta il turno» è il percorso che sposta davvero le giornate.

### Cosa fa

Tutto in **una sola transazione** (con la scelta, il registro di controllo e gli avvisi; se qualcosa fallisce non cambia nulla):

1. il turno diventa `skipped` con `skip_reason = "Partite spostate: turno saltato dall'admin"`, `cutoff_at = null` (stesso
   meccanismo del turno sotto soglia: l'interfaccia mostra «Turno saltato» con il «?»). Aperto senza formazioni → `skipped`;
   con formazioni salvate le formazioni **restano** ma non contano mai: il calcolo (`select_live_rounds`, `settle_started_turns`,
   riparazione storico) ignora i turni `skipped`;
2. **calendari ancorati**: le giornate H2H non ancora giocate abbinate a quella finestra e alle successive scalano di
   **una finestra giocabile**, a catena (la giornata del turno saltato passa alla finestra giocabile seguente, quella
   seguente alla successiva…). Si aggiornano finestra, tipo di finestra e numero della giornata (= numero del turno che la
   ospita, come fa `realign_round_numbers`) di abbinamenti e scontri; **gli scontri tengono lo stesso id** e la loro posizione
   nel ciclo. Il risultato è identico a quello che «Genera calendario» darebbe oggi (il turno saltato non è più una finestra
   valida), `is_stale` resta falso e «Aggiorna calendario» (`realign_round_numbers`, `extend_to_european_turns`) non cambia nulla.
   Le giornate giocate/omologate, le formazioni, i risultati e la classifica non cambiano mai; i turni **mantengono il loro numero**;
3. le partite spostate restano escluse dal turno saltato; nessun avviso «Turno aperto» (e ritirato quello già partito);
4. il turno saltato **non torna in programma** da solo quando le partite bastano di nuovo (`_materialize_window` e
   `_reevaluate_future_rounds_threshold` lo lasciano com'è, riconoscendolo dal caso con `policy = skip_turn`);
5. avvisi: «Turno N saltato: le giornate successive scalano di una» ai membri, «scelta fatta» agli altri admin.

### Quando NON è disponibile (`available=false`, nessuna scrittura)

La disponibilità si calcola con una **simulazione a secco** (`plan_skip`, nessuna scrittura nemmeno in memoria) a ogni lettura
dei casi e di nuovo, sulle righe bloccate, nel momento della scelta. Motivi, in quest'ordine:

| Motivo (`unavailableReason`) | Quando |
| --- | --- |
| «Il turno è già iniziato: non si può più saltare.» | turno non più `scheduled`/`open`, omologato, blocco trascorso o partita già bloccata |
| «Il turno è già saltato.» | turno già `skipped` |
| «Calendario non modificabile per questa lega.» | calendario **storico** (per numero); finestre delle giornate non consecutive fra i turni giocabili; una giornata da spostare con risultati (`result_computed_at`, `result_final`, esito) o ospitata da un turno iniziato/omologato/già saltato; giornate senza finestra; qualunque caso in cui non si può garantire che nulla di giocato cambi |
| «Non ci sono abbastanza finestre giocabili fino a fine stagione.» | l'ultima giornata, spostata di una, non troverebbe una finestra giocabile |
| «La scelta è già stata fatta e non si può cambiare.» | caso già deciso (tranne dopo la scelta automatica, a turno non iniziato) |

Senza calendario fantallenatori (lega ancora senza calendario) o con un turno che non ospita giornate la scelta è disponibile e
non sposta niente. **Conseguenza da sapere**: poiché il calendario ancorato dà una giornata a **ogni** finestra valida fino a
fine stagione, finché non esistono finestre giocabili in più in fondo l'ultima giornata non trova posto e la scelta resta non
disponibile («Non ci sono abbastanza finestre…»): è voluto (nessuna giornata viene cancellata o spostata fuori stagione).

## Percorsi

Come nel patto (`movedFixtures.ts`). Percorsi con segmenti statici dichiarati prima di quelli con parametri.

- `GET /leagues/{leagueId}/partite-spostate` — **admin della lega** (`league:admin`) → `{ cases: MovedFixturesCase[] }`.
  Una riga per turno con partite spostate, dalla più recente. `options[]` ha **sempre le tre scelte**:
  `exclude_players` è `available=true`; `play_now` è `available=false` con `unavailableReason = "Disponibile a breve."`;
  `skip_turn` dipende dalla lega (simulazione a secco, **non scrive nulla**): `available=true`, oppure `false` con il
  motivo («Non ci sono abbastanza finestre giocabili fino a fine stagione.», «Calendario non modificabile per questa
  lega.», «Il turno è già iniziato: non si può più saltare.», «La scelta è già stata fatta e non si può cambiare.»).
- `POST /leagues/{leagueId}/partite-spostate/{roundId}/decisione` — **admin della lega**, corpo `{ policy }` →
  `MovedFixturesCase` (stato `decided`, `decidedByName`, `decidedAt`). Errori: **404** `moved_fixtures_case_not_found`
  (nessun caso per quel turno in questa lega), **409** `moved_fixtures_already_decided` («La scelta è già stata fatta e
  non si può cambiare.», anche se nel frattempo ha deciso il sistema; fa eccezione «Salta il turno» dopo la scelta
  automatica, a turno non iniziato), **409** `moved_fixtures_policy_unavailable` («Disponibile a breve.» per
  `play_now`; per `skip_turn` il motivo specifico di `options[]`), **422** scelta sconosciuta, **403** per un membro
  semplice, **401** senza sessione.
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

- `turni.saltato_admin` v1, **«Turno N saltato: le giornate successive scalano di una»** — a **tutti i membri** della
  lega quando l'admin sceglie «Salta il turno»; una sola volta per turno e membro (dedup
  `turn_skipped_by_admin:{roundId}:{userId}`). Categoria `formazione`, link a Turni (`/turni`). Se il turno non
  ospitava giornate (lega senza calendario) il titolo è solo «Turno N saltato». Gli **altri admin** ricevono anche
  «Partite spostate: scelta fatta»; se prima aveva deciso il sistema, questo avviso ha un dedup suo
  (`moved_fixtures_decided:{roundId}:{userId}:admin`) e arriva comunque.

Registro di controllo (audit di lega): `fantasy_turn_moved_fixtures_detected` (rilevamento, ripristino, ritorno a «in
programma») e `fantasy_turn_moved_fixtures_decided` (scelta, con `autoApplied`; per «Salta il turno» anche `calendarShifted`, `shiftedRounds` = `[{fromRound, toRound, windowStartAt, windowEndAt}]`, `skipReason`, `replacesAutomatic` se sostituisce la scelta del sistema).

## Dopo la pubblicazione sul pilota

1. Applicare la migrazione `a9d4c7e2f163` (aggiunge la tabella, la colonna e due valori di enum).
2. Il giro orario (`fantasy_turns.ensure_upcoming`, ogni ora) rileva da solo; per non aspettare, lanciare
   **«Sincronizza turni»** dall'area operatore (`POST /admin/turni/sincronizza`, «Esegui» del job nel pannello): per
   ogni lega con il turno 21 le due partite escono dal turno, il blocco torna a febbraio, il turno aperto senza
   formazioni torna «in programma» e gli admin ricevono l'avviso. Va fatto **prima delle 18:45 del 2/12**: dopo il
   blocco sbagliato il turno risulterebbe già bloccato e non si recupera da solo.
3. Controllare in Amministrazione lega (o con `GET .../partite-spostate`) che il caso sia `pending` e, se serve,
   decidere `exclude_players` a mano.
