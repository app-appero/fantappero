import { layoutFromModule, type MatchBadge, type PitchPosition } from "@fantappero/contracts";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FootballPitch, type PitchPlayer } from "./FootballPitch.js";
import { pitchSlotWidths } from "./pitchSlots.js";

// Rosario, 30/11, sito da telefono (circa 390 px), «Titolari» di uno scontro:
// 1) le icone di bonus e malus sopra i pallini della riga degli attaccanti erano tagliate dal bordo alto;
// 2) i nomi lunghi nelle colonne laterali («D. Calvert-Lewin», «K. D. Bruyne») uscivano dal bordo.
// Cause: lo slot era centrato sull'INTERA pila (icone + pallino + nome + voto), quindi il pallino della
// prima riga stava a ~10 % dall'alto e le icone finivano sopra il bordo; e ogni pillola era larga 5,8 rem
// fissi, più dello spazio fra il centro dello slot e il bordo (12 % di ~320 px = 38 px).
// jsdom non fa il layout: qui si prova la geometria con le stesse misure del CSS (lette da layout.css) e
// si controlla che il CSS tenga queste regole; i riquadri veri si misurano in Chromium (vedi rapporto).

const layoutCss = readFileSync(new URL("../../css/layout.css", import.meta.url), "utf8");
const tokensCss = readFileSync(new URL("../../css/tokens.css", import.meta.url), "utf8");

const MODULES = ["3-4-3", "3-5-2", "4-3-3", "4-4-2", "4-5-1", "5-3-2", "5-4-1"] as const;

function templateOf(module: string): string[] {
  const [defenders = 0, ...rest] = module.split("-").map(Number);
  const attackers = rest[rest.length - 1] ?? 0;
  const midfielders = rest.slice(0, -1).reduce((sum, n) => sum + n, 0);
  return ["P", ...Array(defenders).fill("D"), ...Array(midfielders).fill("C"), ...Array(attackers).fill("A")];
}

function positionsOf(module: string): PitchPosition[] {
  return layoutFromModule(
    templateOf(module).map((role, index) => ({ role, index })),
    module,
    (entry) => entry.role,
    (entry) => `p${entry.index}`,
    (entry) => entry.index,
  );
}

/** Corpo di una regola semplice (senza blocchi annidati) dal selettore esatto a inizio riga. */
function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(layoutCss);
  expect(match, `manca la regola ${selector}`).not.toBeNull();
  return match?.[1] ?? "";
}

function px(value: string | undefined): number {
  const match = /^(\d+(?:\.\d+)?)(px|rem)$/.exec((value ?? "").trim());
  expect(match, `misura non leggibile: ${value}`).not.toBeNull();
  return Number(match?.[1]) * (match?.[2] === "rem" ? 16 : 1);
}

function cssVar(body: string, name: string): string | undefined {
  return new RegExp(`${name}:\\s*([^;]+);`).exec(body)?.[1]?.trim();
}

