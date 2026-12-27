import { eq, sql } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { periodReported } from "../buchhaltung/index.ts";
import { documentOwnAccountProblems } from "../eigene-konten/index.ts";
import { contactRoleProblem, loadCompany } from "../stammdaten/index.ts";
import { confirmationOnSave } from "./average-rate-confirmation-save.ts";
import { saveHospitality } from "./bewirtung.ts";
import { ABRECHNUNG_NUR_EURO, abrechnungAmounts, betraegeDerEingabe, positionenDerAbrechnung, positionenDerEingabe } from "./beleg-eingabe.ts";
import { pruefeBelegKostenstellen } from "./beleg-kostenstellen.ts";
import { documentInputSchema, type DocumentInput } from "./beleg-schema.ts";
import { euroAmounts } from "./belegbetraege.ts";
import { totalsOf } from "./belegbuchung.ts";
import { erstattetBezahltesProblem } from "./buchungsreife.ts";
import { belegVersion } from "./beleg-version.ts";
import { DocumentError } from "./document-error.ts";
import type { Document } from "./documents.ts";
import { ohneKeinBelegHinweis } from "./kein-beleg.ts";
import { resolveRate } from "./kurs.ts";
import { ohneVerworfeneSaetze } from "./laut-beleg.ts";
import { type Belegposition, belegKategorie, loadPositionen, type NeuePosition, schreibePositionen } from "./positionen.ts";

const BELEG_GEAENDERT = "Der Beleg wurde zwischenzeitlich geändert. Lade die Seite neu und prüfe ihn, bevor du buchst.";

/**
 * Liest den Beleg mit Zeilensperre (for update) zum Ändern, Buchen oder Löschen; einen gebuchten lehnt es ab. Mit `version`
 * (belegVersion) auch einen, den seither jemand geändert hat, etwa ein zweiter Tab oder ein Programm über die REST-API
 */
export async function lockOpen(tx: Tx, id: string, version?: string): Promise<Document> {
  const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, id)).for("update");
  if (!doc) throw new DocumentError("Beleg nicht gefunden.");
  if (doc.lockedAt) throw new DocumentError("Der Beleg ist gebucht und kann nicht mehr geändert werden.");
  if (version !== undefined && belegVersion(doc) !== version) throw new DocumentError(BELEG_GEAENDERT);
  return doc;
}

export interface BelegSpeichernOptionen {
  /**
   * Die Eingabe trägt die gespeicherten Positionen (REST-API ohne lines): Ihre Steuer bleibt auf den Cent, solange sie die
   * Steuer des Satzes ergibt. Neu verteilt bekäme eine Position aus dem Brutto oder aus der Auslesung mit Privatanteil zum
   * Teil einen anderen Cent
   */
  positionenBehalten?: boolean;
}

