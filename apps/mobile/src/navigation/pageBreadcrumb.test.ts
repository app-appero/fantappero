import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  BREADCRUMB_HIT_SLOP_SIDE_DP,
  BREADCRUMB_MIN_TOUCH_DP,
  BREADCRUMB_ROW_HEIGHT_DP,
  LEAGUES_CRUMB_LABEL,
  MY_LEAGUES_TITLE,
  OPERATIONS_CRUMB_LABEL,
  UNKNOWN_LEAGUE_CRUMB_LABEL,
  adminBreadcrumbItems,
  adminBreadcrumbPage,
  breadcrumbHitSlop,
  breadcrumbIsLink,
  breadcrumbTargetRoute,
  breadcrumbText,
  crumbShrink,
  leagueBreadcrumbItems,
  leaguesBreadcrumbItems,
} from "./pageBreadcrumb.ts";

/**
 * Percorso in alto nell'app (scelta di stile 2 di Rosario, ripasso del design sul 1.6): «Leghe › nome
 * lega › pagina» e «Operazioni › pagina», con le stesse pagine e le stesse etichette del sito
 * (`apps/web/src/components/PageBreadcrumbs.tsx`, commit «Stile n. 2»). I test leggono i sorgenti
 * dell'app E del sito, così le due parti non si scostano.
 */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const readWeb = (path: string) => readFileSync(new URL(`../../../web/src/${path}`, import.meta.url), "utf8");

describe("percorso in alto: voci e destinazioni", () => {
  it("pagina di una lega: «Leghe › nome lega › pagina»; «Leghe» e il nome si toccano, la pagina no", () => {
    const items = leagueBreadcrumbItems("Lega Amici", [{ label: "Classifica" }]);
    assert.deepEqual(items.map((item) => item.label), ["Leghe", "Lega Amici", "Classifica"]);
    assert.deepEqual(items.map((item) => item.target), ["my-leagues", "league-home", undefined]);
    assert.deepEqual(items.map((_, index) => breadcrumbIsLink(items, index)), [true, true, false]);
    assert.equal(breadcrumbText(items), "Leghe › Lega Amici › Classifica");
  });

  it("Home lega: «Leghe › nome lega», con il nome come pagina corrente (non si tocca)", () => {
    const items = leagueBreadcrumbItems("Lega Amici");
    assert.deepEqual(items.map((item) => item.label), ["Leghe", "Lega Amici"]);
    assert.deepEqual(items.map((_, index) => breadcrumbIsLink(items, index)), [true, false]);
  });

  it("lega non ancora nota o nome di soli spazi: «Lega», come sul sito", () => {
    assert.equal(UNKNOWN_LEAGUE_CRUMB_LABEL, "Lega");
    assert.equal(leagueBreadcrumbItems(null)[1]?.label, "Lega");
    assert.equal(leagueBreadcrumbItems("   ")[1]?.label, "Lega");
    assert.equal(leagueBreadcrumbItems("  Lega Amici  ")[1]?.label, "Lega Amici");
  });

  it("pagine senza lega: «Leghe › pagina»; «Profilo › Segnala un problema»; le sole voci non si toccano", () => {
    const invites = leaguesBreadcrumbItems("Inviti ricevuti");
    assert.equal(breadcrumbText(invites), "Leghe › Inviti ricevuti");
    assert.deepEqual(invites.map((_, index) => breadcrumbIsLink(invites, index)), [true, false]);
    // Una sola voce (Profilo, Aiuto, Notifiche, Le mie leghe): è la pagina corrente, nessun tocco.
    assert.equal(breadcrumbIsLink([{ label: "Profilo", target: "profile" }], 0), false);
  });

  it("pannello operatore: «Operazioni › pagina», «Operazioni» riporta al Riepilogo tranne nel Riepilogo", () => {
    assert.equal(OPERATIONS_CRUMB_LABEL, "Operazioni");
    const turni = adminBreadcrumbItems("Turni");
    assert.equal(breadcrumbText(turni), "Operazioni › Turni");
    assert.equal(turni[0]?.target, "operations");
    assert.equal(breadcrumbIsLink(turni, 0), true);
    const home = adminBreadcrumbItems("Riepilogo", { current: true });
    assert.equal(home[0]?.target, undefined);
    assert.equal(breadcrumbIsLink(home, 0), false);
    assert.equal(breadcrumbText(adminBreadcrumbItems("")), "Operazioni");
    assert.equal(breadcrumbText(adminBreadcrumbItems(undefined)), "Operazioni");
  });

  it("nel percorso l'operatore vede «Leghe» e non «Leghe globali» (come il sito), le altre pagine hanno il nome del menù", () => {
    assert.equal(adminBreadcrumbPage("admin-leagues", "Leghe globali"), "Leghe");
    assert.equal(adminBreadcrumbPage("admin-feedback", "Segnalazioni"), "Segnalazioni");
    assert.equal(adminBreadcrumbPage(undefined, undefined), "");
  });
});