describe("campo: larghezza dello spazio di ogni giocatore", () => {
  it("4-3-3: ai lati il doppio della distanza dal bordo, al centro metà di quella dai vicini", () => {
    const widths = pitchSlotWidths(positionsOf("4-3-3"));
    // Attaccanti a 12 / 50 / 88: i laterali 24 (2 × 12), quello centrale 38 (distanza dai vicini 38).
    expect([widths.get("p8"), widths.get("p9"), widths.get("p10")]).toEqual([24, 38, 24]);
    // Difensori a 12 / 37,33 / 62,67 / 88.
    expect(widths.get("p1")).toBe(24);
    expect(widths.get("p2")).toBeCloseTo(25.33, 2);
    // Il portiere è solo nella sua riga: tutto il campo.
    expect(widths.get("p0")).toBe(100);
  });

  it("la riga da 5 è la più stretta: 19 % ciascuno (3-5-2, 4-5-1)", () => {
    for (const module of ["3-5-2", "4-5-1"]) {
      const widths = pitchSlotWidths(positionsOf(module));
      const mids = templateOf(module)
        .map((role, index) => ({ role, index }))
        .filter((entry) => entry.role === "C")
        .map((entry) => widths.get(`p${entry.index}`));
      expect(mids, module).toEqual([19, 19, 19, 19, 19]);
    }
  });

  it("in tutti i moduli nessuno slot esce dal campo e due slot vicini non si toccano", () => {
    for (const module of MODULES) {
      const positions = positionsOf(module);
      const widths = pitchSlotWidths(positions);
      expect(widths.size, module).toBe(11);
      const rows = new Map<number, PitchPosition[]>();
      for (const position of positions) {
        rows.set(position.yPercent, [...(rows.get(position.yPercent) ?? []), position]);
      }
      for (const row of rows.values()) {
        const sorted = [...row].sort((a, b) => a.xPercent - b.xPercent);
        sorted.forEach((position, index) => {
          const width = widths.get(position.id) ?? 0;
          expect(width, `${module} ${position.id}`).toBeGreaterThan(0);
          expect(position.xPercent - width / 2, `${module} ${position.id} sinistra`).toBeGreaterThanOrEqual(-0.01);
          expect(position.xPercent + width / 2, `${module} ${position.id} destra`).toBeLessThanOrEqual(100.01);
          const next = sorted[index + 1];
          if (next) {
            const nextWidth = widths.get(next.id) ?? 0;
            expect(position.xPercent + width / 2, `${module} ${position.id}/${next.id}`).toBeLessThanOrEqual(
              next.xPercent - nextWidth / 2 + 0.01,
            );
          }
        });
      }
    }
  });

  it("due giocatori quasi sovrapposti non annullano la larghezza, e nessuno supera il bordo", () => {
    const widths = pitchSlotWidths([
      { id: "a", xPercent: 30, yPercent: 40 },
      { id: "b", xPercent: 30.5, yPercent: 40 },
      { id: "c", xPercent: 3, yPercent: 40.2 },
    ]);
    expect(widths.get("a")).toBeGreaterThanOrEqual(10);
    expect(widths.get("b")).toBeGreaterThanOrEqual(10);
    // «c» è alla stessa altezza (entro un punto percentuale) e a 3 dal bordo: al massimo 2 × 3.
    expect(widths.get("c")).toBeLessThanOrEqual(6);
  });
});

