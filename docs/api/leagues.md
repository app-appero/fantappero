# Leghe (EP03-01, EP03-02, EP03-03, EP03-04, EP03-05)

Endpoint sotto `/leagues` per la configurazione iniziale di leghe private.

## Creazione lega

`POST /leagues` — richiede autenticazione e permesso `league:view`.

### Request

```json
{
  "name": "Lega degli amici",
  "seasonYear": 2026,
  "competitionIds": [
    "uuid-premier-league",
    "uuid-serie-a",
    "uuid-bundesliga"
  ]
}
```

### Regole

| Campo | Regola |
| --- | --- |
| `name` | Obbligatorio, trim, max 120 caratteri |
| `seasonYear` | Intero tra 2020 e anno corrente + 1 |
| `competitionIds` | Almeno 3 UUID distinti, tutti presenti nel catalogo MVP |

### Effetti atomici

1. Inserimento lega con `state = configuring` (setup immediato, senza bozza manuale)
2. Membership del creatore con ruolo `owner` (API: `league_admin`)
3. Associazione campionati su `league_competitions`
4. Evento audit `league_created` in `league_audit_events`

### Response `201`

Restituisce `LeagueDetail` con `state: configuring`, `viewerRole: league_admin` e l'elenco campionati selezionati.

### Errori

| HTTP | `code` | Caso |
| --- | --- | --- |
| 400 | `invalid_league_name` | Nome vuoto o troppo lungo |
| 400 | `invalid_season_year` | Stagione fuori range |
| 400 | `insufficient_competitions` | Meno di 3 campionati |
| 400 | `duplicate_competitions` | ID duplicati |
| 400 | `invalid_competition_ids` | ID inesistenti |
| 401 | `invalid_credentials` | Token assente o non valido |
| 422 | — | Payload Pydantic non valido |

## Catalogo campionati

`GET /leagues/competitions` — richiede `league:view`.

Restituisce i 5 campionati MVP seedati dalla migrazione `e0f6a3b4c507` (Premier League, La Liga, Serie A, Bundesliga, Ligue 1).

## Regolamento lega (amministrazione)

`GET /leagues/{league_id}/amministrazione` — richiede `league:admin` nel contesto della lega.

Response include il regolamento corrente:

```json
{
  "leagueId": "uuid-league",
  "message": "Configura il regolamento della lega prima dell'avvio.",
  "rules": {
    "presetName": "standard",
    "participantCount": 8,
    "participantMin": 4,
    "participantMax": 10,
    "roster": {
      "rosterSize": 35,
      "goalkeepers": 3,
      "defenders": 11,
      "midfielders": 11,
      "forwards": 10
    },
    "totalCredits": 1000,
    "minFixturesPerRound": 25,
    "options": {
      "allowTrades": true,
      "allowManualInvites": true
    }
  }
}
```

`PUT /leagues/{league_id}/amministrazione/regolamento` — richiede `league:admin`.

### Request

```json
{
  "presetName": "standard",
  "participantCount": 10,
  "roster": {
    "rosterSize": 35,
    "goalkeepers": 3,
    "defenders": 11,
    "midfielders": 11,
    "forwards": 10
  },
  "totalCredits": 1200,
  "minFixturesPerRound": 25,
  "options": {
    "allowTrades": true,
    "allowManualInvites": true
  }
}
```

### Regole server-side

| Campo | Regola |
| --- | --- |
| `presetName` | Solo `standard` |
| `participantCount` | Intero 4–10 |
| `roster` | Sempre 35 con distribuzione 3P–11D–11C–10A |
| `totalCredits` | Intero > 0 |
| `minFixturesPerRound` | Intero 10–40 (default 25); soglia turni europei EP06-01 |

### Effetti atomici

1. Update su `league_rules` (vincoli DB + validazioni applicative)
2. Evento audit `league_rules_updated` su `league_audit_events` se ci sono modifiche
3. Nessun evento aggiuntivo per richieste idempotenti (stesso payload)

### Errori

