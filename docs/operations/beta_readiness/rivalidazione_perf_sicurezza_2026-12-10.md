# Rivalidazione performance e sicurezza — 10/12/2026

**Codice controllato**: `origin/main`, commit `e6101ae4` (stesso codice della release del pilota, 1.6 del 9/12).
**Dove**: una macchina di prova isolata (4 CPU, 15 GB di RAM) con Docker locale. Nessun contatto con i siti o le API
dev/pilota e nessuna API esterna: solo registri dei pacchetti (PyPI, npm) e Docker Hub per scaricare le immagini.
**Niente è stato corretto**: questo documento descrive solo cosa ho trovato.

## Verdetto in breve

- **Performance: quasi tutto entro i budget, ma un budget non è rispettato.** Il salvataggio della formazione sotto
  picco (60 utenti insieme) ha tempi al 95° percentile di circa 10 secondi, contro un limite di 8 secondi.
  Il risultato si è ripetuto uguale in **2 prove su 2** (p95 9,95 s e 9,27 s). Tutti gli altri scenari (smoke,
  steady, recovery, live, mobile con polling, lavori in background) sono entro i budget, con 0% di errori. La
  macchina di prova è più piccola di quella usata il 27/09, quindi tutto è più lento in assoluto; ma il salvataggio
  formazione è peggiorato molto più del resto (vedi causa probabile sotto).
- **Sicurezza: nessun accesso ai dati di altre leghe o di altri utenti.** I test di autorizzazione passano tutti e i
  nuovi endpoint dal 10/11 controllano bene chi può fare cosa. Trovati **3 problemi nuovi**: 1 di gravità **Media**
  (immagine avatar costruita apposta che fa usare al server moltissima memoria o CPU, per via di una versione vecchia
  di Pillow) e 2 **Bassi**. Da aggiornare due librerie Python (Pillow, PyJWT). Le falle «alte/critiche» delle librerie
  JavaScript stanno solo negli strumenti di costruzione/sviluppo dell'app mobile e dei test, non nel codice che arriva
  agli utenti. Nessun segreto nuovo nel codice. I vecchi finding #31, #33, #34, #35, #36 sono ancora aperti, invariati.

---

## (a) Performance

Runbook seguito: `docs/operations/performance_capacity.md` (stack Docker usa-e-getta, profilo `performance`,
`make performance-smoke` e `make performance-test`, k6 `grafana/k6:0.54.0`). Budget e numeri di confronto da
`docs/operations/beta_readiness/ep12-03_performance_capacita.md`, dal report del 21/08 e dal registro D3 del 27/09
(`docs/operations/registro_requisiti_fase1.md`, sezione D3: per il 27/09 sono registrati solo alcuni numeri).

### Tabella riassuntiva

«p95» = 95 richieste su 100 sono più veloci di questo tempo; «p99» = 99 su 100.

Numeri della 1ª prova completa; tra parentesi la 2ª prova, fatta con configurazione identica. Errori = richieste
fallite (in tutti gli scenari i controlli sulle risposte sono riusciti al 100%).

