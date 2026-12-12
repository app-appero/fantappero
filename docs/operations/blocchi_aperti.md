# Blocchi e problemi aperti del pilota

Stato al 10/12/2026. Un solo elenco dei problemi ancora aperti, con la priorità. Serve per il
punto 16 della chiusura della Fase 1, «non restano blocker critici aperti»
([`stato_chiusura_fase1.md`](./stato_chiusura_fase1.md)).

**Come si legge**
- **Priorità** come in [`pilot_support_process.md`](./pilot_support_process.md):
  - **P0:** servizio indisponibile per tutte le leghe, dati o segreti esposti, perdita ampia di dati;
  - **P1:** punteggio o mercato sbagliato in una lega, oppure una funzione importante bloccata;
  - **P2:** servizio più lento o dati sportivi in ritardo, ma c'è un modo per andare avanti e nessun risultato sbagliato definitivo;
  - **P3:** domanda, difetto di aspetto, richiesta non bloccante.
- La priorità di ogni riga è una **proposta** del 10/12/2026, da confermare con Rosario. Per i
  finding di sicurezza è scritta anche la gravità della revisione.
- **KI-N** = riga N del file [`docs/qa/known_issues.md`](../qa/known_issues.md) al 10/12/2026 (stessa numerazione di `copertura_test.md`).
- **Owner:** chi deve fare il prossimo passo, se un documento lo dice. Tutti i ruoli del pilota,
  tranne gli admin delle leghe, sono di Rosario (`beta_pilot_gate.md`, sezione 1). «Da assegnare» vuol dire che nessun documento lo dice.
- Gli altri lavori e le decisioni che mancano per chiudere la Fase 1 (restore del backup, allarmi,
  soglie KPI, E2E, elenco delle leghe pilota) non sono difetti: sono in `stato_chiusura_fase1.md`.
- Quando un problema si chiude, si toglie la riga da qui e si scrive l'esito nel documento di origine.

## 1. Bloccanti (P0)

| Id | Problema | Priorità | Fonte | Data | Owner | Prossimo passo |
| --- | --- | --- | --- | --- | --- | --- |
| B-01 | Railway spegne tutti i servizi di dev e di pilota (deploy `REMOVED`). Tre fermi fra il 9/12 mattina e il 10/12 mattina. Causa non trovata | P0 | [`registro_incidenti.md`](./registro_incidenti.md) INC-002, INC-003, INC-004; `coordinamento_sessione.md`, sezione 13 | 9-10/12/2026 | Rosario (platform owner) | Decidere chi cerca la causa e come, per esempio con una richiesta al supporto Railway (`stato_chiusura_fase1.md`, decisioni di Rosario, punto 3). Intanto: controllare lo stato dei servizi prima di ogni passo su `pilota` e scrivere ogni nuovo fermo in `registro_incidenti.md` |

Rischio collegato: senza un pagamento Railway si spegne tutto, senza avviso (INC-001, 8/12). Il
diario chiedeva di controllare in Railway metodo di pagamento e scadenze: se è stato fatto è da verificare.

## 2. Altri problemi aperti

### P1

| Id | Problema | Priorità | Fonte | Data | Owner | Prossimo passo |
| --- | --- | --- | --- | --- | --- | --- |
| A-01 | Alavés–Espanyol 2-2: nella cronologia manca il gol del 90+4' di Toni Martínez. Da verificare se manca anche il suo +3 nel punteggio fantasy: se manca, è un punteggio sbagliato | P1 se confermato (oggi da verificare) | KI-296; `docs/data/sportapi7_valutazione.md` | 10/12/2026 | Sessione di coordinamento (corsa Verifica) | Leggere la sezione «Toni Martínez» del rapporto della Verifica della notte 10→11/12 (`coordinamento_sessione.md`, voce del 10/12 ~12:23 UTC) |

### P2

