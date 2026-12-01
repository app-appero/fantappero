import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { layoutFromModule } from "../../../../../packages/contracts/src/pitch.ts";

// Campo da gioco dell'app (Scontro e Partita), controllo del 30/11 dopo la segnalazione di Rosario sul
// sito (icone di bonus e malus tagliate in alto, nomi lunghi tagliati ai lati, a ~390 px).
// Misure in Chromium con react-native-web sul vero `PitchView` (schermo 360/390/430 px, campo largo
// 278/308/348 px): nomi e icone con 4 tipi di icona restavano dentro il campo in tutti i moduli; con 5
// tipi (gol ×2, assist, giallo, rosso, uscita) la riga delle icone dei laterali usciva di 3,2 px a 390 px
// e di 6,8 px a 360 px, perché la riga non andava a capo. Ora va a capo dentro lo slot (60 px).

const source = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
const pitchView = source("./PitchView.tsx");
const eventBadges = source("./EventBadges.tsx");

/** Corpo di uno stile del campo (`slot: { ... },`), fino alla chiusura con due spazi di rientro. */
function styleBody(block: string): string {
  const body = new RegExp(`\\n  ${block}: \\{([\\s\\S]*?)\\n  \\}`).exec(pitchView)?.[1];
  assert.ok(body, `manca lo stile ${block}`);
  return body;
}

/** Un numero di stile del campo, per esempio `width: 60` dentro `slot`, o `translateX`. */
function styleNumber(block: string, key: string): number {
  const match = new RegExp(`${key}:\\s*(-?\\d+(?:\\.\\d+)?)`).exec(styleBody(block));
  assert.ok(match, `manca ${key} in ${block}`);
  return Number(match[1]);
}

describe("campo dell'app: le icone non escono dallo slot", () => {
  it("EventBadges ha l'opzione `wrap`: va a capo e non supera il contenitore", () => {
    assert.match(eventBadges, /wrap\?: boolean;/);
    assert.match(eventBadges, /rowWrap: \{\s*flexWrap: "wrap",\s*justifyContent: "center",\s*maxWidth: "100%",\s*\}/);
    assert.match(eventBadges, /style=\{wrap \? \[styles\.row, styles\.rowWrap\] : styles\.row\}/);
  });

  it("il campo usa `wrap` e limita la riga delle icone alla larghezza dello slot", () => {
    assert.match(pitchView, /<EventBadges badges=\{player\.badges \?\? \[\]\} size=\{11\} wrap \/>/);
    assert.match(pitchView, /badgesRow: \{\s*minHeight: 12,\s*maxWidth: "100%",\s*\}/);
  });

  it("le altre schermate non cambiano: senza `wrap` la riga resta una sola riga", () => {
    assert.doesNotMatch(eventBadges, /wrap = true/);
    // Liste dei giocatori e Formazione non passano `wrap`.
    for (const file of ["../../components/match/MatchupLists.tsx", "../../screens/FormationScreen.tsx"]) {
      assert.doesNotMatch(source(file), /<EventBadges[^>]*\bwrap\b/, file);
    }
  });
});

describe("campo dell'app: misure dello slot a 360, 390 e 430 px", () => {
  const slotWidth = styleNumber("slot", "width");
  const translateX = Math.abs(styleNumber("slot", "translateX"));
  const translateY = Math.abs(styleNumber("slot", "translateY"));

  it("lo slot è largo 60 px e centrato sul suo punto", () => {
    assert.equal(slotWidth, 60);
    assert.equal(translateX, slotWidth / 2);
  });

  it("in tutti i moduli lo slot sta dentro il campo e la prima riga di icone sta sotto il bordo alto", () => {
    const modules = ["3-4-3", "3-5-2", "4-3-3", "4-4-2", "4-5-1", "5-3-2", "5-4-1"];
    // Schermo − 24 − 24 (margine della pagina) − 2 × (1 + 16) (bordo e margine della scheda del lato).
    for (const screen of [360, 390, 430]) {
      const width = screen - 82;
      const height = (width * 4) / 3;
      for (const module of modules) {
        const [defenders = 0, ...rest] = module.split("-").map(Number);
        const template = [
          "P",
          ...Array(defenders).fill("D"),
          ...Array(rest.slice(0, -1).reduce((a, b) => a + b, 0)).fill("C"),
          ...Array(rest[rest.length - 1] ?? 0).fill("A"),
        ] as string[];
        const positions = layoutFromModule(
          template.map((role, index) => ({ role, index })),
          module,
          (entry) => entry.role,
          (entry) => `p${entry.index}`,
          (entry) => entry.index,
        );
        for (const position of positions) {
          const center = (position.xPercent / 100) * (width - 2);
          assert.ok(center - translateX >= 1, `${module} ${position.id} a ${screen}px: sinistra`);
          assert.ok(center + translateX <= width - 1, `${module} ${position.id} a ${screen}px: destra`);
          // Le icone stanno sopra il pallino: 12 (riga) + 1 (spazio) + 15 (mezzo pallino) = 28 sopra il suo centro.
          const top = (position.yPercent / 100) * (height - 2) - translateY;
          assert.ok(top >= 1, `${module} ${position.id} a ${screen}px: alto (${top.toFixed(1)})`);
        }
      }
    }
  });
});
