import { LINE_DETAIL_MAX } from "@haben/core";
import { InvoiceError } from "./invoice-error.ts";
import type { QuoteLine } from "./quote-draft-schema.ts";

/** Text zu einer Position, der nicht passt (#2473); `felder` nennt den Pfad im Body der REST-API */
export class LineDetailError extends InvoiceError {}

/**
 * Hängt je Eintrag den Text in einer neuen Zeile an den Positionstext (BT-154) der Position mit dieser Nummer im Angebot an
 * (#2473). Angehängt statt ersetzt, damit der Text aus dem Angebot bleibt. Nur Positionen des Auftrags, also keine nicht
 * gewählte optionale oder alternative.
 */
export function withLineDetails(lines: QuoteLine[], details: { position: number; detail: string }[]): QuoteLine[] {
  if (details.length === 0) return lines;
  const textOf = new Map(lines.map((line) => [line.position, line.detail ?? ""]));
  details.forEach(({ position, detail }, i) => {
    const current = textOf.get(position);
    if (current === undefined) {
      throw new LineDetailError(`Position ${position} gibt es im Auftrag nicht (unbekannt oder nicht gewählt).`, { felder: [`lineDetails.${i}.position`] });
    }
    const text = current ? `${current}\n${detail}` : detail;
    if (text.length > LINE_DETAIL_MAX) {
      throw new LineDetailError(`Der Text der Position ${position} wäre länger als ${LINE_DETAIL_MAX} Zeichen.`, { felder: [`lineDetails.${i}.detail`] });
    }
    textOf.set(position, text);
  });
  return lines.map((line) => ({ ...line, detail: textOf.get(line.position)! }));
}
