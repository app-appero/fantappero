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

Codice: `backend/src/fantasy_turns/moved_fixtures.py` (rilevamento, scelta, scadenza),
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
7. **Una scelta già fatta non si cambia** (409), nemmeno se la prende il sistema.

## Le tre scelte (`MovedFixturePolicy`)

| Scelta | Stato | Cosa fa |
| --- | --- | --- |
| `exclude_players` («Escludi quei giocatori») | **Disponibile** | Le partite spostate restano fuori dal turno. I calciatori dei club che non hanno più partite nel turno non si possono schierare: in Formazione compaiono disabilitati con la «i» (`unavailableInfo`). Il turno resta com'è (nessun ricontrollo di soglia o copertura). Chi era già in formazione resta. |
| `play_now` («Schiera subito») | **NON ancora disponibile** (`available=false`, «Disponibile a breve.») | Previsto: le partite restano nel turno, i giocatori si schierano ora e si bloccano al loro calcio d'inizio, il resto fino al blocco normale. Non implementato perché cambia troppe regole del turno senza poterle verificare in tempo (vedi sotto). |
| `skip_turn` («Salta il turno») | **NON ancora disponibile** (`available=false`, «Disponibile a breve.») | Previsto: il turno diventa `skipped` e le giornate H2H successive non ancora giocate scalano di una finestra (`league_calendar_round_windows`). Non implementato: tocca il calendario H2H confermato. |

Perché `play_now` e `skip_turn` non ci sono ancora:

- `play_now` apre il turno adesso e lo lascia aperto con le partite di dicembre già in gioco. Il turno risulterebbe
  «iniziato»: la regola di inizio turno (`settle_started_turns`), la formazione automatica al primo blocco e il calcolo
  live (`process_live_fantasy_rounds`) guardano le partite agganciate e potrebbero scattare per tutte le squadre il
  2/12. Va verificato prima di offrirlo. Servono inoltre: blocco per calciatore a turno aperto anche per queste
  partite e l'avviso a chi li ha in rosa.
- `skip_turn` deve riscrivere l'abbinamento giornata ↔ finestra del calendario H2H confermato per le sole giornate non
  giocate, senza toccare le giornate già giocate né la classifica.

Il server rifiuta queste due scelte con **409** e lo stesso testo di `options[].unavailableReason`.

## Percorsi

Come nel patto (`movedFixtures.ts`). Percorsi con segmenti statici dichiarati prima di quelli con parametri.

- `GET /leagues/{leagueId}/partite-spostate` — **admin della lega** (`league:admin`) → `{ cases: MovedFixturesCase[] }`.
  Una riga per turno con partite spostate, dalla più recente. `options[]` ha **sempre le tre scelte**: oggi solo
  `exclude_players` è `available=true`; le altre `available=false` e `unavailableReason = "Disponibile a breve."`.
- `POST /leagues/{leagueId}/partite-spostate/{roundId}/decisione` — **admin della lega**, corpo `{ policy }` →
  `MovedFixturesCase` (stato `decided`, `decidedByName`, `decidedAt`). Errori: **404** `moved_fixtures_case_not_found`
  (nessun caso per quel turno in questa lega), **409** `moved_fixtures_already_decided` («La scelta è già stata fatta e
  non si può cambiare.», anche se nel frattempo ha deciso il sistema), **409** `moved_fixtures_policy_unavailable`
  («Disponibile a breve.»), **422** scelta sconosciuta, **403** per un membro semplice, **401** senza sessione.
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

Registro di controllo (audit di lega): `fantasy_turn_moved_fixtures_detected` (rilevamento, ripristino, ritorno a «in
programma») e `fantasy_turn_moved_fixtures_decided` (scelta, con `autoApplied`).

## Dopo la pubblicazione sul pilota

1. Applicare la migrazione `a9d4c7e2f163` (aggiunge la tabella, la colonna e due valori di enum).
2. Il giro orario (`fantasy_turns.ensure_upcoming`, ogni ora) rileva da solo; per non aspettare, lanciare
   **«Sincronizza turni»** dall'area operatore (`POST /admin/turni/sincronizza`, «Esegui» del job nel pannello): per
   ogni lega con il turno 21 le due partite escono dal turno, il blocco torna a febbraio, il turno aperto senza
   formazioni torna «in programma» e gli admin ricevono l'avviso. Va fatto **prima delle 18:45 del 2/12**: dopo il
   blocco sbagliato il turno risulterebbe già bloccato e non si recupera da solo.
3. Controllare in Amministrazione lega (o con `GET .../partite-spostate`) che il caso sia `pending` e, se serve,
   decidere `exclude_players` a mano.
