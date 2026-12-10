# Registro degli incidenti del pilota

Stato al 10/12/2026. Una riga per ogni incidente: un servizio fermo, dati sbagliati per più
leghe, un fornitore che non risponde. I problemi che non sono ancora chiusi stanno anche in
[`blocchi_aperti.md`](./blocchi_aperti.md).

Fonte delle righe di oggi: il diario [`coordinamento_sessione.md`](./coordinamento_sessione.md),
sezioni 12 e 13 (8-10/12/2026). Quello che il diario non dice è scritto «da verificare».

> **Nota del 10/12/2026 (Rosario):** i fermi di Railway (INC-001..004) dipendono dai limiti del
> piano Railway; Railway avvisa già Rosario per email. Si gestiscono dal piano, non con lavori sul codice.

## Come si aggiunge un incidente

1. Si aggiunge una riga **in fondo** alla tabella, con il numero dopo l'ultimo (`INC-006`, `INC-007`, …).
2. Data e ora sempre in **UTC**, come chiede il flusso del ticket in
   [`pilot_support_process.md`](./pilot_support_process.md). Se l'ora è stimata si scrive «circa».
3. La **priorità** segue la tabella di `pilot_support_process.md`:
   - **P0:** servizio indisponibile per tutte le leghe, dati o segreti esposti, perdita ampia di dati;
   - **P1:** punteggio o mercato sbagliato in una lega, oppure una funzione importante bloccata;
   - **P2:** servizio più lento o dati sportivi in ritardo, ma c'è un modo per andare avanti e nessun risultato sbagliato definitivo;
   - **P3:** domanda, difetto di aspetto, richiesta non bloccante.
4. Si scrivono solo fatti controllati. Un dato che manca si scrive «da verificare», non si indovina.
5. Niente password, chiavi, token o dati personali dei tester.
6. Per P0 e P1 il processo propone un'analisi a freddo entro due giorni lavorativi
   (`pilot_support_process.md`, «Chiusura»): l'esito si scrive nella colonna «Causa».
7. Stato: **aperto** (ancora in corso), **chiuso** (servizio tornato) oppure
   **chiuso, causa non trovata**.

## Incidenti

| Id | Data e ora (UTC) | Durata | Servizi colpiti | Priorità | Come è stato scoperto | Cosa si è fatto | Causa | Stato |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| INC-001 | 08/12/2026, 19:25 | circa 1 ora (fino alle 20:26) | Railway: tutti i servizi di dev, pilota e produzione, database compresi (deploy `REMOVED`, nessuno attivo) | P0 | Non scritto nel diario: da verificare | Rosario ha pagato e ha riavviato i servizi alle 20:26. Dati intatti, le prove sono ripartite. Promemoria del diario: controllare in Railway metodo di pagamento e scadenze, perché senza pagamento si spegne tutto | Un pagamento a Railway da fare, senza nessun avviso prima dello spegnimento (Rosario, 8/12) | Chiuso |
| INC-002 | 09/12/2026, circa 07:13 | circa 50 minuti (ripartiti alle 08:02) | Railway: dev e pilota. Su dev il deploy di `main` delle 06:54 era `REMOVED` alle 07:12, senza un deploy dopo | P0 | Non scritto nel diario: da verificare | Servizi ripartiti alle 08:02 (su dev: nuova distribuzione di `e2413cee`); chi li ha riavviati è da verificare. Dopo: Rosario ha chiesto di non fargli più domande su Railway; la sessione di coordinamento controlla lei lo stato dei servizi prima di ogni passo su `pilota` | Non trovata. Il fermo era comune a dev e pilota, quindi non dipende dai push su `main` | Chiuso, causa non trovata |
| INC-003 | 09/12/2026, circa 17:02 | Da verificare (prima del terzo passo su `pilota`, finito alle 21:55-21:56, pilota aveva 6 servizi stabili) | Railway: dev e pilota, «fermo simile» a INC-004 (tutti i servizi, deploy `REMOVED`) | P0 | Non scritto nel diario: da verificare | Non scritto nel diario: da verificare chi ha riavviato e a che ora | Non trovata | Chiuso, causa non trovata |
| INC-004 | 10/12/2026, circa 04:15 | circa 1 ora e 30 minuti (pilota di nuovo su alle 05:44-05:45) | Railway: tutti i servizi di pilota e di dev (deploy `REMOVED`) | P0 | Visto dalla sessione di coordinamento (Claude) nel giro della notte e della mattina del 10/12 | 05:43: riavviati Postgres e Redis di pilota (sessione di coordinamento). 05:44-05:45: rilanciati tutti e 6 i servizi di pilota (api, web, worker, beat, Postgres, Redis), tutti `SUCCESS` sullo stesso commit `e696519d`. Rosario ha confermato di aver rilanciato lui tutti i servizi alle 05:44. Dev di nuovo senza servizi spenti (chi l'ha riavviato: da verificare) | Non trovata. Il diario nota che ogni ripartenza dura circa 9-10 ore | Chiuso, causa non trovata |
| INC-005 | 10/12/2026, mattina (ora da verificare) | fino a circa 08:05 | SportAPI7 (formazioni probabili e assenti): risposta 429 «MONTHLY quota exceeded… plan BASIC». Il worker di pilota non stava facendo chiamate (`requests_made: 0`). Finché la quota non è tornata le probabili erano solo stime, e il legame manuale di Chuki è stato rimandato | P2 | Prova di sola lettura della sessione di coordinamento (1 chiamata, rosa del Werder Brema) | Verso le 08:05 la quota è tornata: Rosario ha un piano suo da 15.000 chiamate al mese; una chiamata di prova a `/team/2534/players` ha risposto 200 | Quota mensile del fornitore finita. Chi l'ha consumata: non trovato | Chiuso |

## Note

- INC-001, INC-002, INC-003 e INC-004 hanno fermato tutte le leghe del pilota: per questo sono P0.
  Il problema dei fermi ripetuti (INC-002, INC-003, INC-004, causa non trovata) è aperto in
  [`blocchi_aperti.md`](./blocchi_aperti.md). Dopo il riavvio delle 05:45 del 10/12 il diario non
  registra altri fermi: all'ultimo passo su `pilota` (circa 14:35 UTC del 10/12) pilota era sano.
- Il diario cita anche un fermo del 23/11 («piano Railway»), senza altri dettagli: da verificare se
  va aggiunto come riga.
