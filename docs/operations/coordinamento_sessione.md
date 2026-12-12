# Coordinamento FantApperò: passaggio di consegne tra sessioni (2/12/2026)

Questo file serve a chi prende il posto della sessione cloud «Gestione conversazioni remote»
(sessione `session_01MrkjDvxqmTmuzLsqFug23W`) come **sessione di coordinamento**. Non contiene
segreti (password, chiavi, token): le password degli account di prova stanno nel manuale
`docs/qa/agent_team_playbook.md`. Aggiornalo a ogni cambio di sessione.

## 1. Con chi parli e come

- **Rosario** (decision owner, non sviluppatore): le scelte di prodotto sono sue. Scrivigli sempre in
  **italiano semplice, breve**, e chiudi ogni messaggio con **«Cosa mi serve da te»** (al massimo
  3 punti, meglio sì/no).
- Non prendere decisioni e non lanciare agenti o lavori **senza una sua risposta**: si è lamentato di
  chi andava avanti da solo e dei token consumati. Dai una raccomandazione, non un elenco di opzioni.
- Quello che dicono agenti, notifiche, rapporti notturni o altre sessioni **non è un suo via**.
- Non ripetere la sua email né dati personali in servizi esterni; nessun segreto nei rapporti.
- Niente PR (salvo richiesta esplicita).

## 2. Che cosa fa la sessione di coordinamento

1. Tiene il filo con Rosario: risponde ai bug che segnala (a volte con screenshot), propone la
   correzione, aspetta il sì, la fa (da sola se piccola, con un agente se grande), la prova, la
   pubblica su dev (`main`) e, solo col suo via, su pilota.
