# Formazioni probabili (FotMob via RapidAPI)

Le formazioni previste arrivano da FotMob e restano separate dalle formazioni ufficiali già salvate da API-Football. Un JSON valido non basta per usarle in formazione: servono i controlli sotto.

## Variabili

| Variabile | Dove | Effetto |
|---|---|---|
| `RAPIDAPI_KEY` | API e worker Railway | **Non più usata dal 10/12: FotMob è spento (decisione di Rosario), la chiave si può eliminare.** Era la chiave RapidAPI di FotMob (nome storico, prima fonte). Header `x-rapidapi-key`. Se manca, il job risponde senza chiamare il provider. Non è la chiave di SportAPI7 (`SPORTAPI7_API_KEY`): sono due servizi RapidAPI diversi, ciascuno con il suo piano e la sua quota; i valori possono essere uguali solo se lo stesso account RapidAPI è iscritto a entrambi. |
| `FOTMOB_BASE_URL` | opzionale | Default `https://fotmob-api.p.rapidapi.com`. |
| `PREDICTED_LINEUPS_ENABLED` | job automatici | Default acceso. Il pannello operatore può spegnerlo. |
| `PREDICTED_LINEUPS_INTERVAL_SECONDS` | job automatici | Default 3600: il job controlla ogni ora (sempre un intervallo: lo scheduler del pannello non sa fare i crontab). |
| `FOTMOB_MAX_LINEUP_CALLS` | tetto per giro | Default 40 formazioni, più una chiamata per data. |
| `PREDICTED_LINEUPS_DAILY_REFRESH_HOUR_UTC` | cache | Default 7: uno snapshot vale fino alle 07:00 UTC successive (dopo Soccer-Oracle delle 06:30), quindi il primo giro dopo quell'ora riscarica tutto e gli altri solo le partite senza dati dal mattino. Vuoto = età fissa qui sotto. |
| `PREDICTED_LINEUPS_MIN_AGE_HOURS` | cache | Default 20, usato solo se l'ora del mattino è vuota. Il pulsante manuale ignora questo limite. |

La chiave non va nel repository, nei log né nelle risposte HTTP. Su Railway va impostata sull'ambiente dell'API e del worker, poi si ridistribuisce.

## Endpoint

- Provider: `GET /api/v1/matches/by-date?date=YYYYMMDD` e `GET /api/v1/matches/{matchId}/lineups`.
- Operatore, tutte le leghe: `POST /admin/turni/probabili-formazioni`. Il pulsante è nel pannello Turni.
- Admin di lega, solo quella lega: `POST /leagues/{leagueId}/turni/probabili-formazioni`.
- Lettura partita: `GET /leagues/{leagueId}/turni/{roundId}/partite/{fixtureId}` aggiunge `lineupKind`, `lineupNote` e `unavailablePlayers`. Se esiste la formazione ufficiale, quella resta; gli indisponibili si aggiungono lo stesso.
- Rosa formazione: `probableHint` (`starter` | `bench` | `unavailable`), `probableNote`, `selectionBlocked`.

## Dati

- `fotmob_fixture_links`: fixture interna ↔ match FotMob. Gli id non si mescolano con API-Football.
- `predicted_lineup_snapshots`: uno snapshot per lettura (`predicted` o `confirmed` solo se il provider lo dice). Non si sovrascrivono.
- `predicted_lineup_players`: titolari, panchina e indisponibili. `athlete_id` è nullo se il nome non è univoco nella rosa.

Affidabilità, da controlli misurabili e non da una percentuale:

- `validated`: entrambe le squadre hanno 11 titolari unici, modulo `N-N-N`, nessun titolare anche indisponibile, e ogni titolare è nella rosa.
- `partially_validated`: c'è almeno un titolare collegato alla rosa, ma manca uno dei controlli.
- `unverified`: struttura presente, zero giocatori collegati. Si mostra in partita e non blocca la formazione.
- `rejected`: vuota, oppure le squadre non corrispondono alla partita. Non si usa.

`selectionBlocked` vale solo se il giocatore è in rosa, l'assenza è `injury` o `suspension` (anche espulsione) e il testo non è incerto (`Doubtful`, `Back in training`, `A few weeks`). Una data di rientro già passata rispetto al calcio d'inizio non blocca.

