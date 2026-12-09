# Formazione, moduli, lock progressivo, panchina, tre mosse, copia, bozze e rinvii — EP06-02 / EP06-03 / EP06-04 / EP06-05 / EP06-06 / EP06-07

| Metadato | Valore |
| --- | --- |
| Card | EP06-02, EP06-03, EP06-04, EP06-05, EP06-06, EP06-07 |
| Modulo | `backend/src/fantasy_lineups/` |
| Dipendenze | EP04-05 (fixture/kickoff), EP05-05 (rosa P–D–C–A), EP06-01 (turno e cutoff) |
| FR | FR-FOR-01, FR-FOR-02 (tre mosse), FR-TUR-02 (lock per-calciatore), FR-SUB-01 (panchina e subentri) |

## Ruolo

Consente al fantallenatore di **schierare una formazione valida** per un turno europeo
aperto, scegliendo uno dei **sette moduli** e rispettando i vincoli **P–D–C–A**.

**EP06-03** applica il lock **progressivo per kickoff**: si bloccano solo i calciatori
la cui partita reale è già iniziata. I calciatori con kickoff futuro restano
modificabili. Il timestamp **server UTC** è autorevole; il client può validare in
anticipo ma il server resta decisivo.

**EP06-04** rende la **panchina ordinata** (priorità di ingresso) e definisce il motore
puro di **fino a 5 sostituzioni automatiche** (limite configurabile 0–5 per lega,
`league_rules.max_automatic_substitutions`, EP07-04): un panchinaro con voto subentra
al primo titolare **dello stesso ruolo** senza voto, camminando l'ordine di panchina.
Il modulo resta valido perché il cambio è sempre a parità di ruolo. La risoluzione
contro i voti reali (EP07-02) ed il salvataggio della formazione effettiva per turno
sono **EP07-04**: vedi [`fantasy_lineups_effective.md`](./fantasy_lineups_effective.md).

**EP06-05** registra le **tre mosse tattiche** del turno. Dopo la formazione iniziale,
ogni salvataggio confermato che modifica slot o ordine di panchina **nella finestra
progressiva** (almeno un calciatore già bloccato al kickoff) consuma **una** mossa.
Il quarto tentativo è rifiutato. Le sostituzioni automatiche **non** consumano mosse.
Nessuna mossa è retroattiva: i calciatori bloccati non cambiano slot né posizione in
panchina. Una conferma composta (modulo + cambi sbloccati) vale **una** mossa.

Il motore regole puro (`fantasy_lineups/rules.py` + `@fantappero/contracts` `fantasyLineups`)
è condiviso tra API e UI.

**EP06-06** consente di **copiare la formazione precedente** e di **salvare una bozza**.
La copia è sempre rivalidata contro la rosa corrente e la disponibilità al kickoff
(UTC; kickoff simultanei, anche espressi in fusi diversi, si bloccano insieme).
I calciatori usciti dalla rosa vengono esclusi; quelli già locked non possono
diventare nuovi titolari. Il salvataggio bozza può essere incompleto e **non**
consuma mosse tattiche. Il server rifiuta copia e bozza fuori tempo (turno non
aperto o tentativo sui calciatori bloccati).

**EP06-07** ricalcola cutoff e lock quando una partita è rinviata o cambia orario.
Un rinvio **dopo** il kickoff già trascorso non sblocca il calciatore e non
rimborsa mosse tattiche. Un rinvio **prima** del fischio lascia il calciatore
modificabile e può slittare il cutoff. Kickoff simultanei, anche espressi in fusi
diversi, si confrontano in UTC.

La formazione è agganciata al **turno europeo** `(round_id, fantasy_team_id)`, non allo
scontro H2H: i matchup di calendario restano un dominio distinto.

## Moduli approvati

| Modulo | P | D | C | A |
| --- | --- | --- | --- | --- |
| 3-4-3 | 1 | 3 | 4 | 3 |
| 3-5-2 | 1 | 3 | 5 | 2 |
| 4-3-3 | 1 | 4 | 3 | 3 |
| 4-4-2 | 1 | 4 | 4 | 2 |
| 4-5-1 | 1 | 4 | 5 | 1 |
| 5-3-2 | 1 | 5 | 3 | 2 |
| 5-4-1 | 1 | 5 | 4 | 1 |

Regole: esattamente 11 titolari, un portiere titolare, panchina = resto della rosa
nell'ordine scelto, nessun duplicato, solo calciatori della propria rosa con ruolo
listone risolvibile. Rosa **Convalidata** obbligatoria.

## Cutoff di turno e lock per-calciatore

Il cutoff del turno resta il **primo kickoff** delle fixture attive (kickoff
simultanei → stesso istante). Non congela più l'intera formazione.

| Condizione | Effetto |
| --- | --- |
| Turno `scheduled` | Nessun salvataggio (`turn_not_open`) |
| Turno `skipped` | Nessun salvataggio (`turn_skipped`) |
| Turno `open` o `locked` | Salvataggio ammesso se i calciatori bloccati non cambiano slot né ordine di panchina |
| `now >= kickoff_at` (UTC) o status live/FT | Calciatore **bloccato** (`starter`/`bench` e posizione in panchina congelati) |
| Kickoff futuro, PST/CANC **prima** del kickoff originale, nessuna fixture nel turno | Calciatore **modificabile** |
| PST/CANC o orario spostato in avanti **dopo** `lock_latched_at` | Calciatore **resta bloccato** (nessun vantaggio retroattivo) |
| Prima formazione e calciatore già locked | Non può essere schierato titolare |

