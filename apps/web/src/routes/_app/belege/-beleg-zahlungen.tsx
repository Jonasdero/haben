import { Link } from "@tanstack/react-router";
import { KeineZahlung, ZahlungZeilen } from "../../../components/Zahlungen.tsx";
import type { Detail } from "./-beleg-vorschau.tsx";

/**
 * Karte „Zahlungen“ am gebuchten Beleg (#2187), wie an der Rechnung: je Zuordnung eines Umsatzes bzw. Zeile im Kassenbuch
 * eine Zeile, auch bei Teilzahlungen. null lädt der Server für Entwürfe, Stornos und privat Bezahltes; dann fehlt die Karte.
 * Ist der Beleg über das Konto offen und gibt es ein Konto für Umsätze von Hand, führt „Zahlung von Hand eintragen“ dorthin (#1867)
 */
export function BelegZahlungen({
  documentId,
  payments,
  ausgeglichen,
  rolle,
  zahlungVonHand,
}: {
  documentId: string;
  payments: Detail["payments"];
  ausgeglichen: boolean;
  rolle: string;
  zahlungVonHand: boolean;
}) {
  if (!payments) return null;
  return (
    <section className="card" aria-labelledby="beleg-zahlungen-heading">
      <h2 id="beleg-zahlungen-heading">Zahlungen</h2>
      {payments.length === 0 && <KeineZahlung rolle={rolle} ausgeglichen={ausgeglichen} />}
      <ZahlungZeilen zahlungen={payments} rolle={rolle} />
      {zahlungVonHand && (
        <div className="actions">
          <Link className="btn" to="/bank" search={{ beleg: documentId }}>
            Zahlung von Hand eintragen
          </Link>
        </div>
      )}
    </section>
  );
}
