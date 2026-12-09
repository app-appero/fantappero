import { describe, expect, it } from "vitest";
import stylesCss from "./styles.css?raw";
import { cssRuleBody } from "./test/cssContrast";

/**
 * «Scelte di stile» del sito (2/12): le regole di `styles.css` e i testi che si leggono. Un blocco
 * per scelta, con il numero della scelta nel titolo. I contrasti dei token stanno in
 * `packages/ui/src/stileScelte.test.ts`.
 */

const rule = (selector: string) => cssRuleBody(stylesCss, selector);

describe("Stile n. 4: ogni filtro, scheda o pillola selezionata usa lo stesso «selezionato»", () => {
  const SELECTED = [
    ".fa-trade-tabs__tab--active",
    ".fa-athlete-chooser__pill--active",
    ".fa-bench-picker__tab--active",
    ".fa-mview__btn--active",
    ".fa-mtabs__tab--active",
    ".fa-nop-pill--on",
    ".fa-nop-pill--sel",
  ];

  for (const selector of SELECTED) {
    it(`${selector} prende fondo e testo dai token condivisi, senza colori fissi`, () => {
      const body = rule(selector);
      expect(body).toContain("var(--fa-selected-bg)");
      expect(body).toContain("var(--fa-selected-fg)");
      expect(body).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
      expect(body).not.toContain("--fa-color-accent-contrast");
      expect(body).not.toMatch(/rgba?\(/);
    });
  }

  it("non resta nessuno stile «azzurro» per il selezionato (accento al 14% o rgba blu)", () => {
    expect(stylesCss).not.toContain(".fa-nop .fa-nop-pill--sel");
    expect(stylesCss).not.toContain("rgba(76, 134, 255, 0.25)");
  });

  it("le pillole e le schede hanno tutte la stessa altezza minima (token --fa-pill-height, 44 px)", () => {
    for (const selector of [
      ".fa-trade-tabs__tab",
      ".fa-athlete-chooser__pill",
      ".fa-bench-picker__tab",
      ".fa-mview__btn",
      ".fa-mtabs__tab",
      ".fa-nop-pill",
    ]) {
      expect(rule(selector), selector).toContain("min-height: var(--fa-pill-height)");
    }
  });
});

describe("Stile n. 5: ogni scheda del sito ha lo stesso raggio e la stessa ombra", () => {
  const CARDS = [
    ".fa-matchday-competition",
    ".fa-formation-layout__editor",
    ".fa-roster-credits-bar__balance",
    ".fa-roster-role-tables > *",
    ".fa-league-admin-form fieldset",
    ".fa-auction-live-stage",
    ".fa-auction-live-history",
    ".fa-trade-card",
    ".fa-manager-directory__filters",
    ".fa-manager-directory__panel",
    ".fa-received-invites__item",
    ".fa-admin-leagues__item",
    ".fa-admin-leagues__list",
    ".fa-admin-users__list--table",
    ".fa-coach-profile__header",
    ".fa-coach-profile__tiles li",
    '[data-testid="matchup-result-summary"]',
    '[data-testid="join-league-form"]',
    ".fa-jobs__tiles li",
    ".fa-job",
    ".fa-versus__head",
    ".fa-live-config__card",
    ".fa-nop-card",
    ".fa-nop-pickfoot",
    ".fa-nop-hist",
    ".fa-feedback-admin__card",
    ".fa-tester-card",
    ".fa-login-email",
    ".fa-calendar-panel",
    ".fa-run-result",
    ".fa-admin-watch",
    ".fa-admin-appusage",
    ".fa-admin-appversion",
    ".fa-faq__item",
  ];

  for (const selector of CARDS) {
    it(`${selector}: raggio e ombra dai token delle schede`, () => {
      const body = rule(selector);
      expect(body).toContain("border-radius: var(--fa-card-radius)");
      expect(body).toContain("box-shadow: var(--fa-card-shadow)");
    });
  }

  it("non resta nessuna scheda con raggio da 16, 20 o 22 px scritto a mano", () => {
    for (const selector of [".fa-nop-card", ".fa-nop-hist", ".fa-feedback-admin__card", ".fa-versus__head"]) {
      expect(rule(selector), selector).not.toMatch(/border-radius:\s*(16|20|22|24)px/);
    }
  });
});

describe("Stile n. 6: notifica non letta = pallino a sinistra da 8 px nel colore del tema", () => {
  it("il pallino sta a sinistra, è 8×8, tondo e usa il colore di accento del tema", () => {
    const dot = rule(".fa-notification-center__item--unread::before");
    expect(dot).toContain("left:");
    expect(dot).not.toContain("right:");
    expect(dot).toContain("width: 8px");
    expect(dot).toContain("height: 8px");
    expect(dot).toContain("border-radius: 50%");
    expect(dot).toContain("background: var(--fa-color-accent)");
    // Niente alone, niente colore fisso.
    expect(dot).not.toContain("box-shadow");
    expect(dot).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });

  it("non c'è più il bordo viola né il fondo colorato sulla riga non letta", () => {
    expect(stylesCss).not.toMatch(/\.fa-notification-center__item--unread\s*\{/);
    expect(stylesCss).not.toMatch(/\.fa-notification-center__item[^{}]*\{[^}]*border-left/);
  });

  it("tutte le righe hanno lo stesso rientro a sinistra, così il testo si allinea anche per le già lette", () => {
    expect(rule(".fa-notification-center__item")).toContain("padding-left: var(--fa-notification-dot-gutter, 1.75rem)");
  });
});

describe("Stile n. 7: «S.V.» nelle righe dello scontro e della partita", () => {
  it("il bollino «S.V.» prende fondo e testo dai token del grigio neutro", () => {
    const body = rule(".fa-mrow__vote--sv");
    expect(body).toContain("background: var(--fa-sv-bg)");
    expect(body).toContain("color: var(--fa-sv-fg)");
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,6}\b|rgba?\(|gradient/);
  });

  it("la riga con «S.V.» ha bordo e fondo grigi dai token, senza alone viola", () => {
    const body = rule(".fa-mrow--sv");
    expect(body).toContain("border-color: var(--fa-sv-bg)");
    expect(body).toContain("var(--fa-sv-bg)");
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,6}\b|rgba?\(|box-shadow/);
  });
});

