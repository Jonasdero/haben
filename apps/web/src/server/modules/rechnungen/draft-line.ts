import { discountSchema, invoiceLineInputSchema, ITEM_NUMBER_MAX, LINE_DESCRIPTION_MAX, LINE_DETAIL_MAX, QUOTE_LINE_KINDS } from "@haben/core";
import { z } from "zod";

/**
 * Position mit der mehrzeiligen Beschreibung unter der Bezeichnung; gleich für Rechnung, Angebot und wiederkehrende
 * Rechnung. Eigene Datei ohne weitere Abhängigkeiten: quote-draft-schema.ts und recurring.ts bauen ihre Schemas beim Laden daraus,
 * auch wenn ein anderes Modul der Rechnungen über einen Importkreis noch nicht fertig geladen ist.
 */
export const draftLineSchema = z.object({
  ...invoiceLineInputSchema.shape,
  detail: z.string().trim().max(LINE_DETAIL_MAX).default(""),
  /** Artikelnummer des Verkäufers (BT-155), aus dem Artikel kopiert; so lang wie im Katalog (#388) */
  itemNumber: z.string().trim().max(ITEM_NUMBER_MAX, `Artikelnummer höchstens ${ITEM_NUMBER_MAX} Zeichen`).default(""),
  /** Arbeits-, Maschinen- und Fahrtkosten (§ 35a EStG); ihr Anteil steht unter den Summen (#712) */
  arbeitskosten: z.boolean().default(false),
  /** Überschrift über der Position (#2084); leer = keine */
  heading: z.string().trim().max(LINE_DESCRIPTION_MAX, `Überschrift höchstens ${LINE_DESCRIPTION_MAX} Zeichen`).default(""),
  /** Zwischensumme nach der Position (#2084) */
  subtotalAfter: z.boolean().default(false),
  /** Einzelpreis, Betrag und Rabatt auf dem Blatt leer; die E-Rechnung nennt die Position in einer Pauschale (#2084) */
  hidePrice: z.boolean().default(false),
});

/** Überschrift, Zwischensumme und ausgeblendeter Preis einer Position für einen neuen Entwurf (#2084); alte Vorlagen haben sie nicht */
export const lineLayout = (line: { heading?: string; subtotalAfter?: boolean; hidePrice?: boolean }) => ({
  heading: line.heading ?? "",
  subtotalAfter: line.subtotalAfter ?? false,
  hidePrice: line.hidePrice ?? false,
});

/** Position einer Rechnung mit Positionsrabatt (Prozent oder Betrag im Preismodus); wiederkehrende Rechnungen haben keinen */
export const invoiceDraftLineSchema = draftLineSchema.extend({ discount: z.nullable(discountSchema).default(null) });

/** Position eines Angebots: dazu optional oder Alternative zur Hauptposition davor (null = normale Position) */
export const quoteDraftLineSchema = invoiceDraftLineSchema.extend({ kind: z.enum(QUOTE_LINE_KINDS).nullable().default(null) });
