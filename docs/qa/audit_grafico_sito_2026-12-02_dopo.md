<!-- Verifica grafica del SITO su dev dopo le correzioni del 1/12 (corsa cloud 2/12/2026 05:00). La numerazione delle voci è quella di `audit_grafico_sito_2026-12-01.md`. -->
# Verifica grafica del sito dev, «dopo» le correzioni del 1/12 (2/12/2026)

## Riepilogo
1. Ho confrontato le 77 voci del rapporto «prima» con i 3 tester. Account: qa-01, qa-02, qa-09. Larghezze: 390, 768 e 1280. Temi: chiaro e scuro. Dev era aggiornato: la pagina 404 ha 16 px di margine. Nessun 403 dal proxy, nessun 429, nessun limite d'uso.
2. Esito delle 77 voci: **16 CORRETTE**, **22 corrette in parte (PARZIALE)**, **37 ANCORA APERTE**, **2 PEGGIORATE** (29 e 48).
3. **19 difetti NUOVI**: 1 alto, 6 medi, 12 bassi.
4. **Il voto di ogni partita non compare nella scheda calciatore.** Il server lo manda già (`seasonStats.matchRatings`), ma nessun componente del sito lo usa. Il campo esiste solo nei tipi (`packages/contracts/src/leagues.ts`). La finestra «Ricalcola turno» invece va bene, salvo l'elenco troppo lungo e il focus che esce dalla finestra.
5. Non ho cambiato nulla: niente commit, niente patch, niente ricalcolo. Leghe QA-PREP intatte. Unica cosa: per qa-02 la lega attiva è passata da sola a QA-2026-11-25-2223-B e il tester A l'ha rimessa su QA-PREP-PARI (forse due tester usavano qa-02 insieme).

Ci sono 49 screenshot, tutti a scala 1, nelle cartelle /tmp/v2/A, /tmp/v2/B e /tmp/v2/C.

## Tutte le voci del «prima»
C = corretto, P = corretto in parte, A = ancora aperto, PEGG = peggiorato.

