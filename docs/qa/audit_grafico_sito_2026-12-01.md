<!-- Rapporto della verifica grafica del SITO su dev (corsa cloud 1/12/2026 11:30, prima delle correzioni del giorno). Serve da «prima» per il confronto della prossima verifica. Gli screenshot citati erano in /tmp della corsa e non sono nel repository. -->
# Verifica grafica del sito dev, release 1.6 (1/12/2026)

## Riepilogo
1. Ho guardato tutte le schermate richieste su dev a 390, 768 e 1280 px, in tema chiaro e scuro, con 3 tester (account qa-01, qa-02, qa-04 e qa-09). Il proxy non ha mai bloccato dev e non c'è stato nessun limite d'uso o errore 429.
2. Non ho cambiato nulla: nessun commit, nessuna patch, nessun dato salvato o inviato. Le leghe QA-PREP non sono state toccate.
3. Ci sono circa 85 voci nuove: 4 alte, circa 35 medie, il resto basse. Le alte sono: il testo d'esempio dei campi bianco nel tema scuro, la pagina 404 senza margini, le proposte da gestire in Scambi troppo in basso a 390 e il riquadro «Inviati» della controproposta in stile diverso (vedi sotto).
4. I problemi che tornano di più sono gli stessi in molte pagine: stili diversi di titoli, errori, pulsanti «Elimina» e filtri; il rosso dell'errore nel tema scuro (3,78:1); scorrimento orizzontale a 768 in 4 pagine; nomi cliccabili troppo piccoli a 390.
5. Ci sono 3 cose da decidere: come proporre il «più orizzontale» (le proposte sono qui sotto), dove mettere Storico stagioni nel pannello e se tenere raggiungibile la pagina Svincolati.

Gli screenshot sono 62, cioè 2 oltre il limite di 60: i 2 in più li ho fatti io per la Home lega, che i tester non avevano visto. Le cartelle sono /tmp/design16/A, /tmp/design16/B, /tmp/design16/C e /tmp/design16/K.

---

## Parti comuni (intestazione e menù)
- **1280 e 768, entrambi i temi** · il bollino rosso «99+» copre quasi tutta la campanella, e il pulsante è 26×26. · La campanella non si riconosce. · **media** · Bollino più piccolo in alto a destra, fuori dall'icona; pulsante da 44 px. · /tmp/design16/A/notifiche@1280-dark.png
- **Tutte le larghezze** · nel menù alcune voci hanno la stessa icona: Lega e Classifica (trofeo), Turni e Formazione (griglia), Fantallenatori e Inviti (persone). · Le voci non si distinguono a colpo d'occhio. · **media** · Un'icona propria per ogni voce, per esempio un calendario per Turni, un campo per Formazione, una busta per Inviti. · /tmp/design16/A/menu@390-dark.png
- **390, entrambi i temi** · nel selettore della lega la freccia si sovrappone all'ultima lettera («QA-PREP-PAR▾»), senza «…». · Sembra un difetto, non un accorciamento voluto. · **bassa** · Lasciare uno spazio fisso alla freccia e accorciare con «…». · /tmp/design16/A/admin@390-light.png
- **Tutte le larghezze** · il percorso cambia da pagina a pagina: «Leghe / Asta», «Leghe / QA-PREP-PARI», «Le mie leghe / Turni / Partita», «Leghe / Directory», e nel pannello «Pannello / …» oppure «Operazioni / …». Inoltre il link «Leghe», per un admin, riporta ad Amministrazione. · Non si capisce dove ci si trova. · **media** · Usare sempre lo schema «Leghe › nome lega › pagina» e far portare «Leghe» a un elenco vero.
- **390** · le pagine dell'app hanno 8 px di margine ai lati, mentre Privacy e Recupera ne hanno 16. · Lo spazio è stretto e diverso da pagina a pagina. · **bassa** · 16 px ovunque. (Già visto nel pannello: ora vale per tutto il sito.)
- **390** · nel cassetto del menù «Chiudi» è scritto in testo, e «Esci» è testo grigio. Il menù «+» si apre spostato a sinistra e copre «Prossimo blocco». · Pulsanti di stile diverso. · **bassa** · Usare una ✕, mettere «Esci» come pulsante secondario e aprire il menù sotto il «+». · /tmp/design16/A/crea-unisciti-pop@390-light.png
- **1280, scuro** · il disegno decorativo del campo (linee e cerchio) passa dietro moduli e titoli. · Disturba la lettura. · **bassa** · Attenuarlo, o tenerlo fuori dai moduli. · /tmp/design16/A/admin@1280-dark.png

