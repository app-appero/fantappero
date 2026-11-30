import { movesBadgeLabel, movesBadgeTone } from "@fantappero/contracts";
import { Badge } from "../Badge.js";

export type MovesBadgeProps = {
  used: number;
  max: number;
  /** Testo lungo «Mosse 2/3» (intestazioni larghe) invece dei pallini (righe strette). */
  variant?: "dots" | "text";
  className?: string;
};

const TONE_VARIANT = { neutral: "neutral", warning: "warning", danger: "danger" } as const;

/**
 * Mosse tattiche usate da un allenatore. Solo informativo (non cliccabile): l'informazione
 * non dipende dal colore, perché c'è sempre il numero «2/3» e i pallini pieni.
 */
export function MovesBadge({ used, max, variant = "dots", className }: MovesBadgeProps) {
  const label = movesBadgeLabel(used, max);
  return (
    <Badge
      variant={TONE_VARIANT[movesBadgeTone(used, max)]}
      className={["fa-moves-badge", className].filter(Boolean).join(" ")}
      role="img"
      aria-label={label}
      title={label}
      data-testid="moves-badge"
    >
      {variant === "dots" ? (
        <>
          <span className="fa-moves-badge__dots" aria-hidden="true">
            {Array.from({ length: max }, (_, index) => (
              <span
                key={index}
                className={
                  index < used
                    ? "fa-moves-badge__dot fa-moves-badge__dot--on"
                    : "fa-moves-badge__dot"
                }
              />
            ))}
          </span>
          <span aria-hidden="true">
            {used}/{max}
          </span>
        </>
      ) : (
        <span aria-hidden="true">
          Mosse {used}/{max}
        </span>
      )}
    </Badge>
  );
}
