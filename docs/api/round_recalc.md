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
   turni nuovi (`isDefault`). `beta-v0.2` («Nuova formula (variante C)», creata il 01/12/2026) è la variante C della
   simulazione (`fantasy_ratings/simulation.py`) portata nel motore dei voti. **La nuova formula NON diventa quella
   predefinita**: si applica solo con «Ricalcola turno».
2. **I voti di ogni formula restano salvati** uno accanto all'altro (`player_match_ratings.formula_version`). Tornare
   indietro = rifare il ricalcolo con la formula precedente.
3. **Una sola funzione decide la formula di un turno**: `formula_version_for_round(session, fantasy_round)`
   (turno omologato → la sua `homologation_formula_version`; altrimenti la formula predefinita). Oggi non c'è nessuna
   scelta per lega, ma tutti i punti che mostrano o sommano voti di un turno passano da lì, così in futuro basta
   aggiungere in quella funzione «la formula scelta dalla lega» senza toccare altro.
4. **Ricalcolo = riapri, ricalcola, richiudi.** Per ogni turno scelto: correzione (riapertura con motivo) se
   omologato → voti delle partite del turno con la formula scelta → formazioni effettive → risultati degli scontri →
   omologazione con quella formula. **Nessuna notifica** (né di correzione né altro).
5. **Solo turni finiti**: partite in corso o non ancora giocate non si ricalcolano (`canRecalc=false` con
   `blockedReason` in italiano). Un solo ricalcolo alla volta (blocco, come «Ricalcola storico»); se un altro
   ricalcolo è già in corso il server rifiuta con un messaggio chiaro (409).
6. **Motivo obbligatorio**, registrato con chi, quando, lega, turno, formula di partenza e di arrivo, esito
   (tabella nuova `round_formula_recalcs`, migrazione Alembic).
7. **Nessuna chiamata al fornitore**: si usano le statistiche già salvate.
8. **Medie voto delle schede calciatore, formazioni IA e statistiche della stagione**: restano sulla formula
   predefinita (`beta-v0.1`), tranne la somma dei punti di un turno, che usa la formula del turno.

## Percorsi (permesso `global:operate`)

Vedi l'intestazione di `roundRecalc.ts`. Percorsi statici (`/turni/ricalcolo/turni`, `/turni/ricalcolo/registro`)
dichiarati PRIMA di `/turni/ricalcolo/{jobId}` (altrimenti «turni» e «registro» sarebbero letti come un job).

- `GET /admin/formule`: le formule con `version`, `label`, `description`, `introducedOn`, `isDefault`.
- `GET /admin/turni/ricalcolo/turni?leagueId=`: elenco dei turni da scegliere. Con `leagueId` una riga per turno;
  senza, i turni delle leghe attive raggruppati per finestra reale di partite (una riga = stesso turno reale,
  `roundIds` di tutte le leghe, `leaguesCount`, `formulaVersion` = `"mixed"` se le leghe differiscono). Ordine:
  dal più recente. `calculatedAt` = ultima omologazione/ricalcolo. Dettagli nelle «Scelte del server».
- `POST /admin/turni/ricalcolo` `{roundIds, formulaVersion, reason}` → `{jobId, status, message}` (task Celery con
  progresso, come «Ricalcola storico»). Errori: 422 se motivo vuoto o fatto di soli spazi, nessun turno, un id non
  valido o di un turno che non esiste (`round_not_found`), formula sconosciuta (`unknown_formula`); 409 se un altro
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
3. `compute_fixture_ratings(config=formula scelta, league_id=lega)` per ogni partita del turno con statistiche: voti
   **per lega** (come il calcolo normale), idempotente per versione, i voti delle altre formule non si toccano;
4. `compute_round_effective_lineups(formula_version=…)` e `compute_round_results(formula_version=…)` (aggiorna anche la
   classifica della lega); un turno segnaposto «Lega creata dopo questo turno» salta i risultati (non ha scontri);
5. `homologate_round(formula_version=…, notify=False)`: scrive `homologation_formula_version`, audit con origine
   `formula_recalc`.

Se un passo fallisce, tutta la sottotransazione si annulla: **il turno resta com'era** (omologato con la formula di
prima, risultati e classifica invariati, nessun voto nuovo scritto). Il fallimento va in `errors` e nel registro come
`failed`; gli altri turni continuano. Dopo ogni turno c'è un commit.

Un turno che dopo il ricalcolo non si può richiudere (uno scontro senza formazione) è un fallimento: il ricalcolo non
inventa formazioni (per quello c'è «Ricalcola storico»).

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
  `round:<id>`, ordinata dal più recente. Compaiono anche i turni saltati (grigi, con il motivo).
- **Senza `leagueId`**: i turni delle leghe **attive**, raggruppati per **finestra reale di partite**: primo e ultimo
  calcio d'inizio delle partite (non escluse) del turno, al minuto. Una riga = chiave `window:<inizio>_<fine>` con i
  `roundIds` di tutte le leghe che hanno quel turno reale. È il raggruppamento più semplice e robusto perché non
  dipende dal numero del turno (che può differire fra leghe) né dalla finestra salvata sul turno (legata alla lega):
  due leghe con competizioni diverse hanno partite diverse e quindi righe diverse, e una riga non mescola mai partite
  diverse. Un turno senza partite si raggruppa per la finestra del turno.
- **Riga di gruppo**: `canRecalc` solo se lo sono tutti i suoi turni (`blockedReason` = il primo motivo trovato);
  `status` = quello del turno meno avanzato (`skipped` < `upcoming` < `open` < `in_progress` < `provisional` <
  `homologated`); `formulaVersion` = la formula comune dei turni omologati, `null` se nessuno lo è, `"mixed"` se
  differiscono (anche un turno omologato accanto a uno non omologato); `roundNumber` = il numero se è uguale in tutte
  le leghe, altrimenti `null` con `label` «Turno 12/13»; `calculatedAt` = il più recente fra omologazione e
  ricalcolo; `windowStart`/`windowEnd` = primo/ultimo calcio d'inizio.
- Una lega che si conclude (ultimo turno omologato, dopo un ricalcolo o no) sparisce dall'elenco «tutte le leghe»
  (solo attive) ma resta nell'elenco con `leagueId`.

### Registro (`round_formula_recalcs`)

Una riga per turno di lega e per ricalcolo, ok o fallito: `at`, `actor_user_id`, `league_id`, `round_id` (resta `null`
se il turno viene eliminato), `round_number`, `from_version` (formula con cui il turno risultava omologato, `null` se
non lo era), `to_version`, `reason`, `status` (`ok`/`failed`), `message`. `actorName` è il nome pubblico
dell'operatore («Operatore» se l'utente non esiste più).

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
