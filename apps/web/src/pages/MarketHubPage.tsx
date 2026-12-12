import { Tab, TabList, TabPanel, Tabs } from "@fantappero/ui";
import { useAuth } from "../auth/AuthContext";
import { RequirePermissions } from "../auth/RequirePermissions";
import { MarketGateBar } from "../market/MarketGateBar";
import { MarketGateProvider } from "../market/MarketGateContext";
import { useLocation, useNavigate } from "../router/simpleRouter";
import { AuctionHubPage } from "./AuctionHubPage";
import { MarketPage } from "./MarketPage";
import { RosterPage } from "./RosterPage";
import { WaiverPage } from "./WaiverPage";
import { SHOW_WAIVER_TAB } from "./marketHubFlags";

// Mercato svincolati (sessione a buste chiuse) nascosta dalla tab bar: ADR-0006.
// Dall'11/12/2026 (decisione 6: svincoli in Fase 2) anche l'URL diretto (/svincoli,
// /svincolati) apre la Rosa invece della pagina; backend intatto. Riattivare riportando
// questo flag a true. «/svincolati» è il link delle notifiche con gli esiti degli svincolati.

const TABS = [
  { value: "rosa", label: "Rosa", path: "/rosa", matchPaths: ["/rosa"], permission: "roster:view" as const },
  {
    value: "asta",
    label: "Asta",
    path: "/asta",
    matchPaths: ["/asta", "/asta-live"],
    permission: "market:view" as const,
  },
  {
    value: "svincoli",
    label: "Svincolati",
    path: "/svincoli",
    matchPaths: ["/svincoli", "/svincolati"],
    permission: "market:view" as const,
  },
  { value: "mercato", label: "Scambi", path: "/mercato", matchPaths: ["/mercato"], permission: "market:view" as const },
];

/**
 * Rosa/Asta/Svincolati/Scambi riuniti in un'unica pagina: sono tutti movimento giocatori.
 * La tab "svincoli" è nascosta (`SHOW_WAIVER_TAB`) e la tab "mercato" (route invariata
 * `/mercato`) mostra solo `MarketPage`, ora limitata alla proposta/gestione scambi — ADR-0006.
 */
export function MarketHubPage() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { can } = useAuth();
  const matchedTab = TABS.find((tab) => tab.matchPaths.includes(pathname))?.value ?? "rosa";
  const activeTab = matchedTab === "svincoli" && !SHOW_WAIVER_TAB ? "rosa" : matchedTab;

  return (
    <MarketGateProvider>
      <MarketGateBar />
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          const target = TABS.find((tab) => tab.value === value);
          if (!target) return;
          const persona = new URLSearchParams(search).get("persona");
          navigate(persona ? `${target.path}?persona=${encodeURIComponent(persona)}` : target.path);
        }}
        aria-label="Mercato"
      >
        <TabList>
          {TABS.filter((tab) => can([tab.permission]) && (tab.value !== "svincoli" || SHOW_WAIVER_TAB)).map(
            (tab) => (
              <Tab key={tab.value} value={tab.value}>
                {tab.label}
              </Tab>
            ),
          )}
        </TabList>
        <TabPanel value="rosa">
          <RequirePermissions required={["roster:view"]}>
            <RosterPage />
          </RequirePermissions>
        </TabPanel>
        <TabPanel value="asta">
          <RequirePermissions required={["market:view"]}>
            <AuctionHubPage />
          </RequirePermissions>
        </TabPanel>
        {SHOW_WAIVER_TAB ? (
          <TabPanel value="svincoli">
            <RequirePermissions required={["market:view"]}>
              <WaiverPage />
            </RequirePermissions>
          </TabPanel>
        ) : null}
        <TabPanel value="mercato">
          <RequirePermissions required={["market:view"]}>
            <MarketPage />
          </RequirePermissions>
        </TabPanel>
      </Tabs>
    </MarketGateProvider>
  );
}
