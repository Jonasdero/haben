import type { AnteilZeile } from "@haben/core";
import { asc, inArray } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";

/**
 * Die Zeilen je Beleg mit ihrem beim Buchen festgehaltenen Vorsteueranteil (#484), für `abziehbareSteuerDesSatzes` und
 * `keinGemischterAbzug` in @haben/core. Eine Quelle für alle Leser der abziehbaren Vorsteuer neben `entnahmeZeilen`: Bei mehreren
 * Betrieben steht der Abzug eines Satzes mit Positionen mit und ohne Abzug nur hier (document_splits.vorsteuer_anteil), nicht an
 * den Beträgen oder am Beleg. Belege ohne Zeilen (Altbestand) fehlen in der Liste; für sie gilt der Anteil am Satz.
 */
export async function abzugZeilen(ids: readonly string[], q: Db | Tx): Promise<Map<string, AnteilZeile[]>> {
  const eindeutig = [...new Set(ids)];
  const result = new Map<string, AnteilZeile[]>();
  if (eindeutig.length === 0) return result;
  const s = schema.documentSplits;
  const rows = await q
    .select({ documentId: s.documentId, category: s.category, taxRate: s.taxRate, tax: s.tax, vorsteuerAnteil: s.vorsteuerAnteil })
    .from(s)
    .where(inArray(s.documentId, eindeutig))
    .orderBy(asc(s.documentId), asc(s.position));
  for (const { documentId, ...zeile } of rows) result.set(documentId, [...(result.get(documentId) ?? []), zeile]);
  return result;
}
