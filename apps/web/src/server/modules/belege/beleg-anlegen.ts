import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import type { DocumentInput } from "./beleg-schema.ts";
import { updateDocumentIn } from "./beleg-speichern.ts";
import type { DocumentReference } from "./external-reference.ts";
import { sperreEigeneKonten, sperreKostenstellen } from "./positionen.ts";

/**
 * Beleg mit dieser Datei; nach einem Storno mit Neuerfassung (#237) der neueste, also die Neuerfassung. Belege aus einem
 * Dauerbeleg zählen nicht: Sie teilen sich den Vertrag, der als eigener Beleg hochgeladen werden darf.
 */
export async function latestWithFile(sha256: string): Promise<string | null> {
  const [row] = await db
    .select({ id: schema.documents.id })
    .from(schema.documents)
    .where(and(eq(schema.documents.sha256, sha256), isNull(schema.documents.recurringDocumentId)))
    .orderBy(desc(schema.documents.uploadedAt))
    .limit(1);
  return row?.id ?? null;
}

/** Legt die Zeile an, mit `fields` gleich in derselben Transaktion ausgefüllt; null, wenn dieselbe Datei gleichzeitig angelegt wurde */
export async function insertDocument(
  actor: string,
  row: { sha256: string; filename: string; mimeType: string; size: number; note: string; reference: DocumentReference | null },
  fields: DocumentInput | null,
): Promise<string | null> {
  const { reference, ...values } = row;
  return withActor(actor, async (tx) => {
    // Das Anlegen schreibt ins Audit-Log; die eigenen Konten der Felder deshalb vorher sperren (sperreEigeneKonten)
    if (fields) {
      const eingaben = [fields, ...(fields.splits ?? []), ...(fields.positions ?? [])];
      await sperreEigeneKonten(tx, eingaben);
      await sperreKostenstellen(tx, eingaben);
    }
    const [created] = await tx
      .insert(schema.documents)
      .values({ ...values, ...reference })
      // Eindeutig ist die Datei nur außerhalb der Neuerfassungen und Dauerbelege (documents_sha256)
      .onConflictDoNothing({
        target: schema.documents.sha256,
        where: sql`${schema.documents.replacesDocumentId} is null and ${schema.documents.recurringDocumentId} is null`,
      })
      .returning({ id: schema.documents.id });
    if (created && fields) await updateDocumentIn(tx, created.id, fields);
    return created?.id ?? null;
  });
}
