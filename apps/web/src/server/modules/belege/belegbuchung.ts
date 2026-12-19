import {
  assetAccount,
  documentPosting,
  documentSplitPosting,
  einzigeKontierung,
  type ExpenseCategory,
  type Kontenrahmen,
  type PostingLine,
  type Rechtsform,
  type BasisPoints,
  steuerWartetAufAusfuehrung,
  istReverseChargeIn,
  wirksameVorsteuer,
} from "@haben/core";
import type { Db, schema, Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { datevKostenstellenProblem, type openBooks, post } from "../buchhaltung/index.ts";
import { loadOwnAccountNumbers } from "../eigene-konten/index.ts";
import { loadCostCenterCodes } from "../kostenstellen/index.ts";
import { betriebeDerPositionen, type BetriebeJePosition } from "./beleg-betriebe.ts";
import { belegKategorie, einzigePosition, ganzPrivat, istEntnahme, privatteil, sperreKostenstellen, type Belegposition } from "./positionen.ts";
import { ABRECHNUNG_VERSCHIEDENE_ANTEILE, abrechnungPrivatteil } from "./abrechnung-privatanteil.ts";
import { splitBookingIssues, splitLines } from "./splits.ts";
import { belegBuchungstag, belegBuchungstagIn } from "../umsatzsteuer/index.ts";
import { zahlungGetrennt } from "./belegzahlung.ts";

export { belegBuchungstag, belegBuchungstagIn, wirksameVorsteuer };

/*
 * Buchungszeilen eines Belegs: beim Buchen und beim Storno (Gegenbuchung im heutigen Format, wenn es auf jedem Konto
 * dasselbe ergibt, docs/adr/journal-als-quelle.md). Die Beträge kommen je Satz vom Beleg, nicht nachgerechnet: die Steuer
 * steht auf der Rechnung.
 */

type Document = typeof schema.documents.$inferSelect;
type Amount = { taxRate: number; net: number; tax: number; vorsteuerAnteil?: number | null };
type Kostenstellen = Pick<PostingLine, "kost1" | "kost2">;

/** Den Beleg erst festschreiben, wenn seine Kostenstellen in den DATEV-Buchungssatz passen. */
export async function bucheBelegzeilen(tx: Tx, firma: Parameters<typeof post>[1], buchung: Parameters<typeof post>[2]): Promise<string> {
  const problem = datevKostenstellenProblem(firma, buchung);
  if (problem) throw new UserError(problem);
  return post(tx, firma, buchung);
}

/** Die Kennungen der gespeicherten betrieblichen Zuordnungen beim Buchen in die Journalzeilen übernehmen. */
export async function kostenstellenDerPositionen(
  tx: Db | Tx,
  positionen: readonly Belegposition[],
  /** Die Vorschau liest nur, in einer Transaktion ohne Schreibrecht (#1975) */
  sperren = true,
): Promise<ReadonlyMap<Belegposition, Kostenstellen>> {
  const betrieb = positionen.filter((p) => !istEntnahme(p) && (p.kost1Id != null || p.kost2Id != null));
  if (sperren) {
    if (!("rollback" in tx)) throw new RangeError("Kostenstellen lassen sich nur in einer Transaktion sperren");
    await sperreKostenstellen(tx, betrieb);
  }
  const proPaar = new Map<string, Kostenstellen>();
  const jePosition = new Map<Belegposition, Kostenstellen>();
  for (const p of betrieb) {
    const paar = `${p.kost1Id ?? ""}|${p.kost2Id ?? ""}`;
    let codes = proPaar.get(paar);
    if (!codes) {
      const { kost1, kost2 } = await loadCostCenterCodes(tx, p, { allowArchived: true, sperren });
      codes = { ...(kost1 != null ? { kost1 } : {}), ...(kost2 != null ? { kost2 } : {}) };
      proPaar.set(paar, codes);
    }
    jePosition.set(p, codes);
  }
  return jePosition;
}

/** Bei § 13b zahlst du nur netto; die Steuer geht ans Finanzamt, nicht an den Lieferanten */
export function totalsOf(amounts: Amount[], reverseCharge: string | null = null) {
  const net = amounts.reduce((s, a) => s + a.net, 0);
  const tax = amounts.reduce((s, a) => s + a.tax, 0);
  return { net, tax, gross: reverseCharge ? net : net + tax };
}

export function belegSummen(doc: Pick<Document, "reverseCharge">, amounts: Amount[]) {
  return {
    ...totalsOf(amounts, doc.reverseCharge),
    taxes: [...amounts].sort((a, b) => b.taxRate - a.taxRate).map((a) => ({ rate: a.taxRate, base: a.net, tax: a.tax, vorsteuerAnteil: a.vorsteuerAnteil })),
  };
}

/**
 * Die Leistung ist beim Buchen noch nicht ausgeführt (#693): Die Vorsteuer kommt auf das Zwischenkonto und wird im Monat
 * der Ausführung frei, bei Zahlung vorher mit der Zahlung (umsatzsteuer/vorsteuer-freigabe.ts). Bei § 13b Abs. 1 mit
 * Leistung nach dem Belegmonat wartet ebenso die selbst geschuldete Steuer (#2181), mit Teilleistungen je Monat unabhängig
 * vom Belegdatum (#2182). Nur über die Bank: bar und privat ist
 * der Beleg mit der Buchung bezahlt, also vorher gezahlt, da gäbe es kein Ereignis, das sie nachzieht. Welche Belege
 * überhaupt warten, sagt steuerWartetAufAusfuehrung.
 */
export function leistungNochNichtAusgefuehrt(doc: Document, positionen: readonly Belegposition[]): boolean {
  return (
    doc.payment === "bank" &&
    steuerWartetAufAusfuehrung({
      belegdatum: doc.documentDate,
      leistungVon: doc.serviceFrom,
      leistungBis: doc.serviceTo,
      reverseCharge: doc.reverseCharge,
      category: belegKategorie(positionen),
      gross: doc.gross,
      erstattetBezahltes: doc.erstattetBezahltes,
      teilleistungen13b: doc.teilleistungen13b,
    }) !== null
  );
}

/**
 * Die Zeilen der Belegbuchung aus den Positionen (#1975); `vorsteuerAbzug` wie am Beleg festgehalten (Kleinunternehmer
 * ziehen keine Vorsteuer ab). Eine betriebliche Kontierung neben Entnahmen bucht wie ein Beleg mit einer Kategorie
 * (documentPosting), auch für Anlagen, Einfuhrumsatzsteuer und Erwerb, ebenso nur Entnahmen (ganzPrivat); mehrere wie eine
 * Aufteilung (documentSplitPosting).
 */
export function belegZeilen(
  doc: Document,
  amounts: Amount[],
  positionen: readonly Belegposition[],
  books: { kontenrahmen: Kontenrahmen; rechtsform: Rechtsform },
  vorsteuerAbzug: boolean | number,
  /** Eigene Sachkonten (#270): ID → Nummer; eine Position mit eigenem Konto bucht dort statt auf das Konto der Kategorie */
  eigene: ReadonlyMap<string, string> = new Map(),
  kostenstellen: ReadonlyMap<Belegposition, Kostenstellen> = new Map(),
  /** Abziehbarer Anteil je Position bei mehreren Betrieben (#484); ohne Angabe der festgehaltene der Position */
  anteile: ReadonlyMap<Belegposition, BasisPoints> = new Map(),
): PostingLine[] {
  const totals = belegSummen(doc, amounts);
  // Abrechnung über einen Zeitraum (#3005): Die Positionen sind die Aufstellung der Kosten des Zeitraums und werden nicht
  // gebucht; der Beleg trägt die Differenz aus Aufwand und Zahlungen, und die steht je Steuersatz in den Beträgen. Gebucht
  // wird sie wie ein Beleg mit einer Kategorie — sonst zählten die Abschläge doppelt. Ein Privatanteil der Aufstellung ist
  // der Anteil an der Differenz dieser Position (abrechnungPrivatteil); ein Guthaben trägt ihn negativ.
  if (doc.abrechnung) {
    const privat = abrechnungPrivatteil(amounts, positionen);
    if (privat.verschieden) throw new UserError(ABRECHNUNG_VERSCHIEDENE_ANTEILE);
    const spaeterAbrechnung = leistungNochNichtAusgefuehrt(doc, positionen);
    // Eigenes Konto und Kostenstellen gehen wie im regulären Pfad mit; mehrere Kontierungen hält buchungsreife.ts an
    const eineAbrechnung = einzigeKontierung(positionen, (p) => {
      const { kost1, kost2 } = kostenstellen.get(p) ?? {};
      return JSON.stringify([p.category, p.ownAccountId, kost1, kost2]);
    });
    const eigenesAbrechnungskonto = eineAbrechnung?.ownAccountId ? eigene.get(eineAbrechnung.ownAccountId) : undefined;
    return documentPosting(
      totals,
      (eineAbrechnung?.category ?? "sonstiges") as ExpenseCategory,
      books.kontenrahmen,
      books.rechtsform,
      doc.payment,
      vorsteuerAbzug,
      eigenesAbrechnungskonto,
      privat.privatteil,
      doc.reverseCharge,
      doc.erstattetBezahltes,
      spaeterAbrechnung,
      eineAbrechnung ? kostenstellen.get(eineAbrechnung) : undefined,
    );
  }
  const eine = einzigePosition(positionen);
  const eineMitKostenstellen = einzigeKontierung(positionen, (p) => {
    const { kost1, kost2 } = kostenstellen.get(p) ?? {};
    return JSON.stringify([p.category, p.ownAccountId, kost1, kost2]);
  });
  const spaeter = leistungNochNichtAusgefuehrt(doc, positionen);
  if (!eineMitKostenstellen && !ganzPrivat(positionen)) {
    // Bei gleichem Sachkonto lösen unterschiedliche Kostenstellen erstmals die vorhandene Aufteilung aus.
    if (eine) {
      const [issue] = splitBookingIssues(doc, amounts, positionen, books.rechtsform);
      if (issue) throw new UserError(issue);
    }
    return documentSplitPosting(
      totals,
      splitLines(positionen, eigene).map((line, i) => {
        const anteil = anteile.get(positionen[i]!) ?? positionen[i]!.vorsteuerAnteil;
        return { ...line, ...kostenstellen.get(positionen[i]!), ...(anteil != null ? { vorsteuerAnteil: anteil } : {}) };
      }),
      books.kontenrahmen,
      books.rechtsform,
      doc.payment,
      vorsteuerAbzug,
      // ig_erwerb lehnt splitBookingIssues mit Aufteilung ab; § 13b (#508) bucht je Zeile mit RC13bEU, RC13bDrittland bzw. RC13bInland
      istReverseChargeIn(doc.reverseCharge) ? doc.reverseCharge : null,
      // Gutschrift, die bereits Bezahltes erstattet: Vorsteuerminderung erst mit dem Ausgleich (#786)
      doc.erstattetBezahltes,
      // Leistung beim Buchen noch nicht ausgeführt: Vorsteuer, bei § 13b auch die Steuer, auf die Parkkonten bis zur
      // Freigabe oder Zahlung (#693, #2181)
      spaeter,
      eine !== null,
    );
  }
  // Anlage: auf das Anlagekonto statt in den Aufwand; ohne Vorsteuerabzug gehört die Steuer zu den Anschaffungskosten
  const asset = eineMitKostenstellen?.category === "anlage" ? doc.asset : null;
  const eigenesKonto = eineMitKostenstellen?.ownAccountId ? eigene.get(eineMitKostenstellen.ownAccountId) : undefined;
  return documentPosting(
    totals,
    // Ganz privat bucht nichts in den Aufwand; „sonstiges“ nur, weil documentPosting eine Kategorie braucht
    (eineMitKostenstellen?.category ?? "sonstiges") as ExpenseCategory,
    books.kontenrahmen,
    books.rechtsform,
    doc.payment,
    vorsteuerAbzug,
    asset ? assetAccount(asset.kind, asset.method, books.kontenrahmen) : eigenesKonto,
    privatteil(doc, positionen),
    doc.reverseCharge,
    doc.erstattetBezahltes,
    spaeter,
    eineMitKostenstellen ? kostenstellen.get(eineMitKostenstellen) : undefined,
  );
}

type Firma = Awaited<ReturnType<typeof openBooks>>;

/**
 * Die Zeilen, mit denen Haben den Beleg an `buchungstag` bucht, ohne zu schreiben: fürs Buchen und für die Vorschau „So
 * wird gebucht“ (#1975). Bar oder privat bezahlt und früher gebucht (#2147) steht der Beleg gegen Verbindlichkeiten wie
 * über die Bank bezahlt (`getrennt`); die Zahlung zum Belegdatum bucht der Aufrufer.
 */
export async function belegbuchungPlanen(
  tx: Tx,
  doc: Document,
  amounts: readonly Amount[],
  positionen: readonly Belegposition[],
  firma: Firma,
  buchungstag: string | null,
  { sperren = true, betriebe: bekannt }: { sperren?: boolean; betriebe?: BetriebeJePosition } = {},
) {
  const betriebe = bekannt ?? (await betriebeDerPositionen(tx, positionen, firma));
  const { vorsteuerAnteil, wirksameBetraege, anteile } = wirksameVorsteuer(firma, doc, amounts, positionen, betriebe);
  const getrennt = buchungstag !== null && zahlungGetrennt(doc, buchungstag);
  const wieBank = getrennt ? { ...doc, payment: "bank" as const } : doc;
  const kostenstellen = await kostenstellenDerPositionen(tx, positionen, sperren);
  // Ein gemischter Satz hat keinen Anteil am Beleg; belegZeilen nimmt dann den je Position
  const lines = belegZeilen(wieBank, wirksameBetraege, positionen, firma, vorsteuerAnteil ?? true, await loadOwnAccountNumbers(tx), kostenstellen, anteile);
  return { lines, getrennt, wieBank, vorsteuerAnteil, wirksameBetraege };
}
