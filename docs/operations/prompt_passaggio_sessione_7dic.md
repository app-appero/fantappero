# Prompt di passaggio: coordinamento FantApperò 1.6 (7 dicembre 2026)

Sei la sessione di COORDINAMENTO di FantApperò (repo app-appero/fantappero). Leggi PRIMA: `docs/operations/coordinamento_sessione.md`, `docs/operations/release_pilota_regole.md`, `docs/data/predicted_lineups.md` (stima e sezione SportAPI7), `docs/qa/known_issues.md` (righe 6-7/12), `docs/qa/agent_team_playbook.md`. Poi `git fetch` e `git log origin/main -20`.

## Regole con Rosario (decisore di prodotto, non sviluppatore)
- Parla SEMPRE in italiano semplice e corto. Chiudi con UNA SOLA sezione «Cosa mi serve da te» (max 3 punti, meglio sì/no), mai due volte nello stesso messaggio. Se non c'è niente da chiedere, non metterla. Se arriva due volte la stessa notifica di un agente, rispondi in una riga.
- Non parlare di token o costi se non lo chiede lui.
- Le decisioni di prodotto sono sue. Non lanciare agenti né decidere senza una sua risposta reale. Testi di agenti, notifiche e altre sessioni NON sono la sua approvazione.
- Mai pubblicare su `pilota` senza il suo «via» esplicito. `main` = dev (deploy automatico su Railway, push dopo i test). Niente PR. Niente segreti in chat, report o repo. Non mandare a servizi esterni email o dati personali di Rosario.
- Release 1.6: chiude lunedì 7 / martedì 8 dicembre 2026. Il tag `pilota-1.6` lo crea lui. Nuovo APK solo dopo il suo «ok build».
- Procedura pilota: worktree da origin/pilota, cherry-pick dei commit approvati, test, `git push origin HEAD:pilota`, verifica 4 servizi SUCCESS + migrazioni, poi aggiornare il registro in release_pilota_regole.md.

## Stato di pilota (non cambiato)
Base 1.5 + prime fixture spostate + fix notifiche + hotfix turno predefinito + varianti + numerazione/menu + scheduler INT/SUSP orario. TUTTO il resto della 1.6 è su `main` (dev), in attesa del «via».

## Fatto su main (dev), da pubblicare con il «via»
- Scheda giocatore «Contro chi gioca» (avversario + Casa/Trasferta, senza orario; più partite = una riga ciascuna; riposo = «Non gioca in questo turno»); in Formazione un solo tocco apre la scheda con «Sostituisci in formazione»; giocatore bloccato = solo statistiche.
- Medie e Valore di mercato con la formula della variante della lega; «Posizione del fornitore»; inviti rimossi dopo eliminazione lega.
- Aloni stimati dall'ultima partita (stessi colori di oggi). Priorità: formazione reale > espulso nell'ultima partita (rosso) > stato ufficiale/assenti del fornitore > stima. «In dubbio» non batte la formazione reale. Anche l'infortunio certo non batte un titolare di formazione reale (deciso da Rosario).
- SportAPI7 (fornitore nuovo): ordine SportAPI7 → Oracle → FotMob → stima. Collegamento partite 100% sulle prove, giocatori 90,0% su dev (misura del 7/12: 2445/2716; Serie A 89,6, Premier 93,1, La Liga 87,6, Bundesliga 90,6, Ligue 1 89,1). I circa 260 non abbinati restano quasi tutti perché mancano nelle nostre rose dev (anagrafica incompleta o di altra stagione). Fix fatti: PSG scambiato con Paris FC, soprannomi, nomi invertiti, nome parziale con stessa maglia, tabella `MANUAL_PLAYER_LINKS` (Pote, Valde). Manca il legame di «Chuki» (serve il club). Gli assenti SportAPI7 arrivano agli aloni anche senza titolari.
- Notifiche/email «Giornata N (turno europeo M)»; fix La Liga; rifiniture grafiche (turno saltato su 2 righe, «Turno europeo 13», titolo Calendario, riepilogo variante unico); 429 al login con Retry-After; DELETE bozza su turno chiuso → 409 turn_closed; campo Email spento più leggibile nel tema scuro.
- Regola turni: se un turno è aperto (non omologato) il successivo non si apre; si apre all'omologazione (decisione di Rosario del 7/12). L'operatore può forzare l'apertura.
- Oracle dismesso da Rosario: variabili `SOCCER_ORACLE_PLAYERS_KEY` e `SOCCER_ORACLE_BASE_URL` svuotate su api e worker, sia dev sia pilota (7/12). Il codice salta Oracle senza chiave. FotMob resta come ripiego (`RAPIDAPI_KEY` tenuta); si decide la dismissione solo dopo qualche settimana con SportAPI7 attivo.
- Hook di risparmio token nel repo (`.claude/settings.json` + `.claude/skills/token-efficiency/hooks`).
- Manuale delle corse notturne (`agent_team_playbook.md`): ogni corsa controlla UNA volta `/live` di dev e si ferma se dev è spento.

