import { belegartWorte, formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { DokumentFenster, useVorschauDaten, type useVorschauFenster } from "../../../components/DokumentVorschau.tsx";
import { InvoiceStatus } from "../../../components/InvoiceStatus.tsx";
import { PdfVorschau } from "../../../components/PdfVorschau.tsx";
import { KeineZahlung, ZahlungZeilen } from "../../../components/Zahlungen.tsx";
import { formatSaetze } from "../../../lib/dokument-vorschau.ts";
import { formatDate } from "../../../lib/format.ts";
import { zeigtZahlungskarte } from "../../../lib/invoice.ts";
import { getInvoiceDetail } from "../../../server/functions/invoices.ts";
import type { Rechnungszeile } from "./-rechnungsliste-daten.ts";

const ladeRechnung = (id: string) => getInvoiceDetail({ data: id });

/** Das Fenster zu einer Rechnung der Liste (#2253) */
export function RechnungFenster({
  rechnungen,
  fenster,
  rolle,
}: {
  rechnungen: Rechnungszeile[];
  fenster: ReturnType<typeof useVorschauFenster>;
  rolle: string;
}) {
  const invoice = rechnungen.find((r) => r.id === fenster.offen);
  if (!invoice) return null;
  return (
    <DokumentFenster
      fenster={fenster}
      ids={rechnungen.map((r) => r.id)}
      id={invoice.id}
      titel={invoice.customer}
      dokument={
        invoice.number ? (
          <PdfVorschau key={invoice.id} src={`/api/rechnung/${invoice.id}/pdf`} title={invoice.customer} />
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            Ein Entwurf hat noch kein PDF.
          </p>
        )
      }
      weiterText="Nächste Rechnung"
    >
      <RechnungAngaben invoice={invoice} rolle={rolle} />
    </DokumentFenster>
  );
}

function RechnungAngaben({ invoice, rolle }: { invoice: Rechnungszeile; rolle: string }) {
  const { daten, fehler } = useVorschauDaten(invoice.id, ladeRechnung, JSON.stringify(invoice));
  const { wort } = belegartWorte(invoice.documentType);
  return (
    <>
      <section className="card" aria-label={invoice.documentType ? `Daten der ${wort}` : "Rechnungsdaten"}>
        <dl className="dokument-angaben">
          <dt>Nummer</dt>
          <dd>{invoice.number ?? "–"}</dd>
          <dt>Datum</dt>
          <dd>{formatDate(invoice.issueDate)}</dd>
          <dt>Brutto</dt>
          <dd>{formatEuro(invoice.gross)}</dd>
          <dt>Steuersatz</dt>
          <dd>{daten ? formatSaetze(daten.lines.map((l) => l.taxRate)) : "…"}</dd>
        </dl>
        <InvoiceStatus invoice={invoice} />
        <Link to="/rechnungen/$id" params={{ id: invoice.id }} className="btn">
          Zur {wort}
        </Link>
      </section>
      {fehler && <p className="muted">Die Angaben ließen sich nicht laden.</p>}
      {daten?.invoice.status === "final" && zeigtZahlungskarte(daten.invoice.kind, daten.payments.length, daten.open) && (
        <section className="card" aria-label="Zahlungen">
          <h3>Zahlungen</h3>
          {daten.payments.length === 0 && <KeineZahlung rolle={rolle} />}
          <ZahlungZeilen zahlungen={daten.payments} rolle={rolle} />
        </section>
      )}
    </>
  );
}