## Accesso, registrazione, recupero password
- **Tutte le larghezze, scuro** · il testo d'esempio dei campi («Il tuo nome», «nome@esempio.it», «••••») è bianco pieno (#ffffff, opacità 1), quindi più chiaro del testo vero (#f4f6ff). Succede anche nel campo di testo di Segnalazioni. L'ho ricontrollato io: è confermato. · I campi sembrano già compilati. · **alta** · Testo d'esempio grigio tenue (circa #8a93b0), che arrivi a 4,5:1 ma resti meno forte del testo vero. · /tmp/design16/A/registrati-vuoto@390-dark.png
- **Tutte le larghezze** · se si invia il modulo vuoto compare in cima una riga rossa di 12 px: «Dati non validi: email.» Nel tema scuro ha contrasto 4,21:1. · È lontana dal campo e usa parole tecniche. · **media** · Messaggio sotto il campo, per esempio «Inserisci la tua email», a 14 px, con un rosso più chiaro nel tema scuro. · /tmp/design16/A/login-email-vuoto@390-light.png
- **Tutte le larghezze** · ci sono testi in inglese: «Continue with Google» e «Invia link di reset». · Stonano in un sito italiano. · **media** · Pulsante Google in italiano; «Invia il link per la nuova password». · /tmp/design16/A/login@1280-dark.png
- **768** · in Recupera il riquadro è allineato a sinistra e ha due titoli («Recupera accesso» e «Password dimenticata»); non somiglia al login. · Sembra una pagina di un altro stile. · **media** · Stessa impaginazione del login e un solo titolo. · /tmp/design16/A/recupera-vuoto@768-light.png
- **1280, scuro** · una linea orizzontale attraversa il riquadro del login dietro le carte. · Sembra un errore di bordo. · **bassa** · Toglierla.
- **390** · i link «Password dimenticata?», «informativa privacy» e «Torna al login» sono alti 17 px. · Sono difficili da toccare. · **bassa** · Area toccabile di 44 px.