/** Wie updateDocument, in einer laufenden Transaktion, und liefert den neuen Stand (belegVersion); etwa gleich nach dem Anlegen eines Duplikats */
export async function updateDocumentIn(tx: Tx, id: string, input: DocumentInput, optionen: BelegSpeichernOptionen = {}): Promise<string> {
  const previous = await lockOpen(tx, id);
  const parsed = documentInputSchema.parse(input);
  // Nur eine neue Zuordnung wird geprüft: ein Kontakt, der inzwischen kein Lieferant mehr ist, bleibt am Beleg
  if (parsed.supplierContactId && parsed.supplierContactId !== previous.supplierContactId) {
    const problem = await contactRoleProblem(tx, parsed.supplierContactId, "lieferant", "Lieferant nicht gefunden.");
    if (problem) throw new DocumentError(problem, { felder: ["supplierContactId"] });
  }
  // Eigene Sachkonten (#270) je Position, passend zur Kategorie; ein archiviertes nur, wenn schon gewählt
  const bisherigePositionen = await loadPositionen(id, tx);
  const bisher = bisherigePositionen.map((p) => p.ownAccountId);
  const [kontoProblem] = await documentOwnAccountProblems(tx, parsed.positions, bisher);
  if (kontoProblem) throw new DocumentError(kontoProblem, { felder: ["positions"] });
  const rate = await resolveRate(tx, parsed, previous, (await loadCompany(tx)).tageskurs);
  // Abrechnung über einen Zeitraum (#3005): Die Positionen bleiben die Aufstellung der Kosten, gebucht wird die Differenz aus
  // Aufwand und Zahlungen — sonst zählten die Abschläge doppelt. Die Aufteilung der Differenz auf die Steuersätze folgt dem
  // Verhältnis der Kostenpositionen; für die Positionen selbst gilt keine Steuer aus den Beträgen, die sind die Differenz.
  // Fehlt das Feld (ältere Masken), bleibt der gespeicherte Merker stehen (#3005)
  const abrechnung = parsed.abrechnung === undefined ? previous.abrechnung : parsed.abrechnung;
  if (abrechnung && parsed.currency !== "EUR") throw new DocumentError(ABRECHNUNG_NUR_EURO);
  const kosten = abrechnung ? positionenDerAbrechnung(parsed) : null;
  // Ohne Kostenpositionen trägt die Differenz aus den Betragszeilen: der Eingabe, sonst den gespeicherten des Belegs
  const gegebeneBetraege =
    abrechnung && (kosten?.length ?? 0) === 0 && parsed.amounts.length === 0
      ? await tx.select().from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, id))
      : parsed.amounts;
  // Positionen (#1975): Beträge je Satz folgen aus ihnen
  const amounts = abrechnung
    ? abrechnungAmounts(kosten ?? [], abrechnung, gegebeneBetraege, Boolean(parsed.reverseCharge))
    : euroAmounts({ ...parsed, amounts: betraegeDerEingabe(parsed), exchangeRate: rate.exchangeRate });
  const verteilt = kosten ?? positionenDerEingabe(parsed, amounts);
  const positionen = optionen.positionenBehalten ? mitGespeicherterSteuer(verteilt, bisherigePositionen, amounts) : verteilt;
  await pruefeBelegKostenstellen(tx, positionen, bisherigePositionen);
  const category = belegKategorie(positionen);
  if (parsed.erstattetBezahltes) {
    const problem = erstattetBezahltesProblem(totalsOf(amounts, parsed.reverseCharge), parsed.reverseCharge, parsed.payment, category);
    if (problem) throw new DocumentError(problem, { felder: ["erstattetBezahltes"] });
    // Dieselbe Sperre wie bei jeder Änderung am gebuchten Beleg: Ein gemeldeter Zeitraum bleibt unberührt (#786)
    if (!previous.erstattetBezahltes && parsed.documentDate && (await periodReported(tx, parsed.documentDate))) {
      throw new DocumentError(
        "Der Belegmonat ist schon gemeldet; die Vorsteuerminderung ließe sich nach § 17 Abs. 1 Satz 2 UStG nicht mehr in ihm ziehen. Lass die Angabe weg oder nimm ein Belegdatum im laufenden Zeitraum.",
        { felder: ["erstattetBezahltes"] },
      );
    }
  }
  await schreibePositionen(tx, id, positionen);
  const {
    amounts: _amounts,
    positions: _positions,
    asset,
    furtherAssets,
    averageTaxRate,
    lautBelegVerworfen,
    hospitality,
    abrechnung: _abrechnungEingabe,
    ...fields
  } = parsed;
  const nextState = { ...fields, applies: fields.averageTaxRateApplies, forRate: averageTaxRate, rates: amounts.map((a) => a.taxRate) };
  const averageTaxRateApplies = await confirmationOnSave(tx, previous, nextState);
  const updatedAt = new Date();
  await tx
    .update(schema.documents)
    .set({
      ...fields,
      ...rate,
      // Geändert ist nicht mehr, was zum Buchen freigegeben wurde: Ein wartender Beleg ist wieder zu prüfen
      status: "neu",
      gbrPartnerNumber: null,
      wartendVon: null,
      // Der Merker der Abrechnung bleibt stehen, wenn die Maske das Feld nicht mitschickt (#3005)
      abrechnung,
      // Kontierung und Privatanteil stehen nur in den Positionen (#1975)
      category: null,
      ownAccountId: null,
      privateShare: 0,
      // Neben anderen Kategorien gibt es keine Anlage (splitIssues)
      asset: category === "anlage" ? (asset ?? null) : null,
      furtherAssets: category === "anlage" && furtherAssets?.length ? furtherAssets : null,
      supplierUstId: fields.supplierUstId.replace(/\s/g, "").toUpperCase(),
      ...totalsOf(amounts, fields.reverseCharge),
      averageTaxRateApplies,
      // Mit Beträgen von Hand gespeichert ist es ein Beleg (#2353): Einschätzung und Hinweis der KI fallen weg, ihre
      // übrige Antwort bleibt. Nur eine Notiz an einer Beilage ändert daran nichts
      ...(previous.extraction?.keinBeleg === true && amounts.length > 0
        ? { extraction: sql`${schema.documents.extraction} - 'keinBeleg'`, extractionError: ohneKeinBelegHinweis(previous.extractionError) }
        : {}),
      ...extractionNachSpeichern(previous, amounts.length > 0, lautBelegVerworfen),
      // Von Hand gespeichert: Ein ausstehender, wartender oder laufender Versuch der KI (#3627) überschriebe die Felder, er
      // entfällt. Die Auslesung schreibt nur an einen Beleg, der noch auf „läuft“ steht (applyFields, failExtraction)
      extractionRetryAt: null,
      ...(previous.extractionStatus === "wartet" || previous.extractionStatus === "laeuft"
        ? { extractionStatus: previous.extraction ? ("fertig" as const) : ("keine" as const), extractionQueuePosition: null }
        : {}),
      updatedAt,
    })
    .where(eq(schema.documents.id, id));
  // Beträge zuletzt: Ihr Audit-Eintrag sperrt die Hash-Kette, Zeilen und Beleg prüfen davor ihre eigenen Konten
  // (Fremdschlüssel). Sonst wartete das Speichern mit der Kette auf ein Konto, das gerade jemand umbenennt (Deadlock).
  await tx.delete(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, id));
  if (amounts.length > 0) {
    await tx.insert(schema.documentAmounts).values(amounts.map((a) => ({ documentId: id, ...a })));
  }
  await saveHospitality(tx, id, hospitality, { ...fields, privateShare: 0, positionen, amounts });
  return belegVersion({ updatedAt });
}

