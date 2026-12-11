# Decisioni per chiudere la Fase 1 (da prendere una alla volta)

Preparata il 10/12/2026 su richiesta di Rosario, dal giro dei 18 punti finali (`stato_chiusura_fase1.md`).
Ogni decisione ha: cosa decidere, la mia proposta, cosa cambia. Quando Rosario risponde, scrivo qui la data e la risposta.

| n. | Decisione | Stato |
|---|---|---|
| 0 | Su pilota solo correzioni di errori fino alla decisione finale | **Decisa il 10/12: sì** (`release_pilota_regole.md`, in alto). Versione ufficiale: `pilota-1.6`; le correzioni del solo server non prendono un tag nuovo (decisione del 10/12) |
| 1 | Data di inizio del pilota e leghe che contano | **Decisa il 10/12** (sotto) |
| 2 | Valori minimi da raggiungere (soglie) | **Decisa il 10/12: sì, con i 3 adattamenti** (sotto) |
| 3 | Backup e ripristino del database | **Decisa e fatta il 10/12** (sotto) |
| 4 | Avviso automatico se il sito si spegne | **Decisa il 10/12: non serve** (sotto) |
| 5 | Prove automatiche del sito e dell'app: bloccanti o no | **Decisa l'11/12: sì** (sotto) |
| 6 | Funzioni extra: quali restano nel pilota e quali vanno alla Fase 2 | Da decidere (prima preparo la tabella) |
| 7 | A fine pilota: decisione finale sì/no e ordine della lista Fase 2 | Più avanti |

I fermi di Railway (8-10/12): secondo Rosario (10/12) dipendono dai limiti del piano Railway, e Railway lo avvisa già per email. Non si seguono più come attività a parte.

## 1. Data di inizio del pilota e leghe che contano

Per chiudere servono almeno 3 leghe (al massimo 5), ognuna con 6-12 partecipanti attivi e un admin, per almeno 28 giorni **e** 4 turni completi (regola già approvata il 04/11). Oggi non è scritto da quando si conta né quali leghe.

**Decisa il 10/12 (Rosario):**

- Si conta dall'**inizio reale di ogni lega** sull'ambiente pilota, non da una data nuova: il pilota è attivo da tempo. I tester giocano fino a **fine campionato**.
- Leghe che contano: **Lega Demo** e **Lega Tester**, admin Rosario per entrambe. Per ora **bastano 2 leghe** (eccezione alla regola delle 3-5 leghe, scelta di Rosario).
- Partecipanti (Rosario, 10/12): **8 nella Lega Demo e 8 nella Lega Tester**. Il tetto dell'app è 10 per lega (`MAX_PARTICIPANTS` in `backend/src/leagues/validators.py`), quindi la fascia valida è in pratica 6-10.

**Da sapere:** i fermi di Railway del 8-10/12 cadono dentro la finestra e restano nel registro degli incidenti. Se Railway si ferma ancora, conta come incidente grave e la decisione finale diventa «no» finché la causa non è risolta.

## 2. Valori minimi da raggiungere

Sono in `beta_pilot_gate.md` §6, scritti a settembre come «proposti» e mai approvati. Vanno approvati **prima** di guardare i risultati. In breve:

- 3-5 leghe attive, 6-12 partecipanti per lega, almeno 28 giorni e 4 turni per lega;
- i passi principali (formazione, risultato, mercato a ogni turno) riusciti almeno nel 90% dei casi, e almeno nell'80% in ogni lega;
- 0 problemi aperti che bloccano un passo principale;
- 0 incidenti gravi (P0) e 0 incidenti seri (P1) aperti alla fine;
- prove di carico superate (complete entro 30 giorni, rapida entro 7 giorni dalla fine);
- 0 problemi di sicurezza alti o critici;
- backup al massimo ogni 24 ore e prova di ripristino sotto i 30 minuti (vedi decisione 3);
- questionario agli admin: voto medio almeno 4 su 5 su «la lega si usa senza aiuto continuo?», e almeno l'80% che continuerebbe.

**Decisa il 10/12 (Rosario: «sì»):** approvati come sono, con tre adattamenti:

