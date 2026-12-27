import type { InvoiceDocumentType } from "@haben/core";
import { invoiceKindTitle, texts, type Language } from "./i18n.ts";
import type { InvoiceFormat, InvoiceKind, InvoiceVariant, Seller } from "./types.ts";

/**
 * Zeichen, die Windows, macOS oder Linux in Dateinamen nicht erlauben, und Leerraum werden zu einem „-“, etwa
 * „RE/2026/1“ zu „RE-2026-1“. Gilt für alle Dateinamen aus Nummern und Belegarten.
 */
export const fileSafe = (value: string) => value.replace(/[\\/:*?"<>|\s]+/g, "-");

/**
 * Längster Dateiname in Byte (UTF-8). Dateisysteme erlauben meist 255 Byte; der Abstand lässt Platz für Zusätze anderer
 * Programme wie „ (1)“ oder „.crdownload“.
 */
const MAX_BYTES = 200;

const byteLength = (text: string) => new TextEncoder().encode(text).length;
const segmenter = new Intl.Segmenter("de", { granularity: "grapheme" });

/** Der Anfang von `text`, der in `max` Byte passt, ohne ein Zeichen zu teilen und ohne „-“ oder „.“ am Schnitt */
function cutToBytes(text: string, max: number): string {
  if (byteLength(text) <= max) return text;
  // let: der Anfang wächst, bis das nächste Zeichen nicht mehr passt
  let kept = "";
  for (const { segment } of segmenter.segment(text)) {
    if (byteLength(kept + segment) > max) break;
    kept += segment;
  }
  return kept.replace(/[-.]+$/, "");
}

/** Der Betrieb für den Dateinamen: freistehende Trenner („IT · Max“, „Müller - Söhne“) werden ein „-“, am Ende keiner und kein „.“ */
const companyPart = (company: string) =>
  fileSafe(company.trim())
    .replace(/-[-·•–—]*-/g, "-")
    .replace(/^-+|[-.]+$/g, "");

/**
 * Name einer Person oder eines einzelnen Betriebs mitten im Dateinamen (#2535): nur Buchstaben und Ziffern, dazwischen
 * „-“, etwa „Groß-Müller-Jörg-jun“. Steht ein Akzent als eigenes Zeichen hinter dem Buchstaben (zerlegtes „ä“), bleibt er
 * bei ihm; wo es ein fertiges Zeichen gibt, wird es daraus.
 */
export const namePart = (name: string) => (name.normalize("NFC").match(/(?:[\p{L}\p{N}]\p{M}*)+/gu) ?? []).join("-");

/**
 * Dateiname einer Datei, die das Haus verlässt, mit dem Betrieb hinten (#2535): „Angebot-AN-2026-1-Muster-GmbH.pdf“,
 * „EÜR-2026-Erika-Muster-IT.csv“. `company` ist der Name, wie er auf dem Beleg steht, sonst der aus den Firmendaten, mit
 * Rechtsform und Umlauten; ohne ihn endet der Name mit `stem`. Ist der ganze Name länger als MAX_BYTES, wird der
 * Betrieb gekürzt.
 */
export function companyFilename(stem: string, company: string | null | undefined, extension: "pdf" | "xml" | "csv" | "zip"): string {
  const max = MAX_BYTES - byteLength(`.${extension}`);
  const start = cutToBytes(fileSafe(stem), max);
  const suffix = cutToBytes(companyPart(company ?? ""), max - byteLength(`${start}-`));
  return `${start}${suffix ? `-${suffix}` : ""}.${extension}`;
}

/** Was den Dateinamen einer festgeschriebenen Rechnung bestimmt */
export interface InvoiceFileFacts {
  kind: InvoiceKind;
  variant?: InvoiceVariant | null;
  /** Erhaltene Gutschrift: heißt auch in der Datei so (#3744) */
  documentType?: InvoiceDocumentType | null;
  number: string;
  language: Language;
  format: InvoiceFormat;
  /** Verkäufer, wie er auf der Rechnung steht; null, wo keiner gespeichert ist */
  seller: Pick<Seller, "name"> | null;
}

/**
 * Dateiname von PDF bzw. XML einer festgeschriebenen Rechnung (#2400): Belegart in der Sprache der Rechnung wie beim
 * Entwurf, die Nummer und der Betrieb, etwa „Rechnung-RE-2026-001-Muster-GmbH.pdf“, „Invoice-RE-2026-1-ubl-Muster-GmbH.xml“
 */
export function invoiceFilename(invoice: InvoiceFileFacts, file: "pdf" | "xml"): string {
  const stem = `${invoiceKindTitle(texts(invoice.language), invoice)}-${invoice.number}`;
  const syntax = invoice.format === "xrechnung-ubl" ? "ubl" : "cii";
  return companyFilename(file === "xml" ? `${stem}-${syntax}` : stem, invoice.seller?.name, file);
}