/** Dieselben Positionen, in jedem Satz mit unveränderter Steuer wieder mit der gespeicherten Steuer je Position */
function mitGespeicherterSteuer(
  positionen: readonly NeuePosition[],
  gespeichert: readonly Belegposition[],
  amounts: readonly { taxRate: number; tax: number }[],
): NeuePosition[] {
  const summe = (satz: number) => gespeichert.reduce((s, p) => s + (p.taxRate === satz ? p.tax : 0), 0);
  const gleich = new Set(amounts.filter((a) => summe(a.taxRate) === a.tax).map((a) => a.taxRate));
  return positionen.map((p, i) => (gleich.has(p.taxRate) ? { ...p, tax: gespeichert[i]!.tax } : p));
}

/** Was beim Speichern aus `documents.extraction` fällt: verworfene Sätze laut Beleg (#1975), samt „kein Beleg“ (#2353) */
function extractionNachSpeichern(previous: Document, mitBetraegen: boolean, verworfen: readonly number[]) {
  const ohne = ohneVerworfeneSaetze(previous.extraction, verworfen);
  if (!ohne) return {};
  const { keinBeleg: _keinBeleg, ...rest } = ohne;
  return { extraction: previous.extraction?.keinBeleg === true && mitBetraegen ? rest : ohne };
}
