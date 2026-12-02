import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ADMIN_NAV_ITEMS, APP_NAV_ITEMS, NAV_LABELS } from "./navConfig";
import { IconTrophy, IconUsers, NAV_ICON_BY_ID, NavIcon } from "./NavIcons";

// Stile n. 1 (2/12): un'icona propria a linea per ogni voce del menù, nessuna emoji.

const ALL_IDS = [...APP_NAV_ITEMS, ...ADMIN_NAV_ITEMS].map((item) => item.id);
const markupOf = (id: string) => renderToStaticMarkup(createElement(NavIcon, { id }));
const EMOJI = /\p{Extended_Pictographic}/u;

describe("Stile n. 1: icone del menù", () => {
  it("ogni voce del menù dell'app e del pannello ha la sua icona", () => {
    for (const id of ALL_IDS) {
      expect(NAV_ICON_BY_ID[id], `icona di ${id}`).toBeDefined();
      expect(markupOf(id), `markup di ${id}`).toContain("<svg");
    }
  });

  it("nessuna icona è usata da due voci: le immagini sono tutte diverse", () => {
    const seen = new Map<string, string>();
    for (const id of ALL_IDS) {
      const markup = markupOf(id);
      expect(seen.get(markup), `${id} ha la stessa icona di ${seen.get(markup)}`).toBeUndefined();
      seen.set(markup, id);
    }
    expect(seen.size).toBe(ALL_IDS.length);
  });

  it("il trofeo è solo di «Classifica» e le persone solo di «Fantallenatori»", () => {
    const trophy = renderToStaticMarkup(createElement(IconTrophy));
    const users = renderToStaticMarkup(createElement(IconUsers));
    const withTrophy = ALL_IDS.filter((id) => markupOf(id) === trophy);
    const withUsers = ALL_IDS.filter((id) => markupOf(id) === users);
    expect(withTrophy).toEqual(["standings"]);
    expect(withUsers).toEqual(["manager-directory"]);
  });

  it("Turni ha un calendario, Formazione un campo, Inviti una busta", () => {
    expect(markupOf("matchday")).toContain('<rect x="3" y="4.5" width="18" height="16" rx="2"');
    expect(markupOf("formation")).toContain('<circle cx="12" cy="12" r="2.5"');
    expect(markupOf("received-invites")).toContain("m3.5 6.5 8.5 6.5 8.5-6.5");
  });

  it("sono icone a linea (nessun riempimento, tratto del colore del testo) e nascoste ai lettori di schermo", () => {
    for (const id of ALL_IDS) {
      const markup = markupOf(id);
      expect(markup, id).toContain('fill="none"');
      expect(markup, id).toContain('stroke="currentColor"');
      expect(markup, id).toContain('aria-hidden="true"');
    }
  });

  it("nessuna emoji nelle icone né nei nomi delle voci", () => {
    for (const id of ALL_IDS) {
      expect(EMOJI.test(markupOf(id)), `markup di ${id}`).toBe(false);
      expect(EMOJI.test(NAV_LABELS[id] ?? ""), `nome di ${id}`).toBe(false);
    }
  });
});
