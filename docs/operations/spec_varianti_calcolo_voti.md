# Specifica: varianti del calcolo voti configurabili per lega (richiesta di Rosario, 4/12/2026)

Stato: **realizzata sul ramo di lavoro il 5/12/2026** (backend, contratti, sito, app; descrizione in `docs/api/fantasy_ratings.md`, sezione «Varianti del calcolo voti scelte dalla lega»). Da provare su dev prima del via di Rosario. **Rosario (4/12): entra nella 1.6**; l’APK finale si costruisce dopo.
Punto di partenza nel codice: `backend/src/fantasy_ratings/` (`config.py`, `variant_rules.py`,
`formula.py`, `stricter_formula.py`, `simulation.py`), `docs/api/fantasy_ratings.md` e il
«Ricalcola turno con formula a scelta» già esistente (beta-v0.2, variante C).

## Richieste
1. **Funzione di configurazione di lega:** la lega ha una *variante di calcolo voti*. Alla creazione
   dell'ultima/le nuove leghe l'amministratore la sceglie. Oggi le varianti sono 2; nella scelta devono
   essere **descritte nel dettaglio** (nome, spiegazione in italiano semplice, cosa cambia).
2. **Le varianti stanno in una tabella del database**, non nel codice: aggiungerne una nuova non deve
   richiedere una modifica al codice (codice, nome, descrizione/dettagli, ordine, attiva sì/no, e il
   riferimento alla regola di calcolo; se la regola vive nel codice, la tabella ne contiene la chiave
   che la seleziona, e un'altra variante con la stessa regola/parametri si aggiunge solo con una riga).
3. **Leghe esistenti:** tutte impostate di default sulla **variante C** (migrazione dati; aggiornare
   `backend/tests/integration/database/test_migrations.py` con la nuova ultima migrazione).
4. **Modifica della variante dopo la scelta:** l'amministratore può cambiarla. Nella modifica deve
   scegliere se **ricalcolare tutte le partite già finite** oppure **solo dalle successive**.
5. Sito e app mobile: scelta nella creazione lega e modifica in Amministrazione lega, con testi
   dettagliati letti dalla tabella; contratti in `packages/contracts`.

## Regole di lavoro
- Test seri (ricalcolo, anche «dalle successive», migrazione, lega esistente → variante C).
- Nessuna pubblicazione sul pilota senza il via esplicito di Rosario; il calcolo dei voti è il cuore
  del gioco: prima prova su dev, poi chiedere il via.
- Nessun segreto nei rapporti.
