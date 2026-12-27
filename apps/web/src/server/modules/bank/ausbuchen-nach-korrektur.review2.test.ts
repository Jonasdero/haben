import { describe, expect, it } from "vitest";
import { actor, firma, gebuchteAnteile, korrektur, pruefeInvarianten, rechnung, umgebung, umsatz } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { testDatabaseUrl } from "../../test-db.ts";

/*
 * TDD-Review Runde 2 zu #2360 (#2136): offener Teil einer Korrektur je Satz (rest-nach-korrekturen.ts).
 */
describe.skipIf(!testDatabaseUrl)("Review #2360 Runde 2: offener Teil einer Korrektur (Postgres)", () => {
  const u = umgebung();

  it.each([["soll"], ["ist"]] as const)(
    "%s: Korrektur zu zwei Sätzen, 1,13 € verrechnet: der Forderungsausfall trifft je Satz genau den Rest nach der Korrektur",
    async (versteuerung) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      // 100,00 € zu 19 % und 100,00 € zu 7 % (226,00 €); Korrektur −10,00 € netto zu 19 % und −10,00 € netto zu 7 % (−22,60 €)
      const r = await rechnung(u, [
        { netto: 10_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ]);
      const k = await korrektur(u, r.id, [
        { netto: -1_000, satz: 1900 },
        { netto: -1_000, satz: 700 },
      ]);
      await u.invoices.settleInvoices(actor, { invoiceId: r.id, counterInvoiceId: k.id, amount: 113, date: "2026-09-15", note: "Teil" });
      // offen 224,87 €, Korrektur offen −21,47 €: Stand nach der Korrektur 203,40 €
      expect((await u.bank.ausbuchbarerRest(r.id)).rest).toBe(20_340);
      await u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: r.id, date: "2026-10-15" });
      const { amount, shares } = await gebuchteAnteile(u, r.id);
      expect(amount).toBe(20_340);
      // Rest je Satz nach der Korrektur: 90,00 € + 17,10 € zu 19 %, 90,00 € + 6,30 € zu 7 %
      expect(shares.get(1900)).toEqual({ base: 9_000, tax: 1_710 });
      expect(shares.get(700)).toEqual({ base: 9_000, tax: 630 });
      await pruefeInvarianten(u, r.id);
    },
    60_000,
  );

  it.each([
    // Bei Soll nur der Anteil am Rest nach der Korrektur: 86,50 € von 166,50 €, davon 59,50 € zu 19 % und 107,00 € zu 7 %, auch
    // für den erstatteten Teil der Korrektur (#4136)
    { versteuerung: "soll", zu19: { base: 2_598, tax: 493 }, zu7: { base: 5_195, tax: 364 } },
    // Bei Ist räumt der Ausfall des ganzen Rests „Umsatzsteuer nicht fällig“, also je Satz Entgelt minus Erhaltenes.
    // 19 %: Entgelt 59,50 €, erhalten 52,65 − 20,00 = 32,65 €, Ausfall 26,85 €; 7 %: 107,00 − 47,35 = 59,65 €
    { versteuerung: "ist", zu19: { base: 2_256, tax: 429 }, zu7: { base: 5_575, tax: 390 } },
  ] as const)(
    "$versteuerung: Teilzahlung, danach Korrektur teilweise erstattet, zwei Sätze: Anteile des Forderungsausfalls je Satz",
    async ({ versteuerung, zu19, zu7 }) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const r = await rechnung(u, [
        { netto: 10_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ]);
      // 100,00 € gezahlt (52,65 € zu 19 %, 47,35 € zu 7 %), dann Korrektur −59,50 € zu 19 %, davon 20,00 € erstattet
      await u.bank.allocate(actor, { kind: "invoice", transactionId: await umsatz(u, 10_000, "2026-09-05"), invoiceId: r.id, amount: 10_000 });
      const k = await korrektur(u, r.id, [{ netto: -5_000, satz: 1900 }], { datum: "2026-09-10" });
      await u.bank.allocate(actor, { kind: "invoice", transactionId: await umsatz(u, -2_000, "2026-09-12"), invoiceId: k.id, amount: -2_000 });
      // offen 126,00 €, Korrektur offen −39,50 €: 86,50 €
      expect((await u.bank.ausbuchbarerRest(r.id)).rest).toBe(8_650);
      await u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: r.id, date: "2026-10-15" });
      const { amount, shares } = await gebuchteAnteile(u, r.id);
      expect(amount).toBe(8_650);
      expect(shares.get(1900)).toEqual(zu19);
      expect(shares.get(700)).toEqual(zu7);
      await pruefeInvarianten(u, r.id);
    },
    60_000,
  );
});