## Privacy e pagina inesistente (404)
- **390 e 768** · nella 404 titolo, riquadro e link partono da x=0, senza nessun margine, e mancano intestazione e menù. L'ho ricontrollato io: è confermato. · Sembra una pagina rotta. · **alta** · Margini di 16 px, logo o intestazione, e «Torna alle tue leghe» come pulsante da 44 px. · /tmp/design16/A/404@390-dark.png
- **Scuro** · «404» e i titoli d'errore sono in rosso #e03131 su #141a36: 3,78:1. Lo stesso rosso c'è in «Caricamento non riuscito» e in «Ingresso non riuscito». · Sono sotto 4,5:1. · **media** · Un rosso più chiaro solo nel tema scuro (circa #ff6b6b).
- **Tutte le larghezze** · la Privacy non ha intestazione né menù, nemmeno da utente collegato; «← Indietro» misura 73×19. A 390 la pagina è lunga 2152 px. · Ci si sente fuori dal sito. · **media** · Tenere intestazione e menù; un indice delle sezioni in cima. · /tmp/design16/A/privacy@390-light.png

## Home lega (vista da me come qa-02, membro)
- **Tutte le larghezze** · il bollino «Attiva» è giallo, cioè il colore dell'avviso, mentre altrove «Aperto» e «Disponibile» sono verdi. · I colori di stato si contraddicono. · **media** · Stato positivo sempre verde. · /tmp/design16/K/home-1280-dark.png
- **Tutte le larghezze** · in una lega già attiva compare «Prossime fasi: Funzioni di gioco disponibili dalla prossima fase». I link sono pillole a 390 e testo sottolineato a 1280. · Il testo è sbagliato per una lega già attiva e lo stile cambia con la larghezza. · **media** · Togliere la sezione a lega attiva (lo fa già «Prossimo passo»), oppure usare pulsanti uguali a ogni larghezza.
- **390** · la pagina è lunga 2467 px, con 8 righe di partecipanti e 13 righe di regolamento. · Serve troppo scorrimento. · **bassa** · Partecipanti in una fila di avatar che scorre di lato e regolamento chiuso di serie («Regolamento ▸»). · /tmp/design16/K/home-390-light.png
- **Tutte le larghezze** · ci sono termini misti: «Lock formazione», «Preset standard», «21 giornate» (altrove si dice «turni»). Inoltre «Calendario» ha il titolo fuori dalla scheda, mentre «Partecipanti» lo ha dentro. · Lingua e stile incoerenti. · **bassa** · «Blocco formazione», «Regole: standard», «21 turni»; titoli sempre nello stesso posto.
- **1280** · nella scheda «Campionati», «Serie A» va a capo e la «A» resta da sola su una riga. · È un a capo brutto. · **bassa** · Un campionato per riga, come nell'app.

## Amministrazione lega
- **768, entrambi i temi** · la pagina scorre in orizzontale: 774 px su 768. Succede anche in Fantallenatori. · La pagina «balla» di lato. · **media** · Lasciare che la colonna si restringa.
- **Scuro** · i valori bloccati della lega si leggono a fatica: 2,93:1 i campi e 2,08:1 i menù a tendina (2,68:1 nel tema chiaro). · L'admin deve poterli leggere. · **media** · Testo pieno con un lucchetto, invece di sbiadire. · /tmp/design16/A/admin@1280-dark.png
- **Tutte le larghezze** · i titoli delle sezioni hanno tre stili diversi (28/800, 20/600 dentro una scheda, legenda sul bordo); «Salva configurazione» resta spento senza spiegazione. · Gerarchia confusa. · **bassa** · Titolo sempre sopra la scheda; scrivere «Configurazione bloccata a stagione avviata».
- **390** · la «i» è 24×24, gli interruttori sono 42–44×24, e con gli invitati la pagina arriva a 4696 px. · Bersagli piccoli e troppo scorrimento. · **media** · Rendere toccabile tutta la riga; invitati compatti o divisi in pagine.

## Crea lega e unione con codice
- **Tutte le larghezze** · i paesi sono in inglese (Germany, Spain…); «Stagione 2026-2027» sembra un campo modificabile ma non lo è; «Crea lega privata» è attivo anche con 0 campionati su 3. · Testi e stati che confondono. · **bassa** · Nomi italiani; la stagione come testo semplice; pulsante spento finché non ci sono 3 campionati. · /tmp/design16/A/crea@390-dark.png
- **Tutte le larghezze** · se si invia il codice vuoto compare un grande riquadro rosso «INGRESSO NON RIUSCITO», mentre nel login l'errore è una riga da 12 px. · Gli errori hanno stili diversi. · **media** · Un solo stile: messaggio sotto il campo («Inserisci il codice invito»). · /tmp/design16/A/invito-vuoto@768-light.png

## Fantallenatori (elenco e profilo)
- **Tutte le larghezze** · la stessa pagina si chiama «Fantallenatori» nel menù, «Directory» nel percorso e «DIRECTORY FANTALLENATORI» nel titolo. · Nomi incoerenti. · **media** · «Fantallenatori» ovunque. · /tmp/design16/A/fantallenatori@1280-light.png
- **390** · nel profilo le schede escono di 4 px a destra; la colonna «Fantapunti» si vede solo scorrendo di lato, senza nessun segnale; il nome compare due volte (32 px e 51 px); i 3 riquadri numerici sono uno sotto l'altro. · Ci sono tagli e spazio sprecato. · **media** · Togliere il nome ripetuto, mettere i 3 numeri su una riga e aggiungere una sfumatura dove la tabella scorre. · /tmp/design16/A/coach@390-dark.png
- **1280** · le schede sono alte 245 px e mezze vuote; «Invita» è alto 32 px con testo da 12 px; «Solo disponibili» è una casella del browser di 13×13. · Spazio sprecato e controlli di stile diverso. · **bassa** · Righe compatte; «Invita» da 44 px; l'interruttore del sito al posto della casella.

## Profilo e preferenze notifiche
- **Tutte le larghezze** · il selettore «Chiaro / Scuro / Sistema» non ha un'etichetta visibile (l'etichetta è schiacciata a 4 px di larghezza). · Non si capisce a cosa serve. · **media** · Etichetta «Tema» sopra, come negli altri campi. · /tmp/design16/A/profilo@390-light.png
- **Tutte le larghezze** · «Elimina il mio account» è blu, come le azioni normali; «Carica avatar» è testo semplice; i titoli delle schede sono in un carattere diverso da quello del resto del sito. · Stile incoerente e azione pericolosa poco riconoscibile. · **bassa** · Pulsante rosso di pericolo; «Carica avatar» come pulsante secondario.
- **1280** · la scheda di sinistra si chiama «Centro notifiche» ma contiene le preferenze; l'unico «Salva preferenze» è in alto a destra, lontano dagli interruttori. · Non è chiaro cosa salvi. · **media** · Rinominare in «Cosa ricevere» e mettere un solo «Salva» in fondo o fisso in basso. · /tmp/design16/A/profilo-notifiche@1280-dark.png
- **390** · 34 interruttori da 44×24; «Attiva tutte» e «Disattiva tutte» alti 34 px; gli orari «Dalle / Alle» sono campi vuoti senza esempio; le icone sono emoji (🔔 usata due volte). · Bersagli piccoli e stile misto. · **bassa/media** · Cella intera toccabile, esempi «22:00» e «08:00», icone a linea come nel menù.

