import {
  ACCOUNTS,
  abziehbareSteuer,
  abziehbareSteuerDesSatzes,
  belegPrivat,
  betrieblichNetto,
  betrieblichSteuer,
  gespeicherterAnteil,
  inputTaxCode,
  keinGemischterAbzug,
  paidTaxShares,
  periodRange,
  type BelegPrivat,
  type Cents,
  type Prozent,
  type VatPeriod,
  istReverseChargeIn,
  type ReverseChargeIn,
} from "@haben/core";
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { abzugZeilen } from "./abzug-zeilen.ts";
import { entnahmeZeilen } from "./entnahme-zeilen.ts";
import { gutschriftAnteile } from "./gutschrift.ts";
import { ZWISCHENKONTEN } from "./vorsteuer-anteile.ts";
import { geparkte13b, umbuchungen13b } from "./steuer13b-erlaeuterung.ts";
import { vorsteuerNachLeistungsdatum } from "./vorsteuer-leistungsdatum.ts";
import type { InputTaxSource, ReverseChargeSource, IgErwerbSource } from "./vat-figures.ts";
import { belegKategorieSql } from "../../db/beleg-kategorie.ts";

/** Vorsteuer-Nebenbuch: Originalsteuer und historisch festgehaltene Abzugsanteile, unabhängig von heutigen Firmendaten. */
export async function vorsteuerAusBelegen(period: VatPeriod, q: Db | Tx) {
  const amounts = await belegBetraege(period, q);
  // Ein Beleg mit Zeilen privatentnahme trägt seinen Privatanteil dort, nicht in documents.private_share (#1975)
  const entnahme = await entnahmeZeilen(
    amounts.map((a) => a.documentId),
    q,
  );
  const privat = (documentId: string, privateShare: Prozent) => belegPrivat(privateShare, entnahme.get(documentId));
  // Der Abzug je Zeile (#484): Ein Satz mit Positionen mit und ohne Abzug steht nur dort; § 13b und Erwerb kennen ihn nicht
  const zeilen = await abzugZeilen(
    amounts.map((a) => a.documentId),
    q,
  );
  for (const a of amounts) if (a.reverseCharge) keinGemischterAbzug(zeilen.get(a.documentId) ?? []);
  // Leistungsdatum nach dem Belegdatum (#693): Die Vorsteuer zählt im Monat der Ausführung, ein vorher gezahlter Anteil
  // im Monat der Zahlung, frühestens in dem der Rechnung (§ 15 Abs. 1 Satz 1 Nr. 1 UStG, UStAE 15.3). Diese Zeilen
  // kommen aus vorsteuer-leistungsdatum.ts; die gewöhnliche Abfrage lässt die Belege aus, sonst zählten sie doppelt
  const nachLeistungsdatum = await vorsteuerNachLeistungsdatum(period, q);
  // Mit Privatanteil zählt nur der betriebliche Teil (beim Storno derselbe wie beim Buchen); Kleinunternehmer ziehen keine Vorsteuer ab
  const business = (amount: Cents, p: BelegPrivat, rate: number, art: "netto" | "steuer", sign: number) =>
    sign * (art === "netto" ? betrieblichNetto(p, rate, amount) : betrieblichSteuer(p, rate, amount));
  // Eine Gutschrift „erstattet bereits Bezahltes“ mindert die Vorsteuer erst mit dem Ausgleich (#690, #786, gutschrift.ts);
  // ohne die Angabe gilt wie bei jedem Beleg das Belegdatum
  const inputTax = amounts
    .filter((a) => a.vorsteuerAbzug && !a.reverseCharge && !a.erstattetBezahltes && !nachLeistungsdatum.belege.has(a.documentId))
    .map(({ privateShare, vorsteuerAbzug, vorsteuerAnteil, satzAnteil, reverseCharge: _rc, erstattetBezahltes: _e, sign, category: _category, ...a }) => {
      const p = privat(a.documentId, privateShare);
      return {
        ...a,
        base: business(a.base, p, a.rate, "netto", sign),
        tax: abziehbareSteuerDesSatzes(
          business(a.tax, p, a.rate, "steuer", sign),
          gespeicherterAnteil({ vorsteuerAbzug, vorsteuerAnteil }, satzAnteil),
          zeilen.get(a.documentId) ?? [],
          a.rate,
        ),
      };
    })
    .filter((a) => a.tax !== 0);
  inputTax.push(...nachLeistungsdatum.zeilen);
  inputTax.push(...(await skontoVorsteuerAnteile(period, q, nachLeistungsdatum.skontoOhneMinderung)));
  // Erstattung oder Verrechnung einer Gutschrift: die Vorsteuer mindert sich im Monat des Vorgangs (§ 17 Abs. 1 Satz 2 und Satz 8 UStG),
  // je Zahlung, Verrechnung und Ausbuchung ein Eintrag mit deren Datum (gutschrift.ts)
  inputTax.push(...(await gutschriftAnteile(period, q)));
  // § 13b: Bemessungsgrundlage und Steuer voll, auch bei Privatanteil; Vorsteuer nur betrieblich. Ist die Steuer bis zur
  // Ausführung geparkt (#2181), zählen statt der Belegbuchung die Umbuchungen im Zeitraum (steuer13b-erlaeuterung.ts)
  const geparkt = await geparkte13b(q, [...new Set(amounts.filter((a) => a.reverseCharge === "eu").map((a) => a.documentId))]);
  const reverseCharge: ReverseChargeSource[] = amounts
    .filter((a): a is typeof a & { reverseCharge: ReverseChargeIn } => istReverseChargeIn(a.reverseCharge))
    .filter((a) => !geparkt.has(a.documentId))
    .map(({ privateShare, vorsteuerAbzug, vorsteuerAnteil, satzAnteil, reverseCharge: rc, erstattetBezahltes: _e, sign, ...a }) => ({
      ...a,
      base: sign * a.base,
      tax: sign * a.tax,
      reverseCharge: rc,
      deductible: abziehbareSteuer(
        business(a.tax, privat(a.documentId, privateShare), a.rate, "steuer", sign),
        gespeicherterAnteil({ vorsteuerAbzug, vorsteuerAnteil }, satzAnteil),
      ),
    }));
  reverseCharge.push(...(await umbuchungen13b(period, q)));
  // Innergemeinschaftlicher Erwerb ebenso, nach dem Buchungstag auch bei Ist-Versteuerung: Die Steuer entsteht mit
  // Ausstellung der Rechnung, spätestens mit Ablauf des Folgemonats (§ 13 Abs. 1 Nr. 6 UStG, #2139), nicht mit der Zahlung
  const igErwerb: IgErwerbSource[] = amounts
    .filter((a) => a.reverseCharge === "ig_erwerb")
    .map(({ privateShare, vorsteuerAbzug, vorsteuerAnteil, satzAnteil, reverseCharge: _rc, erstattetBezahltes: _e, sign, ...a }) => ({
      ...a,
      base: sign * a.base,
      tax: sign * a.tax,
      deductible: abziehbareSteuer(
        business(a.tax, privat(a.documentId, privateShare), a.rate, "steuer", sign),
        gespeicherterAnteil({ vorsteuerAbzug, vorsteuerAnteil }, satzAnteil),
      ),
    }));
  // Einfuhrumsatzsteuer (§ 15 Abs. 1 Satz 1 Nr. 2 UStG): der Betrag des Bescheids ist die Steuer, abziehbar nach Belegdatum
  const einfuhr: InputTaxSource[] = amounts
    .filter((a) => a.category === "einfuhrumsatzsteuer" && a.vorsteuerAbzug && !a.reverseCharge)
    .map(({ privateShare: _p, vorsteuerAbzug: _v, reverseCharge: _rc, category: _c, erstattetBezahltes: _e, sign, ...a }) => ({
      ...a,
      base: 0,
      tax: sign * (a.base + a.tax),
    }));
  return { inputTax, reverseCharge, igErwerb, einfuhr };
}

