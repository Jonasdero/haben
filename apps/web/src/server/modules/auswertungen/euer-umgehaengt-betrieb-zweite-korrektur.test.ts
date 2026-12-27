import { beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { firma, umgebung } from "./test-korrektur-ausbuchung.ts";
import { FAELLE, umgehaengtJeBetrieb } from "./test-umgehaengt-betrieb.ts";

/*
 * EÜR je Betrieb, wenn nach einer Umhängung eine zweite Korrektur den offenen Betrag senkt. Rechnung über 1.000,00 € „PV“ und
 * 500,00 € „LEHRE“ zu 19 %. Die erste Korrektur nimmt „LEHRE“ alles und setzt 400,00 € ohne KOST1 an (zählt bei „PV“), die zweite
 * mindert „PV“ um 500,00 €. Ist die erste vor der Zahlung verrechnet, steht bei „LEHRE“ nie etwas.
 */
describe.skipIf(!testDatabaseUrl)("EÜR je Betrieb nach einer Umhängung und einer zweiten Korrektur (Postgres)", { timeout: 60_000 }, () => {
  const u = umgebung();
  const { beleg, verrechne, zahle, position, entgelt, hebeZahlungAuf, bucheAus } = umgehaengtJeBetrieb(u);
  const beideJahre = async () => [await entgelt(2025), await entgelt(2026)];

  describe.each(FAELLE)("$kontenrahmen/$versteuerung $leistung", ({ kontenrahmen, versteuerung, mitLeistung }) => {
    beforeEach(() => firma(u, { kontenrahmen, versteuerung }));

    /** Die Rechnung, von der ersten Korrektur `verrechnet` Cent verrechnet; `zweite` schreibt und verrechnet die zweite */
    async function belege(verrechnet = 11_900) {
      const angaben = mitLeistung ? { serviceFrom: "2025-09-01" } : {};
      const id = await beleg([position(100_000, 1900, "PV"), position(50_000, 1900, "LEHRE")], "2025-09-01", undefined, angaben);
      const erste = await beleg([position(-50_000, 1900, "LEHRE"), position(40_000, 1900)], "2025-09-10", id, angaben);
      await verrechne(id, erste, verrechnet, "2025-09-15");
      const zweite = async (datum: string) => verrechne(id, await beleg([position(-50_000, 1900, "PV")], datum, id, angaben), 59_500, datum);
      return { id, erste, zweite };
    }

    it("Zahlung vom Dezember erst nach der zweiten Korrektur zugeordnet", async () => {
      const { id, zweite } = await belege();
      await zweite("2026-01-05");
      await zahle(id, 107_100, "2025-12-20");
      expect(await beideJahre()).toEqual([
        { PV: 90_000, LEHRE: 0 },
        { PV: 0, LEHRE: 0 },
      ]);
    });

    it("Zahlung nach der zweiten Korrektur wieder aufgehoben", async () => {
      const { id, zweite } = await belege();
      await zahle(id, 83_300, "2025-10-05");
      await zweite("2026-01-05");
      await hebeZahlungAuf(await zahle(id, 23_800, "2026-01-08"), "2026-01-10");
      expect(await beideJahre()).toEqual([
        { PV: 70_000, LEHRE: 0 },
        { PV: 0, LEHRE: 0 },
      ]);
    });

    it("zweite Verrechnung mit Datum vor der schon zugeordneten Zahlung", async () => {
      const { id, zweite } = await belege();
      await zahle(id, 83_300, "2025-12-20");
      await zweite("2025-12-15");
      expect(await beideJahre()).toEqual([
        { PV: 70_000, LEHRE: 0 },
        { PV: 0, LEHRE: 0 },
      ]);
    });

    it("Skonto vor der zweiten Korrektur, die den Rest erledigt", async () => {
      const { id, zweite } = await belege();
      await zahle(id, 83_300, "2025-10-05");
      await bucheAus(id, "skonto", 23_800, "2025-10-10");
      await zweite("2026-01-05");
      expect(await beideJahre()).toEqual([
        { PV: 70_000, LEHRE: 0 },
        { PV: 0, LEHRE: 0 },
      ]);
    });

    // Die Zahlungen danach holen nach, was Zahlung und Skonto davor nach dem früheren Rest getragen haben
    it("Zahlung und Skonto vor der zweiten Korrektur, danach noch zwei Zahlungen", async () => {
      const { id, zweite } = await belege();
      await zahle(id, 41_650, "2025-10-05");
      await bucheAus(id, "skonto", 23_800, "2025-10-10");
      await zweite("2025-11-05");
      await zahle(id, 20_825, "2025-12-05");
      await zahle(id, 20_825, "2026-01-08");
      expect(await beideJahre()).toEqual([
        { PV: 52_500, LEHRE: 0 },
        { PV: 17_500, LEHRE: 0 },
      ]);
    });

    it("Zahlung von vor der zweiten Korrektur nach einer weiteren Zahlung aufgehoben", async () => {
      const { id, zweite } = await belege();
      const erste = await zahle(id, 83_300, "2025-10-05");
      await zweite("2025-11-05");
      await zahle(id, 11_900, "2025-12-05");
      await hebeZahlungAuf(erste, "2026-01-08");
      expect(await beideJahre()).toEqual([
        { PV: 80_000, LEHRE: 0 },
        { PV: -70_000, LEHRE: 0 },
      ]);
    });

    // Die Erstattung trägt die Hälfte der ersten Korrektur, auf die Rechnung fließt dabei nichts
    it("erste Korrektur halb verrechnet, die andere Hälfte nach der zweiten Korrektur erstattet", async () => {
      const { id, erste, zweite } = await belege(5_950);
      await zahle(id, 83_300, "2025-10-05");
      await zweite("2026-01-05");
      expect(await entgelt(2026)).toEqual({ PV: 0, LEHRE: 0 });
      await zahle(erste, -5_950, "2026-01-10");
      expect(await entgelt(2026)).toEqual({ PV: 20_000, LEHRE: -25_000 });
    });
  });
});