| Scenario | p95 | p99 | Errori | Budget | Esito | Confronto col 27/09 |
| --- | --- | --- | --- | --- | --- | --- |
| Smoke (1 utente, 15 s) | 117 ms (130) | 176 ms (177) | 0% | p95 < 750 ms, errori < 1%, > 1 req/s | **OK** (14,8 req/s) | Non registrato il 27/09 (21/08: p95 42 ms) |
| Steady (20 utenti, 2 min) | 580 ms (534) | 910 ms (886) | 0% | p95 < 1.500 ms, > 50 req/s, errori < 1%, più budget per endpoint | **OK** (90,6 req/s; 93,1) | 27/09: 133 req/s, 0% errori (p95 non registrato; 21/08: 276 ms) |
| Spike (fino a 60 utenti) | 1.059 ms (996) | 5.122 ms (4.451) | 0% | p95 < 5.000 ms, > 40 req/s, errori < 2%, **formazione < 8.000 ms** | **NON OK**: salvataggio formazione p95 9.952 ms (9.267) | 27/09: p95 598 ms, 139 req/s, 0% errori, passato |
| Recovery (ritorno a 20 utenti) | 925 ms (908) | 5.071 ms (3.915) | 0% | p95 < 1.500 ms, errori < 1% | **OK** | Non registrato il 27/09 (21/08: p95 606 ms) |
| Live (5 utenti che seguono una partita, 3 min) | 151 ms | 290 ms | 0% | p95 < 1.500 ms per endpoint, errori < 1%, controlli > 99% | **OK** | 27/09: p95 75 ms, 300 richieste, 0% |
| Mobile con polling (50 utenti in background, 3 min) | 792 ms | 1.571 ms | 0% | come Live | **OK** (endpoint più lento: dettaglio partita p95 1.199 ms) | 27/09: p95 507 ms, 2.460 richieste, 0% |

Live e Mobile con polling sono stati eseguiti solo nella 2ª prova (nella 1ª il wrapper si è fermato dopo lo spike
fallito, vedi note). Database a fine giro: 0 deadlock, 0 file temporanei; coda Celery vuota.

### Tempi per endpoint (p95, in millisecondi)

Valori della 1ª prova (la 2ª è molto simile). Agosto = report del 21/08 (per il 27/09 i tempi per endpoint non sono
registrati).

| Endpoint | Steady oggi | Steady agosto | Budget steady | Spike oggi | Spike agosto | Budget spike |
| --- | --- | --- | --- | --- | --- | --- |
| Login | 119 | 55 | 1.000 | 147 | 57 | 1.000 |
| Lega | 241 | 139 | 750 | 495 | 324 | 5.000 |
| Rosa | 375 | 326 | 3.000 | 783 | 704 | 8.000 |
| Formazione (lettura) | 854 | 419 | 2.000 | 1.428 | 852 | 8.000 |
| **Formazione (salvataggio)** | **1.242** | 406 | 2.000 | **9.952 — NON OK** | 800 | 8.000 |
| Risultati | 158 | 143 | 750 | 356 | 318 | 5.000 |
| Classifica | 162 | 120 | 750 | 345 | 288 | 5.000 |
| Anteprima mercato | 222 | 206 | 750 | 538 | 532 | 5.000 |
| Storico mercato | 148 | 113 | 750 | 312 | 299 | 5.000 |

Le altre letture sono più lente di agosto in misura contenuta (la macchina è più piccola); la formazione molto di
più, soprattutto il salvataggio (3 volte in steady, 12 volte sotto picco).

### Lavori in background (Celery)

Ping 100/100 completati, p95 108 ms (limite 1.000 ms; agosto 74 ms). Task di dominio `ensure_upcoming` 20/20, p95
346 ms (limite 5.000 ms). Task live: correttamente «saltato, fornitore disabilitato», come previsto dal runbook.
Coda Redis a fine giro vuota.

### Il punto che non passa: salvataggio formazione sotto picco

- **Cosa succede**: con 60 utenti insieme, salvare la formazione arriva a ~10 secondi (p95) e fino a 14 secondi
  (massimo). Il limite è 8 secondi. Nessun errore, ma l'utente aspetta molto. Anche nella fase di «ritorno alla
  normalità» (recovery) qualche salvataggio resta lento (p99 ~5 s), pur restando il p95 complessivo nel budget.
- **Causa probabile (da confermare, non provata fino in fondo)**: ogni salvataggio formazione mette un blocco in
  scrittura (`SELECT … FOR UPDATE`) sulle righe delle **partite reali** del turno —
  `backend/src/fantasy_lineups/kickoffs.py:134`, chiamato da `backend/src/fantasy_lineups/service.py:395-400`. Le
  partite reali sono le stesse per tutte le leghe: quando molte persone salvano insieme, anche in leghe diverse, i
  salvataggi si mettono in fila uno dietro l'altro. Nel test tutte le 20 leghe usano lo stesso catalogo di partite (il seed lo carica
  una volta sola); nel pilota
  succederà lo stesso a ridosso della chiusura delle formazioni. Il blocco non è nuovo (il commento nel codice
  rimanda al fix «EP12 B5», di settembre), ma oggi ogni salvataggio fa più lavoro mentre tiene il blocco e la
  macchina è più piccola: la fila si allunga. Durante il picco il database non era saturo (CPU media ~51%), il che è
  coerente con un'attesa su un blocco più che con una mancanza di potenza.
