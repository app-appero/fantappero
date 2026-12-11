# Ricalcola turno con una formula a scelta (1.6)

Richiesta di Rosario, 1/12/2026: «possiamo applicare la variante C e ricalcolare il turno precedente, ma poter
tornare indietro? … nel ricalcola turno la data della formula … non cancellare quella attuale ma creiamo una variante
nuova, magari più in là una lega potrà scegliere la variante di calcolo».

Il patto dei dati (tipi, percorsi, testi italiani) è in `packages/contracts/src/roundRecalc.ts`: server, sito e app
lo usano tale e quale. Questo documento dice cosa deve fare il server e cosa mostrano le schermate.

Codice: `backend/src/fantasy_ratings/` (formule, motore, `round_formula.py`), `backend/src/fantasy_turns/`
(`round_formula_recalc_service.py`, `round_formula_recalc_progress.py`, task `fantasy_turns.recalc_rounds_formula`),
`backend/src/admin/round_recalc_router.py` (percorsi). Tabella nuova: `round_formula_recalcs`.

## Regole di prodotto

1. **Due formule, nessuna cancellata.** `beta-v0.1` («Formula attuale», creata il 12/11/2026) resta la formula dei
   turni nuovi (`isDefault`; dal 5/12/2026 vale solo come predefinita globale: i turni nuovi di una lega usano la
   formula della sua variante, `leagueFormulaVersion`). `beta-v0.2` («Nuova formula (variante C)», creata il 01/12/2026) è la variante C della
   simulazione (`fantasy_ratings/simulation.py`) portata nel motore dei voti. **La nuova formula NON diventa quella
   predefinita**: si applica solo con «Ricalcola turno».
2. **I voti di ogni formula restano salvati** uno accanto all'altro (`player_match_ratings.formula_version`). Tornare
   indietro = rifare il ricalcolo con la formula precedente, e **il ritorno riusa i voti già salvati** di quella
   formula: non li rifà dalle statistiche di adesso (che dopo il calcolo originale possono essere cambiate). Voti,
   punti, risultati e classifica tornano ESATTAMENTE quelli di prima (stesso valore e stesso `updated_at`). Si
   calcolano solo le partite che non hanno ancora voti di quella formula (la prima andata con una formula nuova).
   `refresh_ratings` (per rifare comunque i voti) esiste **solo nel servizio**, per uso interno: non è nell'API né nel
   lavoro Celery. Dettagli sotto, in «Il ritorno riusa i voti salvati».
3. **Una sola funzione decide la formula di un turno**: `formula_version_for_round(session, fantasy_round)`
   (turno omologato → la sua `homologation_formula_version`; altrimenti la formula della variante scelta dalla lega, dal
   5/12/2026, vedi `fantasy_ratings.md`). Tutti i punti che mostrano o sommano voti di un turno passano da lì. Il cambio
   di variante con «ricalcola tutti i turni già finiti» riusa questo ricalcolo.
4. **Ricalcolo = riapri, ricalcola, richiudi.** Per ogni turno scelto: correzione (riapertura con motivo) se
   omologato → voti delle partite del turno con la formula scelta → formazioni effettive → risultati degli scontri →
   omologazione con quella formula. **Nessuna notifica** (né di correzione né altro).
5. **Solo turni finiti**: partite in corso o non ancora giocate non si ricalcolano (`canRecalc=false` con
   `blockedReason` in italiano). Un solo ricalcolo alla volta (blocco, come «Ricalcola storico»); se un altro
   ricalcolo è già in corso il server rifiuta con un messaggio chiaro (409).
6. **Motivo obbligatorio**, registrato con chi, quando, lega, turno, formula di partenza e di arrivo, esito
   (tabella nuova `round_formula_recalcs`, migrazione Alembic).