1. **Leghe:** 2 (decisione 1), sempre 6-12 partecipanti attivi per lega.
2. **Incidenti gravi:** i fermi di Railway dell'8-10/12 cadono nella finestra e, scritti così, darebbero già «no». Proposta: contano, ma la regola diventa «causa dei fermi trovata e risolta, e 0 incidenti gravi nelle ultime 4 settimane prima della decisione».
3. **Questionario:** Rosario è admin di entrambe le leghe, quindi il questionario va ai **giocatori** (tester), non agli admin; stesse soglie (voto medio almeno 4 su 5, almeno l'80% che continuerebbe).

Da sapere: oggi una prova di carico non passa (salvataggio della formazione sotto picco: 9,95 s contro un limite di 8 s, nessun errore; `beta_readiness/rivalidazione_perf_sicurezza_2026-12-10.md`). La soglia resta; la correzione va fatta prima della decisione finale. Le due voci sul backup dipendono dalla decisione 3.

**11/12: salvataggio formazione sotto picco.** Causa trovata: ogni salvataggio bloccava in scrittura (`FOR UPDATE`) le partite reali del turno, uguali per tutte le leghe, e i salvataggi si mettevano in fila (`fantasy_lineups/kickoffs.py:134`). Correzione su `main` (`a326bb30`): blocco condiviso in ordine di id, partite rilette dopo l'attesa (corregge anche un cambio accettato a partita appena iniziata), calciatori caricati in blocco (da 112 a 71 query). In locale p95 dello spike 1,3-2,1 s (prima fino a 13,9 s); 0 deadlock contro 77. Da rifare lo spike con il runbook su una macchina come quella del 27/09 prima della decisione finale.

## 3. Backup e ripristino del database

Il salvataggio continuo di Railway è attivo, ma un ripristino vero non è mai riuscito: la prova del 01/10 si è fermata per spazio disco. Il 04/11 il rischio è stato accettato **solo per il pilota**.

**Stato verificato il 10/12 (sola lettura su Railway, pilota):** salvataggio continuo (PITR) attivo e sano adesso (ultima archiviazione riuscita 10/12 19:11 UTC); in passato 789 archiviazioni fallite, l'ultima il 9/12 alle 18:58 UTC, durante un fermo. Nessuna copia del disco e nessuna copia programmata. Disco 5 GB, usati 1,4 GB. Un ripristino riuscito non è mai stato provato.

**Proposta:** rifare la prova di ripristino su un database di prova separato, con un disco più grande (circa 20 GB), e misurare il tempo. Costo: piccolo, solo per il tempo della prova. L'alternativa è accettare il rischio per iscritto anche per chiudere la Fase 1; in quel caso le due soglie sul backup si tolgono **adesso**, prima dei risultati. In più: attivare una copia automatica giornaliera del disco del database di pilota, accanto al salvataggio continuo.

**Decisa il 10/12 (Rosario: «sì» a tutte e due, dopo aver chiesto i costi).** Fatto lo stesso giorno:

- **Copia giornaliera** del disco del database di pilota attivata (Railway la tiene 6 giorni). Costo stimato: al massimo circa 1,3 dollari al mese.
- **Prova di ripristino riuscita.** Dal salvataggio continuo, punto scelto 10/12 19:11 UTC, in un servizio separato (`postgres-drill-20261210`, disco da 50 GB creato da Railway): richiesta alle 19:26:28 UTC, database pronto alle 19:41:30 UTC, **15 minuti** (soglia: 30). Ultima operazione recuperata: 19:10:26 UTC. Dimensione del database recuperato uguale a quella di pilota (1.020.245.695 contro 1.020.696.255 byte; la differenza è quanto scritto dopo le 19:11), tabella per tabella. Pilota non è stato toccato. Servizio e disco di prova cancellati alle 20:15 UTC.
- Le due soglie sul backup restano come scritte.

## 4. Avviso automatico se il sito si spegne

Oggi un fermo si scopre solo guardando a mano (log e allarmi erano stati rimandati alla Fase 2 il 28/09). Il 9-10/12 i fermi li abbiamo scoperti ore dopo.

**Proposta:** un controllo semplice che ogni pochi minuti apre il sito e l'API di pilota e manda un'email a Rosario se non rispondono. Solo l'avviso, nessun'altra modifica.

**Decisa il 10/12 (Rosario):** non serve un avviso in più: Railway lo avvisa già per email, e i fermi dipendono dai limiti del piano Railway, che gestisce lui.

## 5. Prove automatiche: bloccanti o no

Dal 27/09 le prove automatiche che usano il sito come un utente non fermano la pubblicazione se falliscono: servono solo da informazione. Il piano chiede che siano bloccanti, oppure un rischio accettato per iscritto.

**Proposta:** lasciarle non bloccanti (cambiarle adesso rallenterebbe le correzioni), ma eseguirle sulla versione di pilota di quel momento e scriverne l'esito, e accettare il rischio per iscritto.

**Decisa l'11/12 (Rosario: «sì»):** restano non bloccanti; il rischio è accettato per iscritto con questo «sì». Trovato lo stesso giorno: le prove E2E in GitHub non partivano (l'API del Docker Compose di CI si fermava per `DATABASE_URL` mancante) e i controlli di CI su `main` erano rossi dal 22/11 (ruff 0.12.4: 20 errori, quasi tutti righe lunghe nei test; bandit: 3 avvisi medi). Prima le si sistema, poi si eseguono sulla versione di pilota e se ne scrive l'esito qui.

