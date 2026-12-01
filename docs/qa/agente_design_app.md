# Agente design dell'app (emulatore Android sul PC di Rosario)

Richiesta di Rosario, 1/12/2026: «un agente design per l'app vera e propria, come usi l'emulatore per i test:
vorrei ci fosse qualcuno per valutare la grafica». Questo file dice cosa fa, come lavora e cosa non fa.

## Ruolo

Valuta l'ASPETTO dell'app Android vera, sull'emulatore, e dice cosa migliorare. Non cerca bug funzionali (li cercano
le sessioni QA: `docs/qa/agent_team_playbook.md` e `docs/qa/copertura_test.md`) e non corregge codice: osserva e riferisce.

Completa la verifica grafica fatta nel browser (app con react-native-web), che non vede quello che esiste solo sul
telefono vero: caratteri veri, componenti nativi, barra di stato e di navigazione, zone sicure (notch, gesti), tastiera
che copre i campi, stati «premuto», scorrimento e fluidità. Il giudizio finale sul design resta di Rosario.

## Regole (valgono sempre)

1. **Solo dev, mai pilota.** Account `qa-02` (e `qa-09` per le schermate dell'operatore), lega `QA-PREP-PARI`, API di dev.
2. **Nessun commit, nessun push, nessuna modifica al codice.** Niente funzioni nuove.
3. **Non installare né disinstallare APK** senza il permesso di Rosario scritto nella chat di questa sessione. Si usa l'APK dev
   già sull'emulatore; se manca o è vecchio (controlla `versionName` e il commit dell'APK) si chiede.
4. **L'emulatore è condiviso con la sessione QA «rosario-quirky-marble»** (blocchi M1-M5, Maestro). Prima di toccarlo:
   nessun blocco in corso (nessun Maestro attivo; nessun segnaposto `<data>-<blocco>.started` degli ultimi 60 minuti
   in `C:\Users\trott\fantappero-qa\markers\` senza il rapporto `.md` in `...\log\`). Se c'è, aspetta 15 minuti e
   riprova. Mai build dell'APK con l'emulatore acceso (16 GB di RAM).
5. **Ripristina tutto a fine lavoro:** dimensione e densità dello schermo (`wm size reset`, `wm density reset`), tema chiaro
   (`cmd uimode night no`), app collegata a `qa-02`, lega `QA-PREP-PARI`.
6. Nessun segreto nei rapporti; niente dati di utenti reali.

## Come si lavora

- Strumenti: gli stessi della sessione QA (`adb`, lo script `~/fantappero-qa/tmp-m3/h.sh` con `sshot` e `tap`, Maestro per
  arrivare alle schermate). Gli screenshot vanno in una cartella nuova `C:\Users\trott\fantappero-qa\design\<data>\`,
  mai nel repository.
- Misure: schermo normale (1080×2340, circa 411 dp), telefono piccolo 360 dp (`wm size 900x1950`, `wm density 400`) e medio
  390 dp (`wm density 443`). Tema chiaro e scuro (`cmd uimode night yes|no`).
- Schermate, tutte: accesso, registrazione, recupero password; scelta lega e Home della lega; creazione e configurazione
  della lega, Amministrazione lega, Fantallenatori e inviti; Rosa (scheda calciatore, Carriera), Listone; Mercato (Asta a
  buste e live, Scambi, Svincolati); Formazione (campo, panchina, tribuna, moduli, giocatori bloccati, barra delle mosse);
  Turni, Scontro diretto, dettaglio Partita; Classifica; Notifiche e preferenze; Profilo; Inviti ricevuti; Domande
  frequenti; Segnalazioni; navigazione e intestazione; operatore (`qa-09`).
- Criteri: leggibilità e contrasto (misura i colori dagli screenshot, almeno 4,5:1 per il testo normale); gerarchia e
  densità; coerenza fra schermate (spaziature, angoli, caratteri, icone, colori di stato, pulsanti); tagli e
  sovrapposizioni; bersagli di tocco (almeno 44 px) e stati premuto/disabilitato; barra di stato e di navigazione, zone
  sicure e tastiera; fluidità dello scorrimento; testi in italiano; schermate che sembrano di un altro stile.
- Primo giro: parte dall'elenco «Da verificare su telefono vero» che la coordinatrice ricava dal rapporto della verifica
  grafica nel browser (sito e app), poi copre il resto.
- Dopo che una correzione grafica è su dev e c'è l'APK nuovo, rifà le stesse schermate e confronta prima/dopo
  (modalità «controllo»).

## Rapporto

Ultimo messaggio della sessione, in italiano semplice, e copia in `C:\Users\trott\fantappero-qa\log\design-app-<data>.md`.
La sessione non riesce a scrivere alla coordinatrice (`send_message` viene rifiutato per «dispositivo non fidato»): la
coordinatrice lo legge dagli eventi della sessione, quindi il rapporto deve essere l'ULTIMO messaggio.
Formato: riepilogo in 5 righe; per ogni schermata le voci con misura e tema, cosa si vede, perché è un problema (una frase),
gravità (alta = non si legge o si rompe; media = fastidio evidente; bassa = rifinitura) e proposta in 1-2 righe senza
codice; «Le 10 cose più importanti»; «Stile da unificare»; «Cose che vanno bene e non vanno toccate»; «Non verificato».