| Id | Problema | Priorità | Fonte | Data | Owner | Prossimo passo |
| --- | --- | --- | --- | --- | --- | --- |
| A-02 | Finding di sicurezza #31: i token di accesso del sito sono salvati in `localStorage` in chiaro. Nessun attacco concreto trovato, ma una falla futura nel sito potrebbe leggerli | P2 (revisione: Media) | `beta_readiness/ep12-04_security_review.md:81` | 10/11/2026 | Rosario (security owner) | Un intervento dedicato, come dice la revisione; poi rifare la revisione di sicurezza sul commit candidato (`stato_chiusura_fase1.md`, punto 10) |
| A-03 | Finding #32: corretto nel codice, ma su Railway il sito di dev e di pilota doveva passare dal server di sviluppo alla versione di produzione (comando di avvio). Nessun documento dice che è stato fatto | P2 (revisione: Media), da verificare | `ep12-04_security_review.md:82` | 10/11/2026 | Rosario (platform owner) | Controllare su Railway il comando di avvio del servizio web di pilota e di dev |
| A-04 | OQ-05: con la doppia ammonizione (giallo e poi rosso) vale solo il −1 dell'espulsione o anche il −0,5 dell'ammonizione? La regola non è decisa | P2 | `docs/data/api_football_open_questions.md:83-93` | esito EP00-03 (data non scritta) | Rosario (decisione) | Decidere la regola, oppure spostarla per iscritto (`stato_chiusura_fase1.md`, punto 8) |
| A-05 | OQ-06: le correzioni del fornitore dopo la fine della partita non sono mai state provate su una partita vera (la chiave degli eventi e il «non contare due volte» sì) | P2 | `api_football_open_questions.md:95-105` | esito EP00-03 (data non scritta) | Da assegnare | Provarle su una partita corretta dopo il fischio finale, oppure spostarle per iscritto. Collegati i casi del 10/12 su gol e VAR (KI-296, KI-297) |
| A-06 | Lentezze del mercato: «Scegli il sostituto» compare dopo 9-15 s; Buste e Svincolati 6-9 s; `PUT …/regolamento` 5,5 s; `/auth/logout` risponde 422 senza refresh token. Il listone a 1,6-2,6 s è accettato da Rosario per la 1.6 | P2 | KI-275 | 7/12/2026 | Da assegnare | Rifare le prove di carico sul commit candidato (`stato_chiusura_fase1.md`, punto 10) |
| A-23 | Rivalidazione N1: un'immagine avatar costruita apposta (pochi byte) faceva riservare al server ~1 GB di RAM o lavorare la CPU per decine di secondi (Pillow 12.3.0). **Corretto su main, da pubblicare su pilota**: Pillow 13.0.0 e rifiuto dei PNG con troppi pixel dichiarati prima di aprirli | P2 (revisione: Media) | [`beta_readiness/rivalidazione_perf_sicurezza_2026-12-10.md`](./beta_readiness/rivalidazione_perf_sicurezza_2026-12-10.md), «Problemi nuovi» N1 | 10/12/2026 | Rosario (security owner) | Pubblicare su pilota il backend con la correzione; poi chiudere la riga |

### P3

