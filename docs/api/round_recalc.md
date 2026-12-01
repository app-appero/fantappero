# Ricalcola turno con una formula a scelta (1.6)

Richiesta di Rosario, 1/12/2026: «possiamo applicare la variante C e ricalcolare il turno precedente, ma poter
tornare indietro? … nel ricalcola turno la data della formula … non cancellare quella attuale ma creiamo una variante
nuova, magari più in là una lega potrà scegliere la variante di calcolo».

Il patto dei dati (tipi, percorsi, testi italiani) è in `packages/contracts/src/roundRecalc.ts`: server, sito e app
lo usano tale e quale. Questo documento dice cosa deve fare il server e cosa mostrano le schermate.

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
   `blockedReason` in italiano). Un solo ricalcolo alla volta (blocco, come «Ricalcola storico»); se c'è un blocco di
   partite in corso il server rifiuta con un messaggio chiaro.
6. **Motivo obbligatorio**, registrato con chi, quando, lega, turno, formula di partenza e di arrivo, esito
   (tabella nuova `round_formula_recalcs`, migrazione Alembic).
7. **Nessuna chiamata al fornitore**: si usano le statistiche già salvate.
8. **Medie voto delle schede calciatore, formazioni IA e sostituzioni**: restano sulla formula predefinita
   (`beta-v0.1`), tranne la somma dei punti di un turno, che usa la formula del turno.

## Percorsi (permesso `global:operate`)

Vedi l'intestazione di `roundRecalc.ts`. Percorsi statici (`/turni/ricalcolo/turni`, `/turni/ricalcolo/registro`)
dichiarati PRIMA di `/turni/ricalcolo/{jobId}`.

- `GET /admin/formule`: le formule con `version`, `label`, `description`, `introducedOn`, `isDefault`.
- `GET /admin/turni/ricalcolo/turni?leagueId=`: elenco dei turni da scegliere. Con `leagueId` un turno per riga;
  senza, i turni delle leghe attive raggruppati per finestra reale di partite (una riga = stesso turno reale,
  `roundIds` di tutte le leghe, `leaguesCount`, `formulaVersion` = `"mixed"` se le leghe differiscono). Ordine:
  dal più recente. `calculatedAt` = ultima omologazione/ricalcolo.
- `POST /admin/turni/ricalcolo` `{roundIds, formulaVersion, reason}` → `{jobId, status, message}` (task Celery con
  progresso, come «Ricalcola storico»); 422 se motivo vuoto, formula sconosciuta o nessun turno.
- `GET /admin/turni/ricalcolo/{jobId}`: progresso e risultato (`roundsConsidered`, `roundsRecalculated`,
  `roundsFailed`, `leagues`, `errors`).
- `GET /admin/turni/ricalcolo/registro?leagueId=&limit=`: ultimi ricalcoli, dal più recente.

## Formula `beta-v0.2` (variante C)

Parametri e logica: quelli di `fantasy_ratings/simulation.py` (precisione dei passaggi rispetto alla mediana del
ruolo con perno FISSO 0,82 per D e C, tetto ±0,5, almeno 20 passaggi; risultato della squadra ±0,25/±0,5 con almeno
30 minuti e −0,25 per P/D con 3+ gol subiti; malus dribbling subiti −0,06 (max 0,5), duelli persi −0,03 (max 0,6),
rigore causato −0,5; tetto +2,0 alle componenti positive). Il perno fisso è un parametro di configurazione da
ritarare con la lettura delle mediane vere del pilota (l'anteprima le mostrerà). Test «d'oro»: il motore con
`beta-v0.2` deve dare gli stessi voti di `simulate(row, "c", pivots)` sugli stessi dati.

## Schermate (sito e app, stessi nomi)

- Pannello operatore › Turni: pulsante **«Ricalcola turno»** nelle azioni dei turni (tutte le leghe) e su ogni
  lega (solo quella).
- Finestra «Ricalcola turno»: **scelta della formula** con una scheda per formula (`formulaChoiceTitle`: nome,
  versione e data di creazione; la formula predefinita segnata «in uso per i turni nuovi»), **elenco dei turni**
  (`recalcRoundLine`: con quale formula e quando sono stati calcolati; righe non ricalcolabili grigie con il motivo),
  **motivo**, conferma «Sei sicuro?» (`roundRecalcConfirmation`), avanzamento e risultato, **registro** dei ricalcoli
  della lega (o di tutte).
- Dopo un ricalcolo la lista si ricarica: la riga mostra la nuova formula e la data.