- **Indizio a favore**: il test del «budget di query» (quello che il runbook dice di lanciare quando rosa o
  formazione rallentano) passa, ma la lettura della formazione oggi fa **55 query** (agosto: 34; il runbook indica
  ancora un tetto di 35, il test è stato alzato nel tempo fino a 55 e oggi è esattamente al limite). La rosa ne fa 24
  (limite 25; agosto 20).
- **Cosa suggerisco (non fatto)**: rifare il test su una macchina uguale a quella del 27/09 per avere un confronto
  pulito; valutare se il blocco sulle partite reali può essere più stretto (solo le righe davvero necessarie, o un
  controllo che non blocchi le altre leghe).

### Note di metodo (per trasparenza)

- Docker non era avviato su questa macchina: ho avviato il servizio Docker locale.
- Docker Hub ha risposto più volte «troppe richieste» (codice 429) per le immagini `python`, `postgres` e
  `gitleaks`: ho solo riprovato finché ha funzionato. Nessun aggiramento.
- Su questa macchina il traffico HTTPS passa da un proxy con un suo certificato, e `pip` dentro la costruzione
  dell'immagine non lo riconosceva. Ho usato un file di override **locale, fuori dal repository**
  (`COMPOSE_FILE=compose.yaml:<override>`) che fa fidare `pip` di quel certificato **solo durante la build**
  (la verifica TLS resta sempre attiva; il certificato non resta nell'immagine finale). Lo stesso override chiede a
  k6 di calcolare anche il p99 (`K6_SUMMARY_TREND_STATS`): carico e soglie identici.
- La cartella dei risultati era scrivibile solo da root e k6 gira come utente normale: al primo smoke il file di
  riepilogo non è stato salvato. Ho solo reso scrivibile quella cartella (`artifacts/performance/results`, ignorata
  da Git).
- Il wrapper si ferma al primo scenario che non passa: al primo giro, dopo lo spike fallito, gli scenari «live» e
  «mobile con polling» non sono partiti. Ho rifatto il giro completo con configurazione identica tenendo lo stack
  (`PERF_KEEP_STACK=1`): lo spike è fallito di nuovo allo stesso modo, e sullo stesso stack ho lanciato «live» e
  «mobile con polling» con lo stesso identico comando che usa il wrapper. Alla fine ho rimosso **solo** i 4 servizi
  `*-perf` (stessa lista del wrapper). Nessuna guardia del runbook è stata cambiata; nessun ambiente condiviso è stato toccato.
- Confronto col 27/09: la macchina è diversa. Qui 4 CPU sono condivise da API (4 processi), database, worker e k6; ad
  agosto la sola API arrivava a ~4,8 CPU. Per questo i numeri assoluti sono peggiori; il segnale utile è il peso
  relativo: in generale tutto è circa 2 volte più lento di agosto, il salvataggio formazione circa 3 volte (steady)
  e circa 12 volte (picco).

---

## (b) Sicurezza

Formato e strumenti come in `docs/operations/beta_readiness/ep12-04_security_review.md` (pip-audit, pnpm audit,
gitleaks, test dinamici di autorizzazione, revisione manuale).

### 1. Librerie con falle note (dependency audit)

**Python** — `pip-audit 2.10.1` sull'esatto elenco dei pacchetti installati nell'immagine del backend (69 pacchetti,
estratti dall'immagine costruita dal `Dockerfile`). Risultato: **70 avvisi unici in 5 pacchetti**. pip-audit non
indica la gravità: ho segnato come gravi quelli che lo sono per contenuto.

| Pacchetto | Versione | Correzione | Avvisi | Commento |
| --- | --- | --- | --- | --- |
| **pillow** | 12.3.0 | **13.0.0** | 42, **nuovi dal 10/11** | Ci sono falle gravi (scritture fuori memoria, «use-after-free»; alcune dichiarate «high»). Pillow legge le immagini avatar mandate dagli utenti: **due falle sono raggiungibili davvero** → finding N1. |
| **pyjwt** | 2.13.0 | **2.14.0** (2 avvisi solo con 2.15.0; 1 senza correzione) | 15, **nuovi dal 10/11** | Quasi tutti riguardano usi che non facciamo (chiavi JWK, algoritmi misti, confusione di chiavi). Ci tocca quello sui token molto annidati → finding N3. |
| starlette | 0.47.3 | 1.3.1 | 6 (già noti) | Già analizzati e mitigati (#5, #21); l'aggiornamento è bloccato da `fastapi==0.116.1`. Nessun cambiamento. |
| pip | 25.0.1 | 26.2 | 6 (già noti) | Solo durante la costruzione dell'immagine (#8). |
| pytest | 8.4.1 | 9.0.3 | 1 (già noto) | Solo sviluppo (#9). |

**JavaScript** — `pnpm audit` (il repository usa pnpm; `npm audit` richiede un `package-lock.json` che non c'è).

- **Solo dipendenze di produzione**: 68 avvisi (**2 critici, 37 alti**, 22 medi, 7 bassi). **Tutti sotto
  `apps/mobile`**, dentro la catena Expo / React Native usata per costruire l'app e per il server di sviluppo. Nessuno
  in `apps/web` o `packages/*`.
- **Tutto, anche sviluppo**: 80 avvisi (4 critici, 39 alti, 29 medi, 8 bassi). Il 27/09 erano 32 (24 alti, 8 medi).

Alti/critici, raggruppati:

| Pacchetto | Versione | Correzione | Gravità | Dove sta / si usa davvero? |
| --- | --- | --- | --- | --- |
| cross-spawn | 7.0.6 | 7.1.1 | Critica + alte | Expo CLI / strumenti React Native; solo Windows; solo build/sviluppo |
| shell-quote | 1.10.0 | 1.11.0 | Critica | `react-devtools-core` (strumenti di sviluppo RN); non nell'app distribuita |
| tinypool | 1.1.1 | 2.1.2 | Critica (x2) | dentro `vitest` (test di `apps/web` e `packages/ui`); solo test |
| @xmldom/xmldom | 0.8.13 / 0.9.10 | 0.8.15 / 0.9.12 | Alta (molti avvisi) | lettura dei file `plist` durante la build Expo |
| node-forge | 1.4.0 | 1.4.1 | Alta (7 avvisi) | Expo CLI (firma del codice, build/sviluppo) |
| ws | 8.21.1 / 7.5.13 | 8.23.0 / 7.5.14 | Alta | server di sviluppo Expo/Metro e `jsdom` dei test |
| compression | 1.8.1 | 1.8.2 | Alta | server di sviluppo Expo CLI |
| brace-expansion | 5.0.9 | 5.0.11 | Alta | build Expo; la versione è forzata in `pnpm-workspace.yaml` (override da alzare) |
| js-yaml | 4.3.1 | 4.3.2 | Alta | build iOS Expo (`xcpretty`); forzata in `pnpm-workspace.yaml` (override da alzare) |
| zod | 3.25.76 | 4.6.6 | Alta | solo dentro Expo CLI |
| decode-uri-component | 0.2.2 | 0.5.1 | Alta | arriva nell'app tramite `@react-navigation`, ma serve solo per i deep link gestiti da React Navigation, che l'app non configura (nessun `linking`): oggi non raggiungibile |
| vite | 6.4.3 | 6.4.4 | Alta | `launch-editor` del server di sviluppo, solo Windows; il sito in produzione usa `vite preview`, non toccato |
| playwright | 1.49.1 | 1.55.1 | Alta | test end-to-end (#11, già noto) |

Valutazione: nessuna falla alta/critica JavaScript tocca il codice che gira per gli utenti. Conviene comunque
aggiornare Expo e i due override di `pnpm-workspace.yaml` quando possibile.

### 2. Ricerca di segreti nel codice

`gitleaks 8.30.1` (immagine Docker `zricethezav/gitleaks`), con il file `.gitleaksignore` del repository.

- **Cartella di lavoro attuale**: 3 segnalazioni, **tutte già note e innocue**:
  `apps/mobile/google-services.json:18` (chiave client Firebase, pubblica per progettazione: finisce dentro l'APK; già
  accettata nel `.gitleaksignore` per la storia) e `backend/tests/unit/config/test_redaction.py:30` e `:40` (valori
  finti di un test).
- **I 672 commit dal 10/11** (`06266d7d..e6101ae4`): **nessun segreto trovato**.
- Resta valido il vecchio #20 (chiave API-Football nella storia Git, rischio accettato il 28/09).

### 3. Test di autorizzazione / accesso ai dati di altri (IDOR)

Eseguiti su un database di test mio (`fantappero_secreview_a3ae_test`), Postgres e Redis locali.

- Suite principali (`tests/integration/authorization/`, `tests/unit/authorization/`,
  `tests/integration/auth/test_idor.py`, `test_privacy_idor.py`, `test_profile_idor.py`): **40 passati su 40**.
- Suite che coprono i nuovi endpoint dal 10/11 e le parti di login/sessione cambiate (19 file: ricalcolo turni,
  versione app, job manuali, pannello turni, storico/valori listone, partite spostate, varianti voti, sostituti dopo
  scambio, asta live, modalità tester, lista nera e account protetti, logout che revoca il token, profilo e avatar):
  **203 passati su 203**.
- In più, il test del «budget di query» di rosa/formazione: passato (24 e 55 query, vedi parte performance).
- Totale: **244 test, 0 falliti**.

### 4. Superficie nuova dal 10/11

Ho confrontato il codice del 10/11 (`06266d7d`) con oggi: 235 file del backend cambiati, **38 endpoint nuovi**.
Per ognuno ho controllato: serve il login? serve il ruolo giusto (operatore / amministratore di lega / membro)? i dati
restano dentro la lega giusta? gli input sono controllati? c'è un limite di frequenza dove serve?

- **Pannello operatore** (`admin/router.py`, `admin/turni_router.py`, `admin/jobs_router.py`, `admin/app_version.py`,
  `admin/round_recalc_router.py`, `fantasy_ratings/router.py` `/simulation`): tutti i 24 endpoint nuovi richiedono
  `GLOBAL_OPERATE` (operatore). Input controllati (es. ricalcolo turni: motivo obbligatorio, max 500 turni, formula
  esistente, un solo ricalcolo per volta; link app solo `https://`). OK.
- **Ricalcolo turni e varianti dei voti** (`leagues/router.py` variante-voti, `rating_variant_service.py`): solo
  amministratore di lega; l'avanzamento del ricalcolo si vede solo se riguarda la propria lega (stessa risposta 404
  per «non esiste» e «di un'altra lega»). OK.
- **Partite spostate e reinclusione partite** (`fantasy_turns/moved_fixtures_router.py`, `fantasy_turns/router.py`):
  amministratore di lega; il turno viene sempre cercato dentro la lega. OK.
- **Mercato: anteprima scambi e sostituti** (`market/router.py`): membro della lega; la squadra è sempre la propria,
  la squadra destinataria deve essere della stessa lega. OK.
- **Formazioni**: solo un operatore può agire sulla squadra di un altro, e solo dentro la lega. OK.
- **Richiesta di accesso tester** (`POST /auth/tester-requests`, senza login): limite per IP e gettone firmato a
  scadenza breve. OK.
- **Client SportAPI7** (`sports_data/predicted/sportapi_client.py`): lato server, indirizzo fisso dalla
  configurazione, TLS verificato, timeout, chiave solo nell'header e mai nei log. OK.
- **Upload avatar**: vedi N1 e N2.

#### Problemi nuovi

**N1 — Media — Upload avatar: un'immagine costruita apposta fa usare al server moltissima memoria o CPU (Pillow
12.3.0).**
Dal 18/11 il server decodifica per intero l'immagine avatar e la risalva (`reencode_avatar`), con Pillow 12.3.0 che
ha falle note. Bastano un account qualsiasi (anche nuovo) e un file minuscolo:
- un PNG animato di **126 byte** che dichiara dimensioni enormi fa riservare al server **~1 GB di RAM** prima del
  nostro controllo sui pixel (misurato: 16.000×16.000 → +984 MiB; secondo l'avviso, con dimensioni più grandi
  ~1,9 GB). Avviso CVE-2026-112399. Più richieste insieme possono far chiudere il processo per memoria esaurita.
- un PNG con un blocco EXIF fatto di intestazioni ripetute fa lavorare la CPU in modo quadratico: misurato **3 s con
  1 MB, 23 s con 2 MB**; il limite avatar è 5 MB, quindi verosimilmente minuti (stima, non misurato). Avviso
  CVE-2026-96643. L'immagine viene anche
  accettata.
Dove: `backend/src/auth/profile_validators.py:175` (`Image.open`) e `:184` (`ImageOps.exif_transpose`); versione in
`backend/pyproject.toml:21` (`pillow==12.3.0`). Correzione: Pillow **13.0.0**. Verificato chiamando la funzione vera
del backend su questa macchina (non su dev/pilota). Un'immagine normale da 12 megapixel invece impiega 0,19 s.

**N2 — Bassa — Upload avatar: il lavoro pesante blocca tutto il processo e non c'è un limite di frequenza.**
`POST /me/avatar` è una funzione `async` ma fa lavoro sincrono pesante (decodifica/ricodifica immagine, database,
disco): mentre lo fa, quel processo dell'API non risponde a nessun altro. Con un'immagine normale è breve (0,19 s),
ma insieme a N1 vuol dire decine di secondi di blocco per tutti gli utenti serviti da quel processo. In più
l'endpoint non ha un limite di richieste al minuto. Dove: `backend/src/auth/profile_router.py:74-82`.

**N3 — Bassa — Token costruito apposta: errore 500 invece di 401, senza bisogno di login (PyJWT 2.13.0).**
Un token con un'intestazione JSON annidata 10.000 volte (~27 KB) fa sollevare a PyJWT un `RecursionError` che non è
intercettato da `except jwt.PyJWTError`: la richiesta finisce in errore 500 con traccia completa nel log, invece di
un normale 401. Nessun accesso ottenuto, ma è rumore nei log e un 500 provocabile da chiunque. Verificato in locale:
`GET /auth/me` → 500 (con un token qualsiasi → 401). Stesso effetto su login Google (dopo il limite per IP) e
richiesta tester. Dove: `backend/src/auth/dependencies.py:181-188`, `backend/src/auth/google_oauth.py:45-55`,
`backend/src/auth/tester_requests.py:54-56`. Avviso PYSEC-2026-4142 (CVE-2026-102265), correzione PyJWT **2.14.0**
(oppure intercettare anche `RecursionError`). Non verificato se il proxy di Railway lascia passare un header da 27 KB.

### 5. Stato dei vecchi finding

| # | Finding | Stato oggi | Dove |
| --- | --- | --- | --- |
| 31 | Token web in `localStorage` | **Aperto, invariato.** Nessun punto pericoloso per XSS trovato (`dangerouslySetInnerHTML`, `innerHTML`, `eval`: nessuno in `apps/web/src` e `apps/mobile/src`). | `apps/web/src/auth/sessionStorage.ts:63-64` |
| 33 | Nessun limite di frequenza su `/auth/refresh` e `/auth/google/handoff/claim` | **Aperto, invariato.** I limiti esistono solo per registrazione, login, login Google, richiesta tester, reinvio verifica, password dimenticata. | `backend/src/auth/router.py:176` e `:188` |
| 34 | Webhook pagamenti: `user_id` libero nel messaggio | **Aperto, invariato** (nessun fornitore di pagamento reale collegato). | `backend/src/billing/webhook_service.py:39` |
| 35 | Mercato riaperto in silenzio dopo 7 giorni di turno bloccato | **Aperto, invariato** (nessun log o avviso all'operatore). | `backend/src/market/round_freeze.py:31` e `:63` |
| 36 | Container Docker eseguiti come root | **Aperto, invariato** (nessuna riga `USER`). | `infra/local/Dockerfile`, `infra/local/Dockerfile.web` |

### Cosa non ho potuto fare / limiti

- Non ho controllato dev e pilota dal vivo (vietato da questo incarico): per esempio non so se il servizio web su
  Railway usa già `vite preview` (#32) né se il proxy di Railway accetta header molto grandi (N3).
- Il confronto delle performance con il 27/09 è su una macchina diversa (vedi note di metodo).
- La gravità delle falle Python è stimata da me leggendo gli avvisi: pip-audit non la fornisce.

## Aggiornamento 10/12/2026 — N1, N2, N3 corretti su main (da pubblicare su pilota)

Solo correzioni, nessuna funzione nuova. Restano aperti in `docs/operations/blocchi_aperti.md` (A-23, A-24, A-25)
finché non sono pubblicati su pilota.

- **N1**: `pillow==13.0.0` in `backend/pyproject.toml`. In più, prima di aprire un PNG con Pillow, il backend legge le
  dimensioni dall'intestazione (`IHDR`) e rifiuta l'immagine se supera i 25 milioni di pixel, con lo stesso messaggio
  di sempre («L'immagine ha troppi pixel», codice `avatar_too_large`); per tutti i formati il controllo sui pixel
  resta prima della decodifica (`load`, `exif_transpose`). Riprovato in locale il PNG animato 16.000×16.000: con
  Pillow 12.3.0 +990 MiB già dentro `Image.open`, con 13.0.0 +13 MiB, e con la correzione il file non arriva nemmeno
  a Pillow. Il blocco EXIF lento è corretto da Pillow 13.0.0 (CVE-2026-96643 nelle note di rilascio): un PNG con
  1 MB di intestazioni EXIF ripetute, passato a `reencode_avatar`, richiede 2,9 s ed è accettato con 12.3.0; con
  13.0.0 è rifiutato in 3 ms come immagine non valida (`invalid_avatar_format`).
- **N2**: `POST /profile/me/avatar` fa decodifica, disco e database fuori dal ciclo degli eventi
  (`run_in_threadpool`), e ha un limite di 10 caricamenti al minuto per utente con lo stesso meccanismo Redis dei
  limiti di login e registrazione (impostazione `AUTH_RATE_LIMIT_AVATAR_UPLOAD_PER_MINUTE`). Contano anche i file
  rifiutati; oltre il limite risponde 429 con `Retry-After`, come gli altri limiti.
- **N3**: `PyJWT[crypto]==2.14.0` (con il token annidato ora dà `DecodeError`). In più `RecursionError` è intercettato
  dove si leggono i token (`auth/dependencies.py`, `auth/google_oauth.py`, `auth/tester_requests.py`): risposta 401
  (o 400 per la richiesta tester) come per qualsiasi token non valido.

Test aggiunti: `backend/tests/unit/auth/test_profile_validators.py` (PNG e PNG animato di pochi byte con dimensioni
enormi, JPEG con dimensioni enormi), `backend/tests/unit/auth/test_nested_token_header.py`,
`backend/tests/integration/auth/test_malformed_token_http.py`, e in `backend/tests/integration/auth/test_profile.py`
il limite di frequenza degli avatar.