| Id | Problema | Priorità | Fonte | Data | Owner | Prossimo passo |
| --- | --- | --- | --- | --- | --- | --- |
| A-07 | OQ-14: previsioni e classifiche del fornitore come segnale per l'IA. Dati verificati, ma nessun codice li usa e non è deciso quali campi mostrare | P3 | `api_football_open_questions.md:192-202` | 25/09/2026 | Rosario (decisione) | Decidere i campi, oppure spostarla alla Fase 2 per iscritto |
| A-08 | Finding #33: `/auth/refresh` e `/auth/google/handoff/claim` senza un limite di richieste dedicato | P3 (revisione: Bassa) | `ep12-04_security_review.md:83` | 10/11/2026 | Rosario (security owner) | Correggere, oppure metterlo nella lista della Fase 2 (`stato_chiusura_fase1.md`, punto 18) |
| A-09 | Finding #34: il webhook di fatturazione accetta un `user_id` libero (nessun fornitore di pagamenti collegato) | P3 (revisione: Bassa) | `ep12-04_security_review.md:84` | 10/11/2026 | Rosario (security owner) | Sistemarlo quando si collega un vero fornitore di pagamenti, come dice la revisione |
| A-10 | Finding #35: il mercato si riapre da solo dopo 7 giorni di turno bloccato, senza avvisare l'operatore | P3 (revisione: Bassa) | `ep12-04_security_review.md:85` | 10/11/2026 | Rosario (security owner) | Aggiungere un registro o un avviso, oppure metterlo nella lista della Fase 2 |
| A-11 | Finding #36: i container Docker girano come utente root | P3 (revisione: Bassa) | `ep12-04_security_review.md:86` | 10/11/2026 | Rosario (security owner) | Aggiungere un utente non root nei Dockerfile, oppure metterlo nella lista della Fase 2 |
| A-12 | Codici di errore 400 invece di 403/404 per azioni vietate sugli scambi (solo stile, nessuna fuga di dati) | P3 | KI-11; `copertura_test.md` voce 2.10 | 13/11/2026 | Da assegnare | Correggere, oppure accettarlo per iscritto |
| A-13 | Test che fallivano già prima delle corse: server (KI-13, KI-29) e sito (5 test, KI-49). Due test citati non esistono più (`test_named_invites`, `test_a_league_without_rosters_generates_no_turns`) | P3 | KI-13, KI-29, KI-49 | 13-17/11/2026 | Da assegnare | Da verificare se falliscono ancora: se sì riallinearli, se no chiudere le righe |
| A-14 | Il ruolo forzato dall'admin di lega vale in formazione, ma rosa, composizione e mercato mostrano ancora il ruolo ufficiale (limite noto) | P3 | KI-66; `copertura_test.md` (area 3) | 19/11/2026 | Rosario (decisione) | Decidere se correggerlo o tenerlo come limite noto |
| A-15 | Il controllo dei ruoli all'assegnazione e il cambio di ruolo del listone non usavano gli stessi ruoli della valutazione della rosa. Oggi il codice dice «Stessi ruoli della valutazione della rosa» (`backend/src/fantasy_teams/composition_service.py:884`) | P3, forse già risolto | KI-81 | 19/11/2026 | Da assegnare | Verificare se è risolto; se sì, chiudere il resto della riga |
| A-16 | Un calciatore che perde il ruolo nel listone, se era già titolare o fra i primi 10 in una formazione salvata, va sostituito a mano (al salvataggio un messaggio dice chi) | P3 | KI-90 | 20/11/2026 | Da assegnare | Decidere se basta il messaggio |
| A-17 | Un trasferimento vecchio, salvato la prima volta, apre una squadra nella stagione in corso nel club di arrivo (la richiude la rosa di quel club) | P3 | KI-109 | 21/11/2026 | Da assegnare | Verificare se succede ancora |
| A-18 | Nell'app aperta nel browser, dopo il cambio tema il Profilo torna in cima | P3 | KI-166; `copertura_test.md` voce 10.10 | 24/11/2026 | Da assegnare | Riprovare: la riga diceva «da riprovare con l'APK 1.4» |
| A-19 | In Formazione un giocatore senza voto (S.V.) e squalificato, a partita finita, ha ancora l'alone rosso; nello Scontro diretto gli S.V. non hanno alone | P3 | KI-237, punto (2); `release_pilota_regole.md:81` | 30/11/2026 | Rosario (decisione) | Decidere se in Formazione l'alone deve sparire per chi ha già giocato |
| A-20 | Resti dall'emulatore del 7/12: voce 3.18 (in PARI una partita del 6/12 ha l'etichetta «formula nuova» senza un ricalcolo fatto da noi), interruttore del tema scuro poco visibile (suggerimento), la pagina torna in cima dopo «Rimuovi» | P3 | KI-278 | 7/12/2026 | Da assegnare | Controllare 3.18 in Operatore › Turni; decidere sugli altri due |
| A-21 | Foto profilo mancante su dev (errore 404), dalla Verifica del 10/12 | P3 | KI-294 | 10/12/2026 | Da assegnare | Da verificare |
| A-22 | Voce 1.14 della copertura: modifica del nickname in parallelo e token push non cancellati quando si elimina l'account. Visto solo leggendo il codice, nessuna riga in `known_issues.md` | P3, da verificare (tocca la privacy) | `copertura_test.md` voce 1.14 | 12-18/11/2026 | Da assegnare | Verificare nel codice; se è vero, correggere e scrivere la riga in `known_issues.md` |
| A-24 | Rivalidazione N2: `POST /profile/me/avatar` faceva il lavoro pesante dentro il ciclo degli eventi (bloccava le altre richieste di quel processo) e non aveva un limite di frequenza. **Corretto su main, da pubblicare su pilota**: lavoro spostato fuori dal ciclo degli eventi, 10 caricamenti al minuto per utente (`AUTH_RATE_LIMIT_AVATAR_UPLOAD_PER_MINUTE`) | P3 (revisione: Bassa) | [`beta_readiness/rivalidazione_perf_sicurezza_2026-12-10.md`](./beta_readiness/rivalidazione_perf_sicurezza_2026-12-10.md), «Problemi nuovi» N2 | 10/12/2026 | Rosario (security owner) | Pubblicare su pilota il backend con la correzione; poi chiudere la riga |
| A-25 | Rivalidazione N3: un token con l'intestazione annidata migliaia di volte dava errore 500 (invece di 401) su `/auth/me`, login Google e richiesta tester (PyJWT 2.13.0). **Corretto su main, da pubblicare su pilota**: PyJWT 2.14.0 e l'errore intercettato dove si leggono i token | P3 (revisione: Bassa) | [`beta_readiness/rivalidazione_perf_sicurezza_2026-12-10.md`](./beta_readiness/rivalidazione_perf_sicurezza_2026-12-10.md), «Problemi nuovi» N3 | 10/12/2026 | Rosario (security owner) | Pubblicato su pilota il 10/12 (`04a7b815`). L'11/12 su `main` PyJWT 2.15.0 (pip-audit pulito), su pilota dopo il «via»; poi chiudere la riga |

## 3. Righe da chiudere in known_issues.md

Queste righe risultano ancora aperte, ma una riga successiva, il registro dei rilasci o il codice
mostrano che sono già risolte, decise o superate. Si chiudono in `known_issues.md` (non toccate qui).