/** Gebuchte Originalbeträge und Gegenbuchungen im angefragten Zeitraum. */
async function belegBetraege(period: VatPeriod, q: Db | Tx) {
  const { start, end } = periodRange(period);
  // Belege nach Buchungstag; ein Storno (#237) zählt mit umgekehrtem Vorzeichen im Monat des Stornos (§ 17 Abs. 1 UStG)
  const documentColumns = {
    documentId: schema.documents.id,
    supplier: schema.documents.supplierName,
    number: schema.documents.invoiceNumber,
    rate: schema.documentAmounts.taxRate,
    base: schema.documentAmounts.net,
    tax: schema.documentAmounts.tax,
    erstattetBezahltes: schema.documents.erstattetBezahltes,
    privateShare: schema.documents.privateShare,
    vorsteuerAbzug: schema.documents.vorsteuerAbzug,
    vorsteuerAnteil: schema.documents.vorsteuerAnteil,
    satzAnteil: schema.documentAmounts.vorsteuerAnteil,
    reverseCharge: schema.documents.reverseCharge,
    category: belegKategorieSql(schema.documents.id, schema.documents.category),
  };
  // Am Buchungstag wie das Journal: bei § 13b und Erwerb der Tag, an dem die Steuer entsteht (#2137, #2139), sonst das Belegdatum
  const buchungstag = sql<string>`coalesce(${schema.journalEntries.date}, ${schema.documents.documentDate})`;
  const booked = await q
    .select({ ...documentColumns, date: buchungstag })
    .from(schema.documentAmounts)
    .innerJoin(schema.documents, eq(schema.documents.id, schema.documentAmounts.documentId))
    .leftJoin(
      schema.journalEntries,
      and(eq(schema.journalEntries.sourceType, "document"), eq(schema.journalEntries.sourceId, schema.documents.id), isNull(schema.journalEntries.reversesId)),
    )
    .where(and(eq(schema.documents.status, "gebucht"), gte(buchungstag, start), lt(buchungstag, end), isNull(schema.documents.lexofficeVoucherId)))
    .orderBy(asc(buchungstag), asc(schema.documents.supplierName), asc(schema.documents.invoiceNumber), desc(schema.documentAmounts.taxRate));
  const cancelled = await q
    .select({ ...documentColumns, date: schema.documentCancellations.date })
    .from(schema.documentAmounts)
    .innerJoin(schema.documents, eq(schema.documents.id, schema.documentAmounts.documentId))
    .innerJoin(schema.documentCancellations, eq(schema.documentCancellations.documentId, schema.documents.id))
    .where(and(gte(schema.documentCancellations.date, start), lt(schema.documentCancellations.date, end)))
    .orderBy(
      asc(schema.documentCancellations.date),
      asc(schema.documents.supplierName),
      asc(schema.documents.invoiceNumber),
      desc(schema.documentAmounts.taxRate),
    );
  const amounts = [
    ...booked.map((a) => ({ ...a, date: a.date!, sign: 1 })),
    ...cancelled.map((a) => ({ ...a, number: `Storno ${a.number}`.trim(), sign: -1 })),
  ];
  return amounts;
}

