import type { Kontenrahmen } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { BelegVorschau } from "../../../components/BelegVorschau.tsx";
import { DocumentStatus } from "../../../components/DocumentStatus.tsx";
import { DokumentFenster, useVorschauDaten, type useVorschauFenster } from "../../../components/DokumentVorschau.tsx";
import { KeineZahlung, ZahlungZeilen } from "../../../components/Zahlungen.tsx";
import { betragText, kategorieText, lieferantText } from "../../../lib/belegliste.ts";
import { formatSaetze } from "../../../lib/dokument-vorschau.ts";
import { formatDate } from "../../../lib/format.ts";
import { getDocumentDetail, type getDocuments } from "../../../server/functions/documents.ts";

type Beleg = Awaited<ReturnType<typeof getDocuments>>["documents"][number];

const ladeBeleg = (id: string) => getDocumentDetail({ data: id });

/** Das Fenster zu einem Beleg der Liste (#2253) */
export function BelegFenster({
  belege,
  fenster,
  kontenrahmen,
  rolle,
}: {
  belege: Beleg[];
  fenster: ReturnType<typeof useVorschauFenster>;
  kontenrahmen: Kontenrahmen;
  rolle: string;
}) {
  const doc = belege.find((b) => b.id === fenster.offen);
  if (!doc) return null;
  return (
    <DokumentFenster
      fenster={fenster}
      ids={belege.map((b) => b.id)}
      id={doc.id}
      titel={lieferantText(doc)}
      dokument={<BelegVorschau key={doc.id} beleg={doc} />}
      weiterText="Nächster Beleg"
    >
      <BelegAngaben doc={doc} kontenrahmen={kontenrahmen} rolle={rolle} />
    </DokumentFenster>
  );
}

function BelegAngaben({ doc, kontenrahmen, rolle }: { doc: Beleg; kontenrahmen: Kontenrahmen; rolle: string }) {
  const { daten, fehler } = useVorschauDaten(doc.id, ladeBeleg, JSON.stringify(doc));
  return (
    <>
      <section className="card" aria-label="Belegdaten">
        <dl className="dokument-angaben">
          <dt>Nummer</dt>
          <dd>{doc.invoiceNumber || doc.filename}</dd>
          <dt>Datum</dt>
          <dd>{doc.documentDate ? formatDate(doc.documentDate) : "–"}</dd>
          <dt>Brutto</dt>
          <dd>{betragText(doc)}</dd>
          <dt>Steuersatz</dt>
          <dd>{daten ? formatSaetze(daten.amounts.map((a) => a.taxRate)) : "…"}</dd>
          <dt>Kategorie</dt>
          <dd>{kategorieText(doc, kontenrahmen)}</dd>
        </dl>
        <DocumentStatus
          status={doc.status}
          extractionStatus={doc.extractionStatus}
          cancelled={doc.cancelledOn !== null}
          cancelledOn={doc.cancelledOn}
          lockedAt={doc.lockedAt}
          uploadedAt={doc.uploadedAt}
          ausDauerbeleg={doc.recurringDocumentId !== null}
          zahlung={doc.zahlung}
          abgelegtAm={doc.abgelegtAm}
          abgelegtGrund={doc.abgelegtGrund}
          inVorlage={doc.inVorlage}
          kursMonat={doc.kursMonat}
        />
        <Link to="/belege/$id" params={{ id: doc.id }} className="btn">
          Zum Beleg
        </Link>
      </section>
      {fehler && <p className="muted">Die Angaben ließen sich nicht laden.</p>}
      {daten?.payments && (
        <section className="card" aria-label="Zahlungen">
          <h3>Zahlungen</h3>
          {daten.payments.length === 0 && <KeineZahlung rolle={rolle} ausgeglichen={daten.ausgeglichen} />}
          <ZahlungZeilen zahlungen={daten.payments} rolle={rolle} />
        </section>
      )}
    </>
  );
}
