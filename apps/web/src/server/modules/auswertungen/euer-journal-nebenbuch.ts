import {
  computeEuer,
  documentPosting,
  EXPENSE_CATEGORIES,
  gemischterAbzug,
  gespeicherterAnteil,
  hatPrivatanteil,
  invoicePosting,
  leereEuerAusJournal,
  totalsFromTaxes,
  type AllocatedSplitLine,
  type EuerAusJournal,
  type EuerPayment,
  type ExpenseCategory,
  type Kontenrahmen,
  type TaxTreatment,
  type TaxShare,
  type DocumentEuerEffect,
  type Prozent,
} from "@haben/core";
import { eq, inArray } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { abrechnungPrivatteil, auswertungsKontierung, belegKategorie, loadPositionen, positionenJeBeleg } from "../belege/index.ts";
import { loadOwnAccountNumbers } from "../eigene-konten/index.ts";
import { documentsMitEntnahme } from "../umsatzsteuer/index.ts";
import { invoiceTotalsById } from "../rechnungen/index.ts";
import { bloecke, offenerPosten, type Zeile } from "./euer-journal-buchungen.ts";
import { belegZahlungsWirkungen } from "./euer-belegzahlungen.ts";

/*
 * Was die EÜR aus dem Journal (euer-journal.ts) aus dem Nebenbuch braucht, weil die Buchung allein es nicht hergibt: die
 * Rundung von Teilzahlungen auf Belege mit Privatanteil, Entnahmezeile oder ohne Vorsteuerabzug und die Zeilen übernommener
 * Lexoffice-Posten, deren Buchung gegen den Saldenvortrag steht.
 */

/** Aufteilung eines Belegs aus dem Nebenbuch, für Teilzahlungen, deren Rundung die Buchung allein nicht hergibt */
export interface BelegNebenbuch {
  totals: ReturnType<typeof totalsFromTaxes>;
  category: ExpenseCategory;
  vorsteuerAbzug: boolean;
  privateShare: Prozent;
  splits?: AllocatedSplitLine[];
  /**
   * Entnahme je Steuersatz aus der Aufstellung einer Abrechnung (#3005): Sie gilt für die Differenz, die Positionen
   * selbst sind nur die Aufstellung und gehen nicht als `splits` in die Zahlungsanteile.
   */
  entnahme?: TaxShare[];
  /** § 13b und Erwerb: selbst geschuldete Steuer je Steuersatz */
  selbstGeschuldet?: number[];
  effects?: ReadonlyMap<string, DocumentEuerEffect>;
}

/** Aufteilung je Beleg aus dem Nebenbuch, für alle `ids` gesammelt geladen; Belege, die keine brauchen, fehlen in der Map */
export async function belegNebenbuecher(q: Db | Tx, ids: string[]): Promise<Map<string, BelegNebenbuch>> {
  const d = schema.documents;
  const result = new Map<string, BelegNebenbuch>();
  for (const block of bloecke([...new Set(ids)])) {
    const docs = await q
      .select({
        id: d.id,
        vorsteuerAbzug: d.vorsteuerAbzug,
        vorsteuerAnteil: d.vorsteuerAnteil,
        privateShare: d.privateShare,
        reverseCharge: d.reverseCharge,
        abrechnung: d.abrechnung,
      })
      .from(d)
      .where(inArray(d.id, block));
    const amounts = new Map<string, (typeof schema.documentAmounts.$inferSelect)[]>();
    for (const a of await q.select().from(schema.documentAmounts).where(inArray(schema.documentAmounts.documentId, block)))
      amounts.set(a.documentId, [...(amounts.get(a.documentId) ?? []), a]);
    // Teilabzug braucht die ursprüngliche Steuer je Satz: Der Betrag der Aufwandszeile enthält auch den nicht
    // abziehbaren Teil. Ein neuer Satzoverride darf deshalb nicht vom Boolean am Beleg übergangen werden. Eine
    // Entnahmezeile rundet Teilzahlungen wie der Privatanteil am Beleg kumuliert, auch bei vollem Abzug (#1975).
    const positionenJeAlle = await positionenJeBeleg(block, q);
    const abrechnungIds = docs.filter((doc) => doc.abrechnung !== null).map((doc) => doc.id);
    const abrechnungPositionen = new Map(abrechnungIds.map((id) => [id, positionenJeAlle.get(id) ?? []]));
    const entnahmeJe = new Map<string, TaxShare[]>();
    for (const id of abrechnungIds) {
      const positionen = abrechnungPositionen.get(id);
      if (!positionen?.length) continue;
      const privat = abrechnungPrivatteil(amounts.get(id) ?? [], positionen);
      if (!privat.verschieden && privat.privatteil.length > 0) entnahmeJe.set(id, privat.privatteil);
    }
    const mitEntnahme = await documentsMitEntnahme(block, q);
    const noetig = docs.filter(
      (doc) =>
        hatPrivatanteil(doc.privateShare) ||
        mitEntnahme.has(doc.id) ||
        entnahmeJe.has(doc.id) ||
        (amounts.get(doc.id) ?? []).some(
          (a) => gespeicherterAnteil(doc, a.vorsteuerAnteil) !== 10_000 || gemischterAbzug(positionenJeAlle.get(doc.id) ?? [], a.taxRate) !== null,
        ),
    );
    if (noetig.length === 0) continue;
    const noetigIds = noetig.map((doc) => doc.id);
    // Mit Kontonummer der eigenen Sachkonten: Die EÜR rundet Bewirtung je Journalzeile wie die Buchung (#1975)
    const eigene = await loadOwnAccountNumbers(q);
    const positionenJe = new Map(noetigIds.map((id) => [id, positionenJeAlle.get(id) ?? []]));
    const effects = await belegZahlungsWirkungen(q, noetigIds);
    for (const doc of noetig) {
      // § 13b und Erwerb: gezahlt ist nur netto (wie reports.ts); die Zeilen der Aufteilung behalten ihre Steuer, die
      // EÜR rechnet sie mit selbstGeschuldet heraus und braucht sie für die Umsatzsteuer auf die Entnahme (#1975)
      const rows = (amounts.get(doc.id) ?? []).map((a) => ({
        rate: a.taxRate,
        base: a.net,
        tax: doc.reverseCharge ? 0 : a.tax,
        vorsteuerAnteil: gespeicherterAnteil(doc, a.vorsteuerAnteil),
      }));
      const { category, splits } = auswertungsKontierung(positionenJe.get(doc.id) ?? [], eigene);
      result.set(doc.id, {
        totals: totalsFromTaxes(rows),
        category,
        vorsteuerAbzug: doc.vorsteuerAbzug,
        privateShare: doc.privateShare,
        // Die Beträge einer Abrechnung sind die Differenz; die Kostenpositionen sind nur die Aufstellung (#3005). Ihre
        // Entnahme je Steuersatz trägt `entnahme`, nicht `splits`.
        ...(doc.abrechnung === null && splits ? { splits } : {}),
        ...(entnahmeJe.has(doc.id) ? { entnahme: entnahmeJe.get(doc.id) } : {}),
        ...(doc.reverseCharge ? { selbstGeschuldet: (amounts.get(doc.id) ?? []).map((a) => a.tax) } : {}),
        ...(effects.size > 0 ? { effects } : {}),
      });
    }
  }
  return result;
}

