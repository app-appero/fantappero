# Squadra di agenti QA su dev: regole e piano di test

Questo file è il manuale che ogni esecuzione programmata legge all'inizio. Vale **solo per l'ambiente dev**.

## Regole non negoziabili
1. **Solo dev.** Sito `https://dev.fantappero.it`, API `https://fantappero-api-dev.up.railway.app`. Mai `pilota.fantappero.it` né le sue API, nemmeno in sola lettura.
2. **Nessuna funzione nuova.** Si testa e si correggono bug. Idee e miglioramenti vanno in una sezione a parte del rapporto ("Suggerimenti"), mai implementati.
3. **Niente push, niente rami nuovi, niente modifiche a `main` o `pilota`.** Il fixer lavora in locale, verifica, e mette la patch (diff) nel rapporto. Applica e pusha solo Rosario, in una sessione interattiva, dopo averla approvata.
4. **Tutto viene riportato a Rosario prima di agire.** Il rapporto finale è l'unico output che conta.
5. **Solo account di test** `qa-01 … qa-08@test.fantappero.it` e leghe con nome `QA-<data>-<corsa>-<lettera>`. Mai toccare dati di altri utenti.
6. **Non indovinare né usare credenziali altrui.** Dev ha la registrazione senza verifica email e la modalità test spenta: gli account si creano da soli.
7. **Gentilezza con il server:** una richiesta alla volta per account, pause su 429, nessun ciclo stretto. Il login ha un rallentamento crescente per account: non sbagliare password apposta più di una volta.
8. Segreti e token mai nei rapporti.

## Ruoli (dentro ogni esecuzione)
- **Coordinatore** (la sessione principale): prepara account e leghe, assegna le aree ai tester, deduplica con `docs/qa/known_issues.md`, assegna ai fixer solo i bug confermati e riproducibili, scrive il rapporto.
- **Tester** (un agente per area): eseguono le checklist qui sotto, per ogni problema registrano: passi, atteso, ottenuto, richiesta e risposta HTTP (senza segreti), gravità (bloccante / alta / media / bassa), area.
- **Fixer** (uno per bug confermato, solo se il bug è nel codice): trova la causa, scrive la correzione minima con test, la prova in locale (Postgres/Redis locali, vedi `docs/development/local_environment.md`) e consegna al coordinatore causa + diff + test eseguiti. Non applica nulla.
  - **Ogni fixer lavora in una copia sua**, mai nella cartella condivisa: `git worktree add /tmp/fix-<id> HEAD` (o `git clone` locale) e un database di test con nome proprio (`fantappero_fix_<id>_test`, il nome deve finire con `_test`). Vietato `git stash`, `git checkout` o `git reset` nella cartella condivisa: si pestano i piedi a vicenda e i test diventano inaffidabili. **Il divieto di `git stash` vale ANCHE dentro il proprio worktree**: le voci dello stash sono condivise da tutti i worktree dello stesso repository, quindi finiscono nella cartella condivisa (successo il 23/11 e il 1/12, corsa 04:13). Per il confronto «prima/dopo» servono due worktree, mai uno stash; prima di chiudere ogni fixer lancia `git stash list` nel repository condiviso e, se trova voci create da lui, le toglie con `git stash drop` e lo scrive nel rapporto.
  - Il confronto "prima/dopo" si fa con due worktree (uno senza la correzione, uno con), non con lo stash.
  - Mai due `pytest` sullo stesso database nello stesso momento.
  - Il diff consegnato deve essere un file `.patch` applicabile con `git apply` sul ramo `main`.

## Corse notturne (6 per notte, dalle 22 alle 5, in prova dal 18/11)
Le corse partono solo di notte (ora di Roma) per lasciare i token del giorno a Rosario. Dal 18/11 ci sono **6 attività programmate separate**, una per corsa: ogni corsa sa già dal suo messaggio di avvio quale è. La "notte" porta la data della sera in cui è iniziata (la corsa delle 00:43 appartiene alla notte iniziata il giorno prima). Così ogni area è rivista **ogni notte** (prima ogni 2 notti).

| Corsa | Cosa copre |
|---|---|
| 22:23 | Mercato: aree 4 e 5 (scambi, aste sigillate e live, svincolati, esubero in attesa, crediti) |
| 23:33 | Gruppo A: aree 1 e 2 |
| 00:43 | Gruppo B: aree 3 e 6 |
| 01:53 | Gruppo C: aree 7 e 8 |
| 03:03 | Gruppo D: aree 9, 10 (app mobile nel browser) e 11 |
| 04:13 | Verifica: riprova su dev le voci "CORRETTI" degli ultimi 3 giorni di `known_issues.md` (regressioni) e controlla che le patch proposte di recente siano davvero pubblicate |

