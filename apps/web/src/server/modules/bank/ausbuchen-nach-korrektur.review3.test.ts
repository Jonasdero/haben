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
 * TDD-Review Runde 3 zu #2360 (#2136): offener Teil einer Korrektur als Ergänzung (rest-nach-korrekturen.ts), wenn die Korrektur teils
 * erstattet und teils verrechnet ist. Erwartet je Satz: Entgelt nach der Korrektur minus Erhaltenes (Zahlungen auf die
 * Rechnung abzüglich Erstattungen auf die Korrektur, mit ihren gespeicherten Anteilen) ist genau die Ausbuchung.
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

describe.skipIf(!testDatabaseUrl)("Review #2360 Runde 3: Korrektur teils erstattet, teils verrechnet (Postgres)", () => {
  const u = umgebung();

  const faelle = [
    // [Erstattung, Verrechnung, erst verrechnen]
    [113, 113, false],
    [113, 113, true],
    [339, 565, false],
    [565, 113, true],
    [1, 113, false],
  ] as const;

  for (const versteuerung of ["soll", "ist"] as const) {
    it.each(faelle)(
      `${versteuerung}: Korrektur zu zwei Sätzen, %i ct erstattet, %i ct verrechnet (erst verrechnen: %s): Ausbuchung je Satz genau Entgelt minus Erhaltenes`,
      async (erstattet, verrechnet, erstVerrechnen) => {
        await firma(u, { kontenrahmen: "SKR03", versteuerung });
        const r = await rechnung(u, [
          { netto: 10_000, satz: 1900 },
          { netto: 10_000, satz: 700 },
        ]);
        // Erst 100,00 € gezahlt, damit die Erstattung nicht über das Erhaltene hinausgeht (Notiz aus Runde 2)
        await u.bank.allocate(actor, { kind: "invoice", transactionId: await umsatz(u, 10_000, "2026-09-05"), invoiceId: r.id, amount: 10_000 });
        const k = await korrektur(
          u,
          r.id,
          [
            { netto: -1_000, satz: 1900 },
            { netto: -1_000, satz: 700 },
          ],
          { datum: "2026-09-10" },
        );
        const verrechnen = () =>
          u.invoices.settleInvoices(actor, { invoiceId: r.id, counterInvoiceId: k.id, amount: verrechnet, date: "2026-09-15", note: "Teil" });
        const erstatten = async () =>
          u.bank.allocate(actor, { kind: "invoice", transactionId: await umsatz(u, -erstattet, "2026-09-12"), invoiceId: k.id, amount: -erstattet });
        if (erstVerrechnen) {
          await verrechnen();
          await erstatten();
        } else {
          await erstatten();
          await verrechnen();
        }
        const rest = 22_600 - 10_000 - verrechnet - (2_260 - erstattet - verrechnet);
        expect((await u.bank.ausbuchbarerRest(r.id)).rest).toBe(rest);
        await u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: r.id, date: "2026-10-15" });
        const { amount, shares } = await gebuchteAnteile(u, r.id);
        expect(amount).toBe(rest);
        const s = await stand(u, r.id);
        const e = await erhalten(u, [r.id, k.id]);
        for (const rate of [1900, 700]) {
          const st = s.get(rate)!;
          const er = e.get(rate) ?? { base: 0, tax: 0 };
          expect(shares.get(rate), `Satz ${rate}`).toEqual({ base: st.base - er.base, tax: st.tax - er.tax });
        }
        await pruefeInvarianten(u, r.id);
      },
      60_000,
    );
  }
});