**11/12, ~06:50 UTC (`main` `b7ba7220`):** CI di nuovo verde (run 48731073811: «CI success» ok; lint, bandit, test, migrazioni, JS, gitleaks verdi; mypy e pip-audit restano informativi e rossi). E2E: l'API ora parte; 1 prova su 4 passa, 3 falliscono perché gli spec non seguono più le schermate di oggi (scelta in Formazione, interruttore «Disponibile per inviti» nel Profilo). Si aggiornano gli spec, poi si riesegue e si scrive qui l'esito finale.

**11/12, ~07:40 UTC: esito E2E.** Spec aggiornati (`ab303933`: scelta in Formazione, «Sistema la panchina», interruttore inviti già attivo, mercato con rimozione dalla Rosa e svincolato dal listone; seed E2E con partite sintetiche nel turno). Run 48736756966 su `main` `82fc28b9`: **E2E 4 su 4 verdi**, «CI success» verde. `main` = pilota + correzioni del mattino (solo server e sito, nessuna migrazione): l'esito vale anche per pilota quando le correzioni ci arrivano. Nessuna modifica all'app per far passare le prove.

## 6. Funzioni extra

Il piano elenca 8 funzioni nate oltre il minimo (assistenti AI, profilo storico, inviti nominativi, notifiche degli inviti, partita in diretta, mercato con scambi e aste, abbonamento Pro, strumenti dell'operatore). Per ognuna va scritto se resta nel pilota, resta nascosta, è solo per l'operatore o va alla Fase 2.

**Prima di chiederla:** preparo una tabella con lo stato di oggi di ciascuna e la mia proposta.

**Proposta dell'11/12** (stato verificato nel codice e su `pilota` `8f48d470`; etichette del piano, `docs/FantAppero_Piano_Chiusura_Fase_1.md:75-83`):

| # | Funzione | Stato oggi | Proposta |
|---|---|---|---|
| 1 | Assistenti AI | Solo backend, nessuna schermata (sito e app). Le squadre IA (formazione automatica) sono attive | **FASE2** per gli assistenti (idea 7 di Fase 2); squadre IA **INCLUSA_FASE1** come oggi |
| 2 | Profilo storico | App: lo apre ogni membro dalla Classifica. Sito: il link c'è per tutti ma la pagina chiede l'admin (incoerenza) | **INCLUSA_FASE1**; sul sito aperto a ogni membro come nell'app (correzione piccola) |
| 3 | Inviti nominativi | Admin di lega invia, chi riceve vede «Inviti ricevuti»; nessun flag | **INCLUSA_FASE1**; ricontrollare `known_issues.md:13` (`test_named_invites`) |
| 4 | Notifiche degli inviti | Visibili (notifica e contatore) | **INCLUSA_FASE1** |
| 5 | Partita live | Visibile a tutti (aggiornamento a intervalli) | **INCLUSA_FASE1** |
| 6 | Mercato | Scambi e asta visibili; svincoli (waiver), svincolo volontario e storico mercato nascosti da costanti `SHOW_*` | Scambi e asta **INCLUSA_FASE1**; waiver, svincolo volontario e storico **FASE2** (restano nascosti); chiudere anche l'indirizzo diretto `/svincoli` sul sito |
| 7 | Abbonamento Pro | Solo backend, nessuna schermata, nessun pagamento collegato | **FASE2** (idea 8 di Fase 2) |
| 8 | Strumenti operatore | Solo con il permesso `global:operate` (sito e app) | **SOLO_ADMIN** |

**Decisa l'11/12 (Rosario: «sì» a entrambe le domande):** la tabella è approvata così; il profilo storico sul sito si apre a ogni membro della lega, come nell'app (l'email resta riservata ad admin e operatore). Fatto lo stesso giorno su `main`: profilo storico con `league:view` in `apps/web/src/routes.tsx`; `/svincoli` e `/svincolati` aprono la Rosa (`apps/web/src/pages/marketHubFlags.ts`). Nell'app gli Svincoli non hanno già una scheda; il link delle notifiche `/svincolati` si chiude col prossimo APK, ma senza sessioni di svincolo nel pilota quelle notifiche non partono.

## 7. Fine pilota

Dopo la finestra: si compila la decisione finale (`templates/ep12-07_gate_decision.md`) con numeri, incidenti e rischi, la firma Rosario, e si ordina la lista della Fase 2 (ramo `fase-2`).
