import { CASH_COINS, CASH_NOTES, cashDenominationText, cashDifferenceText, type CashPieces, type Cents, formatEuro, germanDay } from "@haben/core";
import { formatDate } from "./format.ts";
import { renderLohnPdf } from "./pdf.ts";
import { printableText } from "./printable-text.ts";

/*
 * Zählprotokoll der Kasse als PDF/A-3b (#3364), ein Blatt A4 je Zählung; das Jahresarchiv sammelt alle eines Jahres in einer
 * Datei. templates/zaehlprotokoll-kasse.typ setzt.
 */

export interface CashCountReport {
  firma: string;
  /** Tag, an dem das PDF erstellt ist */
  stand: string;
  /** In der Reihenfolge der Blätter */
  counts: readonly {
    countedAt: Date;
    /** Name des Zugangs */
    countedBy: string;
    /** Kassenkonto mit Kontenrahmen */
    account: string;
    pieces: readonly CashPieces[];
    counted: Cents;
    /** Bestand laut Kassenbuch beim Zählen */
    expected: Cents;
    /** Höchste Nummer im Kassenbuch beim Zählen, null ohne Zeile */
    lastCashNumber: number | null;
    note: string;
  }[];
}

const time = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });

function countPdfData(count: CashCountReport["counts"][number]) {
  const day = formatDate(germanDay(count.countedAt));
  const difference = count.counted - count.expected;
  const countOf = new Map(count.pieces.map((p) => [p.value, p.count]));
  return {
    title: `Zählprotokoll Kasse ${day}`,
    account: `Kassenkonto ${count.account}`,
    figures: [
      { label: "Gezählt", value: formatEuro(count.counted) },
      { label: "Laut Kassenbuch", value: formatEuro(count.expected) },
      { label: difference === 0 ? "Differenz" : `Differenz (${cashDifferenceText(difference)})`, value: formatEuro(difference) },
    ],
    facts: [
      ["Gezählt am", `${day}, ${time.format(count.countedAt)} Uhr`],
      ["Gezählt von", printableText(count.countedBy)],
      ["Stand des Kassenbuchs", count.lastCashNumber === null ? "noch ohne Eintrag" : `bis Nr. ${count.lastCashNumber}`],
      ...(count.note ? [["Bemerkung", printableText(count.note)]] : []),
    ],
    columns: ["Schein oder Münze", "Anzahl", "Betrag"],
    rows: [...CASH_NOTES, ...CASH_COINS].map((value) => {
      const pieces = countOf.get(value) ?? 0;
      return [cashDenominationText(value), String(pieces), formatEuro(value * pieces)];
    }),
    total: ["Summe", "", formatEuro(count.counted)],
    notes: ["Die Zählung ist seit dem Speichern unveränderbar.", ...(difference === 0 ? [] : ["Haben hat die Differenz nicht gebucht."])],
  };
}

/** Druckfertige Texte für templates/zaehlprotokoll-kasse.typ */
export function cashCountPdfData({ firma: name, stand, counts }: CashCountReport) {
  const firma = printableText(name);
  const [first, last] = [counts[0], counts.at(-1)].map((c) => (c ? formatDate(germanDay(c.countedAt)) : ""));
  const title = counts.length === 1 ? `Zählprotokoll Kasse ${first}` : `Zählprotokolle Kasse ${first}–${last}`;
  return {
    docTitle: firma ? `${title} ${firma}` : title,
    author: firma,
    firma,
    created: `Erstellt am ${formatDate(stand)}`,
    counts: counts.map(countPdfData),
  };
}

export function buildCashCountPdf(report: CashCountReport): Uint8Array {
  return renderLohnPdf("zaehlprotokoll-kasse.typ", cashCountPdfData(report), report.stand, "Zählprotokoll", {});
}
