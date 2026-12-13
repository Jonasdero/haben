import { compactIban, isValidIban, joinEmails, MAX_EMAIL_RECIPIENTS, splitEmails } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../../db/index.ts";
import { extractionSchema } from "./extraction-schema.ts";

/**
 * Vorschlag für einen neuen Lieferanten aus dem Beleg (#329, #330): aus der E-Rechnung Name, Anschrift, USt-IdNr. und
 * E-Mail des Verkäufers (EN 16931, BG-4/BG-5, BT-31), aus der KI-Auslesung dieselben Angaben, wenn der Beleg sie nennt.
 * Die IBAN ist immer nur ein Vorschlag mit Herkunft, Fundstelle und Prüfziffer: In den Kontakt kommt sie erst, wenn man
 * sie ausdrücklich übernimmt; eine IBAN aus der KI-Auslesung steht nie am Beleg und geht nie in eine Überweisung
 * (document-payees.ts liest nur die der E-Rechnung).
 */

export interface SupplierSuggestion {
  contact: { name?: string; ustId?: string; strasse?: string; plz?: string; ort?: string; land?: string; email?: string };
  iban: { iban: string; source: "e-rechnung" | "ki"; fundstelle: string | null; valid: boolean } | null;
}

/** Wie eine IBAN aussieht: Ländercode, Prüfziffer, 11 bis 30 Zeichen; die Prüfziffer selbst prüft isValidIban */
const IBAN_SHAPE = /^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/;

/** Ländercode, wie das Kontaktformular ihn speichert; liest die KI einen Ländernamen, bleibt das Feld frei */
const LAND = /^[A-Za-z]{2}$/;

function ibanOf(raw: string | null | undefined, source: "e-rechnung" | "ki", fundstelle: string | null): SupplierSuggestion["iban"] {
  const iban = raw ? compactIban(raw) : "";
  if (!IBAN_SHAPE.test(iban)) return null;
  return { iban, source, fundstelle: fundstelle?.trim().slice(0, 300) || null, valid: isValidIban(iban) };
}

/** E-Mail aus der KI-Auslesung: nur was das Kontaktformular speichern kann, wird vorgeschlagen, sonst fehlt sie lieber */
function emailOf(raw: string | null | undefined): string | undefined {
  const parts = splitEmails(raw);
  if (parts.length === 0 || parts.length > MAX_EMAIL_RECIPIENTS) return undefined;
  if (!parts.every((part) => z.email().safeParse(part).success)) return undefined;
  // joinEmails setzt „, “ zwischen die Adressen: Zusammengefügt kann der Wert über die 1000 Zeichen des Formulars wachsen
  const joined = joinEmails(parts);
  return joined.length <= 1000 ? joined : undefined;
}

/** Ländercode aus der KI-Auslesung, zwei Großbuchstaben; „Deutschland“ oder Unsinn wäre im Formular kein wählbares Land */
function landOf(raw: string | null | undefined): string | undefined {
  const land = raw?.trim() ?? "";
  return LAND.test(land) ? land.toUpperCase() : undefined;
}

/** Nur gesetzte Felder, damit ein leerer Wert das Formular nicht überschreibt */
function present(fields: Partial<Record<keyof SupplierSuggestion["contact"], string | null | undefined>>): SupplierSuggestion["contact"] {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => typeof value === "string" && value.trim() !== "")) as SupplierSuggestion["contact"];
}

// Früher gespeicherte Verkäuferadressen haben deutsche Feldnamen.
const textfeld = z.string().nullish();
const rechnungsabsender = z.object({
  isCreditNote: z.boolean(),
  iban: textfeld,
  seller: z
    .object({
      name: textfeld,
      vatId: textfeld,
      street: textfeld,
      postalCode: textfeld,
      city: textfeld,
      country: textfeld,
      email: textfeld,
      iban: textfeld,
      ustId: textfeld,
      strasse: textfeld,
      plz: textfeld,
      ort: textfeld,
      land: textfeld,
    })
    .nullish(),
});

// Der Kontaktvorschlag braucht nur die Lieferantenangaben. Ältere Auslesungen können einzelne davon auslassen.
const kiAbsender = extractionSchema
  .pick({
    lieferant: true,
    lieferantUstId: true,
    lieferantStrasse: true,
    lieferantPlz: true,
    lieferantOrt: true,
    lieferantLand: true,
    lieferantEmail: true,
    lieferantIban: true,
    lieferantIbanFundstelle: true,
  })
  .partial();

export async function supplierSuggestion(documentId: string): Promise<SupplierSuggestion> {
  const [doc] = await db
    .select({ extractedBy: schema.documents.extractedBy, extraction: schema.documents.extraction })
    .from(schema.documents)
    .where(eq(schema.documents.id, documentId));
  if (!doc?.extraction) return { contact: {}, iban: null };
  if (doc.extractedBy === "zugferd" || doc.extractedBy === "xrechnung") {
    const parsed = rechnungsabsender.safeParse(doc.extraction);
    if (!parsed.success) return { contact: {}, iban: null };
    const invoice = parsed.data;
    const seller = invoice.seller;
    return {
      contact: present({
        name: seller?.name,
        ustId: (seller?.vatId ?? seller?.ustId)?.replace(/\s/g, "").toUpperCase(),
        strasse: seller?.street ?? seller?.strasse,
        plz: seller?.postalCode ?? seller?.plz,
        ort: seller?.city ?? seller?.ort,
        land: (seller?.country ?? seller?.land)?.toUpperCase(),
        email: seller?.email,
      }),
      // BT-84 ist das Konto, auf das gezahlt wird (EN 16931); bei einer Gutschrift zahlt der Lieferant, das Konto ist das des Käufers
      iban: invoice.isCreditNote ? null : ibanOf(invoice.iban ?? seller?.iban, "e-rechnung", null),
    };
  }
  if (doc.extractedBy === "ki") {
    const parsed = kiAbsender.safeParse(doc.extraction);
    if (!parsed.success) return { contact: {}, iban: null };
    const extraction = parsed.data;
    return {
      // Anschrift und E-Mail wie von der KI gelesen, ungültige Angaben lässt emailOf/landOf weg; die Längen wie im Kontaktformular
      contact: present({
        name: extraction.lieferant?.trim(),
        ustId: extraction.lieferantUstId?.replace(/\s/g, "").toUpperCase(),
        strasse: extraction.lieferantStrasse?.trim().slice(0, 200),
        plz: extraction.lieferantPlz?.trim().slice(0, 10),
        ort: extraction.lieferantOrt?.trim().slice(0, 100),
        land: landOf(extraction.lieferantLand),
        email: emailOf(extraction.lieferantEmail),
      }),
      iban: ibanOf(extraction.lieferantIban, "ki", extraction.lieferantIbanFundstelle ?? null),
    };
  }
  return { contact: {}, iban: null };
}
