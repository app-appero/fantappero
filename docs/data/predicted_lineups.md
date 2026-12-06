# Formazioni probabili (FotMob via RapidAPI)

Le formazioni previste arrivano da FotMob e restano separate dalle formazioni ufficiali già salvate da API-Football. Un JSON valido non basta per usarle in formazione: servono i controlli sotto.

## Variabili

| Variabile | Dove | Effetto |
|---|---|---|
| `RAPIDAPI_KEY` | API e worker Railway | Header `x-rapidapi-key`. Se manca, il job risponde senza chiamare il provider. |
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