/**
 * Gebuchte Minderung der Vorsteuer eines Skontos oder seiner Aufhebung zu diesem Satz (Haben positiv). Mit dem
 * Zwischenkonto: Die Aufhebung eines Skontos vor der Ausführung (#693) bucht dorthin zurück, und die Freigabe am Tag der
 * Aufhebung zieht den Betrag als Vorsteuer (vorsteuer-freigabe.ts). Das Skonto selbst lässt `ohneMinderung` aus.
 */
function gebuchteSkontoSteuer(
  recorded: { account: string; debit: number; credit: number; code: string | null; kontenrahmen: keyof typeof ACCOUNTS }[],
  rate: number,
): number {
  // § 17 Abs. 1 Satz 2 UStG: 0-%-Posten tragen keine Vorsteuerminderung und dürfen nicht auf VSt7 fallen (#2033)
  // Je Beleg höchstens ein eigener Satz (#696): VStAndere steht dann eindeutig für ihn
  const code = rate === 0 ? null : inputTaxCode(rate);
  if (code === null) return 0;
  return recorded
    .filter(
      (l) => (Object.values(ACCOUNTS[l.kontenrahmen].vorsteuer).some((konto) => konto === l.account) || ZWISCHENKONTEN.includes(l.account)) && l.code === code,
    )
    .reduce((sum, l) => sum + l.credit - l.debit, 0);
}