## Centro notifiche (campanella)
- **390** · il pannello è alto circa 380 px e mostra due notifiche e mezza; sotto resta tutto vuoto. Non c'è un link alle preferenze. · Serve troppo scorrimento dentro il pannello. · **media** · A tutto schermo a 390, al 70% dell'altezza a 1280, con un link «Impostazioni». · /tmp/design16/A/notifiche@390-light.png

## Inviti ricevuti, Domande frequenti, Segnalazioni
- Inviti ricevuti: lo stato vuoto è pulito, nessun problema.
- **Domande frequenti** · la risposta sul 75% rimanda alla «home della lega», che un admin non vede; i titoli delle sezioni sono da 14 px, diversi dagli altri titoli del sito. · **bassa** · Correggere il rimando; titoli di sezione uniformi.
- **Segnalazioni** · il testo d'esempio è bianco nel tema scuro (è la voce alta già scritta sopra); «Le tue segnalazioni» ha uno stile diverso dalle altre schede. · **bassa** · /tmp/design16/A/feedback@390-dark.png

## Rosa, scheda calciatore e Storico
- **390** · i nomi dei giocatori sono link alti 16 px (per esempio «Noé» 23×16), e il resto della riga non apre la scheda. · È difficile toccarli col dito. · **media** · Tutta la riga toccabile. · /tmp/design16/B/rosa-pari-390-light.png
- **Tutte le larghezze** · ogni ruolo è diviso in pagine da 10, quindi Difensori 11/11 ha «Pagina 1 di 2» per un solo giocatore. · La rosa non si vede tutta insieme. · **media** · Mostrare tutto il ruolo senza pagine. · /tmp/design16/B/rosa-pari-1280-dark.png
- **Tutte le larghezze** · «Media 6,66 · 25/26» è in rosso, il colore del pericolo; ci sono tre «Rosa» uno dentro l'altro (scheda del Mercato, titolo e pulsante). · Il voto sembra negativo e non si capisce dove ci si trova. · **bassa** · Grigio neutro per la stagione passata; chiamare la sezione interna «Giocatori».
- **Scheda calciatore, tutte le larghezze** · con Tab il focus esce dalla finestra ancora aperta; il nome compare due volte; c'è «Posizione provider: Midfielder»; la ✕ è un segnetto senza bordo. · Problemi di tastiera, di gerarchia e di lingua. · **media** · Tenere il focus dentro la finestra, togliere il nome ripetuto, scrivere «Centrocampista», mettere una ✕ circolare da 44 px. · /tmp/design16/B/scheda-390-dark.png
- **Storico, 390** · la tabella «Intervalli di possesso» mostra 4 colonne su 6; «Al» e «Fonte» si vedono solo scorrendo di lato, senza nessun segnale. · I dati restano nascosti. · **media** · A 390 una scheda per riga, oppure una sfumatura che faccia capire che si scorre. · /tmp/design16/B/storico-390-light.png
- **Storico, tutte le larghezze** · «Movimenti crediti» è un elenco puntato di frasi lunghe; la paginazione è diversa da quella della Rosa («Precedenti» bordato contro «Precedente» trasparente); gli orari hanno i secondi. · Stile diverso e lettura faticosa. · **media** · Righe con data, descrizione e importo a destra (verde o rosso); un solo componente di paginazione. · /tmp/design16/B/storico-1280-dark.png

