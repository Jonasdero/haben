import { isPdfError, type PageText, type PdfReader, type PdfSource } from "@speicherstadt/pdf";
import { mitPdf } from "../../pdf-leser.ts";

const TIMEOUT_MS = 60_000;
export const MAX_SEITEN = 50;
export const MAX_BYTES = 1_000_000;

/** Unter so vielen Buchstaben und Ziffern hat das PDF keinen brauchbaren Text: ein Scan mit Stempel oder Seitenzahl */
const MIN_ZEICHEN = 40;

export interface PdfVolltext {
  /** null: keine Textebene (Scan), beschädigt oder geschützt */
  text: string | null;
  gekuerzt: boolean;
  /** Keine Seite hat für sich brauchbaren Text wie ihn die Auslesung nähme (pdf-seitentext.ts), etwa ein Scan mit Stempeln */
  nurReste?: true;
}

/** Bei einem Ausfall des Lesers bleibt die Datei für den nächsten Lauf offen. */
export type PdfZuVolltext = (pdf: Uint8Array) => Promise<PdfVolltext | "datei-offen" | "leser-nicht-verfuegbar">;

const woerter = (seite: PageText) => seite.lines.flatMap((zeile) => zeile.words.map((wort) => wort.text));

/** Die Suche braucht nur die Wörter. PostgreSQL speichert kein NUL in text. */
function seitentext(seite: PageText): string {
  return [...woerter(seite), ...(seite.diagonalLines ?? [])].join(" ").replaceAll("\0", "").replace(/\s+/g, " ").trim();
}

const brauchbar = (text: string) => (text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= MIN_ZEICHEN;

const OHNE_TEXT: PdfVolltext = { text: null, gekuerzt: false };

/** Was bisher gelesen ist; läuft die Frist ab, zählen die gelesenen Seiten. */
interface Stand {
  teile: string[];
  seiten: number;
  gekuerzt: boolean;
  /** Eine Seite hat ohne schräge Zeilen wie ein Wasserzeichen brauchbaren Text */
  brauchbareSeite: boolean;
}

function ergebnis({ teile, gekuerzt, brauchbareSeite }: Stand): PdfVolltext {
  const text = teile.join("");
  if (!brauchbar(text)) return { text: null, gekuerzt };
  return { text, gekuerzt, ...(brauchbareSeite ? {} : { nurReste: true }) };
}

async function lesen(leser: PdfReader, quelle: PdfSource, signal: AbortSignal, stand: Stand): Promise<PdfVolltext> {
  const pages = await leser.pageCount(quelle, { signal });
  // let: Das Bytebudget gilt über alle Seiten, ohne den ganzen Text im Speicher zu sammeln.
  let rest = MAX_BYTES;
  stand.gekuerzt = pages > MAX_SEITEN;
  // let: Nur bis zur ersten Seite lesen, die das Bytebudget überschreitet.
  for (let nr = 1; nr <= Math.min(pages, MAX_SEITEN); nr++) {
    const seite = await leser.pageText(quelle, nr, { signal, includeDiagonal: true });
    stand.seiten++;
    // Auch eine einzelne Seite kann die Wortgrenze des Lesers erreichen.
    stand.gekuerzt ||= seite.truncated;
    stand.brauchbareSeite ||= brauchbar(woerter(seite).join(" "));
    const inhalt = seitentext(seite);
    if (!inhalt) continue;
    const teil = stand.teile.length ? ` ${inhalt}` : inhalt;
    const bytes = Buffer.byteLength(teil);
    if (bytes > rest) {
      // encodeInto schreibt nur vollständige UTF-8-Zeichen.
      const puffer = new Uint8Array(rest);
      const { read } = new TextEncoder().encodeInto(teil, puffer);
      stand.teile.push(teil.slice(0, read));
      stand.gekuerzt = true;
      break;
    }
    stand.teile.push(teil);
    rest -= bytes;
  }
  return ergebnis(stand);
}

export const pdfVolltext: PdfZuVolltext = async (pdf) => {
  const stand: Stand = { teile: [], seiten: 0, gekuerzt: false, brauchbareSeite: false };
  try {
    return await mitPdf(pdf, TIMEOUT_MS, (leser, quelle, signal) =>
      lesen(leser, quelle, signal, stand).catch((fehler: unknown) => {
        // Hier ist timeout die Zeitgrenze des Lesers je Auftrag; sie zählt kein Warten, und eine Seite, die sie reißt,
        // reißt sie wieder (README des Bausteins). Die Frist von mitPdf kommt hier als aborted an.
        if (isPdfError(fehler) && fehler.code === "timeout") return OHNE_TEXT;
        throw fehler;
      }),
    );
  } catch (fehler) {
    if (!isPdfError(fehler)) return "leser-nicht-verfuegbar";
    // Nur dauerhafte Dateifehler abschließen. Keine Fehlermeldung mit Beleginhalt weitergeben. memory gilt dem Dokument
    // allein (README des Bausteins), ein neuer Versuch scheiterte wieder.
    if (["unreadable", "password", "page", "too-large", "memory"].includes(fehler.code)) return OHNE_TEXT;
    // Läuft die Frist erst ab, nachdem der Leser Seiten dieser Datei gelesen hat, liegt es an der Datei: Ihre Seiten bleiben
    // einzeln unter der Zeitgrenze des Lesers, zusammen über der Frist. Ein neuer Versuch käme nicht weiter und belegte
    // den Leser in jedem Lauf erneut.
    if (fehler.code === "timeout" && stand.seiten > 0) return ergebnis({ ...stand, gekuerzt: true });
    // Nach dem Abbruch eines einzelnen Auftrags startet der Leser für die nächste Datei neu. timeout ist hier die Frist
    // von mitPdf, die auch das Warten auf den Leser mitzählt.
    if (["timeout", "crashed"].includes(fehler.code)) return "datei-offen";
    return "leser-nicht-verfuegbar";
  }
};
