// Umsatzsteuer der Folgebuchungen einer Rechnung je Satz und KOST1, wie sie im Journal steht (#3909)

import {
  type BasisPoints,
  bemessungNachSteuerteilen,
  istSteuerkonto,
  type JournalZeile,
  type Kontenrahmen,
  type Kost1JeSatz,
  type Kost1Teil,
  kost1Summe,
} from "@haben/core";
import { sql, type SQL } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { UMBUCHUNGSTEXTE } from "./advance-vat-gebucht.ts";

/** Satz zum Steuerschlüssel einer Erlöszeile; was keinen Satz hat, zählt als 0 % */
export const satzZumErloesSchluessel = (taxCode: string): BasisPoints => (taxCode === "USt19" ? 1900 : taxCode === "USt7" ? 700 : 0);

type Buchungszeile = JournalZeile & { kontenrahmen: Kontenrahmen; gebucht: string };

/** Die Zeilen mit Steuerschlüssel der Buchungen, auf die `herkunft` zutrifft, je Buchung */
async function buchungen(q: Db | Tx, herkunft: SQL): Promise<Buchungszeile[][]> {
  const rows = await q.execute<{
    entry_id: string;
    gebucht: string;
    kontenrahmen: string;
    account: string;
    debit: string;
    credit: string;
    tax_code: string;
    basis: string | null;
    kost1: string | null;
  }>(sql`
    select l.entry_id, e.created_at::text as gebucht, e.kontenrahmen, l.account, l.debit, l.credit, l.tax_code, l.basis, l.kost1
      from journal_entries e join journal_lines l on l.entry_id = e.id
     where l.tax_code is not null and (${herkunft})
     order by e.created_at, l.entry_id, l.id`);
  const jeBuchung = new Map<string, Buchungszeile[]>();
  for (const r of rows) {
    const zeile: Buchungszeile = {
      gebucht: r.gebucht,
      kontenrahmen: r.kontenrahmen as Kontenrahmen,
      account: r.account,
      debit: Number(r.debit),
      credit: Number(r.credit),
      taxCode: r.tax_code as JournalZeile["taxCode"],
      basis: r.basis === null ? null : Number(r.basis),
      kost1: r.kost1,
    };
    jeBuchung.set(r.entry_id, [...(jeBuchung.get(r.entry_id) ?? []), zeile]);
  }
  return [...jeBuchung.values()];
}

const jeSatz = (zeile: Pick<Buchungszeile, "taxCode" | "kost1">, teil: Omit<Kost1Teil, "kost1">): Kost1JeSatz =>
  new Map([[satzZumErloesSchluessel(zeile.taxCode!), [{ kost1: zeile.kost1 ?? null, ...teil }]]]);

/** Anteile einer Zahlung und einer Steuerumbuchung: Die Umsatzsteuerzeile, bei 0 % die Forderung, trägt die Bemessungsgrundlage */
const meldezeilen = (zeilen: Buchungszeile[]) =>
  zeilen.filter((z) => z.basis != null).map((z) => jeSatz(z, { base: z.basis!, tax: satzZumErloesSchluessel(z.taxCode!) === 0 ? 0 : z.credit - z.debit }));

/** Was Zahlungen, Bareinnahmen und Kursdifferenzen auf die Rechnungen bei Ist gemeldet haben (istZahlungsanteil) */
export async function gebuchteZahlungen(q: Db | Tx, invoiceIds: readonly string[]): Promise<Kost1JeSatz> {
  const alle = await buchungen(
    q,
    sql`(e.source_type = 'allocation' and e.source_id in (select id from allocations where invoice_id in ${invoiceIds}))
      or (e.source_type = 'kasse' and e.source_id in (select id from cash_entries where invoice_id in ${invoiceIds}))
      or (e.source_type = 'ausbuchung' and e.source_id in (select id from write_offs where invoice_id in ${invoiceIds} and kind = 'kursdifferenz'))`,
  );
  return kost1Summe(...alle.flatMap(meldezeilen));
}

/**
 * Was die Steuerumbuchungen von Rechnungen mit Anzahlungsplan gemeldet haben (steuerUmbuchungen), in ihrer Reihenfolge. Was eine
 * Änderung zugleich bucht, etwa zum Tag der Zahlung und der Leistung, zählt zusammen: Es trägt den Zeitpunkt ihrer Transaktion.
 * Von der eigenen Buchung der Rechnung mit derselben Herkunft unterscheidet sie nur ihr Buchungstext. `bis`: nur die bis zu dieser
 * Ausbuchung (write_offs), samt der einer Zahlung im selben Schritt; sie bucht zuerst (allocateWithRest, Kasse).
 */
export async function einzelneUmbuchungen(q: Db | Tx, invoiceIds: readonly string[], bis?: string): Promise<Kost1JeSatz[]> {
  const { advance, refund } = UMBUCHUNGSTEXTE.steuer;
  const zeit = bis ? sql`e.created_at <= (select created_at from write_offs where id = ${bis})` : sql`true`;
  const alle = await buchungen(
    q,
    sql`e.source_type = 'invoice' and e.source_id in ${invoiceIds} and ${zeit}
      and (starts_with(e.description, ${`${advance} `}) or starts_with(e.description, ${`${refund} `}))`,
  );
  const jeAenderung = new Map<string, Kost1JeSatz[]>();
  for (const zeilen of alle) {
    const { gebucht } = zeilen[0]!;
    jeAenderung.set(gebucht, [...(jeAenderung.get(gebucht) ?? []), ...meldezeilen(zeilen)]);
  }
  return [...jeAenderung.values()].map((anteile) => kost1Summe(...anteile));
}

/** Die Steuerumbuchungen zusammen */
export const gebuchteUmbuchungen = async (...angaben: Parameters<typeof einzelneUmbuchungen>) => kost1Summe(...(await einzelneUmbuchungen(...angaben)));

/** Die Umsatzsteuer, die Rechnung, Korrektur oder Storno mit der eigenen Buchung je KOST1 trägt; das Entgelt bleibt 0 */
export async function gebuchteBelegsteuer(q: Db | Tx, invoiceId: string): Promise<Kost1JeSatz> {
  const alle = await buchungen(q, sql`e.source_type = 'invoice' and e.source_id = ${invoiceId}`);
  return kost1Summe(
    ...alle.flatMap((zeilen) => zeilen.filter((z) => istSteuerkonto(z.kontenrahmen, z.account)).map((z) => jeSatz(z, { base: 0, tax: z.credit - z.debit }))),
  );
}

/**
 * Was Skonto und Forderungsausfall gemindert haben, zu 19 % und 7 %. Die Erlösschmälerung trägt keine KOST1; ihr Entgelt folgt
 * der Steuer derselben Buchung, wie im Bericht je Betrieb. `writeOffs`: Bedingung an die Zeilen von write_offs.
 */
export async function gebuchteAusbuchungen(q: Db | Tx, writeOffs: SQL): Promise<Kost1JeSatz> {
  const alle = await buchungen(
    q,
    sql`e.source_type = 'ausbuchung' and l.tax_code in ('USt19', 'USt7')
      and e.source_id in (select id from write_offs where kind <> 'kursdifferenz' and ${writeOffs})`,
  );
  return kost1Summe(
    ...alle.flatMap((zeilen) => {
      const { kontenrahmen } = zeilen[0]!;
      return bemessungNachSteuerteilen(kontenrahmen, zeilen).map((z) => {
        const betrag = z.debit - z.credit;
        return jeSatz(z, istSteuerkonto(kontenrahmen, z.account) ? { base: 0, tax: betrag } : { base: betrag, tax: 0 });
      });
    }),
  );
}