| HTTP | `code` | Caso |
| --- | --- | --- |
| 400 | `invalid_rules_preset` | Preset diverso da Standard |
| 400 | `invalid_participant_count` | Partecipanti fuori range 4–10 |
| 400 | `invalid_roster_size` / `invalid_roster_distribution` | Rosa non conforme a 35 / 3P–11D–11C–10A |
| 400 | `invalid_total_credits` | Crediti <= 0 |
| 400 | `invalid_min_fixtures_per_round` | Soglia partite fuori range 10–40 |
| 400 | `league_not_draft` | Lega non in bozza |
| 403 | `forbidden` | Utente non admin nella lega |
| 404 | `league_not_found` | Lega non esistente |

## Inviti e ingresso

Gli inviti sono multi-uso: restano validi fino alla scadenza, alla revoca esplicita o al
raggiungimento di `participantCount`. Token e codice vengono restituiti in chiaro solo
alla creazione; nel database sono conservati esclusivamente gli hash SHA-256.

### Gestione amministrativa

- `POST /leagues/{league_id}/amministrazione/inviti` richiede `league:admin` e accetta
  `{"expiresInDays": 7}`. Il valore ammesso è 1–30 giorni. La risposta `201` contiene
  `token`, `code` e `inviteUrl`.
- `GET /leagues/{league_id}/amministrazione/inviti` richiede `league:admin` e restituisce
  solo metadati e stato (`active`, `expired`, `revoked`), mai i segreti.
- `DELETE /leagues/{league_id}/amministrazione/inviti/{invite_id}` richiede
  `league:admin`. La revoca ripetuta è idempotente.

La generazione è consentita solo per una lega in bozza con `allowManualInvites=true`.
Disabilitare in seguito l'opzione impedisce nuovi inviti, ma non revoca quelli già emessi.

### Accettazione

`POST /leagues/inviti/accetta` richiede autenticazione e permesso base `league:view`.
Il body deve contenere esattamente uno tra `{"token": "..."}` e
`{"code": "ABCDE-FGHIJ"}`.

Il server:

1. verifica hash, scadenza e revoca;
2. acquisisce un lock sulla lega;
3. ricontrolla stato e capienza;
4. inserisce membership `member` ed evento audit `league_member_joined` nella stessa
   transazione.

Un secondo tentativo dello stesso utente è idempotente e restituisce
`alreadyMember: true`. Il lock sulla lega serializza gli ingressi concorrenti, mentre il
vincolo univoco `(league_id, user_id)` rimane la garanzia DB contro i duplicati.

Errori di dominio: `invalid_invite`, `invite_expired`, `invite_revoked`, `league_full`,
`league_not_draft`, `manual_invites_disabled`, `invite_not_found`.

Gli inviti nominativi in attesa (non scaduti e senza risposta) tengono un posto: chi entra con
link o codice non lo prende, chi ha l'invito sì. Il conto è `pending_named_invite_count` in
`leagues/capacity.py`, lo stesso dei nuovi inviti nominativi. `league_full` ha due messaggi
(Rosario, 20/11): «La lega ha raggiunto il numero massimo di partecipanti.» quando i posti sono
tutti degli iscritti, «La lega è al completo: i posti rimasti sono riservati a inviti in
attesa.» quando un posto per gli iscritti ci sarebbe ma è di un invito in attesa.

Interfacce:

- web admin: `/lega/amministrazione`;
- web ingresso: `/leghe/invito?token=...`, con alternativa codice manuale;
- mobile: schermate demo `LeagueAdmin` e `JoinLeague`, senza integrazione auth/API reale.

## Gestione partecipanti

Le operazioni amministrative usano il prefisso
`/leagues/{league_id}/amministrazione/partecipanti` e richiedono il permesso
`league:admin` nel contesto della lega.

- `GET /partecipanti` restituisce i membri con nome visualizzato, ruolo e data di ingresso.
- `POST /partecipanti/{user_id}/trasferimento-admin` trasferisce atomicamente il ruolo:
  il precedente amministratore diventa partecipante e il destinatario diventa amministratore.
  Ripetere la richiesta verso l'amministratore corrente è un no-op.
- `DELETE /partecipanti/{user_id}` rimuove un partecipante, ma rifiuta sempre la rimozione
  dell'amministratore. Se dopo la rimozione restano almeno 4 iscritti e
  `rules.participantCount` era più alto, il regolamento viene abbassato automaticamente
  al conteggio attuale (audit `league_rules_updated` con `source: member_removed`).
  Un'eventuale anteprima calendario H2H in `draft` viene invalidata (va rigenerata).