7. **Nessuna chiamata al fornitore**: si usano le statistiche già salvate.
8. **La scheda calciatore segue la formula del turno della lega.** Il voto e il fantavoto di ogni partita, la «Media
   voto», la «Media fantacalcio» e la riga della stagione in corso dello storico (tutti fatti con gli stessi voti per
   partita) vengono dalla formula del turno di QUELLA lega che contiene la partita (`formula_version_for_round`): dopo
   un ricalcolo con `beta-v0.2` il voto cambia, tornando a `beta-v0.1` torna esattamente com'era. Senza lega nel
   contesto, per una partita che non sta in nessun turno della lega o in un turno non omologato vale la formula
   predefinita. Dettagli e tabella «dove si vede il voto» sotto, in «Scheda calciatore».
9. **Restano sulla formula predefinita (`beta-v0.1`) le letture globali, senza lega**: tabella dello storico della
   carriera (`athlete_season_stats`), tabella materializzata `athlete_market_values`, statistiche della stagione e
   formazioni IA. **Dal 6/12 la «Media voto» della stagione in corso (`seasonAverage`) E il Valore di mercato
   (`marketValue`) di listone, mercato, scambi, dirette e scheda seguono la formula della LEGA**, come la scheda
   calciatore (stessa funzione, `fantasy_ratings.league_votes.league_season_samples`): così scheda e listone dicono lo
   stesso numero in ogni lega. Il Valore si rifà con `market.valuation.compute_valuations` partendo dalle medie già
   materializzate (`components_json`), cambiando solo la stagione in corso dei calciatori con voti di una formula
   diversa (percentili del ruolo ricalcolati su tutto il listone; una lettura sola, nessuna per calciatore; solo per le
   leghe non sulla predefinita, le altre non cambiano di un credito). Le stagioni passate restano quelle del fornitore. Turno omologato = formula dell'omologazione; altrimenti la variante della lega. La media «25/26» di ripiego
   (stagione scorsa) resta quella del fornitore.

## Percorsi (permesso `global:operate`)

Vedi l'intestazione di `roundRecalc.ts`. Percorsi statici (`/turni/ricalcolo/turni`, `/turni/ricalcolo/registro`)
dichiarati PRIMA di `/turni/ricalcolo/{jobId}` (altrimenti «turni» e «registro» sarebbero letti come un job).

- `GET /admin/formule`: le formule con `version`, `label`, `description`, `introducedOn`, `isDefault` (la formula
  predefinita globale, NON quella dei turni nuovi di una lega: vedi `leagueFormulaVersion` qui sotto).
- `GET /admin/turni/ricalcolo/turni?leagueId=`: elenco dei turni da scegliere. Con `leagueId` una riga per turno;
  senza, i turni delle leghe attive raggruppati per finestra reale di partite (una riga = stesso turno reale,
  `roundIds` di tutte le leghe, `leaguesCount`, `formulaVersion` = `"mixed"` se le leghe differiscono). Ordine:
  **prima i turni ricalcolabili (`canRecalc=true`), poi gli altri (grigi), ognuno dei due gruppi dal più recente**
  (finestra di partite, dalla più recente). Così i turni futuri grigi non coprono quelli che si possono ricalcolare.
  `calculatedAt` = ultima omologazione/ricalcolo. Dettagli nelle «Scelte del server».
  Accanto a `rounds`, `leagueFormulaVersion`: con `leagueId` la formula che la lega usa per i turni nuovi (quella
  della sua variante, `leagues.rating_variant_code`, es. `beta-v0.2` per la variante C), senza `leagueId` `null`. La
  finestra segna «in uso per i turni nuovi» solo quella formula (`isFormulaInUseForNewRounds`); con «Tutte le leghe
  attive» nessuna (correzione del 11/12/2026: prima segnava `isDefault`, sbagliato per le leghe con la variante C).
