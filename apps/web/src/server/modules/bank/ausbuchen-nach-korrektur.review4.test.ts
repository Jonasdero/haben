import { describe, expect, it } from "vitest";
import {
  actor,
  firma,
  gebuchteAnteile,
  korrektur,
  pruefeInvarianten,
  rechnung,
  stand,
  umgebung,
  umsatz,
  type Umgebung,
} from "../auswertungen/test-korrektur-ausbuchung.ts";
import { testDatabaseUrl } from "../../test-db.ts";

/*
 * TDD-Review Runde 4 zu #2360 (#2136): Der offene Teil einer Korrektur (rest-nach-korrekturen.ts) liest ihre Verrechnungen.
 * Randfälle: mehrere Verrechnungen je Paar, aufgehobene Verrechnung (Gegenzeilen), zwei Korrekturen, Zahlung nach der
 * Verrechnung. Erwartet wie in Runde 3: je Satz Entgelt nach den Korrekturen minus Erhaltenes ist genau die Ausbuchung.
 */
async function erhalten(u: Umgebung, ids: string[]) {
  const rows = await u.sql<{ tax_shares: { rate: number; base: number; tax: number }[] | null }[]>`
    select tax_shares from allocations where invoice_id in ${u.sql(ids)} and tax_shares_invoice_id = invoice_id`;
  const je = new Map<number, { base: number; tax: number }>();
  for (const r of rows) {
    for (const s of r.tax_shares ?? []) {
      const b = je.get(s.rate) ?? { base: 0, tax: 0 };
      je.set(s.rate, { base: b.base + s.base, tax: b.tax + s.tax });
    }
  }
  return je;
}

const zweiSaetze = [
  { netto: -1_000, satz: 1900 },
  { netto: -1_000, satz: 700 },
] as const;

async function zahlen(u: Umgebung, invoiceId: string, betrag: number, datum: string) {
  await u.bank.allocate(actor, { kind: "invoice", transactionId: await umsatz(u, betrag, datum), invoiceId, amount: betrag });
}

async function verrechnen(u: Umgebung, invoiceId: string, counterInvoiceId: string, amount: number, date: string) {
  return u.invoices.settleInvoices(actor, { invoiceId, counterInvoiceId, amount, date, note: "Teil" });
}

async function ausbuchenUndPruefen(u: Umgebung, rId: string, kIds: string[], rest: number) {
  expect((await u.bank.ausbuchbarerRest(rId)).rest).toBe(rest);
  await u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: rId, date: "2026-10-15" });
  const { amount, shares } = await gebuchteAnteile(u, rId);
  expect(amount).toBe(rest);
  const s = await stand(u, rId);
  const e = await erhalten(u, [rId, ...kIds]);
  for (const rate of [1900, 700]) {
    const st = s.get(rate)!;
    const er = e.get(rate) ?? { base: 0, tax: 0 };
    expect(shares.get(rate), `Satz ${rate}`).toEqual({ base: st.base - er.base, tax: st.tax - er.tax });
  }
  await pruefeInvarianten(u, rId);
}

