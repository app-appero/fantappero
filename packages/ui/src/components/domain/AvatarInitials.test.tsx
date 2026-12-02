import {
  AVATAR_COLORS,
  AVATAR_TEXT_COLOR,
  avatarColorForName,
  avatarInitialsText as contractsAvatarInitialsText,
} from "@fantappero/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AvatarInitials, avatarColorStyle, avatarInitialsText } from "./AvatarInitials.js";

// Stile n. 8 (2/12): avatar senza immagine = due iniziali su un cerchio col colore dal nome.

function render(name: string | null, className = "fa-test-avatar"): string {
  return renderToStaticMarkup(createElement(AvatarInitials, { name, className }));
}

describe("Stile n. 8: avatar senza immagine", () => {
  it("mostra sempre due lettere, anche per un nome di una parola sola", () => {
    expect(avatarInitialsText("Mario Rossi")).toBe("MR");
    expect(avatarInitialsText("Lega Amici")).toBe("LA");
    expect(avatarInitialsText("Noé")).toBe("NO");
    expect(avatarInitialsText("QA-PREP-PARI")).toBe("QA");
  });

  it("è la stessa regola dell'app (contracts): numero finale, un solo nome, accenti, emoji, vuoto", () => {
    const examples: Array<[string | null | undefined, string]> = [
      ["QA Agente 8", "QA"],
      ["Squadra 8", "S8"],
      ["Rosario", "RO"],
      ["Émilie Dupont", "ÉD"],
      ["😀 Ümit", "😀Ü"],
      ["   ", "?"],
      [undefined, "?"],
    ];
    for (const [name, expected] of examples) {
      expect(avatarInitialsText(name)).toBe(expected);
      expect(avatarInitialsText(name)).toBe(contractsAvatarInitialsText(name));
    }
  });

  it("il cerchio ha il colore del nome e il testo bianco, uguali in ogni uso", () => {
    const html = render("QA Agente 8");
    expect(html).toContain("fa-avatar-initials");
    expect(html).toContain("fa-test-avatar");
    expect(html).toContain(`background:${avatarColorForName("QA Agente 8")}`);
    expect(html).toContain(`color:${AVATAR_TEXT_COLOR}`);
    expect(html).toContain('aria-hidden="true"');
    // Stesso nome (anche con maiuscole e spazi diversi) = stesso colore, in qualsiasi schermata.
    expect(render("  qa agente 8 ", "altra-classe")).toContain(`background:${avatarColorForName("QA Agente 8")}`);
  });

  it("nomi diversi usano tinte dell'elenco condiviso e non cadono tutti sullo stesso colore", () => {
    const names = ["QA-PREP-PARI", "QA-PREP-DISPARI", "Lega Amici", "Lega Demo", "QA Agente 1", "QA Agente 8"];
    const colors = names.map((name) => avatarColorStyle(name).background);
    for (const color of colors) {
      expect(AVATAR_COLORS as readonly string[]).toContain(color);
    }
    expect(new Set(colors).size).toBeGreaterThanOrEqual(3);
  });

  it("senza nome: «?» sul grigio (mai un cerchio vuoto)", () => {
    const html = render(null);
    expect(html).toContain(">?<");
    expect(avatarColorStyle(null).background).toBe(AVATAR_COLORS[AVATAR_COLORS.length - 1]);
  });
});