## Listone («Inserimento manuale rose»)
- **1280** · il bollino «IN ROSA: QA AGENTE 2» diventa «QA AGE…». · Non si capisce di chi è il giocatore. · **media** · Colonna Stato più larga, oppure il nome della squadra su due righe.
- **390 e 1280** · i filtri dei ruoli escono dal bordo («Attaccan…») senza sfumatura. A rosa piena i «+» sono spenti senza spiegazione. La ricerca vuota non ha «Cancella ricerca». · Non si capisce che i filtri scorrono, né perché i «+» sono spenti. · **bassa** · Sfumatura sul bordo, la riga «Rosa completa: svincola per assegnare» e il pulsante «Cancella ricerca». · /tmp/design16/B/listone-390-dark.png
- **Errore simulato, 390** · compaiono insieme «Caricamento non riuscito» e «Listone vuoto», e manca «Riprova». · I due messaggi si contraddicono. · **media** · In caso di errore solo il messaggio d'errore, con «Riprova». · /tmp/design16/B/errore-rosa-390-light.png
- **Caricamento** · usa lo stesso riquadro del vuoto e dell'errore, senza indicatore di attesa. · I tre stati si confondono. · **bassa** · Spinner o righe fantasma. · /tmp/design16/B/caricamento-rosa-390-dark.png
- Già visto, ancora presente: club tagliato nel listone a 1280.

## Mercato: Asta a buste e Asta live
- **Tutte le larghezze, entrambi i temi** · la barra in alto dice «Mercato APERTO – Rosa e asta sono attive», ma sotto c'è «ASTA NON APERTA». · Le due frasi si contraddicono. · **media** · La barra deve dire lo stato vero dell'asta. · /tmp/design16/B/asta-390-light.png
- **390 e 1280** · a 390 ci sono tre file di pillole prima di un riquadro con una sola riga; a 1280 lo stesso riquadro è largo 1008 px per una riga di testo. · Troppa navigazione e troppo vuoto. · **bassa** · Riquadro vuoto centrato e stretto, con un'icona e la data della prossima sessione. · /tmp/design16/B/asta-1280-dark.png

## Mercato: Scambi
- **390, entrambi i temi** · il modulo «Nuova proposta» viene prima delle proposte; quella da gestire, con Accetta e Rifiuta, compare solo dopo circa 1100 px (la pagina è lunga 2869 px). · L'azione urgente è nascosta. · **alta** · A 390 le proposte per prime, e il modulo dietro un pulsante «Nuova proposta». · /tmp/design16/B/scambi-390-light.png
- **Tutte le larghezze** · il modulo «Controproponi» usa il riquadro del browser senza stile e caselle da 13×13 (71 caselle), mentre «Nuova proposta» ha righe da 53 px. · Due stili diversi nella stessa schermata. · **media** · Usare lo stesso componente di «Nuova proposta». · /tmp/design16/B/controproposta-390-light.png
- **Tutte le larghezze** · «Giocatori offerti» e «Giocatori richiesti» sono riquadri che scorrono dentro la pagina e sono tagliati a metà riga. · Due scorrimenti uno dentro l'altro: col dito si scorre male. · **media** · Un ruolo alla volta, con schede P/D/C/A. · /tmp/design16/B/nuova-proposta-1280-light.png
- **Tutte le larghezze** · «Annulla», che ritira la proposta, è largo quanto tutta la scheda e pesa più di Accetta e Rifiuta; c'è un «1» in corsivo senza etichetta; i filtri selezionati hanno tre stili diversi (sfumatura viola, blu pieno, azzurro). · Gerarchia sbagliata e stili incoerenti. · **media** · «Ritira proposta» piccolo e rosso; etichetta «Pagato 1»; un solo stile per i filtri selezionati. · /tmp/design16/B/scambi-1280-dark.png
- **Errore** · «Proposte non disponibili» mostra il testo grezzo del server. · Il messaggio non è chiaro. · **bassa** · Un messaggio fisso in italiano, con «Riprova».

