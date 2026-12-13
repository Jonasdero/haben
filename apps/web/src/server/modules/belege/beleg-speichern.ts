import { eq, sql } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { periodReported } from "../buchhaltung/index.ts";
import { documentOwnAccountProblems } from "../eigene-konten/index.ts";
import { contactRoleProblem, loadCompany } from "../stammdaten/index.ts";
import { confirmationOnSave } from "./average-rate-confirmation-save.ts";
import { betraegeDerEingabe, positionenDerEingabe } from "./beleg-eingabe.ts";
import { pruefeBelegKostenstellen } from "./beleg-kostenstellen.ts";
import { documentInputSchema, type DocumentInput } from "./beleg-schema.ts";
import { euroAmounts } from "./belegbetraege.ts";
import { totalsOf } from "./belegbuchung.ts";
import { erstattetBezahltesProblem } from "./buchungsreife.ts";
import { DocumentError } from "./document-error.ts";
import type { Document } from "./documents.ts";
import { ohneKeinBelegHinweis } from "./kein-beleg.ts";
import { resolveRate } from "./kurs.ts";
import { ohneVerworfeneSaetze } from "./laut-beleg.ts";
import { belegKategorie, einzigePosition, loadPositionen, schreibePositionen } from "./positionen.ts";

/** Liest den Beleg mit Zeilensperre (for update) zum Ändern, Buchen oder Löschen; einen gebuchten lehnt es ab */
export async function lockOpen(tx: Tx, id: string): Promise<Document> {
  const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, id)).for("update");
  if (!doc) throw new DocumentError("Beleg nicht gefunden.");
  if (doc.lockedAt) throw new DocumentError("Der Beleg ist gebucht und kann nicht mehr geändert werden.");
  return doc;
}