describe("Stile n. 8: gli avatar senza immagine non hanno più sfondi o colori fissi", () => {
  const AVATAR_CLASSES = [
    ".fa-member-list__avatar",
    ".fa-received-invites__avatar",
    ".fa-nop-user__avatar",
    ".fa-coach-profile__avatar",
    ".fa-manager-directory__avatar",
    ".fa-profile-avatar__placeholder",
    ".fa-live-auction-table__avatar",
  ];

  for (const selector of AVATAR_CLASSES) {
    it(`${selector}: sfondo e colore del testo arrivano dal nome (stile in linea), non dal foglio di stile`, () => {
      const body = rule(selector);
      expect(body, selector).not.toMatch(/(?:^|[;\s])background(?:-color)?\s*:/);
      expect(body, selector).not.toMatch(/(?:^|[;\s])color\s*:/);
      expect(body, selector).not.toContain("--fa-gradient-accent");
    });
  }
});

describe("Stile n. 9: le file di filtri del sito che scorrono usano la sfumatura condivisa", () => {
  it("pillole dei ruoli e filtri dell'operatore scorrono senza barra (la sfumatura dice che c'è altro)", () => {
    expect(rule(".fa-athlete-chooser__pills")).toContain("overflow-x: auto");
    expect(rule(".fa-nop-filters")).toContain("overflow-x: auto");
  });
});

