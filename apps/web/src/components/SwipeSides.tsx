import { useRef, useState, type ReactNode } from "react";

/**
 * Le due squadre di una partita (scontro fantallenatori o partita dei turni europei) come due
 * pagine affiancate: un selettore in alto e lo swipe di lato per passare dall'una all'altra.
 * Su schermi larghi il selettore è nascosto e le due colonne restano affiancate (CSS).
 */
export type SwipeSideTeam = { label: string; icon?: ReactNode };

export function SwipeSides({
  teams,
  children,
  rowId,
  testId = "swipe-sides",
}: {
  /** Nome intero (mai tagliato) e, sopra, stemma o avatar di ciascuna squadra. */
  teams: readonly SwipeSideTeam[];
  children: ReactNode;
  rowId?: string;
  testId?: string;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState(0);
  const go = (index: number) => {
    const row = rowRef.current;
    setActive(index);
    const target = row?.children[index] as HTMLElement | undefined;
    if (row && target) {
      row.scrollTo?.({ left: target.offsetLeft - row.offsetLeft, behavior: "smooth" });
    }
  };
  const onScroll = () => {
    const row = rowRef.current;
    if (!row || row.children.length < 2) {
      return;
    }
    const second = row.children[1] as HTMLElement;
    setActive(row.scrollLeft > (second.offsetLeft - row.offsetLeft) / 2 ? 1 : 0);
  };
  return (
    <div className="fa-swipe-sides" data-testid={testId}>
      {teams.length === 2 ? (
        <div className="fa-sidepager" role="tablist" aria-label="Squadre" data-testid={`${testId}-pager`}>
          {teams.map((team, index) => (
            <button
              key={index}
              type="button"
              role="tab"
              aria-selected={active === index}
              className={`fa-sidepager__tab${active === index ? " fa-sidepager__tab--active" : ""}`}
              onClick={() => go(index)}
              data-testid={`${testId}-tab-${index}`}
            >
              {team.icon ? <span className="fa-sidepager__icon">{team.icon}</span> : null}
              <span className="fa-sidepager__label">{team.label}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="fa-pitch-row" id={rowId} ref={rowRef} onScroll={onScroll}>
        {children}
      </div>
    </div>
  );
}
