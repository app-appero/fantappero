import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./accessibility/contrast.js";

/**
 * Verifica grafica del sito (1/12): testo d'esempio dei campi, rosso del testo d'errore, bordo dei
 * campi nel tema scuro, «×2» sul prato e bollino «Attiva» della Home lega. Contrasti calcolati sui
 * token e sulle regole dei CSS condivisi, come in `tokens.test.ts`.
 */

const readCss = (name: string) => readFileSync(new URL(`./css/${name}`, import.meta.url), "utf8");

function customProperties(block: string): Record<string, string> {
  return Object.fromEntries(
    [...block.matchAll(/(--fa-[\w-]+):\s*([^;]+);/g)].map((match) => [match[1], (match[2] ?? "").trim()]),
  );
}

/** Token come li vede il browser: nel tema chiaro prima il blocco chiaro, poi quello di base. */
function tokenResolver(scheme: "light" | "dark") {
  const tokensCss = readCss("tokens.css");
  const base = customProperties(/\[data-theme="fantappero"\]\s*\{([^}]*)\}/.exec(tokensCss)?.[1] ?? "");
  const light =
    scheme === "light"
      ? customProperties(/\[data-color-scheme="light"\]\s*\{([^}]*)\}/.exec(tokensCss)?.[1] ?? "")
      : {};
  const resolve = (value: string): string => {
    const reference = /^var\((--fa-[\w-]+)\)$/.exec(value.trim())?.[1];
    if (!reference) {
      return value.trim();
    }
    return resolve(light[reference] ?? base[reference] ?? "");
  };
  return resolve;
}

/** Sfondi su cui si scrive il testo: pagina, fondo tenue, scheda e campo. */
const BACKGROUNDS = [
  "--fa-color-background",
  "--fa-color-background-subtle",
  "--fa-color-background-elevated",
  "--fa-color-input-bg",
] as const;

/** Un colore `#rrggbb` con una trasparenza, steso sopra un fondo pieno. */
function overColor(top: string, alpha: number, base: string): string {
  const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const mixed = channels(top).map((channel, i) => Math.round(channel * alpha + (channels(base)[i] ?? 0) * (1 - alpha)));
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

describe("verifica grafica 1/12: testo d'esempio, rosso d'errore e bordo dei campi", () => {
  for (const scheme of ["dark", "light"] as const) {
    describe(`tema ${scheme === "dark" ? "scuro" : "chiaro"}`, () => {
      const resolve = tokenResolver(scheme);

      it("il testo d'esempio fa almeno 4,5:1 sul fondo del campo e della scheda ma è meno forte del testo scritto", () => {
        const placeholder = resolve("var(--fa-color-input-placeholder)");
        const text = resolve("var(--fa-color-foreground)");
        expect(placeholder).not.toBe("#ffffff");
        for (const background of BACKGROUNDS) {
          const ground = resolve(`var(${background})`);
          expect(contrastRatio(placeholder, ground), `${placeholder} su ${background}`).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(placeholder, ground), `meno forte del testo su ${background}`).toBeLessThan(
            contrastRatio(text, ground),
          );
        }
      });

      it("il testo d'errore (--fa-color-danger-text) fa almeno 4,5:1 su campo, scheda e pagina", () => {
        const danger = resolve("var(--fa-color-danger-text)");
        for (const background of BACKGROUNDS) {
          const ratio = contrastRatio(danger, resolve(`var(${background})`));
          expect(ratio, `${danger} su ${background}`).toBeGreaterThanOrEqual(4.5);
        }
      });
    });
  }

  it("nel tema scuro il rosso del testo è più chiaro (#ff6b6b) e il rosso dei fondi non cambia", () => {
    const dark = tokenResolver("dark");
    expect(dark("var(--fa-color-danger-text)")).toBe("#ff6b6b");
    expect(dark("var(--fa-color-danger)")).toBe("#e03131");
    expect(dark("var(--fa-danger-600)")).toBe("#c92a2a");
    // Il rosso pieno sulla scheda scura era sotto soglia: è il motivo del token a parte.
    expect(contrastRatio("#e03131", dark("var(--fa-pitch-700)"))).toBeLessThan(4.5);
  });

  it("nel tema chiaro il testo d'errore usa il rosso scuro", () => {
    expect(tokenResolver("light")("var(--fa-color-danger-text)")).toBe("#c92a2a");
  });

  it("il bordo dei campi nel tema scuro fa almeno 3:1 sulla pagina e sulla scheda", () => {
    const resolve = tokenResolver("dark");
    const border = resolve("var(--fa-color-input-border)");
    for (const background of ["--fa-color-background", "--fa-color-background-elevated"]) {
      const ratio = contrastRatio(border, resolve(`var(${background})`));
      expect(ratio, `${border} su ${background}`).toBeGreaterThanOrEqual(3);
    }
    // Passandoci sopra col mouse il bordo si vede ancora di più, non di meno.
    const hover = resolve("var(--fa-color-input-border-hover)");
    const page = resolve("var(--fa-color-background)");
    expect(contrastRatio(hover, page)).toBeGreaterThan(contrastRatio(border, page));
  });

  it("i testi d'errore dei CSS condivisi usano il token del testo, non il rosso pieno", () => {
    const components = readCss("components.css");
    const theme = readCss("theme.css");
    expect(/\.fa-field__error\s*\{[^}]*color:\s*var\(--fa-color-danger-text\)/.test(components)).toBe(true);
    expect(/\.fa-state-panel--error \.fa-state-panel__title\s*\{[^}]*color:\s*var\(--fa-color-danger-text\)/.test(theme)).toBe(
      true,
    );
  });
});