## Mercato: Svincolati
- **Tutte le larghezze** · /svincolati e /svincoli mostrano «Svincolati non aperti», nessuna scheda del Mercato è accesa, e l'avviso della Rosa rimanda proprio agli svincolati. · Si arriva in una pagina fuori dalla navigazione e chiusa. · **media** · Togliere il rimando o dire quando aprono (decisione di Rosario). · /tmp/design16/B/svincolati-1280-dark.png

## Formazione
- **768 e 1280, entrambi i temi** · la barra delle azioni in fondo copre la scelta del «Modulo» appena si apre la pagina. · Una scelta principale resta nascosta. · **media** · Spazio sotto la barra pari alla sua altezza, oppure il modulo più in alto. · /tmp/design16/C/02-formazione-1280-chiaro.png
- **390** · la barra delle azioni occupa 166 px su 844 e copre l'elenco «Seleziona calciatore». · Resta poco spazio per scegliere. · **media** · Fisso solo «Salva formazione»; le altre 4 azioni in «Altre azioni». · /tmp/design16/C/04-formazione-scelta-titolare-390-chiaro.png
- **Turno concluso** · 5 pulsanti tutti spenti, e «Salva bozza» compare solo qui. · Ingombro inutile. · **bassa** · Nascondere la barra sui turni conclusi.
- **Tutte le larghezze** · l'elenco per scegliere titolare o panchinaro non si chiude con Esc; i pulsanti a scelta della finestra «formazione migliore» hanno il bordo di focus del browser e non l'anello del sito. · Uso con la tastiera incoerente. · **bassa** · Chiusura con Esc e un solo stile di focus. · /tmp/design16/C/03-formazione-finestra-migliore-390-chiaro.png
- **1280** · sotto la Panchina restano circa 900 px vuoti accanto a una Tribuna di 25 righe; a 390 la pagina è lunga 4627 px. · Spazio sprecato da una parte, troppo scorrimento dall'altra. · **bassa** · Tribuna su due colonne a 1280 e chiusa di serie a 390. · /tmp/design16/C/01-formazione-390-scuro.png

## Turni
- **390** · «Risultato non ancora calcolato» è ripetuto due volte in ogni scheda. Gli avatar sono diversi (cerchio blu vuoto per QA Agente 8, «Q» oppure «QA»). · Ripetizioni e incoerenza. · **bassa** · La frase una volta sola; stesse iniziali ovunque. · /tmp/design16/C/05-turni-calendario-390-chiaro.png
- **768** · i turni europei sono su una sola colonna, con loghi da circa 16 px. · Spazio sprecato. · **bassa** · Due colonne di partite da 768 in su. · /tmp/design16/C/06-turni-europei-768-scuro.png
- Già visti, ancora presenti: «Aggiornato · ultimo aggiornamento» e «Calendario fantallenatori» ripetuto.

## Scontro diretto
- **768, entrambi i temi** · la pagina scorre in orizzontale: 797 px su 768, perché il secondo campo esce dallo schermo. · La pagina «balla» di lato. · **media** · Sotto circa 900 px le due squadre una sotto l'altra.
- **Tutte le larghezze** · i panchinari entrati compaiono due volte, in «Entrati dalla panchina» e in «Panchina»; a 390 la pagina è lunga 4540 px. · Ripetizione e lunghezza. · **media** · Mostrarli una volta sola, con il segno «Entrato per…». · /tmp/design16/C/07-scontro-390-scuro.png
- **390** · i nomi cliccabili sono alti 24 px, e i nomi in campo sono tagliati («G. Gudmunds…»). Quando lo scontro non esiste il pulsante dice «Ricarica», nella Partita invece «Riprova». · Bersagli piccoli e termini diversi. · **bassa** · Riga intera toccabile; «Torna ai turni» quando lo scontro o la partita non esiste.

## Dettaglio Partita
- **Chiaro, tutte le larghezze** · il «×2» nel bollino degli eventi in campo è #0b162b su prato #1f8a63, cioè 3,55:1, a 9,6 px. · Non si legge. · **media** · Numero bianco, oppure un fondo chiaro sotto il numero.
- **Tutte le larghezze** · il percorso è «Le mie leghe…»; i titoli delle squadre sono da 20,8 o 18,72 px secondo lo stato della partita; «Torna ai turni» è 91×19. · Incoerente. · **bassa** · Stesso percorso e stessi titoli; link da 44 px.
- **390** · la pagina è lunga 4603 px. · Serve troppo scorrimento. · **bassa** · Una scheda «Como | Juventus» al posto di due blocchi in fila. · /tmp/design16/C/09-partita-390-chiaro.png

