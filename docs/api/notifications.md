# Notifiche in-app (EP09-01 … EP09-04 / EP13-P07)

| Metadato | Valore |
| --- | --- |
| Modulo | `backend/src/notifications/` |
| Card | EP09-01 (infrastruttura), EP09-02/03/04 (produttori), EP13-P07 (inviti e badge) |

> Questo documento è stato creato da EP13-P07: le card lo citavano come
> `docs/api/notifications.md`, ma il file non esisteva.

## Endpoint

| Metodo | Path | Permesso | Descrizione |
| --- | --- | --- | --- |
| `GET` | `/notifications` | autenticato | Elenco paginato con `unreadCount`; filtri `category`, `unreadOnly` |
| `POST` | `/notifications/{id}/read` | autenticato | Segna una notifica come letta |
| `POST` | `/notifications/read-all` | autenticato | Segna tutte come lette |
| `GET` | `/notifications/preferences` | autenticato | Preferenze per categoria **ed eventi granulari** (TASK5, v. sotto) |
| `PUT` | `/notifications/preferences` | autenticato | Aggiorna una preferenza di categoria **o** di evento granulare (TASK5) |
| `GET` | `/leagues/inviti-ricevuti/conteggio` | `league:view` | Inviti nominativi pendenti (EP13-P07) |

## Categorie e template

Categorie: `sistema`, `formazione`, `mercato`, `risultati`.

Ogni notifica è resa da un template versionato `(template_key, version)` in
`notifications/templates.py`: il contenuto è ricalcolabile e una modifica di
copy non riscrive le notifiche già inviate.

| Template | Versione | Prodotto da |
| --- | --- | --- |
| `sistema.generico` | 1 | Uso generico |
| `sistema.invito_lega` | 1 | Invito nominativo (EP13-P07) |
| `formazione.scadenza_turno` | 1 | Reminder formazione (EP09-02) |
| `formazione.blocco_imminente` | 1 | Reminder blocco progressivo per-calciatore (EP-turni-automazione) |
| `mercato.esito_busta` | 2 | Esito asta a buste e svincolati (EP09-03). La v2 (24/11) aggiunge a «Svincolato aggiudicato» il rimborso di chi esce dalla rosa, solo se maggiore di 0: «+12 crediti di rimborso per Rossi.» (`release_refund_credits`, `released_athlete_name`) |

**Giornata della lega nei testi (5/12).** Ogni notifica che cita un turno scrive «Giornata N (turno europeo M)», come sito e app, quando la lega ha una giornata per quel turno; altrimenti resta «turno M» (turno precedente alla lega o dato non calcolabile). Vale per push, in-app ed email, nel titolo e nel corpo: `formazione.scadenza_turno`, `risultati.omologazione`, `risultati.correzione`, `turni.aperto`, `turni.saltato_admin`, `lega.partite_spostate`, `lega.partite_spostate_deciso`. Nei parametri si aggiunge `league_round_number` (intero, oppure `null`); `round_number` e `number` restano il numero del turno europeo e i link non cambiano. Il valore è calcolato alla creazione con `notifications.league_context.league_round_number_for(session, league_id, round_number)` (stessa regola di `fantasy_turns.rules.league_round_number`: turno meno il primo turno disputato dalla lega, più 1). Il testo è scritto da un solo punto, `_turn_text` in `notifications/templates.py`. Le notifiche già create senza il parametro si leggono come prima («turno M»); le versioni dei template non cambiano.

## Email (EP09-05) — spenta di default per le notifiche di routine (Task 6b)

Oltre all'in-app (sempre), ogni notifica creata prova anche a mandare
un'email a chi ha `notifications_email` attivo nel profilo — **ma solo se
`NOTIFICATIONS_ROUTINE_EMAIL_ENABLED=true`** (default `false`). Il dettaglio
di quali trigger generavano email e perché sono stati spenti è in
[`docs/operations/email_notifications.md`](../operations/email_notifications.md).
Non riguarda le email di autenticazione (`docs/api/auth.md`), che usano un
percorso separato, né l'email operatore descritta più sotto.

## Deep link allo scontro H2H specifico (TASK4)

I template di evento calciatore (`risultati.gol` v2, `risultati.assist`,
`risultati.ammonizione`, `risultati.espulsione` v2, `risultati.sostituzione`)
non puntano più al generico `/turni`: `notifications/match_events.py`
(`_notify_owners`) risolve, **per ogni destinatario**, lo scontro H2H preciso
in cui il suo fantasy team gioca nella giornata della fixture che ha
generato l'evento (`notifications/matchup_links.py`,
`resolve_matchup_deep_link`). Due destinatari della stessa fixture, in leghe
o con avversari diversi, possono finire con deep link diversi.

Formato quando lo scontro si risolve:

```
/turni/scontro/{slotId}
```

`slotId` è l'id di `LeagueCalendarSlot` (tabella `league_calendar_slots`,
una riga per scontro H2H). Non è una convenzione nuova: è lo stesso path
già registrato lato web (`apps/web/src/routes/routeConfig.ts`, route id
`matchday-matchup`) e usato da `MatchupDetailPage`; lato mobile `/turni*`
instrada già sulla tab Turni (`notificationDestination.ts`), quindi il
sottopercorso non rompe nulla anche prima che mobile implementi la
navigazione al singolo scontro.

Catena di risoluzione: `FantasyTeam(team_id)` → lega e `membership_id` →
`FantasyRoundFixture(league_id, fixture_id)` → `FantasyRound` → calendario
H2H della lega → `h2h_round_numbers_for_round` (giornate H2H ospitate dal
turno) → `LeagueCalendarSlot` (quella/e giornata/e, non bye, con
`home_membership_id`/`away_membership_id` == `membership_id` del
destinatario).

Se un pezzo della catena manca (lega senza calendario confermato, turno non
ancora mappato a una giornata H2H, squadra a riposo quella giornata...) si
torna al percorso generico: **mai un'eccezione**, una notifica non deve mai
fallire per colpa del deep link.

| Evento | Fallback senza scontro risolto |
| --- | --- |
| Gol, assist, ammonizione, espulsione, sostituzione, gol annullato, assist annullato | `/turni` |
| Infortunio, squalifica (solo se la disponibilità è legata a una fixture) | `/formazione` |
| Infortunio dalle probabili formazioni (v3, 29/11): scontro della prossima partita del club | `/formazione` |
| Formazioni ufficiali (29/11; dal 30/11 la partita vera nel turno europeo, che scorre alle formazioni in campo): `/turni/{turno}/partite/{partita}?vai=formazioni`, altrimenti `/turni` | `/turni` |