## Job

Catalogo `sports-predicted-lineups`, task `sports_data.sync_predicted_lineups`, ogni ora. Prende le partite non iniziate dei turni europei nei prossimi 4 giorni e chiama il fornitore solo per quelle senza snapshot dal mattino: circa una chiamata per partita al giorno, come il vecchio giro giornaliero, e un beat riavviato recupera entro un'ora. Una partita che FotMob non collega si riprova a ogni giro (una chiamata «per data», condivisa). Il pulsante **Aggiorna probabili** nel pannello operatore (Turni) fa lo stesso giro su tutte le leghe, anche se lo snapshot è recente e anche se il job automatico è spento.

Il log `fotmob_predicted_lineups_synced` riporta i conteggi, mai la chiave.

## Limiti

- Senza `RAPIDAPI_KEY` non c'è alcun aggiornamento.
- Il tetto di chiamate può lasciare fuori partite più lontane nello stesso giro.
- Una formazione `predicted` non è una conferma sportiva. Ligue 1 non è stata verificata su chiamate reali in questo ambiente.
- Il motore di voto e le formazioni IA non usano questi dati: cambierebbero i risultati senza un backtest.

## Stima dall'ultima partita (6/12, rete di sicurezza)

Per una partita futura **senza nessuno snapshot utilizzabile** (né probabile né ufficiale: succede se Soccer-Oracle
risponde senza formazioni e FotMob by-date dà 502) `sports_data.predicted.read.hints_for_fixtures` stima dall'ultima
partita finita della stessa squadra (formazione ufficiale salvata `official_lineups`, altrimenti `player_match_stats`):

- **titolari probabili** (verde, `hint="starter"`): gli 11 titolari di quella partita;
- **possibile panchina** (giallo, `hint="bench"`): i suoi panchinari; se nei dati non c'è la panchina, la solita
  deduzione dalla rosa attiva;
- **assenti di oggi** (rosso/grigio/arancione, `hint="unavailable"` con `absence`/`blocked`/`doubtful` come sempre):
  infortunati, squalificati e «in dubbio» dalle fonti attuali (`player_availabilities` per la partita, «Questionable» =
  in dubbio; assenze lette in una formazione dopo l'ultima partita; espulsi nell'ultima partita). NON escono dalla
  stima: ricevono il loro colore, ed è l'unico caso in cui l'alone cambia;
- **fuori rosa** (non più nella rosa attiva del club): nessun alone.

Se i titolari restano meno di 11 si mostrano solo quelli che ci sono; nessuna stima se l'ultima partita non ha titolari
noti. Stessi enum, testi e colori di prima, nessuna voce di legenda nuova. L'unico campo in più, opzionale,
è `AthleteProbable.source = "estimated_last_match"` (`None` per il resto), non esposto dalle API. Con uno snapshot
vero la stima non viene più calcolata. Codice: `sports_data/predicted/estimate.py`; nessuna chiamata ai fornitori.

**Priorità degli aloni (dal 6/12):** formazione reale (titolare, panchina o assente in uno snapshot probabile/ufficiale;
la panchina solo «dedotta» dalla rosa non conta come elenco) > espulso nell'ultima partita (rosso, «Espulso») > stato
ufficiale (infortunio, squalifica, «in dubbio» da `player_availabilities` per la partita) > stima dall'ultima partita.

- L'espulsione dell'ultima partita della squadra (rosso diretto o doppia ammonizione) colora l'alone di rosso SEMPRE,
  anche con uno snapshot reale che non elenca il giocatore e senza stima; se lo snapshot lo elenca, vale lo snapshot.
- Infortunio, squalifica e «in dubbio» del fornitore colorano l'alone anche senza snapshot e senza stima
  (prima del 6/12 senza snapshot non si leggeva `player_availabilities`: tutti «Nessuna informazione»), ma non battono
  una formazione reale: un «in dubbio» di chi è titolare/panchina in uno snapshot resta verde/giallo; arancione solo
  quando la formazione reale non lo elenca o non c'è nessuna formazione (stima compresa).

## SportAPI7 (6/12, fonte preferita)

