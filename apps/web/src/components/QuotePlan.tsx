import { formatCurrency, formatPercent, PLAN_ROW_STATUS_LABEL, planShareLabel, type PlanRowStatus } from "@haben/core";
import type { getQuoteDetail } from "../server/functions/quotes.ts";
import { Status, type StatusLook } from "./Status.tsx";
import { RechnungLink } from "../lib/use-rolle.tsx";

type Overview = NonNullable<Awaited<ReturnType<typeof getQuoteDetail>>["plan"]>;

// Festgeschrieben heißt hier: abgerechnet, die Zahlung steht noch aus
const LOOK: Record<PlanRowStatus, Omit<StatusLook, "text">> = {
  offen: {},
  entwurf: { draft: true },
  festgeschrieben: { tone: "info" },
  bezahlt: { tone: "ok" },
};

/**
 * Zahlungsplan auf dem festgeschriebenen Angebot: je Zeile Plan (netto und brutto), Ist mit Link zur Rechnung, Status
 * und der Knopf für die Abschlagsrechnung bzw. beim Rest die Schlussrechnung; darunter der Fortschritt. Ohne abziehbaren
 * Abschlag ließe sich die Schlussrechnung nicht festschreiben, dann steht beim Rest der Grund (#4047).
 */
export function QuotePlan({
  plan,
  currency,
  taxed,
  canBill,
  canSchluss,
  busy,
  onAbschlag,
  onSchluss,
}: {
  plan: Overview;
  /** Währung des Angebots; Plan und Rechnungen daraus stehen darin (#516) */
  currency: string;
  /** Mit Steuerausweis: Netto und Brutto, sonst ein Betrag */
  taxed: boolean;
  /** Aus dem Angebot lässt sich noch eine Rechnung erstellen, dieselbe Bedingung wie im Kopf der Seite */
  canBill: boolean;
  /** Mindestens ein Abschlag, den die Schlussrechnung abzieht (finalAbschlaege) */
  canSchluss: boolean;
  busy: boolean;
  onAbschlag: (row: number) => void;
  onSchluss: () => void;
}) {
  const { progress } = plan;
  return (
    <section className="card" aria-labelledby="plan-heading">
      <h2 id="plan-heading">Zahlungsplan</h2>
      {plan.problem && (
        <p className="field-error" role="alert" style={{ margin: 0 }}>
          {plan.problem}. Passe die Auswahl an oder schreib ein neues Angebot.
        </p>
      )}
      {plan.rows.map((row) => {
        const rest = row.share.kind === "rest";
        return (
          <div key={row.index} className="history-row">
            <span style={{ minWidth: 0 }}>
              <strong>
                {row.index + 1}. {row.label}
              </strong>{" "}
              · {planShareLabel(row.share, formatPercent, (cents) => formatCurrency(cents, currency), "Rest")}
              {row.due && ` · fällig bei ${row.due}`}
              <span className="small muted" style={{ display: "block" }}>
                Plan:{" "}
                <span className="amount">
                  {taxed ? `${formatCurrency(row.net, currency)} netto · ${formatCurrency(row.gross, currency)} brutto` : formatCurrency(row.gross, currency)}
                </span>
              </span>
              {row.invoice && (
                <span className="small muted" style={{ display: "block" }}>
                  Ist:{" "}
                  <RechnungLink id={row.invoice.id} entwurf={!row.invoice.number}>
                    {rest ? "Schlussrechnung" : "Abschlagsrechnung"} {row.invoice.number ?? "(Entwurf)"}
                  </RechnungLink>{" "}
                  · <span className="amount">{formatCurrency(row.invoice.gross, currency)}</span>
                </span>
              )}
              {canBill && row.status === "offen" && !plan.problem && (
                <RowAction rest={rest} nr={row.index + 1} canSchluss={canSchluss} busy={busy} onClick={() => (rest ? onSchluss() : onAbschlag(row.index))} />
              )}
            </span>
            <Status {...LOOK[row.status]}>{PLAN_ROW_STATUS_LABEL[row.status]}</Status>
          </div>
        );
      })}
      <p className="small" style={{ margin: 0 }} aria-live="polite">
        Abgerechnet <span className="amount">{formatCurrency(progress.billed, currency)}</span> von{" "}
        <span className="amount">{formatCurrency(progress.total, currency)}</span> ({formatPercent(progress.percent)}), offen{" "}
        <span className="amount">{formatCurrency(progress.open, currency)}</span>
      </p>
      <progress value={Math.max(0, Math.min(progress.billed, progress.total))} max={Math.max(progress.total, 1)} aria-label="Abgerechnet vom Auftrag" />
    </section>
  );
}

/** Knopf einer offenen Zeile, beim Rest ohne abziehbaren Abschlag stattdessen, wann er erscheint */
function RowAction({ rest, nr, canSchluss, busy, onClick }: { rest: boolean; nr: number; canSchluss: boolean; busy: boolean; onClick: () => void }) {
  if (rest && !canSchluss) {
    return (
      <span className="small muted" style={{ display: "block" }}>
        nach einem festgeschriebenen Abschlag
      </span>
    );
  }
  const text = rest ? "Schlussrechnung erstellen" : "Abschlagsrechnung erstellen";
  return (
    <button type="button" className="btn btn-sm" style={{ marginTop: 6 }} onClick={onClick} disabled={busy} aria-label={`${text}: Zahlung ${nr}`}>
      {text}
    </button>
  );
}