describe("percorso in alto: area di tocco e riga che non va a capo", () => {
  it("la riga resta bassa (24 dp) e l'area di tocco arriva a 44 dp con hitSlop, 6 dp per lato", () => {
    const slop = breadcrumbHitSlop();
    assert.ok(BREADCRUMB_ROW_HEIGHT_DP + slop.top + slop.bottom >= BREADCRUMB_MIN_TOUCH_DP, `${slop.top}+${slop.bottom}`);
    assert.equal(slop.left, BREADCRUMB_HIT_SLOP_SIDE_DP);
    assert.equal(slop.right, BREADCRUMB_HIT_SLOP_SIDE_DP);
    // Una riga già alta 44 dp non ha bisogno di niente in verticale.
    assert.equal(breadcrumbHitSlop(44).top, 0);
  });

  it("le zone di tocco di due voci vicine non si sovrappongono: il «›» è largo più di 2 × 6 dp", () => {
    const component = read("components/PageBreadcrumb.tsx");
    assert.ok(/paddingHorizontal: spacing\.sm/.test(component), "separatore con 8 dp per lato");
    assert.ok(2 * BREADCRUMB_HIT_SLOP_SIDE_DP < 2 * 8, "6 + 6 < 8 + 8");
  });

  it("a 360 dp non va a capo: una sola riga, il nome della lega si accorcia per primo con i puntini", () => {
    assert.equal(crumbShrink(0, 3), 0, "«Leghe» non si accorcia");
    assert.equal(crumbShrink(1, 3), 3, "il nome della lega cede per primo");
    assert.equal(crumbShrink(2, 3), 0, "la pagina corrente non si accorcia mai");
    assert.equal(crumbShrink(2, 4), 0, "una voce di mezzo non diventa «Tu…» (QA 7/12, 360 dp)");
    assert.equal(crumbShrink(3, 4), 0);
    for (const count of [3, 4, 5]) {
      for (let index = 0; index < count; index += 1) {
        assert.equal(crumbShrink(index, count), index === 1 ? 3 : 0, `voce ${index} di ${count}`);
      }
    }
    assert.equal(crumbShrink(1, 2), 1, "con due voci nessuna è «la lega»");
    assert.equal(crumbShrink(0, 2), 0, "«Operazioni» non si accorcia");
    const component = read("components/PageBreadcrumb.tsx");
    assert.ok(/flexWrap: "nowrap"/.test(component));
    assert.equal((component.match(/numberOfLines=\{1\}/g) ?? []).length, 2, "ogni voce su una riga");
    assert.equal((component.match(/ellipsizeMode="tail"/g) ?? []).length, 2, "con i puntini in fondo");
    assert.ok(/flexShrink: shrink/.test(component));
    assert.ok(/minWidth: 0/.test(component), "le voci possono restringersi sotto la loro misura");
  });

  it("le voci toccabili hanno hitSlop e ruolo «link»; la pagina corrente è solo testo e lo dice al lettore di schermo", () => {
    const component = read("components/PageBreadcrumb.tsx");
    assert.ok(/hitSlop=\{breadcrumbHitSlop\(\)\}/.test(component));
    assert.ok(/accessibilityRole="link"/.test(component));
    assert.ok(/accessibilityLabel=\{`Vai a \$\{item\.label\}`\}/.test(component));
    assert.ok(/Pagina corrente: \$\{item\.label\}/.test(component));
    assert.ok(/breadcrumbIsLink\(items, index\)/.test(component), "l'ultima voce non è mai un Pressable");
    // Il «›» non si legge.
    assert.ok(/accessibilityElementsHidden/.test(component));
  });

  it("il tocco su «Leghe» apre «Le mie leghe», sul nome della lega apre la Home lega (tornando alla schermata già aperta)", () => {
    assert.deepEqual(breadcrumbTargetRoute("my-leagues"), { name: "MyLeagues" });
    assert.deepEqual(breadcrumbTargetRoute("league-home"), { name: "LeagueHome" });
    assert.deepEqual(breadcrumbTargetRoute("operations"), { name: "AdminHome" });
    assert.deepEqual(breadcrumbTargetRoute("profile"), { name: "MainTabs", params: { screen: "Profile" } });
    assert.deepEqual(breadcrumbTargetRoute("matchday"), { name: "MainTabs", params: { screen: "Matchday" } });
    assert.deepEqual(breadcrumbTargetRoute("standings"), { name: "MainTabs", params: { screen: "Standings" } });
    assert.deepEqual(breadcrumbTargetRoute("manager-directory"), { name: "ManagerDirectory" });
    // Con `pop: true` una schermata già aperta sotto si riprende (la pila non cresce a ogni tocco); se
    // non c'è si apre sopra. Mai `popTo`: senza la schermata nella pila sostituirebbe quella corrente.
    const component = read("components/PageBreadcrumb.tsx");
    assert.ok(/CommonActions\.navigate\(route\.name, route\.params, \{ pop: true \}\)/.test(component));
    assert.ok(!/popTo/.test(component.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")), "niente popTo nel codice");
    // Tutte le destinazioni sono schermate che esistono davvero nello stack dell'app o del pannello operatore.
    const root = read("navigation/RootNavigator.tsx") + read("navigation/AdminNavigator.tsx") + read("navigation/types.ts");
    for (const target of ["my-leagues", "league-home", "operations", "profile", "matchday", "standings", "manager-directory"] as const) {
      const route = breadcrumbTargetRoute(target);
      assert.ok(root.includes(route.name), `${target}: la schermata ${route.name} esiste`);
    }
  });
});

/** Le voci (etichette) del primo percorso scritto in un sorgente, con le voci fisse davanti. */
function firstBreadcrumbLabels(source: string): string[] {
  const match = /<(LeagueBreadcrumb|LeaguesBreadcrumb|AdminBreadcrumb|PageBreadcrumb|Breadcrumb)\b([\s\S]*?)\/>/.exec(source);
  assert.ok(match, "nessun percorso nel sorgente");
  const kind = match[1];
  const attrs = match[2] ?? "";
  const labels = [...attrs.matchAll(/(?:label: |page=)"([^"]+)"/g)].map((entry) => entry[1]!);
  if (kind === "LeagueBreadcrumb") return ["Leghe", "{lega}", ...labels];
  if (kind === "LeaguesBreadcrumb") return ["Leghe", ...labels];
  if (kind === "AdminBreadcrumb") return ["Operazioni", ...labels];
  return labels;
}

describe("percorso in alto: le stesse pagine e le stesse etichette del sito", () => {
  /** [pagina dell'app, pagina del sito]: il percorso scritto nei due sorgenti deve avere le stesse voci. */
  const PAGES: ReadonlyArray<readonly [string, string]> = [
    ["screens/LeagueHomeScreen.tsx", "pages/LeagueHomePage.tsx"],
    ["screens/StandingsScreen.tsx", "pages/StandingsPage.tsx"],
    ["screens/MatchdayScreen.tsx", "pages/MatchdayPage.tsx"],
    ["screens/RosterScreen.tsx", "pages/RosterPage.tsx"],
    ["screens/FormationScreen.tsx", "pages/FormationPage.tsx"],
    ["screens/MarketScreen.tsx", "pages/MarketPage.tsx"],
    ["screens/WaiverScreen.tsx", "pages/WaiverPage.tsx"],
    ["screens/AuctionHubScreen.tsx", "pages/AuctionHubPage.tsx"],
    ["screens/LeagueAdminScreen.tsx", "pages/LeagueAdminPage.tsx"],
    ["screens/ManagerDirectoryScreen.tsx", "pages/ManagerDirectoryPage.tsx"],
    ["screens/MatchupDetailScreen.tsx", "pages/MatchupDetailPage.tsx"],
    ["screens/FixtureDetailScreen.tsx", "pages/FixtureDetailPage.tsx"],
    ["screens/CreateLeagueScreen.tsx", "pages/CreateLeaguePage.tsx"],
    ["screens/JoinLeagueScreen.tsx", "pages/JoinLeaguePage.tsx"],
    ["screens/ReceivedInvitesScreen.tsx", "pages/ReceivedInvitesPage.tsx"],
    ["screens/FeedbackScreen.tsx", "pages/FeedbackPage.tsx"],
    ["screens/ProfileScreen.tsx", "pages/ProfilePage.tsx"],
    ["screens/FaqScreen.tsx", "pages/FaqPage.tsx"],
    ["screens/MyLeaguesScreen.tsx", "pages/MyLeaguesPage.tsx"],
  ];

  for (const [appFile, webFile] of PAGES) {
    it(`${appFile}: stesso percorso di ${webFile}`, () => {
      assert.deepEqual(firstBreadcrumbLabels(read(appFile)), firstBreadcrumbLabels(readWeb(webFile)));
    });
  }

  it("le voci fisse sono quelle del sito: «Leghe», «Operazioni», «Lega» e «Le mie leghe»", () => {
    const web = readWeb("components/PageBreadcrumbs.tsx");
    assert.ok(web.includes(`{ label: "${LEAGUES_CRUMB_LABEL}", href: MY_LEAGUES_PATH }`));
    assert.ok(web.includes(`label: "${OPERATIONS_CRUMB_LABEL}"`));
    assert.ok(web.includes(`UNKNOWN_LEAGUE_LABEL = "${UNKNOWN_LEAGUE_CRUMB_LABEL}"`));
    assert.ok(readWeb("pages/MyLeaguesPage.tsx").includes(`title="${MY_LEAGUES_TITLE}"`));
    assert.ok(read("screens/MyLeaguesScreen.tsx").includes("title={MY_LEAGUES_TITLE}"));
    assert.equal(MY_LEAGUES_TITLE, "Le mie leghe");
  });

  it("Profilo fantallenatore: «Classifica» se arriva dalla Classifica, altrimenti «Fantallenatori», poi il nome", () => {
    const web = readWeb("pages/CoachProfilePage.tsx");
    assert.ok(/cameFromStandings \? "Classifica" : "Fantallenatori"/.test(web));
    const screen = read("screens/CoachProfileScreen.tsx");
    assert.ok(/route\.params\.from === "classifica"/.test(screen));
    assert.ok(/\{ label: "Classifica", target: "standings" \}/.test(screen));
    assert.ok(/\{ label: "Fantallenatori", target: "manager-directory" \}/.test(screen));
    assert.ok(/\{ label: profile\?\.displayName \?\? "Profilo" \}/.test(screen), "ultima voce: il nome, come sul sito");
    // La Classifica passa da dove arriva (come `?from=classifica` sul sito).
    assert.ok(/from: "classifica"/.test(read("screens/StandingsScreen.tsx")));
    assert.ok(/from\?: "classifica"/.test(read("navigation/types.ts")));
  });

  it("le pagine del pannello operatore hanno le stesse voci del sito", () => {
    const navConfig = read("navigation/navConfig.ts");
    const labels = new Map([...navConfig.matchAll(/"(admin-[\w-]+)":\s*"([^"]+)"/g)].map((entry) => [entry[1]!, entry[2]!]));
    const WEB_ADMIN_PAGES: ReadonlyArray<readonly [string, string]> = [
      ["admin-home", "AdminDashboardPage.tsx"],
      ["admin-leagues", "AdminLeaguesPage.tsx"],
      ["admin-users", "AdminUsersPage.tsx"],
      ["admin-listone", "AdminListonePage.tsx"],
      ["admin-turni", "AdminTurniPage.tsx"],
      ["admin-jobs", "AdminJobsPage.tsx"],
      ["admin-notifications", "AdminNotificationsPage.tsx"],
      ["admin-email", "AdminEmailPage.tsx"],
      ["admin-feedback", "AdminFeedbackPage.tsx"],
      ["admin-app-version", "AdminAppVersionPage.tsx"],
    ];
    for (const [navId, webFile] of WEB_ADMIN_PAGES) {
      const webPage = /<AdminBreadcrumb page="([^"]+)"/.exec(readWeb(`pages/${webFile}`))?.[1];
      assert.ok(webPage, `${webFile}: percorso del sito`);
      assert.equal(adminBreadcrumbPage(navId, labels.get(navId)), webPage, `${navId}`);
    }
    // Nel Riepilogo «Operazioni» è la pagina corrente (non si tocca), come sul sito.
    assert.ok(/<AdminBreadcrumb page="Riepilogo" current \/>/.test(readWeb("pages/AdminDashboardPage.tsx")));
    assert.ok(/current: name === "AdminHome"/.test(read("navigation/AdminNavigator.tsx")));
  });
});

describe("percorso in alto: ogni pagina dell'app lo mostra, in ogni suo stato", () => {
  /** Pagine con il percorso in alto: ogni `<PageContainer` (anche caricamento, errore, senza permessi) ha `header=`. */
  const SCREENS = [
    "screens/LeagueHomeScreen.tsx",
    "screens/StandingsScreen.tsx",
    "screens/MatchdayScreen.tsx",
    "screens/RosterScreen.tsx",
    "screens/FormationScreen.tsx",
    "screens/MarketScreen.tsx",
    "screens/WaiverScreen.tsx",
    "screens/AuctionHubScreen.tsx",
    "screens/LeagueAdminScreen.tsx",
    "screens/ManagerDirectoryScreen.tsx",
    "screens/CoachProfileScreen.tsx",
    "screens/MatchupDetailScreen.tsx",
    "screens/FixtureDetailScreen.tsx",
    "screens/CreateLeagueScreen.tsx",
    "screens/JoinLeagueScreen.tsx",
    "screens/ReceivedInvitesScreen.tsx",
    "screens/NotificationsScreen.tsx",
    "screens/FeedbackScreen.tsx",
    "screens/ProfileScreen.tsx",
    "screens/FaqScreen.tsx",
    "screens/MyLeaguesScreen.tsx",
  ];

  it("in ognuna di queste schermate ogni PageContainer ha il suo percorso (`header=`)", () => {
    for (const file of SCREENS) {
      const source = read(file);
      const containers = (source.match(/<PageContainer\b/g) ?? []).length;
      // `header=` può stare nello stesso tag o in una costante condivisa (`matchupBreadcrumb`, `fixtureBreadcrumb`).
      const withHeader = [...source.matchAll(/<PageContainer\b[^>]*?\bheader=/gs)].length;
      assert.ok(containers > 0, file);
      assert.equal(withHeader, containers, `${file}: ${withHeader} percorsi su ${containers} PageContainer`);
    }
  });

  it("PageContainer disegna il percorso sopra il titolo, senza toccare il resto", () => {
    const container = read("layout/PageContainer.tsx");
    const header = container.indexOf("styles.header");
    const title = container.indexOf("styles.title");
    assert.ok(header > 0 && title > header, "il percorso viene prima del titolo");
    assert.ok(/header\?: React\.ReactNode;/.test(container));
  });

  it("«Le mie leghe» è una schermata dello stack, con le leghe, «Entra» che apre la Home lega, «Crea lega» e «Unisciti con codice»", () => {
    assert.ok(/MyLeagues: undefined;/.test(read("navigation/types.ts")));
    const navigator = read("navigation/RootNavigator.tsx");
    assert.ok(/name="MyLeagues"[\s\S]*?options=\{\{ title: "Le mie leghe" \}\}/.test(navigator));
    const screen = read("screens/MyLeaguesScreen.tsx");
    assert.ok(/navigation\.navigate\("LeagueHome", \{ leagueId \}\)/.test(screen));
    assert.ok(/setActiveLeagueId\(leagueId\)/.test(screen));
    assert.ok(/label="Entra"/.test(screen) && /label="Crea lega"/.test(screen) && /label="Unisciti con codice"/.test(screen));
    assert.ok(/<InitialsAvatar name=\{league\.name\}/.test(screen), "il cerchio è quello condiviso");
    assert.ok(/Non fai ancora parte di nessuna lega/.test(screen), "stesso testo del sito");
  });

  it("nel pannello operatore la barra usa lo stesso componente del percorso", () => {
    const bar = read("components/AdminBackBar.tsx");
    assert.ok(/<PageBreadcrumb items=\{breadcrumb\} \/>/.test(bar));
    assert.ok(/minHeight: 44/.test(bar), "«Indietro» resta alto 44 dp");
  });
});
