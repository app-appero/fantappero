import { FAQ_HELP, playerAvatarUrl } from "@fantappero/contracts";
import type { FantasyRole, FantasyTeam } from "@fantappero/contracts";
import {
  Badge,
  Button,
  Input,
  PlayerPhotoBadge,
  RoleBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@fantappero/ui";
import { useEffect, useState } from "react";
import { AthleteName } from "../../athletes/AthleteCard";
import { FaqHelpButton } from "../../components/FaqHelpButton";
import { RosterActionButton, RosterColLabel } from "./RosterActionButton";
import {
  compositionStatusLabel,
  compositionStatusVariant,
  ROLE_SECTION_ORDER,
  ROLE_SECTION_TITLE,
  ROSTER_PAGE_SIZE,
  roleBadgeVariant,
} from "./rosterHelpers";

type RosterSlot = FantasyTeam["slots"][number];

function PurchaseCreditsCell({
  slot,
  canEdit,
  busy,
  onUpdatePurchaseCredits,
}: {
  slot: RosterSlot;
  canEdit: boolean;
  busy: boolean;
  onUpdatePurchaseCredits?: (
    slotIndex: number,
    athleteId: string,
    purchaseCredits: number,
  ) => void | Promise<void>;
}) {
  const [draft, setDraft] = useState(String(slot.purchaseCredits ?? 0));

  useEffect(() => {
    setDraft(String(slot.purchaseCredits ?? 0));
  }, [slot.purchaseCredits]);

  if (!canEdit || !slot.athleteId || !onUpdatePurchaseCredits) {
    return <>{slot.purchaseCredits ?? "—"}</>;
  }

  const parsed = Number.parseInt(draft, 10);
  const isValid = Number.isFinite(parsed) && parsed >= 0;
  const isDirty = isValid && parsed !== (slot.purchaseCredits ?? 0);
  const athleteId = slot.athleteId;

  return (
    <div className="fa-roster-price-edit">
      <Input
        type="number"
        min={0}
        aria-label={`Prezzo acquisto ${slot.athleteName ?? "calciatore"}`}
        value={draft}
        disabled={busy}
        onChange={(event) => setDraft(event.target.value)}
        data-testid={`roster-purchase-credits-${athleteId}`}
      />
      {isDirty ? (
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          data-testid={`roster-purchase-credits-save-${athleteId}`}
          onClick={() => void onUpdatePurchaseCredits(slot.slotIndex, athleteId, parsed)}
        >
          Salva
        </Button>
      ) : null}
    </div>
  );
}

function RosterRoleTable({
  testId,
  title,
  badge,
  slots,
  countLabel,
  canEdit,
  adminBusy,
  onReleaseAthlete,
  onUpdatePurchaseCredits,
}: {
  testId: string;
  title: string;
  badge?: FantasyRole;
  slots: RosterSlot[];
  countLabel: string;
  canEdit: boolean;
  adminBusy: boolean;
  onReleaseAthlete: (athleteId: string) => void | Promise<void>;
  onUpdatePurchaseCredits?: (
    slotIndex: number,
    athleteId: string,
    purchaseCredits: number,
  ) => void | Promise<void>;
}) {
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(slots.length / ROSTER_PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pagedSlots = slots.slice(
    safePage * ROSTER_PAGE_SIZE,
    safePage * ROSTER_PAGE_SIZE + ROSTER_PAGE_SIZE,
  );

  return (
    <section className="fa-roster-role-section" data-testid={testId}>
      <h3 className="fa-roster-role-section__title">
        {badge ? <Badge variant={roleBadgeVariant(badge)}>{badge}</Badge> : null} {title}
        <span className="fa-roster-role-section__count">{countLabel}</span>
      </h3>
      {slots.length === 0 ? (
        <p className="fa-roster-role-section__empty">Nessun giocatore in questo ruolo.</p>
      ) : (
        <>
          <Table compact className="fa-roster-table fa-roster-table--rosa">
            <TableHead>
              <TableRow>
                <TableHeaderCell className="fa-roster-col fa-roster-col--name">
                  <RosterColLabel full="Calciatore" short="Nome" />
                </TableHeaderCell>
                <TableHeaderCell className="fa-roster-col fa-roster-col--club">Club</TableHeaderCell>
                <TableHeaderCell className="fa-roster-col fa-roster-col--credits">
                  <RosterColLabel full="Crediti acquisto" short="Cr" />
                </TableHeaderCell>
                <TableHeaderCell className="fa-roster-col fa-roster-col--slot">
                  <RosterColLabel full="Slot" short="#" />
                </TableHeaderCell>
                {canEdit ? (
                  <TableHeaderCell className="fa-roster-col fa-roster-col--action">
                    <RosterColLabel full="Azione" short="" />
                  </TableHeaderCell>
                ) : null}
              </TableRow>
            </TableHead>
            <TableBody>
              {pagedSlots.map((slot) => (
                <TableRow key={slot.id}>
                  <TableCell className="fa-roster-col fa-roster-col--name">
                    <span className="fa-auction-player">
                      {slot.athleteId ? (
                        <PlayerPhotoBadge
                          className="fa-auction-player__role"
                          photoUrl={playerAvatarUrl(slot.athleteId, slot.clubName)}
                          role={slot.role}
                        />
                      ) : slot.role ? (
                        <RoleBadge className="fa-auction-player__role" code={slot.role} />
                      ) : null}
                      {/* Nome e badge in un blocco che va a capo: in colonna stretta il badge
                          scende sotto il nome invece di schiacciarlo a 0 px (QA 20-21/11). */}
                      <span className="fa-auction-player__text">
                        <AthleteName className="fa-auction-player__name" athleteId={slot.athleteId}>
                          {slot.athleteName ?? "Calciatore"}
                        </AthleteName>
                        {slot.exceedsRoleQuota ? (
                          // Il «?» apre «Ho un giocatore in esubero: cosa faccio?» (FAQ 1.4).
                          <span className="fa-faq-help-inline">
                            <Badge
                              variant="warning"
                              className="fa-auction-player__badge"
                              data-testid={`roster-pending-badge-${slot.athleteId ?? slot.slotIndex}`}
                              title="Scambio accettato con la rosa già al completo (per ruolo o nel totale): svincola qualcuno per schierarlo."
                            >
                              In esubero
                            </Badge>
                            <FaqHelpButton
                              faqId={FAQ_HELP.surplus}
                              data-testid={`roster-pending-help-${slot.athleteId ?? slot.slotIndex}`}
                            />
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="fa-roster-col fa-roster-col--club">{slot.clubName ?? "—"}</TableCell>
                  <TableCell className="fa-roster-col fa-roster-col--credits">
                    <PurchaseCreditsCell
                      slot={slot}
                      canEdit={canEdit}
                      busy={adminBusy}
                      onUpdatePurchaseCredits={onUpdatePurchaseCredits}
                    />
                  </TableCell>
                  <TableCell className="fa-roster-col fa-roster-col--slot">{slot.slotIndex + 1}</TableCell>
                  {canEdit ? (
                    <TableCell className="fa-roster-col fa-roster-col--action">
                      {slot.athleteId ? (
                        <RosterActionButton
                          action="release"
                          disabled={adminBusy}
                          testId={`roster-admin-release-${slot.athleteId}`}
                          label={`Rimuovi ${slot.athleteName ?? "calciatore"}`}
                          onClick={() => void onReleaseAthlete(slot.athleteId!)}
                        />
                      ) : null}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {pageCount > 1 ? (
            <div className="fa-roster-role-section__pagination" data-testid={`${testId}-pagination`}>
              <Button
                type="button"
                variant="ghost"
                disabled={safePage === 0}
                onClick={() => setPage((current) => Math.max(0, current - 1))}
              >
                Precedente
              </Button>
              <span>
                Pagina {safePage + 1} di {pageCount}
              </span>
              <Button
                type="button"
                variant="ghost"
                disabled={safePage >= pageCount - 1}
                onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
              >
                Successiva
              </Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

export function RosterFilledSummary({
  viewedTeam,
  filledByRole,
  canEdit,
  adminBusy,
  onReleaseAthlete,
  onUpdatePurchaseCredits,
}: {
  viewedTeam: FantasyTeam;
  filledByRole: Record<FantasyRole | "unknown", RosterSlot[]>;
  canEdit: boolean;
  adminBusy: boolean;
  onReleaseAthlete: (athleteId: string) => void | Promise<void>;
  onUpdatePurchaseCredits?: (
    slotIndex: number,
    athleteId: string,
    purchaseCredits: number,
  ) => void | Promise<void>;
}) {
  // Telefono: un reparto alla volta (chip P · D · C · A); su schermi larghi si vedono tutti.
  const [roleTab, setRoleTab] = useState<FantasyRole | "all">("P");
  const compositionLimits = viewedTeam.composition?.limits;
  const roleLimit = (role: FantasyRole): number | null => {
    if (!compositionLimits) {
      return null;
    }
    if (role === "P") {
      return compositionLimits.goalkeepers;
    }
    if (role === "D") {
      return compositionLimits.defenders;
    }
    if (role === "C") {
      return compositionLimits.midfielders;
    }
    return compositionLimits.forwards;
  };

  return (
    <div data-testid="wireframe-roster-success">
      <p data-testid="roster-summary">
        {viewedTeam.name}: {viewedTeam.filledSlots}/{viewedTeam.rosterSize} giocatori
      </p>
      {viewedTeam.composition ? (
        <div data-testid="roster-composition">
          <p>
            Composizione:{" "}
            <Badge variant={compositionStatusVariant(viewedTeam.composition.status)}>
              <span data-testid="roster-composition-status">
                {compositionStatusLabel(viewedTeam.composition.status)}
              </span>
            </Badge>
          </p>
          <p data-testid="roster-composition-counts">
            {viewedTeam.composition.counts.P}/{viewedTeam.composition.limits.goalkeepers}P ·{" "}
            {viewedTeam.composition.counts.D}/{viewedTeam.composition.limits.defenders}D ·{" "}
            {viewedTeam.composition.counts.C}/{viewedTeam.composition.limits.midfielders}C ·{" "}
            {viewedTeam.composition.counts.A}/{viewedTeam.composition.limits.forwards}A ·{" "}
            {viewedTeam.composition.competitionCount} campionati
          </p>
          {viewedTeam.composition.issues.length > 0 ? (
            <ul data-testid="roster-composition-issues">
              {viewedTeam.composition.issues.map((issue) => (
                <li key={`${issue.code}-${issue.message}`}>{issue.message}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <div className="fa-roster-rolechips" role="group" aria-label="Reparto" data-testid="roster-role-chips">
        <button
          type="button"
          aria-pressed={roleTab === "all"}
          className={`fa-roster-rolechips__chip${roleTab === "all" ? " fa-roster-rolechips__chip--active" : ""}`}
          onClick={() => setRoleTab("all")}
        >
          Tutti {ROLE_SECTION_ORDER.reduce((total, role) => total + filledByRole[role].length, 0)}
        </button>
        {ROLE_SECTION_ORDER.map((role) => (
          <button
            key={role}
            type="button"
            aria-pressed={roleTab === role}
            className={`fa-roster-rolechips__chip${roleTab === role ? " fa-roster-rolechips__chip--active" : ""}`}
            onClick={() => setRoleTab(role)}
            data-testid={`roster-role-chip-${role}`}
          >
            {role} {filledByRole[role].length}
          </button>
        ))}
      </div>
      <div
        className={`fa-roster-role-tables fa-roster-role-tables--tab-${roleTab}`}
        data-testid="roster-filled-table"
      >
        {ROLE_SECTION_ORDER.map((role) => {
          const slots = filledByRole[role];
          const limit = roleLimit(role);
          return (
            <RosterRoleTable
              key={role}
              testId={`roster-filled-table-${role}`}
              title={ROLE_SECTION_TITLE[role]}
              badge={role}
              slots={slots}
              countLabel={`${slots.length}${limit != null ? `/${limit}` : ""}`}
              canEdit={canEdit}
              adminBusy={adminBusy}
              onReleaseAthlete={onReleaseAthlete}
              onUpdatePurchaseCredits={onUpdatePurchaseCredits}
            />
          );
        })}
        {filledByRole.unknown.length > 0 ? (
          <RosterRoleTable
            testId="roster-filled-table-unknown"
            title="Senza ruolo"
            slots={filledByRole.unknown}
            countLabel={String(filledByRole.unknown.length)}
            canEdit={canEdit}
            adminBusy={adminBusy}
            onReleaseAthlete={onReleaseAthlete}
            onUpdatePurchaseCredits={onUpdatePurchaseCredits}
          />
        ) : null}
      </div>
    </div>
  );
}
