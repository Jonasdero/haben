import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { FAELLE, type Fall, kost1Korrektur, LEHRE, minus, type Position, PV } from "./test-kost1-korrektur.ts";
import { actor, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

/*
 * Die erstattete Korrektur stellt „PV“ (1.000,00 €) von 19 % auf 7 % um, „LEHRE“ (100,00 € bzw. 10,00 €) bleibt unberührt bei 19 %.
 * Danach kommen Zahlung und Rest in einem Schritt. Zu 19 % bleibt nach der Korrektur nur „LEHRE“, und das ist weniger, als ausfällt.
 */
describe.skipIf(!testDatabaseUrl)("Korrektur auf einen neuen Satz erstattet, zum alten Satz bleibt weniger als ausfällt (Postgres, #4180)", () => {
  const u = umgebung();
  const { firma, rechnung, beleg, korrektur, zahle, kennzahlen, euer } = kost1Korrektur(u);

  async function ablauf(fall: Fall, weg: "Bank" | "Kasse", lehre: Position, rest: number, art: "skonto" | "forderungsausfall") {
    await firma(fall);
    const id = await rechnung([PV, lehre]);
    await zahle(await korrektur(id, [minus(PV), { ...PV, satz: 700 }]), -12_000, "2026-09-20");
    const { gross } = (await u.sql<{ gross: number }[]>`select gross::int from invoices where id = ${id}`)[0]!;
    const [date, amount] = ["2026-10-06", gross - rest];
    if (weg === "Kasse") return u.bank.createCashInvoiceEntry(actor, { invoiceId: id, date, amount, skonto: true, restBetrag: rest }, "2026-12-31");
    const transactionId = await umsatz(u, amount, date);
    return u.bank.allocateWithRest(actor, { transactionId, offen: amount, target: { kind: "invoice", invoiceId: id }, rest: art });
  }

  const IST = FAELLE.filter((f) => f.versteuerung === "ist");

  // Rechnung 1.309,00 €, Korrektur −120,00 €, 809,00 € bezahlt, 500,00 € fallen aus. Der Schritt bucht dann wie vor #4180 (gemessen
  // am Code davor): „LEHRE“ behält etwas von ihren 100,00 €
  it.each(IST)(
    "$kontenrahmen/Ist, Leistung $leistung: 500,00 € Forderungsausfall machen den Umsatz von „LEHRE“ nicht negativ",
    async (fall) => {
      await ablauf(fall, "Bank", LEHRE, 50_000, "forderungsausfall");
      expect(await kennzahlen()).toMatchObject({ PV: [61_803, -257], LEHRE: [6_180, 1_174] });
      expect(await euer()).toEqual({ PV: [61_803, -257], LEHRE: [6_180, 1_174] });
    },
    60_000,
  );

  // Rechnung 1.201,90 €, Korrektur −120,00 €, 2 % Skonto auf 1.081,90 € sind 21,64 €
  it.each(IST.flatMap((fall) => (["Bank", "Kasse"] as const).map((weg) => ({ ...fall, weg }))))(
    "$kontenrahmen/Ist, Leistung $leistung, $weg: 2 % Skonto machen den Umsatz von „LEHRE“ (10,00 €) nicht negativ",
    async ({ weg, ...fall }) => {
      await ablauf(fall, weg, { ...LEHRE, netto: 1_000 }, 2_164, "skonto");
      expect(await kennzahlen()).toMatchObject({ PV: [98_200, 6_657], LEHRE: [982, 187] });
      expect(await euer()).toEqual({ PV: [98_200, 6_657], LEHRE: [982, 187] });
    },
    60_000,
  );

  // Die erste Korrektur mindert „PV“ um 50,00 €, die zweite stellt die übrigen 950,00 € auf 7 % um. Gemessen am Code vor #4180
  it.each(IST)(
    "$kontenrahmen/Ist, Leistung $leistung: Auch nach zwei erstatteten Korrekturen wird „LEHRE“ nicht negativ",
    async (fall) => {
      await firma(fall);
      const id = await rechnung([PV, LEHRE]);
      await zahle(await korrektur(id, [{ ...PV, netto: -5_000 }]), -5_950, "2026-09-20");
      const umgestellt: Position[] = [
        { ...PV, netto: -95_000 },
        { ...PV, netto: 95_000, satz: 700 },
      ];
      await zahle(await beleg(umgestellt, "2026-09-11", id), -11_400, "2026-09-21");
      const transactionId = await umsatz(u, 80_900, "2026-10-06");
      await u.bank.allocateWithRest(actor, { transactionId, offen: 80_900, target: { kind: "invoice", invoiceId: id }, rest: "forderungsausfall" });
      expect(await kennzahlen()).toMatchObject({ PV: [56_803, -607], LEHRE: [6_180, 1_174] });
      expect(await euer()).toEqual({ PV: [56_803, -607], LEHRE: [6_180, 1_174] });
    },
    60_000,
  );

  // 83,30 € passen für sich in die 119,00 € zu 19 %, mit den 59,50 € Skonto von vor der Korrektur zusammen nicht. Ebenso gemessen
  it.each(IST)(
    "$kontenrahmen/Ist, Leistung $leistung: Ein früheres Skonto zählt mit",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await u.bank.writeOff(actor, { kind: "skonto", invoiceId: id, amount: 5_950, date: "2026-09-03" });
      await zahle(await korrektur(id, [minus(PV), { ...PV, satz: 700 }]), -12_000, "2026-09-20");
      const transactionId = await umsatz(u, 116_620, "2026-10-06");
      await u.bank.allocateWithRest(actor, { transactionId, offen: 116_620, target: { kind: "invoice", invoiceId: id }, rest: "skonto" });
      expect(await kennzahlen()).toMatchObject({ PV: [89_089, 4_927], LEHRE: [8_911, 1_693] });
    },
    60_000,
  );
});