Trasferimento e rimozione sono consentiti in `draft` e `configuring`. La lega viene
bloccata durante la mutazione; aggiornamento membership ed evento audit avvengono nella
stessa transazione. Gli eventi sono `league_admin_transferred` e `league_member_removed`.
Non vengono registrati nomi o email nei log e nelle metriche.

Errori di dominio: `member_not_found`, `cannot_remove_admin`,
`invalid_transfer_target`, `league_admin_required`, `league_not_draft`.

Metriche:

- `league_member_removed_total{result=success|not_found|cannot_remove_admin|league_not_draft}`
- `league_admin_transferred_total{result=success|noop|not_found|invalid_target|admin_missing|league_not_draft}`

## Mercato e lega al completo (decisione del 20/11/2026)

Il mercato si apre solo quando la lega è **al completo**: iscritti = `rules.participantCount`
(gli inviti in attesa non contano). L'attività di mercato richiede tre condizioni insieme:
lega al completo, interruttore `market_open` acceso e nessun turno in corso
(`market_round_in_progress`). Il conto è in `leagues/capacity.py`, il controllo in
`market/gate.py`.

- Una lega nuova nasce con `market_open = false`; le leghe esistenti tengono il valore salvato,
  ma la regola «al completo» vale anche per loro.
- `POST /leagues/{league_id}/mercato/stato` con `{"open": true}` a lega incompleta risponde
  `400 league_not_full`; `{"open": false}` è sempre consentito.
- `GET /mercato/stato`, la risposta di `POST /mercato/stato` e `LeagueDetail` riportano
  `memberCount`, `participantCount`, `leagueFull`, `marketBlockedReason`
  (`null` | `league_not_full` | `market_closed` | `round_in_progress`) e `pendingInviteCount`
  (inviti nominativi in attesa e non scaduti, la stessa regola che riserva i posti
  all'ingresso). Web e app mostrano «Il mercato si apre quando la lega è al completo (3/4 · 1
  invito in attesa).» (plurale «2 inviti in attesa»; senza inviti solo «(3/4)»), anche nel
  conto dei partecipanti di home lega e Amministrazione lega. Gli inviti non rendono la lega
  al completo.
- A lega incompleta rispondono `400 league_not_full` («Il mercato si apre quando la lega è al
  completo (X/Y partecipanti).», con «· N inviti in attesa» se ce ne sono): inserimento e svincolo in rosa fatti dal partecipante,
  svincolo volontario del partecipante, asta a buste chiuse e svincolati (creazione e
  risoluzione delle sessioni, offerte e ritiro), asta a rilanci (creazione, avvio, chiamata,
  rilanci, aggiudica, salta, annulla, scambio del lotto) e scambi (proposta, controproposta,
  accettazione, approvazione dell'amministratore). Rifiutare o annullare uno scambio resta
  possibile.
- Restano consentite le operazioni dell'amministratore sulle rose (assegnazione e sostituzione
  su ogni squadra, rettifica del prezzo, svincolo, import CSV/Excel, rosa random IA). Per lui
  conta solo il turno in corso, così prepara le rose in anticipo anche a lega incompleta e a
  interruttore spento, già in una lega appena creata. Aste, svincolati e scambi restano fermi
  anche per l'amministratore.
- Quando un ingresso (invito con link o codice, invito nominativo, fantallenatore IA,
  sostituzione) porta la lega al completo con l'interruttore spento, ogni amministratore riceve
  una sola volta (`dedup_key = league_full:{league_id}:{admin_id}`) la notifica
  `lega.al_completo` «La lega è al completo: puoi aprire il mercato», con link
  `/lega/amministrazione?lega={league_id}`. Il mercato non si apre da solo.
- Se un'uscita lascia la lega incompleta (con meno di 4 iscritti il regolamento non si
  abbassa, vedi sopra) il mercato torna fermo; l'interruttore salvato non cambia.

## Stati e avvio stagione

`GET /leagues/{league_id}/amministrazione` include `lifecycle` (stato corrente,
transizioni eseguibili, prerequisiti) e `configurationSaved` (true dopo almeno
un salvataggio esplicito del regolamento: sblocca la tab Inviti in UI):

