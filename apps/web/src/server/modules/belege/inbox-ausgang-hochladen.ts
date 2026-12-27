import { eq } from "drizzle-orm";
import { HOECHSTENS_AUSGANGSRECHNUNGEN } from "../../../lib/ausgang-hochladen.ts";
import { db, schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { sha256Of, sniff } from "../../storage.ts";
import { type FormDatei, formDateien } from "../../teil-upload.ts";
import { readForeignFile } from "../rechnungen/index.ts";
import { dateiname, documentFileProblem, MAX_DOCUMENT_SIZE } from "./belegdatei.ts";
import { hochladenAblegen, outgoingBySha256, wiederOeffnen } from "./inbox-ausgang.ts";

/*
 * Mehrere Ausgangsrechnungen auf einmal hochladen (#4170): Jede Datei wartet danach unter „Zu übernehmen“, gebucht wird
 * nichts. Je Datei kommt zurück, was vor dem Übernehmen zu sehen sein soll: dieselbe Datei und eine vergebene Nummer.
 */

/**
 * Was mit einer Datei geschah: neu abgelegt, wartet schon, war verworfen und wartet wieder, ist schon übernommen, ist das
 * Original einer Rechnung in Haben (dann nicht abgelegt) oder abgelehnt
 */
export type UploadStand = "neu" | "wartet" | "wieder" | "uebernommen" | "vorhanden" | "abgelehnt";

export interface Hochgeladen {
  filename: string;
  stand: UploadStand;
  /** Gleiche Bytes, gleicher Wert; null bei abgelehnten Dateien */
  sha256: string | null;
  /** Nummer aus der E-Rechnung */
  nummer: string | null;
  /** Eine Rechnung mit dieser Nummer gibt es in Haben schon */
  nummerVergeben: boolean;
  /** Bei „vorhanden“ die Nummer der Rechnung mit diesem Original */
  rechnung: string | null;
  /** Bei „abgelehnt“ der Grund */
  grund: string | null;
}

const LEER = { sha256: null, nummer: null, nummerVergeben: false, rechnung: null, grund: null };

// Der Grund steht neben dem Dateinamen und wiederholt ihn nicht (DESIGN.md › Status)
const abgelehnt = (filename: string, grund: string): Hochgeladen => ({ ...LEER, filename, stand: "abgelehnt", grund: grund.replace(`${filename}: `, "") });

/** Legt die Datei ab, falls sie noch nicht wartet und noch keine Rechnung aus ihr entstanden ist */
async function ablegen(actor: string, file: { bytes: Uint8Array; filename: string }, sha256: string): Promise<Pick<Hochgeladen, "stand" | "rechnung">> {
  const [rechnung] = await db.select({ number: schema.invoices.number }).from(schema.invoices).where(eq(schema.invoices.pdfSha256, sha256));
  if (rechnung) return { stand: "vorhanden", rechnung: rechnung.number };
  const eintrag = await outgoingBySha256(sha256);
  if (!eintrag) return { stand: (await hochladenAblegen(actor, file)).duplicate ? "wartet" : "neu", rechnung: null };
  if (eintrag.status === "offen") return { stand: "wartet", rechnung: null };
  // Bewusst noch einmal hochgeladen: Die verworfene Datei wartet wieder, eine übernommene bleibt erledigt
  if (eintrag.status === "verworfen" && (await wiederOeffnen(actor, eintrag.id))) return { stand: "wieder", rechnung: null };
  // Ein gleichzeitiger Upload kann den Eintrag inzwischen wieder geöffnet haben
  return { stand: (await outgoingBySha256(sha256))?.status === "offen" ? "wartet" : "uebernommen", rechnung: null };
}

async function nummerDer(file: { bytes: Uint8Array; filename: string }): Promise<Pick<Hochgeladen, "nummer" | "nummerVergeben">> {
  const read = await readForeignFile({ ...file, mimeType: "application/pdf" });
  const nummer = (read && read !== "unlesbar" && read.invoice.number.trim()) || null;
  if (!nummer) return { nummer: null, nummerVergeben: false };
  const [vergeben] = await db.select({ id: schema.invoices.id }).from(schema.invoices).where(eq(schema.invoices.number, nummer));
  return { nummer, nummerVergeben: Boolean(vergeben) };
}

/** Was gegen die Datei spricht, oder null; hier gilt nur PDF, nicht alles, was ein Beleg sein kann */
function ablehnungsgrund(file: { bytes: Uint8Array; filename: string }): string | null {
  const problem = documentFileProblem(file);
  if (problem && problem.kind !== "format") return problem.message;
  return sniff(file.bytes)?.kind === "pdf" ? null : "Ausgangsrechnungen übernimmt Haben nur als PDF.";
}

async function hochladenDatei(actor: string, upload: FormDatei): Promise<Hochgeladen> {
  const filename = dateiname(upload.name) || "Rechnung.pdf";
  // Vor dem Einlesen prüfen, die anderen Dateien laufen trotzdem durch
  if (upload.size > MAX_DOCUMENT_SIZE) return abgelehnt(filename, "Größer als 20 MB.");
  const file = { bytes: new Uint8Array(await upload.arrayBuffer()), filename };
  const grund = ablehnungsgrund(file);
  if (grund) return abgelehnt(file.filename, grund);
  const sha256 = sha256Of(file.bytes);
  const stand = await ablegen(actor, file, sha256);
  return { ...LEER, ...stand, ...(await nummerDer(file)), filename: file.filename, sha256 };
}

/** Die Dateien aus dem Formular; die Obergrenze gilt auch, wenn jemand die Oberfläche umgeht */
export function ausgangsDateien(data: unknown): FormDatei[] {
  if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
  const files = formDateien(data, "files");
  if (files.length === 0) throw new UserError("Keine Datei ausgewählt.");
  if (files.length > HOECHSTENS_AUSGANGSRECHNUNGEN) throw new UserError(`Höchstens ${HOECHSTENS_AUSGANGSRECHNUNGEN} Dateien auf einmal.`);
  return files;
}

/** Nacheinander, damit nie mehr als eine Datei zugleich im Speicher liegt */
export async function hochladenAusgang(actor: string, files: readonly FormDatei[]): Promise<Hochgeladen[]> {
  const ergebnis: Hochgeladen[] = [];
  for (const file of files) ergebnis.push(await hochladenDatei(actor, file));
  return ergebnis;
}
