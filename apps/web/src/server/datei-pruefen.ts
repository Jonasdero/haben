import { lockFileUse } from "./db/file-in-use.ts";
import type { Tx } from "./db/index.ts";
import { MAX_DOCUMENT_SIZE } from "./grenzen.ts";
import { type DocumentKind, sha256Of, sniff, storeFile } from "./storage.ts";

export type HochgeladeneDatei = { bytes: Uint8Array; filename: string };
export type GepruefteDatei = { sha256: string; mimeType: string; filename: string };

const NAMEN = { pdf: "PDF", jpeg: "JPEG", png: "PNG", webp: "WebP", heic: "HEIC" } satisfies Partial<Record<DocumentKind, string>>;
const UND = new Intl.ListFormat("de", { type: "conjunction" });

/**
 * Hochgeladenes PDF oder Bild, am Inhalt erkannt; der Name ohne Pfad und Steuerzeichen. `art` steht in der Meldung und ist
 * der Name, wenn der Datei einer fehlt. Liegt in der Infrastruktur, weil bank und stammdaten sie brauchen.
 */
export function pdfOderBildPruefen(
  file: HochgeladeneDatei,
  { art, typen, fehler }: { art: string; typen: readonly (keyof typeof NAMEN)[]; fehler: (meldung: string) => Error },
): GepruefteDatei {
  if (file.bytes.byteLength === 0) throw fehler(`${file.filename}: Die Datei ist leer.`);
  if (file.bytes.byteLength > MAX_DOCUMENT_SIZE) throw fehler(`${file.filename}: größer als 20 MB.`);
  const typ = sniff(file.bytes);
  if (!typ || !typen.some((erlaubt) => erlaubt === typ.kind)) {
    throw fehler(`${file.filename}: Als ${art} sind ${UND.format(typen.map((erlaubt) => NAMEN[erlaubt]))} erlaubt.`);
  }
  const name = (file.filename.split(/[\\/]/).pop() ?? "").replace(/\p{Cc}/gu, "").trim();
  return { sha256: sha256Of(file.bytes), mimeType: typ.mimeType, filename: name.slice(-200) || art };
}

/**
 * Geprüfte Datei ablegen; liefert, was eine neue Zeile braucht. Erst die Sperre auf den Hash: Ein gleichzeitiges Löschen
 * derselben Datei an anderer Stelle entfernte sie sonst wieder. Vor dem ersten Audit-Eintrag aufrufen (Sperre der Hash-Kette).
 */
export async function gepruefteDateiAblegen(tx: Tx, file: HochgeladeneDatei, geprueft: GepruefteDatei): Promise<GepruefteDatei & { size: number }> {
  await lockFileUse(tx, geprueft.sha256);
  await storeFile(file.bytes);
  return { ...geprueft, size: file.bytes.byteLength };
}
