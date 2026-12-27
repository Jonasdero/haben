import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";
import { FAELLE, kost1Korrektur, LEHRE, minus, NACHGETRAGEN, OHNE, PV, SIEBEN, type Position } from "./test-kost1-korrektur.ts";

/*
 * Umgehängter Umsatz (#3907) und mehrere Ausbuchungen (#4180): Eine Ausbuchung vor der Korrektur mindert noch nichts bei „LEHRE“, die
 * zweite holt ihren Anteil in der Voranmeldung nach. Die EÜR darf ihn nicht noch einmal abziehen. Rechnung wie in
 * korrektur-kost1-umgehaengt-ausbuchung.test.ts (1.416,00 €, nach der Korrektur 1.362,50 €).
 */
describe.skipIf(!testDatabaseUrl)("Umgehängte Kostenstelle, Ausbuchung vor und nach der Korrektur (Postgres)", { timeout: 60_000 }, () => {
  const u = umgebung();
  const { firma, rechnung, korrektur, verrechne, zahle, kennzahlen, euer } = kost1Korrektur(u);
  const bucheAus = (invoiceId: string, amount: number, date: string) => u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId, amount, date });
  const schritt = async (invoiceId: string, betrag: number) =>
    u.bank.allocateWithRest(actor, { transactionId: await umsatz(u, betrag, "2026-10-06"), target: { kind: "invoice", invoiceId }, rest: "forderungsausfall" });
  // Jeder Kontenrahmen und jede Versteuerung, mit und ohne Leistungsdatum, aber nicht jede Kombination
  const faelle = FAELLE.filter(({ kontenrahmen, versteuerung }) => (kontenrahmen === "SKR03") === (versteuerung === "ist"));
  const euerLehre = async () => (await euer()).LEHRE![1];

  // 400,00 € fallen vor der Korrektur aus, 100,00 € danach, 862,50 € sind bezahlt: „LEHRE“ bleiben von 19,00 € Umsatzsteuer
  // 862,50 / 1.362,50, also 12,03 €. Fällt alles aus, bleibt nichts
  const ablaeufe: [string, number, (id: string, gegen: string) => Promise<unknown>][] = [
    [
      "Ausfall vor der Zahlung",
      1_203,
      async (id, gegen) => {
        await verrechne(id, gegen, 5_350);
        await bucheAus(id, 10_000, "2026-10-05");
        await zahle(id, 86_250, "2026-10-06");
      },
    ],
    [
      "Ausfall vor der Verrechnung",
      1_203,
      async (id, gegen) => {
        await bucheAus(id, 10_000, "2026-09-15");
        await verrechne(id, gegen, 5_350);
        await zahle(id, 86_250, "2026-10-06");
      },
    ],
    [
      "alles fällt aus",
      0,
      async (id, gegen) => {
        await verrechne(id, gegen, 5_350);
        await bucheAus(id, 96_250, "2026-10-08");
      },
    ],
  ];
  it.each(faelle.flatMap((fall) => ablaeufe.map(([name, lehre, lauf]) => ({ ...fall, name, lehre, lauf }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung: $name",
    async ({ name: _, lehre, lauf, ...fall }) => {
      await firma(fall);
      const id = await rechnung([PV, OHNE, SIEBEN]);
      await bucheAus(id, 40_000, "2026-09-05");
      await lauf(id, await korrektur(id, NACHGETRAGEN));
      expect((await kennzahlen()).LEHRE?.[1] ?? 0).toBe(lehre);
      expect(await euerLehre()).toBe(lehre);
    },
  );

  // Bei Ist meldet nur die Zahlung: Folgt der zweite Ausfall erst nach ihr oder im selben Schritt, mindert er dort nichts mehr
  it.each(faelle)("$kontenrahmen/$versteuerung, Leistung $leistung: zweiter Ausfall nach der Zahlung oder im selben Schritt", async (fall) => {
    await firma(fall);
    for (const zusammen of [false, true]) {
      const id = await rechnung([PV, OHNE, SIEBEN]);
      await bucheAus(id, 40_000, "2026-09-05");
      await verrechne(id, await korrektur(id, NACHGETRAGEN), 5_350);
      if (zusammen) await schritt(id, 86_250);
      else {
        await zahle(id, 86_250, "2026-10-06");
        await bucheAus(id, 10_000, "2026-10-08");
      }
    }
    const lehre = (await kennzahlen()).LEHRE![1];
    expect(lehre).toBe(fall.versteuerung === "ist" ? 2 * 1_761 : 2 * 1_203);
    expect(await euerLehre()).toBe(lehre);
  });

  // Ein gemeinsamer Schritt ohne erstattete Korrektur zählt bei Ist wie vor #4180, auch wenn die Verrechnung danach aufgehoben wird
  it.each(faelle.filter((f) => f.versteuerung === "ist"))(
    "$kontenrahmen, Leistung $leistung: Schritt wie vor #4180, danach zum Teil neu verrechnet",
    async (fall) => {
      await firma(fall);
      const id = await rechnung([PV, OHNE, SIEBEN]);
      const gegen = await korrektur(id, NACHGETRAGEN);
      const verrechnung = await verrechne(id, gegen, 5_350);
      await schritt(id, 100_000);
      await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-10-10", "nur zum Teil");
      await verrechne(id, gegen, 3_000);
      await zahle(id, 2_350, "2026-10-14");
      await zahle(gegen, -2_350, "2026-10-15");
      expect(await euerLehre()).toBe(1_621);
    },
  );

  // 0 % bucht der Ausfall ohne KOST1. Dort folgt er der Rechnung und zieht darum Umgehängtes selbst mit, bei „PV“ bleibt ein Minus
  // (Grenze von #4180). Zusammen stimmt es: 966,50 / 1.562,50 von 200,00 €
  it.each(faelle.filter((f) => f.versteuerung === "ist"))(
    "$kontenrahmen, Leistung $leistung: 0 % umgehängt, zum Teil erstattet, Rest im selben Schritt",
    async (fall) => {
      await firma(fall);
      const frei = (kost1?: "LEHRE"): Position => ({ netto: 20_000, satz: 0, ...(kost1 ? { kost1 } : {}) });
      const id = await rechnung([PV, OHNE, frei(), SIEBEN]);
      const gegen = await korrektur(id, [minus(OHNE), LEHRE, minus(frei()), frei("LEHRE"), { ...SIEBEN, netto: -5_000 }]);
      await verrechne(id, gegen, 2_000);
      await zahle(gegen, -3_350, "2026-09-20");
      await schritt(id, 100_000);
      const { euerJeBetrieb } = await import("./betriebe-euer.ts");
      const { zuordnung, je } = (await euerJeBetrieb(2026))!;
      const steuerfrei = zuordnung.betriebe.map((b) => [b.name, je.get(b.id)!.euer.einnahmen.find((z) => z.key === "einnahmenSteuerfrei")?.amount ?? 0]);
      expect(Object.fromEntries(steuerfrei)).toEqual({ PV: -4_837, LEHRE: 17_208 });
    },
  );
});