| Riga | Stato scritto | Prova che è chiusa |
| --- | --- | --- |
| KI-16, KI-17, KI-18, KI-19, KI-22 | In correzione (14/11) | KI-26 «CORRETTI il 14/11» le nomina tutte: più sessioni a buste insieme e finestra già passata; errore 500 su importi oltre 2^31; rotte /asta/ con le sessioni live; svincolo con l'id del calciatore; notifica di spareggio e link «Scambio da approvare» |
| KI-20 | In correzione (14/11) | KI-26: «lotto live scaduto non chiuso» corretto il 14/11. La seconda parte («a mercato chiuso un GET può vendere») KI-26 non la nomina; KI-53 (18/11) dice «timer del lotto live in pausa a mercato chiuso»: da verificare che copra questo caso |
| KI-21 | Da decidere | Seconda parte: KI-27, «Voluto» (14/11). Prima parte: corretta nella `pilota-1.4` del 24/11, «limite delle proposte anche con approvazione dell'admin (KI-21)» (`release_pilota_regole.md:80`) |
| KI-23 | Da decidere | Corretta nella `pilota-1.4` del 24/11, «rimborso di chi esce negli svincolati con l'importo nella notifica (KI-23)» (`release_pilota_regole.md:80`) |
| KI-24 | Da decidere | Nel codice di oggi «Scambi conclusi» conta solo gli scambi accettati o eseguiti (sito `apps/web/src/pages/MarketPage.tsx:706-710`, app `apps/mobile/src/screens/MarketScreen.tsx:170-173`); chi approva ha un contatore a parte, «Da approvare» (sito `MarketPage.tsx:1346-1351`, app `MarketScreen.tsx:508`). Data del cambio non nota: la storia git locale parte dal 5/12 |
| KI-25 | Da decidere | KI-28 (14/11): «Aggiunte notifiche di nuovo partecipante, lega attivata e turno aperto», Corretto |
| KI-45 | Aperto («DA DECIDERE») | KI-50 «DECISI il 17/11», Voluto: la proposta decaduta si mostra come «Non più valida»; l'operatore che chiama fuori turno usa il turno di chi era di turno |
| KI-47 | Aperto («DA DECIDERE») | KI-50 (17/11), Voluto: escludere una partita sotto la soglia minima è rifiutato e le partite escluse si rimettono con «Rimetti nel turno»; «Turno aperto» arriva un giorno prima del blocco reale. Nel codice la finestra della notifica è di 1 giorno (`backend/src/notifications/league_events.py:22`) |
| KI-64 | «Resta APERTO»: capofila a rosa piena che rifiuta lo scambio | KI-68 (19/11): se il capofila rinuncia allo scambio il lotto va all'offerta successiva, «Fatto il 19/11, con test» |
| KI-88 | «APERTO a parte»: colore «attenzione» sotto 4,5:1 nel tema chiaro | KI-98 (20/11), Risolto: ambra scuro `#8a5a00`, almeno 4,5:1 |
| KI-177 | «V/N/P … da decidere per la 1.5» | Fatto nella 1.5: KI-220 (29/11) e registro `pilota-1.5` del 01/12, «V · N · P» (`release_pilota_regole.md:81`) |
| KI-200 | DA FARE, «da decidere con Rosario» | KI-207 (28/11): «Fatto: tasti «Esegui» nel pannello operatore (1.5)» |
| KI-259 | «APERTO, gravità alta»: formazioni probabili non salvate dal 3/12 | Superata: stima di riserva dall'ultima partita (KI-260, 6/12); nuova fonte SportAPI7 (KI-261, 6/12), arrivata su pilota con la 1.6 del 9/12 (`release_pilota_regole.md:82`); FotMob spento (KI-295 e commit `13475c7f`, 10/12). Il 10/12 la quota di SportAPI7 è finita ed è tornata in mattinata (`registro_incidenti.md`, INC-005) |
| KI-263 | «da decidere con Rosario se allinearli» | KI-270 (7/12): i due messaggi ora dicono «giornata N (turno europeo M)», con il sì di Rosario |
| KI-278 (solo la voce 10.14) | Aperto dall'emulatore (7/12) | KI-287 (8/12): corretto e verificato con l'APK 1.6.5. Il resto della riga è in A-20 |
| KI-294 (solo la parte «Ancora aperti») | Ancora aperti (10/12) | Cronologia di Alavés–Espanyol e Barcellona–Celta: KI-296 e KI-297 (10/12), su pilota con `c95d6075` e `3bd64ffb` (`release_pilota_regole.md:83`). «QA Agente 6» con 0 titolari: KI-299, su pilota con `418e9042`. D1 ancora visibile nel turno 13 di PARI: atteso, la correzione non tocca i turni già calcolati (KI-294). Restano aperti A-01 e A-21 |
