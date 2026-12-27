import { actor, type Umgebung } from "./test-korrektur-ausbuchung.ts";
import { neuerSatz } from "./test-neuer-satz.ts";

/*
 * Umgebung der Tests zu #3907: Rechnung über 1.000,00 € zu 19 % und 100,00 € zu 7 % netto (1.297,00 €), die Korrektur nimmt die
 * zweite Position ganz oder zum Teil zurück (−107,00 €), dazu Skonto oder Forderungsausfall.
 */

export const LEISTUNG = { serviceFrom: "2026-08-01", serviceTo: "2026-08-31" };

export function zweiSaetze(u: Umgebung) {
  const umgebung = neuerSatz(u);
  const { beleg, voranmeldung } = umgebung;

  const rechnung = (angaben?: typeof LEISTUNG, datum = "2026-09-01") =>
    beleg(
      [
        { netto: 100_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ],
      datum,
      undefined,
      angaben,
    );
  const korrektur = (id: string, datum = "2026-09-10", netto = 10_000) => beleg([{ netto: -netto, satz: 700 }], datum, id);

  const ausbuchen = (kind: "skonto" | "forderungsausfall", invoiceId: string, amount: number, date: string) =>
    u.bank.writeOff(actor, { kind, invoiceId, amount, date });

  /** Hebt die älteste Ausbuchung auf */
  async function hebeAusbuchungAuf(date: string) {
    const [row] = await u.sql<{ id: string }[]>`select id from write_offs where reverses_id is null order by created_at limit 1`;
    await u.bank.reverseWriteOff(actor, row!.id, date);
  }

  /** Entgelt und Umsatzsteuer aus den Voranmeldungen August bis Dezember, in den Zeilen der EÜR */
  async function gemeldet() {
    const monate = await Promise.all([8, 9, 10, 11, 12].map((month) => voranmeldung(month)));
    const summe = (key: "kz81" | "kz86" | "tax81" | "tax86") => monate.reduce((s, m) => s + m[key], 0);
    return { einnahmenSteuerpflichtig: summe("kz81") + summe("kz86"), vereinnahmteUst: summe("tax81") + summe("tax86") };
  }

  return { ...umgebung, rechnung, korrektur, ausbuchen, hebeAusbuchungAuf, gemeldet };
}

/** 1.154,30 € über die ganze Rechnung verteilt, auch auf die 7 %, die nach der Verrechnung nicht mehr offen sind */
export const UEBER_ALLES = [
  { rate: 1900, base: 88_997, tax: 16_910 },
  { rate: 700, base: 8_900, tax: 623 },
];

/** Speichert `anteile` an jeder Zahlung oder nur an denen zu `beleg`, als wären sie früher so aufgeteilt worden */
export const speichereAnteile = ({ sql }: Umgebung, anteile: typeof UEBER_ALLES, beleg?: string) =>
  sql.begin(async (tx) => {
    await tx`alter table allocations disable trigger user`;
    await tx`update allocations set tax_shares = ${JSON.stringify(anteile)}::text::jsonb ${beleg ? tx`where invoice_id = ${beleg}` : tx``}`;
    await tx`alter table allocations enable trigger user`;
  });
