import { eq } from "drizzle-orm";
import type { RechnungenAuswahl } from "../../../lib/rechnungsliste.ts";
import { db, schema } from "../../db/index.ts";
import { generatedPdf } from "../../erzeugtes-pdf.ts";
import { today } from "../../today.ts";
import { rechnungstreffer } from "../rechnungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { type ListenDatei, type ListenZip, listeAlsZip } from "./listen-zip.ts";

/** PDF einer festgeschriebenen Rechnung, bei XRechnung dazu das XML; im ZUGFeRD-PDF steckt es schon */
async function rechnungsdateien(id: string): Promise<ListenDatei[]> {
  const { invoices } = schema;
  const [row] = await db
    .select({ pdf: invoices.pdf, sha256: invoices.pdfSha256, xml: invoices.xml, format: invoices.format })
    .from(invoices)
    .where(eq(invoices.id, id));
  const pdf = row && (await generatedPdf(row.pdf, row.sha256));
  return [
    ...(pdf ? [{ endung: "pdf", inhalt: new Uint8Array(pdf) }] : []),
    ...(row?.xml && row.format !== "zugferd" ? [{ endung: "xml", inhalt: new TextEncoder().encode(row.xml) }] : []),
  ];
}

/**
 * Die Rechnungen, die zum Filter der Liste passen, als ZIP (#4059): gleiche Suche und gleicher Filter wie die Seite,
 * nur ohne Entwürfe
 */
export async function rechnungenZip(auswahl: RechnungenAuswahl, now: Date, grenze?: number): Promise<ListenZip> {
  const [treffer, company] = await Promise.all([rechnungstreffer(auswahl, today(now)), loadCompany()]);
  const eintraege = treffer.map((r) => ({
    nummer: r.number,
    datum: r.issueDate,
    name: r.customer,
    net: r.net,
    tax: r.tax,
    gross: r.gross,
    dateien: () => rechnungsdateien(r.id),
  }));
  return listeAlsZip(eintraege, { art: "Rechnungen", firma: company.name, now, grenze });
}
