# EP12-04 — Security review

| Metadato | Valore |
| --- | --- |
| Card | EP12-04 |
| Epic | EP12 — Beta osservabile, sicura e recuperabile |
| Dipendenze | Tutte le Epic Must (M1–M4) — superficie applicativa da rivedere |
| Stima originale | 3–5 giorni |

## Stato implementazione (branch `claude/M5`)

**Eseguita interamente** (dependency audit, SAST, secret scan, review manuale OWASP,
test dinamico di bypass autorizzazione, job CI). **Aggiornamento EP12-03 (2026-08-21)**:
il load test ha riaperto la review sul rate limit login: `get_client_ip()` accettava
`X-Forwarded-For` da qualunque client e permetteva di cambiare arbitrariamente la chiave
del contatore. Il nuovo finding Medio #19 è stato corretto ignorando gli header inoltrati
nell'applicazione e affidandosi esclusivamente al peer già normalizzato dall'ASGI server
per proxy esplicitamente fidati; un test dinamico verifica il 429 anche variando XFF.
I risultati della chiusura precedente restano validi per gli altri finding.
**Aggiornamento sessione successiva**:
entrambi i finding Alti sono stati chiusi su decisione esplicita del responsabile della
card (vedi #5 e #6 sotto) — **nessun finding Alto resta aperto**. Il finding Medio
residuo (#7, header di sicurezza HTTP) è stato **accettato come rischio per la Beta**
su decisione esplicita del responsabile della card (stessa sessione di chiusura dei
finding Alti) — vedi dettaglio sotto. La breve riapertura sul finding #19 è ora chiusa.
**Aggiornamento D4 (27/09/2026)**: rivalidazione completa richiesta dal Blocco D prima
del pilota, oltre un mese dopo la chiusura precedente. Nessuna regressione sui controlli
già chiusi (CORS, guardia Range, rate limit, upload, privacy). 2 nuovi finding: un
segreto reale rimasto nella cronologia Git (#20, **rischio accettato in via definitiva
su decisione esplicita**, 28/09/2026) e una CVE Starlette recente su limiti form-data
(#21, **corretto il 28/09/2026** con una guardia globale sulla dimensione del corpo).
Dettaglio in fondo al documento, sezione "D4".
**Aggiornamento dipendenze (11/12/2026)**: su `main` (dev) FastAPI 0.116.1 → 0.133.0 e Starlette 0.47.3 → 1.3.1 (chiude #5 e #21 anche nella dipendenza, più PYSEC-2026-161/-1942/-2280/-2281/-248/-249), PyJWT 2.14.0 → 2.15.0 (PYSEC-2026-4141/-4183), pytest 8.4.1 → 9.0.3 (PYSEC-2026-1845). pip-audit: 0 vulnerabilità. Le guardie già presenti (Range, corpo) restano. Note: dipendenza DB con `scope="function"` per tenere commit prima della risposta; `strict_content_type=False` per non rifiutare JSON senza `Content-Type`. Su pilota dopo il «via» di Rosario.
**Aggiornamento pre-pilota (09/11/2026)**: review mirata su richiesta del responsabile
della card ("analizza a fondo tutto il progetto in cerca di bug e possibili buchi di
sicurezza"), focalizzata su superficie non coperta dalle chiusure precedenti (gestione
segreti a tempo di avvio, percorso di impersonazione admin, handoff Google su mobile,
esposizione della documentazione API). 6 nuovi finding, **tutti corretti nella stessa
sessione** su conferma esplicita del responsabile della card ("parti con tutte e 6 le
correzioni"): #22–#27. Dettaglio in fondo al documento, sezione "Pre-pilota 09/11".
**Aggiornamento 10/11/2026**: nuova analisi analoga, in 4 verifiche parallele su
auth/admin, billing/leghe/mercato/formazioni/voti, app web, app mobile e
config/infra. 9 nuovi finding; **5 corretti nella stessa sessione** su conferma
esplicita del responsabile della card ("fai i primi 5 per ora"): #28–#32. I
restanti 4 (#33–#36) sono a bassa severità o richiedono un intervento più ampio,
rimandati di proposito. Dettaglio in fondo al documento, sezione "Analisi 10/11".

### Riepilogo finding

| # | Finding | Severità | Stato |
| --- | --- | --- | --- |
| 1 | Segreto reale in `infra/local/.env.example:4` (`API_FOOTBALL_KEY`) | Alta | **Corretto** |
| 2 | PyJWT 2.10.1 vulnerabile (8 CVE) | Media | **Corretto** (→ 2.13.0) |
| 3 | python-multipart 0.0.20 vulnerabile (5 CVE, tocca upload avatar) | Media-Alta | **Corretto** (→ 0.0.32) |
| 4 | vite 6.3.5 / vitest 3.2.4 vulnerabili (incl. 1 critical, dev-only) | Alta (nominale) | **Corretto** (→ 6.4.3 / 3.2.7) |
| 5 | starlette 0.47.3 vulnerabile (DoS `Range` header su `FileResponse`/`StaticFiles`), bloccato dal pin `fastapi==0.116.1` | Alta (dipendenza) → **mitigata, vettore concreto chiuso** | **Mitigato** (guard applicativo, non bump fastapi) |
| 6 | CORS `allow_origins=["*"]` + `allow_credentials=True` | Media | **Corretto** (`allow_credentials=False`) |
| 7 | Nessun header di sicurezza HTTP (CSP/HSTS/X-Frame-Options/nosniff) | Media | **Rischio accettato per la Beta** |
| 8 | pip 25.0.1 vulnerabile nell'immagine backend (6 CVE, build-time only) | Bassa | Aperto, non corretto |
| 9 | pytest 8.4.1 vulnerabile (dev-only, DoS locale) | Bassa | Aperto, non corretto |
| 10 | Dipendenze transitive JS sotto `apps/mobile`/Expo (postcss, uuid, js-yaml, image-size, nanoid, brace-expansion) | Bassa (dev/build tool) | Aperto, non corretto |
| 11 | Playwright 1.49.1 → fix 1.55.1 (high, download browser senza verifica TLS) | Bassa | Aperto, non corretto |
| 12 | Bandit: 48 low (46 `assert_used`, 1 `try_except_pass`, 1 falso positivo `hardcoded_password_string`) | Bassa | Verificato, nessuna azione necessaria |
| 13 | Broken access control (authorization/router su tutti gli endpoint) | — | Verificato staticamente + dinamicamente, nessun finding |
| 14 | Injection (SQL) | — | Verificato, nessun finding |
| 15 | Rate limiting | — | Verificato, copertura più ampia del previsto, nessun finding |
| 16 | Upload avatar (tipo/dimensione/path traversal) | — | Verificato, nessun finding |
| 17 | Privacy/GDPR (`auth/privacy_service.py`) | — | Coperto da test esistenti, verificati verdi |
| 18 | Redazione log PII/segreti | — | Verificato agganciato globalmente, nessun finding |
| 19 | Trust incondizionato di `X-Forwarded-For` nel rate limit login | Media | **Corretto — peer ASGI trusted-only + test dinamico** |
| 20 | Valore reale di `API_FOOTBALL_KEY` rimasto in 4 commit della cronologia Git (fix #1 aveva pulito solo il file corrente) | Media (segreto recuperabile dalla storia, non dal codice attuale) | **Rischio accettato in via definitiva su decisione esplicita (28/09/2026)** |
| 21 | Starlette: limiti `max_fields`/`max_part_size` su `request.form()` ignorati per corpi `application/x-www-form-urlencoded` (PYSEC-2026-249) | Bassa-Media (solo 2 endpoint autenticati: upload avatar, import CSV rosa; limiti comunque non configurati oggi) | **Corretto — guardia globale sulla dimensione del corpo (413) + test dedicati** |
| 22 | `JWT_SECRET_KEY` e `BILLING_WEBHOOK_SECRET` hanno un default pubblico (nel sorgente) e nessun controllo impediva di avviare il server in produzione senza averli impostati esplicitamente — chi conoscesse il default poteva forgiare un JWT valido per qualsiasi utente | Alta | **Corretto** — `secrets_must_be_explicit` rifiuta l'avvio in staging/produzione se uno dei due è rimasto sul valore di default |
| 23 | Un operatore poteva impersonare qualsiasi altro operatore, incluso l'account protetto (`PROTECTED_OPERATOR_EMAILS`): la protezione copriva solo revoca/eliminazione, non l'impersonazione — un operatore promosso da un altro (nessun filtro su chi può promuovere chi) poteva così prendere il controllo dell'account protetto | Alta | **Corretto** — `impersonate()` rifiuta un target protetto, chiunque sia a chiamarlo |
| 24 | Webhook di fatturazione: confronto del segreto con `!=` (non a tempo costante) | Bassa (nessun fornitore di pagamento reale ancora integrato) | **Corretto** — `hmac.compare_digest`; stesso meccanismo del finding #22 per il default |
| 25 | `/docs`, `/redoc`, `/openapi.json` pubblicamente raggiungibili senza autenticazione anche in produzione (ricognizione gratuita della superficie API, endpoint admin inclusi) | Bassa-Media | **Corretto** — disattivati fuori da development/test |
| 26 | Login: rate limit solo per IP (5/min), nessun limite per singolo account — un attacco a dizionario distribuito su più IP non veniva mai rallentato sull'account bersaglio | Bassa (il pilota registra solo via Google; resta aperto per chi ha già un account con password) | **Corretto** — rallentamento crescente per account (`AuthRateLimiter.check_login_backoff`), in aggiunta al limite per IP esistente |
| 27 | Login Google su mobile: il deep link `fantappero://...` (schema custom, nessun Android App Link / iOS Universal Link verificato) portava il token ID di Google grezzo in query string, intercettabile in teoria da un'altra app registrata sullo stesso schema | Media | **Mitigato** — il token non attraversa più il deep link: la pagina web di handoff lo scambia subito, server-side, con una sessione reale, e passa all'app solo un codice monouso a vita brevissima (`auth.mobile_handoff`, 90s, invalidato alla prima lettura). La correzione completa resta la migrazione a deep link verificati, non coperta da questa sessione (richiede dominio HTTPS verificato, firma, hosting di `assetlinks.json`/`apple-app-site-association`) |
| 28 | Bloccare un account non revocava i token già emessi: `get_current_user` controllava solo `deleted_at`, mai la lista nera | Media | **Corretto** — controllo blocklist aggiunto a ogni richiesta autenticata |
| 29 | Token di impersonazione: stessa scadenza di una sessione normale (12h) nonostante il docstring dichiarasse "short-lived", e nessun modo di revocarlo prima della scadenza | Media | **Corretto** — scadenza dedicata molto più breve (`IMPERSONATION_TOKEN_EXPIRE_MINUTES`, 30 min) + marcatore Redis revocabile (`auth/impersonation.py`) + endpoint `POST /admin/users/{id}/impersonate/revoke` |
| 30 | Race condition nel rallentamento del login per-account: check e registrazione del fallimento non erano atomici insieme, bypassabile con un burst concorrente da più IP sullo stesso account | Media | **Corretto** — check-e-prenotazione atomici in un unico script Lua Redis |
| 31 | Access/refresh token web salvati in `localStorage` in chiaro (nessun vettore XSS concreto trovato) | Media | Aperto — raggio d'azione troppo ampio (129 punti di lettura diretta) per un intervento rapido, rimandato a un passaggio dedicato |
| 32 | Il servizio web su Railway (dev e pilota) eseguiva il dev server Vite grezzo invece di una build di produzione: sorgente TypeScript e valori `VITE_*` risolti leggibili da chiunque | Media | **Corretto lato codice** (`vite preview` di produzione pronto, verificato manualmente) — resta da cambiare lo start command su Railway (fuori dal repo) |
| 33 | `/auth/refresh` e `/auth/google/handoff/claim` senza rate limit dedicato | Bassa | Aperto, non corretto |
| 34 | Webhook di fatturazione: `user_id` libero nel payload, non legato a un cliente verificato dal provider | Bassa (nessun provider reale integrato) | Aperto, da sistemare quando si collegherà un vero payment provider |
| 35 | Il mercato si riapre dopo 7 giorni di turno bloccato senza avvisare l'operatore (valvola di sicurezza intenzionale, silenziosa) | Bassa | Aperto, non corretto |
| 36 | Container Docker eseguiti come root (nessuna direttiva `USER`) | Bassa | Aperto, non corretto |

### 1. Dependency audit — Python (`pip-audit`)

Nessun `pip-audit` nell'ambiente: installato nel container `api` già in esecuzione
(`docker compose exec api pip install pip-audit`), così da auditare l'esatto set di
dipendenze pinnate e installate in `backend/pyproject.toml` (Python 3.12, coerente con
`infra/local/Dockerfile`), non un venv locale scollegato (l'host ha Python 3.14, che
avrebbe richiesto reinstallare tutto e non avrebbe rispecchiato l'ambiente reale).

Comando: `docker compose exec api pip-audit`

**Prima dei fix**: 33 vulnerabilità note in 5 pacchetti (pip, pyjwt, pytest,
python-multipart, starlette). **Dopo i fix** (PyJWT + python-multipart bumpati, vedi
sotto): 15 vulnerabilità rimaste in 3 pacchetti (pip, pytest, starlette — tutti finding
aperti, vedi tabella).

- **PyJWT 2.10.1 → 2.13.0** (Media): 8 CVE, i più rilevanti riguardano
  `PyJWKClient`/allow-list di algoritmi multipli — **non applicabili al nostro uso**:
  `backend/src/auth/security.py` chiama `jwt.decode(token, secret,
  algorithms=["HS256"])` con whitelist esplicita a un solo algoritmo, mai `PyJWKClient`.
  Bump comunque applicato (costo zero, nessuna breaking change per l'API usata).
  Verificato: `tests/unit/auth/test_security.py` (roundtrip token) e l'intera suite
  `tests/integration/auth` (50 test) verdi dopo il bump.
- **python-multipart 0.0.20 → 0.0.32** (Media-Alta): 5 CVE — path traversal su
  `UPLOAD_DIR`/`UPLOAD_KEEP_FILENAME` (opzioni non usate dal nostro codice, FastAPI non
  le espone di default), DoS su parsing preambolo/epilogo multipart, `Content-Length`
  negativo non validato, nessun limite su numero/dimensione header di parte. Rilevante
  perché l'upload avatar (`POST /me/avatar`, `backend/src/auth/profile_router.py`) usa
  multipart/form-data reale. Verificato con
  `tests/integration/auth/test_profile.py::test_profile_avatar_upload_and_remove` (upload
  reale end-to-end) verde dopo il bump.
- **starlette 0.47.3** (**Alta, APERTO**): vedi sezione dedicata sotto.
- **pip 25.0.1** (Bassa, aperto): 6 CVE su path traversal nell'estrazione di
  wheel/tar durante `pip install`. Fix disponibile solo con bump major (25→26), fuori
  dallo scope "patch version compatibile" di questa sessione. Rischio pratico basso: pip
  è uno strumento di build (usato solo per installare le nostre dipendenze pinnate da
  PyPI durante `docker build`), non gira mai a runtime né elabora input da utenti finali.
- **pytest 8.4.1** (Bassa, aperto): 1 CVE (DoS locale via naming prevedibile di
  `/tmp/pytest-of-{user}`). Dev-only, mai in produzione. Fix richiede bump major (8→9)
  con rischio di rompere l'intera suite test — non "ovvio", lasciato aperto.

Verifica di non-regressione dopo i bump: rebuild immagine (`docker compose build api`),
`docker compose up -d --force-recreate api worker beat`, poi **intera suite pytest
backend** (`docker compose exec api python -m pytest`, `DATABASE_URL` puntato a
`postgres-test`): stesso identico set di 6 fallimenti pre-esistenti e non correlati (vedi
"Fallimenti pre-esistenti scoperti" più sotto), nessun fallimento nuovo introdotto dai
bump.

### 2. Dependency audit — JS/TS (`pnpm audit`)

Comando: `pnpm audit` (dalla radice del monorepo).

24 vulnerabilità: 1 critical, 15 high, 6 moderate, 2 low — **tutte in dipendenze di
build/dev tooling** (vite, vitest, playwright, postcss/uuid/js-yaml/image-size/
nanoid/brace-expansion annidati sotto `@expo/cli`), **nessuna nel bundle spedito agli
utenti finali**. Corrette solo le due pinnate direttamente e con bump patch/minor a
basso rischio:

- **vite 6.3.5 → 6.4.3** (`apps/web/package.json`): fix di high (arbitrary file read via
  WebSocket del dev server, `server.fs.deny` bypass su Windows) e moderate/low.
- **vitest 3.2.4 → 3.2.7** (`apps/web/package.json`, `packages/ui/package.json`): fix
  del **critical** (lettura/esecuzione file arbitraria quando il server UI di Vitest è in
  ascolto — mai esposto in CI/produzione, ma bump a costo zero).

**Non corretti** (aperti, bassa priorità): dipendenze transitive di `apps/mobile`
(postcss, uuid, js-yaml, image-size, nanoid, brace-expansion, annidate sotto
`expo`/`@expo/cli`/`@expo/metro-config`) — non pinnate direttamente da noi, un bump
richiederebbe `pnpm.overrides` o l'aggiornamento dell'intero SDK Expo, fuori scope "fix
ovvio". Playwright 1.49.1 → fix 1.55.1 (`apps/e2e/package.json`, high: download browser
senza verifica certificato SSL) non bumpato per non toccare la toolchain E2E appena
verificata verde due volte in EP12-01 senza ri-eseguire l'intera suite Playwright per
validare l'assenza di regressioni — lasciato aperto per decisione.

**Verifica limitata**: `pnpm install` è stato tentato **4 volte** dopo il bump e fallisce
sempre allo stesso punto — non nella risoluzione delle dipendenze (che riesce e produce
un `pnpm-lock.yaml` coerente e completo, diff verificato manualmente: solo
vite/vitest/`@vitest/*` passano da `3.2.4`/`6.3.5` a `3.2.7`/`6.4.3`, nessun altro
pacchetto tocca conflitti), ma nella fase di materializzazione di `node_modules`
(`ERR_PNPM_ENOENT: no such file or directory, scandir
.../node_modules/vite_tmp_<pid>/node_modules`), anche dopo aver ripulito la directory
temporanea residua. Non riproducibile in modo isolato nel tempo disponibile — sospetto
ambientale (Windows, possibile interferenza di antivirus/altro processo sulla stessa
working tree condivisa, coerente con la nota ambientale analoga già documentata da
EP12-01 per l'installazione di Playwright). **Il fix resta quindi verificato solo a
livello di risoluzione delle dipendenze (lockfile coerente), non con una run reale di
`pnpm test`/`pnpm build`** — da rieseguire in un ambiente pulito prima di considerarlo
definitivamente chiuso:
`pnpm install && pnpm --filter web test && pnpm --filter @fantappero/ui test && pnpm run build:web`.

### 3. SAST — `bandit` (backend Python)

Comando: `docker compose exec api bandit -r src -f json` (dopo
`docker compose exec api pip install bandit`).

**48 finding, tutti severità Bassa** (0 medium/high):

- **46× B101 `assert_used`** (CWE-703) — `assert` usati per invarianti interne dopo
  query DB (es. `src/market/trade_service.py:258,327,330,389,527`,
  `src/sports_data/provider/snapshots.py:83`, `src/sports_data/quality/retry.py:166`),
  non per validare input non fidato o confini di sicurezza. `python -O` (che li
  rimuoverebbe) non è usato in produzione qui (`uvicorn` avviato senza `-O`). Nessuna
  azione: rischio basso, non è un confine di sicurezza.
- **1× B110 `try_except_pass`** — `src/sports_data/fixtures/tasks.py:54` — intenzionale
  e commentato ("Never fail fixture sync because turn ensure enqueue failed"). Nessuna
  azione.
- **1× B105 `hardcoded_password_string`** — `src/database/enums.py:19` — **falso
  positivo**: è il valore `"password_reset"` di un enum (nome di un tipo di token, non
  una password). Nessuna azione.

### 4. Secret scanning

Due passaggi:

1. **`gitleaks`** (immagine `zricethezav/gitleaks:latest`, nessun binario disponibile
   nell'host, scaricata via `docker pull`) contro la storia git tracciata:
   `docker run --rm -v <repo>:/repo zricethezav/gitleaks:latest detect --source=/repo -v --report-format json --report-path /repo/gitleaks-history-report.json`
   (44 commit scansionati). **3 finding**: 1 reale (vedi #1 sotto), 2 falsi positivi in
   `backend/tests/unit/config/test_redaction.py:30,40` (valori fixture di test
   dichiaratamente finti, `abc123def456ghi789jkl012` e `tok_1234567890abcdef`, usati
   apposta per verificare che il redattore li mascheri).
   Una seconda run senza `--no-git` sull'intero working tree (inclusi `.pnpm-store`/
   `node_modules`, non tracciati) ha prodotto molto rumore aggiuntivo (stringhe ad alta
   entropia in bundle JS minificati di terze parti) — non significativo, escluso dalla
   valutazione finale usando la scansione sulla storia git tracciata sopra.
2. **Pattern manuale** mirato sul file `.env.example` a struttura ripetuta (grep +
   lettura diretta) — ha portato alla stessa scoperta di gitleaks in modo indipendente.

**1 finding reale, corretto**: `infra/local/.env.example:4` conteneva
`API_FOOTBALL_KEY=<redacted>` — un valore nel formato esatto di
una chiave reale API-Football (32 caratteri esadecimali minuscoli), committato dal
commit `b343888` ("M1 + M3-1", 2026-08-05), documentato come **Secret: Sì** nella stessa
`docs/operations/configuration_and_secrets.md` del repo, in violazione diretta della
regola dichiarata lì ("Secrets never belong in the repository"). Il repo aveva già un
test dedicato (`backend/tests/unit/config/test_repo_secret_scan.py`) con un pattern che
avrebbe dovuto intercettarlo, ma il file `.env.example` è esplicitamente allowlistato
nel test stesso — quindi il segreto non veniva mai segnalato dalla suite esistente.
Nessun test/codice dipende dal valore letterale (verificato via grep sull'intero repo).
**Fix applicato**: sostituito con `fantappero_local_api_football_dev_only_replace_me`,
coerente con lo stile già usato nello stesso file per `JWT_SECRET_KEY` e
`BILLING_WEBHOOK_SECRET` (placeholder palesemente non funzionante, mai un valore che
sembri una credenziale reale). Non è stato necessario toccare il test allowlist (il
file resta legittimamente un `.env.example`, il problema era il *valore*, non la sua
presenza in un file esempio).

### 5. Review manuale OWASP Top 10

**Broken access control** — verificato **staticamente**: ogni router con endpoint
sensibili (`market/router.py`, `admin/router.py`, `billing/router.py`,
`ai_assistant/router.py`, `sports_data/quality/router.py`, `leagues/router.py`,
`fantasy_*`) usa `require_league_permissions(...)`/`require_permissions(...)` da
`backend/src/authorization/dependencies.py` — nessun endpoint sensibile trovato che si
affidi solo a un controllo lato UI. **Verificato anche dinamicamente** (test minimo
richiesto dalla card, non solo lettura statica): script Python ad hoc contro lo stack
Docker Compose reale (registrazione utente reale via `/auth/register`, verifica email
reale via Mailpit REST API, login reale), che tenta:
1. accesso senza token a un endpoint di lega → **401** (confermato)
2. accesso **da utente autenticato ma non membro** a una lega preesistente reale
   (`GET /leagues/{id}/mercato/asta/sessioni`) → **403 `league_access_denied`**
   (confermato — `authorization/service.py::resolve_league_access` applicato
   correttamente anche via chiamata HTTP diretta, non solo da UI)
3. stesso scenario in **scrittura** (`POST .../mercato/asta/sessioni`) → **403**
   (confermato)
4. utente normale contro un endpoint `Permission.GLOBAL_OPERATE`
   (`GET /sports-data/quality/summary`) → **403 `forbidden`** (confermato)
5. `GET /auth/me` → restituisce solo l'identità dell'utente autenticato (confermato)

8/8 controlli superati — nessun bypass riuscito. Verificato anche dal vivo con `curl`
che una richiesta OPTIONS con `Origin: https://evil.example.com` viene comunque
rifiutata sui path applicativi dalla stessa logica (non un bypass CORS dell'authz,
CORS e authz sono livelli indipendenti — vedi finding #6 per il problema CORS separato).

**Injection** — nessun uso di SQL raw non parametrizzato in `backend/src`: grep mirato
su costruzione dinamica di query (f-string, `.format()`, `%`) non ha trovato nulla; tutte
le occorrenze di `sqlalchemy.text(...)` sono default statici a livello di colonna/
constraint (`server_default=text("...")`, `postgresql_where=text("...")`), mai query con
input utente interpolato. Nessun finding.

**Autenticazione/sessioni** — `backend/src/auth/security.py`: hashing password con
Argon2 (`argon2-cffi`), JWT HS256 con whitelist esplicita di algoritmo, token opachi
(refresh) con hash SHA-256 lato server (mai il token in chiaro salvato). Rate limiting
reale su login/registrazione/reset (vedi punto rate limiting sotto). Nessun finding oltre
al bump PyJWT già applicato.

**Configurazione errata di sicurezza**:
- **CORS** (**Media, APERTO**) — vedi finding #6 dedicato sotto.
- **Header di sicurezza HTTP** (**Media, APERTO**) — vedi finding #7 dedicato sotto.
- `compose.yaml`: nessun segreto reale committato (tutte le password/secret nel file
  sono placeholder `_dev_only`/`_local_dev_only` espliciti, coerenti con
  `docs/operations/configuration_and_secrets.md`); nessun problema trovato.

**Upload non validati (avatar)** — `backend/src/auth/profile_service.py::upload_avatar`
+ `backend/src/auth/profile_validators.py::validate_avatar_upload`: tipo file verificato
via **magic bytes** (JPEG/PNG/WebP, non l'estensione/Content-Type dichiarato dal
client), dimensione limitata (`avatar_max_bytes`, default 2 MB via
`infra/local/.env.example`), nome file generato **server-side** da `user.id` (UUID) +
estensione derivata dal content-type rilevato — mai dal nome file inviato dal client,
quindi **nessun path traversal possibile**. Servito via `StaticFiles` su
`/media/avatars` (`backend/src/app/main.py:92`) — nota: questo endpoint statico eredita
la vulnerabilità DoS di starlette sul parsing del `Range` header, vedi finding #5.
Nessun finding aggiuntivo.

**Rate limiting** — verificato puntualmente (il piano segnalava incertezza, ipotizzando
un gap). Copertura reale via `AuthRateLimiter` (`backend/src/auth/rate_limit.py`,
contatori Redis a finestra fissa): login (5/min/IP, già noto da EP12-01), registrazione
(per ora), resend-verification (per ora), forgot-password (per ora) — tutti in
`backend/src/auth/service.py`. **Riuso confermato anche fuori da `/auth`**: directory
fantallenatori e creazione inviti nominativi
(`backend/src/leagues/named_invite_service.py::_check_rate_limit`). Gli endpoint
"costosi" citati esplicitamente dal piano sono protetti in modo diverso ma equivalente:
sync sportiva (`sports_data/quality/router.py`) richiede `Permission.GLOBAL_OPERATE`
(non pubblico → nessun bisogno di rate limit dedicato); gli endpoint AI assistente
(viceallenatore/osservatore/analista, `ai_assistant/router.py`) applicano una **quota
giornaliera per utente** (`_check_quota`/`billing.entitlement_service`) che funge da
rate limit funzionale. La copertura degli endpoint è confermata, ma l'assunzione sulla
provenienza dell'IP non lo è: `auth.dependencies.get_client_ip()` usa il primo valore di
`X-Forwarded-For` senza verificare che la richiesta provenga da un reverse proxy
fidato. Durante EP12-03 è bastato cambiare tale header per aggirare il limite
`5/min/IP`. **Finding #19 (Medio, corretto)**: `get_client_ip()` usa ora soltanto
`request.client`, che Uvicorn può riscrivere esclusivamente per i proxy configurati in
`FORWARDED_ALLOW_IPS`; l'app non interpreta più direttamente XFF. Il test dinamico
`test_login_rate_limit_ignores_client_supplied_forwarded_for` invia sei tentativi con
sei header diversi e verifica comunque il 429 finale. Il benchmark non sfrutta il bypass:
solo `api-perf` usa un limite esplicitamente alzato per il burst di setup, mentre lo stack
ordinario conserva il default 5/minuto.

**Privacy/GDPR** (`backend/src/auth/privacy_service.py`, `privacy_validators.py`) —
review leggera, appoggiata alla suite test esistente e dedicata
(`tests/integration/auth/test_privacy.py`, `test_privacy_idor.py`) verificata verde in
questa sessione (export, cancellazione con conferma password, IDOR su cancellazione
cross-utente). Nessun finding aggiuntivo identificato.

### Finding chiusi su decisione del responsabile (sessione successiva)

**#6 — CORS `allow_origins=["*"]` + `allow_credentials=True` (Media) — CORRETTO**

Decisione presa dal responsabile della card: dato che l'auth è Bearer-token-only (nessun
`Set-Cookie` in tutto `backend/src`, riconfermato con grep in questa sessione, e nessuna
chiamata `fetch` con `credentials: "include"` in `apps/web`/`apps/mobile`, anch'esso
riverificato), il fix più semplice che risolve il problema alla radice è portare
`allow_credentials` a `False` invece di introdurre un allowlist di origin per
ambiente (che avrebbe richiesto una nuova variabile di configurazione e sarebbe stata
comunque inutile senza credentials da proteggere). Applicato in
`backend/src/app/main.py`:
```python
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,  # era True
    allow_methods=["*"],
    allow_headers=["*"],
)
```

Verificato dal vivo dopo rebuild (`docker compose build api` +
`docker compose up -d --force-recreate api worker beat`):
```
curl -i -X OPTIONS http://localhost:8001/auth/me -H "Origin: https://evil.example.com" ...
→ prima: Access-Control-Allow-Origin: https://evil.example.com (riflesso) + Access-Control-Allow-Credentials: true
→ dopo:  Access-Control-Allow-Origin: * (letterale, non riflesso) + nessun header Access-Control-Allow-Credentials
```
Il vettore è chiuso: anche in presenza di credenziali browser-gestite in futuro, un sito
terzo non riceverebbe più una risposta CORS "valida" per richieste credenziali (la spec
CORS non permette `Access-Control-Allow-Origin: *` insieme a credentials, quindi il
browser scarterebbe la risposta).

**Verifica di non-regressione sull'app reale**: rieseguita l'intera suite Playwright
esistente (EP12-01, `apps/e2e`, 4 test — flusso positivo + 3 stati) contro lo stack
Docker Compose reale con l'API ricostruita: **verde** (`4 passed`, 44.7s) — login,
registrazione, creazione lega, formazione, mercato da UI reale continuano a funzionare
identicamente. Rieseguita anche l'intera suite `tests/integration/auth` +
`tests/unit/auth` (50 test, verdi) per escludere regressioni lato backend.

**#5 — starlette 0.47.3 vulnerabile (DoS `Range` header), bloccato dal pin
`fastapi==0.116.1` — MITIGATO (non bump fastapi)**

Prima di scegliere tra bump fastapi/accettazione rischio, verificato se il limite
dimensione avatar (`avatar_max_bytes`, 2 MiB, enforced server-side in
`profile_validators.py::validate_avatar_upload` prima ancora di scrivere il file)
riduce il blast radius, come suggerito. **Non lo riduce**: letta la PoC completa
dell'advisory (PYSEC-2026-1942) — il costo O(n²) è determinato dalla **lunghezza della
stringa dell'header `Range`** (regex `_parse_range_header` + merge loop sul numero di
range parsati), non dalla dimensione del file servito. La PoC ufficiale dimostra 3.2s di
CPU per un header di ~40 000 caratteri contro un file fittizio da 1 MB — un avatar da 2
MiB (o anche 100 byte) è ugualmente attaccabile con lo stesso header malevolo.
Dichiarare il rischio "Medio per via del limite upload" sarebbe stato scorretto; scelta
la strada della **mitigazione applicativa mirata** invece del bump fastapi (che
richiederebbe una regressione completa dell'intera superficie API, fuori scope per un
fix a basso rischio).

**Fix applicato**: nuovo middleware ASGI globale,
`backend/src/app/security_middleware.py::RangeHeaderGuardMiddleware`, registrato in
`backend/src/app/main.py` (`install_range_header_guard(app)`, prima del routing per
qualunque richiesta HTTP). Rifiuta con `400` qualunque richiesta il cui header `Range`
superi 512 byte, **prima** che raggiunga il codice vulnerabile di
`FileResponse`/`StaticFiles` — nessun caso d'uso legittimo (browser che richiede un
singolo range o pochi range per un'immagine/video) si avvicina a questa soglia (un
singolo range è ~20-30 caratteri), mentre la PoC dell'advisory richiede migliaia di
caratteri per produrre un costo CPU misurabile (0.05s a ~5 000 caratteri, 3.2s a ~40 000)
— a 512 byte il costo residuo è trascurabile (sub-millisecondo). Il guard è globale (non
solo su `/media/avatars`), quindi copre anche qualunque uso futuro di `FileResponse`
altrove nell'app.

Verificato dal vivo dopo rebuild:
```
# 1. Range legittimo corto su un path reale sotto /media/avatars → passa (404, file non esiste, non 400)
curl -i http://localhost:8001/media/avatars/nonexistent.jpg -H "Range: bytes=0-100"
→ HTTP/1.1 404 Not Found

# 2. Range malevolo (forma della PoC, ~5000 caratteri) sullo stesso path → bloccato PRIMA di StaticFiles
curl -i http://localhost:8001/media/avatars/nonexistent.jpg -H "Range: bytes=00000...0a-"
→ HTTP/1.1 400 Bad Request

# 3. Stesso header malevolo su una route completamente diversa (/health) → bloccato ugualmente (guard globale, non solo avatar)
curl -i http://localhost:8001/health -H "Range: bytes=00000...0a-"
→ HTTP/1.1 400 Bad Request

# 4. Header appena sotto la soglia (~410 byte) → passa normalmente (404, non 400)
curl -i http://localhost:8001/media/avatars/nonexistent.jpg -H "Range: bytes=000...0-1"
→ HTTP/1.1 404 Not Found
```

**Verifica di non-regressione sull'app reale**: rieseguita la suite Playwright completa
dopo l'aggiunta del guard globale (che intercetta *ogni* richiesta HTTP, non solo
`/media/avatars` — la verifica più rilevante qui, dato che tocca tutto il traffico
API↔web): **verde** (`4 passed`, 44.7s). Rieseguita anche `ruff check`/`ruff format
--check` su `main.py` e `security_middleware.py` (puliti). Nota collaterale osservata
durante la verifica: un primo run della suite E2E dopo il rebuild ha incontrato il rate
limiter reale di registrazione (`auth_rate_limit_register_per_hour`, pre-esistente,
non toccato in questa sessione) per via delle numerose registrazioni ripetute accumulate
nella stessa sessione (script di bypass authz + run E2E multipli ravvicinati) — non una
regressione: svuotate le chiavi Redis `auth:rl:register:*` (solo ambiente locale) e la
suite è tornata verde.

**Stato residuo**: la dipendenza `starlette` in sé **resta nominalmente vulnerabile**
secondo `pip-audit` (il pin `fastapi==0.116.1` blocca ancora l'aggiornamento diretto) —
questo non è un fix della CVE upstream, è una mitigazione applicativa che chiude il
vettore di attacco concreto per questa app. Il bump di fastapi resta un'azione valida
per il futuro (fuori scope qui per il rischio di regressione); se effettuato, il guard
di questa sessione può restare come difesa in profondità aggiuntiva senza conflitti.

### Rischi accettati (nessuna decisione ulteriore pendente)

**#7 — Nessun header di sicurezza HTTP (Media) — RISCHIO ACCETTATO PER LA BETA**

Decisione esplicita del responsabile della card: lasciare il gap documentato e non
implementare in questa milestone, per non introdurre un middleware CSP/HSTS non
validato senza le informazioni necessarie a farlo in sicurezza (vedi motivazione
sotto — un CSP sbagliato rompe l'intera app web). Da riprendere prima di un rollout
oltre la Beta pilota, quando saranno note le fonti reali script/style/font della SPA
e la terminazione TLS di produzione.

Verificato dal vivo (`curl -i http://localhost:8001/auth/me`): nessuna risposta include
`Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`,
`Referrer-Policy` o `Strict-Transport-Security`. Non corretto in questa sessione perché
una policy corretta richiede decisioni prodotto/infra che non è "ovvio" prendere da
soli: CSP richiede conoscere tutte le fonti reali di script/stili/font usate dalla SPA
(un CSP sbagliato rompe l'intera app web, non è un fix "a basso rischio"); HSTS ha senso
solo dietro terminazione TLS reale (dipende da dove/come avviene in produzione, non
noto in questa sessione); `X-Frame-Options`/`X-Content-Type-Options` sarebbero
isolatamente più sicuri da aggiungere subito, ma è stato scelto di trattare l'intero
gruppo come un'unica decisione di policy invece di applicarne solo alcuni in modo
frammentario.

Opzioni per chi decide: definire la policy CSP reale (richiede audit delle fonti
script/style/font usate da `apps/web`), decidere se/dove terminare TLS per abilitare
HSTS in sicurezza, poi aggiungere un middleware FastAPI dedicato (`app.middleware("http")`
o `starlette.middleware` custom) che imposti questi header su ogni risposta.

### Fallimenti pre-esistenti scoperti durante la verifica (non causati da questa sessione)

Durante la run completa di `pytest` per verificare i bump di dipendenza, sono emersi 6
fallimenti **confermati pre-esistenti e non correlati** (riprodotti anche eseguendo gli
stessi test isolatamente, prima ancora di applicare i bump, o per esclusione diretta
della causa):
- `tests/unit/test_health.py::test_health_ok_without_deps`,
  `tests/unit/observability/test_health_probes.py::test_ready_ok_without_deps` —
  falliscono identicamente **con e senza** i bump di questa sessione (validation error
  pydantic su `DATABASE_URL` mancante) — problema del test/ambiente, non introdotto qui.
- `tests/test_sports_dataset.py::test_validate_sports_dataset_offline` — checksum del
  dataset fixture disallineati rispetto al manifest, causa esterna a questa sessione.
- `tests/integration/authorization/test_admin_panel.py::test_admin_listone_refresh_job_lifecycle_for_operator`,
  `tests/integration/notifications/test_market_event_notifications.py::test_trade_proposal_notifies_recipient`
  — errori di dominio (`assert 'queued' == 'failed'`,
  `ValidationAuthError: Devi richiedere almeno un calciatore o dei crediti.`) in
  `backend/src/market/trade_service.py`/pannello admin listone — **file al momento
  modificati da lavoro concorrente non di questa sessione** nel working tree condiviso
  (vedi `git status` finale), non toccati da EP12-04.
- `tests/unit/config/test_repo_secret_scan.py::test_no_secret_material_in_tracked_files`
  — fallisce **solo dentro il container `api`** per assenza del binario `git`
  (`FileNotFoundError: 'git'`, l'immagine `infra/local/Dockerfile` installa solo
  `curl`) — non riproducibile in un ambiente CI/dev normale con git disponibile;
  verificato indipendentemente che lo stesso identico controllo passa (nessun segreto
  residuo) eseguendo `gitleaks` fuori dal container, vedi sezione 4.

Nessuno di questi 6 è stato indagato oltre né corretto in questa sessione — fuori scope
per EP12-04 e, per i due di market/admin, potenzialmente in conflitto con lavoro
concorrente in corso sullo stesso file.

### Job CI aggiunti

In `.github/workflows/ci.yml`, tre nuovi job:

- **`python-sast`** (bandit, **bloccante**, in `needs` di `ci-success`) — analisi
  statica pura e deterministica del codice corrente, nessuna chiamata di rete il cui
  esito possa cambiare tra due run dello stesso commit: a differenza di
  `e2e-critical-flow` (informativo per flakiness reale di browser/Docker Compose), qui
  non c'è motivo di non bloccare. `bandit -r src -ll` fallisce solo su severità
  medium/high (oggi 0 — i 48 low sono accettati come da tabella sopra).
- **`secret-scan`** (gitleaks via `gitleaks/gitleaks-action@v2`, **bloccante**, in
  `needs` di `ci-success`) — stessa motivazione di determinismo di `python-sast`.
- **`dependency-audit`** (pip-audit + pnpm audit, **informativo**, `continue-on-error:
  true`, **non** in `needs` di `ci-success`) — a differenza dei due sopra, questi tool
  interrogano database di vulnerabilità esterni (PyPA advisory DB, GHSA) che cambiano
  **indipendentemente dal codice**: una CVE appena pubblicata su una dipendenza già
  pinnata e non toccata potrebbe far fallire il job tra due run dello stesso commit,
  bloccando merge non correlati al problema. Girato comunque su ogni push per visibilità
  immediata dei finding; da promuovere a bloccante in futuro solo quando esiste un
  processo di triage/waiver documentato (oggi non esiste).

Verificato solo che lo YAML è sintatticamente valido
(`python -c "import yaml; yaml.safe_load(open('.github/workflows/ci.yml'))"`) e che i
comandi usati in ciascun nuovo step sono gli stessi già eseguiti ed evidenziati sopra in
questa sessione. **Non eseguito su un runner GitHub Actions reale** (nessun accesso in
questa sessione, stesso limite già segnalato da EP12-01).

## Obiettivo e scope

Verificare OWASP (Top 10), autorizzazioni, rate limit, upload e gestione segreti; nessuna
vulnerabilità critica/alta aperta al termine della review, con piano, dati di test,
responsabile ed evidenze.

## Stato attuale nel repo (gap)

- **Nessun tool di security scanning integrato in CI** (`.github/workflows/ci.yml` non ha
  job SAST, dependency audit o secret scanning).
- Punti di forza già presenti da verificare (non da ricostruire):
  - Autorizzazione centralizzata in `backend/src/authorization` (EP02-03) — verificare
    enforcement lato server su tutti gli endpoint sensibili, non solo lato UI.
  - Gestione segreti documentata in `docs/operations/configuration_and_secrets.md`
    (EP01-04) — verificare che sia effettivamente rispettata (nessun segreto in
    repository, `.env`, log).
  - Redazione PII/segreti nei log già implementata:
    `backend/src/observability/redact_logs.py`.
  - Modulo `backend/src/privacy` (EP02-04, eliminazione/esportazione account) —
    verificare che le regole GDPR-like siano coerenti con quanto la review richiede.
- Aree senza riscontro esplicito da verificare in review (non è chiaro dal codice se sono
  già coperte): rate limiting su endpoint pubblici/di autenticazione, validazione upload
  (avatar — vedi volume `avatar storage` in `compose.yaml`), header di sicurezza HTTP
  (CSP, HSTS, ecc.).

## Piano d'azione

1. **Dependency audit automatico**: eseguire e poi integrare in CI
   - `pip-audit` (o `safety`) sulle dipendenze Python (`backend/pyproject.toml`)
   - `pnpm audit` sulle dipendenze JS/TS (monorepo pnpm)
2. **SAST/lint di sicurezza**: eseguire `bandit` sul backend Python per pattern insicuri
   (uso di `eval`, comandi shell, deserializzazione non sicura, ecc.).
3. **Secret scanning**: verificare che nessun segreto sia presente nella history recente
   o nei file tracciati (es. `gitleaks` o strumento equivalente), in linea con la regola
   generale "non inserire segreti nel codice, nei log, nei test, nei commit".
4. **Review manuale mirata OWASP Top 10**, per ciascuna voce applicabile allo stack
   (FastAPI + React + Postgres):
   - Broken access control → verifica sistematica di `backend/src/authorization` contro
     endpoint sensibili (crediti, mercato, ruoli admin/operatore).
   - Injection → verifica che le query passino sempre per SQLAlchemy parametrizzato (no
     SQL raw non parametrizzato).
   - Autenticazione/gestione sessioni → review di `backend/src/auth`.
   - Configurazione errata di sicurezza → review `compose.yaml`, variabili d'ambiente,
     CORS, header HTTP.
   - Upload non validati → review del path di upload avatar (tipo file, dimensione,
     path traversal).
   - Rate limiting → verificare se esiste già (non risultato dalla ricognione iniziale)
     su login/registrazione e su endpoint costosi (es. sync sportiva, generazione
     formazione).
5. **Classificare i finding** per severità (critica/alta/media/bassa) e per ciascuno
   critico/alto: correggere prima della chiusura della card, oppure registrare
   un'accettazione formale del rischio (coerente con "Correggere o accettare
   formalmente ogni scostamento" richiesto dalla card).
6. **Aggiungere i controlli automatici (audit, SAST, secret scan) come job CI**, in modo
   che restino attivi anche dopo la Beta, non solo come esercizio una tantum.

## Tooling proposto

- `pip-audit` (o `safety`) — dependency audit Python.
- `pnpm audit` — dependency audit JS/TS (già disponibile via pnpm, nessuna nuova
  dipendenza da installare).
- `bandit` — SAST Python.
- `gitleaks` (o equivalente) — secret scanning.

## Dati di test

- Ambiente Docker Compose standard per verifiche dinamiche (es. tentativi di accesso non
  autorizzato via API reale, non solo lettura statica del codice).
- Nessun dato di produzione: tutte le verifiche vanno fatte contro dati di test/fixture.

## Criteri di accettazione (dalla card)

- Nessuna vulnerabilità critica/alta aperta.
- Evidenze collegate alla card.

## Test minimi richiesti

- Test del flusso UI con permessi insufficienti (già previsto trasversalmente dalla card
  EP12-01, riusabile qui come evidenza di enforcement).
- Smoke test di configurazione e segreti (nessun segreto esposto in log/risposte API).
- Test di integrazione sui casi limite di autorizzazione (bypass tentato via manipolazione
  diretta delle richieste API, non solo tramite UI).

## Rischi e domande aperte

- Il rate limiting non risulta dalla ricognizione iniziale del repo: va verificato
  puntualmente in fase di implementazione se esiste già a livello di reverse proxy/infra
  (fuori da `backend/src`) prima di assumere che manchi.
- La review manuale OWASP richiede giudizio umano su alcuni finding (es. accettazione
  rischio); questo documento definisce il processo, non sostituisce la decisione del
  responsabile della card.

## D4 — Rivalidazione prima del pilota (27/09/2026)

Perimetro completo su richiesta esplicita: audit dipendenze aggiornato, SAST, secret
scan sulla storia, riverifica dal vivo di CORS/rate-limit/upload/Range-guard, più
revisione della superficie nuova non vista dalla chiusura di agosto (pannello operatore
turni e asta live, aggiunti il 31/08 e il 7/09; storage sessione mobile).

### 1. Dependency audit — Python (`pip-audit`)

Stessi 3 pacchetti di agosto (pip, pytest, starlette), ma starlette ha accumulato **5
nuove CVE** pubblicate dopo la chiusura precedente (oltre a quella già mitigata sul
`Range` header). Verificate una per una contro il codice reale, non solo l'elenco:

- **BadHost / path validation (PYSEC-2026-161, PYSEC-2026-248)**: richiedono che
  l'app usi `request.url.path`/`.hostname`/`.netloc` per controlli di sicurezza.
  Grep mirato su `backend/src`: **nessun uso**, in nessun file. Non applicabile.
- **HTTPEndpoint method-name bypass (PYSEC-2026-2280)**: richiede l'uso della classe
  `HTTPEndpoint` di Starlette. **Non usata**: tutto il routing passa per i decoratori
  FastAPI (`@router.get/post/...`). Non applicabile.
- **StaticFiles SSRF via UNC path (PYSEC-2026-2281)**: **solo Windows**. L'immagine di
  produzione (`infra/local/Dockerfile`) è `python:3.12-slim-bookworm`, Linux. Non
  applicabile al deployment reale (resterebbe teoricamente valido solo se qualcuno
  eseguisse l'API nativamente su Windows, mai il caso qui).
- **Form parsing limits bypass su urlencoded (PYSEC-2026-249, CVSS 7.5)**: l'unica
  potenzialmente rilevante. `max_fields`/`max_part_size` proteggono `multipart/
  form-data` ma vengono ignorati per `application/x-www-form-urlencoded`. Verificato
  che l'app **non usa mai `Form(...)`** (grep su `backend/src`, solo `File(...)`/
  `UploadFile` in 2 endpoint: `POST /me/avatar`, `POST /{league_id}/.../import-csv/
  anteprima`), entrambi dietro autenticazione + permesso (`PROFILE_VIEW`,
  `LEAGUE_ADMIN`) — non l'endpoint pubblico non autenticato ipotizzato
  dall'advisory generica. Impatto pratico ridotto a un utente già autenticato che
  manda un corpo enorme a uno di questi 2 endpoint per consumare CPU/memoria durante
  il parsing. **Finding #21 — corretto (28/09/2026)**, su richiesta esplicita del
  responsabile della card: `BodySizeGuardMiddleware`
  (`backend/src/app/security_middleware.py`) rifiuta con `413` qualunque richiesta il
  cui corpo superi 10 MiB, **prima** che raggiunga `request.form()` — sia sul
  `Content-Length` dichiarato (rifiuto immediato, corpo mai letto) sia mentre il
  corpo arriva in streaming (copre anche un corpo senza `Content-Length`
  dichiarato, es. `Transfer-Encoding: chunked`). Stesso pattern della mitigazione
  Range già in produzione. Verificato con 3 test dedicati
  (`backend/tests/unit/app/test_security_middleware.py`: corpo piccolo passa,
  `Content-Length` dichiarato oltre soglia rifiutato, corpo in streaming oltre
  soglia rifiutato) e dal vivo con `curl`; nessuna regressione sull'upload avatar
  reale (`tests/integration/auth/test_profile.py`, sotto soglia).
- pip/pytest: stessa situazione di agosto, nessun cambiamento (build-time/dev-only).

### 2. Dependency audit — JS/TS (`pnpm audit`)

32 vulnerabilità (8 moderate, 24 high; erano 24 in agosto) — stessa categoria di
allora: quasi tutte transitive sotto `apps/mobile`/Expo (nuova: `@xmldom/xmldom`,
13 finding, usata da `@expo/plist` per il parsing di `Info.plist` **solo in fase di
build**, mai nel bundle spedito) o dev-tooling già noto (Playwright, js-yaml,
image-size). Due dirette meritano nota:

- **vitest 3.2.7 → richiede 4.1.11** (path traversal via `@vitest/mocker`, solo se il
  server UI di Vitest è esposto — mai il caso in CI/produzione): stesso limite di
  agosto, il fix richiede un bump major con rischio di rottura della config test, non
  "a basso rischio". Lasciato aperto, stessa decisione.
- **`decode-uri-component` (nuova, moderata)**: transitiva via `query-string` sotto
  `@react-navigation` (parsing URL per i deep link). Il mobile non ha ancora deep link
  funzionanti (problema #3 della matrice di parità, non affrontato), quindi il
  percorso che userebbe questo parser non è raggiungibile oggi. Non pinnata
  direttamente da noi, nessuna azione.

### 3. SAST — `bandit`

0 medium/high (**invariato** da agosto). I finding Bassi sono saliti da 48 a 81 —
proporzionale alla crescita del codice (stesse due categorie di sempre: `assert` su
invarianti interne dopo query DB, un `try/except/pass` intenzionale e commentato),
nessuna nuova categoria comparsa. Nessuna azione.

### 4. Secret scanning

Stessa procedura di agosto (`gitleaks` sulla storia tracciata, 139 commit). **Nuovo
finding reale**: il valore vero di `API_FOOTBALL_KEY` — quello che il fix di agosto
aveva rimosso dal file corrente — è rimasto **scritto per intero nel documento di
questa stessa review** (`ep12-04_security_review.md`, righe allora 169/178) mentre
descriveva la scoperta, poi redatto a `<redacted>` in una revisione successiva del
documento. La cronologia Git conserva però entrambe le versioni: chiunque cloni il
repository può recuperare il valore reale con `git log -p` o consultando i vecchi
commit (`bef68759`, `c6be3a89`), anche se `HEAD` oggi è pulito su entrambi i file.
**Finding #20** — l'azione che conterebbe è **ruotare la chiave su API-Football**
(invalidare il valore vecchio, generarne uno nuovo), non necessariamente riscrivere
la storia Git (operazione distruttiva, force-push, richiede coordinamento con
chiunque altro lavori sul repository). **Rischio accettato in via definitiva su
decisione esplicita del responsabile della card (28/09/2026)** — non verrà ruotata;
la chiave resta la stessa sia in dev sia nell'ambiente pilota (vedi Blocco E1 in
`registro_requisiti_fase1.md`).

Confermati nuovamente veri anche i 2 falsi positivi già noti (fixture di test in
`test_redaction.py`, valori dichiaratamente finti).

### 5. Superficie nuova non vista da agosto

**Pannello operatore turni** (`backend/src/admin/turni_router.py`, aggiunto 31/08):
ogni singolo endpoint richiede `Permission.GLOBAL_OPERATE` (verificato riga per riga,
nessuna eccezione). Suite dedicata (`tests/integration/admin/test_turni_router.py`,
`tests/integration/authorization/test_admin_panel.py`) verde, incluso il test che
verifica esplicitamente il rifiuto per un utente non operatore.

**Asta live** (`backend/src/market/live_router.py`, aggiunto 07/09): pattern a due
livelli — permesso di lega a livello di router (`MARKET_VIEW` per azioni di membro
come "fai un rilancio", `MARKET_MANAGE` per creare/configurare una sessione,
`require_live_session_operator` per avviare/terminare/aggiudicare forzatamente) più
enforcement fine a livello di servizio (proprietà della squadra, turno di nomina).
Verificato con `tests/integration/market/test_live_auction_*.py`:
`test_operator_actions_forbidden_for_plain_member_but_raise_allowed` conferma 403 per
un membro su un'azione da operatore; `test_swap_actions_forbidden_for_non_winning_team`
conferma che una squadra non può risolvere lo scambio di un'altra. Nessun problema
trovato in nessuna delle due aree.

**Storage sessione mobile** (`apps/mobile/src/session/sessionStorage.ts`,
`expo-secure-store`, C2 di questa stessa chiusura Fase 1): i token veri passano
sempre da Keychain (iOS) / Keystore (Android) via `expo-secure-store` — mai in testo
semplice su disco. L'unico fallback meno sicuro (`localStorage`) è attivo solo su
`Platform.OS === "web"`, cioè solo `expo start --web` per sviluppo: la build reale
(`expo export --platform ios --platform android`) non include mai la piattaforma
web, quindi questo percorso non è mai raggiungibile in un binario distribuito a un
tester. Nessun problema trovato.

### 6. Riverifica dal vivo — nessuna regressione

Contro lo stack Docker reale sul commit attuale:

- CORS: `OPTIONS /auth/me` con `Origin` ostile → `Access-Control-Allow-Origin: *`
  letterale, nessun `Access-Control-Allow-Credentials` — invariato.
- Guardia Range: header malevolo (~2000 range) → `400` prima di raggiungere
  `StaticFiles`; range legittimo corto → passa normalmente (`404`, file inesistente,
  non bloccato) — invariato.
- Rate limit login: 6 tentativi con `X-Forwarded-For` diverso ad ogni richiesta →
  `429` al sesto comunque (il limiter ignora l'header, come da fix di agosto) —
  invariato.
- Header di sicurezza HTTP: ancora assenti, come da rischio accettato #7 — nessun
  cambiamento, nessuna nuova azione.
- Upload avatar e privacy/export: codice invariato dalla chiusura di agosto (nessun
  commit li tocca), suite `test_profile_idor.py`/`test_privacy_idor.py` verde sul
  commit attuale.
- Pannelli demo/operatore: già verificato in dettaglio dal criterio C3 di questa
  stessa chiusura Fase 1 (27/09/2026) — la modalità demo web è esclusa dalla build di
  produzione a livello di bundle, il mobile non ha alcuna modalità demo raggiungibile.
  Non ripetuto qui, vedi `registro_requisiti_fase1.md`, sezione C3.

### Esito D4

**Nessun finding Critico/Alto aperto** (stesso stato di agosto). 2 finding nuovi,
entrambi con decisione esplicita del responsabile della card: #20 (segreto in
cronologia, rotazione rimandata) e #21 (limiti form-data, rischio accettato per la
Beta). Nessuna regressione su alcun controllo precedentemente chiuso.

## Pre-pilota 09/11

Review mirata, non una rivalidazione completa come D4: il responsabile della card ha
chiesto un'analisi a fondo dell'intero progetto alla ricerca di bug e buchi di
sicurezza, senza partire da un trigger specifico (nessun load test o CVE). Copertura:
gestione dei segreti a tempo di avvio (`config/settings`), percorsi di amministrazione
(`admin/service.py`: promozione, revoca, eliminazione, impersonazione), il flusso di
login Google su mobile end-to-end (pagina web di handoff → deep link → app), webhook
di fatturazione, esposizione di `/docs`/`/redoc`, e rate limiting del login. Le aree
già chiuse in D4 (CORS, guardia Range, upload, privacy, pannello operatore turni, asta
live, storage sessione mobile) non sono state ripetute: nessun commit le tocca da
allora.

### 22 — Segreti di default non forzati in produzione (Alta)

`jwt_secret_key` (`config/settings/auth_settings.py`) e `billing_webhook_secret`
(`config/settings/billing_settings.py`) hanno un valore di convenienza per uno
sviluppo locale senza configurazione, visibile a chiunque legga il sorgente su
GitHub. `_require_infra_when_strict` obbligava solo `DATABASE_URL`/`REDIS_URL` a
essere presenti fuori dall'ambiente di test — non impediva di avviare l'API in
staging o produzione lasciando questi due segreti sul default pubblico. Con il
default noto, chiunque può forgiare un JWT valido per qualsiasi `user_id` (algoritmo
e claim sono fissi, `auth/security.py`) e ottenere un accesso completo, operatore
incluso, senza credenziali: bypass totale dell'autenticazione.

**Corretto**: `BaseAppSettings.secrets_must_be_explicit` (vero solo in
`staging`/`production`, mai in `development`/`test`, così un checkout pulito continua
a funzionare senza inventare segreti) più un `model_validator` su `ApiSettings` che
rifiuta l'avvio (`ConfigurationError`) se uno dei due segreti è ancora il valore di
default in quegli ambienti. Test: `tests/unit/config/test_settings_validation.py`
(accetta in `development` col default, rifiuta in `staging`/`production` col
default, accetta ovunque con un valore esplicito).

### 23 — Un operatore poteva impersonare l'account protetto (Alta)

`admin/service.py::impersonate` emetteva un token di accesso per qualunque
`target_user_id` (tranne se stesso), **operatori compresi** — per design
(`EP-operatore-test`), ma senza eccezione per `_is_protected`, il controllo che già
impedisce di retrocedere/eliminare/bloccare l'account in `PROTECTED_OPERATOR_EMAILS`.
Combinato con `promote_operator`, che non ha alcun filtro su chi può promuovere chi
a operatore, qualunque operatore (anche uno promosso di recente) poteva ottenere un
token valido come l'account protetto con una sola chiamata — aggirando del tutto la
protezione pensata per impedire esattamente questo.

**Corretto**: `impersonate()` solleva `ProtectedOperatorError` se il bersaglio è
protetto, indipendentemente da chi chiama (il messaggio dell'errore ora cita anche
"o impersonato"). L'account protetto resta libero di impersonare chiunque altro; solo
l'essere *bersaglio* è bloccato. Test:
`tests/integration/auth/test_blocklist_and_protection.py::test_protected_operator_cannot_be_impersonated_but_can_impersonate`.

### 24 — Confronto non a tempo costante sul webhook di fatturazione (Bassa)

`billing/router.py` confrontava il segreto con `x_webhook_secret !=
settings.billing_webhook_secret`, un canale laterale di temporizzazione teorico. Non
c'è ancora un fornitore di pagamento reale collegato (vedi `billing/webhook_service.py`)
e il webhook non è mai chiamato dal client oggi (`apps/web` chiama solo `GET
/billing/me`, sola lettura), quindi il rischio pratico è basso — corretto comunque
perché a costo quasi zero farlo ora, prima che un fornitore reale sia collegato.

**Corretto**: `hmac.compare_digest`. Il default pubblico di
`BILLING_WEBHOOK_SECRET` è coperto dallo stesso controllo del finding #22.

### 25 — Swagger/ReDoc/OpenAPI pubblici anche in produzione (Bassa-Media)

`/docs`, `/redoc`, `/openapi.json` erano raggiungibili senza autenticazione in ogni
ambiente (configurazione di default di FastAPI, mai sovrascritta). Non è di per sé
una falla, ma regala a chiunque l'intera superficie dell'API — ogni rotta, parametro
e schema, endpoint admin inclusi — utile per la ricognizione prima di altri attacchi.

**Corretto**: `app/main.py` legge `FANTAPPERO_ENV` direttamente dall'ambiente (non
tramite `get_api_settings()`, per non far dipendere la visibilità della
documentazione dalla validazione dell'intera configurazione) e passa
`docs_url=None`/`redoc_url=None`/`openapi_url=None` quando l'ambiente è
`staging`/`production`. Test: `tests/unit/app/test_docs_visibility.py` (200 in
development/test, 404 in staging/produzione per tutti e tre i percorsi).

### 26 — Login: nessun limite per singolo account (Bassa)

Il rate limit sul login (`AuthRateLimiter.check`, 5/min) è applicato solo per
indirizzo IP. Un attacco a dizionario distribuito su molti IP (o anche solo lento)
contro un singolo account non veniva mai rallentato specificamente su
quell'account. Rischio basso oggi (il pilota registra solo via Google), resta aperto
per chi ha già un account con password.

**Corretto**: `AuthRateLimiter.check_login_backoff`/`record_login_failure`/
`record_login_success`, un rallentamento crescente **per account** (chiave email,
non IP) in aggiunta al limite per IP esistente, non in sostituzione — un vero blocco
secco per account sarebbe sfruttabile come denial-of-service mirato (basta conoscere
l'email della vittima e sbagliare la password di proposito). Schema: i primi 5
tentativi falliti restano liberi (nessun rallentamento per chi sbaglia la password
una volta), poi l'attesa richiesta prima del tentativo successivo cresce (30s, 2min,
10min, poi resta fissa a 10min); un accesso riuscito azzera il contatore. La verifica
avviene **prima** di leggere l'utente dal database, con la stessa chiave (email
normalizzata, hash SHA-256) sia che l'account esista sia che non esista, così i tempi
di risposta non rivelano mai se un indirizzo è registrato. Fallisce aperto se Redis
non risponde (stessa scelta del limite per IP esistente: disponibilità sopra un
rate-limiting rigido). Test: `tests/unit/auth/test_rate_limit.py` (contro un Redis
reale: le prime 5 restano libere, la 6ª blocca, l'attesa cresce con ulteriori
fallimenti, un successo azzera tutto).

### 27 — Google ID token grezzo nel deep link del login mobile (Media)

`apps/mobile/app.json` registra solo lo schema custom `fantappero://`, senza Android
App Link / iOS Universal Link con dominio verificato (nessun `intentFilters` con
`autoVerify`, nessun `associatedDomains`). Il flusso di login Google su mobile
funzionava così: la pagina web `/accedi/google-app` apriva il bottone Google in un
vero browser (necessario: un browser in-app blocca la finestra di Google), otteneva
l'ID token e lo appendeva **in chiaro** al link di ritorno
(`fantappero://...?id_token=...`); l'app lo leggeva dal deep link e lo scambiava
*lei stessa* con `/auth/google` per una sessione reale. Su Android, un'altra app
installata sullo stesso telefono e registrata per lo stesso schema custom potrebbe in
teoria intercettare questo link prima dell'app vera, catturare l'ID token di Google e
scambiarlo lei per accedere come la vittima, nella finestra di validità del token
(tipicamente fino a un'ora, riusabile più volte in quella finestra).

**Mitigato, non risolto alla radice**: la correzione completa è migrare a deep link
verificati (Android App Links/iOS Universal Links), che richiede infrastruttura non
disponibile in questa sessione (dominio HTTPS verificato, firma dell'app, hosting di
`assetlinks.json`/`apple-app-site-association`) — resta un'azione aperta, da
pianificare separatamente. Quello che si poteva correggere subito: **togliere
qualunque token utile dal deep link**. La pagina web ora scambia l'ID token con una
sessione reale **subito, lato browser, via HTTPS** (`POST /auth/google/handoff`,
nuovo endpoint che richiama la stessa `AuthService.login_with_google` già validata),
e passa all'app solo un **codice monouso casuale** (`secrets.token_urlsafe(32)`,
256 bit), mai la sessione stessa. L'app lo scambia con `POST
/auth/google/handoff/claim`, che lo consuma atomicamente (`GETDEL` su Redis — due
tentativi quasi simultanei non possono mai avere entrambi successo) e restituisce la
sessione già creata; il codice è salvato hashato (SHA-256, come i refresh token
opachi altrove in questo modulo) con TTL di 90 secondi. Un link intercettato oggi è
quindi utile al più per 90 secondi e una sola volta, invece che fino a un'ora e
riusabile — riduce sostanzialmente la finestra di rischio senza eliminarla del
tutto. Nuovo modulo: `auth/mobile_handoff.py`. Test:
`tests/integration/auth/test_google_mobile_handoff.py` (il codice non è un token
riconoscibile, il claim restituisce la stessa sessione che darebbe l'endpoint
diretto, un codice si può reclamare una sola volta, un codice indovinato/sconosciuto
è rifiutato).

### Esito pre-pilota 09/11

**Nessun finding Critico/Alto aperto**, tutti i 6 nuovi finding chiusi nella stessa
sessione. Il finding #27 resta parzialmente aperto nella sua causa di fondo (deep
link non verificato): mitigato in modo sostanziale, non eliminato — la migrazione a
App Links/Universal Links va pianificata come lavoro a sé, con accesso al dominio e
alla firma delle app. Nessuna regressione sui controlli precedentemente chiusi.

## Analisi 10/11

Richiesta analoga alla precedente (bug e buchi di sicurezza su tutto il progetto),
condotta in 4 verifiche parallele mirate ad aree non ancora coperte: auth/admin,
billing/leghe/mercato/formazioni/voti, app web, app mobile e config/infra. Le aree
già chiuse in D4 e nella review pre-pilota 09/11 non sono state ripetute. 9 finding
nuovi; 5 corretti in questa stessa sessione (#28-#32), 4 rimandati per bassa severità
o perché richiedono una decisione/un intervento più ampio (#33-#36).

### 28 — Bloccare un account non revocava i token già emessi (Media)

`auth/dependencies.py::get_current_user` verificava solo `deleted_at`, mai la lista
nera: `admin/service.py::add_blocked` aggiunge l'email alla blocklist ma non tocca
le sessioni/access token già in circolazione. Un operatore che blocca un account
abusivo o compromesso si aspetta un effetto immediato, non "entro
`jwt_access_token_expire_minutes`" (720 minuti di default).

**Fix**: `get_current_user` ora controlla anche `BlockList.is_blocked(user.email)`
a ogni richiesta autenticata, non solo a login/refresh. Test:
`test_manual_blocklist_entry_stops_an_already_issued_access_token`
(`tests/integration/auth/test_blocklist_and_protection.py`) — emette un access
token, lo usa con successo, blocca l'account, verifica che lo stesso token dia
403 `account_blocked` sulla richiesta successiva.

### 29 — Token di impersonazione non a vita breve e non revocabile (Media)

Il docstring di `admin/service.py::impersonate` dichiarava un token "short-lived,
access-only", ma usava la stessa scadenza di una sessione normale
(`jwt_access_token_expire_minutes`, 12h di default) ed era stateless: nessun modo
di chiuderlo prima della scadenza naturale in caso di dubbio sull'uso che se ne sta
facendo.

**Fix**: nuova variabile `IMPERSONATION_TOKEN_EXPIRE_MINUTES` (default 30 minuti,
`config/settings/auth_settings.py`), distinta da quella delle sessioni normali.
Il token porta ora i claim `imp`/`jti`; `auth/impersonation.py` (nuovo modulo)
registra il `jti` su Redis con lo stesso TTL del token e lo rende revocabile.
`get_current_user` rifiuta un token di impersonazione il cui `jti` non risulta più
attivo. Nuovo endpoint `POST /admin/users/{id}/impersonate/revoke` (kill switch:
chiude tutte le impersonazioni attive su un utente, prima della scadenza naturale).
Se Redis non è raggiungibile il controllo degrada in modo aperto (si logga un
warning, non si blocca l'intera piattaforma), stesso comportamento del rate
limiter esistente. Test: `test_impersonation_token_is_short_lived_and_revocable_on_demand`.

### 30 — Race condition nel rallentamento del login per-account (Media)

`auth/rate_limit.py::check_login_backoff` leggeva il contatore e
`record_login_failure` lo incrementava solo dopo la verifica della password
(Argon2, non istantanea) — due passaggi Redis separati, non atomici insieme. Un
attacco a raffica sullo stesso account da IP diversi (per non toccare il limite
per-IP) poteva vedere più richieste leggere lo stesso contatore basso prima che
una qualsiasi registrasse il fallimento, bypassando per quel burst la mitigazione
introdotta apposta per questo scenario (finding #26).

**Fix**: `check_login_backoff` ora fa un solo giro di Redis, con uno script Lua
che legge il contatore e — solo se il tentativo è ammesso — lo incrementa
atomicamente nello stesso passaggio: dato che Redis esegue lo script
single-threaded, un burst concorrente viene serializzato invece di leggere tutto
lo stesso stato stantio. `record_login_failure` non serve più (la prenotazione
avviene già al check) ed è stata rimossa; `record_login_success` resta per
cancellare il contatore dopo un login riuscito. Test:
`test_login_backoff_does_not_double_count_concurrent_attempts` (20 thread
concorrenti sullo stesso account: esattamente i tentativi gratuiti passano,
tutti gli altri nello stesso istante vengono bloccati) più la riscrittura dei
test esistenti sulla progressione dell'attesa (`tests/unit/auth/test_rate_limit.py`).

### 31 — Token di sessione web in `localStorage` in chiaro (Media, non ancora corretto)

`apps/web/src/auth/sessionStorage.ts` salva access e refresh token in
`localStorage`, non in memoria né in storage protetto: una XSS futura (anche in
una dipendenza di terze parti) potrebbe leggere `localStorage` e rubare la
sessione per intero, persistente tra riavvii del browser. Nessun vettore XSS
concreto trovato in `apps/web/src` in questa sessione (niente
`dangerouslySetInnerHTML`/`innerHTML`), quindi è un gap difensivo, non uno
sfruttabile oggi.

**Non corretto in questa sessione**: `loadStoredSession()` viene letto
direttamente in 129 punti del codice web fuori da `AuthContext`/
`sessionStorage.ts` — spostare l'access token in sola memoria richiede
ristrutturare quella catena di chiamate, rischio di regressione non proporzionato
per chiudere un gap solo difensivo. L'alternativa "pulita" (refresh token in
cookie `HttpOnly`) riaprirebbe la scelta `allow_credentials=False` del finding #6
(già chiuso, motivata). Merita un passaggio dedicato, non un intervento rapido.

### 32 — Il servizio web su Railway (dev e pilota) esponeva il dev server Vite grezzo (Media)

Lo start command configurato su Railway esegue `vite` (il "dev" script di
`apps/web/package.json`), non una build di produzione: il sorgente TypeScript non
minificato — incluso il valore risolto di `import.meta.env`, cioè
`VITE_API_BASE_URL`/`VITE_GOOGLE_CLIENT_ID` — era leggibile da chiunque visitasse
il sito (`curl https://dev.fantappero.it/src/main.tsx` restituiva il sorgente).
Il WebSocket HMR restava aperto, e il dev server di Vite ha una storia ricorrente
di CVE "lettura file arbitraria" (una già corretta in questo stesso progetto, vedi
D4).

**Fix**: aggiunto `preview` a `apps/web/vite.config.ts` (porta da `$PORT`, host,
stesso `allowedHosts` del dev server) e script `"start": "vite preview"` in
`apps/web/package.json`. Verificato manualmente: `pnpm build && PORT=4321 pnpm
start` serve la build compilata (non il sorgente), rispetta `allowedHosts`
(403 su host sconosciuti), e il fallback SPA funziona per le rotte client-side.
**Resta da fare manualmente su Railway** (fuori dal repo): cambiare lo start
command dei servizi web dev e pilota da `pnpm --filter @fantappero/web dev` a
`pnpm --filter @fantappero/web build && pnpm --filter @fantappero/web start` (o
equivalente) — finché non viene fatto, Railway continua a eseguire il dev server
nonostante il codice sia pronto.

### 33 — `/auth/refresh` e `/auth/google/handoff/claim` senza rate limit dedicato (Bassa)

Difesa in profondità mancante rispetto a login/register. Impatto pratico basso:
entrambi richiedono possedere un token opaco a 256 bit, non indovinabile. Non
corretto in questa sessione.

### 34 — Webhook di fatturazione: `user_id` non legato a un cliente verificato (Bassa)

`billing/webhook_service.py::process_payment_event` accetta `user_id` dal body
della richiesta e attiva il PRO per quell'utente — non sfruttabile oggi (serve
comunque `BILLING_WEBHOOK_SECRET`, nessun provider di pagamento reale integrato),
ma quando si collegherà un vero payment provider il legame utente↔pagamento
dovrebbe passare per un identificativo cliente verificato dal provider stesso, non
restare un campo libero nel payload. Da sistemare in quel momento, non prima.

### 35 — Il mercato si riapre dopo 7 giorni di turno bloccato senza avvisare l'operatore (Bassa)

`market/round_freeze.py` (`STUCK_ROUND_GRACE`) è una valvola di sicurezza
intenzionale contro un turno mai omologato per sempre, ma scatta in silenzio: vale
la pena un log/alert quando succede, così non passa inosservato. Non corretto in
questa sessione.

### 36 — I container Docker girano come root (Bassa)

`infra/local/Dockerfile` e `Dockerfile.web` non hanno una direttiva `USER`:
hardening standard (riduce il danno in caso di RCE nel processo applicativo), non
legato a una vulnerabilità sfruttabile oggi. Non corretto in questa sessione.

### Esito analisi 10/11

**Nessun finding Critico/Alto.** 5 dei 9 nuovi finding chiusi (#28-#32); #31
(storage token web) rimandato di proposito a un passaggio dedicato per via del
suo raggio d'azione; #33-#36 rimandati per bassa severità. Nessuna regressione
sui controlli precedentemente chiusi (suite auth/admin/web rieseguita per
intero).
