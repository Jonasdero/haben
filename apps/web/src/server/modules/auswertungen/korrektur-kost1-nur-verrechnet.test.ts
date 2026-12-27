import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { FAELLE, kost1Korrektur, LEHRE, minus, type Position, PV } from "./test-kost1-korrektur.ts";
import { actor, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

/*
 * Rechnung über 1.000,00 € „PV“, 100,00 € „LEHRE“ und 1.000,00 € ohne Kostenstelle. Die Korrektur nimmt die Position ohne
 * Kostenstelle zurück und wird verrechnet, danach fällt die Hälfte vom Rest aus. Diesen Schritt bucht #4180 nicht anders als davor.
 */
describe.skipIf(!testDatabaseUrl)("Korrektur ohne Kostenstelle verrechnet, danach Zahlung und Ausfall (Postgres, #4180)", () => {
  const u = umgebung();
  const { firma, rechnung, korrektur, verrechne, kennzahlen, euer } = kost1Korrektur(u);
  const ALLGEMEIN: Position = { netto: 100_000, satz: 1900 };

  // Gemessen auf `main` (620f32a5f). Die Voranmeldung nennt 500,00 € und 50,00 €; näher kommt die EÜR wegen #3956 noch nicht
  it.each(FAELLE.filter((f) => f.versteuerung === "ist"))(
    "$kontenrahmen/Ist, Leistung $leistung: Die EÜR je Betrieb eines gebuchten Schritts bleibt",
    async (fall) => {
      await firma(fall);
      const id = await rechnung([PV, LEHRE, ALLGEMEIN]);
      await verrechne(id, await korrektur(id, [minus(ALLGEMEIN)]), 119_000);
      const transactionId = await umsatz(u, 65_450, "2026-10-06");
      await u.bank.allocateWithRest(actor, { transactionId, offen: 65_450, target: { kind: "invoice", invoiceId: id }, rest: "forderungsausfall" });
      expect(await kennzahlen()).toEqual({ PV: [50_000, 9_500], LEHRE: [5_000, 950], zusammen: [55_000, 10_450] });
      expect(await euer()).toEqual({ PV: [52_381, 9_952], LEHRE: [2_619, 498] });
    },
    60_000,
  );
});