- `POST /admin/turni/ricalcolo` `{roundIds, formulaVersion, reason}` → `{jobId, status, message}` (task Celery con
  progresso, come «Ricalcola storico»). Il messaggio dice il numero con singolare e plurale giusti («Ricalcolo avviato
  per 1 turno.», «… per 2 turni.»; lo stesso nell'avanzamento e nel risultato: «1 turno considerato: 1 ricalcolato,
  0 falliti.»). Errori: 422 se il motivo è vuoto, mancante o fatto di soli spazi, con `message` «Indica il motivo del
  ricalcolo.» e `code` `recalc_reason_required` (stesso formato `{message, code}` degli altri 422 del percorso, non il
  generico «Dati non validi: reason.»); 422 se nessun turno o un id non valido (validazione, `validation_error`), un
  turno che non esiste (`round_not_found`), formula sconosciuta (`unknown_formula`); 409 se un altro
  ricalcolo è in corso (`round_recalc_already_running`); 503 se Redis non risponde (`round_recalc_lock_unavailable`);
  502 se il lavoro non si riesce a mettere in coda.
- `GET /admin/turni/ricalcolo/{jobId}`: progresso e risultato (`roundsConsidered`, `roundsRecalculated`,
  `roundsFailed`, `leagues`, `errors`); 404 `round_recalc_job_not_found` se non esiste o è scaduto (1 ora).
  Ogni voce di `errors` ha SOLO le chiavi `leagueName`, `roundNumber` (come testo) e `message` (italiano semplice).
- `GET /admin/turni/ricalcolo/registro?leagueId=&limit=`: ultimi ricalcoli, dal più recente (`limit` 1–200,
  predefinito 50). Ogni voce ha anche `roundId` (il turno di lega ricalcolato, `null` solo se non esiste più).

## Scelte del server

### Cosa fa un turno, passo per passo

Una sottotransazione per turno di lega (`recalc_round_formula`, dentro `recalc_rounds_formula`):

1. blocca la riga del turno (`FOR UPDATE`, come il calcolo normale) e controlla che sia ricalcolabile;
2. se è omologato: `apply_round_correction(reason, notify=False)` (audit con motivo, nessuna notifica «Correzione»);
3. voti delle partite del turno con la formula scelta, **per lega** (come il calcolo normale): per ogni partita che ha
   statistiche e NON ha ancora righe `PlayerMatchRating` di quella lega e di quella formula si chiama
   `compute_fixture_ratings(config=formula scelta, league_id=lega)`; le partite che le hanno GIÀ si usano così come
   sono, senza ricalcolare né sovrascrivere (vedi «Il ritorno riusa i voti salvati»). I voti delle altre formule, a
   cominciare da quella di partenza, non si toccano mai;
4. `compute_round_effective_lineups(formula_version=…)` e `compute_round_results(formula_version=…)` (aggiorna anche la
   classifica della lega); un turno segnaposto «Lega creata dopo questo turno» salta i risultati (non ha scontri);
5. `homologate_round(formula_version=…, notify=False)`: scrive `homologation_formula_version`, audit con origine
   `formula_recalc`.

Se un passo fallisce, tutta la sottotransazione si annulla: **il turno resta com'era** (omologato con la formula di
prima, risultati e classifica invariati, nessun voto nuovo scritto). Il fallimento va in `errors` e nel registro come
`failed`; gli altri turni continuano. Dopo ogni turno c'è un commit.

