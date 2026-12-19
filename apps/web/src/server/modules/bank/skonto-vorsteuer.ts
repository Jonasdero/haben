import {
  ACCOUNTS,
  abziehbareSteuerDesSatzes,
  documentWriteOffPosting,
  gespeicherterAnteil,
  inputTaxCode,
  paidTaxShares,
  type InvoiceTotals,
  type Kontenrahmen,
  type TaxShare,
  type Prozent,
} from "@haben/core";
import { sql } from "drizzle-orm";
import type { Tx } from "../../db/index.ts";
import { abzugZeilen, belegTotals, vorsteuerkontoGewichte, zwischenkontoGewichte, ZWISCHENKONTEN } from "../umsatzsteuer/index.ts";
import { vorsteuerAbschreibung } from "./vorsteuer-ausgleich.ts";

/** Gemeinsame Skontobuchung: Originalbeträge, kumulierter Abzug und gegebenenfalls der Rest des Zwischenkontos. */
export async function belegSkontoPosting(
  tx: Tx,
  doc: {
    id: string;
    net: number;
    tax: number;
    gross: number;
    vorsteuerAnteil: number | null;
    vorsteuerAbzug: boolean;
    erstattetBezahltes: boolean;
    privateShare: Prozent;
  },
  amount: number,
  kr: Kontenrahmen,
  /** Tag der Ausbuchung: Vor der Ausführung (#693) schreibt das Skonto vom Zwischenkonto ab */
  datum: string,
) {
  const totals = await belegTotals(tx, doc);
  const zwischenkontoAnteile = await vorsteuerAbschreibung(tx, doc, totals, amount, datum);
  return documentWriteOffPosting(
    totals,
    amount,
    kr,
    doc.vorsteuerAnteil ?? doc.vorsteuerAbzug,
    zwischenkontoAnteile,
    await skontoVorsteuer(tx, doc, totals, amount),
    // Die Minderung der Vorsteuer folgt dem Stand ihrer KOST1 (#484): auf dem Zwischenkonto, solange dort etwas steht
    zwischenkontoAnteile ? await zwischenkontoGewichte(tx, doc.id, datum) : await vorsteuerkontoGewichte(tx, doc.id),
  );
}

/**
 * Weitere Skonti berichtigen nur den noch nicht berichtigten Teil der gezogenen Vorsteuer (§ 17 Abs. 1 UStG).
 * Der Zielbetrag wird kumuliert gerundet; bereits gebuchte Cents kommen aus dem Journal, einschließlich Gegenbuchungen.
 * Bestände ohne Anteil behalten den bisherigen Weg. Kein gespeicherter Satz wird aus heutigen Firmendaten abgeleitet.
 * Ein Skonto vor der Ausführung (#693) hat seinen Teil vom Zwischenkonto abgeschrieben statt von der Vorsteuer; er zählt
 * deshalb mit, sonst minderte ein späteres Skonto diesen Teil ein zweites Mal.
 */
async function skontoVorsteuer(
  tx: Tx,
  doc: { id: string; vorsteuerAnteil: number | null; vorsteuerAbzug: boolean },
  totals: InvoiceTotals,
  amount: number,
): Promise<TaxShare[] | null> {
  const zeilen = (await abzugZeilen([doc.id], tx)).get(doc.id) ?? [];
  const mitAnteil = doc.vorsteuerAnteil !== null || totals.taxes.some((t) => t.vorsteuerAnteil != null) || zeilen.some((z) => z.vorsteuerAnteil != null);
  if (!mitAnteil) return null;
  // Auch frühere Skonti vor einem Kontenrahmenwechsel bleiben in der kumulierten Berichtigung enthalten.
  const konten = [...new Set([...Object.values(ACCOUNTS).flatMap((a) => Object.values(a.vorsteuer)), ...ZWISCHENKONTEN])];
  const [stand] = await tx.execute<{ amount: number }>(sql`
    select coalesce(sum(amount),0)::bigint as amount from write_offs where document_id=${doc.id} and kind='skontoErhalten'`);
  const bisher = await tx.execute<{ tax_code: string; tax: number }>(sql`
    select l.tax_code, sum(l.credit-l.debit)::bigint as tax from journal_lines l join journal_entries e on e.id=l.entry_id
    join write_offs w on w.id=e.source_id where e.source_type='ausbuchung' and w.document_id=${doc.id}
    and w.kind='skontoErhalten' and l.account in (${sql.join(
      konten.map((konto) => sql`${konto}`),
      sql`, `,
    )}) group by l.tax_code`);
  return paidTaxShares(totals, -(Number(stand?.amount ?? 0) + amount)).map((s) => {
    // § 17 Abs. 1 Satz 2 UStG: nur Sätze mit Vorsteuerschlüssel mit bereits gebuchter Vorsteuer verrechnen (#2033)
    // Je Beleg höchstens ein eigener Satz (#696): VStAndere steht dann eindeutig für ihn
    const code = s.rate === 0 ? null : inputTaxCode(s.rate);
    if (code === null) return { ...s, tax: 0 };
    return {
      ...s,
      tax:
        abziehbareSteuerDesSatzes(s.tax, gespeicherterAnteil(doc, totals.taxes.find((t) => t.rate === s.rate)?.vorsteuerAnteil), zeilen, s.rate) -
        bisher.filter((r) => r.tax_code === code).reduce((sum, r) => sum + Number(r.tax), 0),
    };
  });
}