describe.skipIf(!testDatabaseUrl)("Review #2360 Runde 4: Verrechnung je Paar im offenen Teil der Korrektur (Postgres)", () => {
  const u = umgebung();

  for (const versteuerung of ["soll", "ist"] as const) {
    it(`${versteuerung}: zwei Verrechnungen je 1,13 € auf dieselbe Korrektur, 1,13 € erstattet`, async () => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const r = await rechnung(u, [
        { netto: 10_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ]);
      await zahlen(u, r.id, 10_000, "2026-09-05");
      const k = await korrektur(u, r.id, [...zweiSaetze], { datum: "2026-09-10" });
      await verrechnen(u, r.id, k.id, 113, "2026-09-11");
      await zahlen(u, k.id, -113, "2026-09-12");
      await verrechnen(u, r.id, k.id, 113, "2026-09-13");
      await ausbuchenUndPruefen(u, r.id, [k.id], 22_600 - 10_000 - 226 - (2_260 - 113 - 226));
    }, 60_000);

    it(`${versteuerung}: Verrechnungen 1,13 € und 3,39 € auf dieselbe Korrektur, 5,65 € erstattet`, async () => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const r = await rechnung(u, [
        { netto: 10_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ]);
      await zahlen(u, r.id, 10_000, "2026-09-05");
      const k = await korrektur(u, r.id, [...zweiSaetze], { datum: "2026-09-10" });
      await verrechnen(u, r.id, k.id, 113, "2026-09-11");
      await zahlen(u, k.id, -565, "2026-09-12");
      await verrechnen(u, r.id, k.id, 339, "2026-09-13");
      await ausbuchenUndPruefen(u, r.id, [k.id], 22_600 - 10_000 - 452 - (2_260 - 565 - 452));
    }, 60_000);

    it(`${versteuerung}: 1,13 € verrechnet, danach 5,65 € verrechnet und wieder aufgehoben, 1,13 € erstattet`, async () => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const r = await rechnung(u, [
        { netto: 10_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ]);
      await zahlen(u, r.id, 10_000, "2026-09-05");
      const k = await korrektur(u, r.id, [...zweiSaetze], { datum: "2026-09-10" });
      await verrechnen(u, r.id, k.id, 113, "2026-09-11");
      const v = await verrechnen(u, r.id, k.id, 565, "2026-09-12");
      await u.invoices.reverseInvoiceSettlement(actor, v.ids[0]!, "2026-09-13");
      await zahlen(u, k.id, -113, "2026-09-14");
      await ausbuchenUndPruefen(u, r.id, [k.id], 22_600 - 10_000 - 113 - (2_260 - 113 - 113));
    }, 60_000);

    it(`${versteuerung}: Verrechnung 5,65 € aufgehoben, danach 1,13 € verrechnet und 1,13 € erstattet`, async () => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const r = await rechnung(u, [
        { netto: 10_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ]);
      await zahlen(u, r.id, 10_000, "2026-09-05");
      const k = await korrektur(u, r.id, [...zweiSaetze], { datum: "2026-09-10" });
      const v = await verrechnen(u, r.id, k.id, 565, "2026-09-11");
      await u.invoices.reverseInvoiceSettlement(actor, v.ids[0]!, "2026-09-12");
      await verrechnen(u, r.id, k.id, 113, "2026-09-13");
      await zahlen(u, k.id, -113, "2026-09-14");
      await ausbuchenUndPruefen(u, r.id, [k.id], 22_600 - 10_000 - 113 - (2_260 - 113 - 113));
    }, 60_000);

    it(`${versteuerung}: Verrechnung 1,13 € ganz aufgehoben, 1,13 € erstattet`, async () => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const r = await rechnung(u, [
        { netto: 10_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ]);
      await zahlen(u, r.id, 10_000, "2026-09-05");
      const k = await korrektur(u, r.id, [...zweiSaetze], { datum: "2026-09-10" });
      const v = await verrechnen(u, r.id, k.id, 113, "2026-09-11");
      await zahlen(u, k.id, -113, "2026-09-12");
      await u.invoices.reverseInvoiceSettlement(actor, v.ids[0]!, "2026-09-13");
      await ausbuchenUndPruefen(u, r.id, [k.id], 22_600 - 10_000 - (2_260 - 113));
    }, 60_000);

    it(`${versteuerung}: zwei Korrekturen, je 1,13 € erstattet und 1,13 € verrechnet`, async () => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const r = await rechnung(u, [
        { netto: 10_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ]);
      await zahlen(u, r.id, 10_000, "2026-09-05");
      const k1 = await korrektur(u, r.id, [...zweiSaetze], { datum: "2026-09-10" });
      const k2 = await korrektur(u, r.id, [...zweiSaetze], { datum: "2026-09-10" });
      for (const k of [k1, k2]) {
        await verrechnen(u, r.id, k.id, 113, "2026-09-11");
        await zahlen(u, k.id, -113, "2026-09-12");
      }
      await ausbuchenUndPruefen(u, r.id, [k1.id, k2.id], 22_600 - 10_000 - 226 - 2 * (2_260 - 113 - 113));
    }, 60_000);

    it(`${versteuerung}: Zahlung auf die Rechnung erst nach Verrechnung und Erstattung`, async () => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const r = await rechnung(u, [
        { netto: 10_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ]);
      const k = await korrektur(u, r.id, [...zweiSaetze], { datum: "2026-09-10" });
      await verrechnen(u, r.id, k.id, 113, "2026-09-11");
      await zahlen(u, r.id, 10_001, "2026-09-12");
      await zahlen(u, k.id, -113, "2026-09-13");
      await ausbuchenUndPruefen(u, r.id, [k.id], 22_600 - 10_001 - 113 - (2_260 - 113 - 113));
    }, 60_000);
  }
});
