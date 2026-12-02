import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AVATAR_COLORS, AVATAR_TEXT_COLOR, avatarColorForName } from "./avatarColor.ts";

function luminance(hex: string): number {
  const v = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

describe("colore degli avatar", () => {
  it("lo stesso nome ha sempre lo stesso colore, a prescindere da maiuscole e spazi", () => {
    assert.equal(avatarColorForName("QA Agente 8"), avatarColorForName("  qa agente 8 "));
    assert.equal(avatarColorForName("QA-PREP-PARI"), avatarColorForName("QA-PREP-PARI"));
  });

  it("nomi diversi usano più tinte e il nome vuoto è grigio", () => {
    const used = new Set(["QA Agente 1", "QA Agente 2", "QA Agente 3", "QA Agente 4", "Lega Alfa", "Lega Beta"].map(avatarColorForName));
    assert.ok(used.size >= 3);
    assert.equal(avatarColorForName(""), AVATAR_COLORS[AVATAR_COLORS.length - 1]);
    assert.equal(avatarColorForName(null), AVATAR_COLORS[AVATAR_COLORS.length - 1]);
  });

  it("ogni tinta regge il testo bianco con almeno 4,5:1", () => {
    const white = luminance(AVATAR_TEXT_COLOR);
    for (const color of AVATAR_COLORS) {
      const l = luminance(color);
      assert.ok((white + 0.05) / (l + 0.05) >= 4.5, color);
    }
  });
});