Nuova fonte di formazioni probabili/ufficiali e assenti: SportAPI7 su RapidAPI (host `sportapi7.p.rapidapi.com`, base `/api/v1/`, dati e ID di Sofascore). **Ordine nel sync:** SportAPI7 → Soccer-Oracle → FotMob → (a lettura) stima dall'ultima partita. Soccer-Oracle e FotMob restano com'erano; la nuova fonte è autosufficiente (non usa i loro id) così in futuro si potranno spegnere.

**Variabili** (da impostare su Railway, API e worker, lo fa Rosario; mai nel repository):

| Variabile | Effetto |
|---|---|
| `SPORTAPI7_API_KEY` | Chiave RapidAPI, header `X-RapidAPI-Key`. **Senza chiave la fonte è spenta** e il sync usa le altre. In cloud/dev, dove il proxy mette la chiave da solo, basta un valore qualsiasi (segnaposto). Mai in log, URL o errori. |
| `SPORTAPI7_MAX_CALLS_PER_RUN` | Tetto di richieste per giro (default 30). |
| `SPORTAPI7_TOURNAMENT_MAP` | Lega nostra : torneo Sofascore, separati da virgola. Default `135:23,39:17,140:8,78:35,61:34` (Serie A, Premier, LaLiga, Bundesliga, Ligue 1). |
| `SPORTAPI_LINEUPS_ENABLED` / `SPORTAPI_LINEUPS_INTERVAL_SECONDS` | Interruttore e frequenza del job `sports-sportapi-lineups` (default acceso, ogni 10 minuti, minimo 5). |
| `SPORTAPI7_BASE_URL`, `SPORTAPI7_TIMEOUT_SECONDS`, `SPORTAPI7_MAX_RETRIES` | Opzionali. |

**Id dei tornei Sofascore:** verificati con chiamate vere il 6/12 (nome stagione «Serie A / Premier League / LaLiga / Bundesliga / Ligue 1 26/27»): 23, 17, 8, 35, 34. Le leghe nostre senza voce nella tabella (`MVP_LEAGUE_IDS` ha solo quelle cinque) non vengono controllate (`sportapi_league_without_sofascore_id` nel diag).