describe("Stile n. 3: «Elimina» sempre rosso, «Esci» e «Chiudi» pulsanti veri", () => {
  it("nessun foglio di stile rende trasparente il pulsante di pericolo (Elimina, Ritira proposta, Elimina account)", () => {
    expect(stylesCss).not.toMatch(/\.fa-btn--danger\s*\{[^}]*background-color:\s*transparent/);
    expect(stylesCss).not.toContain(".fa-admin-leagues__item > .fa-btn--danger");
    expect(stylesCss).not.toContain(".fa-feedback-admin__actions > .fa-btn--danger");
  });

  it("nel pannello non c'è più il «principale attenuato» azzurro: i pulsanti principali sono tutti pieni", () => {
    expect(stylesCss).not.toContain(".fa-admin-users__col--access > .fa-btn--primary");
    expect(stylesCss).not.toContain(".fa-feedback-admin__actions > .fa-btn--primary");
  });

  it("«Esci» non è più testo grigio senza bordo", () => {
    expect(stylesCss).not.toMatch(/button\.fa-link-muted,\s*\.fa-logout-button/);
    expect(rule(".fa-logout-button")).not.toMatch(/background:\s*none/);
  });

  it("a telefono e a tablet il pulsante piccolo resta da 44 px (fino a 1279 px)", () => {
    expect(stylesCss).toMatch(/@media \(max-width: 1279px\) \{\s*\.fa-btn--sm \{\s*min-height: 2\.75rem/);
  });
});

describe("Stile n. 11: barra delle azioni della Formazione", () => {
  const bar = ".fa-formation-layout__sidebar > .fa-formation-layout__actions";

  it("la barra è fissa in basso (sticky), su una riga sola e uguale a ogni larghezza", () => {
    const body = rule(bar);
    expect(body).toContain("position: sticky");
    expect(body).toContain("flex-wrap: nowrap");
    // Niente più griglia a due colonne né 5 pulsanti impilati a telefono.
    expect(stylesCss).not.toMatch(/\.fa-formation-layout__actions\s*\{[^}]*grid-template-columns:\s*repeat\(2/);
    expect(stylesCss).not.toContain(".fa-formation-layout__actions > .fa-btn {\n    min-height: 2.25rem");
  });

  it("«Salva formazione» e «Altre azioni» sono alti 44 px (nessuna regola della barra li abbassa)", () => {
    expect(stylesCss).not.toMatch(/\.fa-formation-layout__actions\s*>\s*\.fa-btn\s*\{[^}]*min-height:\s*2\.25rem/);
    expect(rule(".fa-formation-more__item.fa-btn")).toContain("min-height: 2.75rem");
  });

  it("il menù «Altre azioni» si apre verso l'alto, sopra la barra, e a 390 px non esce dai margini", () => {
    const menu = rule(".fa-formation-more__menu");
    expect(menu).toContain("position: absolute");
    expect(menu).toContain("bottom: calc(100% + var(--fa-space-sm))");
    expect(menu).toContain("max-width: calc(100vw - 2 * var(--fa-space-md))");
    expect(menu).toContain("var(--fa-shadow-lg)");
    expect(rule(".fa-formation-more__menu[hidden]")).toContain("display: none");
  });

  it("le voci hanno l'anello di focus del sito (3 px) e «Svuota» il testo rosso di pericolo", () => {
    expect(rule(".fa-formation-more__item.fa-btn:focus-visible")).toContain("outline: 3px solid var(--fa-color-focus-ring)");
    expect(rule(".fa-btn.fa-formation-clear")).toContain("color: var(--fa-color-danger-text)");
  });

  it("la riga del «Modulo» lascia sotto uno spazio pari all'altezza della barra quando la pagina la porta in vista", () => {
    expect(rule(".fa-formation-layout__module-row")).toContain(
      "scroll-margin-bottom: calc(var(--fa-formation-bar-h, 5rem) + var(--fa-space-md))",
    );
  });
});

describe("Stile n. 12: «più orizzontale»", () => {
  it("(b) la scheda «Squadra A | Squadra B» della Partita ha un solo riquadro con le due schede alla stessa larghezza", () => {
    const sides = rule(".fa-fixture-sides");
    expect(sides).toContain("border-radius: var(--fa-card-radius)");
    expect(sides).toContain("box-shadow: var(--fa-card-shadow)");
    expect(rule(".fa-fixture-sides .fa-tab")).toContain("flex: 1 1 0");
    expect(rule(".fa-fixture-sides .fa-tab")).toContain("text-overflow: ellipsis");
  });

  it("(c) Turni europei: da 768 px due colonne di partite", () => {
    const start = stylesCss.indexOf("@media (min-width: 768px) {\n  .fa-matchday-competition__fixtures {");
    expect(start, "regola a due colonne delle partite").toBeGreaterThanOrEqual(0);
    const block = stylesCss.slice(start, start + 260);
    expect(block).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
    // Sotto 768 px resta una colonna sola (la regola base è una colonna flex).
    expect(rule(".fa-matchday-competition__fixtures")).toContain("flex-direction: column");
  });

  it("(d) Formazione a 1280 px: la Tribuna prende due terzi accanto alla Panchina e si divide in due colonne", () => {
    const start = stylesCss.indexOf("@media (min-width: 80rem) {\n  .fa-formation-layout__benches {");
    expect(start, "regola della Tribuna a 1280 px").toBeGreaterThanOrEqual(0);
    const block = stylesCss.slice(start, start + 700);
    expect(block).toContain("grid-template-columns: minmax(0, 1fr) minmax(0, 2fr)");
    expect(block).toContain('[data-testid="formation-bench-tribuna"]');
    expect(block).toContain("column-count: 2");
    expect(block).toContain("break-inside: avoid");
  });
});