```json
{
  "leagueId": "uuid-league",
  "message": "Configura il regolamento della lega prima dell'avvio.",
  "rules": { },
  "lifecycle": {
    "state": "configuring",
    "allowedTransitions": ["auction"],
    "blockers": [
      {
        "code": "calendar_not_configured",
        "message": "Genera il calendario prima di avviare la stagione."
      }
    ]
  },
  "configurationSaved": false
}
```

Il campo `lifecycle` in dettaglio:

```json
{
  "state": "auction",
  "allowedTransitions": ["configuring"],
  "blockers": [
    {
      "code": "calendar_not_configured",
      "message": "Genera il calendario prima di avviare la stagione."
    }
  ]
}
```

`POST /leagues/{league_id}/amministrazione/stato` richiede `league:admin` e un body:

```json
{ "targetState": "auction" }
```

La sequenza principale è:

`configuring → active → concluded → archived`

(con `draft` ancora nel grafo solo per leghe legacy; le nuove leghe nascono già in
`configuring`).

Da `configuring` l'API ammette ancora `auction` (asta opzionale, non esposta come
CTA nella UI), e da `auction` si può tornare in `configuring` o passare ad
`active`. L'avvio stagione `configuring|auction → active` e la conclusione
`active → concluded` **non** sono CTA manuali: avvengono in automatico quando i
prerequisiti sono soddisfatti (partecipanti allineati, calendario confermato,
rose/crediti ok; tutte le giornate H2H omologate per la conclusione). Resta
ammesso `concluded → archived`.

Le richieste verso lo stato corrente sono idempotenti e non producono
un secondo evento audit. Salti e regressioni non previsti restituiscono
`invalid_league_transition`. Una transizione prevista ma non pronta restituisce
`league_transition_blocked`.

Il passaggio ad asta (API) richiede regolamento valido, almeno tre campionati, un
amministratore e il numero esatto di partecipanti configurato. Il passaggio ad `active`
(automatico da `configuring` o da `auction`) è il vero avvio stagione e resta
bloccato finché non risultano validi calendario, squadre con rose **convalidate**
(composizione 3P–11D–11C–10A da regolamento, ≥3 campionati rappresentati — EP05-05)
e conti crediti. EP03-06 implementa il calendario H2H.

La transizione acquisisce un lock sulla lega e salva stato ed evento
`league_state_changed` nella stessa transazione. L'audit conserva stato precedente e
successivo; log e metriche non includono nomi, email o altri dati personali.

Regolamento, inviti e partecipanti restano modificabili in `draft` e `configuring`.
Per correggerli durante l'asta è necessario riaprire la configurazione.

## Calendario scontri diretti

Endpoint amministrativi (`league:admin`):

- `GET /leagues/{league_id}/amministrazione/calendario`
- `GET /leagues/{league_id}/amministrazione/calendario/finestre` — anteprima finestre
  europee: usate, scartate con motivo, cicli, riposi, impronta e versione algoritmo
  (EP13-P03). Disponibile con parità su web e mobile.
- `POST /leagues/{league_id}/amministrazione/calendario/genera`
- `POST /leagues/{league_id}/amministrazione/calendario/conferma`

Endpoint consultazione (`league:view`):

- `GET /leagues/{league_id}/calendario` — solo calendari `confirmed`

Endpoint consultazione matchday (`matchday:view`):

- `GET /leagues/{league_id}/calendario/h2h` — calendario H2H confermato con risultati
  affiancati (punti/gol fantasy/esito/provvisorio|finale) e collegamento al turno
  europeo (`fantasyRoundId`, `homologationStatus`, `europeanTurnStatus`) tramite la
  mappatura descritta sotto.
- `GET /leagues/{league_id}/calendario/scontri/{slot_id}` — dettaglio scontro:
  formazioni (effettiva se presente, altrimenti schierata) + fantavoti + totale.

### Calendario adattivo sulle finestre europee (EP13-P03 / EP13-P04)

Il calendario segue le **finestre europee realmente utilizzabili**, non un numero
fisso di giornate. Motore puro in `backend/src/leagues/calendar_planning.py`
(`adaptive_windows_v2`):

1. Le fixture della stagione, per le competizioni scelte dalla lega, vengono
   raggruppate nelle finestre weekend (Ven–Lun) e infrasettimanale (Mar–Gio) in
   `Europe/Rome`. Le due finestre coprono la settimana senza buchi né
   sovrapposizioni.