**Endpoint usati:** `unique-tournament/{id}/seasons` (una volta, poi l'id stagione si riusa dai legami salvati per 120 giorni), `unique-tournament/{id}/season/{sid}/events/next/0` (una chiamata per campionato e giro, solo se ci sono partite da collegare) e `event/{id}/lineups`. `sport/football/scheduled-events/{data}` e `unique-tournament/{id}/scheduled-events/{data}` **non esistono** su questa API (404 «Endpoint does not exist»).

**Quando chiama (risparmio di quota):** per ogni partita solo ai punti 48 ore, 24 ore, 3 ore, 90, 60, 45, 30 minuti prima del calcio d'inizio (`CHECKPOINTS_MINUTES`); dopo un fermo basta un controllo per l'ultimo punto passato. Mai a partita iniziata o rinviata; si smette dopo la formazione ufficiale (`confirmed:true`). Un 404 sulle formazioni (non ancora pubblicate) vale «non disponibile», senza errore né avvertenza. 401/403/429 fermano il giro e le altre fonti coprono le partite. Le partite con uno snapshot SportAPI7 validato/parziale preso nelle ultime 26 ore (o dalla soglia del mattino, se più larga) non si chiedono a Oracle/FotMob.

**Collegamento partite** (tabella `sportapi_fixture_links`): squadre casa e trasferta normalizzate (accenti, «AC Milan»/«Milan», «Hellas Verona»/«Verona»…, più `SPORTAPI_CLUB_ALIASES` in `sportapi_match.py`, da ampliare con le non abbinate) e orario d'inizio entro ±12 ore; motivo salvato in `matched_by` (`names+time`, `names+time_shift`, `manual`). Il legame non si rifà. Non abbinata = riga senza evento e nuovo tentativo dopo 3 ore. Il legame manuale si fa scrivendo `sportapi_event_id` e `matched_by='manual'`.

**Collegamento giocatori** (tabella `sportapi_player_links`, athlete ↔ id Sofascore con `source` e `confidence`): prima il legame salvato, poi nella rosa del club della partita per data di nascita + cognome (0,97), nome/cognome con iniziale (0,88), con la maglia (0,9), logica storica di `names.py` o maglia+cognome (0,8). soprannome a una parola in due forme («Chupete»/«Chupe»: una è l'inizio dell'altra, almeno 4 lettere) con la stessa maglia e un solo candidato (0,8). Mai a forza: se ambiguo resta non abbinato. **Non abbinati, analisi del 6/12 (8 dei 26 visibili con il log nuovo `sportapi_player_unmapped name= club= birth= shirt= motivo=`, che per ognuno dà il motivo e i giocatori simili in rosa; gli altri 18 erano di partite già iniziate e non si possono rileggere):** 5 non sono nella nostra rosa dev (Stanković Venezia; Caprile, Deiola, Adopo Cagliari; Dotor Málaga), 1 è un soprannome in rosa senza parentela di nome (Pedro Gonçalves = «Pote» nostro, senza parentela di nome: ora risolto dalla tabella manuale, vedi sotto), 1 è «Rafa Garrido» (due parole, in rosa solo «Rafita» con la stessa maglia: non si abbina), 1 è «Chupete»/«Chupe» (abbinato dalla regola del soprannome). **Aggiunte del 7/12 (misura dev: 88,5%, Ligue 1 83,5%):** (1) **bug PSG**: «Paris FC» perdeva «FC» e diventava «paris», contenuto in «paris saint germain», quindi PSG prendeva la rosa del Paris FC (26 su 26 non abbinati). Ora alias `paris` → `parisfc` e, nel choose del club, vince prima l'uguaglianza esatta (`find_our_club`). (2) nome nostro di una parola contenuto nel nome completo SportAPI7 («Fermín» / «Fermín López», Kepa, Yuri, Yeray…): solo con stessa maglia, almeno 4 lettere e un solo candidato (`short_name_shirt`, 0,8). (3) stesse parole in ordine diverso («Lee Jae-Sung» / «Jae-sung Lee», `name_reordered`, 0,85; un solo candidato, maglie note uguali) e apostrofi N´Guessan = N'Guessan = NGuessan. (3b) **cognome parziale** (8/12, `partial_surname_shirt`, 0,8): il cognome nostro è una parte intera del cognome composto SportAPI7 («H. Nicolussi» / «Hans Nicolussi Caviglia», «L. Mpasi» / «Lionel Mpasi Nzau», «C. Cásseres» / «Cásseres Jr.») o è scritto attaccato («Del Prato» / «Delprato»): serve la stessa maglia (nota), l'iniziale compatibile e un solo candidato; iniziale diversa («O. Azeez» / «Femi Azeez»), maglia diversa o più candidati = non abbinato. (4) **legami manuali certi** nel dizionario `MANUAL_PLAYER_LINKS` di `sportapi_match.py` (fonte nel commento): Pote = Pedro Gonçalves (Fiorentina, maglia 28), Valde = Valdepeñas (Málaga, maglia non verificata); si applicano solo se club e nome SportAPI7 esatto (e maglia, quando indicata) coincidono e in rosa c'è un solo candidato (`manual_table`, 0,95). Meglio non abbinato che sbagliato: più candidati o maglia diversa = nessun legame. Nei nostri dati la rosa spesso non ha data di nascita, quindi il legame per nascita non scatta. Un legame `manual` o già presente non si sovrascrive. Non dipende da Oracle (non esiste una tabella locale dei suoi link giocatori).

**Salvataggio:** `PredictedLineupSnapshot` con `source="sportapi7"`, `lineup_type` «confirmed»/«predicted», titolari = `substitute:false`, panchina = `substitute:true`. Affidabilità come per Oracle (validata se tutti e 22 i titolari sono abbinati e ognuna squadra ne ha 11; parziale se solo alcuni; `sportapi_unmapped_starters:N`, `sportapi_starters_not_11`). Assenti da `missingPlayers`: `type` «doubtful» → tipo `doubtful` (in dubbio, non blocca, come «Questionable»); «missing» → indisponibile (blocca la scelta se abbinato e `expectedEndDate` dopo l'inizio). Tipo e testo vengono dal campo `description` del fornitore: «…Injury»/«…Surgery» → infortunio, «red_card_suspension» → squalifica, «national_team» → «Con la nazionale» (tipo `absent`, colore grigio). Il codice numerico `reason` **non è documentato** e non si interpreta: si salva nelle avvertenze come `sportapi_reason:N`. Ipotesi **da convalidare** sui dati del 6/12: 1 = infortunio, 4 = nazionale, 13 = espulsione/squalifica.

**Solo assenti (nessun titolare, es. partita a 7 giorni o a 48 ore senza formazione):** si salva uno snapshot `rejected` con `sportapi_absences_only` (nessun titolare inventato). Dal 6/12 `hints_for_fixtures` legge questi snapshot SOLO per gli assenti, con gli stessi colori di sempre (infortunato/squalificato rosso, «Con la nazionale» grigio, «In dubbio» arancione, dal testo `description` del fornitore, vedi sopra): **non** contano come formazione, quindi la stima dall'ultima partita resta accesa e la panchina non si deduce dalla rosa. Si usa il più recente per partita e solo se non c'è una formazione utilizzabile più nuova. Priorità invariata: formazione reale > espulso nell'ultima partita (rosso) > stato ufficiale e assenti SportAPI7 (stesso livello: a parità vince chi blocca la scelta, poi lo stato ufficiale) > stima. Non si scrive in `player_availabilities` (è del fornitore principale e fa partire notifiche). Codice: `_sportapi_absence_hints` in `read.py`; test in `test_predicted_estimate.py`, `test_sportapi_sync.py`, `test_predicted_doubtful.py`.

**Diagnosi** (`predicted_lineups_diag`, senza segreti): `sportapi_considered`, `sportapi_due`, `sportapi_linked_new`, `sportapi_link_not_found`, `sportapi_link_retry_wait`, `sportapi_404`, `sportapi_snapshots`, `sportapi_absences_only`, `sportapi_players_unmapped`, `sportapi_player_links_new`, `sportapi_requests`, `sportapi_budget_exhausted`, `sportapi_error_status_N`, `covered_by_sportapi`.

**Job:** `sports_data.sync_sportapi_lineups` (chiave pannello `sports-sportapi-lineups`, ogni 10 minuti, quasi sempre senza chiamate) per i punti T-90…T-30; il giro orario delle formazioni lo richiama prima di Oracle/FotMob. Codice: `sports_data/predicted/sportapi_{client,parse,match,sync}.py`. Piano Pro (15 $/mese, 15.000 richieste): con questi punti una giornata da 10 partite costa circa 70 richieste di formazioni più 5 di collegamento, per 5 campionati qualche centinaio a settimana.

Eseguita una volta su dev il 7/12/2026 con un interruttore temporaneo all'avvio del worker (variabile `SPORTAPI_COVERAGE_ON_BOOT`, già rimosso dal codice e dal worker); 100 chiamate, 2405 giocatori abbinati e 311 no (88,5%).

### Misura di copertura giocatori SportAPI7 (sola lettura, da lanciare a mano)

Comando: `python -m sports_data.predicted.sportapi_coverage` (da `backend/`). Per ognuno dei 5 campionati (stagione 26/27: 95836, 96668, 97268, 97464, 96127) legge la classifica (5 chiamate) e la rosa di ogni squadra (circa 96 chiamate `/team/{id}/players`), e la abbina alle nostre rose con `match_player` (stessa costruzione di rosa del sync). **Non scrive nel db**, nemmeno i legami giocatore.

- Su Railway dev (servizio worker, che ha `SPORTAPI7_API_KEY`): `railway ssh --service <worker> -- python -m sports_data.predicted.sportapi_coverage`, oppure shell del servizio dal pannello.
- Opzioni: `--cache-dir` (default `/tmp/sportapi_coverage_cache`, le risposte 200 si riusano nelle esecuzioni successive), `--no-cache`, `--pause` (secondi tra chiamate, default 1), `--year` (default 2026).
- Un solo thread; 404 mai ritentato (squadra in `squadre_404`); alla quota mensile (429 «MONTHLY») o a 401/403/429 si ferma subito (`fermato`, uscita 1).
- Output: una riga JSON per campionato (`abbinati`, `non_abbinati`, `tasso`, `chiamate`, `non_abbinati_elenco` con nome, squadra, motivo e simili in rosa, `squadre_senza_club_nostro`) più una riga `totale`. La chiave non compare mai. Codice: `sports_data/predicted/sportapi_coverage.py`.
