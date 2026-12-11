# Regole di rilascio durante il pilota

Il tag **`pilota-1`** (e i successivi `pilota-1.x`) punta al commit `6599eb2`: è la versione che i tester stanno usando. Un tag è
un'etichetta fissa su un commit: non si sposta e non cambia anche se `main` va avanti.

## Cosa si può cambiare durante il pilota

- **Sì:** correzioni di bug, testi, grafica che non cambia il comportamento, configurazione.
- **No (salvo decisione esplicita del decision owner):** funzioni nuove, cambi alle regole di
  gioco, cambi allo schema dei dati non necessari alle correzioni. Servono a non cambiare le
  condizioni del pilota mentre lo si sta misurando.

**Dal 10/12/2026 il perimetro è chiuso (decisione di Rosario, «Si a tutte e tre»):** fino alla
decisione finale GO/NO-GO della Fase 1, su `pilota` vanno **solo correzioni di errori** (bug, testi
sbagliati, dati sbagliati). Niente funzioni nuove né cambi alle regole di gioco, nemmeno con un sì
caso per caso: le idee nuove vanno nella lista della Fase 2 (ramo `fase-2`, `docs/fase2/idee_fase2.md`).
La versione ufficiale del pilota resta il tag `pilota-1.6` (decisione di Rosario del 10/12). Le
correzioni del solo server o del sito non prendono un tag nuovo: si scrivono nel registro sotto con il
loro commit. Un tag nuovo (`pilota-1.7`, …) solo quando cambia l'app (APK nuovo).

## Numerazione dei tag (decisa da Rosario il 05/11/2026)

- `pilota-1` → prima versione data ai tester.
- `pilota-1.1`, `pilota-1.2`, … → ogni rilascio successivo della stessa fase: le ultime aggiunte
  prima dell'avvio e le correzioni.
- `pilota-2` (poi `pilota-2.1`, …) → si passa al numero successivo solo quando, a pilota avviato,
  si apre un nuovo giro di bug e sistemazioni dopo i riscontri dei tester.

## Come si rilascia una correzione

1. Si corregge il bug su `main` (e allineati `pilota` e il branch di lavoro), con test e CI verde.
2. Si fa il deploy di backend (API e worker), sito e, se serve, si ricostruisce l'app.
3. Si prova la correzione sul sito e sull'app.
4. Si crea un **nuovo tag** sul commit rilasciato, secondo la numerazione sotto
   (da GitHub: Releases → Draft a new release → nuovo tag, target il commit).
5. Si annota in questo file la riga del nuovo tag con cosa cambia.

Il tag si crea **dopo** aver verificato il rilascio, non prima.

### Versione dell'app Android (da pilota-1.2)

- A **ogni** nuovo APK si alzano in `apps/mobile/app.json` sia `expo.version` (nome, es. `1.3.0`)
  sia `expo.android.versionCode` (intero, sempre più alto del precedente). È l'unica fonte: il
  prebuild di `build:android:pilota` li scrive nell'APK e l'app li legge da lì. Con lo stesso
  versionCode Android non installa l'APK come aggiornamento e l'avviso non funziona.
- Usati finora: versionCode `1` per pilota-1 e pilota-1.1 (versione `0.0.0`), `3` per pilota-1.2
  (versione `1.2.0`), `4` per pilota-1.3 (versione `1.3.0`), `5` per pilota-1.4 (versione `1.4.0`), `6` per pilota-1.5 (versione `1.5.0`). Dal 1/12 su `main` l'app è `1.6.0` con versionCode `7` (APK dev e prossimo pilota-1.6); il successivo parte da `8`. **La numerazione di pilota è indipendente da quella di dev:** gli APK di dev (1.6.1-1.6.6, versionCode 8-13) non contano; l'APK di pilota-1.6 è 1.6.0 / versionCode 7 e i prossimi di pilota partono da 8, anche se `app.json` su `main` è più avanti (in locale, prima della costruzione, si scrivono i numeri di pilota, senza commit).
- Pubblicato l'APK (Drive, gruppo WhatsApp), l'operatore apre nel pannello operatore la voce di
  menù «Versione app» (dalla 1.4, sul sito `/admin/versione-app` o nell'app; prima era in fondo
  alla prima pagina del sito) e scrive versione, versionCode e link: chi ha un'app più vecchia
  vede l'avviso «È disponibile la versione … dell'app.» con «Scarica» e «Più tardi».
