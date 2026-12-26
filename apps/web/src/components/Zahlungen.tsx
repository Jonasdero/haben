import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { formatDate } from "../lib/format.ts";
import { siehtSeite } from "../lib/rollen.ts";
import { VorgangLink } from "./Ledger.tsx";

/** Eine Zahlung, wie sie Rechnung und Beleg laden (invoicePaymentList, documentPaymentList) */
export interface Zahlung {
  id: string;
  date: string;
  amount: number;
  via: "bank" | "bar";
  cashNumber: number | null;
  transactionId: string | null;
  reversed: boolean;
}

/**
 * Zeilen der Karte „Zahlungen“ an Rechnung und Beleg (#2187): Bankzahlung mit Link auf ihren Umsatz, dort steht ihre
 * Buchung (#1855); Barzahlung mit ihrer Zeile im Kassenbuch. Bank und Kasse sieht die Steuerberatung nicht, dort bleibt Text.
 */
export function ZahlungZeilen({ zahlungen, rolle }: { zahlungen: Zahlung[]; rolle: string }) {
  return zahlungen.map((p) => (
    <div key={p.id} className="history-row">
      <span style={{ textDecoration: p.reversed ? "line-through" : undefined }}>
        {p.transactionId ? (
          <VorgangLink vorgang={{ to: "/bank", umsatz: p.transactionId }} rolle={rolle}>
            Bank
          </VorgangLink>
        ) : p.via === "bar" ? (
          "bar"
        ) : (
          "Bank"
        )}{" "}
        am {formatDate(p.date)}
        {p.via === "bar" && (
          <span className="small muted">
            {" "}
            · {siehtSeite(rolle, "/kasse") ? <Link to="/kasse">Kassenbuch Nr. {p.cashNumber}</Link> : `Kassenbuch Nr. ${p.cashNumber}`}
          </span>
        )}
      </span>
      <span className="small muted">{p.reversed ? (p.via === "bar" ? "storniert" : "aufgehoben") : formatEuro(p.amount)}</span>
    </div>
  ));
}

/** „Noch keine Zahlung“ mit dem Weg in den Bankabgleich, für die Steuerberatung ohne Link; `ausgeglichen`, wenn trotzdem nichts offen ist */
export function KeineZahlung({ rolle, ausgeglichen = false }: { rolle: string; ausgeglichen?: boolean }) {
  if (ausgeglichen) {
    return (
      <p className="small muted" style={{ margin: 0 }}>
        Ohne Zahlung ausgeglichen.
      </p>
    );
  }
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Noch keine Zahlung. Überweisungen ordnest du im {siehtSeite(rolle, "/bank") ? <Link to="/bank">Bankabgleich</Link> : "Bankabgleich"} zu.
    </p>
  );
}
