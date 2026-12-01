import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { countryNameIt, providerPositionLabel } from "./displayNames.ts";

describe("posizione del calciatore in italiano (verifica grafica 1/12)", () => {
  it("traduce le quattro posizioni del fornitore", () => {
    assert.equal(providerPositionLabel("Goalkeeper"), "Portiere");
    assert.equal(providerPositionLabel("Defender"), "Difensore");
    assert.equal(providerPositionLabel("Midfielder"), "Centrocampista");
    assert.equal(providerPositionLabel("Attacker"), "Attaccante");
  });

  it("non guarda maiuscole e spazi, e lascia com'è un valore sconosciuto", () => {
    assert.equal(providerPositionLabel("  midfielder "), "Centrocampista");
    assert.equal(providerPositionLabel("Sweeper"), "Sweeper");
    assert.equal(providerPositionLabel(null), "");
    assert.equal(providerPositionLabel(undefined), "");
  });
});

describe("paese del campionato in italiano (verifica grafica 1/12)", () => {
  it("traduce i paesi dei campionati del progetto", () => {
    assert.equal(countryNameIt("Germany"), "Germania");
    assert.equal(countryNameIt("Spain"), "Spagna");
    assert.equal(countryNameIt("England"), "Inghilterra");
    assert.equal(countryNameIt("Italy"), "Italia");
    assert.equal(countryNameIt("France"), "Francia");
    assert.equal(countryNameIt("Europe"), "Europa");
  });

  it("un paese non in mappa torna col nome originale", () => {
    assert.equal(countryNameIt("Brazil"), "Brazil");
    assert.equal(countryNameIt(""), "");
    assert.equal(countryNameIt(null), "");
  });
});