describe("campo: misure del CSS (layout.css) sul telefono e sul desktop", () => {
  // Misure lette dal CSS dentro ogni prova, così senza la correzione fallisce la prova e non l'intero file.
  const measures = () => {
    const pitchBody = ruleBody(".fa-pitch");
    return {
      pitchBody,
      edgeGap: px(cssVar(pitchBody, "--fa-pitch-edge-gap")),
      badgeLine: px(cssVar(pitchBody, "--fa-pitch-badge-line")),
      card: px(cssVar(pitchBody, "--fa-pitch-card")),
    };
  };

  it("il centro del pallino non sta mai più in alto dello spazio per due righe di icone", () => {
    const { pitchBody, badgeLine, card } = measures();
    // Stessa formula del CSS: pallino/2 + 2 (distanza icone-pallino) + 2 righe di icone + 2 + 6 di margine.
    expect(cssVar(pitchBody, "--fa-pitch-top-clear")).toBe(
      "calc(var(--fa-pitch-card) / 2 + 2px + 2 * var(--fa-pitch-badge-line) + 2px + 6px)",
    );
    const clear = card / 2 + 2 + 2 * badgeLine + 2 + 6;
    for (const width of [254, 294, 324, 364, 514]) {
      const height = (width * 4) / 3;
      for (const module of MODULES) {
        for (const position of positionsOf(module)) {
          // top dello slot = max(y %, clear): è il centro del pallino.
          const center = Math.max((position.yPercent / 100) * height, clear);
          const badgesTop = center - card / 2 - 2 - 2 * badgeLine;
          // La riga più in alto di icone parte almeno 6 px sotto il bordo (anche con due righe).
          expect(badgesTop, `${module} ${position.id} a ${width}px`).toBeGreaterThanOrEqual(6);
        }
      }
    }
    // A schermo largo la prima riga non si sposta: 10 % di un campo di 514 px (685 px d'altezza) è oltre il limite.
    expect(0.1 * ((514 * 4) / 3)).toBeGreaterThan(clear);
  });

  it("la pillola del nome sta dentro il campo a 360, 390, 430 e 1280 px (campo largo come nello scontro)", () => {
    // Larghezze del campo rilevate in Chromium con il CSS del sito: 294, 324, 364 e 514 px.
    const { edgeGap } = measures();
    for (const width of [294, 324, 364, 514]) {
      for (const module of MODULES) {
        const widths = pitchSlotWidths(positionsOf(module));
        for (const position of positionsOf(module)) {
          const slot = ((widths.get(position.id) ?? 100) / 100) * width - edgeGap;
          const center = (position.xPercent / 100) * width;
          // 1 px di bordo del campo, più il margine: la pillola non lo tocca.
          expect(center - slot / 2, `${module} ${position.id} a ${width}px, sinistra`).toBeGreaterThanOrEqual(1);
          expect(center + slot / 2, `${module} ${position.id} a ${width}px, destra`).toBeLessThanOrEqual(width - 1);
        }
      }
    }
  });

  it("lo slot ha il centro del pallino a `top`, la larghezza calcolata e niente centratura sulla pila", () => {
    const slot = ruleBody(".fa-pitch__slot");
    expect(slot).toContain("top: max(var(--fa-pitch-y, 50%), var(--fa-pitch-top-clear, 0px));");
    expect(slot).toContain("left: var(--fa-pitch-x, 50%);");
    expect(slot).toContain("width: calc(var(--fa-pitch-w, 100) * 1% - var(--fa-pitch-edge-gap, 4px));");
    expect(slot).toContain("transform: translate(-50%, calc(var(--fa-pitch-card, 2.5rem) / -2));");
    // Prima: translate(-50%, -50%) sull'intera pila, con la larghezza data dalla pillola (5,8 rem).
    expect(slot).not.toContain("translate(-50%, -50%)");
    expect(ruleBody(".fa-pitch-player__card")).toContain("height: var(--fa-pitch-card, 2.5rem);");
  });

  it("la pillola si restringe con lo slot e le icone vanno sopra il pallino, a capo verso l'alto", () => {
    expect(ruleBody(".fa-pitch-player")).toContain("width: min(5.8rem, 100%);");
    const badges = ruleBody(".fa-pitch-player > .fa-pitch-player__badges");
    expect(badges).toContain("position: absolute;");
    expect(badges).toContain("bottom: calc(100% + 2px);");
    expect(badges).toContain("left: 0;");
    expect(badges).toContain("right: 0;");
    expect(ruleBody(".fa-pitch-player__badges .fa-event-badges")).toContain("flex-wrap: wrap-reverse;");
    // Il portiere ha le icone accanto al nome: a capo dentro la sua colonna.
    expect(ruleBody(".fa-pitch-player__badges--side .fa-event-badges")).toContain("flex-wrap: wrap;");
  });

  it("nome, countdown e voto non superano la pillola: puntini invece di uscire; testo di almeno 12 px", () => {
    for (const selector of [".fa-pitch-player__name", ".fa-pitch-player__lock", ".fa-pitch-player__score"]) {
      const body = ruleBody(selector);
      expect(body, selector).toContain("max-width: 100%;");
      expect(body, selector).toContain("overflow: hidden;");
      expect(body, selector).toContain("text-overflow: ellipsis;");
      expect(body, selector).toContain("white-space: nowrap;");
    }
    const name = ruleBody(".fa-pitch-player__name");
    expect(name).toContain("font-size: var(--fa-text-xs);");
    expect(px(/--fa-text-xs:\s*([^;]+);/.exec(tokensCss)?.[1])).toBeGreaterThanOrEqual(12);
    // Nelle colonne del portiere il nome ha come tetto il testo che lo contiene.
    expect(ruleBody(".fa-pitch-player__gkside .fa-pitch-player__name")).toContain("max-width: 100%;");
  });

  it("slot stretto: via le iniziali (resta il cognome) e il testo del portiere non passa il bordo", () => {
    expect(layoutCss).toContain("@supports (width: 1cqw) {");
    expect(layoutCss).toMatch(/\.fa-pitch__slot \{\s*container-type: inline-size;\s*\}/);
    expect(layoutCss).toContain("max-width: min(7.5rem, calc(50cqw - 2.2rem));");
    expect(layoutCss).toMatch(/@container \(max-width: 5\.5rem\) \{\s*\.fa-pitch-player__initials \{\s*display: none;/);
  });
});

describe("campo: marcatura del componente", () => {
  const longNames: Record<string, string> = {
    p0: "Mike Maignan",
    p1: "Trent Alexander-Arnold",
    p2: "Alessandro Bastoni",
    p3: "Gleison Bremer",
    p4: "Federico Dimarco",
    p5: "Kevin De Bruyne",
    p6: "Khvicha Kvaratskhelia",
    p7: "Matteo Palestra",
    p8: "Dominic Calvert-Lewin",
    p9: "Lautaro Martinez",
    p10: "Rafael Leao",
  };
  const manyBadges: MatchBadge[] = [
    { kind: "goal", count: 2 },
    { kind: "assist", count: 1 },
    { kind: "yellowCard", count: 1 },
    { kind: "redCard", count: 1 },
  ];

  function render(module: string): string {
    const players: PitchPlayer[] = templateOf(module).map((role, index) => ({
      id: `p${index}`,
      name: longNames[`p${index}`] ?? `Giocatore ${index}`,
      role,
      badges: role === "A" ? manyBadges : [],
      scoreLabel: "7,5 LIVE",
    }));
    return renderToStaticMarkup(
      createElement(FootballPitch, { title: `Titolari ${module}`, players, positions: positionsOf(module) }),
    );
  }

  it("ogni slot riceve centro e larghezza come variabili CSS (niente più left/top in linea)", () => {
    const html = render("3-5-2");
    const slots = [...html.matchAll(/<div role="listitem" class="fa-pitch__slot" style="([^"]*)"/g)].map((m) => m[1]);
    expect(slots).toHaveLength(11);
    for (const style of slots) {
      expect(style).toMatch(/--fa-pitch-x:[\d.]+%/);
      expect(style).toMatch(/--fa-pitch-y:[\d.]+%/);
      expect(style).toMatch(/--fa-pitch-w:[\d.]+/);
      expect(style).not.toMatch(/(?:^|;)(?:left|top):/);
    }
    // Cinque centrocampisti in riga: 19 % ciascuno.
    expect(slots.filter((style) => /--fa-pitch-w:19(?:;|$)/.test(style ?? ""))).toHaveLength(5);
  });

  it("il nome intero sta nel title, le iniziali in uno span a parte, il testo resta quello di prima", () => {
    const html = render("4-3-3");
    expect(html).toContain('title="Dominic Calvert-Lewin"');
    expect(html).toContain('title="Kevin De Bruyne"');
    expect(html).toContain(
      '<span class="fa-pitch-player__name" title="Kevin De Bruyne"><span class="fa-pitch-player__initials">K. D. </span>Bruyne</span>',
    );
    // Il testo letto da uno screen reader (senza i tag) è lo stesso di prima: «D. Calvert-Lewin».
    const plain = html.replace(/<[^>]+>/g, "");
    expect(plain).toContain("D. Calvert-Lewin");
    expect(plain).toContain("K. D. Bruyne");
  });

  it("un nome solo («Kvaratskhelia») non ha iniziali da togliere", () => {
    const html = renderToStaticMarkup(
      createElement(FootballPitch, {
        title: "t",
        players: [{ id: "x", name: "Kvaratskhelia", role: "A" }],
        positions: [{ id: "x", xPercent: 12, yPercent: 10 }],
      }),
    );
    expect(html).toContain('<span class="fa-pitch-player__name" title="Kvaratskhelia">Kvaratskhelia</span>');
    expect(html).not.toContain("fa-pitch-player__initials");
  });

  it("le icone restano il primo figlio della pillola: il CSS le toglie dal flusso sopra il pallino", () => {
    const html = render("4-3-3");
    expect(html).toMatch(/class="fa-pitch-player" data-testid="pitch-player-p8"><div class="fa-pitch-player__badges">/);
  });
});