| N. | Schermata | Esito | Misura oggi / nota |
|---|---|---|---|
| 1 | Campanella | C | pulsante 44×44; bollino fuori dall'icona, 5,46:1 |
| 2 | Icone menù | A | Lega = Classifica, Turni = Formazione, Fantallenatori = Inviti |
| 3 | Selettore lega a 390 | A | testo 183 px in 129 px, nessun «…» |
| 4 | Percorso in alto | P | «Directory» sparito; schemi ancora misti, «Leghe» porta alla Home o ad Amministrazione |
| 5 | Margini a 390 | C | 16 px su tutte le pagine misurate |
| 6 | Cassetto e menù «+» | P | «+» corretto; «Chiudi» ed «Esci» restano testo |
| 7 | Disegno del campo a 1280, scuro | A | linee ancora dietro titoli e schede |
| 8 | Testo d'esempio, scuro | C | 6,37:1; bordo dei campi 4,03:1 |
| 9 | Errore a modulo vuoto | P | contrasto 6,85:1 (scuro); resta 12 px, in cima, «Dati non validi: email.» |
| 10 | Testi in inglese | P | «Invia il link…» corretto; «Continue with Google» lasciato aperto (noto) |
| 11 | Recupera a 768 | A | due titoli; riquadro allineato a sinistra |
| 12 | Linea nel login a 1280, scuro | A | ancora presente |
| 13 | Link nel login a 390 | C | 49 px di altezza (a 768 e 1280 ancora 17 px) |
| 14 | 404 | C | margini 16 px, logo, pulsante 169×44 |
| 15 | Rosso d'errore, scuro | C | 6,15–6,85:1 |
| 16 | Privacy | A | senza intestazione né indice; «Indietro» 73×19 a 768 e 1280 |
| 17 | «Attiva» | C | verde, 8,5–8,8:1 |
| 18 | «Prossime fasi» | A | ancora presente in una lega attiva; link sottolineati alti 24 px a 768 e 1280 |
| 19 | Home lunga a 390 | A | 2491 px (prima 2467) |
| 20 | Termini nella Home | P | termini corretti; titolo di «Calendario» ancora fuori dalla scheda |
| 21 | «Serie A» a capo | A | a 1280 la «A» resta sola; a 768 la scheda va su 4 righe |
| 22 | Scorrimento a 768 in Amministrazione e Fantallenatori | C | 768/768 |
| 23 | Valori bloccati | A | 2,93:1 i campi e 2,08:1 i menù (scuro); 2,68:1 i menù (chiaro) |
| 24 | Titoli in Amministrazione | A | ancora 3 stili; «Salva» spento senza spiegazione |
| 25 | Bersagli in Amministrazione a 390 | A | «i» 24×24, interruttori 42×24, pagina lunga 4762 px |
| 26 | Crea lega | P | paesi in italiano; stagione sembra un campo; «Crea» attivo con 0 campionati |
| 27 | Codice invito vuoto | P | testo chiaro; resta il riquadro rosso alto 84 px |
| 28 | Nome «Fantallenatori» | C | uguale ovunque |
| 29 | Profilo di un fantallenatore a 390 | **PEGG** | esce di 12 px (prima 4); frase finale tagliata; nome due volte |
| 30 | Fantallenatori a 1280 | A | schede alte 247 px; «Invita» 47×32; casella del browser 13×13 |
| 31 | Etichetta «Tema» | A | larga 4 px, non si vede |
| 32 | Pulsanti del profilo | P | rosso e secondario corretti; titoli delle schede in un altro carattere |
| 33 | Preferenze notifiche a 1280 | A | si chiama «Centro notifiche»; «Salva» lontano dagli interruttori |
| 34 | Interruttori a 390 | A | 44×24; «Attiva/Disattiva tutte» alti 34 px; orari senza esempio; emoji |
| 35 | Pannello notifiche | A | alto 384 px; nessun link «Impostazioni» |
| 36 | Inviti vuoti | C | ancora pulito (6,7–7,95:1) |
| 37 | Domande frequenti | A | rimanda ancora alla «home della lega»; titoli da 14 px |
| 38 | Segnalazioni | P | testo d'esempio corretto; «Le tue segnalazioni» con stile diverso |
| 39 | Nomi nella Rosa a 390 | P | alti 44 px; la riga intera non apre la scheda |
| 40 | Rosa in pagine da 10 | A | «Pagina 1 di 2» per 11 difensori |
| 41 | Media in rosso, tre «Rosa» | P | media grigia 5,47:1; le tre «Rosa» restano |
| 42 | Scheda calciatore | P | «Difensore» in italiano, ✕ da 44 px; focus esce dalla finestra, nome due volte, ✕ senza bordo |
| 43 | Storico a 390 | A | tabella 580 px in 338; nessuna sfumatura |
| 44 | Movimenti crediti | A | ancora elenco puntato; due paginazioni; orari con i secondi |
| 45 | Bollino «In rosa» a 1280 | A | si vede «QA AGE…» |
| 46 | Filtri del Listone | A | filtri tagliati; «+» spenti senza spiegazione; nessun «Cancella ricerca» |
| 47 | Listone in errore | P | solo l'errore con «Riprova» 44 px; ma si vede il testo grezzo del server |
| 48 | Listone in caricamento | **PEGG** (in parte) | nessuno spinner; l'admin vede «Nessuna squadra – Assicura prima le squadre» |
| 49 | Club tagliato nel Listone | C | va a capo |
| 50 | Barra «Mercato APERTO» | A | dice ancora il contrario di «Asta non aperta» |
| 51 | Asta vuota | P | a 390 due file di pillole; a 1280 riquadro ancora largo 1008 px |
| 52 | Scambi a 390 | C | Accetta a y=740 (prima circa 1100); vedi il nuovo N8 per 768 |
| 53 | Controproponi | A | riquadro del browser; 71 caselle da 13×13 |
| 54 | Scorrimento dentro la pagina negli Scambi | A | 512 px visibili su 2033 |
| 55 | «Annulla» negli Scambi | A | largo 518 px, non rosso; «1» senza etichetta |
| 56 | Scambi in errore | C | frase italiana e «Riprova» da 44 px |
| 57 | Svincolati | A | invariato (decisione tua) |
| 58 | Modulo sotto la barra della Formazione | A | coperto anche a 768×1024 e 1280×800, non solo in finestre basse |
| 59 | Barra della Formazione a 390 | P | ancora 166 px; ma l'elenco si apre sopra la barra |
| 60 | Turno concluso | A | 5 pulsanti spenti |
| 61 | Esc ed anello di focus | A | Esc non chiude l'elenco; scelte con il bordo del browser |
| 62 | Spazio vuoto e lunghezza della Formazione | A | circa 870 px vuoti a 1280; 4702 px a 390 |
| 63 | Turni a 390 | A | frase ripetuta due volte; avatar vuoto |
| 64 | Turni europei a 768 | A | una colonna sola |
| 65 | Ripetizioni nei Turni | P | «Calendario» una volta sola; «Aggiornato · ultimo aggiornamento» resta |
| 66 | Scontro a 768 | C | 768/768 |
| 67 | Panchinari doppi | A | ancora doppi; 4497 px a 390 |
| 68 | Bersagli e «Ricarica» nello Scontro | P | nomi non più tagliati; giocatori in campo 93×40; «Ricarica» contro «Riprova» |
| 69 | «×2» nella Partita | C | 9,57:1 (resta piccolo, 9,6 px) |
| 70 | Percorso e link nella Partita | P | «Torna» 44 px a 390, 91×19 a 1280; percorso «Le mie leghe» |
| 71 | Partita lunga a 390 | A | 4563 px |
| 72 | Classifica a 1280 | P | «Ranking» sparito; numeri a sinistra; resta «GF:GS» |
| 73 | Storico stagioni | A | ancora in fondo al Listone |
| 74 | Job | P | nessuno scorrimento a 768; 7227 px di altezza |
| 75 | Campo di ricerca nel pannello, scuro | C | bordo 4,12:1; testo d'esempio presente |
| 76 | Stili e termini nel pannello | P | inglese tolto; «Elimina» ancora in 3 stili; restano «Job» e «cutoff» |
| 77 | Pannello, voci già viste | P | margine 16 px; «Operazioni» e «Pannello» misti; titoli non uniformi |

