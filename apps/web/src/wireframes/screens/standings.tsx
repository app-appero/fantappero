import {
  Breadcrumb,
  PageContainer,
  StandingsTable,
  WireframeSection,
} from "@fantappero/ui";
import { WireframePage } from "../WireframePage";

const DEMO_STANDINGS = [
  {
    id: "1",
    position: 1,
    teamName: "Rivali FC",
    played: 11,
    won: 7,
    drawn: 3,
    lost: 1,
    points: 24,
    goalsFor: 820,
    goalsAgainst: 760,
  },
  {
    id: "2",
    position: 2,
    teamName: "La tua squadra",
    played: 11,
    won: 6,
    drawn: 4,
    lost: 1,
    points: 22,
    goalsFor: 798,
    goalsAgainst: 772,
    isCurrentUser: true,
    highlightLabel: "Tu",
  },
  {
    id: "3",
    position: 3,
    teamName: "Underdogs",
    played: 11,
    won: 5,
    drawn: 4,
    lost: 2,
    points: 19,
    goalsFor: 755,
    goalsAgainst: 780,
  },
];

export function StandingsWireframe() {
  return (
    <PageContainer
      title="Classifica"
      density="compact"
      header={
        <Breadcrumb
          items={[
            { label: "Leghe", href: "/leghe" },
            { label: "Classifica" },
          ]}
        />
      }
    >
      <WireframePage
        screenId="standings"
        successContent={
          <WireframeSection label="Ranking lega" testId="wireframe-region-standings">
            <StandingsTable
              caption="Classifica lega"
              positionLabel="Pos."
              teamLabel="Squadra"
              playedLabel="G"
              wonLabel="V"
              drawnLabel="N"
              lostLabel="P"
              pointsLabel="Pt"
              goalsLabel="GF:GS"
              rows={DEMO_STANDINGS}
            />
          </WireframeSection>
        }
      />
    </PageContainer>
  );
}