## Classifica
- **1280** · i numeri sono allineati a sinistra in colonne molto larghe; c'è «RANKING LEGA» in inglese; sul podio ci sono abbreviazioni dense («GF:GS 6:0»). · Si legge peggio e c'è una parola inglese. · **bassa** · Numeri a destra, colonne più strette, «Classifica completa». · /tmp/design16/C/11-classifica-1280-chiaro.png

## Pannello operatore
- **Tutte le larghezze** · Storico stagioni non ha una voce di menù: si trova in fondo al Listone (y=1745 su 2546). · È difficile da trovare. · **media** · Una voce di menù propria (decisione di Rosario). · /tmp/design16/C/18-admin-storico-stagioni-1280-chiaro.png
- **768** · in Job la pagina scorre in orizzontale (786 px su 768); i titoli da 24 px vanno su 3 righe; la pagina è lunga 8038 px (9053 px a 390). · Si rompe e si legge male. · **media** · Una colonna sotto 1000 px e titoli da 18–20 px. · /tmp/design16/C/16-admin-job-768-chiaro.png
- **Scuro** · in Utenti e Leghe il bordo del campo di ricerca è #262e52 su #0a0f22, cioè 1,4:1, e il campo non ha testo d'esempio. · Il campo quasi non si vede. · **media** · Bordo che arrivi almeno a 3:1 e un testo d'esempio. · /tmp/design16/C/13-admin-utenti-390-scuro.png
- **Tutte le larghezze** · «Elimina» ha tre stili diversi (rosso piccolo, trasparente, rosso pieno); le schede sono di due tipi (40 o 45 px); ci sono nomi misti («fixture», «override», «provider», «dall'AI» accanto a «IA»); l'interruttore «Centro notifiche» è ambiguo. · Incoerenza. · **bassa** · Un solo stile di pericolo e di schede, tutto in italiano, un lucchetto con la scritta «sempre attivo». · /tmp/design16/C/20-admin-turni-768-scuro.png
- Già visti, ancora presenti: percorso «Operazioni» sotto 44 px, margine di 8 px, titoli di sezione non uniformi, «Leghe» / «Leghe globali», legenda in cima ai Turni.

---

## Le 10 cose più importanti
1. Testo d'esempio dei campi bianco nel tema scuro, in Accesso, Registrazione e Segnalazioni: sembra già scritto (alta).
2. Pagina 404 senza margini né intestazione a 390 e 768 (alta).
3. Scambi a 390: la proposta da gestire è sotto il modulo, a circa 1100 px (alta).
4. Rosso d'errore #e03131 nel tema scuro a 3,78–4,21:1, in tutte le pagine (media, ma è dappertutto).
5. Scorrimento orizzontale a 768 in Amministrazione, Fantallenatori, Scontro diretto e Job (media).
6. Barra delle azioni della Formazione: copre il Modulo a 768 e 1280 e occupa il 20% dello schermo a 390 (media).
7. Errori, stati vuoti e stati di caricamento con stili diversi: riga da 12 px, riquadro rosso, testo grezzo del server, «vuoto» e «errore» insieme, nessun «Riprova» (media).
8. Percorsi e nomi incoerenti: Leghe / Le mie leghe / Pannello / Operazioni, Directory / Fantallenatori, giornate / turni (media).
9. Bersagli piccoli a 390: nomi dei giocatori (16–24 px), campanella, interruttori 44×24, link «Indietro» e «Torna…» (media).
10. Colori di stato incoerenti: «Attiva» giallo, media della stagione passata in rosso, «Elimina account» blu, tre stili per il filtro selezionato (media).

## Stile da unificare in tutto il sito
- **Margini:** 16 px ai lati a 390 su tutte le pagine (pannello compreso). Spazi verticali fissi: per esempio 24 px fra le sezioni e 16 px dentro le schede.
- **Titoli:** un solo schema. Pagina 40 px (32 a 390); sezione 28/800 sempre sopra la scheda; titolo dentro la scheda 20/700. Niente legende sul bordo, niente titoli da 12–14 px.
- **Pulsanti:** tre tipi soli (principale, secondario, pericolo), alti 44 px a 390. Il tipo «piccolo» da 32 px solo a 1280 e mai come azione principale. «Elimina», «Ritira» ed «Elimina account» sempre rossi. «Esci» e «Carica avatar» come pulsanti veri.
- **Colori di stato:** verde = positivo o attivo; ambra = attenzione; rosso = errore o pericolo; grigio = neutro o storico. Rosso di testo più chiaro nel tema scuro (≥ 4,5:1). Testo d'esempio dei campi sempre grigio tenue. Bordi dei campi ≥ 3:1.
- **Errori, vuoti, caricamento:** un componente per ciascuno. Errore vicino al campo nei moduli; errore di pagina con titolo, frase italiana e «Riprova»; vuoto con un'azione per uscire («Cancella ricerca», «Nuova proposta»); caricamento con spinner o righe fantasma.
- **Filtri e schede:** un solo stile per il selezionato (la sfumatura del menù); stessa altezza, 44 px; sfumatura sul bordo quando scorrono.
- **Tabelle:** numeri allineati a destra; a 390 una scheda per riga oppure una sfumatura di scorrimento; un solo componente di paginazione («Precedente / Successiva»); niente pagine sotto le 15 righe.
- **Schede (card):** raggio 24 px con la stessa ombra (oggi ci sono 16, 20 e 24, con o senza ombra).
- **Caselle e interruttori:** sempre quelli del sito, mai le caselle del browser da 13 px; riga intera toccabile.
- **Parole:** «Fantallenatori», «turno» (non «giornata»), «Blocco» (non «Lock»), nessun inglese (provider, preset, ranking, reset, fixture, override, AI → IA).
- **Icone:** una per voce di menù, tutte a linea; niente emoji nelle preferenze.
- **Percorso in alto:** sempre «Leghe › nome lega › pagina»; nel pannello sempre «Operazioni › pagina».

## Proposte «più orizzontale» (da valutare, non decise)
- A 390: partecipanti della Home in una fila di avatar che scorre di lato; i 4 riquadri numerici degli Scambi su una riga che scorre; i 3 numeri del profilo allenatore su una riga; una scheda «Squadra A | Squadra B» nella Partita.
- A 768: due colonne di partite nei Turni europei.
- A 1280: Tribuna su due colonne accanto alla Panchina; nello Storico «Movimenti crediti» accanto a «Intervalli»; in Amministrazione «Stato stagione» e «Mercato» affiancati; Fantallenatori a righe compatte o su 4 colonne basse.

## Cose che vanno bene e non vanno toccate
- Nessuno scorrimento orizzontale a 390 su tutte le pagine (i casi sono solo a 768).
- Le correzioni recenti tengono: nomi in campo leggibili, un solo «Prossimo blocco», contatore delle mosse, turni europei interi a 390, V·N·P in classifica, ambra «attenzione» del tema chiaro.
- L'intestazione a 390 ha tutti i bersagli da 44×44; il cassetto del menù è chiaro e la voce attiva si vede bene.
- Il focus da tastiera si vede quasi ovunque (anello di 3 px), e c'è «Salta al contenuto principale».
- Le finestre di conferma si chiudono con Esc e tengono il focus dentro; la finestra «formazione migliore» spiega bene le due scelte.
- Le due colonne a 1280 di Scambi, Rosa, preferenze notifiche, campi di Amministrazione e Home lega sono il modello giusto per il «più orizzontale».
- La Carriera nella scheda del calciatore (schede a 390, tabella a 1280), il login a 1280, i pulsanti principali sfumati (4,9–5,6:1), le FAQ a fisarmonica, gli stati vuoti di Inviti e Segnalazioni, il Riepilogo e la Versione app del pannello.

## Non verificato e perché
- Asta a buste, Asta live e Svincolati con una sessione aperta: oggi su dev non ce ne sono, e aprirne una cambierebbe i dati.
- Giocatori bloccati o indisponibili in un turno in corso: il turno 13 inizia il 4/12.
- Lega QA-PREP-DISPARI: vista solo per lo stato vuoto degli Scambi, non per Formazione e Turni.
- Hover: non misurato.
- Stati di caricamento: quasi sempre troppo rapidi per vederli; nella Rosa e negli Scambi sono stati simulati nel browser.
- Pulsante Google: è un riquadro di Google, il suo interno non si può misurare.