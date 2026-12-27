import { landName } from "@haben/core";
import type { EuFrage } from "../lib/eu-kunde.ts";
import { formatDate } from "../lib/format.ts";
import { UstIdVorFestschreiben } from "./UstIdVorFestschreiben.tsx";

/**
 * Hinweise in der Rückfrage zum Festschreiben einer Rechnung: Rechnungsdatum vor der zuletzt festgeschriebenen, die offene
 * Frage zu einem Kunden im EU-Ausland oder ein Live-Angebot an einen Privatkunden dort (euKunde, #3656) und, bei Reverse Charge oder innergemeinschaftlicher Lieferung, die
 * Bestätigung der USt-IdNr. beim BZSt (ustId, #1385).
 * Eigene Komponente, damit InvoiceEditor nicht weiter wächst.
 */
export function FestschreibenHinweise({
  open,
  earlierThanLast,
  numberDate,
  ustId,
  euKunde,
  onSperre,
}: {
  open: boolean;
  earlierThanLast: { number: string; issueDate: string } | null;
  numberDate: string;
  ustId: { contactId: string; behandlung: "reverse_charge" | "ig_lieferung" } | null;
  euKunde: EuFrage;
  /** Sperrt die USt-IdNr. des Kunden das Festschreiben (UstIdVorFestschreiben) */
  onSperre?: (sperrt: boolean) => void;
}) {
  return (
    <>
      {earlierThanLast && (
        <div className="banner banner-warn" role="status">
          Das Rechnungsdatum ({formatDate(numberDate)}) liegt vor der zuletzt festgeschriebenen Rechnung {earlierThanLast.number} vom{" "}
          {formatDate(earlierThanLast.issueDate)}.
        </div>
      )}
      {euKunde?.offen && (
        <div className="banner banner-warn" role="status">
          Es ist noch nicht geklärt, ob der Kunde Privatkunde ist und was er bekommt. Beides steht im Abschnitt „Steuer und Währung“ und lässt sich nach dem
          Festschreiben nicht mehr ändern.
        </div>
      )}
      {euKunde?.ohneSchwelle && (
        <div className="banner banner-warn" role="status">
          Live-Angebot an einen Privatkunden in {landName(euKunde.land)}: Hier gilt ohne Schwelle die Umsatzsteuer im Land des Kunden. Haben rechnet
          ausländische Steuersätze noch nicht aus. Kläre die Rechnung mit deiner Steuerberatung.
        </div>
      )}
      {ustId && <UstIdVorFestschreiben open={open} contactId={ustId.contactId} behandlung={ustId.behandlung} onSperre={onSperre} />}
    </>
  );
}
