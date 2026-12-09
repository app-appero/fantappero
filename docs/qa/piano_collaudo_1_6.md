# Piano di collaudo finale della 1.6 (approvato da Rosario il 7/12/2026)

Chiusura della 1.6: **mercoledì 9/12** (slittata da lunedì 7/martedì 8). Il tag `pilota-1.6` lo crea Rosario. Su `pilota` si pubblica solo con il suo «via» esplicito, mai durante partite dal vivo.

## Regole

- Un solo gruppo di prove alla volta con gli stessi account `qa-01..09` (mai in parallelo): prima la corsa A, poi Mercato, poi la sessione di collaudo app, poi B/C/D di notte come da orari.
- Push su `main` (= dev, deploy automatico, spegne dev per circa un minuto) solo a test passati e **non mentre una corsa o un collaudo è in esecuzione**.
- Dopo la pubblicazione su `pilota`: resta **una sola corsa leggera** (Verifica regressioni 04:13); A, B, C, D (e probabilmente il Riepilogo) si spengono. Le corse notturne scadono comunque il 12/12.

## Ordine

| Passo | Cosa | Chi | Quando |
|---|---|---|---|
| 1 | Corsa Gruppo A (aree 1–2) per intero | trigger `trig_015EvhCdxtuocgK5pqsKtZqs` | 7/12 mattina |
| 2 | Corsa Mercato (aree 4–5) per intero | trigger `trig_01Wf7td9KYaeNdr8gJCN6cNp` | dopo A |
| 3 | Collaudo app nel browser a misura di telefono (area 10, 12 parte web, 13) | nuova sessione cloud (prompt sotto) | dopo Mercato |
| 4 | Gruppo B (aree 3, 6) e Valore uguale fra scheda e listone | notte 7→8 (00:43) | automatico |
| 5 | Gruppo C (7, 8), D, Verifica | notti 8→9 | automatico |
| 6 | App Android sull'emulatore (voci EMU, flussi Maestro 01–08) | sessione PC «rosario-hidden-emerson» (al posto di «rosario-quirky-marble», eliminata), **solo con «ok build» scritto da Rosario nella sua chat**: costruisce l'APK dev da `main` senza commit né push (versione 1.6.2/9 invariata), poi voci EMU di `copertura_test.md` e flussi Maestro 01–08 dalle 14:30 alle 23:30 ora di Roma (mai in parallelo con le corse cloud). Le attività Windows `\FantAppero\` vanno spente. Il rapporto è l'ultimo messaggio della sua chat | dopo «ok build» |
| 7 | Telefono vero: push, accesso Google, tastiera (~15 minuti) | Rosario | dopo l'APK |
| 8 | Turno vero: testi «Giornata N (turno europeo M)» nelle notifiche; richieste e snapshot SportAPI7 dei log del worker dev | sessione di coordinamento | con le partite di domenica/lunedì |
| 9 | Pubblicazione su `pilota` (54 commit di `main`, una migrazione additiva `d5f7b9c1e264`) | coordinamento, con «via» di Rosario | mercoledì 9/12 |

## Prompt della sessione di collaudo app

> Sei il tester dell'app mobile di FantApperò nel browser a misura di telefono. Lavori SOLO su dev (https://dev.fantappero.it, API https://fantappero-api-dev.up.railway.app). Non toccare mai `pilota`. Rispondi sempre in italiano, in modo breve.
>
> **Efficienza:** usa la skill `token-efficiency` del repository (`.claude/skills/token-efficiency`): leggi solo le righe che servono, niente riletture, nessun giro di verifica inutile, output di log e terminale ridotti all'essenziale.
>
> **Preparazione:** se il repository `app-appero/fantappero` non è nel tuo ambiente, aggiungilo con `add_repo` (sola lettura basta) e clonalo; usa il ramo `main`. Leggi `docs/qa/known_issues.md` (problemi già noti, non ripeterli), la sezione 10 di `docs/qa/agent_team_playbook.md` (come esportare l'app web, Playwright con `devices['Pixel 7']`, login con email e password) e in `docs/qa/copertura_test.md` solo le righe delle aree 10 e 13 con la colonna **MobB** = `DA FARE` o `DA RIVERIFICARE`, più la 12 per la parte che si vede nel browser.
>
> **Account:** `qa-01..08@test.fantappero.it` (password nel manuale), `qa-09@test.fantappero.it` solo per le voci [OPER]. Le leghe `QA-PREP-PARI` e `QA-PREP-DISPARI` si usano ma non si eliminano né se ne cambiano le regole. Eventuali leghe tue si chiamano `QA-MOB-20261207-<lettera>`; a fine prova eliminale se si può, altrimenti scrivilo. Una richiesta alla volta per account, pausa su 429, nessun segreto nei rapporti. NON accendere la modalità test e non toccare le impostazioni globali. Niente azioni che consumano quota del fornitore dati (aggiornamenti listone, «Esegui tutti» di Job e Turni): solo aprire e annullare.
>
> **Cosa provare** (schermo a 411 e a 360 dp, tema chiaro e scuro dove la voce lo chiede): le voci 10.1–10.4, 10.8–10.14 e 13.1–13.12 che MobB può verificare; per ogni voce: codice, esito (OK / difetto con titolo / NV con il motivo). Per ogni difetto: passi, atteso/ottenuto, richiesta e risposta HTTP senza segreti, gravità. Non verificabile qui (scrivilo): push vere, accesso Google nativo, galleria, aspetto dei soli componenti nativi → «da verificare su telefono». Le differenze dovute solo al browser non sono difetti.
>
> **Limiti:** nessun commit, nessun push, nessun ramo nuovo, nessuna funzione nuova. Se trovi un difetto riproducibile nel codice, descrivi causa probabile e correzione minima con file e righe nel rapporto: la correzione la fa la sessione di coordinamento.
>
> **Rapporto finale (ultimo messaggio):** riepilogo in 5 righe in cima (cosa è stato provato, problemi nuovi per gravità, già noti ancora presenti, non verificabile, cosa serve), poi una riga per voce di copertura. Dopo il rapporto non scrivere altro.

## Aggiornamento sera del 7/12 (Rosario: sì a entrambi)

- **APK finale unico: domani sera (8/12)**, a corse e prove di giornata finite, da `main` con versione **1.6.3 (versionCode 10)** (la coordinazione sale la versione in `app.json` e nella riga fissata da `apps/mobile/src/layout/partiteSpostate.test.ts`, test verdi, push, poi Rosario scrive «ok build» nella chat di «rosario-hidden-emerson»). Poi ultimo giro emulatore (mercato compreso, se il turno 13 è calcolato) e telefono vero.
- **Telefono vero oggi** (Rosario, ~15 minuti) con l'APK già pronto `C:\Users\trott\fantappero-qa\apk\fantappero-dev-1.6.2-318a55b5.apk`: installazione; accesso con email (qa-09, operatore); push con «Operatore › Notifiche › Invia a me come prova» (notifica anche con l'app chiusa; il tocco apre la schermata giusta); tastiera in «Segnala un problema» (il campo «Cosa è successo?» resta sopra la tastiera) e nella schermata di accesso; accesso con Google. Esito per ogni punto: OK o non va (con schermata).
- Il Gruppo B parte alle **23:43 UTC** (00:43 ora di Roma).
