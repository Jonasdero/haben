import { formatCurrency } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { DeliveryStatus } from "../../../components/DeliveryStatus.tsx";
import { ZeilenAktionen } from "../../../components/ZeilenAktionen.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useBereichAktiv } from "../../../lib/use-bereich.ts";
import type { getOrderConfirmations } from "../../../server/functions/order-confirmations.ts";

/** Zeilen der Liste mit Lieferstand (#2712) */
export function ConfirmationTable({ rows }: { rows: Awaited<ReturnType<typeof getOrderConfirmations>>["data"] }) {
  // Bei ausgeblendeten Lieferscheinen (Einstellungen › Bereiche) nur, wo schon geliefert ist
  const lieferscheine = useBereichAktiv("/lieferscheine");
  const lieferstand = lieferscheine || rows.some((row) => row.delivery !== "none");
  return (
    <div className="table">
      <div className="table-row head invoice-cols confirmation-cols">
        <div>Nummer</div>
        <div>Kunde</div>
        <div>Datum</div>
        <div className="num">Brutto</div>
        <div>{lieferstand && "Lieferstand"}</div>
      </div>
      {rows.map((row) => (
        <div key={row.id} className="doc-wrap">
          <Link to="/auftragsbestaetigungen/$id" params={{ id: row.id }} className="table-row invoice-cols confirmation-cols">
            <div className="mono small">{row.number}</div>
            <div>
              {row.customer}
              {row.externalSource && (
                <span className="muted small" style={{ display: "block" }}>
                  {row.externalSource} · {row.externalId}
                </span>
              )}
            </div>
            <div className="muted small">{formatDate(row.issueDate)}</div>
            <div className="num">{formatCurrency(row.gross, row.currency)}</div>
            <div>{(lieferscheine || row.delivery !== "none") && <DeliveryStatus state={row.delivery} />}</div>
          </Link>
          <ZeilenAktionen
            name={`${row.number}, ${row.customer}`}
            pdfUrl={`/api/auftragsbestaetigung/${row.id}`}
            teilen={[`/api/auftragsbestaetigung/${row.id}`]}
            items={[{ key: "open", label: "Öffnen", icon: "order-confirmation", href: `/auftragsbestaetigungen/${row.id}` }]}
          />
        </div>
      ))}
    </div>
  );
}
