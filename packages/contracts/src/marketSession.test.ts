import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pickCurrentMarketSession } from "./marketSession.ts";

type Row = { id: string; status: "scheduled" | "open" | "closed" | "resolved"; opensAt: string };
const row = (id: string, status: Row["status"], opensAt: string): Row => ({ id, status, opensAt });

describe("sessione di mercato mostrata (difetto 12.13 dell'8/12)", () => {
  it("una busta risolta di oggi vince su una vecchia sessione chiusa mai risolta", () => {
    const rows = [
      row("nuova", "resolved", "2026-12-08T12:00:00Z"),
      row("vecchia", "closed", "2026-11-19T12:00:00Z"),
    ];
    assert.equal(pickCurrentMarketSession(rows)?.id, "nuova");
  });

  it("la sessione aperta ha sempre la precedenza", () => {
    const rows = [
      row("risolta", "resolved", "2026-12-08T12:00:00Z"),
      row("aperta", "open", "2026-12-01T12:00:00Z"),
    ];
    assert.equal(pickCurrentMarketSession(rows)?.id, "aperta");
  });

  it("tra due chiuse sceglie la più recente, anche se l'elenco arriva in disordine", () => {
    const rows = [
      row("a", "closed", "2026-11-19T12:00:00Z"),
      row("b", "closed", "2026-12-02T12:00:00Z"),
    ];
    assert.equal(pickCurrentMarketSession(rows)?.id, "b");
  });

  it("senza sessioni attive o concluse usa la prima (programmata); elenco vuoto → null", () => {
    assert.equal(
      pickCurrentMarketSession([row("p", "scheduled", "2026-12-20T12:00:00Z")])?.id,
      "p",
    );
    assert.equal(pickCurrentMarketSession([]), null);
  });
});