- **Dalla 1.4** (Rosario 23/11) il salvataggio manda anche una notifica (elenco e push) con il
  link a chi usa l'app Android o il sito da un telefono Android e non risulta già su quella
  versione (non a chi usa il sito solo da computer o iPhone), una sola volta per versionCode:
  si salva quando l'APK è davvero scaricabile dal link, non prima (prima di salvare il pannello
  chiede conferma, «Annunciare la versione …?» con «Annulla» / «Annuncia»). Risalvare lo stesso
  versionCode per correggere link o messaggio non rimanda la notifica. Chi compare su Android
  dopo l'annuncio (o non l'aveva ancora avuta) la riceve alla sua prima richiesta, sempre una
  sola volta per versionCode (Rosario 24/11). L'avviso nell'app 1.4
  torna a ogni ingresso finché non si aggiorna. Chi ha aggiornato si vede subito sotto il
  modulo, in «Chi ha quale versione» (vedi
  [`admin_operator_bootstrap.md`](./admin_operator_bootstrap.md)): le app 1.2 e 1.3 non dicono
  la versione e compaiono come «Versione non nota»; dalla 1.4 in poi la versione è esatta.

## Tornare indietro

Se un rilascio rompe qualcosa, si rifà il deploy del commit del **tag precedente** (es. da
`pilota-1.2` a `pilota-1.1`) su Railway e si ricostruisce l'app se necessaria. Con `pilota-1` non c'è
un precedente: si sospendono gli inviti e si corregge in avanti.
Attenzione: le migrazioni del database non si annullano da sole; una correzione che modifica lo
schema dei dati va valutata prima del rilascio.

## Registro dei tag