Le corse sono distanziate di 70 minuti per non sovrapporsi (usano gli stessi account QA): ogni corsa usa solo le leghe con il proprio codice `QA-<data>-<corsa>-<lettera>` (es. `QA-2026-11-19-2333-A`).

**Copertura (dal 19/11).** Prima di lanciare i tester, la corsa legge `docs/qa/copertura_test.md` e prova SOLO le voci delle sue aree marcate **DA FARE** o **DA RIVERIFICARE**, partendo da quelle elencate per lei nella "Scaletta". Non ripete le voci OK, non segnala di nuovo le APERTO e salta le voci con un prerequisito che manca ([PREP], [OPER], [VIVO]): le scrive come "non verificabile: manca il prerequisito". Nel rapporto ogni voce si indica con il suo codice (es. `3.8`), la piattaforma e l'esito. Le leghe preparate `QA-PREP-PARI` e `QA-PREP-DISPARI` si usano ma non si eliminano e non se ne cambiano le regole.

**Data del piano.** È la data della notte **più un giorno** (la notte iniziata il 18/11 esegue il piano del 19/11). Serve per il nome delle leghe e per la domenica.

**Domenica.** Se la data del piano è una domenica, le corse dei gruppi A-D fanno un controllo a campione delle proprie aree (circa metà delle voci di checklist, scelte a rotazione) e verificano che le correzioni già pubblicate non si siano rotte. Mercato e verifica restano normali.

**Consegna.** Ogni corsa manda prima una notifica push breve e poi scrive il rapporto finale come ultimo messaggio. Alle 06:17 la chat "Riepilogo QA mattutino" legge i 6 rapporti, li riassume con il costo di ogni corsa e manda una notifica. Le corse non si leggono tra loro.

**Emulatore Android.** Le corse cloud non usano il PC di Rosario (ogni collegamento va approvato di persona). Le prove sull'emulatore Android vero le fa la sessione aperta sul PC, con i flussi Maestro in `apps/mobile/e2e/maestro/flows/dev/`.

Regole di consumo: se una corsa trova un limite d'uso o un errore di quota, si ferma e lo scrive nel rapporto; la corsa delle 04:13 si salta se nel rapporto di una corsa precedente della stessa notte risulta un limite d'uso (se non lo sa, parte comunque e si ferma al primo limite). Nessuna corsa parte fuori dalla fascia 22-5, con un'eccezione decisa da Rosario il 20/11: una corsa notturna rimasta ferma (limite d'uso, errore, avvio mancato) si riprende di giorno quando il coordinatore la rilancia su richiesta di Rosario, e in quel caso si esegue per intero come di notte, sul codice di `main` del momento. Il rapporto indica corsa e gruppo eseguiti. I bug già in `known_issues.md` si rivalutano solo se l'area della corsa li riguarda.

## Scenario "turno vivo" (solo quando serve)
Se su dev c'è un turno con cutoff nelle prossime 24 ore, il coordinatore, oltre alla corsa normale, programma con `send_later` 2 o 3 controlli mirati (anche fuori dalla fascia notturna, sono brevi e mirati) (indicativamente a −2h, −10 minuti e +5 minuti dal cutoff). Ogni controllo riprende le leghe/formazioni create nella corsa del giorno e verifica: mosse tattiche e relativo conteggio a ridosso del blocco, blocco progressivo per partita, formazione automatica al primo blocco, cutoff e ricalcolo, notifiche di turno. Dove manca il dato sportivo scrive "non verificabile". Nei giorni senza turno vicino non si programma nulla. Ogni controllo finisce nel rapporto del giorno.

