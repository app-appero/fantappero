import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { creditsLabel } from "../../../../packages/contracts/src/tradeReplacement.ts";
import { countWithNoun } from "../../../../packages/contracts/src/plural.ts";

/**
 * Singolare e plurale delle etichette con un numero (corsa notturna 1/12 → 2/12): «1 crediti» nell'asta
 * e «1 selezionati» nelle notifiche dell'operatore. I test leggono i sorgenti delle schermate (le finestre
 * di React Native non girano in `node:test`) e provano le funzioni condivise con il sito.
 */
const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");

describe("asta: «1 credito», «2 crediti» (mai «1 crediti»)", () => {
  it("creditsLabel dei contratti accorda la parola", () => {
    assert.equal(creditsLabel(0), "0 crediti");
    assert.equal(creditsLabel(1), "1 credito");
    assert.equal(creditsLabel(2), "2 crediti");
    assert.equal(creditsLabel(250), "250 crediti");
  });

  it("l'asta live usa creditsLabel in tutti i punti (prezzo attuale, rilanci, lotti venduti, scambio, candidati)", () => {
    const live = read("./AuctionLiveScreen.tsx");
    assert.match(live, /creditsLabel,/);
    assert.ok(live.includes("Prezzo attuale: {creditsLabel(currentLot.currentAmountCredits)}"));
    assert.ok(live.includes("{raise.fantasyTeamName}: {creditsLabel(raise.amountCredits)}"));
    assert.ok(live.includes("${creditsLabel(lot.currentAmountCredits)})"));
    assert.ok(live.includes("per {creditsLabel(pendingSwap.amountCredits)}, ma la tua rosa"));
    assert.ok(live.includes("{creditsLabel(candidate.purchaseCredits)}"));
    assert.ok(!/[}0-9] crediti/.test(live.replace(/\/\/.*$/gm, "")), "niente numero + «crediti» scritto a mano");
  });

  it("il tavolo dell'asta live, le buste chiuse e il pannello dell'operatore fanno lo stesso", () => {
    const table = read("./auction-live/LiveAuctionTable.tsx");
    assert.ok(table.includes("{creditsLabel(currentLot.currentAmountCredits)}"));
    assert.match(table, /import \{[^}]*creditsLabel[^}]*\} from "@fantappero\/contracts"/);
    const bids = read("./auction/AuctionBidPanel.tsx");
    assert.ok(bids.includes("creditsLabel(balance)") && bids.includes("{creditsLabel(bid.amountCredits)}"));
    const admin = read("./auction/AuctionAdminPanel.tsx");
    assert.ok(admin.includes("assegnato per ${creditsLabel(outcome.amountCredits ?? 0)}"));
    for (const [name, source] of [["tavolo", table], ["buste", bids], ["operatore", admin]] as const) {
      assert.ok(!/\$\{[^}]*\} crediti|\} crediti</.test(source), `${name}: niente «N crediti» scritto a mano`);
    }
  });
});

describe("notifiche dell'operatore e asta live: «1 selezionato», «2 selezionati»", () => {
  it("countWithNoun accorda la parola", () => {
    assert.equal(countWithNoun(0, "selezionato", "selezionati"), "0 selezionati");
    assert.equal(countWithNoun(1, "selezionato", "selezionati"), "1 selezionato");
    assert.equal(countWithNoun(2, "selezionato", "selezionati"), "2 selezionati");
  });

  it("il piede degli utenti scelti e la lista di chiamata usano countWithNoun", () => {
    const notifications = read("./admin/AdminNotificationsScreen.tsx");
    assert.ok(notifications.includes('countWithNoun(selected.size, "selezionato", "selezionati")'));
    assert.ok(!notifications.includes("} selezionati`"), "niente «N selezionati» scritto a mano");
    const queue = read("./auction-live/LiveSessionConfigForm.tsx");
    assert.ok(queue.includes('countWithNoun(queueAthleteIds.length, "selezionato", "selezionati")'));
    assert.ok(!queue.includes("} selezionati ·"));
  });
});
