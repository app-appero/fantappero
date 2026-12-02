import { describe, expect, it } from "vitest";
import {
  notificationLeagueToActivate,
  notificationPathForSession,
  resolveNotificationDestination,
  resolveNotificationExternalLink,
} from "./notificationDestination";

describe("resolveNotificationDestination", () => {
  it("manda l'invito di lega agli inviti ricevuti", () => {
    expect(
      resolveNotificationDestination({
        title: "Nuovo invito a una lega",
        deepLink: "/inviti",
      }),
    ).toBe("/inviti");
  });

  it("usa il titolo se il deep link manca", () => {
    expect(
      resolveNotificationDestination({
        title: "Nuovo invito a una lega",
        deepLink: null,
      }),
    ).toBe("/inviti");
  });

  it("manda gli esiti degli svincolati alla pagina svincolati (QA 19-20/11)", () => {
    expect(
      resolveNotificationDestination({
        title: "Svincolato aggiudicato",
        deepLink: "/svincolati?lega=abc",
      }),
    ).toBe("/svincolati?lega=abc");
    for (const title of [
      "Svincolato aggiudicato",
      "Svincolato perso",
      "Spareggio svincolati aperto",
      "Spareggio svincolati annullato",
    ]) {
      expect(resolveNotificationDestination({ title, deepLink: null })).toBe("/svincolati");
    }
  });

  it("manda gli admin di lega alla scheda «Partite spostate» dell'Amministrazione lega", () => {
    expect(
      resolveNotificationDestination({
        title: "Partite spostate: scegli cosa fare",
        deepLink: "/lega/amministrazione?lega=lega-a&vai=partite-spostate",
      }),
    ).toBe("/lega/amministrazione?lega=lega-a&vai=partite-spostate");
    // Senza link nel payload: stessa pagina, con l'ancora alla scheda.
    expect(
      resolveNotificationDestination({
        title: "Partite spostate: scegli cosa fare",
        deepLink: null,
      }),
    ).toBe("/lega/amministrazione?vai=partite-spostate");
  });

  it("ignora un link esterno", () => {
    expect(
      resolveNotificationDestination({
        title: "Avviso",
        deepLink: "https://example.com/inviti",
      }),
    ).toBeNull();
  });
});

describe("notificationLeagueToActivate (Rosario 21/11)", () => {
  const session = { activeLeagueId: "lega-b", leagues: [{ id: "lega-a" }, { id: "lega-b" }] };

  it("la lega di ?lega= quando è un'altra lega dell'utente", () => {
    expect(notificationLeagueToActivate("/mercato?scambio=p-1&lega=lega-a", session)).toBe("lega-a");
    expect(notificationLeagueToActivate("/turni/scontro/slot-1?lega=lega-a", session)).toBe("lega-a");
    expect(notificationLeagueToActivate("/?lega=lega-a#home", session)).toBe("lega-a");
  });

  it("nessun cambio con la lega già attiva, senza ?lega= o con una lega non dell'utente", () => {
    expect(notificationLeagueToActivate("/formazione?lega=lega-b", session)).toBeNull();
    expect(notificationLeagueToActivate("/inviti", session)).toBeNull();
    expect(notificationLeagueToActivate("/classifica?lega=lega-lasciata", session)).toBeNull();
    expect(notificationLeagueToActivate("https://example.com/?lega=lega-a", session)).toBeNull();
  });
});
describe("notificationPathForSession (Rosario 29/11: lega eliminata o lasciata → Home)", () => {
  const session = { leagues: [{ id: "lega-a" }, { id: "lega-b" }] };

  it("lega della notifica tra quelle dell'utente: l'indirizzo resta quello di prima", () => {
    for (const path of [
      "/mercato?scambio=p-1&lega=lega-a",
      "/formazione?lega=lega-a",
      "/turni/scontro/slot-1?lega=lega-b",
      "/classifica?lega=lega-b",
      "/lega/amministrazione?lega=lega-a",
      "/rosa?sostituto=1&lega=lega-a",
    ]) {
      expect(notificationPathForSession(path, session)).toBe(path);
    }
  });

  it("lega che non c'è più o non è dell'utente: la Home", () => {
    for (const path of [
      "/mercato?scambio=p-1&lega=lega-eliminata",
      "/formazione?lega=lega-lasciata",
      "/turni/scontro/slot-1?lega=lega-eliminata",
      "/lega/amministrazione?lega=lega-eliminata",
      "/classifica?lega=lega-eliminata#in-alto",
    ]) {
      expect(notificationPathForSession(path, session)).toBe("/");
    }
  });

  it("nessuna lega nell'elenco dell'utente: la Home", () => {
    expect(notificationPathForSession("/classifica?lega=lega-a", { leagues: [] })).toBe("/");
  });

  it("notifica senza lega: l'indirizzo resta quello di prima", () => {
    for (const path of ["/", "/inviti", "/feedback", "/admin/feedback", "/formazione", "/classifica?x=1"]) {
      expect(notificationPathForSession(path, session)).toBe(path);
    }
    // Anche con nessuna lega nell'elenco.
    expect(notificationPathForSession("/inviti", { leagues: [] })).toBe("/inviti");
  });

  it("un link che non è un indirizzo interno non si tocca", () => {
    expect(notificationPathForSession("https://example.com/?lega=lega-eliminata", session)).toBe(
      "https://example.com/?lega=lega-eliminata",
    );
    expect(notificationPathForSession("//evil.example/?lega=lega-eliminata", session)).toBe(
      "//evil.example/?lega=lega-eliminata",
    );
  });

  it("parametro `lega` vuoto: com'era", () => {
    expect(notificationPathForSession("/classifica?lega=", session)).toBe("/classifica?lega=");
  });
});

describe("resolveNotificationExternalLink (release 1.4)", () => {
  it("solo la notifica della nuova versione dell'app, e solo con un link https", () => {
    const title = "È disponibile la versione 1.4 dell'app";
    expect(resolveNotificationExternalLink({ title, deepLink: "https://drive.google.com/x" })).toBe(
      "https://drive.google.com/x",
    );
    expect(resolveNotificationExternalLink({ title, deepLink: "http://drive.google.com/x" })).toBeNull();
    expect(resolveNotificationExternalLink({ title, deepLink: "javascript:alert(1)" })).toBeNull();
    expect(resolveNotificationExternalLink({ title, deepLink: null })).toBeNull();
    expect(
      resolveNotificationExternalLink({ title: "Avviso", deepLink: "https://drive.google.com/x" }),
    ).toBeNull();
    // Il link esterno non è una pagina del sito.
    expect(resolveNotificationDestination({ title, deepLink: "https://drive.google.com/x" })).toBeNull();
  });
});