Un turno che dopo il ricalcolo non si può richiudere (uno scontro senza formazione) è un fallimento: il ricalcolo non
inventa formazioni (per quello c'è «Ricalcola storico»).

### Il ritorno riusa i voti salvati

Difetto trovato in prova sul dev (turno 12 di una lega QA, andata `beta-v0.2`, ritorno `beta-v0.1`): al ritorno il
servizio rifaceva anche i voti `beta-v0.1` dalle statistiche e dagli eventi di adesso, cambiati dopo il calcolo
originale, e sovrascriveva quelli salvati: 2 scontri su 4 con punti diversi di 0,5 e 4 squadre con fantapunti diversi in
classifica. Ora la regola è questa:

- **Chi ha già i voti non li rifà.** Per ogni partita del turno si guarda se esistono righe `PlayerMatchRating` con
  quella partita, quella formula e QUELLA lega (le righe di lega e quelle globali, `league_id` vuoto, sono due insiemi
  separati, come in `compute_fixture_ratings` e nelle letture dei punteggi). Se ci sono, restano com'erano: stessi
  valori e stesso `updated_at`. Funzione: `fantasy_ratings.service.fixtures_with_saved_ratings`.
- **Si calcolano solo le partite senza voti di quella formula**: la prima andata con una formula nuova, oppure una
  partita aggiunta al turno dopo. Il registro lo dice nel messaggio («Voti: 1 partita calcolata, 1 riusata.»).
- **I voti della formula di partenza non si toccano mai.**
- **Il resto del ricalcolo legge solo i voti salvati**: le formazioni effettive (`compute_round_effective_lineups`: chi
  ha giocato = righe `eligible` di quella formula), i punti e i risultati degli scontri (`compute_round_results`: somma
  dei `fantasy_score`), la classifica (rifatta dagli scontri chiusi) e l'omologazione non ricalcolano nessun voto. Con
  gli stessi voti e le stesse formazioni di partenza i punti dopo il ritorno sono quelli di prima dell'andata.
- **`refresh_ratings: bool = False`** (parametro di `recalc_rounds_formula` e `recalc_round_formula`, SOLO uso interno):
  con `True` i voti si ricalcolano sempre dalle statistiche di adesso, come faceva il ricalcolo prima di questa regola.
  Non è esposto da `POST /admin/turni/ricalcolo` né dal lavoro Celery `fantasy_turns.recalc_rounds_formula`: ovunque
  vale `False`.
- Per rifare i voti dalle statistiche di adesso resta «Ricalcola storico» (e la correzione puntuale del turno), che non
  sono cambiati.
- Limite noto: se di un turno esistono solo voti globali (nessuna riga di quella lega, caso che il calcolo normale del
  turno non produce) la formula si calcola per la lega la prima volta e da lì in poi i suoi voti restano fissi.

### Nessuna notifica

`apply_round_correction` e `homologate_round` hanno un parametro `notify` (predefinito `True`: «Ricalcola storico» e le
correzioni puntuali non cambiano). Con `notify=False` spariscono la notifica «Correzione», la notifica «Turno
omologato» **e l'apertura del turno successivo** (che avvisa gli iscritti): rifare un calcolo vecchio non fa avanzare
la lega. Il resto dell'omologazione (audit, chiusura della stagione se è l'ultimo turno) funziona come sempre.

### Quali turni si possono ricalcolare

`canRecalc=true` solo se il turno ha partite, **tutte finite** (`FT`, `AET`, `PEN`) e con le **statistiche definitive**
di tutte e due le squadre. Altrimenti `canRecalc=false` e `blockedReason`:

| Caso | `status` | `blockedReason` |
| --- | --- | --- |
| Turno saltato | `skipped` | «Turno saltato: non ha partite da ricalcolare.» |
| Partite in corso o in parte giocate | `in_progress` (o `homologated` se già omologato) | «Ci sono partite in corso o ancora da giocare: si ricalcolano solo i turni finiti.» |
| Nessuna partita iniziata | `open` / `upcoming` | «Il turno non è ancora stato giocato: si ricalcolano solo i turni finiti.» |
| Partite finite ma statistiche mancanti | `provisional` / `homologated` | «Mancano le statistiche definitive di alcune partite.» |
| Turno senza partite | `upcoming` | «Il turno non ha partite da ricalcolare.» |