I panchinari bloccati sono **barriere**: gli altri non possono scavalcarli nell'ordine
e i nuovi panchinari restano dopo tutti i locked. Così non si ottiene un vantaggio
retroattivo dopo il fischio d'inizio. Kickoff simultanei (anche espressi in fusi
diversi, confrontati in UTC) si bloccano insieme.

Il club del calciatore si risolve da `role_assignments.club_id` (fallback
`squad_memberships` attive della stagione) e si abbina alla fixture attiva del
turno in cui quel club è casa o trasferta.

## Panchina e sostituzioni automatiche

Costante condivisa: `MAX_AUTOMATIC_SUBSTITUTIONS = 5` (limite massimo assoluto e
default). Configurabile per lega 0–5 (`league_rules.max_automatic_substitutions`,
EP07-04).

Algoritmo puro `resolveAutomaticSubstitutions` / `resolve_automatic_substitutions`:

1. Si percorre la panchina **nell'ordine salvato**.
2. Un panchinaro presente in `playedAthleteIds` (ha un voto eleggibile, EP07-02)
   cerca il primo titolare dello **stesso ruolo** assente da quel set e non
   ancora sostituito.
3. Si applicano al massimo `maxSubstitutions` cambi (standard 5). Oltre il
   limite i restanti panchinari sono saltati.
4. Un portiere entra solo al posto di un portiere; stesso vincolo per D/C/A.
5. Il modulo dell'XI effettivo resta quello schierato (cambio same-role).
6. Ogni panchinaro non utilizzato è restituito in `skipped` con un motivo
   (`not_eligible`, `role_unresolved`, `no_compatible_starter`, `limit_reached`).

Nessun fallback cross-ruolo in questa card. La risoluzione contro i voti reali
e la persistenza per turno sono in
[`fantasy_lineups_effective.md`](./fantasy_lineups_effective.md) (EP07-04).

## Panchina attiva (regola di gioco, non i cambi automatici)

Costanti condivise in `fantasy_lineups.rules`: `BENCH_ACTIVE_SIZE = 10` e
`BENCH_ACTIVE_ROLE_QUOTA = {P: 1, D: 3, C: 3, A: 3}` (somma 10). **Non** è
`maxAutomaticSubstitutions` (quello resta solo il numero di cambi
automatici, 0–5 per lega, invariato) — è un vincolo su **chi occupa i primi
10 posti** della panchina ordinata: oltre il 10° posto ("tribuna") qualunque
ruolo è libero.

`required[r] = min(quota[r], giocatori di ruolo r in panchina)`: una rosa
sbilanciata (es. solo 2 attaccanti rimasti fuori dagli undici titolari) non
può essere bloccata da una quota che richiede più giocatori di quel ruolo di
quanti ce ne siano in tutta la panchina — `required` si riduce di
conseguenza. Se la panchina ha meno di `BENCH_ACTIVE_SIZE` giocatori il
vincolo si applica a tutta la panchina (sempre soddisfatto per costruzione).