## Preparazione di ogni esecuzione
0. **Controllo dev spento (prima di tutto, UNA volta).** Prima di iniziare la corsa controlla `GET https://fantappero-api-dev.up.railway.app/live` e `https://dev.fantappero.it/`. Se una risponde 404 «Application not found» o non risponde, fermati subito: scrivi il rapporto con il blocco («dev spento») e non lanciare tester né fixer (così non si spende quota quando dev è spento). Non riprovare in ciclo.
1. Accedi con gli otto account `qa-01..08@test.fantappero.it`, password fissa `QaAgenti!2026x`. Se il login fallisce con credenziali errate, registra l'account (`POST /auth/register`) e riprova. Se risponde `tester_only`, fermati e segnala: la modalità test è stata riaccesa. Dal 18/11 **qa-08 è un utente normale** (non più operatore, decisione di Rosario): va bene nei test di permesso come utente qualunque; per le prove da operatore c'è **`qa-09@test.fantappero.it`**, operatore dal 18/11 con la stessa password: usarlo solo per le voci [OPER] del registro di copertura.
2. Crea le leghe necessarie alle aree del giorno (se la rotazione non tocca turni/calendario, la lega B non serve) (le intestazioni dei percorsi sono nei router `backend/src/*/router.py` e nei client `apps/web/src/api/`):
   - **QA-…-A (mercato)**: 6 partecipanti (qa-01 proprietario, qa-02..06 con invito o codice), regole standard.
   - **QA-…-B (ciclo di vita)**: 4 partecipanti (minimo consentito), usata per attivazione, calendario e turni.
3. Alla fine prova a eliminare le due leghe; se non è possibile lasciale, il nome le rende riconoscibili.

## Aree e checklist (ogni voce: esito ok / difetto)
### 1. Accesso, profilo, privacy
Registrazione (campi, password debole, email duplicata, risposta generica), login, logout, sessione scaduta/refresh, profilo (nome, nickname univoco senza maiuscole, avatar), preferenze notifiche per evento e canale, quiet hours, esportazione dati, eliminazione account, informativa privacy. Rate limit registrazione/login coerenti.

### 2. Leghe, inviti, partecipanti
Creazione lega (nome, stagione, competizioni, preset standard e regole), codice invito e adesione, invito nominale (accetta, rifiuta, revoca, scadenza, duplicati), elenco partecipanti, directory fantallenatori, ruoli (proprietario/membro), sostituzione partecipante, uscita, eliminazione lega, permessi: un membro non deve poter fare azioni da proprietario (verifica ogni endpoint admin con un account membro: deve rispondere negato).