2. Una finestra è **eleggibile** se raggiunge `minFixturesPerRound`; le partite
   annullate non contano. La soglia e il messaggio di scarto sono gli stessi dei
   turni europei (`evaluate_threshold`).
3. Lunghezza del ciclo: `N-1` giornate con N pari, `N` con N dispari e un riposo
   per giornata.
4. Vengono generati **tutti i cicli completi** che entrano nelle finestre
   eleggibili. Nessun ciclo parziale: le finestre in eccesso restano inutilizzate
   con motivo esplicito.
5. Nei cicli successivi casa e trasferta si invertono. Il ciclo base è
   riequilibrato con un orientamento euleriano, quindi lo scarto casa/trasferta è
   `0` quando ogni squadra gioca un numero pari di partite e `±1` altrimenti — il
   minimo teorico, per leghe da 4 a 10 partecipanti.

**Bootstrap Turni Europei (EP13-P04).** Alla creazione lega il backend accoda
`fantasy_turns.materialize_initial_for_league` (Celery, post-commit) per
materializzare subito tutti i Turni Europei della stagione dalle fixture già
note, con numerazione cronologica definitiva. Distinzione esplicita:

- **pianificazione**: con rose ancora vuote i turni strutturali nascono comunque
  dalle fixture (niente shift di numerazione al primo backfill);
- **giocabilità**: quando esistono giocatori in rosa vale la soglia di copertura
  formazione (`turn_coverage_threshold`); la generazione H2H resta bloccata da
  rose complete (`league_rosters_complete`).

Se l'accodamento Celery fallisce la lega resta creata: `ensure_upcoming` (e
"Genera anteprima") recuperano lo stesso backfill full-season anche su calendari
parziali / fixture pubblicate dopo. `auto_open` del chiamante è rispettato
(il task iniziale usa `false`).

**Prerequisiti genera/conferma H2H.** Iscritti = regolamento; rose complete di
tutti i partecipanti (non uno stato macro specifico come `auction`). Stati
terminali `concluded` / `archived` restano bloccati (`league_calendar_locked`).
Una rigenerazione con slot che hanno già `result_computed_at` è rifiutata
(`league_calendar_results_locked`): usare "Aggiorna calendario" per estendere
senza cancellare lo storico.

**Mappatura giornata ↔ turno europeo.** Prima l'abbinamento era implicito
(`FantasyRound.number == LeagueCalendarSlot.round_number`) e contava anche le
finestre sotto soglia, che diventano turni `skipped`: una giornata H2H abbinata a
una di quelle non era giocabile. Ora la mappatura è **esplicita e per finestra
temporale**, persistita in `league_calendar_round_windows`
(`round_number`, `cycle_number`, `cycle_round_number`, `window_start_at`,
`window_end_at`, `window_kind`). Risoluzione condivisa in
`leagues/calendar_round_mapping.py`. Corrispondenza **1:1** fra giornata H2H e
Turno Europeo.

**Retrocompatibilità.** I calendari generati prima non hanno la mappatura e
continuano a usare il criterio per numero progressivo: nessun dato storico cambia
significato. Se la lega non ha ancora finestre eleggibili sufficienti per un ciclo
completo, la generazione ricade sul girone singolo non ancorato e lo dichiara
nell'audit (`anchoredToWindows: false`).

**Staleness.** `windows_fingerprint` è l'impronta delle finestre eleggibili al
momento della generazione; se il calendario provider o la soglia cambiano,
`LeagueCalendarService.is_stale()` lo segnala. Le giornate già iniziate e i
risultati non vengono mai riscritti automaticamente.

Flusso: genera anteprima (`draft`) → conferma (`confirmed`, idempotente). Una
rigenerazione sostituisce l'anteprima solo se non ci sono risultati calcolati.
Se i partecipanti cambiano dopo la generazione, il calendario risulta stale e va
rigenerato.

Eventi audit: `league_calendar_generated` (con `anchoredToWindows`, `cycleCount`,
`cycleLength`, `eligibleWindows`, `discardedWindows`), `league_calendar_confirmed`.
Tabelle: `league_calendars`, `league_calendar_slots`, `league_calendar_round_windows`
(FK ai membership; le `fantasy_team` esistono da EP05-01 ma il calendario resta
ancorato ai membership).

### Mosse tattiche usate negli scontri (30/11/2026, release 1.5)