`risultati.infortunio`/`risultati.squalifica` nascono da
`PlayerAvailability`, non da un `MatchEvent`: quando la riga ha un
`fixture_id` si tenta comunque la risoluzione allo scontro di quella
giornata, altrimenti resta `/formazione` (il posto giusto da cui togliere
il giocatore, comunque).

## «Gol annullato» e «Assist annullato» (28/11)

Se un gol o un assist già notificato («Gol di…», «Assist di…») viene poi tolto dal
sistema, chi aveva ricevuto l'originale riceve un secondo avviso, perché non creda di
avere ancora il bonus. Template `risultati.gol_annullato` e `risultati.assist_annullato`
(v1), categoria `risultati`, stesso link delle altre notifiche di partita (scontro del
destinatario, altrimenti `/turni`), nessun campo nuovo nel payload: l'app 1.4 le mostra
come le altre.

Esempio: titolo «Gol annullato», testo «Il gol di Michail Antonio (West Ham) è stato
annullato (fuorigioco). Il bonus è stato tolto a Giulia United.»; per l'assist «L'assist di
James Ward-Prowse (West Ham) sul gol di Michail Antonio è stato annullato (fuorigioco). Il
bonus è stato tolto a Giulia United.». Il motivo fra parentesi c'è solo se il fornitore lo
dice con un evento Var («Goal Disallowed - offside» → «fuorigioco», «handball» → «fallo di
mano», «foul» → «fallo»); con «Goal cancelled», o se il gol sparisce senza Var, il testo
non ha il motivo.

**Quando parte.** `sports_data/fixtures/sync.py`, `retract_missing_scoring_events`: nel
momento in cui la sincronizzazione ritira una riga di punteggio `goal` o `penalty_scored`
(il fornitore non dà più il gol, oppure un Var «Goal Disallowed»/«Goal cancelled» lo toglie,
`normalization/disallowed.py`), chiama `notifications.match_events.notify_match_event_retracted`.
Le righe `assist` non hanno notifica propria: l'avviso «Assist annullato» nasce dal gol
ritirato, per chi aveva ricevuto «Assist di…» di quel gol. Mai bloccante per la sync.

**A chi.** Solo ai proprietari attuali del calciatore (stessa squadra e stesso utente) che
hanno già la notifica originale, cercata con il suo codice anti-duplicato
(`match_event:{evento}:{utente}:{squadra}` per il gol, `match_event_assist:{evento}:…` per
l'assist, dove `{evento}` è il gol). Niente originale (partita già finita quando il gol è
stato registrato, interruttore spento allora, calciatore comprato dopo) = niente avviso.

**Preferenze e canali.** Stessi interruttori di «Gol» e «Assist» (`calciatori.gol`,
`calciatori.assist`): nessuna voce nuova nelle impostazioni. Il passaggio è lo stesso
`NotificationService.create_notification` delle altre notifiche di partita, quindi valgono
anche push, interruttore push per evento, orari di silenzio e interruttori globali.

**Un solo avviso per evento.** Codice anti-duplicato `match_event_retracted:{evento}:
{utente}:{squadra}` per il gol e `match_event_retracted_assist:{evento}:…` per l'assist
(distinti, così chi ha sia chi segna sia chi fa l'assist li riceve entrambi, come gli
originali). Una sincronizzazione ripetuta non rimanda nulla; se un gol annullato torna
valido e viene annullato di nuovo, **non** si rimanda (limite accettato), e non c'è un avviso
«gol tornato valido».

**Quando NON parte.**
- partita non in corso né finita (`1H`…`PEN`), o iniziata da più di 24 ore
  (`RETRACTION_NOTIFY_WINDOW` in `notifications/match_events.py`): una correzione tardiva del
  fornitore (fino a 72 ore) o la riconciliazione di una partita vecchia non manda avvisi a
  giorni di distanza (il gol resta comunque ritirato e il bonus tolto);
- il turno della lega del destinatario che comprende la partita è già omologato (lì vale la
  «correzione» del turno, `risultati.correzione`);
