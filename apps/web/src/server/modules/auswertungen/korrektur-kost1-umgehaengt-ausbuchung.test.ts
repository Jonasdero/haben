import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";
import { FAELLE, kost1Korrektur, LEHRE, minus, NACHGETRAGEN, OHNE, PV, SIEBEN, type Position } from "./test-kost1-korrektur.ts";

/*
 * Umgehängter Umsatz (#3907) und Ausbuchung (#4180) zusammen: Die Ausbuchung steht mit ihrer Umsatzsteuer schon bei „LEHRE“, die
 * Zahlung daneben zieht darum auch deren Teil mit um. Rechnung über 1.000,00 € „PV“ und 100,00 € ohne KOST1 zu 19 %, 100,00 € „PV“ zu
 * 7 % (1.416,00 €); die Korrektur gibt den 100,00 € die KOST1 „LEHRE“ und mindert die 7 % um 50,00 € (−53,50 €).
 */
describe.skipIf(!testDatabaseUrl)("Umgehängte Kostenstelle und Ausbuchung (Postgres)", { timeout: 60_000 }, () => {
  const u = umgebung();
  const { firma, rechnung, korrektur, verrechne, zahle, kennzahlen, euer } = kost1Korrektur(u);
  const bucheAus = (invoiceId: string, amount: number) => u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId, amount, date: "2026-10-05" });

  // Nach der Korrektur bleiben 1.362,50 €, davon fallen 396,00 € aus. „LEHRE“ verliert ihren Anteil daran, 5,52 € Umsatzsteuer und
  // danach 29,05 € Entgelt; die Umsatzsteuer nennt die Voranmeldung ebenso
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: zum Teil verrechnet, zum Teil erstattet, Rest im selben Schritt ausgebucht",
    async (fall) => {
      await firma(fall);
      const id = await rechnung([PV, OHNE, SIEBEN]);
      const gegen = await korrektur(id, NACHGETRAGEN);
      await verrechne(id, gegen, 2_000);
      await zahle(gegen, -3_350, "2026-09-20");
      const transactionId = await umsatz(u, 100_000, "2026-10-06");
      await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: id }, rest: "forderungsausfall" });
      expect(await euer()).toEqual({ PV: [74_481, 13_726], LEHRE: [7_095, 1_348] });
      expect(await kennzahlen()).toMatchObject({ PV: [expect.any(Number), 13_726], LEHRE: [expect.any(Number), 1_348] });
    },
  );

  // Mit der Zahlung, die den Ausfall nachholt, geht auch dessen Teil wieder zurück: Von 1.362,50 € sind 500,00 € bezahlt
  it.each(FAELLE)("$kontenrahmen/$versteuerung, Leistung $leistung: Zahlung nach der Ausbuchung wieder aufgehoben", async (fall) => {
    await firma(fall);
    const id = await rechnung([PV, OHNE, SIEBEN]);
    await verrechne(id, await korrektur(id, NACHGETRAGEN), 5_350);
    await zahle(id, 30_000, "2026-10-04");
    await bucheAus(id, 30_000);
    const zahlung = await zahle(id, 20_000, "2026-10-06");
    await zahle(id, 20_000, "2026-10-07");
    const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${zahlung} and reverses_id is null`;
    await u.bank.reverseAllocation(actor, zuordnung!.id, "2026-10-08");
    expect(await euer()).toEqual({ PV: [38_533, 7_101], LEHRE: [3_669, 697] });
  });

  // Die 0 % bucht der Ausfall ohne KOST1, dort verteilt er sich nach der Rechnung. 1.000,00 € von 1.562,50 € sind 64 %
  it.each(FAELLE)("$kontenrahmen/$versteuerung, Leistung $leistung: 19 % und 0 % umgehängt", async (fall) => {
    await firma(fall);
    const frei = (kost1?: "LEHRE"): Position => ({ netto: 20_000, satz: 0, ...(kost1 ? { kost1 } : {}) });
    const id = await rechnung([PV, OHNE, frei(), SIEBEN]);
    await verrechne(id, await korrektur(id, [minus(OHNE), LEHRE, minus(frei()), frei("LEHRE"), { ...SIEBEN, netto: -5_000 }]), 5_350);
    await bucheAus(id, 56_250);
    await zahle(id, 100_000, "2026-10-06");
    expect(await euer()).toEqual({ PV: [67_200, 12_384], LEHRE: [6_400, 1_216] });
    const { euerJeBetrieb } = await import("./betriebe-euer.ts");
    const { zuordnung, je } = (await euerJeBetrieb(2026))!;
    const steuerfrei = zuordnung.betriebe.map((b) => [b.name, je.get(b.id)!.euer.einnahmen.find((z) => z.key === "einnahmenSteuerfrei")?.amount ?? 0]);
    expect(Object.fromEntries(steuerfrei)).toEqual({ PV: 0, LEHRE: 12_800 });
  });
});