**Ordine a blocchi, non interlacciato**: sia la panchina attiva (i primi
`BENCH_ACTIVE_SIZE` posti) sia la tribuna (dall'11° in poi) sono a blocchi
di ruolo **P → D → C → A**, non ordinate per punteggio complessivo
attraverso i ruoli. L'ordine relativo *dentro* lo stesso ruolo segue
punteggio decrescente (motori IA/best-lineup) o l'ordine di panchina
esistente (`reorder_bench_for_active_roles`, puro riordino senza
punteggio). Un eventuale posto libero nella panchina attiva (somma
`required` < `BENCH_ACTIVE_SIZE`, rosa scarsa in un ruolo) resta per
punteggio/ordine esistente, qualunque ruolo — per definizione non ha un
ruolo da garantire.

| Dove | Comportamento |
| --- | --- |
| `evaluate_lineup` (salvataggio, `strict=True`) | Issue `bench_roles_invalid` se i primi 10 posti non coprono `required`. Messaggio in italiano con la quota fissa e il dettaglio di cosa manca, es. *"Nei primi 10 della panchina servono 1 portiere, 3 difensori, 3 centrocampisti e 3 attaccanti (mancano: 1 attaccante)."* |
| Bozza (`strict=False`) | **Non applicata**: la bozza resta salvabile incompleta. |
| `build_lineup_plan` (IA e "formazione migliore", `ai_selection.active_bench_order`) | Panchina attiva e tribuna a blocchi P→D→C→A come sopra; dentro ogni ruolo, punteggio decrescente (`_sort_key`, penalizza a zero infortunati/senza fixture). |
| `compute_best_lineup_respecting_locks` | La panchina già confermata non si riordina (lock safety); solo i **nuovi arrivi** si inseriscono negli slot attivi ancora scoperti, scelti per ruolo tra chi manca (stessa funzione `active_bench_order`, con quota/slot residui). |
| `copy_previous_lineup` | Riordino automatico (`reorder_bench_for_active_roles`, stabile, nessun punteggio: sposta solo l'ordine di chi è già in panchina, a blocchi P→D→C→A) quando non c'è un bloccato di mezzo. Con un bloccato il riordino è disattivato (rischierebbe di scavalcarlo, `evaluate_bench_order_lock` ha priorità) e la violazione resta segnalata come issue `bench_roles_invalid`. |
| `fallback_service` (formazione non salvata entro il turno) | Eredita il comportamento di `copy_previous_lineup`/draft usati internamente. Unica logica propria: un titolare squalificato lo sostituisce la panchina (`replace_suspended_starters`, 30/11, vedi «Titolari squalificati nelle formazioni del sistema»); a quote per ruolo invariate perché lo squalificato prende il posto in panchina di chi entra. |
| `leagues.h2h_matchday_service` (dettaglio scontro H2H, `H2HSideLineupResponse.bench`) | Legge l'ordine già salvato (`sort_order`): sempre conforme, perché garantito a monte dal salvataggio. Nessuna logica di riordino qui. |
| Import/seed (`devtools.seed_performance_scenario`) | La panchina inviata al vero endpoint di salvataggio è ricomposta a blocchi P→D→C→A prima dell'invio — altrimenti l'endpoint reale (più stretto del bypass UI usato da EP12-01) la rifiuterebbe. |

`MAX_AUTOMATIC_SUBSTITUTIONS` (0–5 per lega) resta un parametro
indipendente, non toccato da questa regola né usato per troncare la
panchina: nessun punto dell'API applica uno slice `[:5]` alla panchina.

`LineupContextResponse` espone `benchActiveSize` (int) e `benchRoleQuota`
(`{"P": 1, "D": 3, "C": 3, "A": 3}`) così la UI non li hardcoda.

## Tre mosse tattiche

Costante condivisa: `MAX_TACTICAL_MOVES = 3`.

Una **mossa** è un salvataggio confermato che cambia modulo, titolari o ordine di
panchina **dopo** che esiste una formazione iniziale e **almeno un** calciatore della
rosa è bloccato al kickoff. Kickoff simultanei (anche espressi in fusi diversi,
confrontati in UTC) aprono la finestra insieme.

| Condizione | Consuma mossa |
| --- | --- |
| Prima formazione (nessun salvataggio precedente) | No |
| Tutti i calciatori ancora sbloccati | No (formazione iniziale, FR-FOR-01) |
| Salvataggio identico alla versione corrente | No |
| Salvataggio con calciatori sbloccati dopo il primo lock | Sì (1), anche se composto |
| Sostituzioni automatiche (EP06-04) | No |
| Quarto salvataggio che cambierebbe la formazione | Rifiuto `tactical_moves_exhausted` |
| Tentativo su calciatore bloccato | Rifiuto `athlete_kickoff_locked` / `bench_order_locked` (nessun consumo) |

Ogni mossa applicata conserva `from_payload` / `to_payload` (modulo e liste), autore,
istante UTC e `sequence` 1–3.

## Regole contro il vantaggio a turno iniziato (pilota, 08/11/2026)

Scopo: nessuno deve poter usare ciò che sa già (il voto di chi ha giocato) per far entrare un
panchinaro o cambiare la formazione senza costo.

- **Chi di sicuro non prende il voto non entra tra i titolari**: indisponibilità confermata
  (qualsiasi tipo non «in dubbio», non solo infortunio/squalifica), nessuna partita nel turno,
  partita rinviata o annullata. Le indisponibilità valgono sempre; «nessuna partita» e
  «rinviata» dal primo blocco del turno. Vale su conferma e su bozza (`player_unavailable`).
  Chi era già titolare resta: il cambio automatico in quel caso è legittimo. Nel contesto il
  calciatore ha `selectionBlocked=true` e il motivo in `probableNote`.
  Il contesto ripete l'elenco in `unavailableAthleteIds` e, quando il motivo è tipizzato, in
  `unavailableReasons` (id calciatore → `fixture_moved`: il suo club ha la partita spostata
  dal fornitore fuori dalle date del turno, `docs/api/moved_fixtures.md`).
- **Formazione automatica al primo blocco**: appena un calciatore della rosa è bloccato, chi non
  ha una formazione confermata riceve subito quella automatica (bozza valida → turno
  precedente → vuota), alla prima lettura o modifica. Da lì la bozza non conta più e ogni cambio
  confermato costa una mossa. Dal primo blocco del turno vale anche la regola di inizio turno
  (chi non è più in rosa esce, i posti vuoti si coprono dalla panchina e dalla tribuna: vedi
  sotto).
- **Bloccati non presenti nella formazione precedente** (formazione automatica vuota, acquisto a
  turno iniziato): solo in tribuna, mai nei primi 10 della panchina (`bench_order_locked`).
- **Mosse della squadra, chiunque schieri**: a 3/3 la squadra è bloccata anche per l'operatore
  con «Schiera per».
- **Operatore**: ignora i blocchi dei singoli calciatori solo sulla squadra di un altro; sulla
  propria segue le regole di tutti.
- **Non convocati**: con formazione ufficiale validata e tutti i giocatori collegati alla rosa,
  chi del club non è tra titolari e panchina è «Non convocato» e non entra tra i titolari. Se il
  collegamento è incompleto non si esclude nessuno.
- **Bloccati fermi al loro numero**: un bloccato in panchina o tribuna tiene la stessa posizione
  e davanti a lui non diminuiscono i pari ruolo (altrimenti un cambio modulo gli darebbe
  priorità nei cambi automatici). I moduli che lo richiederebbero hanno il lucchetto.
- **Tribuna fuori dal turno**: i cambi automatici usano solo i primi 10 della panchina.
- **Mercato chiuso a turno in corso** (`market_round_in_progress`): dal primo blocco
  all'omologazione niente scambi (proposta, accettazione, approvazione, controproposta),
  svincoli, acquisti o aste. Un turno mai omologato non tiene chiuso il mercato oltre 7 giorni
  dalla fine della sua finestra.

## Formazione automatica dei fantallenatori IA (EP13-P05)

Decisione di riferimento: [`ADR-0005`](../adr/ADR-0005-ai-automatic-lineup.md).
Motore puro in `fantasy_lineups/ai_selection.py`, orchestrazione in
`fantasy_lineups/ai_service.py`.

**Perimetro di scrittura.** Il servizio agisce **solo** su squadre la cui
membership ha `user_type == UserType.AI`. Una squadra umana produce
`skipped_not_ai` senza alcuna scrittura, anche se non ha formazione. Una
formazione già schierata a mano non viene mai sovrascritta
(`skipped_manual`): l'automazione supplisce a un'assenza, non corregge una
scelta.

**Formula** (`ai_lineup_v1`, deterministica e versionata):

| Segnale | Peso | Fonte |
| --- | --- | --- |
| Disponibilità | **filtro assoluto** | `Athlete.injured` |
| Titolarità ufficiale | 2 | `OfficialLineupEntry.is_starter` |
| Forma recente | 1 | media `PlayerMatchRating.fantasy_score`, ultime 5 giornate **concluse** |

Un infortunato è **escluso dagli undici titolari**, non penalizzato. Rimane
registrato in fondo alla panchina, perché il validatore condiviso richiede che
tutta la rosa compaia nella formazione. Tie-break: score → presenze
recenti → `athlete_id`, così a parità totale il risultato è stabile e
riproducibile, mai casuale.

**Regola anti-vantaggio.** La titolarità ufficiale è usata solo se
`OfficialLineup.fetched_at` **precede** l'istante di decisione e il calciatore
non è già bloccato dal fischio d'inizio. Senza `fetched_at` il segnale non
viene usato: non potendo dimostrare quando il dato è stato acquisito, usarlo
sarebbe un vantaggio invisibile rispetto ai lock umani. Le distinte acquisite
prima di EP13-P05 hanno `fetched_at = NULL` e restano quindi ignorate.

**Degrado.** L'automazione non salta mai il turno: senza distinta usa
disponibilità e forma; senza forma usa disponibilità e ruolo; senza nulla
schiera una formazione valida ordinata per `athlete_id`, marcata
`local_fallback`. Una formazione mediocre è preferibile a nessuna formazione,
perché altrimenti lo scontro diretto è falsato per l'avversario umano. Se la
rosa non basta a completare il modulo l'esito è `incomplete` e **non viene
persistito nulla**.

**Tracciabilità.** Ogni formazione automatica persiste su
`lineup_submissions`: `system_generated_ai`, `ai_algorithm_version`,
`ai_decided_at` e `ai_decision_log` (score, segnali usati e motivo di
esclusione per ogni candidato). Senza questi dati la regola anti-vantaggio non
sarebbe dimostrabile a posteriori. I campi sono esposti in `SavedLineup` e resi
come badge **«Gestita automaticamente»** su web e mobile.

Migrazione additiva `d6f9a3b1c247`; le formazioni preesistenti restano con
`system_generated_ai = false`, che è la verità: sono state schierate da persone.

### Esecuzione

| Env | Default | Ruolo |
| --- | --- | --- |
| `AI_LINEUPS_AUTO_GENERATE_ENABLED` | `true` | Abilita il beat delle formazioni IA |
| `AI_LINEUPS_AUTO_GENERATE_INTERVAL_SECONDS` | `1800` | Frequenza del job |

* Task `fantasy_lineups.generate_ai` — turni `scheduled`/`open` delle leghe
  `active`.
* `POST /leagues/{league_id}/turni/{round_id}/formazioni-ia` (`league:admin`),
  con `dry_run=true` per la sola anteprima. Disponibile con parità su web e
  mobile.
* **Self-service** — `POST /leagues/{league_id}/turni/{round_id}/formazione/migliore`
  (`roster:edit`, ogni membro lega sulla **propria** squadra). Riusa la stessa
  formula `ai_lineup_v1` (ADR-0005 §10) ma precompila solo la **bozza**, non
  conferma nulla: l'utente deve comunque salvare per rendere effettiva la
  formazione, come "Copia formazione precedente". Non imposta mai
  `system_generated_ai`. Se qualche calciatore ha già la partita iniziata,
  vincola solo quelli al ruolo già confermato (titolare resta titolare,
  panchinaro resta panchinaro) e ottimizza liberamente il resto — stesso
  principio del salvataggio manuale (`assert_progressive_lock`), non il
  blocco totale del percorso IA-automatico.

Tutti e tre sono **idempotenti**: la formula è deterministica e il servizio non
tocca né le squadre umane né le formazioni già schierate a mano. Un secondo
comando con lo stesso piano restituisce `unchanged` senza incrementare
`revision`, cambiare timestamp o riscrivere i giocatori. Se il lock progressivo
è iniziato, una formazione esistente resta immutata e una formazione mancante
non viene creata retroattivamente.

Nel tab **Calendario fantallenatori** il comando **Genera formazioni AI** è
reso solo agli amministratori di lega; il backend applica comunque il permesso
`league:admin`. Il feedback elenca l'esito per ogni squadra e il riepilogo
create/aggiornate/già valide/bloccate/non generate. Ogni esecuzione effettiva
scrive un audit con admin, turno, versione algoritmo, conteggi ed errori.

## Entità

| Tabella | Vincoli | Note |
| --- | --- | --- |
| `lineup_submissions` | unique `(round_id, fantasy_team_id)`; `revision >= 1` | Una formazione corrente per squadra e turno |
| `lineup_players` | unique `(submission_id, athlete_id)`; unique `(submission_id, slot_kind, sort_order)` | `starter` / `bench`; `sort_order` sulla panchina è la priorità di subentro |
| `tactical_moves` | unique `(submission_id, sequence)`; `sequence` 1–3 | Uso e validità temporale; `status=applied` |
| `lineup_drafts` | unique `(round_id, fantasy_team_id)` | Bozza incompleta; JSONB titolari/panchina; `copy_source_round_id` opzionale |

Ogni salvataggio è atomico: sostituisce i giocatori, incrementa `revision` (salvo no-op
identico), scrive audit `fantasy_lineup_saved` e, se consuma una mossa, inserisce
`tactical_moves` + audit `fantasy_tactical_move_applied`. Il lock per-calciatore
si deriva dal clock server, dallo stato fixture e da `lock_latched_at` persistito
sul link turno–partita: un rinvio o un cambio orario dopo il fischio non sblocca
il calciatore né rimborsa mosse.

## API

| Metodo | Percorso | Permesso |
| --- | --- | --- |
| `GET` | `/leagues/{id}/turni/{roundId}/formazione` | `roster:view` |
| `PUT` | `/leagues/{id}/turni/{roundId}/formazione` | `roster:edit` |
| `POST` | `/leagues/{id}/turni/{roundId}/formazione/copia` | `roster:edit` |
| `POST` | `/leagues/{id}/turni/{roundId}/formazione/migliore` | `roster:edit` |
| `PUT` | `/leagues/{id}/turni/{roundId}/formazione/bozza` | `roster:edit` |
| `DELETE` | `/leagues/{id}/turni/{roundId}/formazione/bozza` | `roster:edit` |

`DELETE .../bozza` elimina la bozza e restituisce la formazione confermata («Ripristina»). Su un turno
non aperto risponde `400 turn_not_open`; su un turno **chiuso** (omologato, oppure già iniziato per tutti
i calciatori della squadra) risponde `409` con `code: "turn_closed"` e messaggio «Il turno è chiuso: la
bozza non si può eliminare.» (prima rispondeva 200 senza fare niente). L'operatore che schiera la squadra
di un altro non è fermato dal blocco.

Il contesto include `serverNow`, `modificationAllowed` (turno editabile e almeno un
calciatore sbloccato), `maxAutomaticSubstitutions`, `maxTacticalMoves`,
`tacticalMovesUsed`, `tacticalMovesRemaining`, `tacticalMoves`, `previousLineup`,
`draft`, `copyAvailable`, `copyIssues` e, per ogni elemento di
`roster`: `locked`, `lockLatched`, `kickoffAt`, `fixtureStatus`.

Body salvataggio:

```json
{
  "module": "4-3-3",
  "starterAthleteIds": ["…11 uuid…"],
  "benchAthleteIds": ["…resto rosa, in ordine di subentro…"]
}
```

Errori con motivazione: `invalid_module`, `module_role_mismatch`,
`goalkeeper_count_invalid`, `starter_count_invalid`, `duplicate_athlete`,
`athlete_not_in_roster`, `athlete_exceeds_role_quota`, `athlete_role_unresolved`,
`bench_incomplete`, `unresolved_role`, `roster_not_validated`, `turn_not_open`, `turn_skipped`,
`turn_modification_closed`, `athlete_kickoff_locked`, `bench_order_locked`,
`tactical_moves_exhausted`, `previous_lineup_not_found`,
`copied_athlete_not_in_roster`, `copied_athlete_exceeds_role_quota`,
`copied_athlete_role_unresolved`, `copied_athlete_unavailable`, `ai_lineup_incomplete` (rosa
insufficiente per completare il modulo con la formula automatica).

`roster_not_validated`: la formazione si schiera con una rosa convalidata, oppure con una rosa
`invalid` solo per chi è in esubero di ruolo o non ha un ruolo nel listone, se tolti loro la rosa
è in regola (slot tutti occupati, nessun ruolo oltre quota, almeno 3 campionati). Lo stato della
rosa resta `invalid` e i suoi problemi restano visibili in `GET …/rosa`.

**Chi è in esubero di ruolo** (`exceedsRoleQuota` in `roster`, QA 19/11) resta in rosa ma non
si schiera finché la rosa non torna in regola, e non è tra i calciatori che `benchAthleteIds`
deve contenere. Se salvataggio o bozza lo mettono in tribuna (dall'11° posto in poi della
panchina, contando i posti occupati: è quello che fanno web e app anche nelle versioni già
installate) lo si toglie senza errore e non si salva; nemmeno il confronto con la formazione
salvata lo conta (nessuna nuova `revision`, nessuna mossa tattica). Titolare o nei primi 10
della panchina la richiesta è rifiutata con `athlete_exceeds_role_quota` e il nome, ad esempio
«A. Adams è in esubero di ruolo: non può essere schierato finché la rosa non torna in regola.».
La copia della formazione precedente lo esclude: senza avviso se era in tribuna, altrimenti con
`copied_athlete_exceeds_role_quota` («A. Adams è in esubero di ruolo ed è stato escluso dalla
formazione copiata.»). «Migliore» non lo schiera mai.

**Chi non ha un ruolo nel listone** (nemmeno con i ripieghi: listone di una stagione precedente,
posizione nel club; la rosa ha il problema `role_unresolved` e `GET …/rosa` gli dà `role: null`,
ad esempio chi è passato a un campionato che non copriamo) vale come chi è in esubero di ruolo
(decisione del 20/11): resta in rosa, non si schiera e non blocca la formazione degli altri. In
tribuna si toglie senza errore e non si salva; titolare o nei primi 10 della panchina la
richiesta è rifiutata con `athlete_role_unresolved` e il nome («M. Rossi non ha un ruolo nel
listone: non può essere schierato finché non lo riceve.», al plurale «… non hanno un ruolo nel
listone: non possono essere schierati finché non lo ricevono.»). La copia lo esclude, con
`copied_athlete_role_unresolved` se non era in tribuna («M. Rossi non ha un ruolo nel listone ed
è stato escluso dalla formazione copiata.»). «Migliore», la formazione IA, quella automatica
(bozza o turno precedente) e la regola di inizio turno non lo schierano mai. A differenza
dell'esubero **non è nella `roster` del contesto**: web e app, anche nelle versioni già
installate, mettono in panchina tutta quella `roster` e rifiutano da sé un panchinaro senza
ruolo, quindi con lui la formazione non si salverebbe. Per lo stesso motivo GET lo toglie dalla
tribuna di `lineup` e `draft` restituiti (salvati quando il ruolo l'aveva), senza toccare il DB.
Chi è già in campo e bloccato nella formazione confermata resta schierabile per il turno con il
ruolo con cui è stato schierato, ed è nella `roster` con quel ruolo.

**Chi non è più in rosa** (scambio, svincolo, asta, rimozione o sostituzione dell'admin;
QA 19/11) esce dalla formazione salvata e dalla bozza della squadra **nel momento in cui
lascia la rosa**, in tutti i turni programmati o aperti non ancora iniziati (nessuna partita
in blocco: la stessa soglia per cui il mercato chiude). Così il calcolo del turno, che legge
la formazione salvata, non lo conta più per la vecchia squadra anche se il fantallenatore non
salva di nuovo. Tra i titolari il suo posto resta vuoto: gli altri tengono il loro
`sortOrder` (nella bozza c'è `""`), i client li dispongono per `sortOrder`, e la validazione
del contesto segnala lo slot da riempire (`missing_athlete`). In panchina gli altri restano
nell'ordine, con le posizioni ricompattate. È una pulizia di sistema: `revision` e
`submittedAt` non cambiano e non consuma mosse tattiche; resta un evento di audit
`fantasy_lineup_saved` con `source = "roster_departure"`, il nome, il posto lasciato e chi è
entrato nei primi 10 della panchina al suo posto (`benchEntered`). Finché la squadra non
salva di nuovo formazione o bozza, `issues` (turno programmato o aperto) comincia con gli
avvisi `lineup_athlete_left_roster` (Rosario, 20/11):

- posto da coprire (un titolare, o un panchinaro dei primi 10 senza nessuno in tribuna da far
  salire): una frase per tutti, «N. Zortea non è più nella tua rosa: è stato tolto dalla
  formazione, scegli chi mettere al suo posto.» («… sono stati tolti dalla formazione, scegli
  chi mettere al loro posto.» per più calciatori). Viene per prima;
- posto in panchina già coperto dalla pulizia (sale il primo della tribuna, o il primo della
  tribuna con il ruolo che manca): una frase per calciatore, «N. Zortea non è più nella tua
  rosa: al suo posto in panchina è salito L. Rossi.»;
- dalla tribuna (oltre i primi 10) non c'è un posto da coprire: «N. Zortea non è più nella tua
  rosa: è stato tolto dalla tribuna.».

Gli eventi scritti prima di `benchEntered` usano `benchRepair`. Anche il promemoria di
scadenza (`formazione.scadenza_turno`) considera non schierata una formazione a cui manca un
titolare.

Se un calciatore non più in rosa è ancora nella formazione per altre vie (dati precedenti,
correzioni nel DB), nel contesto di un turno aperto (`effectiveStatus = open`) GET lo toglie
comunque da `lineup` e `draft` restituiti, con lo stesso avviso, senza toccare il DB; un
salvataggio (o una bozza) che lo contiene ancora è rifiutato con `athlete_not_in_roster` e
il nome («N. Zortea non è più nella tua rosa.»). «non è più» vale solo per chi nella rosa
della squadra c'è stato davvero (storico dei possessi, `roster_ownership_intervals`): per un
calciatore che non c'è mai stato, ad esempio di un'altra squadra, il messaggio è neutro
(«M. Rossi non è nella tua rosa.»), e lo stesso se tra i nominati ce n'è almeno uno così
(QA 19-20/11). Non cambia niente nei turni bloccati o
conclusi, né per chi ha già la partita iniziata o in blocco: il ricalcolo di un turno passato
usa la formazione così com'era.

**All'inizio del turno la formazione si sistema da sola** (decisione di Rosario del 19/11,
`fantasy_lineups/turn_start.py`). Al primo blocco del turno (la stessa soglia del mercato
chiuso) ogni formazione salvata:

1. perde chi non è più in rosa, come la pulizia all'uscita (posto da titolare vuoto, panchina
   ricompattata): vale anche per le formazioni rimaste sporche da prima di quella pulizia;
2. copre ogni posto vuoto tra i titolari (il ruolo è quello che manca al modulo): entra il
   primo panchinaro di quel ruolo (primi 10, in ordine di panchina) e al suo posto in panchina
   sale il primo della tribuna dello stesso ruolo. Stesso ruolo nello stesso posto: la quota
   per ruolo dei primi 10 non cambia e gli altri non si spostano. Senza nessuno di quel ruolo
   in panchina entra direttamente il primo della tribuna; senza nessuno di quel ruolo il posto
   resta vuoto (si gioca in 10 come prima). Con due posti dello stesso ruolo entrano i primi
   due panchinari e salgono i primi due della tribuna.

La tribuna è nell'ordine che mostrano web e app («Altri N in tribuna»): la panchina salvata
dall'11° posto in poi, poi chi è in rosa ma non è nella formazione, in ordine di slot della
rosa. Non entra chi è in esubero di ruolo (`exceedsRoleQuota`), chi non ha un ruolo, e chi di
sicuro non prende il voto (`selectionBlocked`: nessuna partita nel turno, partita rinviata,
indisponibilità confermata), né dalla panchina né dalla tribuna. Le formazioni automatiche «a
zero» restano vuote; una squadra senza rosa non si tocca.

È una regola di sistema: `revision` e `submittedAt` non cambiano, non consuma mosse tattiche
(i cambi successivi si confrontano con la formazione sistemata); resta un evento di audit
`fantasy_lineup_saved` con `source = "turn_start_autofill"`, chi è uscito (`removed`) e per ogni
posto chi è entrato, da dove, e chi è salito in panchina (`fills`). Gira dal job del calcolo
(`process_live_fantasy_rounds`, ogni minuto con lo scheduler dei dati sportivi), dentro il
calcolo delle formazioni effettive prima di leggerle (`compute_round_effective_lineups`, anche
dai comandi dell'operatore) e da GET, salvataggio e bozza dopo il primo blocco: sempre la stessa
regola, solo dal primo blocco e fino al primo calcolo del turno (nessuna formazione effettiva);
rieseguirla non cambia niente. I turni saltati, omologati o già calcolati non si toccano.

Finché la squadra non salva di nuovo, `issues` comincia con un avviso
`lineup_athlete_left_roster` per ogni cambio, ad esempio «All'inizio del turno 12 L. Rossi è
entrato al posto di N. Zortea (non più in rosa); dalla tribuna è salito in panchina M.
Bianchi.», «… è entrato dalla tribuna al posto di …: in panchina non c'era nessun difensore da
far entrare.», «… il posto di N. Zortea (non più in rosa) è rimasto vuoto: in rosa non c'è
nessun altro difensore da schierare.». Per chi è citato lì l'avviso «scegli chi mettere al suo
posto» non compare più.

**Titolari squalificati nelle formazioni del sistema** (decisione di Rosario del 30/11, dalla
segnalazione della corsa QA: nella copia automatica del turno 12 di qa-02, `previous_round`,
restava titolare un giocatore squalificato, alone rosso e S.V.). Quando il sistema schiera da
solo una formazione, ogni titolare squalificato per le partite del turno lascia il posto al primo
della panchina dello stesso ruolo, nell'ordine di panchina (panchina attiva e poi tribuna), che
non sia a sua volta squalificato, né indisponibile (infortunio confermato, nessuna partita o
partita rinviata, «non convocato», esubero di ruolo, senza ruolo). Lo squalificato prende il
posto in panchina di chi entra: non esce dalla formazione e la quota per ruolo dei primi 10
non cambia; modulo e numero di titolari per ruolo restano gli stessi.

- **Chi è «squalificato»**: la stessa definizione dell'alone rosso di sito e app
  (`availability.suspended_ids`): assenza `suspended` (squalificato o espulso) che blocca la
  scelta (`selectionBlocked`, `probableAbsence = "suspended"` nel contesto). Non lo sono gli
  infortunati, gli assenti per altri motivi, gli «in dubbio» (`probableDoubt`, alone arancione)
  e una squalifica che finisce prima del calcio d'inizio (non blocca la scelta). Un «in dubbio»
  non è indisponibile: può entrare dalla panchina e, se è titolare, resta dov'è. Gli
  indisponibili che non possono entrare sono quelli di «Applica formazione migliore»
  (`availability.best_lineup_availability`).
- **Quando**: alla creazione della formazione automatica (`fallback_service`: bozza valida o
  copia dell'ultimo turno, al primo blocco e a fine turno anche quando la regola di inizio turno
  non vale più perché il turno è già calcolato) e nella regola di inizio turno, per le formazioni
  che ha schierato il sistema (`autoResolutionSource` `draft` o `previous_round`) e che nessuno
  ha salvato dopo (`revision` 1): se una squalifica arriva dopo la creazione, il giro del job la
  sistema fino al primo calcolo. **Le formazioni salvate dal fantallenatore non si toccano**,
  neanche quelle automatiche che lui ha poi salvato (la `revision` sale); le formazioni già
  create non vengono riparate, la regola vale dalle nuove copie automatiche.
- **Chi esce dalla rosa** resta il caso di sopra (posto vuoto coperto dalla panchina): un titolare
  uscito e squalificato insieme non è «sostituito come squalificato».
- **Nessun sostituto** dello stesso ruolo: lo squalificato resta titolare (non si peggiora) e
  compare un avviso una sola volta.
- **Idempotente**: dopo la sostituzione nessun titolare è squalificato, quindi rieseguire la
  regola (job ogni minuto, GET, calcolo) non cambia la formazione né scrive altri avvisi.
- **Traccia**: lo stesso evento di audit `fantasy_lineup_saved` con
  `source = "turn_start_autofill"` della regola di inizio turno, con `suspended` (per ogni
  sostituzione: `athleteId`/`athleteName` dello squalificato, `role`, `starterSortOrder`,
  `substituteId`/`substituteName`, `benchSortOrder` del posto preso in panchina) e
  `suspendedNoSubstitute` (squalificati rimasti titolari per mancanza di un sostituto); il log
  `fantasy_lineup_suspended_replaced`. Nessuna mossa tattica, `revision` e `submittedAt`
  invariati.
- **Avviso** (nessun cambio a sito e app: stesso riquadro e stesso codice
  `lineup_athlete_left_roster` degli avvisi di inizio turno), finché il fantallenatore non salva
  di nuovo: «All'inizio del turno 12 B. Verdi è entrato al posto di A. Rossi (squalificato), che
  va in panchina.» oppure «All'inizio del turno 12 A. Rossi è squalificato e resta titolare: in
  panchina non c'è nessun portiere che possa prendere il suo posto.»

Non è coperto: gli infortunati (anche confermati) restano titolari come prima nella formazione
automatica (decisione limitata agli squalificati); un titolare senza voto per altri motivi lo
sostituisce, come sempre, il cambio automatico al calcolo.

La **copia** prende l'ultima formazione confermata di un turno precedente della
stessa squadra, la rivalida e la scrive in **bozza**. Non conferma e non consuma
mosse. La **bozza** accetta uno schieramento incompleto; duplicati, calciatori
fuori rosa e modifiche a calciatori locked restano rifiutati. La conferma
(`PUT .../formazione`) cancella la bozza del turno.

## UI

- Web `/formazione` e Mobile tab Formazione: scelta turno, modulo, titolari per ruolo,
  panchina **riordinabile** (menu ordine di ingresso), badge **bloccato** sugli slot e sulle posizioni
  con partita iniziata, **contatore mosse** e anteprima del consumo, **copia formazione precedente**,
  **applica formazione migliore** (bottone self-service, ogni membro lega), **salva bozza**,
  salvataggio confermato. Stati
  caricamento / vuoto / errore / successo / permessi insufficienti.
- Cambio modulo: i titolari locked restano nello slot del proprio ruolo.
- Validazione preventiva nel client con lo stesso motore; il server resta decisivo.

## Metriche e audit

- Metrica: `fantasy_lineup_saved_total{result}` (`success`, `athlete_kickoff_locked`, `bench_order_locked`, `tactical_moves_exhausted`, …)
- Metrica: `fantasy_lineup_copied_total{result}`
- Metrica: `fantasy_lineup_draft_saved_total{result}`
- Metrica: `fantasy_lineup_best_applied_total{result}` (`success`, `incomplete`, `roster_not_validated`, …)
- Metrica: `fantasy_tactical_move_applied_total`
- Audit: `fantasy_lineup_saved` (round, team, modulo, revision; niente PII)
- Audit: `fantasy_lineup_saved` con `source=admin_ai_lineup_command` (admin,
  turno, versione algoritmo, conteggi ed errori del comando generale AI)
- Audit: `fantasy_lineup_copied` (round, team, sourceRoundId, dropped/unavailable count; niente PII)
- Audit: `fantasy_lineup_draft_saved` (round, team, modulo; niente PII)
- Audit: `fantasy_lineup_best_applied` (round, team, modulo, versione algoritmo; niente PII)
- Audit: `fantasy_tactical_move_applied` (sequence, revision, moduli; niente PII)

## Verifica

```bash
docker compose --env-file infra/local/.env.example build api
docker compose --env-file infra/local/.env.example run --rm api \
  python -m alembic upgrade head

docker compose --env-file infra/local/.env.example --profile test run --rm api \
  sh -lc 'DATABASE_URL="$TEST_DATABASE_URL" python -m pytest tests/unit/fantasy_turns tests/integration/fantasy_turns tests/unit/fantasy_lineups tests/integration/fantasy_lineups -ra'

docker compose --env-file infra/local/.env.example run --rm web \
  pnpm --filter @fantappero/contracts test
docker compose --env-file infra/local/.env.example run --rm web \
  pnpm --filter @fantappero/web test -- src/pages/MatchdayPage.test.tsx src/pages/FormationPage.test.tsx
```