- il fornitore ha solo ricodificato il gol (minuto o assist corretti: la riga cambia chiave,
  la vecchia si ritira e c'è ancora un gol dello stesso marcatore): non è un gol annullato, e
  non lo è nemmeno il suo assist. Se è cambiato l'assistente, chi aveva il vecchio **non**
  riceve «Assist annullato» (scelta del 29/11: l'assist «cambia assistente», non è annullato) e
  chi ha il nuovo riceve il suo «Assist di…». Il gol sostituto si cerca fra i gol comparsi in
  questo stesso giro (stesso marcatore, fino a 5 minuti, come prima) e fra quelli già attivi da
  un giro precedente (il fornitore ha dato per un po' sia la riga vecchia sia quella nuova;
  qui solo entro 1 minuto, più cauto). **Mai** per un gol che un Var annulla (stesso
  calciatore, `goal_cancelled_by_var_of_player`): anche se lo stesso giocatore ne segna un
  altro subito dopo, l'annullamento parte;
- una risposta vuota del fornitore non ritira nulla (già così), quindi non avvisa.

## Quale gol annulla un Var (`normalization/disallowed.py`, 29/11)

Un evento `Var` «Goal Disallowed - …» / «Goal cancelled» toglie un gol dagli eventi prima del
punteggio e, se il gol era già stato salvato, la sincronizzazione lo ritira e parte «Gol
annullato». Quale gol toglie, in ordine:

1. **Stesso calciatore.** Un gol del calciatore nominato dal Var, non dopo il Var e al massimo
   5 minuti prima (`VAR_WINDOW_MINUTES`); fra più gol dello stesso calciatore, il più vicino.
2. **Ripiego «stessa squadra»** (più stretto dal 29/11). Scatta solo se (a) il calciatore
   nominato dal Var non ha **nessun** gol in quella partita, né negli eventi di adesso né nelle
   righe già salvate, attive o ritirate (`known_scorer_ids`, letti da `sync_fixture_details`):
   se ce l'ha, il Var parla del suo gol, anche se non è più negli eventi; **e** (b) nella
   finestra c'è **un solo** gol della squadra. Con due o più candidati non si annulla niente
   (ambiguo). Un Var senza calciatore segue solo la regola (b).
3. Niente gol abbinabile: non si toglie nulla. Il fornitore di solito toglie comunque il gol
   dagli eventi, e `retract_missing_scoring_events` lo ritira alla sincronizzazione dopo.

Perché: Inter–Genoa del 28/11. Il Var nominava Dimarco, il cui gol era già sparito dagli eventi,
e il ripiego «stessa squadra» annullava il gol valido di Thuram segnato 3 minuti prima («Gol
annullato» sbagliato e bonus tolto). Annullare un gol valido è peggio che annullare un gol da
annullare un giro dopo. Resta un limite: alla prima lettura di una partita, se il database non
ha ancora nessuna riga del calciatore nominato e c'è un solo gol della squadra nella finestra,
quel gol si annulla. «Goal confirmed» rimette un gol come prima (ripiego per squadra incluso).

## «Gol di…» e «Assist di…» una sola volta per gol vero (29/11)

Il fornitore non dà un id dell'evento: la chiave di una riga gol contiene minuto, recupero,
dettaglio, marcatore e assistente (`event_provider_key`, `sports_data/normalization/keys.py`).
Se dopo l'avviso il fornitore aggiunge o cambia l'assistente, cambia il recupero o corregge
il minuto, la chiave cambia e nasce una riga nuova (un nuovo id, quindi un nuovo codice
`match_event:{evento}:…`): prima partiva un secondo «Gol di…» identico (pilota 28/11:
Calvert-Lewin, Leeds–Coventry 1–0, alle 16:41 e alle 16:43).

**Regola.** Prima di avvisare, `notify_match_event` salta il destinatario (utente e squadra)
che ha già ricevuto l'avviso di **un'altra riga** della stessa partita con lo stesso marcatore
(per «Assist di…»: lo stesso assistente), a non più di `GOAL_RECODE_WINDOW_MINUTES` = **1 minuto**
(minuto totale = `elapsed` + `extra`), anche se quella riga è già ritirata o ancora attiva. Il
legame si trasmette fra righe vicine (53', 54', 55' in tre giri = lo stesso gol). Il minuto
sconosciuto non lega nulla. I codici già salvati in `notifications.dedup_key` continuano a
valere: chi ha già ricevuto l'originale non riceve niente di nuovo.

**Perché 1 minuto.** È il minimo che copre le ricodifiche reali (assist aggiunto o cambiato:
stesso minuto; recupero cambiato; minuto corretto di 1) e non può inghiottire una doppietta
vera: dopo un gol c'è il calcio d'inizio, quindi due gol dello stesso giocatore a 3-5 minuti o
più restano **due** «Gol di…» (e due «Assist di…»). Con una finestra di 2 minuti si sarebbe
rischiato di unire due gol veri ravvicinati. Limite: se il fornitore corregge il minuto di 2
o più, arriva ancora un secondo avviso.

**Per «Gol annullato» / «Assist annullato».** «Aveva ricevuto l'originale» vale anche per le
righe sorelle: un gol avvisato con la riga A, ricodificato nella riga B (nessun secondo
avviso) e poi davvero annullato avvisa chi aveva ricevuto il «Gol di…» della riga A. E come per
«Gol di…», un solo avviso di annullamento per destinatario e gol vero (anche fra righe
sorelle).

**Assistente nuovo.** Se il gol ricodificato ha un assistente nuovo, chi lo ha in rosa riceve
«Assist di…» (per lui è un'informazione nuova). Chi aveva il vecchio e aveva già ricevuto
«Assist di…» non riceve «Assist annullato» per colpa della ricodifica (vedi sopra); il bonus
vero lo dicono sempre il punteggio e la scheda della partita.

## «Formazioni ufficiali» (29/11)

Quando escono le formazioni ufficiali di una partita, chi ha in rosa calciatori delle due
squadre riceve **una** notifica per squadra fantasy, con i suoi calciatori divisi in titolari,
panchina e non convocati. Richiesta di Rosario del 29/11, release 1.5, sito e app senza
cambiamenti di schermata: il testo lo scrive il server.

**Solo se la partita è in un turno della lega (2/12).** L'avviso (come «Gol di…», «Assist di…», espulsione,
ammonizione e sostituzione) parte solo per le leghe in cui la partita ha un legame attivo con un turno
(`FantasyRoundFixture` senza `excluded_at` né `moved_out_at`, turno non saltato). Un turno
infrasettimanale di un solo campionato, non registrato come turno, o una partita spostata fuori («Partite
spostate») non mandano niente: nella lega non c'è una partita da aprire.

**Da dove parte.** Il giro «Pre-partita» (`sports_data.poll_pre_match_window`) salva le
formazioni ufficiali del fornitore (`OfficialLineup`, `upsert_official_lineup` in
`sports_data/fixtures/sync.py`). Quando in un giro **nasce** una formazione (riga nuova),
`sync_fixture_details` chiama `notify_official_lineups` (`notifications/match_events.py`). Un giro
che rilegge la stessa formazione o la corregge non crea righe e non chiama nulla. Nessuna
chiamata nuova al fornitore: si usano solo i dati che il giro già salva.

**Regola scelta: si aspettano tutte e due le squadre.** La notifica parte quando la partita ha la
formazione di casa **e** di ospite, ognuna con almeno un titolare. Con una squadra sola non si
saprebbe chi è «non convocato»: la sincronizzazione richiama la funzione alla comparsa della
seconda formazione. Se il fornitore non dà mai la seconda squadra, la notifica non parte.

**Chi la riceve.** Ogni utente e squadra fantasy che ha **adesso** in rosa almeno un calciatore che è
nella formazione di una delle due squadre o nella rosa reale di una delle due (appartenenza attiva
`SquadMembership` della stagione della partita). Le leghe sono separate: lo stesso utente in due
leghe riceve una notifica per squadra. Non la riceve: chi ha già omologato il turno che comprende la
partita (stesso controllo di «Gol annullato»), chi ha spento l'evento, per partite già finite
(`FT`, `AET`, `PEN`).

**Titolari, panchina, non convocati.** Titolare o panchina come da formazione ufficiale
(`OfficialLineupEntry.is_starter`). Non convocato: in rosa reale di una delle due squadre ma in
nessuna delle due formazioni. I gruppi vuoti non si scrivono.

**Una sola volta.** Codice anti-duplicato `lineups_official:{partita}:{utente}:{squadra}`. Se il
fornitore corregge una formazione dopo (o le righe vengono ricreate), non si rimanda nulla: chi
l'ha già ricevuta tiene il testo di quando è uscita.

**Testo** (template `risultati.formazioni_ufficiali` v1, categoria `risultati`). Titolo
«Formazioni ufficiali: Inter–Genoa»; testo «Nel tuo Giulia United: titolari L. Esposito, M. Ricci ·
panchina A. Neri · non convocato G. Conti.». Al massimo 5 nomi per gruppo, poi «e altri N» («e un
altro» se ne resta uno solo); «titolare/titolari», «non convocato/non convocati» al singolare o al
plurale; i nomi sono `Athlete.canonical_name` in ordine alfabetico.

**Link, push, silenzio, interruttore.** Dal 30/11 (Rosario: «io l'ho dato per scontato») il tocco apre
la **partita vera** dentro il suo turno europeo, come dal Turni: `/turni/{turno}/partite/{partita}`
(`resolve_fixture_deep_link`, `notifications/matchup_links.py`; sito: pagina «Dettaglio partita»;
app: schermata `FixtureDetail`) con `?vai=formazioni`: la pagina, a dati caricati, scorre una sola volta
alle formazioni in campo (sito: `scrollIntoView` sul blocco `#fixture-lineups`; app: `scrollTo` con le
posizioni di `onLayout`, `fixtureFocus.ts`); altrimenti `/turni`, con `?lega=`. Le altre notifiche di partita
(gol, assist...) restano sullo scontro H2H (`/turni/scontro/{id}`). Resto come le altre: push e orari di silenzio
del profilo; interruttore per evento `calciatori.formazioni_ufficiali` («Formazioni ufficiali»,
categoria `calciatori`, acceso di default, in-app e push separati). L'elenco degli interruttori
arriva dal server (`GET /notifications/preferences`, campo `events`): sito e app lo mostrano da
soli; nelle due schermate è stata aggiunta solo l'icona. Nell'elenco notifiche dell'app il gruppo
e l'icona si ricavano dal titolo (`apps/mobile/src/navigation/notificationKind.ts`): «Formazioni
ufficiali…» sta tra i «Giocatori» con l'icona 📋 (senza questa regola finiva tra i «Turni»).

**Limiti.** La formazione si legge una volta sola (quando nasce): se il fornitore manda prima i soli
titolari e le riserve dopo, il testo può non avere ancora le riserve. Un calciatore senza
appartenenza attiva alla squadra in `squad_memberships` non compare tra i non convocati.

## «Infortunio» anche durante la settimana (29/11)

Prima «Infortunio» partiva solo da `notify_availability`, alla creazione di una riga
`PlayerAvailability` letta da `/injuries` (`sports_data/availability/sync.py`). **Quel sync non è
pianificato da nessun giro** (nessun task, nessun beat, nessun comando lo chiama: solo i test) e,
anche se lo fosse, `notify_availability` non avrebbe mandato nulla con una riga vera: leggeva
`category.value`, ma la riga tiene la categoria come testo («injury»), non come enum (corretto il
29/11: ora vale per entrambi). Per questo oggi nessuno riceveva «Infortunio».

**Fonte nuova: le probabili formazioni.** Il giro delle formazioni probabili
(`sports_data.sync_predicted_lineups`, Soccer-Oracle con ripiego su FotMob) salva per ogni partita
uno snapshot con titolari, panchina e assenti (`PredictedLineupPlayer`: `is_unavailable`,
`unavailability_type`, `unavailability_label`, `blocks_selection`). Dopo ogni snapshot salvato,
`notify_predicted_injuries` (`notifications/match_events.py`, chiamata da
`sports_data/predicted/sync.py` per entrambe le fonti) manda «Infortunio» ai proprietari. Nessuna
chiamata nuova al fornitore.

**Quando parte.** Il calciatore risulta infortunato **e** nell'ultimo snapshot usabile
precedente in cui compariva (di qualsiasi partita) non lo era (titolare, panchina, un'altra
assenza come la squalifica, o un dubbio). È un passaggio visto, non uno stato:
- «Infortunato» = assenza di tipo `injury` che tiene fuori dalla partita (`blocks_selection`: la
  stessa condizione per cui l'app lo blocca in formazione). Un dubbio («Doubtful», «Day to day»),
  una squalifica e un rientro previsto prima del calcio d'inizio non contano.
- Solo snapshot usabili (validati o parziali, come le indicazioni in formazione): uno snapshot
  senza titolari (rifiutato) non conta né come avviso né come «stato precedente».
- Un calciatore visto per la prima volta già infortunato non avvisa (non si sa se è appena
  successo). Finché resta infortunato negli snapshot dopo, niente di nuovo. Non comparire nei
  snapshot non vuol dire essere tornato disponibile: serve comparire titolare o in panchina.
- Se torna disponibile in uno snapshot e poi si infortuna di nuovo, nuovo avviso.

**Chi la riceve.** Chi ha il calciatore in rosa **adesso**, e solo se il suo club ha una partita non
ancora iniziata (`NS`/`TBD`, calcio d'inizio futuro) nei prossimi **10 giorni**
(`PREDICTED_INJURY_HORIZON`). Stesso interruttore (`calciatori.infortunio`), push e orari di
silenzio delle altre.

**Una sola volta per episodio.** Codice `predicted_injury:{atleta}:{data del giorno}:{utente}:{squadra}`.
Un nuovo episodio lo stesso giorno del primo non manda un secondo avviso (stesso codice).

**Niente doppioni con `notify_availability`.** Se per lo stesso calciatore e la stessa partita (o,
senza partita nota, negli ultimi 10 giorni) `/injuries` ha già prodotto «Infortunio» a quel
proprietario (`availability:{id}:{utente}:{squadra}`), non si manda il secondo. Non vale al
contrario: se arrivasse prima l'avviso dalle formazioni probabili e poi quello da `/injuries`
(oggi il sync non gira), arriverebbero due avvisi.

**Testo** (template `risultati.infortunio` **v3**, la v2 resta com'era per `notify_availability`).
Titolo «Infortunio per A. Neri»; testo «A. Neri (Inter) è infortunato. Ritorno previsto: metà
dicembre 2026. Controlla la formazione del tuo Giulia United.». La frase «Ritorno previsto» c'è solo
se il fornitore dà un testo di rientro e non è solo una parola di stato («Out», «Injured»,
«Unknown»); il testo è tradotto da `notifications/absence_text.py`, copia in Python di
`italianAbsenceText` (`packages/contracts/src/providerAbsence.ts`): se cambi una, cambia anche
l'altra (stessi casi di prova). Il fornitore dà solo il testo del rientro, non il motivo né la data:
la data esatta (`expected_return_at`) non viene salvata.

**Link.** Scontro H2H del turno della squadra per la partita del club (`/turni/scontro/{id}`),
altrimenti `/formazione`, con `?lega=`.

**Limite di tempo.** Il giro delle formazioni probabili gira ogni ora, ma riscarica ogni partita
circa **una volta al giorno** (dopo le 07:00 UTC: `predicted_lineups_daily_refresh_hour_utc`; le
altre ore solo le partite senza dati dal mattino) e solo per le partite dei turni delle leghe nei
prossimi 4 giorni. L'avviso può quindi arrivare con un ritardo fino a circa un giorno dopo che il
fornitore lo ha segnalato, e non per partite oltre i 4 giorni. FotMob e Soccer-Oracle sono le
fonti: se non rispondono non arriva nulla.

## Preferenze granulari per evento (TASK5)

Oltre alla preferenza per categoria (`sistema`/`formazione`/`mercato`/
`risultati`, § sotto), esiste un secondo livello più fine — per singolo
evento, canali in-app e push indipendenti — definito in
`notifications/event_catalog.py` e persistito in
`notification_event_preferences` (`notifications/models.py`,
`NotificationEventPreference`). Un evento granulare può raggruppare più
`template_key` (es. `sistema.asta` copre tutte le fasi dell'asta live).

| Categoria evento | Evento | `template_key` coperti |
| --- | --- | --- |
| `calciatori` | `calciatori.gol` | `risultati.gol`, `risultati.gol_annullato` |
| `calciatori` | `calciatori.assist` | `risultati.assist`, `risultati.assist_annullato` |
| `calciatori` | `calciatori.ammonizione` | `risultati.ammonizione` |
| `calciatori` | `calciatori.espulsione` | `risultati.espulsione` |
| `calciatori` | `calciatori.sostituzione` | `risultati.sostituzione` |
| `calciatori` | `calciatori.infortunio` | `risultati.infortunio` (v2 da `/injuries`, v3 dalle probabili formazioni) |
| `calciatori` | `calciatori.squalifica` | `risultati.squalifica` |
| `calciatori` | `calciatori.formazioni_ufficiali` | `risultati.formazioni_ufficiali` (29/11, release 1.5) |
| `sistema` | `sistema.scambi` | `mercato.scambio` |
| `sistema` | `sistema.asta` | `mercato.esito_busta`, `mercato.asta_live_iniziata`, `mercato.asta_live_aggiudicato`, `mercato.asta_live_sorpassato`, `mercato.asta_live_scambio_richiesto` |
| `sistema` | `sistema.formazione` | `formazione.scadenza_turno`, `formazione.blocco_imminente` |
| `sistema` | `sistema.turno_omologato` | `risultati.omologazione`, `risultati.correzione` |
| `sistema` | `sistema.avvisi_operatori` | `sistema.generico` (avvisi EP09-06) |

Un `template_key` non in questa tabella (es. `sistema.invito_lega`) resta
governato **solo** dalla preferenza di categoria: nessuna regressione per
gli eventi non ancora granularizzati.

Default: nessuna riga per (utente, evento) = **tutto attivo**, sia in-app
che push.

Gating all'invio (`notifications/service.py`, `create_notification`):
1. preferenza di categoria spenta → nessuna riga creata (comportamento
   preesistente, invariato);
2. altrimenti, se l'evento granulare ha `inAppEnabled: false` → nessuna riga
   creata (stesso effetto della categoria, ma per un solo evento);
3. altrimenti, se l'evento granulare ha `pushEnabled: false` → la riga
   in-app viene creata normalmente (compare in campanella), ma la push per
   *questa* notifica viene saltata.

Non esiste "solo push senza riga in-app": push ed email sono sempre state
agganciate all'esistenza della riga (vedi `email_dispatch.py`), ed è lo
stesso principio esteso qui — spegnere l'in-app di un evento spegne anche
la sua push.

### Contratto

`GET /notifications/preferences` → `200`:

```json
{
  "items": [
    { "category": "sistema", "inAppEnabled": true },
    { "category": "formazione", "inAppEnabled": true },
    { "category": "mercato", "inAppEnabled": true },
    { "category": "risultati", "inAppEnabled": true }
  ],
  "events": [
    {
      "eventKey": "calciatori.gol",
      "category": "calciatori",
      "label": "Gol",
      "inAppEnabled": true,
      "pushEnabled": true
    }
  ]
}
```

`items` resta per compatibilità (EP09-01); `events` è l'aggiunta di TASK5.

`PUT /notifications/preferences` accetta due forme nello stesso corpo,
selezionate da quale campo è presente (non entrambe insieme):

```json
// forma per categoria (compatibilità)
{ "category": "mercato", "inAppEnabled": false }

// forma granulare per evento — almeno uno dei due booleani, l'altro resta invariato
{ "eventKey": "calciatori.gol", "pushEnabled": false }
```

Risposta: stesso corpo di `GET /notifications/preferences` con lo stato
aggiornato. Errori `400` con `code`:

| `code` | Quando |
| --- | --- |
| `invalid_category` | `category` non è una categoria valida |
| `invalid_event_key` | `eventKey` non è un evento del catalogo |
| `invalid_preference_request` | `category` ed `eventKey` insieme, nessuno dei due, o `eventKey` senza alcun canale specificato |

## Reminder formazione: scadenza turno vs blocco per-calciatore

Due job periodici distinti, entrambi categoria `formazione`:

| | `formazione.scadenza_turno` (`LineupReminderService`) | `formazione.blocco_imminente` (`LineupLockReminderService`) |
| --- | --- | --- |
| Quando avvisa | Una volta per turno: il `round.cutoff_at` (primo kickoff del turno) si avvicina e la squadra non ha ancora salvato **nessuna** formazione. | Per **ogni** prossimo istante di lock progressivo per-calciatore (`fantasy_lineups.rules.next_unlocked_kickoff`, lo stesso calcolo del countdown "Prossimo blocco" in UI) — anche con una formazione già salvata, perché il lock riguarda chi può ancora essere spostato, non il salvataggio in sé. |
| Quanti avvisi per turno | Al massimo 1 (finché non salvi). | Uno per ogni istante di blocco distinto del turno (più fixture a orari diversi → più avvisi in sequenza). |
| Quanti calciatori coinvolge | — (riguarda l'intera formazione). | Da 1 a N: tutti i calciatori di rosa il cui kickoff coincide con quell'istante. Il testo riporta solo il conteggio, mai i nomi. |
| Dedup | `(round, team)`. | `(round, team, istante di blocco)` — un istante già notificato non si ripete, il successivo sì. |
| Deep link | `/formazione` | `/formazione` |

Entrambi condividono la stessa query dei kickoff reali per atleta
(`fantasy_lineups.kickoffs.athlete_kickoffs`, estratta da
`FantasyLineupService._athlete_kickoffs` apposta per essere riusabile da un
job periodico senza un `LeagueAccess` autenticato).

### «Scadenza formazione in arrivo» arriva dopo «Turno aperto» (11/12)

Entrambi partono quando il blocco del turno entra nelle ultime 24 ore, ma da due lavori diversi:
«Scadenza» dal job `notifications.send_lineup_reminders` (ogni 15 minuti), «Turno aperto» dal giro
orario `fantasy_turns.ensure_upcoming` (`notify_turns_locking_soon`) o all'apertura del turno. Così
la scadenza arrivava 12-17 minuti prima del turno aperto (QA del 10-11/12/2026). Ora il promemoria
di un turno aspetta che «Turno aperto» di quel turno sia partito da almeno 5 minuti
(`TURN_OPENED_GAP` in `notifications/reminder_service.py`): arriva al giro successivo, qualche
minuto dopo. Non si perde mai: l'attesa vale solo nelle prime 2 ore della finestra di «Turno
aperto» (`TURN_OPENED_MAX_WAIT`); se il giro orario è fermo o in ritardo, o nessuno riceve «Turno
aperto» (preferenze), il promemoria parte lo stesso, comunque più di 20 ore prima del blocco. Un
promemoria più vicino al blocco, o configurato con più di 24 ore di anticipo, non aspetta.

### Chi riposa nel turno non riceve questi avvisi (29/11)

Nelle leghe con un numero dispari di squadre ogni turno una squadra riposa: ha il riposo
(bye) del calendario H2H nella giornata ospitata dal turno, quindi nessuno scontro da giocare
e nessuna formazione da preparare. Decisione di Rosario: non riceve **«Turno aperto»**
(`turni.aperto`, `notifications.league_events.notify_turn_opened`, anche dal giro orario
`notify_turns_locking_soon`) né **«Scadenza formazione in arrivo»** (`formazione.scadenza_turno`,
`LineupReminderService`). «Blocco formazione in arrivo» (`formazione.blocco_imminente`) la
escludeva già dal 21/11: ora le tre notifiche di formazione seguono la stessa regola, tutte con
`leagues.calendar_round_mapping.resting_membership_ids`.

- L'esclusione è **per lega e per turno**: chi riposa in una lega e gioca in un'altra riceve
  l'avviso dell'altra; chi riposa solo in un turno successivo riceve l'avviso di questo.
- Senza calendario H2H, o con un turno che non ospita nessuna giornata, non riposa nessuno:
  tutti ricevono l'avviso come prima.
- **Non** cambia per gli avvisi sui risultati: «Turno omologato» e «Correzione del turno»
  (`risultati.omologazione`, `risultati.correzione`) arrivano a tutta la lega, chi riposa
  compreso (riguardano la classifica, non una formazione da salvare). Anche gli avvisi dal vivo
  sui calciatori in rosa (gol, assist, cartellini, infortuni) restano a chi ha il calciatore:
  se un domani si volesse escludere chi riposa anche lì sarebbe una decisione a parte.

### Variabili

| Variabile | Dove | Effetto |
| --- | --- | --- |
| `NOTIFICATIONS_LINEUP_REMINDER_ENABLED` | API e worker | Interruttore `scadenza_turno`, default acceso. |
| `NOTIFICATIONS_LINEUP_REMINDER_INTERVAL_SECONDS` | worker | Ogni quanto gira il job (default 15 min). |
| `NOTIFICATIONS_LINEUP_REMINDER_WINDOW_HOURS` | API e worker | Quanto in anticipo sul cutoff (default 24h). |
| `NOTIFICATIONS_LINEUP_LOCK_REMINDER_ENABLED` | API e worker | Interruttore `blocco_imminente`, default acceso. |
| `NOTIFICATIONS_LINEUP_LOCK_REMINDER_INTERVAL_SECONDS` | worker | Ogni quanto gira il job (default 5 min). |
| `NOTIFICATIONS_LINEUP_LOCK_REMINDER_WINDOW_MINUTES` | API e worker | Quanto in anticipo sul prossimo istante di blocco (default 60 min). |

## Push (EP09-05)

Oltre all'in-app (sempre) e all'email (se abilitata, vedi sopra), ogni
notifica creata prova anche a mandare una push Expo — stessa logica
dell'email: mai bloccante, mai propaga un errore, salta se l'utente ha
`notifications_push` spento nel profilo (il campo esisteva già ma prima non
era collegato a nulla) o se siamo in orario di silenzio.

| Metodo | Path | Permesso | Descrizione |
| --- | --- | --- | --- |
| `POST` | `/notifications/push-devices` | autenticato | Registra (o sposta su questo utente) il token Expo del dispositivo. Body: `{ "token": "ExponentPushToken[...]", "platform": "ios"\|"android" }` |
| `DELETE` | `/notifications/push-devices/{token}` | autenticato | Rimuove il token. No-op silenzioso se il token non è tuo. |

L'upsert è per `token`, non per `(user, token)`: un reinstall o un login con
un altro account sullo stesso dispositivo sposta il token al nuovo
proprietario invece di duplicarlo.

Quando Expo risponde `DeviceNotRegistered` per un token (disinstallazione),
il token viene marcato `revoked_at` e non viene più usato — non c'è ancora
un job di pulizia dei receipt differiti di Expo (il controllo è solo sul
ticket immediato), è un miglioramento futuro, non un bug noto.

### Variabili

| Variabile | Dove | Effetto |
| --- | --- | --- |
| `NOTIFICATIONS_ROUTINE_EMAIL_ENABLED` | API e worker | Interruttore globale per l'email delle notifiche di routine, default **spento** (Task 6b). |
| `NOTIFICATIONS_PUSH_ENABLED` | API e worker | Interruttore globale, default acceso. |
| `EXPO_PUSH_BASE_URL` | opzionale | Default `https://exp.host/--/api/v2/push/send`. |
| `EXPO_PUSH_ACCESS_TOKEN` | opzionale | Token per la modalità "enhanced security" di Expo (stesso schema OAuth usato altrove nell'API). Mai nei log. |
| `EXPO_PUSH_TIMEOUT_SECONDS` | opzionale | Default 10. |

### Cosa manca lato mobile (non toccato da questo lavoro — `apps/mobile` resta di chi fa la grafica)

1. Installare `expo-notifications`.
2. Chiedere il permesso e ottenere l'Expo push token (`Notifications.getExpoPushTokenAsync()`).
3. Chiamare `POST /notifications/push-devices` con quel token dopo login/avvio app, e ad ogni refresh del token.
4. Chiamare `DELETE /notifications/push-devices/{token}` al logout (best-effort).
5. Il payload `data` della push contiene `notificationId`, `deepLink`, `category` — stessa forma dei deep link già gestiti da `notificationDestination.ts` per il tap sulle notifiche in-app, così il tap su una push può riusare la stessa mappatura.

### Cosa manca ancora, in generale (fuori da questo giro)

- Eventi live (`notifications/match_events.py`, categoria `risultati`): gol/rigore segnato e cartellino rosso durante la partita, infortunio/squalifica alla creazione della disponibilità (il sync `/injuries` non è pianificato da nessun giro: in pratica «Infortunio» arriva dalle probabili formazioni, § «Infortunio anche durante la settimana»). Solo a chi ha il giocatore in rosa; dedup per evento e utente; mai bloccante per la sync dati. Autogol e gialli ignorati. Gol o assist poi annullati: «Gol annullato» / «Assist annullato» (§ sopra). «Formazioni ufficiali» all'uscita delle formazioni (§ sopra).
- Nessun web push (service worker/VAPID) per `apps/web` — solo mobile per ora.
- Nessun realtime in-app (SSE/WebSocket): il centro notifiche web fa polling ogni 20s (`useNotificationCenter.ts`), il contatore si aggiorna al ritorno di focus, non istantaneamente.

## Sezione operatori (EP09-06)

Tutte sotto `/admin/notifications`, permesso `global:operate`. Tipi TS in `packages/contracts/src/notifications.ts`.

| Metodo | Path | Descrizione |
| --- | --- | --- |
| `GET` | `/recipients` | Utenti umani; filtri `search`, `leagueId`, `pushOnly`, `noPush`, `operatorsOnly`, `page`, `pageSize` (10). Include `counts` `{all, push, noPush, operators}` calcolati con ricerca e lega applicate. |
| `POST` | `/broadcasts` | Crea un avviso. Pubblico `all`, `leagues` o `users` (meno `excludeUserIds`): "seleziona tutti gli N" = `mode: "all"` con gli esclusi, senza elencare gli id. |
| `GET` | `/broadcasts` | Storico; `deliveredCount`/`readCount` si ricavano dalle notifiche create. `kind: "test"` compare con `status: "test"`. |
| `DELETE` | `/broadcasts/{id}` | Annulla un avviso ancora programmato (204, altrimenti 404). |
| `GET` / `POST` | `/test-samples` | Elenco `{items}` dei tipi di prova / invio (`sampleKeys`, `userIds`, default tutti a chi chiama) → `{createdCount, recipientCount}`. |

Errori 422 con `code`: `email_unavailable` (nessun provider email), `invalid_deep_link`, `invalid_kind`, `invalid_category`, `invalid_audience`, `empty_audience`.

`push: true` manda la push solo a chi ha preferenza accesa e un dispositivo registrato (`pushCount`); `inApp` c'è sempre. Un `scheduledAt` futuro salva l'avviso e lo invia il job `notifications.dispatch_broadcasts` (ogni 60 s, `NOTIFICATIONS_BROADCAST_DISPATCH_*`).

**`deepLink` validi** (quelli che l'app mobile sa aprire): `/` (home della lega), `/inviti`, `/formazione`, `/classifica`, `/turni`, `/rosa`, `/asta`, `/svincolati`, `/scambi`, `/mercato`, `/profilo` (anche con sottopercorso o query). Altro: 422.

## Email operatore dal portale (Task 6c)

Tutte sotto `/admin/notifications`, permesso `global:operate` (stesso schema
dei broadcast sopra). L'operatore sceglie i destinatari con lo **stesso**
meccanismo dei broadcast (`GET /recipients` per sfogliarli, stesso oggetto
`audience` di `POST /broadcasts`: `all`, `leagues` o `users`, più
`excludeUserIds`), ma qui l'invio è un'email vera, non una notifica in-app.

| Metodo | Path | Request | Response |
| --- | --- | --- | --- |
| `POST` | `/admin/notifications/emails` | `{ "subject": string (1-120), "body": string (1-5000), "audience": { "mode": "all"\|"leagues"\|"users", "leagueIds": [uuid], "userIds": [uuid], "excludeUserIds": [uuid] } }` | `{ "id": uuid, "recipientCount": number }` |
| `GET` | `/admin/notifications/emails?page&pageSize` | — | `{ "items": [{ "id", "subject", "audienceLabel", "recipientCount", "sentAt", "createdByUserId" }], "total", "page", "pageSize" }` |

Errori 422 con `code`: `empty_message` (oggetto o testo vuoti dopo trim),
`empty_audience` (nessun destinatario per il pubblico scelto), più gli stessi
errori di validazione del pubblico già usati da `/broadcasts`
(`invalid_audience` se `mode` non è uno dei tre valori).

Dettagli di implementazione:

- Riusa `broadcast_service.resolve_audience`/`audience_label` — stessa
  risoluzione destinatari (solo utenti umani, non cancellati) dei broadcast.
- Non passa dal centro notifiche (`NotificationService`): nessuna riga in
  `notifications`, nessun `dedup_key`. Lo storico vive in una tabella
  dedicata, `operator_email_logs` (migrazione
  `backend/alembic/versions/98ca03d4135d_operator_email_logs.py`):
  `subject`, `body`, `audience`, `audience_label`, `recipient_count`,
  `created_by_user_id`, `sent_at`.
- Invia tramite lo stesso outbox email di sempre
  (`mail.tasks.send_message_task`, template `operator_email`); un fallimento
  di invio per un singolo destinatario non blocca gli altri né impedisce la
  registrazione nello storico (stesso "non deve mai bloccare" di
  `email_dispatch.py` / `push_dispatch.py`).
- **Non** passa dal flag `NOTIFICATIONS_ROUTINE_EMAIL_ENABLED` né dal toggle
  di profilo `notifications_email`: è un invio deciso da un operatore, non
  un trigger automatico. Motivazione completa in
  [`docs/operations/email_notifications.md`](../operations/email_notifications.md).

## Idempotenza

`create_notification` è idempotente su `dedup_key`: se esiste già una riga con
la stessa chiave, viene restituita quella invece di crearne una nuova. Un
retry o due richieste concorrenti non generano duplicati. Se l'utente ha
disattivato la categoria nelle preferenze, non viene creata alcuna riga.

## Invito nominativo e badge inviti (EP13-P07)

### Notifica

Alla creazione di un invito nominativo il destinatario riceve una notifica
`sistema` con template `sistema.invito_lega` v1 e deep link `/inviti`.
Il link porta agli **inviti**, non alla lega: finché l'invito non è accettato
il destinatario non ha accesso alla lega.

`dedup_key = named_invite:<invite_id>`. Un fantallenatore IA non riceve nulla:
entra automaticamente e non ha nulla da decidere.

### Due conteggi distinti

| Conteggio | Cosa misura | Dove |
| --- | --- | --- |
| Notifiche non lette | Notifiche mai aperte, di qualsiasi categoria | Campanella (web) / schermata Notifiche (mobile) |
| `pendingInviteCount` | Inviti nominativi **ancora da decidere** | Badge rosso sulla voce «Inviti ricevuti» |

`GET /leagues/inviti-ricevuti/conteggio` conta solo gli inviti `pending` **non
scaduti**, riconciliando prima quelli scaduti.

I due valori **possono differire, ed è corretto**: leggere la notifica azzera
l'unread ma **non chiude l'invito**, che resta pendente finché non viene
accettato, rifiutato, revocato o scaduto. Un test di integrazione copre
esattamente questa distinzione.

### Aggiornamento del badge

Nessun polling: il conteggio cambia raramente. Si aggiorna quando la superficie
torna attiva — `focus` della finestra sul web, apertura del menu su mobile — e
dopo ogni azione su un invito. Coerente con la sospensione a schermata inattiva
introdotta in EP13-P04.

Il badge mostra `99+` oltre 99 e sparisce a zero; l'etichetta accessibile
riporta il conteggio esteso. Il badge è **accessorio**: se la chiamata
fallisce si degrada a zero senza rompere la navigazione.

### Parità mobile

Prima di EP13-P07 `apps/mobile` **non aveva alcuna superficie notifiche**:
nessun client API, nessun centro, nessuna campanella. La card ha aggiunto
client API, schermata `Notifications` (elenco, segna come letta, segna tutte
lette, apertura deep link) ed entry point nel drawer, oltre al badge sulla voce
inviti.

I deep link interni sono mappati alle route mobili equivalenti
(`/inviti` → `ReceivedInvites`); un deep link senza mappatura segna la notifica
come letta senza navigare, invece di fallire.

### Lega della notifica: cosa apre il tocco (sito e app)

Ogni notifica di una lega porta `?lega=<id>` nel deep link (`_league_link` in
`notifications/templates.py`); lo stesso deep link arriva nei dati della push
(`data.deepLink`). Il tocco su una notifica (campanella del sito, elenco
notifiche dell'app, push) funziona così, uguale su sito e app:

| La lega del link | Cosa succede |
| --- | --- |
| È una lega dell'utente, diversa da quella attiva | Si rende attiva quella lega (21/11), poi si apre la pagina del link: scambi, formazione, turni, scontro, amministrazione, asta, svincolati, classifica, fantallenatori, Rosa con la scelta del sostituto |
| È già la lega attiva | Si apre la pagina del link |
| **Non è tra le leghe dell'utente** (eliminata, oppure lasciata o tolta) | **Si apre la Home. La lega attiva non cambia** (decisione di Rosario del 29/11) |
| Il link non ha `?lega=` (inviti, operatori, segnalazioni, «Lega eliminata» con link `/`) | Si apre la pagina del link, come prima |
| Il link non ha una pagina conosciuta | Come prima: la notifica si segna letta e non si apre nulla |

Perché: dal 21/11 al 29/11 una lega persa lasciava la pagina del link aperta
nella lega attiva, ma le pagine riservate (per esempio «Amministrazione lega»,
dal «La lega è al completo») mostravano «Permessi insufficienti» perché nella
lega attiva l'utente non è amministratore. Il test del 21/11 che fissava quel
comportamento (`NotificationLeagueSwitch.test.tsx` e `notificationDestination.test.ts`)
ora chiede la Home.

Dove: sito, `notificationPathForSession` in
`apps/web/src/notifications/notificationDestination.ts` (usata da
`NotificationCenter`, sia per il collegamento sia per il clic; non nella
modalità demo e non mentre l'accesso si sta ancora caricando); app,
`notificationPathForSession` e `planNotificationOpen` in
`apps/mobile/src/navigation/notificationDestination.ts` (usate da
`NotificationsScreen` e da `usePushNotifications`, anche con l'app riaperta da
ferma). I link `fantappero://` e `https://…fantappero.it` dell'app
(`apps/mobile/src/navigation/deepLinks.ts`) non c'entrano: aprono solo accesso,
conferma email, nuova password e invito con token, mai una notifica di lega. Il
server non cambia.

## Verifica

```bash
docker compose --env-file infra/local/.env.example run --rm api sh -lc \
  'DATABASE_URL="$TEST_DATABASE_URL" python -m pytest tests/integration/leagues/test_invite_notifications.py -ra'
```
