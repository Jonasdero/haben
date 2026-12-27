import { readEInvoice } from "@haben/dokumente";
import { and, eq, ne } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";

/** Schlüssel in `documents.extraction` für den Zeitpunkt der Auslesung (ISO 8601); ältere Auslesungen haben ihn nicht */
export const EXTRACTED_AT = "extractedAt";

/** Zeitpunkt der letzten Auslesung aus `documents.extraction`, null ohne Angabe */
export function extractedAt(extraction: Record<string, unknown> | null): string | null {
  const value = extraction?.[EXTRACTED_AT];
  return typeof value === "string" ? value : null;
}

/** Schlüssel in `documents.extraction`: Die Datei ist eine E-Rechnung, auch wenn danach die KI sie ausgelesen hat (#4058) */
export const E_RECHNUNG = "eRechnung";

/** Hat Haben die Datei als E-Rechnung erkannt? Eine XML-Datei zählt auch dann, wenn sie sich nicht lesen ließ */
export function istERechnung(doc: Pick<typeof schema.documents.$inferSelect, "extractedBy" | "mimeType" | "extraction">): boolean {
  return doc.extractedBy === "zugferd" || doc.extractedBy === "xrechnung" || doc.mimeType === "application/xml" || doc.extraction?.[E_RECHNUNG] === true;
}

type Stufe = { extraction: Record<string, unknown> | null; replacesDocumentId: string | null };

/** Die jüngste Auslesung in der Kette der Neuerfassungen: Eine spätere überholt die davor */
function juengsteAuslesung(doc: Stufe, vorgaenger: (Stufe & { id: string })[]): Record<string, unknown> | null {
  if (doc.extraction) return doc.extraction;
  const davor = vorgaenger.find((d) => d.id === doc.replacesDocumentId);
  return davor ? juengsteAuslesung(davor, vorgaenger) : null;
}

/**
 * Was der Hinweis zur E-Rechnung über die Datei wissen muss (#4058): ob sie eine E-Rechnung ist, ob sie der Vertrag
 * eines Dauerbelegs ist und ob sie als eigene Ausgangsrechnung oder Gutschrift eines Kunden erkannt ist (dort ist niemand
 * der Lieferant). Nach „Neu erfassen“ auch über den stornierten Beleg mit derselben Datei; für die Erkennung nur, solange
 * die Neuerfassung nicht selbst ausgelesen ist. Selbst bekommt sie nur die Daten einer E-Rechnung (#4121): Mit der
 * Auslesung der KI gälte sie als neu ausgelesen (ki-iban-abgleich.ts), mit Dauerbeleg als dessen Beleg zum Termin
 * (dauerbelege-lauf.ts).
 */
export async function dateiAngaben(
  doc: Pick<typeof schema.documents.$inferSelect, "id" | "sha256" | "replacesDocumentId" | "recurringDocumentId" | "extractedBy" | "mimeType" | "extraction">,
): Promise<{ eRechnung: boolean; ausDauerbeleg: boolean; ausgang: boolean }> {
  const { id, extractedBy, mimeType, extraction, recurringDocumentId, replacesDocumentId, sha256 } = schema.documents;
  const gleiche = doc.replacesDocumentId
    ? await db
        .select({ id, extractedBy, mimeType, extraction, recurringDocumentId, replacesDocumentId })
        .from(schema.documents)
        .where(and(eq(sha256, doc.sha256), ne(id, doc.id)))
    : [];
  const alle = [doc, ...gleiche];
  const ausgelesen = juengsteAuslesung(doc, gleiche);
  return {
    eRechnung: alle.some(istERechnung),
    ausDauerbeleg: alle.some((d) => d.recurringDocumentId !== null),
    ausgang: Boolean(ausgelesen?.eigeneRechnung || ausgelesen?.gutschrift),
  };
}

/** Merkt sich an einem Beleg, dessen Angaben aus einem anderen kommen (Duplizieren), ob die neue Datei eine E-Rechnung ist; ausgelesen wird sie nicht */
export async function merkeERechnung(actor: string, id: string, file: { bytes: Uint8Array; mimeType: string; filename: string }) {
  if (!(await readEInvoice(file).catch(() => null))) return;
  await withActor(actor, (tx) =>
    tx
      .update(schema.documents)
      .set({ extraction: { [E_RECHNUNG]: true } })
      .where(eq(schema.documents.id, id)),
  );
}