## Difetti nuovi

**N1. Segnalazioni › «Le tue segnalazioni», bollino «Ricevuta» (390 e 768, chiaro e scuro).**
- Cosa si vede: il bollino quasi non si legge. Scuro: #f4f6ff su #bbd6ff, 1,37:1. Chiaro: 2,3:1, a 12 px.
- Perché è un problema: non si legge.
- Gravità: **alta**.
- Proposta: testo scuro sull'azzurro nel tema scuro e bianco sul blu nel tema chiaro, fino ad almeno 4,5:1.
- Screenshot: /tmp/v2/A/feedback@390-dark.png

**N2. Scheda calciatore aperta da una lega (tutte le larghezze): il voto per partita non c'è.**
- Cosa si vede: la scheda si ferma alle medie e poi c'è «Carriera». Il server manda 11 voti, ma il sito non ne usa nessuno.
- Perché è un problema: la novità non si vede.
- Gravità: **media**.
- Proposta: aggiungere al sito la sezione dei voti per partita; poi rifare la verifica grafica.
- Screenshot: /tmp/v2/B/scheda@390-dark.png

**N3. Ricalcola turno (tutte le larghezze, chiaro e scuro): elenco troppo lungo.**
- Cosa si vede: ci sono 93 turni, e 73 non si possono ricalcolare. Il campo «Motivo» è a y 11934 su 13992 px a 390. Titolo, ✕ e «Chiudi» scorrono via con il contenuto.
- Perché è un problema: per scrivere il motivo, o per chiudere, bisogna scorrere moltissimo.
- Gravità: **media**.
- Proposta: nascondere di serie i turni non ricalcolabili; tenere fissi l'intestazione e il piede con i pulsanti.
- Screenshot: /tmp/v2/C/ricalcola-top@390-dark.png, /tmp/v2/C/ricalcola-fondo@390-dark.png

**N4. Ricalcola turno (tutte le larghezze): il focus esce dalla finestra.**
- Cosa si vede: dopo «Chiudi», il Tab va alla pagina dietro. Se il focus è uscito, Esc non chiude più.
- Perché è un problema: con la tastiera la finestra non si usa bene.
- Gravità: **media**.
- Proposta: tenere il focus dentro la finestra, in giro da «Chiudi» alla ✕.

**N5. Scambi a 768 (chiaro e scuro): la proposta da gestire è ancora in fondo.**
- Cosa si vede: Accetta è a y=2040 su una pagina di 3055 px.
- Perché è un problema: la correzione della voce 52 vale solo per il telefono.
- Gravità: **media**.
- Proposta: proposte per prime, oppure due colonne, già da 768.

**N6. Scambi in errore (tutte le larghezze): contatori a 0.**
- Cosa si vede: «Da gestire 0», e i filtri restano visibili sotto il riquadro d'errore.
- Perché è un problema: lo zero sembra un dato vero.
- Gravità: **media**.
- Proposta: «—» nei contatori e filtri nascosti finché c'è l'errore.
- Screenshot: /tmp/v2/B/scambi-errore@768-light.png

**N7. Profilo di un fantallenatore a 390 (chiaro e scuro): frase finale tagliata.**
- Cosa si vede: la frase in fondo perde la parte a destra, perché i blocchi sono 12 px più larghi dello schermo (legata alla voce 29).
- Perché è un problema: si perde testo.
- Gravità: **media**.
- Proposta: larghezza massima del 100% per intestazione, riquadri e frase.
- Screenshot: /tmp/v2/A/coach@390-dark.png

**N8. Pillola «Prossimo blocco» (768 e 1280, chiaro e scuro).**
- Cosa si vede: la pillola sta a cavallo del bordo dell'intestazione. Quando si scorre copre circa 24 px del contenuto (Listone, filtri degli Scambi). A 768 anche «Crea lega o Unisciti» va su una seconda riga.
- Perché è un problema: nasconde testo e controlli.
- Gravità: **bassa**.
- Proposta: tenerla dentro l'intestazione, oppure lasciare sotto uno spazio pari alla sporgenza; a 768 usare il «+» come a 390.
- Screenshot: /tmp/v2/B/rosa@1280-dark.png, /tmp/v2/A/invito-vuoto@768-light.png