Un turno finito ma non ancora omologato (`provisional`) si può ricalcolare: il ricalcolo lo omologa con la formula
scelta (nel registro `fromVersion` è `null`). Lo stesso controllo vale anche al momento del lavoro (il server non si
fida dell'elenco): un turno diventato non ricalcolabile finisce in `errors` e nel registro come `failed`.

### Un solo ricalcolo alla volta

Chiave Redis `fantasy_turns:round_formula_recalc:lock` (`SET NX` con scadenza di 1 ora, come `turni_batch.py`), prenotata
da chi mette in coda il lavoro e rilasciata dal lavoro a fine corsa (comunque finisca); se il lavoro non parte la
rilascia subito il percorso. Se la chiave c'è: 409 con «Un ricalcolo dei turni è già in corso: aspetta che finisca.»;
se Redis non risponde: 503 (senza blocco non si esclude il doppio lancio). Non si accende insieme a «Esegui tutti» e
«Ricalcola storico»: sono blocchi diversi.

### Elenco dei turni e raggruppamento

- **Con `leagueId`**: una riga per turno di quella lega (di qualunque stato della lega, anche conclusa), chiave
  `round:<id>`. Compaiono anche i turni saltati o non ancora giocati (grigi, con il motivo). Ordine: prima i turni
  ricalcolabili, poi i grigi, ognuno dei due gruppi dal più recente.
- **Senza `leagueId`**: i turni delle leghe **attive**, raggruppati per **finestra reale di partite**: primo e ultimo
  calcio d'inizio delle partite (non escluse) del turno, al minuto. Una riga = chiave `window:<inizio>_<fine>` con i
  `roundIds` di tutte le leghe che hanno quel turno reale. È il raggruppamento più semplice e robusto perché non
  dipende dal numero del turno (che può differire fra leghe) né dalla finestra salvata sul turno (legata alla lega):
  due leghe con competizioni diverse hanno partite diverse e quindi righe diverse, e una riga non mescola mai partite
  diverse. Un turno senza partite si raggruppa per la finestra del turno.
- **Riga di gruppo**: `canRecalc` solo se lo sono tutti i suoi turni (`blockedReason` = il primo motivo trovato);
  `status` = quello del turno meno avanzato (`skipped` < `upcoming` < `open` < `in_progress` < `provisional` <
  `homologated`); `formulaVersion` = la formula comune dei turni omologati, `null` se nessuno lo è, `"mixed"` se
  differiscono (anche un turno omologato accanto a uno non omologato); le righe sono ordinate come sopra (prima le
  ricalcolabili, poi le grigi, ognuno dei due gruppi dal più recente); `roundNumber` = il numero se è uguale in tutte
  le leghe, altrimenti `null` con `label` «Turno 12/13»; `calculatedAt` = il più recente fra omologazione e
  ricalcolo; `windowStart`/`windowEnd` = primo/ultimo calcio d'inizio.
- Una lega che si conclude (ultimo turno omologato, dopo un ricalcolo o no) sparisce dall'elenco «tutte le leghe»
  (solo attive) ma resta nell'elenco con `leagueId`.

### Registro (`round_formula_recalcs`)

Una riga per turno di lega e per ricalcolo, ok o fallito: `at`, `actor_user_id`, `league_id`, `round_id` (resta `null`
se il turno viene eliminato), `round_number`, `from_version` (formula con cui il turno risultava omologato, `null` se
non lo era), `to_version`, `reason`, `status` (`ok`/`failed`), `message`. `actorName` è il nome pubblico
dell'operatore («Operatore» se l'utente non esiste più).

### Scheda calciatore

`GET /leagues/{leagueId}/calciatori/{athleteId}` (`fantasy_teams/athlete_card.py`). La scheda è sempre letta nel
contesto di una lega.

- **Formula di ogni partita.** `fantasy_ratings.round_formula.formula_versions_for_fixtures(session, leagueId,
  fixtureIds)` trova, per ogni partita finita del calciatore, il turno della lega che la contiene (collegamento
  attivo, non escluso) e passa da `formula_version_for_round`. Una sola lettura per tutte le partite. Turno
  omologato → la sua formula; turno non omologato (anche riaperto da una correzione), partita fuori da ogni turno
  della lega, partita tolta dal turno, oppure nessuna lega → formula predefinita.