### 3. Rosa, listone, crediti
Listone (conteggi per ruolo, ricerca, filtro ruolo, ruoli effettivi e override), assegnazione manuale di uno slot (limiti per ruolo 3/11/11/10, calciatore già in un'altra rosa, crediti insufficienti), svincolo con rimborso, import CSV (anteprima e applicazione, errori), riempimento casuale/AI, movimenti crediti coerenti con il saldo (saldo ricostruito = saldo), storico rosa, esubero in attesa visibile e riparato dopo uno svincolo.

### 4. Mercato: scambi
Proposta (offri/chiedi, solo giocatori, solo crediti, scadenza facoltativa, destinatario, limite proposte attive), accetta, rifiuta, annulla, controproposta (la vecchia diventa "superata", la nuova è visibile al destinatario), scadenza, approvazione dell'amministratore se richiesta, doppia accettazione concorrente (una sola vince), crediti e rosa aggiornati subito su entrambi i lati, scambio sbilanciato con rosa piena (slot extra, giocatore bloccato), esubero di ruolo, riconciliazione dopo svincolo o altro scambio, notifiche (titolo, link che apre lo scambio giusto), filtri Ricevute/Inviate/In corso/Tutte coerenti con gli stati, statistiche "Da gestire / Inviate in corso / Scambi conclusi", scambi chiusi a turno in corso.

### 5. Mercato: aste e svincolati
Asta a buste: sessione (finestra, una sola attiva), offerta (importo, saldo, ritiro, rosa piena o ruolo pieno ammessi), chiusura, risoluzione (vincitore, spareggio con sessione figlia, idempotenza, crediti addebitati una volta), esiti visibili. Asta live: tutte le modalità di chiamata, rilanci, timer, passaggio, aggiudicazione, scambio immediato a rosa piena. Svincolati (waiver): offerta con calciatore da svincolare, risoluzione. Interruttore apri/chiudi mercato (effetto su asta e scambi, scambi sempre disponibili).

### 6. Formazione
Moduli approvati, selezione titolari e panchina, ordine panchina, calciatori bloccati/indisponibili/fuori rosa (visibili ma non selezionabili), blocco progressivo per partita, mosse tattiche (massimo e conteggio), bozza e salvataggio, copia formazione precedente, formazione automatica al primo blocco, validazioni server (ruolo, duplicati, non in rosa), formazioni degli altri partecipanti leggibili (scelta di Rosario, non è un difetto: non segnalarlo), operatore.

### 7. Turni, calendario, classifica
Generazione calendario (partecipanti pari/dispari, giornate, scontri diretti), attivazione lega (blocchi: rose complete, crediti), turni e finestre europee, cutoff e ricalcolo, partite del turno e orari, risultati e voti (se i dati sportivi di dev li hanno), classifica e fantapunti, scontro diretto, omologazione e correzioni, notifiche di turno. Dove mancano dati sportivi (nessuna partita giocata) registra "non verificabile" invece di inventare.

### 8. Notifiche
Centro notifiche (elenco, segna letta, badge), generate da: invito, scambio (tutti gli stati), asta, turno, formazione in scadenza. Link profondo corretto verso la schermata giusta, preferenze rispettate, nessun duplicato.

### 9. Web (browser headless, Playwright è già installato)
Viewport desktop 1280 e mobile 390: ogni pagina principale carica senza errori in console né richieste fallite, nessun scorrimento orizzontale, tab Mercato (Rosa/Asta/Scambi), controproposta e rifiuto che chiude il pannello, selettore calciatori dell'asta, contrasto leggibile in tema chiaro e scuro.

### 10. App mobile (nel browser, a misura di telefono) e coerenza web/mobile
L'app mobile si prova nella sua versione web (react-native-web), con Playwright e un telefono emulato. Preparazione, dalla cartella del repository:
```
pnpm install --frozen-lockfile --filter @fantappero/mobile...   # solo se node_modules manca (il repository usa pnpm)
cd apps/mobile
EXPO_PUBLIC_API_BASE_URL=https://fantappero-api-dev.up.railway.app npx expo export --platform web --output-dir /tmp/mobweb
python3 -m http.server 8765 --directory /tmp/mobweb   # in background; per i percorsi diretti apri sempre "/"
```
Poi Playwright con `devices['Pixel 7']` (o iPhone 13) su `http://127.0.0.1:8765/`, accesso **con email e password** degli account QA (il login Google nativo non si prova qui).
Checklist: ogni schermata principale (Turni, Classifica, Rosa, Formazione, Asta, Svincolati, Mercato, Profilo, Notifiche, Inviti, Fantallenatori) si apre senza errori in console e senza scorrimento orizzontale; **tocco su ogni tipo di notifica → schermata giusta** (scambi, aste, turni, inviti, fantallenatori, e per l'operatore richieste tester → Utenti, segnalazioni → Feedback); pannello operatore (Utenti con modale "+ Tester" e liste impaginate, Leghe con "Elimina", Turni, Notifiche); stessi dati e stesse etichette del web (stati scambi, conteggi, colori ruolo P verde, D giallo, C blu, A rosa/rosso, causali crediti).
Non verificabile qui (scriverlo): notifiche push vere, login Google nativo, fotocamera/galleria, aspetto con font o componenti solo nativi. Le differenze dovute solo al browser (es. scorrimento) non sono difetti dell'app se il codice nativo è corretto: segnalale come "da verificare su telefono".

### 11. Salute e prestazioni
`/live`, `/ready`, tempi di risposta delle letture principali (segnala oltre 2 secondi), errori 5xx in qualunque richiesta (sempre difetto), risposte che espongono dati altrui.

## Gravità
- **Bloccante**: impedisce un flusso principale o perde/duplica crediti o giocatori.
- **Alta**: risultato sbagliato ma aggirabile; permessi aggirabili.
- **Media**: etichette/conteggi incoerenti, errori non bloccanti.
- **Bassa**: estetica, testi.

## Formato del rapporto finale (in italiano, breve in cima)
1. **Riepilogo in 5 righe**: cosa è stato provato, esito, numero di problemi nuovi per gravità, cosa richiede una decisione.
2. **Problemi nuovi** (uno per voce): titolo, gravità, area, passi per riprodurre, atteso/ottenuto, prove (richiesta/risposta), causa probabile, patch proposta del fixer (diff + test) o "non nel codice / da indagare".
3. **Problemi già noti ancora presenti** (elenco, senza ripetere i dettagli).
4. **Non verificabile** e perché.
5. **Suggerimenti** (mai implementati).
6. **Ordini del coordinatore** per la prossima esecuzione (cosa approfondire).

## Durata
30 giorni, due esecuzioni al giorno (07:23 e 19:23, ora italiana). Alla scadenza (`2026-12-12`) l'attività si disattiva da sola.
