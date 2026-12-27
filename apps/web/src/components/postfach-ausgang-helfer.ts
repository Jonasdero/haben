import { belegartWorte, type InvoiceDocumentType } from "@haben/core";
import { readInboxOutgoing } from "../server/functions/inbox.ts";

/** „Rechnung-DE-2026090026.pdf“ → „DE-2026090026“, „Gutschrift-GS-2026-12.pdf“ → „GS-2026-12“: die Nummer steht im Dateinamen */
export const nummerOf = (dateiname: string) => dateiname.replace(/\.pdf$/i, "").replace(/^(rechnung|gutschrift)[-_ ]*/i, "") || dateiname;

/** Name der Zeile und ihrer Knöpfe: „DE-2026090026“, bei einer mitgeschickten Belegart „Gutschrift GS-2026-12“ (#3744) */
export const nameOf = (eintrag: { filename: string; documentType: InvoiceDocumentType | null }) =>
  eintrag.documentType ? `${belegartWorte(eintrag.documentType).wort} ${nummerOf(eintrag.filename)}` : nummerOf(eintrag.filename);

/** „JABA e.K. <info@jaba.hosting>“ → „JABA e.K.“ */
export const absenderOf = (absender: string) => absender.replace(/\s*<[^>]*>\s*$/, "").trim() || absender;

type Quelle = { herkunft: "email" | "api" | "beleg" | "upload"; sender: string };

/** Quelle einer wartenden Ausgangsrechnung: der Absender der Mail, der Name des API-Tokens, der Beleg oder der Upload */
export const quelleOf = (eintrag: Quelle) => {
  if (eintrag.herkunft === "upload") return "Hochgeladen";
  return eintrag.herkunft === "api" ? `REST-API · ${eintrag.sender}` : eintrag.herkunft === "beleg" ? "Aus deinem Beleg" : absenderOf(eintrag.sender);
};

/** Kopfzeile im Formular zum Übernehmen: wie die Datei gekommen ist */
export const eingeliefertOf = (eintrag: Quelle) => {
  if (eintrag.herkunft === "upload") return "Hochgeladen";
  if (eintrag.herkunft === "api") return `Über die REST-API (${eintrag.sender})`;
  return eintrag.herkunft === "beleg" ? `Aus deinem Beleg (${absenderOf(eintrag.sender)})` : `Per E-Mail von ${absenderOf(eintrag.sender)}`;
};

/** Das PDF einer wartenden Ausgangsrechnung als Datei im Browser */
export async function dateiOf(id: string): Promise<File> {
  const datei = await readInboxOutgoing({ data: { id } });
  const bytes = Uint8Array.from(atob(datei.base64), (c) => c.charCodeAt(0));
  return new File([bytes], datei.filename, { type: datei.mimeType });
}

/** Das PDF einer wartenden Ausgangsrechnung in einem neuen Tab, die Adresse gilt eine Minute */
export async function pdfAnsehen(id: string): Promise<void> {
  const url = URL.createObjectURL(await dateiOf(id));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Die Auswahl mit `id` umgeschaltet: war sie gewählt, ist sie es nicht mehr, sonst kommt sie dazu */
export function umgeschaltet(gewaehlt: ReadonlySet<string>, id: string): Set<string> {
  const neu = new Set(gewaehlt);
  if (!neu.delete(id)) neu.add(id);
  return neu;
}