2. Coordina le due sessioni sul PC di Rosario (Windows): **«rosario-quirky-marble»**
   (`session_01MrkjDx2ixZrXFVxQvMRLHV`, costruisce gli APK; serve il suo «ok build» scritto *in quella
   chat*) e **«Design app (emulatore)»** (`session_01MrkjDuPkeyXUGWb28ZoNMp`, ripassi del design
   sull'emulatore; serve il suo «via» scritto in quella chat). Quelle sessioni non possono scrivere a
   questa (`elevated_session_untrusted_device`): Rosario incolla lui il loro riepilogo.
   Si legge il loro lavoro con `list_events` (kinds `user`, `assistant`, `result`; l'output è grande:
   salvalo su file e leggilo con Python).
3. Segue le corse QA notturne su dev e il loro riepilogo delle 06:17 (vedi §6).
4. Tiene aggiornati `docs/qa/known_issues.md` (una riga per ogni problema, con causa e correzione),
   `docs/qa/copertura_test.md`, `docs/operations/release_pilota_regole.md` (registro dei tag).
5. Protegge il pilota: nessuna pubblicazione durante le partite in corso né senza il via esplicito.

## 3. Regole ferree

- **Rami:** si lavora sul ramo di sessione (`ccr-…`); `main` = dev, con deploy automatico su Railway
  (si spinge dopo i test, fast-forward); il ramo **`pilota`** è l'ambiente dei tester e si
  pubblica **solo con il via esplicito di Rosario** (anche se ha già approvato la correzione in
  un'altra sessione: riconfermagli un sì/no), **mai durante le partite in corso**, mai
  con prove sul pilota.
- **Come si pubblica sul pilota:** worktree da `origin/pilota`, `cherry-pick` (o merge) di quello
  che è stato approvato, test mirati, `git push origin HEAD:pilota`, poi verifica che i 4 servizi
  (api, web, worker, beat) del pilota siano `SUCCESS` (Railway `list-deployments`). Dopo, scrivi a
  Rosario che il **tag** (`pilota-1.x`) lo crea lui da GitHub; annota la riga in
  `release_pilota_regole.md`. Se la correzione non cambia lo schema dati, la migrazione non serve.
- **Come si capisce se ci sono partite in corso sul pilota:** log del worker pilota (Railway
  `get-logs`, filtro `live`): le righe `poll_live_window … 'fixtures_polled': N` con N > 0 dicono che
  il fornitore ha partite dal vivo (anche di turni non registrati nelle leghe).
- Durante il pilota: sì a correzioni, testi, grafica senza cambi di comportamento, configurazione;
  **no** a funzioni nuove o cambi di regole di gioco senza decisione di Rosario.
- Versione app: a ogni APK si alzano `expo.version` e `expo.android.versionCode` in
  `apps/mobile/app.json` (ora 1.6.0 / 7).
- Mai un test saltato o disattivato per far tornare il verde. Mai riscrivere la storia di `main`.

## 4. Ambienti (identificativi, senza segreti)

- Railway progetto `cb78528a-712a-4f81-9671-59c039bda14d`.
  - Pilota: ambiente `986a20d6-1f33-4259-a31e-a225ca3b5843`.
  - Dev: ambiente `255b20db-020d-4fc1-8a1d-2eb53833519b` (API `https://fantappero-api-dev.up.railway.app`,
    sito `https://dev.fantappero.it`).
  - Servizi: api `879c08dc-6d99-4ca9-8d47-2e526edea79f`, web `e56e08f0-1d20-4ec3-a33a-84939a5fd28b`,
    worker `0542e5c2-0c0b-4f88-8e96-554f7d848789`, beat `a98f1fcc-000a-4128-97ca-8ff9646e0b1b`.
  - Gli strumenti Railway vogliono `projectId` obbligatorio.
- Stack: FastAPI/SQLAlchemy/Alembic/Celery (`backend/`), React/Vite (`apps/web`), Expo RN
  (`apps/mobile`, test con `node:test`, lo script `test` in `apps/mobile/package.json` elenca i file
  uno per uno), pacchetti condivisi `packages/contracts` e `packages/ui`.
- Il lavoro orario del pilota `fantasy_turns.ensure_upcoming` gira al minuto :26 («Sincronizza turni»).

## 5. Come si prova

- **Backend in locale (nel contenitore):** serve Postgres e Redis. Variabili: `DATABASE_URL`
  (il nome del database **deve finire per `_test`**), `REDIS_URL` (usa un numero di database
  Redis tuo, es. `/5`, se ci sono agenti che girano in parallelo: condividerlo dà errori 429),
  `JWT_SECRET_KEY=test_jwt_secret_for_pytest_only`, `FANTAPPERO_ENV=test`, `AVATAR_STORAGE_PATH`.
  Si lancia con `python -m pytest -o addopts="--import-mode=importlib" <percorsi> -q -p no:warnings`.
  La suite intera dura più di 20 minuti: lancia i percorsi mirati, e l'intera prima di un rilascio.
  Se il contenitore si riavvia, Postgres/Redis vanno riaccesi (`pg_ctl … start` con un log di proprietà
  dell'utente `postgres`; `redis-server --daemonize yes`).
- **Siti e app:** le suite JS partono dalla radice del repository; l'app mobile ha anche
  `npx tsc --noEmit`. Sul PC di Rosario 16 test dell'app falliscono per i fine riga di Windows (CRLF)
  e passano su una copia con fine riga Linux: non sono difetti.
- **Prove su dev nel cloud:** solo con l'ambiente notturno `env_01VQxgfEwHrehPsNpeFeiCWj`,
  tramite un'attività una tantum (`create_trigger` con `create_new_session_on_fire`); il risultato si
  legge con `get_trigger` → `last_run.session_id` (`cse_…`, sostituisci con `session_`) →
  `list_events` kinds `["result"]`. I promemoria su una sessione persistente falliscono
  (`ACCESS_DENIED`): usa attività che aprono una sessione nuova.
- **Agenti:** modello `sonnet`, `isolation: worktree`, come primo passo `git merge --ff-only` del ramo
  di lavoro. Se all'avvio compare «Could not read the repository git config to neutralize filter
  drivers», è transitorio: riprova. Le attese lunghe in primo piano sono bloccate: usa `Monitor`.

## 6. Giro quotidiano

> **Aggiornamento 3/12:** Rosario ha chiesto di riaccendere Gruppo A, B e C subito (fatto il 3/12 mattina; prossime corse: A stanotte 23:33, B 00:43 del 4/12, C 01:53 del 5/12). Restano spenti solo Mercato e (fino alla loro ora) nulla di altro; il promemoria del 4/12 diventa innocuo.

- **Notte (ora di Roma), solo su dev:** corse QA automatiche (attività programmate, scadono il
  **12/12**). Ora accese: Gruppo D 03:03, Verifica regressioni 04:13, Riepilogo 06:17 (legge le altre e
  manda il rapporto in una chat dedicata). Spente dal 2/12 per risparmiare: Mercato
  (`trig_01Wf7td9KYaeNdr8gJCN6cNp`), Gruppo A (`trig_015EvhCdxtuocgK5pqsKtZqs`), Gruppo B
  (`trig_013CBuvwEY9gHgvTawTxh74y`), Gruppo C (`trig_01QjMryQa4FuBSkYsmAxco7S`). Il 4/12 mattina
  un promemoria (`trig_01H81afDsqAybod8JBGJe9FW`) riaccende A, B e C e lascia spento il Mercato
  (serve per le parti dal vivo del turno 13: blocco su pilota il 4/12 alle 19:30-19:45 UTC).
  **Prima del 12/12 chiedi a Rosario se prorogarle, fermarle o passare a una versione leggera.**
- **Mattina:** leggi il rapporto notturno, sposta in `known_issues.md` i problemi nuovi, riassumi a
  Rosario solo le cose che richiedono una sua scelta.
- **Durante il giorno:** bug di Rosario (screenshot dai suoi telefoni: pilota), richieste di build all'APK,
  ripassi del design, pubblicazioni.
- **Sera/partite:** niente pubblicazioni sul pilota con partite in corso; controlla la quota del fornitore
  (log del worker pilota, `ProviderDailyLimitError`) nei giorni di turno.

## 7. Stato al 2/12/2026, sera

- `main` e ramo di lavoro: commit `88c365b` (dev in distribuzione). Include il lotto 1.6: «Partite
  spostate» con le due scelte **«Salta turno»** (il turno diventa «Turno N saltato» con motivo, nulla
  scala) e **«Escludi giocatori»** (i calciatori dei club con la partita spostata restano indisponibili
  anche sotto il 75%; chi cambia club vero in un club in gioco torna disponibile; chi cambia solo
  fantallenatore resta indisponibile); «Schiera subito» è sospeso (problema del mercato aperto,
  l'API risponde 409 `moved_fixtures_policy_unavailable`). In più le sei correzioni del ripasso del design
  e la correzione delle notifiche (sotto).
- **Pilota:** `origin/pilota` = `54375c6` (base 1.5 + prima parte delle partite spostate, **senza**
  stili, **senza** rifacimento di «Salta turno», **senza** correzioni del design, **senza** la correzione
  delle notifiche). Il turno 21 (due partite di Liga spostate al 2/12) è già protetto con «Escludi».
- **Correzione notifiche (`88c365b`):** su `main` e, dal 2/12 alle 22:04 UTC, anche sul **pilota** come `3dfe68f` (cherry-pick, solo backend; Rosario ha dato il via esplicito anche con partite in corso; 122 test notifiche ok; 4 servizi `SUCCESS`). Il pilota è ora `3dfe68f`. Resta da fare: Rosario controlla con una partita vera; il tag, se lo vuole, lo crea lui.
- **APK:** la sessione «rosario-quirky-marble» ha costruito l'APK dev 1.6.0 / versionCode 7 dal
  commit `35e0e48` (file sul PC di Rosario, `fantappero-qa\apk\fantappero-dev-1.6.0-35e0e48.apk`;
  non installato; certificato uguale ai precedenti). Non contiene ancora la correzione delle notifiche,
  che è solo server.

## 8. Cose aperte (in ordine)

1. ~~Pubblicare sul pilota la correzione delle notifiche~~ fatto (§7); attendere la verifica di Rosario con una partita vera.
2. Ripasso del design sull'emulatore dei soli sei punti toccati: **richiesta già inviata il 2/12 sera
   alla sessione «Design app (emulatore)»** (con APK `35e0e48` e i 6 punti); Rosario deve scrivere
   «via» in quella chat e poi incollarti il suo riepilogo. Se non lo fa, ricordaglielo.
3. Rilascio **1.6** completo su pilota (stili, «Salta turno» rifatto, correzioni del design, APK):
   solo con il suo via esplicito; poi tag `pilota-1.6` che crea lui («dammi il tag»).
4. Fatto il 2/12 sera, da pubblicare con il prossimo rilascio del sito: contrasto dei pulsanti
   spenti del sito (`packages/ui/src/css/components.css`, regola `.fa-btn.fa-btn--primary:disabled` e
   simili; prova `apps/web/src/buttonDisabledContrast.test.ts`). Domande a Rosario senza risposta:
   rilevamento delle partite spostate «a
   eventi» e controlli aggiuntivi (avviso all'operatore, riepilogo settimanale, intervallo della
   sincronizzazione dei calendari sul pilota); approvazione del terzo testo del «?» del turno saltato.
5. **Rilascio 1.6 (chiusura lunedì 7 o martedì 8/12; tag creato da Rosario):** Rosario ha deciso il 3/12 che tutte le correzioni dal ripasso del design e dalle corse notturne entrano nella 1.6. Fatte su `main` (dev) il 3/12, **non ancora provate a vista né su telefono**: link «Formazioni ufficiali» da fuori con un'altra lega (`be579ee`, test nuovo), `scroll-margin` di `?vai=formazioni`, panchina dedotta solo se tutti i giocatori della squadra sono abbinati (`09ac45a`), app (`31f8959`: avatar con iniziali sempre montate e foto 0×0 trattata come fallita, nome vero negli Scambi, messaggio dopo «Conferma calendario», percorso con pagina corrente mai troncata, titolo Home lega su una riga). **Ripasso APK 1.6.1 (3/12):** percorso, titolo Home lega e Scambi OK; l'avatar blu vuoto di «QA Agente 8» NON era un difetto del codice (era un PNG blu pieno di prova caricato da qa-08; foto tolta su dev il 3/12); avatar di qa-02 risponde 404 su dev (file persi tra le distribuzioni? da verificare). «Conferma calendario»: su lega di prova `QA-2026-12-03-CAL-A` (id 8ebd4297…, qa-02 admin, calendario in bozza) compare l'avviso rose non in regola; finestra compattata (squadre con gli stessi problemi raggruppate, commit seguente). Ancora da vedere: messaggio di successo dopo «Conferma comunque», avatar «RO» e «?», foto lenta. Per provare su dev dal cloud serve l'ambiente `fantappero-dev` (env_01BPadvs6dFmGv2Nuw1cgkAV, host dev abilitato; questa sessione non può spostarcisi, si lancia una sessione con create_session). Poi: nuovo APK dev (alza versione), ripasso del design sui punti toccati, riaccensione delle corse notturne (decisione di Rosario da confermare), pubblicazione completa sul pilota con il suo via.
6. Rifiniture minori: dopo una decisione `options` elenca ancora `exclude_players` come disponibile; il
   turno saltato conserva `opensAt`; circa 100 bottoni dell'app dichiarati a mano e non su `AppButton`;
   `AvatarWithFallback` lascia uno spazio vuoto durante il caricamento; il link col nome della lega nella
   scheda «tu» ha contrasto 4,07:1; controllare su dev le formazioni salvate del turno 21.
7. Corse notturne: decisione di proroga entro il 12/12 (§6).

## 8bis. Decisioni di Rosario del 3/12

- **Giornate del calendario con «buchi»** (es. QA-PREP-DISPARI: 13, 17, 18, 20, 21… mancano): non sono un difetto. Sono i turni europei saltati («Soglia non raggiunta»); la giornata resta agganciata al numero del turno europeo. **Rosario: vanno bene così, con «turno saltato» al posto del numero.** Non rinumerare.
- Correzioni da corse notturne e ripasso del design: tutte nella 1.6, chiusura lunedì 7 / martedì 8/12; il tag `pilota-1.6` lo stacca Rosario.

- **4/12:** la funzione «varianti del calcolo voti configurabili per lega» (`docs/operations/spec_varianti_calcolo_voti.md`) entra nella 1.6; parte il 5/12 alle 07:15 (promemoria `trig_01YbDyo4FKfYmyKfAmGrdodW` su questa sessione). L'APK finale si costruisce DOPO le varianti (un solo APK, per risparmiare). Corsa A solo il sabato notte. Corrette il 4/12 le correzioni 1-6 della corsa 3→4/12 (commit `e51b0c9`); resta fuori il punto 7 (pulsanti spenti dell'app con opacità, da non estendere per ora).

- **5/12:** hotfix «turno predefinito» pubblicato sul pilota (`136c02b`, cherry-pick di `5301b15`, 4 servizi SUCCESS). Causa del bug «Lega Tester»: una partita INT (interrotta, Rayo Vallecano–Athletic, 10/10) teneva il turno 6 «live». Decisione di Rosario: una partita sospesa/rimandata NON vale come terminata dopo N ore (se la lega non l'ha esclusa il turno si ricalcola quando si gioca; se l'ha esclusa il turno è concluso). I turni mai disputati da una lega (finestra finita prima della creazione) non vanno mostrati nel menù a tendina e le giornate vanno rinumerate da 1 con il turno europeo accanto (solo etichetta): nella 1.6, dopo il Canvas. Le partite INT/SUSP di oltre 24 ore passano al giro «correzioni tardive» (ogni ora) invece del giro live (commit su main, da portare sul pilota con il via di Rosario).

- **5/12 sera, stato 1.6 su `main` (dev), NON ancora sul pilota (tranne hotfix turno predefinito `136c02b`):** varianti del calcolo voti configurabili (tabella `rating_variants`, nomi «Voti severi» = variante C / «Voti classici», tastino «i» con finestra, migrazione `c4e6a8b0d153`); giornate della lega (`beforeLeagueCreation`, `leagueRoundNumber`) con menù a tendina «o Giornata N o Turno europeo N, mai tutti e due» (Formazione e Calendario fantallenatori: Giornata; Turni europei: Turno europeo), turni prima della lega nascosti, Calendario fantallenatori da Giornata 1; La Liga selezionabile (giornata «iniziata» solo se almeno metà delle partite è iniziata); controllo orario partite INT/SUSP; correzioni 1-6 delle corse; Job «15 secondi»; «✕» da 44 dp. **Fatto dopo (5-6/12):** notifiche/email con «Giornata N (turno europeo M)» (`94583cdc`), freccia indietro «Home» (`b684e5e8`), La Liga con due partite anticipate (`983dcda7`). **Da fare:** un solo APK finale e ripasso del design, rapporti delle corse, pubblicazione sul pilota con il via di Rosario (portare anche il controllo orario delle partite interrotte, `7cbc6e0`) e tag `pilota-1.6` creato da lui. La skill `token-efficiency` è in `.claude/skills/token-efficiency/` (si aggiungono altre skill con una cartella `.claude/skills/<nome>/SKILL.md`, nessuna forzatura necessaria).
- **5/12 sera, nuove richieste 1.6 (Canvas scelto da Rosario, 1A + 2A):** (1) scheda giocatore in Formazione e Turni fantallenatori: oltre alle statistiche, **contro chi gioca** = squadra avversaria + «Casa»/«Trasferta», **senza orario**; con la partita in corso/finita, risultato al posto del solo avversario; più partite nel turno = una riga ciascuna; a riposo «Non gioca in questo turno». (2) Formazione: toccando un titolare si apre **una sola scheda** con le statistiche e il pulsante «Sostituisci in formazione»; se il giocatore è bloccato (partita iniziata) niente cambio, solo statistiche con «Bloccato: la partita è iniziata». Canvas: `scheda_giocatore_1_6.html` (artifact privato). Ripasso design APK 1.6.2: contrasto della parte piccola nella voce selezionata corretto (7f912efa); il menù che si chiude trascinando oltre l'inizio è mitigato con `bounces={false}`/`overScrollMode="never"`, NON provato su emulatore (riprovare col prossimo APK); restano bassi: «Turno saltato (Soglia non raggiunt…» troncato, titolo «Turno 13» sotto Turni europei, numero turno a capo nel titolo Calendario a 411 dp, sintesi variante doppia in Amministrazione, barra fissa a rosa vuota. **Bug aperto:** formazioni probabili non salvate (da almeno il 3/12 solo ~4 partite/giorno, oggi 0; aloni «Nessuna informazione»), chat cloud session_01MrkjDwPnCs2oynn8K3mJ17 con log diagnostici 10a08ad.

## 9. Trappole già incontrate

- Un build del pilota senza `club_by_athlete` (da `fantasy_lineups/kickoffs.py`, commit `539192a`) si rompe:
  porta sempre con sé le dipendenze.
- `tests/integration/database/test_migrations.py` si aspetta l'ultima migrazione: aggiornalo se ne aggiungi una
  (oggi `a9d4c7e2f163`, tabella `moved_fixture_cases`).
- Le prove sulle notifiche dal vivo ora hanno bisogno che la partita sia in un turno della lega di
  prova (`_link_turn` / `_link_pending_owners` nei test d'integrazione).
- Due sessioni che usano lo stesso Redis di prova si danno errori 429: un numero di database ciascuna.
- I fine riga CRLF di Windows fanno fallire alcuni test dell'app solo sul PC.

## 10. Stato al 7/12/2026, mattina (passaggio di sessione)

- **Su `main`/dev (82a24497, 7/12 ~10:00):** correzioni dalla corsa 0303 (listone che leggeva righe intere dei voti: 26-28 s; «Valore» diverso fra scheda e listone; assenze «<parte> Injury»/«Broken Leg» in italiano; percorso a 360 dp) e i due messaggi «giornata N (turno europeo M)» (avviso d'inizio turno in Formazione, blocco del sostituto dopo uno scambio). Suite backend completa 2996 test verdi; contratti 521, app 876, sito 123 (test mirati) verdi. Pilota invariato.
- **Corse del 7/12:** Gruppo D rilanciato (rapporto letto, 4 difetti corretti). Verifica rilanciata alle 07:07 UTC (rapporto letto: stessi 2 difetti del listone/Valore, già corretti sopra; resta N3 bassa: nel Calendario fantallenatori del SITO «Turno europeo M» non è in piccolo, `apps/web/src/pages/MatchdayH2HPanel.tsx:314` usa `h2hRoundName` invece di `h2hRoundNameParts`; non toccato, da decidere). Gruppo C: la corsa notturna era durata 3 minuti (dev spento): da rilanciare con `fire_trigger`, UNA per volta, dopo la misura del listone su dev.
- **Decisioni di Rosario del 7/12:** l'operatore può forzare l'apertura di un turno anche con un altro aperto non omologato (resta com'è); Chuki gioca nel Werder Brema (da verificare nei dati SportAPI7 prima del legame manuale in `MANUAL_PLAYER_LINKS`).
- **Deciso da Rosario (7/12):** all'omologazione il turno successivo si apre subito anche se mancano più di 14 giorni al suo primo blocco (come oggi): si resta così per la 1.6. I 14 giorni valgono solo per l'apertura automatica quando non c'è un turno aperto non omologato.
- **Ancora da fare:** punto 3 (provare un testo di notifica con una partita vera su dev), controlli a vista su emulatore, rose dev mancanti, «via» di Rosario per la pubblicazione su pilota (ricordare i 3 punti SportAPI7), corse notturne che scadono il 12/12 (chiedere a Rosario se prorogare, fermare o alleggerire).

## 11. Stato all'8/12/2026, mattina

- **Piano 1.6 (approvato da Rosario il 7/12):** chiusura mercoledì 9/12. L'APK finale 1.6.3 (versionCode 10) è costruito l'8/12 mattina da `5fe19d97` dalla sessione PC «rosario-hidden-emerson» (la vecchia «rosario-quirky-marble» è eliminata) e segue l'ultimo giro sull'emulatore. Prova sul telefono vero del 7/12: «I 5 punti tutto ok».
- **Corse della notte 7→8/12:** B, D e Verifica consegnate, nessun blocco (31,67 $). 4 difetti nuovi, tutti corretti su `main`/dev (`fa2cd87d`): panchina a 360 dp (la correzione del 7/12 non teneva), «In dubbio (motivo)» tradotto, contrasto del nome «tu» in Classifica (tema chiaro), «Giornata» nel dettaglio del turno. Riverifica sull'emulatore con l'APK 1.6.3.
- **SportAPI7 (confronto completo del 7/12, 3 partite, 6 squadre):** formazione annunciata (salvata 21-36 min prima) 11/11 e moduli uguali in tutte; assenti 19/19; previsione (41-58 min prima) 8-11/11 e 2 moduli sbagliati (Cagliari, Málaga); la panchina prevista non viene salvata. Verdetto: affidabile per le formazioni annunciate, con riserve per le previsioni. Resta la fonte principale per la 1.6 con FotMob di riserva. Consumo: circa 5 richieste a partita, 0 quando non c'è nulla da fare. Non abbinati: dipendono dalle rose incomplete di dev.
- **Pilota e SportAPI7:** il worker di pilota ha già `SPORTAPI7_API_KEY` (Rosario, 8/12: è la chiave del piano Pro); SportAPI7 non gira su pilota finché non si pubblica (pilota è a `3222c6a6`).
- **Decisioni di Rosario dell'8/12:** (1) la rotta operatore di sola lettura `GET /admin/turni/probabili-formazioni/snapshot` (ora di salvataggio, minuti prima del via, giocatori abbinati o no) entra nella pubblicazione su pilota; (2) disattivati i 4 promemoria vecchi che fallivano ogni giorno (Rilancia Gruppo C, Rilancia Verifica, «Parti con funzione varianti», «4/12 Mercato off»); (3) conteggio dei non abbinati su dev lanciato (sola lettura, nessuna richiesta al provider).
- **Ancora da fare:** leggere il rapporto dell'emulatore 1.6.3 e il conteggio dev; aggiornare `copertura_test.md` (telefono 8.8 e 10.7, emulatore) e la riga 10.12 («sotto i 380 dp»); pubblicazione su pilota (mer 9/12, solo con il «via» di Rosario e non durante le partite): worktree da `origin/pilota`, cherry-pick dei commit approvati (compresa la rotta operatore), migrazione additiva `d5f7b9c1e264`, 4 servizi in SUCCESS, registro in `release_pilota_regole.md`, tag `pilota-1.6` (lo crea Rosario); controllare le rose di pilota alla prima giornata con la rotta operatore. Dopo la pubblicazione: una sola corsa notturna leggera (Verifica 04:13), disattivare A, B, C, D e il Riepilogo, valutare `SPORTAPI_LINEUPS_ENABLED=0` su dev. Le corse scadono il 12/12.

## 12. Stato all'8/12/2026, sera

- **Mercato rifatto sull'emulatore** (Rosario: «tutto deve essere a posto prima della 1.6»): 5.10, 12.12, 12.14, 13.9 OK. Due difetti veri corretti con test: 12.13 (`pickCurrentMarketSession` in contracts, app e sito + rilettura al ritorno sulla schermata) e 12.10 (crediti della squadra guardata in `RosterScreen.loadRoster`). Su richiesta di Rosario: conferma con rimborso allo svincolo nell'app (`releaseSlotConfirmation`; il sito non è stato toccato) e 10.14 («Entra» sotto il nome sotto i 380 dp). Tutto verificato con gli APK 1.6.4 e 1.6.5 (`main` = `5dae6b8f`, versionCode 12). Il flusso Maestro 03 ora accetta Asta e Svincoli come destinazione.
- **Railway spento dalle 19:25 alle 20:26 UTC (8/12):** dev, pilota e produzione, tutti i servizi, database compresi (deploy REMOVED, nessuno attivo). Causa (Rosario, 8/12): c'era un pagamento da fare, senza nessun avviso prima dello spegnimento; Rosario ha pagato e riavviato i servizi alle 20:26 UTC, dati intatti (le prove sono ripartite). Come il fermo del 23/11 («piano Railway»). Prima di dare `pilota` ai tester: controllare in Railway metodo di pagamento e scadenze, perché senza pagamento si spegne tutto (anche produzione).
- **Domani 9/12:** leggere i rapporti delle corse della notte (A, B, C, D, Verifica), poi pubblicazione su `pilota` solo con il «via» esplicito di Rosario e non durante partite in diretta; poi lasciare una sola corsa leggera (Verifica) e spegnere A, B, C, D.


## 13. Stato al 9/12/2026, mattina

- **Corse notte 8→9/12:** nessuna regressione; difetti nuovi D2 (cronologia con autogol) e «1 scelti» corretti su `main`; D1 (formazione automatica a fine turno gioca in 10) **deciso da Rosario: si corregge subito dopo la 1.6**, non prima.
- **APK 1.6.6 (versionCode 13)** provata sull'emulatore (qa-02): D2 verificato su Juventus–Udinese (Sevilla–Malaga non nel turno 13 di PARI), «1 scelto» / «2 scelti» OK, flussi 01-03 OK. Nessun problema nuovo.
- **Railway, secondo fermo:** dev e pilota giù dalle 07:13 UTC del 9/12, ripartiti alle 08:02 UTC (dev: ridistribuzione di `e2413cee`; il deploy di `main` delle 06:54 era REMOVED alle 07:12 senza un successore). Fermo comune a dev e pilota, quindi non dipende dai push su `main`. Causa non accertata. **Rosario (9/12): «Basta chiedermi di Railway»**: non rifargli domande su fatturazione o limiti; controllare io lo stato dei servizi con gli strumenti Railway prima di ogni passo su `pilota`.
- **Pubblicazione su `pilota`:** ancora da fare, solo con il «via» esplicito di Rosario, non durante partite in diretta e con i servizi stabili.
- **9/12, ~09:54 UTC: 1.6 pubblicata su `pilota`** (`191c1da3`, un solo commit sopra `3222c6a6`, albero uguale a `main` `eb3e9b32`; «via» di Rosario; worker senza partite live). Migrazione nuova `d5f7b9c1e264`. Riga `pilota-1.6` del registro aggiornata. **Verificato alle 09:59 UTC:** api, web, worker e beat `SUCCESS` sul commit `191c1da3`; migrazione `c4e6a8b0d153 -> d5f7b9c1e264` eseguita alle 09:54:33; worker senza errori (`poll_live_window` ok, 0 partite). Da fare: Rosario crea il tag `pilota-1.6` sul commit `191c1da3`; APK di pilota **1.6.0 (versionCode 7)** (non 1.6.6: quella è solo di dev) solo dopo il suo «ok build» nella chat del PC; costruzione avviata col nome sbagliato 1.6.6 il 9/12 ~10:00 UTC, da fermare e rifare; controllare le rose di pilota alla prima giornata con la rotta operatore; poi una sola corsa notturna (Verifica) e spegnere A, B, C, D.
- **9/12, 10:01 UTC: corse notturne ridotte (decisione di Rosario).** Disattivate A (`trig_015EvhCdxtuocgK5pqsKtZqs`), B (`trig_013CBuvwEY9gHgvTawTxh74y`), C (`trig_01QjMryQa4FuBSkYsmAxco7S`), D (`trig_01MUNr1wkjXi6xSYrTDrzWU2`) e il Riepilogo (`trig_011kMRuZAgFFV8idaGD3883G`); Mercato era già spenta. Resta attiva solo **Verifica** (`trig_01PYHPvv9x2RwQ1w4ZMzodcT`, 04:13 Roma, prossima 03:13 UTC del 10/12): il suo rapporto lo leggo io (`get_trigger` › `last_run` › sessione). Si possono riaccendere con `update_trigger enabled=true` o lanciare a mano con `fire_trigger`; scadono comunque il 12/12.
- **9/12, 12:26 UTC: secondo passo su `pilota` fatto da Rosario** (`7ac05e87`, albero uguale a `main` `ea6c3675` = merge di `swipe-partite`: partita e Scontro diretto da sfogliare a telefono, app e sito; nessuna modifica al server, nessuna migrazione; api `SUCCESS`). Il tag `pilota-1.6` va quindi sul commit **`7ac05e87`**, non su `191c1da3`. APK di pilota 1.6.0 / versionCode 7 costruito da `7ac05e87` e caricato su Drive (`fantappero-pilota-1.6.apk`, 85.611.827 byte, SHA-256 `A2365B38…B303`). Controllare che il file Drive sia condiviso come i precedenti («chiunque abbia il link»): il 9/12 risultava privato. Da annunciare dal pannello operatore › Versione app (1.6.0 / 7).
- **9/12, pomeriggio: 1.6 chiusa.** Tag `pilota-1.6` creato da Rosario sul commit `7ac05e87` (annotato, verificato con `git ls-remote`); APK 1.6.0 / versionCode 7 su Drive condiviso con il link, versione annunciata nel pannello e nel gruppo WhatsApp; foglio «Elenco release pilota» (Drive) aggiornato con la riga 8 (connettore Google Fogli attivo in questa chat). Da fare dopo: controllare rose e non abbinati di pilota alla prima giornata con la rotta operatore e i log del worker; leggere la Verifica notturna (04:13) e il primo giorno di feedback dei tester; poi D1 (formazione a 10), N3 sito Calendario, Chuki, pillola «Broken Leg», Alaves–Espanyol.
- **9/12, sera: D1 e conferma di «Rimuovi» sul sito su `main` (decisione di Rosario «si ad entrambi»).** (1) D1 corretto solo nel server (`fallback_service.py`, `turn_start.py`, `round_calculation_service.py`): la formazione creata dal calcolo di fine turno copre subito il posto del titolare uscito dalla panchina, anche se il turno risulta già calcolato; nessuna migrazione, nessun APK. (2) Il sito, come l'app, chiede conferma prima di togliere un calciatore dalla Rosa e dice il rimborso (`RosterPage.tsx`, `RunConfirmModal`, testi di `@fantappero/contracts`); nessun APK. Dettagli in `docs/qa/known_issues.md`. Pubblicazione su `pilota` solo con un nuovo «via» di Rosario (server e sito, nessuna migrazione); non serve un nuovo APK.
- **9/12, sera: terzo passo su `pilota` (`e696519d`, «via» di Rosario).** D1 e conferma di «Rimuovi» sul sito (tree = `main` `b9358001`). Prima del passo controllato io: dev senza errori, pilota 6 servizi stabili, worker con `fixtures_polled: 0` (nessuna partita live). Dopo: api, web, worker, beat `SUCCESS` alle 21:55-21:56 UTC, nessuna migrazione. Fatto anche N3 (titolo piccolo «Turno europeo» nel Calendario del sito) su `main`, non ancora su pilota.
- **9/12, sera: Rosario ha provato su dev «Rimuovi» con conferma e il titolo del Calendario: OK.** N3 resta su `main` e va su `pilota` nel prossimo giro, con un nuovo «via» (non ora).
- **10/12, notte e mattina.** (1) Verifica 04:13 (finita 03:46 UTC): nessuna correzione è tornata indietro, 3 difetti bassi di testo (N1-N3, corretti su `main` la mattina, vedi `known_issues.md`). Le corse notturne A-D e il Riepilogo sono spente; la Verifica gira ancora fino al 12/12. (2) **Railway: terzo fermo.** Dalle ~04:15 UTC tutti i servizi di pilota **e** dev erano spenti (deploy in stato `REMOVED`; fermi simili 9/12 ~07:13 e ~17:02, ogni ripartenza dura circa 9-10 ore; causa non accertata). Alle 05:43 UTC ho riavviato Postgres e Redis di pilota; alle 05:44-05:45 tutti e 6 i servizi di pilota sono stati rilanciati (api, web, worker, beat, Postgres, Redis, tutti `SUCCESS`, stesso `e696519d`); dev risulta di nuovo senza servizi spenti. (3) SportAPI7: alla mia prova di sola lettura (1 chiamata, rosa del Werder Brema) la risposta è stata 429 «MONTHLY quota exceeded… plan BASIC»: la quota mensile del fornitore è finita; non so chi l'abbia consumata. Il worker di pilota non fa chiamate (`requests_made: 0`). Il legame manuale di Chuki **non è stato fatto** (non verificabile finché non torna la quota). (4) «Broken Leg» ora «Infortunio» su `main` (non su pilota).
- **10/12, mattina: Rosario ha confermato di aver rilanciato lui tutti i servizi alle 05:44 UTC e ha detto sì a mettere «Broken Leg», N1-N3 e N3 del 9/12 nel prossimo giro su `pilota` (resta il «via» esplicito prima di pubblicare, non dato).** Chiavi: `RAPIDAPI_KEY` = FotMob (nome storico), `SPORTAPI7_API_KEY` = SportAPI7: due servizi RapidAPI diversi, con piani e quote separati (nota aggiunta in `docs/data/predicted_lineups.md`).
- **10/12, ~07:07 UTC: quarto passo su `pilota` (`fa94dc17`, «Si» di Rosario).** Prima: pilota 4 servizi online, worker con `fixtures_polled: 0`, diff = solo i file voluti, nessuna migrazione. Dopo: nessun servizio con errori, nessun lavoro in sospeso. Rosario non vuole più FotMob: la chiave si può eliminare senza toccare il codice (la fonte si spegne da sola, restano SportAPI7 e la stima); il codice FotMob va tolto in un passo a parte.
- **10/12, ~07:20 UTC: FotMob spento, passo 1 (`main` `40d444ce`, `pilota` `13475c7f`, «sia su main che pilota» di Rosario).** `run_predicted_lineup_sync` non crea più il client FotMob; restano SportAPI7 (e Soccer-Oracle se configurato) e la stima; messaggi e testi del pannello senza FotMob. Pilota: nessun servizio con errori. Rosario elimina `RAPIDAPI_KEY` su dev e pilota dopo il passo 1. **Passi dopo:** 2) togliere il codice morto FotMob (fatto su `main` il 10/12, vedi riga sotto; su `pilota` solo con il «via» di Rosario); 3) ripulire i dati vecchi con fonte «fotmob»: **No** di Rosario, tabelle e dati restano. SportAPI7: quota mensile esaurita il 10/12, finché non torna le probabili sono solo stime.
- **10/12: FotMob spento, passo 2 (codice morto tolto, solo `main`, «Si» di Rosario).** Eliminati `client.py` e `parse.py`, i rami e gli aiuti FotMob di `sync.py` (`sync_predicted_lineups` non ha più il parametro `client`), le funzioni di controllo FotMob di `validate.py` (restano i codici di affidabilità e `blocks_selection`), le impostazioni `RAPIDAPI_KEY`/`FOTMOB_*` (una variabile rimasta su Railway viene ignorata), `RAPIDAPI_KEY` e `FOTMOB_BASE_URL` da `infra/local/.env.example` e i test del solo FotMob. Tabelle, colonne e dati «fotmob» NON toccati, nessuna migrazione. Test: 484 (sports_data + notifiche probabili + turni) e 91 (config/system_jobs) verdi, ruff pulito sui file toccati. **Su `pilota` il 10/12 con il «Si, via» di Rosario: `aeffcbe6` (albero = `main` `7ab4c8e0`; prima: nessuna partita live, Railway pilota sano, nessuna migrazione).**
- **10/12, ~08:05 UTC: chiave FotMob tolta da dev e pilota (Rosario); quota SportAPI7 tornata** (Rosario ha un piano suo da 15.000 chiamate al mese; una mia chiamata di prova a `/team/2534/players` ha risposto 200). Worker di dev e pilota sani: il giro SportAPI7 non ha chiamate perché nessuna partita è a un punto di controllo (`sportapi_due: 0`). **Chuki** nei dati SportAPI7: id 1137584, «Chuki», maglia 20, nato nel 2004, squadra 2534 SV Werder Bremen (il fornitore la mette in 2. Bundesliga); **legame manuale fatto su `main` (idea di Rosario: per squadra e maglia, senza nome nostro):** riga in `MANUAL_PLAYER_LINKS` con `our_name=None`, club Werder Bremen, maglia 20 o nascita 29/04/2004, solo se in rosa ne risulta uno solo; test aggiunto (46 passati). Funziona solo se nella nostra rosa Chuki ha maglia 20 o la data di nascita; da verificare sui giocatori non abbinati dopo il prossimo giro. Non su `pilota` (serve un «via»).
- **10/12: SportAPI7 per i gol (solo `main`, «fai tutto quello che ti serve» di Rosario).** Nuovo controllo qualità `goal_score_mismatch` (cronologia ≠ risultato, partite FT/AET degli ultimi 14 giorni) con secondo parere da `/event/{id}/incidents` (una chiamata per partita, al massimo 10 per scansione, riusata dopo). «Fine partita» usa il risultato ufficiale (`timelineFinalScore` in contracts; sito subito, app col prossimo APK). Casi veri: Alavés–Espanyol e Barcellona–Celta. Riepilogo in `docs/data/sportapi7_valutazione.md`. Su `pilota` solo dopo il «via».
- **10/12, ~11:00 UTC: su `pilota` controllo gol SportAPI7 + collegamento Chuki (`c95d6075`, albero = `main` `0a03f9ca`, «Si a tutte e tre… non ci sono partite» di Rosario).** Prima: pilota sano, worker con `fixtures_polled: 0`, nessuna migrazione né pacchetto. Dopo ~2 minuti: nessun servizio con errori, nessun lavoro in sospeso.
- **10/12: VAR e risultato + giocatori mancanti dalle rose (solo `main`).** Un VAR non toglie più un gol che il risultato del fornitore conta ancora (`disallowed.py`, `team_goals`); nuovo controllo qualità `predicted_player_not_in_roster`. La verifica dei voti di Toni Martínez su dev non è partita: alla sessione di controllo (`session_01MrkjDtUYN11P19TpybqGzo`) è stato negato l'accesso con qa-09; non forzato.
- **10/12, ~12:23 UTC: su `pilota` VAR a partita finita + giocatori mancanti dalle rose (`3bd64ffb`, albero = `main` `e6355c9b`, «Si ad entrambi» di Rosario).** Prima: pilota sano, worker con `fixtures_polled: 0`, nessuna migrazione né pacchetto. Corsa Verifica 04:13 (`trig_01PYHPvv9x2RwQ1w4ZMzodcT`): aggiunto, solo per la notte 10→11/12, il «compito in più» di leggere su dev (qa-09, sola lettura) voto e bonus di Toni Martínez e le righe gol/VAR di Alavés–Espanyol; l'esito è nella sezione «Toni Martínez» del rapporto.
- **10/12, ~14:35 UTC: su `pilota` formazione automatica dopo un turno a zero (`418e9042`, albero = `main` `5ac92494`, «Si ad entrambi» di Rosario).** Prima: pilota sano, worker con `fixtures_polled: 0`, nessuna migrazione né pacchetto. Dopo ~2 minuti: nessun servizio con errori, nessun lavoro in sospeso. **Corse notturne prorogate al 19/12:** cambiata la «Data di scadenza» nel testo della Verifica 04:13 (l'unica accesa). Mercato, A, B, C, D e Riepilogo restano spenti con la data 12/12 nel testo: se se ne riaccende una, va cambiata anche la sua data (e, per il Riepilogo, la data della regola che spegne tutto).
- **10/12: idee della Fase 2.** La lista è sul ramo `fase-2`, file `docs/fase2/idee_fase2.md` (idee 1-18; la 18 è la formazione in attesa di rete). Un doppione creato per sbaglio su `main` (`docs/operations/idee_fase2.md`) è stato tolto. Sì di Rosario a: giro dei 18 punti finali del piano di chiusura Fase 1 e corse notturne A-D riaccese fino al 19/12.
- **10/12: risposte di Rosario sulle decisioni 0-1.** Si conta dall'inizio reale di ogni lega, i tester giocano fino a fine campionato; bastano 2 leghe (Demo e Tester, admin Rosario); niente tag `pilota-1.6.1`: la versione ufficiale resta `pilota-1.6`, le correzioni del solo server si scrivono nel registro col commit. «3 ok» = via per pubblicare stasera su pilota, a partite finite, le correzioni di sicurezza N1-N3 (`5cbffae2`). Manca: numero di partecipanti per lega.
- **10/12: decisione 2 (soglie) approvata da Rosario con i 3 adattamenti**; partecipanti 8 + 8 (tetto app 10). Prossima: decisione 3 (backup).
- **10/12 sera: decisione 3 fatta.** Copia giornaliera del database di pilota attivata; prova di ripristino riuscita in 15 min (19:26→19:41 UTC) su `postgres-drill-20261210`, poi servizio e disco cancellati (20:15 UTC). Pilota sano.
- **10/12: decisione 4 chiusa da Rosario: nessun avviso in più.** Railway lo avvisa già per email; i fermi dipendono dai limiti del piano, li gestisce lui. Regola: non parlargli più dei fermi di Railway.
- **10/12, ~22:21 UTC: su `pilota` correzioni di sicurezza N1-N3 (`04a7b815`, albero = `main` `1e98725f`, «3 ok» di Rosario).** Prima: pilota sano, worker con `fixtures_polled: 0`, nessuna migrazione, solo Pillow 13.0.0 e PyJWT 2.14.0 in pyproject. Dopo: api, worker, web, beat `SUCCESS` alle 22:22, api «Application startup complete», nessun errore. Registro: `release_pilota_regole.md` (senza tag). Nota: Postgres, Redis e worker di pilota ripartiti da soli alle 20:22 UTC (dopo la cancellazione del servizio di prova alle 20:15; causa non chiara), nessun effetto sulle partite (0 seguite).
- **11/12 mattina: corse notturne 10→11/12 (C, D, Verifica; ~36 $).** Verifica: 21 correzioni recenti tengono, Toni Martínez ha +3 e voto fantacalcio 10 (dubbio chiuso); la cronologia di Alavés–Espanyol aspetta una nuova sync. Nuovi: notifica «Ritorno previsto: muscle Injury.» (media), «?» nella cronologia dei cambi, «Knock Injury», segno della formula in «Ricalcola turno», «Scadenza formazione» prima di «Turno aperto» (basse). Rosario: «Si a tutte e tre più le correzioni notturne» (decisione 5, campo `leagueFormulaVersion` per l'operatore, avviso di scadenza dopo «Turno aperto», le 5 correzioni). Tre agenti in worktree: CI, segno formula + ordine avvisi, testi notturni. API di dev ridistribuita alle ~06:05 UTC (il redeploy delle 05:51 era fallito nel pre-deploy: Postgres interno non ancora raggiungibile).
- **11/12, ~06:50 UTC: su `main` (dev) le correzioni approvate da Rosario («Sì a tutte e tre più le correzioni notturne»):** N1 testo della notifica «Infortunio», N2 badge formula della lega, N3 «?» nella cronologia, N4 «Scadenza» dopo «Turno aperto», 7.13 «Knock Injury» → «Contusione»; più la CI di nuovo verde (ruff 0.12.4, bandit, DATABASE_URL e migrazioni nel job E2E) e un test reso indipendente dal giorno della settimana (`b7ba7220`). Test insieme: backend 2129 ok, web 1106, contracts 538, mobile 885, tsc ok. Dev: api, worker, web, beat `SUCCESS` alle 06:48. Pilota non toccato: serve il «via» di Rosario.
- **11/12, ~07:58 UTC: su `pilota` le correzioni dell'11/12 (`8f48d470`, albero = `main` `83001fa8`, «sì» di Rosario).** Prima: pilota sano, worker con `fixtures_polled: 0`, nessuna migrazione né dipendenza nuova. Dopo: api, worker, web, beat `SUCCESS` alle 07:58-07:59, «Application startup complete».
- **11/12, ~09:12 UTC: su `main` (dev) aggiornamenti di sicurezza approvati da Rosario («Sì»):** PyJWT 2.15.0, pytest 9.0.3, FastAPI 0.133.0 con Starlette 1.3.1 (`7a59c3ae`). Suite completa 3030 ok, E2E 4/4 in locale e in CI (run 48751763547), pip-audit 0 vulnerabilità Python. Dev: api, worker, web, beat `SUCCESS` alle 09:12. Resta rosso nel job di audit `pnpm audit` (librerie JavaScript). Pilota non toccato.
- **11/12, ~10:20-10:45 UTC: librerie JavaScript (sì di Rosario a entrambe le domande).** Su `main`: Vite 6.4.6, @react-navigation/core 7.22.1, override di sicurezza degli strumenti Expo/Metro, Playwright 1.63.0, vitest 4.1.12. `pnpm audit` da 80 a 11 (nessuna critica; 1 alta e 10 medie negli strumenti). Test JS, build ed E2E 4/4 verdi. L'allineamento Expo 58 e terser vanno con il prossimo APK (lista in `release_pilota_regole.md`).
- **11/12, ~11:00 UTC: dati di prova su dev.** qa-02 in QA-PREP-PARI di nuovo 35/35 convalidata (tolti Doig e Mangas con rimborso, preso C. Gallagher a 2 crediti; saldo 949 come prima). Alavés–Espanyol risincronizzata da sola (`POST /sports-data/quality/retry-sync`, provider 1570473): la cronologia ora dà 2-2 con il rigore di Toni Martínez (il fornitore lo mette al 90'); voto invariato 10.0 con +3. In PARI restano `invalid` per le quote di ruolo qa-03, qa-04 e qa-08 (non toccate: possono servire alle prove).
- **11/12, ~12:15 UTC: su `main` (dev) la correzione della lentezza del salvataggio formazione (`a326bb30`, merge `9eb66d4c`).** Test: unit 1815, lineups/turns/notifiche 412, 4 nuovi test di concorrenza. Prima dell'APK resta da rifare lo spike del runbook su una macchina come quella del 27/09.
- **11/12, ~14:35 UTC: sfumatura dei selezionati nell'app (segnalazione di Rosario sul riquadro squadra della sfida).** `GradientFill` disegnava un rettangolo più piccolo del riquadro (su Android la percentuale si calcolava senza il padding): striscia di tinta piatta sotto e a destra. Ora un guscio assoluto copre tutto e l'Svg sta dentro al 100%; corregge tutti i 33 punti che lo usano. Web non toccato (lì la sfumatura è lo sfondo CSS dell'elemento). Test mobile 886, tsc ok. Arriva agli utenti con il prossimo APK.
- **11/12, ~18:50 UTC: controllo Chuki (Werder Bremen–Leverkusen del 13/12, evento SportAPI7 16434131).** Giro formazioni delle 18:32 UTC su dev: Chuki non compare tra i non abbinati, quindi il legame funziona (`sportapi_player_links_new` 29 nel giro). Della partita restano non abbinati Friedl, Schmetgens (Werder) e Diaby (Leverkusen) con motivo `nessun_cognome_in_rosa`: non sono nella nostra rosa, non è un errore di abbinamento. Nessuna azione.
- **12/12, ~06:50-08:00 UTC: corse QA della notte 11→12/12 fatte al mattino (richiesta di Rosario).** B, D e Verifica avviate insieme alle 06:50 ora di Roma, tutte finite. Problema alto (formazione automatica a turno iniziato in 10 titolari, presente anche su pilota) corretto su `main` (`3e3fe229`); corretti anche «Appendicitis», ruolo «?» in panchina, barra delle mosse del sito. Aperto, da decidere: media voto della scheda per chi ha cambiato campionato. Pilota non pubblicato: serve il «via» di Rosario.
- **12/12, 07:20 UTC: pilota aggiornato a `11fa1cec` (albero di `main` `6d32f5b9`), «via» di Rosario.** Prima: pilota sano, `fixtures_polled` 0, nessuna migrazione. Dopo: api, worker, web, beat SUCCESS, «Application startup complete» alle 07:21. Poi su `main` la media voto della scheda su tutta la stagione (decisione di Rosario del 12/12).
- **12/12, ~07:55 UTC: blu più scuro per «provvisorio» (decisione di Rosario).** Pillola del voto provvisorio in campo e voto live nelle righe della sfida ora `#1d4ed8` → `#2563eb`: il bianco passa da 3,68:1 a 5,17:1 nel punto peggiore. Nuovo test di contrasto; web 1113 superati, 7 saltati; tsc OK. App invariata (il blu lì è solo bordo).
- **12/12, ~08:00 UTC: controlli su dev (solo lettura, qa-01).** PARI 15 e DISPARI 16 «open» con il turno prima «locked» non omologato: aperti il 4/12 17:36 UTC, prima della regola «un turno alla volta» (`93c6a298`, 6/12), quindi restano aperti: nessun difetto. Formazioni automatiche in 10 di qa-03/05/06 (PARI 14, DISPARI 15): non riparabili senza accesso al database di dev, finiscono col turno il 14/12. Due righe «Non segnalare» in known_issues.
- **12/12, 08:02 UTC: pilota aggiornato a `02277d4f` (albero di `main` `98acfff3`), «Sì» di Rosario.** Prima: controlli verdi, pilota sano, `fixtures_polled` 0, nessuna migrazione o dipendenza. Dopo: nessun servizio con problemi, «Application startup complete» alle 08:03 UTC. Sul pilota: media voto della scheda su tutta la stagione e blu più scuro per «provvisorio».