/** Wirkung einer Teilzahlung auf einen Beleg, gerechnet wie computeEuer */
export function belegTeilzahlung(
  year: number,
  beleg: BelegNebenbuch,
  paid: number,
  summe: EuerAusJournal = leereEuerAusJournal(),
  eventId?: string,
): EuerAusJournal {
  const effect = eventId ? beleg.effects?.get(eventId) : undefined;
  const payment: EuerPayment = { kind: "document", date: `${year}-06-30`, paid, ...beleg, ...(effect ? { effect } : {}) };
  const result = computeEuer(year, [payment]);
  for (const l of [...result.einnahmen, ...result.ausgaben]) if (l.amount !== 0) summe.zeilen[l.key] = (summe.zeilen[l.key] ?? 0) + l.amount;
  summe.bewirtungNichtAbziehbar += result.bewirtungNichtAbziehbar;
  summe.geschenkeNichtAbziehbar += result.geschenkeNichtAbziehbar;
  return summe;
}

/**
 * Zeilen, die Haben für eine aus Lexoffice übernommene Rechnung bzw. einen übernommenen Beleg buchen würde: Deren Buchung
 * steht gegen den Saldenvortrag (Erlös bzw. Aufwand stehen in den alten Büchern), in Haben fließt aber erst die Zahlung.
 * Gebaut mit denselben Buchungsfunktionen aus Summen und Angaben des Nebenbuchs; null, wenn sie fehlen.
 */
export async function uebernommeneZeilen(
  q: Db | Tx,
  typ: "invoice" | "document",
  id: string,
  kr: Kontenrahmen,
): Promise<{ zeilen: Zeile[]; gesamt: number } | null> {
  if (typ === "invoice") {
    const totals = (await invoiceTotalsById([id], q)).get(id);
    const [invoice] = await q.select({ treatment: schema.invoices.taxTreatment }).from(schema.invoices).where(eq(schema.invoices.id, id));
    if (!totals || !invoice) return null;
    const lines = invoicePosting(totals, kr, "soll", invoice.treatment as TaxTreatment);
    return {
      zeilen: lines.filter((z) => !offenerPosten(kr, z)),
      gesamt: lines.filter((z) => offenerPosten(kr, z)).reduce((s, z) => s + z.debit - z.credit, 0),
    };
  }
  const d = schema.documents;
  const [doc] = await q
    .select({
      vorsteuerAbzug: d.vorsteuerAbzug,
      vorsteuerAnteil: d.vorsteuerAnteil,
      privateShare: d.privateShare,
      reverseCharge: d.reverseCharge,
    })
    .from(d)
    .where(eq(d.id, id));
  // Übernommene Belege tragen eine Kategorie (legacy-open.ts); ohne eine lässt sich die Buchung nicht nachbauen
  const category = belegKategorie(await loadPositionen(id, q));
  if (!doc || !category || !(category in EXPENSE_CATEGORIES)) return null;
  const amounts = await q.select().from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, id));
  const totals = totalsFromTaxes(
    amounts.map((a) => ({ rate: a.taxRate, base: a.net, tax: a.tax, vorsteuerAnteil: gespeicherterAnteil(doc, a.vorsteuerAnteil) })),
  );
  // § 13b und Erwerb: gezahlt ist nur netto (documentPosting)
  const gezahlt = doc.reverseCharge ? { ...totals, gross: totals.net } : totals;
  const lines = documentPosting(gezahlt, category, kr, "einzelunternehmen", "bank", gespeicherterAnteil(doc), undefined, doc.privateShare, doc.reverseCharge);
  return { zeilen: lines.filter((z) => !offenerPosten(kr, z)), gesamt: lines.filter((z) => offenerPosten(kr, z)).reduce((s, z) => s + z.debit - z.credit, 0) };
}