describe("verifica grafica 1/12: «×2» sul prato e bollino «Attiva»", () => {
  const layout = readCss("layout.css").replace(/\/\*[\s\S]*?\*\//g, "");

  it("il numero «×2» è bianco su una pillola scura: almeno 4,5:1 sui due verdi del prato, in entrambi i temi", () => {
    const rule = /\.fa-pitch-player__badges \.fa-event-badges__count\s*\{([^}]*)\}/.exec(layout)?.[1] ?? "";
    expect(rule).toContain("color: var(--fa-color-on-brand)");
    expect(rule).toMatch(/background:\s*color-mix\(in srgb, var\(--fa-navy-900\) (\d+)%, transparent\)/);
    const share = Number(/var\(--fa-navy-900\) (\d+)%/.exec(rule)?.[1]) / 100;
    for (const scheme of ["dark", "light"] as const) {
      const resolve = tokenResolver(scheme);
      const text = resolve("var(--fa-color-on-brand)");
      const navy = resolve("var(--fa-navy-900)");
      for (const field of ["--fa-color-field", "--fa-color-field-alt"]) {
        const pill = overColor(navy, share, resolve(`var(${field})`));
        expect(contrastRatio(text, pill), `${text} su ${pill} (${scheme}, ${field})`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("senza la pillola il testo scuro del tema chiaro sul prato non bastava (il difetto di prima)", () => {
    const resolve = tokenResolver("light");
    const text = resolve("var(--fa-color-foreground)");
    expect(contrastRatio(text, resolve("var(--fa-color-field)"))).toBeLessThan(4.5);
  });

  it("il bollino «Attiva» è verde e si legge sull'hero della Home lega nei due temi (almeno 4,5:1)", () => {
    const light = /\.fa-lhome__chip--state\.fa-lhome__chip--active\s*\{([^}]*)\}/.exec(layout)?.[1] ?? "";
    const dark =
      /\[data-color-scheme="dark"\] \.fa-lhome__chip--state\.fa-lhome__chip--active,[^{]*\{([^}]*)\}/.exec(layout)?.[1] ?? "";
    for (const [scheme, rule] of [
      ["light", light],
      ["dark", dark],
    ] as const) {
      const text = /color:\s*(#[0-9a-fA-F]{6})/.exec(rule)?.[1] ?? "";
      const bg = /background:\s*rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(rule);
      expect(text, `colore (${scheme})`).not.toBe("");
      expect(bg, `fondo (${scheme})`).not.toBeNull();
      const tint = `#${[bg?.[1], bg?.[2], bg?.[3]].map((c) => Number(c).toString(16).padStart(2, "0")).join("")}`;
      const alpha = Number(bg?.[4]);
      // Verde: il canale verde supera rosso e blu (positivo = verde, non il giallo dell'avviso).
      const value = Number.parseInt(text.slice(1), 16);
      expect((value >> 8) & 255).toBeGreaterThan((value >> 16) & 255);
      expect((value >> 8) & 255).toBeGreaterThan(value & 255);
      const page = tokenResolver(scheme)("var(--fa-color-background)");
      // L'hero è un gradiente blu→viola (34% e 24%) sopra la pagina.
      for (const stop of [
        ["#3560f0", 0.34],
        ["#7a4dff", 0.24],
      ] as const) {
        const hero = overColor(stop[0], stop[1], page);
        const chip = overColor(tint, alpha, hero);
        expect(contrastRatio(text, chip), `${text} su ${chip} (${scheme})`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