**N9. Link del percorso in alto a 390 (tutte le pagine dell'app, chiaro e scuro).**
- Cosa si vede: «Leghe» e «Profilo» sono 32×18.
- Perché è un problema: difficili da toccare.
- Gravità: **bassa**.
- Proposta: area toccabile di 44 px.

**N10. Fantallenatori a 1280, chiaro.**
- Cosa si vede: il titolo «113 FANTALLENATORI» è attaccato alla scheda dei filtri.
- Perché è un problema: stacco diverso dagli altri titoli.
- Gravità: **bassa**.
- Proposta: lo spazio standard sopra il titolo.

**N11. Crea lega e Profilo a 390 (chiaro e scuro).**
- Cosa si vede: «Campionati (minimo 3)» e «Conferma digitando ELIMINA» sono attaccati al testo sopra.
- Perché è un problema: i campi si confondono tra loro.
- Gravità: **bassa**.
- Proposta: lo spazio standard tra un campo e l'altro.

**N12. Nuova proposta a 1280, chiaro: bollini «Valore» e «Media».**
- Cosa si vede: contrasto 4,49:1 e 4,25:1, a 11 px.
- Perché è un problema: testo piccolo sotto la soglia.
- Gravità: **bassa**.
- Proposta: testo un poco più scuro.

**N13. Storico (tutte le larghezze, chiaro e scuro): frase ripetuta.**
- Cosa si vede: «Crediti ricevuti da scambio — Crediti ricevuti da scambio…».
- Perché è un problema: ripetizione inutile.
- Gravità: **bassa**.
- Proposta: scriverla una volta sola.

**N14. Listone a 390 (chiaro e scuro): campi del prezzo spenti con bordo giallo.**
- Cosa si vede: a rosa piena i campi sono disabilitati ma hanno il bordo giallo; il numero è a 2,93:1 nello scuro.
- Perché è un problema: un campo spento sembra da compilare.
- Gravità: **bassa**.
- Proposta: bordo neutro quando il campo è spento.

**N15. Barra del Mercato a 390 (chiaro e scuro): la «i» è 24×24.**
- Cosa si vede: è l'unico modo per leggere lo stato del mercato a telefono.
- Perché è un problema: bersaglio piccolo.
- Gravità: **bassa**.
- Proposta: area da 44 px.

**N16. Listone a 1280 (chiaro e scuro): il «+» esce dalla sua colonna.**
- Cosa si vede: la colonna è larga 30 px, il pulsante 43 px.
- Perché è un problema: il pulsante tocca il bordo della scheda.
- Gravità: **bassa**.
- Proposta: colonna larga almeno 44 px.

**N17. Ricalcola turno, tema chiaro: anello di focus quasi invisibile.**
- Cosa si vede: l'anello sulle scelte arriva a circa 1,1:1.
- Perché è un problema: con la tastiera non si capisce dove si è.
- Gravità: **bassa**.
- Proposta: un anello pieno da almeno 3:1, come quello dei pulsanti.

**N18. Ricalcola turno (tutte le larghezze): testi e scelte poco chiari.**
- Cosa si vede:
  - «Turno 12/13» senza spiegazione;
  - nel registro «Da Formula attuale a Formula attuale»;
  - «Torna alla formula precedente» mescolato allo storico;
  - nessuna formula scelta di serie;
  - con Esc il motivo già scritto si perde senza avviso.
- Perché è un problema: testi che confondono e lavoro perso.
- Gravità: **bassa**.
- Proposta: spiegare «12/13»; scegliere di serie la formula in uso; chiedere conferma prima di chiudere con un motivo già scritto.
- Screenshot: /tmp/v2/C/ricalcola-motivo@1280-light.png

**N19. Classifica (tutte le larghezze, chiaro e scuro).**
- Cosa si vede: «Classifica» compare due volte, come titolo e sopra la tabella.
- Perché è un problema: ripetizione inutile.
- Gravità: **bassa**.
- Proposta: togliere l'etichetta sopra la tabella.

## Non verificato
- Il voto per partita (grafica): sul sito non esiste.
- La conferma vera del ricalcolo e lo stato «ricalcolo in corso»: per non far partire nulla.
- Asta live; aste e svincolati con una sessione aperta.
- Voce 15: «Caricamento non riuscito» non è mai comparso con errori veri.
- Errori e caricamenti simulati solo a una larghezza e in un tema.
- Voce 70: titoli della Partita in un altro stato.
- Voce 76: interruttore «Centro notifiche» del pannello.
- Voce 77: altezza esatta di «Operazioni» a 390.
- Stato vuoto del Centro notifiche.