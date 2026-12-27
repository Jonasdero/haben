import { beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { FAELLE, kost1Korrektur, LEHRE, minus, PV } from "./test-kost1-korrektur.ts";
import { actor, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

/*
 * Die Umsatzsteuer der Ausbuchung trägt nur KOST1 (#484). In der Auswertung je Kostenstelle mindert das Entgelt der Ausbuchung
 * trotzdem die KOST2 der Position, von der es abgeht (#4180).
 */
describe.skipIf(!testDatabaseUrl)("Skonto nach einer erstatteten Korrektur mindert die KOST2 der Position (Postgres, #4180)", () => {
  const u = umgebung();
  const { firma, beleg, korrektur, zahle } = kost1Korrektur(u);
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    await u.sql`insert into cost_centers (dimension, code, name, created_by) values ('kost2', 'NORD', 'Nord', 'test')`;
    for (const { code, id } of await u.sql<{ code: string; id: string }[]>`select code, id from cost_centers`) ids[code] = id;
  });

  it.each(FAELLE.flatMap((fall) => (["ein Schritt", "Ausbuchung zuerst"] as const).map((weg) => ({ ...fall, weg }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung, $weg: 1.000,00 € „PV“/„NORD“ abzüglich 20,00 € Skonto",
    async ({ weg, ...fall }) => {
      await firma(fall);
      const zeile = { description: "Leistung", quantity: 1000, unit: "Psch.", taxRate: 1900 as const };
      const id = await beleg([PV, LEHRE], "2026-09-01", undefined, {
        lines: [
          { ...zeile, unitPrice: 100_000, kost1Id: ids.PV!, kost2Id: ids.NORD! },
          { ...zeile, unitPrice: 10_000, kost1Id: ids.LEHRE!, kost2Id: null },
        ],
      });
      await zahle(await korrektur(id, [minus(LEHRE)]), -11_900, "2026-09-20");
      if (weg === "ein Schritt") {
        const transactionId = await umsatz(u, 128_520, "2026-10-06");
        await u.bank.allocateWithRest(actor, { transactionId, offen: 128_520, target: { kind: "invoice", invoiceId: id }, rest: "skonto" });
      } else {
        await u.bank.writeOff(actor, { kind: "skonto", invoiceId: id, amount: 2_380, date: "2026-10-06" });
        await zahle(id, 128_520, "2026-10-06");
      }
      const { kostenstellenBericht } = await import("./kostenstellen-bericht.ts");
      const { gruppen } = await kostenstellenBericht({ von: "2026-01-01", bis: "2026-12-31", seite: 1, modus: "euer" });
      const ertrag = gruppen.filter((g) => g.ertrag !== 0).map((g) => [g.kost1, g.kost2, g.ertrag]);
      // 1.000,00 € − 20,00 €; 190,00 € − 3,80 € Umsatzsteuer stehen ohne KOST2
      expect(ertrag).toEqual([
        ["PV", null, 18_620],
        ["PV", "NORD", 98_000],
      ]);
    },
    60_000,
  );
});