/** § 17 UStG: bei neuen Belegen genau die kumuliert gerundete Berichtigung aus der Buchung. */
async function skontoVorsteuerAnteile(period: VatPeriod, q: Db | Tx, ohneMinderung: ReadonlySet<string>): Promise<InputTaxSource[]> {
  const { start, end } = periodRange(period);
  const result: InputTaxSource[] = [];
  // Erhaltenes Skonto mindert die Vorsteuer im Monat der Ausbuchung (§ 17 Abs. 1 Satz 2 UStG), anteilig je Steuersatz
  const discounts = await q
    .select({
      id: schema.writeOffs.id,
      documentId: schema.documents.id,
      date: schema.writeOffs.date,
      amount: schema.writeOffs.amount,
      supplier: schema.documents.supplierName,
      number: schema.documents.invoiceNumber,
      net: schema.documents.net,
      tax: schema.documents.tax,
      gross: schema.documents.gross,
      vorsteuerAbzug: schema.documents.vorsteuerAbzug,
      vorsteuerAnteil: schema.documents.vorsteuerAnteil,
    })
    .from(schema.writeOffs)
    .innerJoin(schema.documents, eq(schema.documents.id, schema.writeOffs.documentId))
    .where(
      and(
        gte(schema.writeOffs.date, start),
        lt(schema.writeOffs.date, end),
        eq(schema.writeOffs.kind, "skontoErhalten"),
        // Ausgebuchtes Skonto an einer Gutschrift „erstattet bereits Bezahltes“ schreibt das Zwischenkonto ab, ohne die
        // Vorsteuer zu mindern (vorsteuer-ausgleich.ts); es zählt deshalb nicht hier (#786)
        eq(schema.documents.erstattetBezahltes, false),
        eq(schema.documents.vorsteuerAbzug, true),
      ),
    );
  if (discounts.length > 0) {
    const journal = await q
      .select({
        id: schema.journalEntries.sourceId,
        account: schema.journalLines.account,
        debit: schema.journalLines.debit,
        credit: schema.journalLines.credit,
        code: schema.journalLines.taxCode,
        kontenrahmen: schema.journalEntries.kontenrahmen,
      })
      .from(schema.journalEntries)
      .innerJoin(schema.journalLines, eq(schema.journalLines.entryId, schema.journalEntries.id))
      .where(
        and(
          eq(schema.journalEntries.sourceType, "ausbuchung"),
          inArray(
            schema.journalEntries.sourceId,
            discounts.map((d) => d.id),
          ),
        ),
      );
    const docAmounts = await q
      .select()
      .from(schema.documentAmounts)
      .where(inArray(schema.documentAmounts.documentId, [...new Set(discounts.map((d) => d.documentId))]));
    const zeilen = await abzugZeilen(
      discounts.map((d) => d.documentId),
      q,
    );
    // Skonto vor der Ausführung (vorsteuer-leistungsdatum.ts): Seine Steuer war noch nicht abgezogen, es mindert nichts
    for (const d of discounts.filter((x) => !ohneMinderung.has(x.id))) {
      const taxes = docAmounts
        .filter((a) => a.documentId === d.documentId)
        .map((a) => ({ rate: a.taxRate, base: a.net, tax: a.tax, vorsteuerAnteil: a.vorsteuerAnteil }))
        .sort((a, b) => b.rate - a.rate);
      const pos = zeilen.get(d.documentId) ?? [];
      // Neue Belege (#852, #484) tragen ihren Anteil am Beleg, je Satz oder an den Positionen; nur Altbestand hat gar keinen
      const neu = d.vorsteuerAnteil !== null || taxes.some((t) => t.vorsteuerAnteil != null) || pos.some((z) => z.vorsteuerAnteil != null);
      for (const share of paidTaxShares({ net: d.net, tax: d.tax, gross: d.gross, taxes }, -d.amount)) {
        const recorded = journal.filter((l) => l.id === d.id);
        const tax =
          neu && recorded.length > 0
            ? gebuchteSkontoSteuer(recorded, share.rate)
            : abziehbareSteuerDesSatzes(share.tax, gespeicherterAnteil(d, taxes.find((t) => t.rate === share.rate)?.vorsteuerAnteil), pos, share.rate);
        if (tax === 0) continue;
        result.push({ documentId: d.documentId, date: d.date, supplier: d.supplier, number: d.number, rate: share.rate, base: -share.base, tax: -tax });
      }
    }
  }
  return result;
}
