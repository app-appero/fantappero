import { describe, expect, it } from "vitest";
import { leagueAdminAliasLeagueId, leagueAdminAliasTarget } from "./leagueAdminAlias";

describe("link /leghe/<id>/amministrazione", () => {
  it("riconosce solo quel percorso e ne legge l'id della lega", () => {
    expect(leagueAdminAliasLeagueId("/leghe/lega-1/amministrazione")).toBe("lega-1");
    expect(leagueAdminAliasLeagueId("/leghe/lega-1/amministrazione/")).toBe("lega-1");
    expect(leagueAdminAliasLeagueId("/leghe/a%20b/amministrazione")).toBe("a b");
    expect(leagueAdminAliasLeagueId("/leghe/amministrazione")).toBeNull();
    expect(leagueAdminAliasLeagueId("/leghe/lega-1/amministrazione/altro")).toBeNull();
    expect(leagueAdminAliasLeagueId("/leghe/elenco")).toBeNull();
    expect(leagueAdminAliasLeagueId("/lega/amministrazione")).toBeNull();
    expect(leagueAdminAliasLeagueId("/leghe/%E0%A4%A/amministrazione")).toBeNull();
  });

  it("porta all'Amministrazione lega con ?lega= e tiene gli altri parametri (vai=partite-spostate)", () => {
    expect(leagueAdminAliasTarget("lega-1", "")).toBe("/lega/amministrazione?lega=lega-1");
    expect(leagueAdminAliasTarget("lega-1", "?vai=partite-spostate")).toBe(
      "/lega/amministrazione?vai=partite-spostate&lega=lega-1",
    );
    // Un ?lega= già presente non si duplica: vale quello del percorso.
    expect(leagueAdminAliasTarget("lega-1", "?lega=altra&vai=partite-spostate")).toBe(
      "/lega/amministrazione?lega=lega-1&vai=partite-spostate",
    );
  });
});
