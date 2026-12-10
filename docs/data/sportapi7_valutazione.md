# SportAPI7: cosa usiamo e cosa no (10/12/2026)

Fornitore: SportAPI7 su RapidAPI (`sportapi7.p.rapidapi.com`), piano Pro di Rosario: 15.000 chiamate al mese, 20 al secondo.
Decisione di Rosario (10/12): «se hai bisogno di dati in più, possiamo adesso utilizzare anche questo provider».
Fonte delle valutazioni: i due dossier che Rosario ha passato (panoramica e catalogo calcio) e chiamate di prova vere.

## Già in uso

| Uso | Endpoint | Dove nel codice |
|---|---|---|
| Formazioni probabili, assenti, dubbi | `/event/{id}/lineups`, `/team/{id}/events/next/0`, `/team/{id}/players` | `sports_data/predicted/sportapi_*` |
| Secondo parere sui gol (nuovo, 10/12) | `/event/{id}/incidents` | `sports_data/quality/scan.py` (`_with_sportapi_opinion`) |

## Secondo parere sui gol (10/12)

Problema trovato: due partite avevano la cronologia diversa dal risultato.

- **Alavés–Espanyol 2-2** (evento SportAPI7 16462485): SportAPI7 ha 4 gol (11' Boyé rig., 43' Riedel, 76' R. Fernández, 90+4' Toni Martínez rig.). La nostra cronologia non ha il gol del 90+4', quindi conta 1-2. **Da verificare:** se manca anche nel punteggio fantasy, Toni Martínez ha perso il +3.
- **Barcellona–Celta 4-1** (evento 16462494): SportAPI7 ha 5 gol (42', 57', 68', 81' casa; 89' ospiti) e al 4' solo un rigore concesso dal VAR. Da noi c'è un gol senza marcatore al 5', quindi la cronologia conta 5-1.

Cosa fa ora la piattaforma:

1. Nuovo controllo qualità `goal_score_mismatch` («Gol diversi dal risultato»): per le partite finite (FT/AET, non i rigori) degli ultimi 14 giorni confronta i gol della cronologia, contati come li conta il sito, con il risultato ufficiale. Segnala anche i gol senza squadra.
2. Per ogni segnalazione nuova chiede **una sola volta** a SportAPI7 i gol della partita (massimo 10 chiamate per controllo) e li mette nei dettagli (`details.sportapi`: risultato, se coincide col finale, elenco gol). Alla scansione dopo riusa quel dato, senza nuove chiamate.
3. La riga «Fine partita» della cronologia (sito subito, app dal prossimo APK) mostra il **risultato ufficiale**, non il conteggio della cronologia.

Il controllo non corregge niente da solo: l'operatore guarda e decide.

Correzione della causa probabile (10/12): un evento VAR di annullamento non toglie più un gol che il risultato del fornitore conta ancora (`normalization/disallowed.py`, `team_goals`). Se dopo gli annullamenti una squadra ha meno gol del risultato, tornano validi i suoi gol annullati più recenti, quanti ne mancano. Vale solo a partita finita: in diretta l'annullamento vale subito, come prima. Non ho potuto leggere i dati veri della partita da qui (accesso a dev bloccato): la causa è dedotta dal rapporto QA («due gol annullati dal VAR») e da SportAPI7 («goalAwarded» al 90+8').

Sul punteggio: il voto prende per ogni calciatore il valore più alto tra statistiche del fornitore e cronologia (`event_bonus_counts` / `bonus_input_from_stat`). Se le statistiche di API-Football contano il gol di Toni Martínez, il +3 c'era già; non verificato sui dati.

## Giocatori mancanti dalle rose (10/12)

Nuovo controllo qualità `predicted_player_not_in_roster` («Giocatori non trovati in rosa»): per le partite non ancora iniziate guarda l'ultima formazione probabile e segnala chi non ha un nostro calciatore collegato (nome, squadra, numero, titolare/panchina/assente). Gravità «attenzione» se c'è un titolare, se no «informazione». Si chiude da sola a partita iniziata. Nessuna chiamata in più a SportAPI7: usa le formazioni già salvate. Casi noti: Vušković, Ebosse, Palmisani, Siwe, Cissokho, Faivre.

## Utili, non ancora fatti

- Voti SportAPI7: solo come confronto, non per il punteggio.

## Non ora / non servono

- Mappa dei tiri, heatmap, andamento, telecronaca: non ora.
- Quote, TV, media, altri sport: non servono.

## Attenzioni

- Licenza per uso commerciale non verificata (soprattutto statistiche, voti, foto).
- Le formazioni sono arrivate fino a 80 ore prima della partita (il dossier dice circa 1 ora).
- Stima d'uso formazioni: circa 3.000 chiamate al mese (stima mia, non un conteggio).