- **Un solo voto per partita**, regola di sempre ma ora solo fra le righe della formula scelta per quella partita: il
  voto (`display`) e il fantavoto (`fantasy_score`) più alti fra tutte le righe (lega, altre leghe, globale). **Se per
  quella formula non esiste nessuna riga** (voti non ancora calcolati) si ripiega, per quella partita, sulla
  predefinita: il voto non sparisce e `formulaVersion` dice la formula usata davvero.
- **Voto LIVE** (partita in corso): com'è, formula predefinita, riga della lega o globale. Un turno in corso non è
  omologato e la partita non entra nelle medie.
- **Risposta, solo campi nuovi** (nessun campo esistente cambia): `seasonStats.matchRatings[]`, una voce per ogni partita
  finita con minuti (le stesse di `seasonStats.matches`), dalla più recente: `fixtureId`, `kickoffAt`, `rating`
  (voto, `null` se non c'è), `fantasyScore`, `formulaVersion` (testo, per esempio `beta-v0.2`, sempre valorizzato).
  `averageRating` e `fantasyAverage` sono fatti con questi stessi voti. Tipi in `packages/contracts/src/leagues.ts`
  (`AthleteCardMatchRating`, campi opzionali per i server più vecchi).
- **Riga della stagione in corso dello storico** (`career`, `isCurrent`): l'app mostra la «Media voto» di quella riga al
  posto di `seasonStats`, quindi se almeno una partita non è sulla formula predefinita le sue tre cifre costruite sui
  voti (`averageRating`, `votes`, `fantasyAverage`) si rifanno con gli stessi voti per partita (per club e
  competizione). Se tutte le partite sono sulla predefinita la riga resta esattamente quella della tabella. La tabella
  `athlete_season_stats` e il listone non cambiano mai.
- **Resta predefinito** anche dentro la scheda: le righe delle stagioni passate. `seasonAverage` (la «Media voto» della
  stagione in corso, `isCurrent: true`) e `marketValue` seguono invece la formula della lega, come
  `seasonStats.averageRating` (dal 6/12; prima restavano sulla predefinita e potevano differire, es. 7,50 contro 7,58).

Dove un utente vede il voto di un calciatore e quale formula segue:

| Dove | Formula | Come |
| --- | --- | --- |
| Formazione (voti del turno) | del turno | `round_scores.compute_round_athlete_scores` (`fantasy_lineups/service.py`) |
| Scontro diretto, dettaglio dello scontro («Partita») e totali | del turno | `round_scores` (`leagues/h2h_matchday_service.py`), `scoring_service` |
| Sostituzioni e formazioni effettive | del turno | `substitution_service` |
| Scheda calciatore: voto e fantavoto per partita, «Media voto», «Media fantacalcio» | del turno della lega, partita per partita | `formula_versions_for_fixtures` |
| Scheda calciatore: riga della stagione in corso dello storico | come sopra se una partita non è sulla predefinita | `_career_with_league_formulas` |
| Scheda calciatore: voto live | predefinita | riga della lega o globale |
| Scheda calciatore: righe delle stagioni passate | predefinita (globali) | tabelle materializzate |
| Listone, mercato, scambi, dirette e scheda: `seasonAverage` della stagione in corso e `marketValue` | della lega (turno omologato: quella dell'omologazione) | `market.valuation_service.load_market_info` → `league_season_samples` (poche letture, nessuna per calciatore; nessuna in più se la lega è sulla predefinita) |
| Storico della carriera (tabella) | predefinita (globale, senza lega) | `athlete_season_stats` |
| Statistiche della stagione | predefinita (globale) | `current_season` |
| Formazioni dell'allenatore IA (forma recente) | predefinita | `fantasy_lineups.ai_service` |
| Assistente (funzioni sul calciatore) | predefinita | `ai_assistant.feature_store` |
| Elenco voti di una partita (operatore, `/fantasy-ratings/fixtures/{id}`) | predefinita (strumento di controllo) | `FantasyRatingService.list_for_fixture` |

## Formula `beta-v0.2` (variante C)

Parametri e logica: quelli di `fantasy_ratings/simulation.py`, ora in funzioni pure condivise
(`fantasy_ratings/variant_rules.py`): il motore (`stricter_formula.py`) e la simulazione chiamano le stesse
funzioni, così non possono divergere. Precisione dei passaggi rispetto a un perno con tetto ±0,5 e almeno 20
passaggi; risultato della squadra ±0,25/±0,5 con almeno 30 minuti e −0,25 per P/D con 3+ gol subiti; malus dribbling
subiti −0,06 (max 0,5), duelli persi −0,03 (max 0,6), rigore causato −0,5; tetto +2,0 alle componenti positive.

Il **perno è FISSO** (0,82 per difensori e centrocampisti): sta nella configurazione della formula
(`BETA_V0_2["stricter_rules"]["pass_accuracy_pivots"]` in `fantasy_ratings/config.py`), non si calcola dai dati, ed è
da ritarare con la lettura delle mediane vere del pilota (l'anteprima le mostrerà). Il risultato della squadra usa i
gol della partita solo a partita finita. Test «d'oro»: il motore con `beta-v0.2` dà gli stessi voti di
`simulate(row, "c", pivots)` sugli stessi dati (casi per ruolo, sotto i 20 passaggi, sotto i 30 minuti, 3+ gol subiti,
rigore causato, tetto +2,0, e su una partita vera).

## Schermate (sito e app, stessi nomi)

- Pannello operatore › Turni: pulsante **«Ricalcola turno»** nelle azioni dei turni (tutte le leghe) e su ogni
  lega (solo quella).
- Finestra «Ricalcola turno»: **scelta della formula** con una scheda per formula (`formulaChoiceTitle`: nome,
  versione e data di creazione; la formula predefinita segnata «in uso per i turni nuovi»), **elenco dei turni**
  (`recalcRoundLine`: con quale formula e quando sono stati calcolati; righe non ricalcolabili grigie con il motivo),
  **motivo**, conferma «Sei sicuro?» (`roundRecalcConfirmation`), avanzamento e risultato, **registro** dei ricalcoli
  della lega (o di tutte).
- Dopo un ricalcolo la lista si ricarica: la riga mostra la nuova formula e la data.
- **Sito, come è fatta la finestra** (verifica grafica del 2/12): di serie l'elenco mostra **solo i turni ricalcolabili**;
  il pulsante «Mostra anche i turni non ricalcolabili (N)» / «Nascondi i turni non ricalcolabili» (`visibleRecalcRounds`,
  `recalcBlockedToggleLabel`) apre anche i grigi, e «Scegli tutti» sceglie solo i ricalcolabili che si vedono. La
  finestra è una colonna: **titolo e ✕ in cima, «Motivo», «Ricalcola con…» e «Chiudi» nel piede**, scorre solo il corpo
  (formule, turni, registro); il piede non è `fixed`, così a telefono non copre la tastiera. Il focus resta dentro la
  finestra (Tab e Maiusc+Tab girano, Esc la chiude, alla chiusura torna al pulsante che l'ha aperta: vale per tutte le
  finestre del sito, `Modal` di `@fantappero/ui`). Se formule, turni e registro non arrivano c'è **un solo riquadro**
  («Non riesco a caricare i dati», `loadErrorTitle` / `loadErrorMessage`) con un solo «Riprova»; se manca una cosa sola, il
  riquadro è al suo posto. Chiudere con un motivo già scritto chiede conferma («Chiudere senza ricalcolare?»).
- **Scheda calciatore, «Voti per partita»** (sito): prima della «Carriera», una riga per partita dalla più recente con
  Data (GG/MM/AAAA), Voto e Fantavoto da `seasonStats.matchRatings`; «formula nuova» accanto alle partite che non sono di
  `beta-v0.1`; le ultime 8 con «Mostra tutte»; senza voti nessuna sezione.