Richiesta di Rosario: vedere quante mosse ha già usato ogni allenatore, nell'elenco degli
scontri del turno (pagina Turni) e nello Scontro diretto. Una «mossa» è un cambio di
formazione fatto dopo che alcuni calciatori sono già bloccati (modulo o scambi con calciatori
bloccati), massimo `MAX_TACTICAL_MOVES = 3` per turno (`fantasy_lineups/rules.py`): si registra
come riga di `tactical_moves` della formazione salvata (`lineup_submissions`, una sola per
squadra e turno). Sono **campi nuovi e facoltativi** delle due letture `matchday:view`: l'app 1.4
e le versioni vecchie li ignorano, nomi e forme esistenti non cambiano.

| Lettura | Percorso JSON | Tipo | Significato |
|---|---|---|---|
| `GET /leagues/{league_id}/calendario/h2h` | `rounds[].matchups[].homeMovesUsed` | intero 0..3 o `null` | mosse usate dall'allenatore di casa |
| | `rounds[].matchups[].awayMovesUsed` | intero 0..3 o `null` | mosse usate dall'allenatore ospite |
| | `rounds[].matchups[].maxMoves` | intero (3) o `null` | massimo di mosse del turno (uguale per i due lati) |
| `GET /leagues/{league_id}/calendario/scontri/{slot_id}` | `home.movesUsed`, `away.movesUsed` | intero 0..3 o `null` | mosse usate da quel lato |
| | `home.maxMoves`, `away.maxMoves` | intero (3) o `null` | massimo di mosse del turno |

Tipi condivisi: `H2HCalendarMatchup` e `H2HSideLineup` in `packages/contracts/src/leagues.ts`
(`number | null`, facoltativi); tono e testi del badge in
`packages/contracts/src/movesBadge.ts`.

Quando i campi sono `null` (nessun badge):

- scontro di **riposo** (`isBye`): tutti i campi `null`, anche se la squadra a riposo ha una formazione;
- turno europeo **programmato** (non ancora aperto) o **saltato**, o giornata senza turno
  abbinato: `null` per tutti gli scontri della giornata;
- lato **senza squadra fantasy** (iscritto senza `fantasy_team`): `null` solo per quel lato,
  l'altro conserva il suo valore.

Quando c'è il numero (turno `open` o `locked`, anche concluso e omologato):

- squadra senza formazione salvata, oppure con formazione automatica (IA, turno precedente,
  bozza) mai rielaborata dall'allenatore: **0** (nessuna riga in `tactical_moves`);
- altrimenti il numero di righe `tactical_moves` della formazione di quel turno (0..3).

Il turno `open` mostra il badge anche prima della chiusura (tutti a 0): il blocco di un
calciatore scatta prima dell'orario di chiusura del turno (margine di blocco della lega) e da
quel momento una mossa può già essere registrata.

**Permessi invariati:** stessi `matchday:view` e stesse regole di lega di prima; chi non è della
lega riceve lo stesso rifiuto di prima e nel corpo non c'è traccia dei campi. Nessuna regola di
privacy nuova: i valori sono visibili a tutti i membri che già vedono gli scontri.

**Prestazioni:** `leagues/h2h_matchday_service.py::_moves_by_round` legge le mosse di **tutti** i
turni del calendario con **una sola query** (`lineup_submissions` con `LEFT JOIN tactical_moves`,
raggruppata per turno e squadra), quindi il numero di query non cresce né con gli scontri né con
le giornate. Lo Scontro diretto usa la stessa funzione per il suo turno.

Test: `backend/tests/integration/leagues/test_h2h_moves_used.py`.

## Directory fantallenatori e profilo storico (EP13-P06)

Endpoint amministrativi (`league:admin`), entrambi **paginati** e
**rate-limited** (`coach_directory`):

- `GET /leagues/{league_id}/amministrazione/fantallenatori` — elenco con
  preview.
- `GET /leagues/{league_id}/amministrazione/fantallenatori/{user_id}` —
  profilo storico limitato.

### Perimetro di visibilità

Il profilo applica **lo stesso filtro dell'elenco**: chi non compare in
directory non è interrogabile per id. Sono esclusi account cancellati
(`deleted_at`), email non verificate, il richiedente stesso e chi è già
iscritto alla lega. Un id fuori perimetro risponde `coach_not_found`, senza
distinguere «non esiste» da «non visibile».

