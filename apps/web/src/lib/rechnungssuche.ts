import { parseSuchbetrag, suchbetragPasst, type Suchbetraege } from "./suchbetrag.ts";

/** Worin die Rechnungsliste sucht */
export interface DurchsuchbareRechnung extends Suchbetraege {
  id: string;
  number: string | null;
  customer: string;
  contactName: string | null;
  buyerOrderReference: string | null;
  sellerOrderReference: string | null;
}

/**
 * Rechnungen, die zur Suche passen: Nummer, Kunde, Bestellnummern oder Betrag. `nachText` sind die Ids, die der Server
 * über Positionen und Texte findet (#2075). Für die Seite und die ZIP (#4059) gleich, damit beide dieselben nehmen.
 */
export function sucheRechnungen<T extends DurchsuchbareRechnung>(liste: T[], suche: string, nachText: ReadonlySet<string>): T[] {
  const needle = suche.trim().toLowerCase();
  if (!needle) return liste;
  const range = parseSuchbetrag(suche);
  return liste.filter(
    (invoice) =>
      nachText.has(invoice.id) ||
      (range !== null && suchbetragPasst(range, invoice)) ||
      [invoice.number, invoice.customer, invoice.contactName, invoice.buyerOrderReference, invoice.sellerOrderReference].some((v) =>
        v?.toLowerCase().includes(needle),
      ),
  );
}