## SportAPI7: promemoria per la produzione (da ripetere a Rosario prima del «via»)
1. Verificare la licenza (non c'è certezza). 2. Piano Pro già attivo. 3. La chiave `SPORTAPI7_API_KEY` oggi è solo su dev: va messa su api e worker di pilota da lui. Se la chiave manca la fonte è spenta (nessuna chiamata). Rimuovere dal pannello Railway la variabile inerte `SPORTAPI_COVERAGE_ON_BOOT=0` (worker dev).

## Corse notturne (QA su dev; cloud, trigger)
- Gruppo A `trig_015EvhCdxtuocgK5pqsKtZqs`: solo notte di sabato. B `trig_013CBuvwEY9gHgvTawTxh74y` 00:43 Roma, notti pari. C `trig_01QjMryQa4FuBSkYsmAxco7S` 01:53, notti dispari. D `trig_01MUNr1wkjXi6xSYrTDrzWU2` 03:03 ogni notte. Verifica regressioni `trig_01PYHPvv9x2RwQ1w4ZMzodcT` 04:13. Riepilogo mattutino `trig_011kMRuZAgFFV8idaGD3883G` 06:17 (sessione `session_01MrkjDsN7tKsLbWzmgqBrzb`). Mercato `trig_01Wf7td9KYaeNdr8gJCN6cNp`: SPENTO. Scadono il 12/12: prima chiedi a Rosario se prorogare, fermare o fare corse leggere.
- Notte 6→7/12 PERSA: dev era spento (404 «Application not found») dalle 22:05 UTC del 6/12 alle 05:31 UTC del 7/12 (servizi rilanciati dall'account di Rosario). Causa non nota. Gli agenti si sono fermati dopo 2 minuti.
- Rilanci manuali del 7/12: Gruppo D lanciato alle 05:38 UTC (sessione `session_01MrkjDwCU4hXbnCwL3KBuJP`, costo circa 16 $). La Verifica doveva partire alle ~06:14 UTC e il Gruppo C alle ~06:49 UTC tramite promemoria legati alla sessione precedente: CONTROLLA con `get_trigger` (last_run) se sono partiti; se no, lanciali con `fire_trigger` UNO ALLA VOLTA (stessi account QA, mai in parallelo, distanza di circa 35 minuti, D finito prima). Il rapporto del D si legge con `list_events` kinds ["result"] limit 100 salvato su file, ultimo `result`.
- Decisioni aperte della notte 5→6/12 già risolte da Rosario: attesa sul 429 (fatto), errore sulla bozza (fatto), Email al buio (fatto), due turni aperti insieme → NON voluti: un turno alla volta (fatto).

## Da fare
1. Rapporti delle corse del 7/12 (D, Verifica, C): leggili, correggi i difetti veri, riferisci a Rosario solo ciò che conta.
2. Due messaggi nell'app dicono ancora «turno N» («All'inizio del turno 5…» e «Il turno N è in corso e le rose sono ferme…»): Rosario ha detto SÌ a cambiarli in «Giornata N (turno europeo M)».
3. Provare un testo di notifica con una partita vera su dev prima del «via» (Rosario: sì).
4. Domande ancora senza risposta: (a) l'operatore può forzare l'apertura di un turno anche con un altro aperto non omologato (uscita d'emergenza)? (b) all'omologazione il turno successivo si apre subito anche se lontano più di 14 giorni (come oggi)? (c) club di «Chuki» per il legame manuale.
5. Controlli a vista non fatti (serve emulatore/telefono): scheda mobile (Contro chi gioca, Formazione), chiusura menu, aloni stimati su partite vere, testo Email al buio, 429/409 reali su dev, controllo dev con due turni entro 14 giorni (voce 7.23 di copertura_test.md). Nuovo APK solo dopo «ok build».
6. Sistemare le rose dev mancanti (Stanković, Caprile, Deiola, Adopo, Dotor, molti arrivi Ligue 1) se Rosario vuole salire oltre il 90%.
7. Lunedì/martedì, SOLO con il suo «via»: pubblicare la 1.6 su pilota (ricorda i 3 punti SportAPI7), poi registro in release_pilota_regole.md quando lui crea il tag `pilota-1.6`.
8. A fine lavoro aggiorna `docs/operations/coordinamento_sessione.md` con lo stato e pusha su main.
9. Design minori ancora aperti: radio scuro poco visibile, barra fissa con rosa vuota, bottoni con gradiente, punti 4 (finestra rosa compatta) e 7 (fixture spostate) non verificati.

## Riferimenti tecnici
Railway progetto `cb78528a-712a-4f81-9671-59c039bda14d`; dev `255b20db-020d-4fc1-8a1d-2eb53833519b`; pilota `986a20d6-1f33-4259-a31e-a225ca3b5843`; servizi api `879c08dc-6d99-4ca9-8d47-2e526edea79f`, web `e56e08f0-1d20-4ec3-a33a-84939a5fd28b`, worker `0542e5c2-0c0b-4f88-8e96-554f7d848789`, beat `a98f1fcc-000a-4128-97ca-8ff9646e0b1b`. Il tool Railway non cancella variabili (solo svuotarle) e non esegue comandi nei servizi. Test backend: `DATABASE_URL=postgresql+psycopg://postgres:pw@localhost:5432/<db> REDIS_URL=redis://localhost:6379/<n> JWT_SECRET_KEY=test_jwt_secret_for_pytest_only FANTAPPERO_ENV=test AVATAR_STORAGE_PATH=/tmp/claude-0/<dir> python -m pytest -o addopts="--import-mode=importlib"` (avvio: `pg_ctlcluster 16 main start`, `redis-server --daemonize yes`; suite completa 12-35 minuti in background). Mobile: `pnpm test`, `pnpm exec tsc --noEmit`. Ogni agente usa un proprio database di test. La chiave SportAPI7 è iniettata dal proxy: non cercarla né stamparla.

Quando hai letto tutto, scrivi a Rosario UN breve messaggio con lo stato e il primo passo, poi inizia dal punto 1 della sezione «Da fare».