### Minimizzazione

| Esposto | Non esposto |
| --- | --- |
| Nome visualizzato, avatar, tipo (Manuale/IA) | Budget, rose, formazioni |
| Email, in elenco e nel profilo: all'operatore sempre, all'admin solo per chi è iscritto alla lega o ne ha un invito nominativo in corso o con risposta | Email degli utenti senza legami con la lega (per l'admin); ricerca per email |
| Anzianità in forma `MM/AAAA` | Data esatta di iscrizione |
| Numero di leghe **concluse**, miglior piazzamento | **Nomi delle leghe** |
| Per piazzamento: stagione, posizione, partecipanti, partite, punti | Id delle leghe, avversari |

L'email serve a distinguere account diversi che condividono lo stesso nome
mostrato (capita nel pilota, tra conoscenti). Chi la riceve, in elenco e nel
profilo (regola unica: `can_see_coach_email` in
`leagues/named_invite_service.py`, decisione del 20/11):

- **Operatore**: sempre, per tutti i fantallenatori, anche quando nella lega
  del percorso è un partecipante qualunque o non ne fa parte.
- **Admin della lega del percorso**: solo per chi è già iscritto a quella lega
  o ha un suo invito nominativo **in corso** (non oltre la scadenza) o **con
  risposta** (accettato, anche se poi è uscito, o rifiutato). L'invito in
  corso serve a controllare di aver invitato la persona giusta e, se no, ad
  annullarlo; dopo una risposta il fantallenatore ha già avuto a che fare con
  la lega. Inviti **revocati** o **scaduti** non contano: senza risposta non
  c'è un legame, e un invito annullato per errore non lascia in vista l'email
  di chi non c'entra. Per tutti gli altri utenti della directory l'admin vede
  solo il nome (`email: null`): due omonimi senza legami con la lega si
  distinguono da avatar, nickname, «dal MM/AAAA» e storico.
- **Tutti gli altri** (partecipante normale, anche nel profilo aperto dalla
  Classifica): `email: null`. Chi amministra un'altra lega non la vede
  passando da una lega in cui è un semplice partecipante.

Nota: mentre un invito è in corso l'admin vede l'email del destinatario anche
se poi lo annulla. L'invito però resta nel registro della lega
(`named_invite_created`), arriva al destinatario come notifica, ha un limite
di frequenza e si può mandare solo a chi ha l'email verificata e accetta
inviti.

Il nome della lega non compare mai: un amministratore non deve poter dedurre a
quali leghe private altrui una persona partecipa. Il numero di partecipanti
resta perché un 3º su 4 non vale un 3º su 10.

### Solo fatti osservabili

La card vieta etichette interpretative («offensivo», «prudente») finché
metrica, campione minimo e spiegabilità non sono documentati. Il motore puro
`leagues/coach_history.py` conta piazzamenti in leghe **concluse o
archiviate** (`LeagueState.CONCLUDED`/`ARCHIVED`); tutto è ricostruibile da
`league_standings`. Ordinamento deterministico: stagione più recente, poi
posizione, poi partecipanti.

Una lega **in corso non conta**: una stagione non finita non è ancora un
risultato. Chi non ha storico mostra «Nessuna lega conclusa» e nessuna
metrica — uno `0` accanto a un nome si leggerebbe come giudizio negativo su
chi è semplicemente nuovo.

### Retention e account cancellati

Lo storico non introduce nuova retention: è una **lettura derivata** da
`league_standings`, che segue il ciclo di vita della lega. Alla cancellazione
account (`docs/api/privacy.md`) l'utente è soft-deleted con email
anonimizzata e sparisce sia dall'elenco sia dal profilo. I piazzamenti restano
nelle classifiche delle leghe concluse, che appartengono a quelle leghe e ai
loro partecipanti, ma non sono più associabili a una persona interrogabile.

> Nota: la card EP13-P06 cita `docs/privacy/data-retention.md`, che **non
> esiste**. Il documento privacy reale è [`privacy.md`](./privacy.md).

## Audit

Tabella `league_audit_events`: `league_id`, `actor_id`, `action`, `correlation_id`, timestamp UTC.

Metriche:

- `league_created_total{result=success}`
- `league_rules_updated_total{result=success|noop}`
- `league_invite_created_total{result=success|disabled|league_not_draft}`
- `league_invite_revoked_total{result=success|noop|not_found}`
- `league_invite_accepted_total{result=success|already_member|invalid|expired|revoked|full|league_not_draft|rules_missing}`
- `league_member_removed_total{result=success|not_found|cannot_remove_admin|league_not_draft}`
- `league_admin_transferred_total{result=success|noop|not_found|invalid_target|admin_missing|league_not_draft}`
- `league_state_transition_total{result=success|noop|invalid|blocked}`
- `league_calendar_generated_total{result=success|locked|participant_count_mismatch|rules_invalid}`
- `league_calendar_confirmed_total{result=success|noop|missing|stale|locked}`
- `listone_override_writes_total{provider,action=set|clear}` (EP04-04)

## Listone e override ruoli (EP04-04)

`GET /leagues/{league_id}/listone?currentRound=0` — richiede `league:view`.

Restituisce le voci del listone ufficiale della stagione della lega, con ruolo ufficiale, ruolo effettivo, club e eventuale override.

`POST /leagues/{league_id}/amministrazione/listone/aggiorna` — richiede `league:admin`.

Avvia in **async** (Celery) la sync completa: **sempre** catalogo MVP + rose di tutti i club
dei campionati censiti per la stagione della lega + generazione `role_assignments`.
Risposta immediata: `{ jobId, status, message }`.

`GET /leagues/{league_id}/amministrazione/listone/aggiorna/{jobId}` — progresso
`{ percent, stage, message, status, result? }`. Pollare fino a `completed` / `failed`.

Non espone la chiave al client. Richiede `API_FOOTBALL_KEY` e worker Celery attivi.

| HTTP | `code` | Caso |
| --- | --- | --- |
| 400 | `provider_key_missing` | Chiave provider assente |
| 400 | `provider_rate_limited` | Quota / 429 (anche errori `rateLimit` in envelope HTTP 200) |
| 400 | `provider_auth_failed` | Chiave rifiutata |
| 400 | `catalog_not_ready` | Nessun club dopo sync catalogo |
| 400 | `provider_sync_failed` / `listone_refresh_failed` | Errore sync/generazione |

UI: schermata **Asta** (`/asta`) — tabella con tab Tutti/P/D/C/A (sola lettura del listone ufficiale).

`PUT /leagues/{league_id}/amministrazione/listone/{athlete_id}/ruolo` — richiede `league:admin`.

```json
{
  "role": "A",
  "currentRound": 1,
  "reason": "Correzione pre-asta"
}
```

| Stato lega | Effetto |
| --- | --- |
| `draft` / `configuring` / `auction` | Override immediato (`effectiveFromRound: null`) |
| `active` | Decorre dal turno dopo il più alto già aperto, bloccato o in corso, calcolato dal server (con 12 e 13 aperti insieme: dal 14). `currentRound` è facoltativo e conta solo se è più avanti (QA 20-21/11) |
| `concluded` / `archived` | Rifiutato (`league_role_override_locked`) |

`DELETE /leagues/{league_id}/amministrazione/listone/{athlete_id}/ruolo` — ripristina il ruolo ufficiale (supersede override attivo).

Dettagli operativi: [`../operations/sports_listone.md`](../operations/sports_listone.md).

## Squadre fantasy e rosa (EP05-01 / EP05-02 / EP05-03 / EP05-04)

Vedi [`fantasy_teams.md`](./fantasy_teams.md) (rosa, ledger crediti, inserimento manuale admin, import CSV).

## Test

```powershell
docker compose --env-file infra/local/.env.example --profile test up -d postgres-test redis mailpit
docker compose --env-file infra/local/.env.example --profile test run --rm api sh -lc 'DATABASE_URL="$TEST_DATABASE_URL" python -m pytest tests/unit/leagues tests/integration/leagues tests/integration/database -ra'
docker compose --env-file infra/local/.env.example run --rm web pnpm --filter @fantappero/web test
docker compose --env-file infra/local/.env.example run --rm web pnpm --filter @fantappero/mobile test
```

I test d'integrazione rifiutano database il cui nome non termina con `_test`; non usare il
database di sviluppo `fantappero`, perché fixture e test di migrazione eseguono downgrade
e ricreazione dello schema.

Interfaccia web: `/leghe` (elenco) e `/leghe/crea` (form creazione).