| Tag | Commit | Data | Contenuto |
| --- | --- | --- | --- |
| `pilota-1` | `6599eb2` | 05/11/2026 | Prima versione per i tester |
| `pilota-1.1` | `375f2c2` | 20/11/2026 | Ultime aggiunte prima dell'avvio (modalità test, lista nera, eliminazione utente da pannello, operatore protetto) e correzioni QA fino al 20/11: accesso «oppure con email» senza conferma, link che aprono l'app, tema immediato; formazione con cambio modulo che tiene i migliori per ruolo, giocatori usciti dalla rosa tolti dalle formazioni future, regola d'inizio turno (posto vuoto al primo panchinaro dello stesso ruolo, in panchina sale il primo della tribuna), esubero e giocatori senza ruolo che non bloccano la formazione; conferma prima di accettare uno scambio, orari dell'asta in ora italiana, notifiche degli svincolati; stesso ruolo per le quote ovunque, scelta degli omonimi nell'import, inviti, pannello operatore, grafica. APK `fantappero-pilota-1.1.apk` nella cartella Drive «FantApperò – Release pilota». Tag creato da Rosario dal terminale (senza pagina Release su GitHub) |
| `pilota-1.2` | `6a96fe9` | 22/11/2026 | Correzioni QA del 19-21/11 e decisioni del 20-21/11: mercato solo a lega al completo e «Mercato fermo: turno in corso», «Turno saltato», «Svuota formazione», formazione migliore a turno iniziato, inviti in attesa nei conti; listone con filtri Campionato e Squadra e avviso di ruolo al completo; nomi del fornitore riparati (codifica e «&apos;»); rientrati dal prestito di nuovo nel listone; notifiche che aprono la lega giusta; promemoria con l'orario del blocco; informativa 2026-11c accettata anche con email; sito su iPhone come app e ritocchi grafici (Formazione, Rosa e Mercato, parti comuni); avviso di nuova versione nell'app e app numerata 1.2.0; pagina e versione nelle segnalazioni. APK `fantappero-pilota-1.2.apk` (1.2.0, versionCode 3) nella cartella Drive «FantApperò – Release pilota». Tag creato da Rosario dal terminale |
| `pilota-1.3` | `6a50656` | 23/11/2026 | Release 1.3: Valore di mercato in crediti della lega (ultime 2 stagioni + in corso, solo campionati, ruolo ufficiale) e prezzo consigliato che parte dal Valore in aggiunta manuale, buste e svincolati; media stagionale in ogni riga del mercato (verde in corso, rossa «25/26») e «Ordina per media»; carriera nella scheda calciatore (porte inviolate dalla stagione in corso); «Storico stagioni» nel pannello operatore (import una tantum dal fornitore); correzioni della notte 22→23/11 (Rosa › Storico a 390 px, «Elimina lega» nell'app, Fantallenatori senza chiamate da amministratore, notifiche Spareggio sotto Asta, pastiglie del campo); ritocchi grafici del pannello operatore. APK `fantappero-pilota-1.3.apk` (1.3.0, versionCode 4) nella cartella Drive «FantApperò – Release pilota». Tag creato da Rosario il 23/11. Storico 2024/25 del pilota da completare il 24/11 mattina (riserva di quota del fornitore) |
| `pilota-1.4` | `c24fde3` | 24/11/2026 | Release 1.4. App: «Connessione non disponibile» con «Riprova» all'avvio senza rete e rientro senza password; turno saltato con il motivo e «?» verso le Domande frequenti; «Completato» per i turni giocati e turno scelto che resta in Formazione; selettore leghe aggiornato tirando per aggiornare; «Campionati» completi, «Cambi automatici (max)» e «Partite minime per turno» nel Regolamento; Rosa con «In esubero» e Formazione «fuori rosa, in esubero»; «Salva regolamento» con conferma, indietro dopo «Elimina lega», «Serve ancora 1 iscritto», contatore degli inviti aggiornato. Domande frequenti su sito e app con il «?» accanto a turno saltato, esubero e blocco. Pannello operatore: Riepilogo con «Da guardare» (esito dei job, ultimo aggiornamento del listone, prossimo blocco), «Versione app» con conferma, notifica dell'aggiornamento a chi usa Android e «Chi ha quale versione», Dettaglio del Valore. Mercato: «Ordina per media» con prima la stagione in corso, limite delle proposte anche con approvazione dell'admin (KI-21), rimborso di chi esce negli svincolati con l'importo nella notifica (KI-23). Server: omologazione dei turni iniziati prima della nascita della lega, controllo delle chiamate rimaste al fornitore, registri del calcolo leggibili. Informativa 2026-11d. APK `fantappero-pilota-1.4.apk` (1.4.0, versionCode 5) nella cartella Drive «FantApperò – Release pilota». Annuncio della versione fatto da Rosario il 24/11; tag creato da Rosario dal terminale. Nell'app restano per la 1.5 la scelta dei ruoli in «Aggiorna listone», «Ripristina i ruoli» e le altre differenze col sito del controllo del 24/11 |
| `pilota-1.5` | `c90b8b9` | 01/12/2026 | Release 1.5 (stesso albero di `main` `36ff46c`, da cui è costruito l'APK). **Classifica:** V · N · P al posto di «Gare» nell'app, colonne V N P e podio con «7V 3N 1P» sul sito; spareggio per punti, fantapunti fatti, differenza reti, gol fatti, nome. **Turni e Scontro diretto:** badge delle mosse usate (neutro a 0-1, ambra a 2, rosso a 3 su 3) su sito e app; alone delle formazioni probabili solo a chi deve ancora giocare; lucchetto sui moduli bloccati; campo da gioco con icone dei bonus e nomi lunghi dentro il bordo; eventi VAR in italiano. **Formazione e rosa:** sostituto automatico dello squalificato titolare con un panchinaro dello stesso ruolo; scelta del sostituto dopo uno scambio sbilanciato; barra delle mosse leggibile a 390 px; scheda calciatore con la media più alta fra tutte le leghe e «Media 25/26» di ripiego senza le squadre giovanili. **Notifiche:** il gol una sola volta, gol e assist annullati dal VAR (in modo prudente), «Formazioni ufficiali» (apre la partita vera nel turno europeo e scorre alle formazioni in campo), «Infortunio» in settimana dalle probabili formazioni, niente «Turno aperto» e «Scadenza formazione» a chi riposa, il tocco su una notifica di una lega eliminata o lasciata porta alla Home. **Operatore e server:** job con frequenza e ultimo avvio corretti, «1 ora» e «1 giorno» al singolare, quota del fornitore (restare su Pro: 7.500 richieste al giorno). App 1.5.0. APK `fantappero-pilota-1.5.apk` (1.5.0, versionCode 6, 85.473.611 byte, da `36ff46c`) nella cartella Drive «FantApperò – Release pilota». Annuncio della versione fatto da Rosario il 01/12; tag creato da Rosario dal terminale il 01/12. Nella 1.6 restano: verifica grafica di tutte le schermate, pagine «più orizzontali», alone rosso in Formazione per chi è squalificato e senza voto, controllo di «1 modifica non salvata» all'apertura di Formazione |
| `pilota-1.6` | `7ac05e87` | 09/12/2026 | Release 1.6 **completa** (server, sito e app; stesso albero di `main` `ea6c3675`, già provato su dev; pubblicata in due passi il 9/12: `191c1da3` al mattino (server, sito e app) e `7ac05e87` alle 13:26 con «partita e Scontro diretto da sfogliare a telefono», solo app e sito, provata su dev con l'APK dev 1.6.6-`ea6c3675`; 4 servizi `SUCCESS`; l'APK di pilota è la **1.6.0 / versionCode 7**, con la versione scritta a mano in locale al momento della costruzione; la 1.6.6 / versionCode 13 è solo l'APK di dev, stesso codice, provata sull'emulatore il 9/12). Il primo passo è un solo commit sopra `3222c6a6`, fuori dalle partite in corso (log del worker: 0 partite seguite). Porta su pilota tutto quello che `main` aveva dal 1/12: Mercato (scambi, aste, svincoli) rifatto e corretto, conferma di svincolo con rimborso, cronologia con autogol, rotta operatore di sola lettura `GET /admin/turni/probabili-formazioni/snapshot`, sincronizzazione SportAPI7 (la chiave `SPORTAPI7_API_KEY` è già sul worker di pilota) e le correzioni delle corse notturne e dei giri sull'emulatore (dettagli in `docs/operations/coordinamento_sessione.md`, sezioni 8-13). Migrazione nuova: `d5f7b9c1e264` (collegamenti SportAPI7, solo aggiunta). Non inclusa, per scelta di Rosario: D1 (formazione automatica a fine turno che gioca in 10), da correggere subito dopo la 1.6. APK su Drive: `fantappero-pilota-1.6.apk` (1.6.0 / versionCode 7, costruito da `7ac05e87`). **Tag `pilota-1.6` creato da Rosario il 9/12 sul commit `7ac05e87`** (verificato su GitHub); versione 1.6.0 / versionCode 7 annunciata nel pannello operatore e nel gruppo WhatsApp. Per la 1.7: versionCode 8. **Già pubblicato il 1/12 (`2aea9be`):** (stesso albero di `main` `727a996`, già provato su dev; l'APK 1.6.0 / versionCode 7 è costruito da quel commit e va distribuito a parte, fino ad allora i tester hanno l'APK 1.5.0). **Ricalcola turno** (pannello operatore › Turni, sito e app operatore): formula `beta-v0.2` (variante C) accanto alla formula attuale `beta-v0.1` (che resta quella dei turni nuovi), scelta della formula con la sua data di creazione, elenco dei turni con formula e data dell'ultimo calcolo, motivo obbligatorio, nessuna notifica, registro dei ricalcoli e ritorno alla formula precedente con gli stessi voti, punti e classifica (prova su dev: 329 voci identiche); la scheda calciatore segue la formula del turno della lega; simulazione dei voti (solo operatore, sola lettura). **Formazione:** niente «1 modifica non salvata» a editor intatto. **Sito:** verde di «successo» e «1°» del podio più leggibili nel tema chiaro. Una migrazione nuova (`e7c3a9d1b405`, tabella del registro dei ricalcoli, solo aggiunta). Funzione nuova durante il pilota: richiesta esplicita di Rosario (decision owner), 1/12/2026. **Terzo passo il 9/12 sera (dopo il «via» di Rosario, nessuna partita live, 6 servizi `SUCCESS`):** `e696519d` (albero uguale a `main` `b9358001`): D1 (la formazione di fine turno copre il titolare uscito, solo server) e conferma con rimborso su «Rimuovi» nel sito; nessuna migrazione, nessun APK nuovo (resta la 1.6.0 / versionCode 7); il tag `pilota-1.6` resta su `7ac05e87`. **Quarto passo il 10/12 mattina (dopo il «via» di Rosario, nessuna partita live, nessun errore, nessuna migrazione):** `fa94dc17` (albero uguale a `main` `66c45842`): «Broken Leg» = Infortunio (server), testi N1-N3 della Verifica 10/12 e titolo piccolo «Turno europeo» nel Calendario (sito); nessun APK nuovo; il tag `pilota-1.6` resta su `7ac05e87`. **Quinto passo il 10/12 mattina (esplicito «sia su main che pilota» di Rosario, nessuna partita live, nessuna migrazione):** `13475c7f` (albero uguale a `main` `40d444ce`): FotMob spento (il giro delle formazioni probabili usa SportAPI7, `RAPIDAPI_KEY` non serve più), testi del pannello senza FotMob; nessun APK nuovo (il testo dell'app arriva col prossimo). **Sesto passo il 10/12 mattina («Si, via» di Rosario, nessuna partita live, nessuna migrazione, Railway pilota sano):** `aeffcbe6` (albero uguale a `main` `7ab4c8e0`): codice morto FotMob tolto (client, parser, rami di sync, impostazioni `RAPIDAPI_KEY`/`FOTMOB_*`, test); tabelle e dati «fotmob» invariati; nessun APK nuovo. |
| server su pilota (senza tag) | `418e9042` | 10/12/2026 | Nessun tag (decisione del 10/12: il tag cambia solo con l'app). Raccoglie i 7 passi dopo `pilota-1.6` (9-10/12), solo server e sito, nessuna migrazione, nessun APK nuovo (l'APK di pilota resta quello di `pilota-1.6`, 1.6.0 / versionCode 7): formazione di fine turno che copre il titolare uscito e conferma con rimborso su «Rimuovi» (`e696519d`, già chiamata «1.6.1» nel messaggio di commit); «Broken Leg» = Infortunio e testi N1-N3 (`fa94dc17`); FotMob spento e tolto, formazioni probabili da SportAPI7 (`13475c7f`, `aeffcbe6`); controllo dei gol con SportAPI7 e collegamento di Chuki (`c95d6075`); gol annullati dal VAR tolti solo a partita finita e avviso dei giocatori non trovati in rosa (`3bd64ffb`); formazione automatica dall'ultima valida dopo un turno a zero (`418e9042`). Stato del server di pilota al perimetro chiuso del 10/12; la versione ufficiale resta `pilota-1.6`. |
| server su pilota (senza tag) | `04a7b815` | 10/12/2026 | Correzioni di sicurezza N1-N3 della rivalidazione del 10/12 (albero uguale a `main` `1e98725f`, «3 ok» di Rosario, pubblicate alle ~22:25 UTC a partite finite, worker con 0 partite seguite): immagini PNG troppo grandi rifiutate prima della lettura, caricamenti dell'avatar limitati a 10 al minuto e fuori dal processo principale, token con intestazione annidata rifiutato con 401 invece di 500. Pillow 13.0.0 e PyJWT 2.14.0. Nessuna migrazione, nessun APK nuovo; la versione ufficiale resta `pilota-1.6`. |
| server su pilota (senza tag) | `8f48d470` | 11/12/2026 | Correzioni delle corse notturne dell'11/12 (albero uguale a `main` `83001fa8`, «sì» di Rosario, pubblicate alle ~07:58 UTC senza partite in corso): testo della notifica «Infortunio», badge della formula della lega in «Ricalcola turno» (`leagueFormulaVersion`), «?» nella cronologia, «Scadenza formazione» dopo «Turno aperto», «Knock Injury» → «Contusione»; CI verde ed E2E 4/4. Nessuna migrazione, nessuna dipendenza nuova, nessun APK nuovo (le parti dell'app arrivano col prossimo APK) |

## Da fare con il prossimo APK (deciso da Rosario l'11/12/2026)

Solo dopo il suo «ok build», prima di costruire:
- allineamento patch dell'SDK Expo 58 (`npx expo install --fix`, con `@expo/cli` senza zod 3): chiude l'avviso alto di zod e in parte quelli medi di glob/minimatch; circa mezza giornata con regressione completa dell'app;
- override `terser@5: 5.51.4` (cambia il bundle minificato, per questo aspetta l'APK);
- nel bundle entrano già da `main`: @react-navigation/core 7.22.1 (`31822e08`), badge della formula e cronologia senza «?».
Restano fuori per ora: css-what (non nel bundle, servirebbe cambiare react-native-svg), uuid di @expo/ngrok (solo `expo start --tunnel`).