/** Wie updateDocument, in einer laufenden Transaktion; etwa gleich nach dem Anlegen eines Duplikats */
export async function updateDocumentIn(tx: Tx, id: string, input: DocumentInput): Promise<void> {
  const previous = await lockOpen(tx, id);
  const parsed = documentInputSchema.parse(input);
  // Nur eine neue Zuordnung wird geprüft: ein Kontakt, der inzwischen kein Lieferant mehr ist, bleibt am Beleg
  if (parsed.supplierContactId && parsed.supplierContactId !== previous.supplierContactId) {
    const problem = await contactRoleProblem(tx, parsed.supplierContactId, "lieferant", "Lieferant nicht gefunden.");
    if (problem) throw new DocumentError(problem);
  }
  // Eigene Sachkonten (#270): am Beleg (bisheriges Formular) oder je Position, passend zur Kategorie; ein archiviertes nur,
  // wenn schon gewählt
  const bisherigePositionen = await loadPositionen(id, tx);
  const beleg = parsed.splits.length > 0 || parsed.positions.length > 0 ? { ownAccountId: null, category: null } : parsed;
  const bisher = { beleg: einzigePosition(bisherigePositionen)?.ownAccountId ?? null, zeilen: bisherigePositionen.map((p) => p.ownAccountId) };
  const [kontoProblem] = await documentOwnAccountProblems(tx, beleg, [...parsed.splits, ...parsed.positions], bisher);
  if (kontoProblem) throw new DocumentError(kontoProblem);
  const rate = await resolveRate(tx, parsed, previous, (await loadCompany(tx)).tageskurs);
  // Positionen (#1975): Beträge je Satz folgen aus ihnen; im bisherigen Formular aus Kategorie und Privatanteil daneben
  const amounts = euroAmounts({ ...parsed, amounts: betraegeDerEingabe(parsed), exchangeRate: rate.exchangeRate });
  const positionen = positionenDerEingabe(parsed, amounts);
  await pruefeBelegKostenstellen(tx, positionen, bisherigePositionen);
  const category = belegKategorie(positionen);
  if (parsed.erstattetBezahltes) {
    const problem = erstattetBezahltesProblem(totalsOf(amounts, parsed.reverseCharge), parsed.reverseCharge, parsed.payment, category);
    if (problem) throw new DocumentError(problem);
    // Dieselbe Sperre wie bei jeder Änderung am gebuchten Beleg: Ein gemeldeter Zeitraum bleibt unberührt (#786)
    if (!previous.erstattetBezahltes && parsed.documentDate && (await periodReported(tx, parsed.documentDate))) {
      throw new DocumentError(
        "Der Belegmonat ist schon gemeldet; die Vorsteuerminderung ließe sich nach § 17 Abs. 1 Satz 2 UStG nicht mehr in ihm ziehen. Lass die Angabe weg oder nimm ein Belegdatum im laufenden Zeitraum.",
      );
    }
  }
  await schreibePositionen(tx, id, positionen);
  const {
    amounts: _amounts,
    splits: _splits,
    positions: _positions,
    asset,
    category: _category,
    ownAccountId: _konto,
    kost1Id: _kost1,
    kost2Id: _kost2,
    privateShare: _privat,
    averageTaxRate,
    lautBelegVerworfen,
    ...fields
  } = parsed;
  const nextState = { ...fields, applies: fields.averageTaxRateApplies, forRate: averageTaxRate, rates: amounts.map((a) => a.taxRate) };
  const averageTaxRateApplies = await confirmationOnSave(tx, previous, nextState);
  await tx
    .update(schema.documents)
    .set({
      ...fields,
      ...rate,
      // Geändert ist nicht mehr, was zum Buchen freigegeben wurde: Ein wartender Beleg ist wieder zu prüfen
      status: "neu",
      gbrPartnerNumber: null,
      wartendVon: null,
      // Kontierung und Privatanteil stehen nur in den Positionen (#1975)
      category: null,
      ownAccountId: null,
      privateShare: 0,
      // Eine Anlage hat eine Kategorie: Mit Aufteilung gibt es keine (Anlagegüter lassen sich nicht aufteilen)
      asset: category === "anlage" ? (asset ?? null) : null,
      supplierUstId: fields.supplierUstId.replace(/\s/g, "").toUpperCase(),
      ...totalsOf(amounts, fields.reverseCharge),
      averageTaxRateApplies,
      // Mit Beträgen von Hand gespeichert ist es ein Beleg (#2353): Einschätzung und Hinweis der KI fallen weg, ihre
      // übrige Antwort bleibt. Nur eine Notiz an einer Beilage ändert daran nichts
      ...(previous.extraction?.keinBeleg === true && amounts.length > 0
        ? { extraction: sql`${schema.documents.extraction} - 'keinBeleg'`, extractionError: ohneKeinBelegHinweis(previous.extractionError) }
        : {}),
      ...extractionNachSpeichern(previous, amounts.length > 0, lautBelegVerworfen),
      updatedAt: new Date(),
    })
    .where(eq(schema.documents.id, id));
  // Beträge zuletzt: Ihr Audit-Eintrag sperrt die Hash-Kette, Zeilen und Beleg prüfen davor ihre eigenen Konten
  // (Fremdschlüssel). Sonst wartete das Speichern mit der Kette auf ein Konto, das gerade jemand umbenennt (Deadlock).
  await tx.delete(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, id));
  if (amounts.length > 0) {
    await tx.insert(schema.documentAmounts).values(amounts.map((a) => ({ documentId: id, ...a })));
  }
}

/** Was beim Speichern aus `documents.extraction` fällt: verworfene Sätze laut Beleg (#1975), samt „kein Beleg“ (#2353) */
function extractionNachSpeichern(previous: Document, mitBetraegen: boolean, verworfen: readonly number[]) {
  const ohne = ohneVerworfeneSaetze(previous.extraction, verworfen);
  if (!ohne) return {};
  const { keinBeleg: _keinBeleg, ...rest } = ohne;
  return { extraction: previous.extraction?.keinBeleg === true && mitBetraegen ? rest : ohne };
}
