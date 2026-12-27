import { afterEach, describe, expect, it, vi } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { FAELLE, kost1Korrektur, LEHRE, minus, NACHGETRAGEN, OHNE, type Position, PV, SIEBEN } from "./test-kost1-korrektur.ts";
import { actor, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

// Wie in korrektur-kost1-zahlung-und-rest.test.ts: Mit `an` bucht der gemeinsame Schritt wie vor #4180
const altfall = vi.hoisted(() => ({ an: false }));
vi.mock("../bank/ausbuchung-anteile.ts", async (importOriginal) => {
  const echt = await importOriginal<typeof import("../bank/ausbuchung-anteile.ts")>();
  return {
    ...echt,
    ausfallNachErstattung: async (...args: Parameters<typeof echt.ausfallNachErstattung>) => {
      const ausfall = await echt.ausfallNachErstattung(...args);
      return altfall.an && ausfall ? { ...ausfall, kost1: undefined } : ausfall;
    },
  };
});
afterEach(() => {
  altfall.an = false;
});

/*
 * Ob ein Schritt vor #4180 gebucht ist, entscheidet nur, was bis zu ihm gebucht war (`bisDahin` in rechnungsAnteile). Sonst änderte
 * eine Buchung im nächsten Jahr die EÜR des schon erklärten Jahres.
 */
describe.skipIf(!testDatabaseUrl)("Spätere Buchungen ändern die EÜR eines früheren Schritts nicht (Postgres, #4180)", () => {
  const u = umgebung();
  const { firma, rechnung, beleg, korrektur, verrechne, zahle } = kost1Korrektur(u);

  /** Rechnung über 1.309,00 €: 1.285,20 € kommen, 23,80 € werden im selben Schritt Skonto */
  async function schritt(id: string, datum: string) {
    const transactionId = await umsatz(u, 128_520, datum);
    await u.bank.allocateWithRest(actor, { transactionId, offen: 128_520, target: { kind: "invoice", invoiceId: id }, rest: "skonto" });
  }

  async function euer(year: number) {
    const { euerJeBetrieb } = await import("./betriebe-euer.ts");
    const { zuordnung, je } = (await euerJeBetrieb(year))!;
    const zeile = (id: string, key: string) => je.get(id)!.euer.einnahmen.find((z) => z.key === key)?.amount ?? 0;
    return Object.fromEntries(zuordnung.betriebe.map(({ id, name }) => [name, [zeile(id, "einnahmenSteuerpflichtig"), zeile(id, "vereinnahmteUst")]]));
  }

  const IST = FAELLE.filter((f) => f.versteuerung === "ist");
  const ALT = { PV: [98_182, 18_655], LEHRE: [-182, -35] };

  it.each(IST)(
    "$kontenrahmen/Ist, Leistung $leistung: alter Schritt, 2027 aufgehoben und neu gebucht: 2026 bleibt",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(await korrektur(id), -11_900, "2026-09-20");
      altfall.an = true;
      await schritt(id, "2026-10-06");
      altfall.an = false;
      expect(await euer(2026)).toEqual(ALT);
      const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where invoice_id = ${id}`;
      await u.bank.reverseAllocation(actor, zuordnung!.id, "2027-01-08");
      await schritt(id, "2027-01-09");
      expect(await euer(2026)).toEqual(ALT);
      expect(await euer(2027)).toEqual({ PV: [-182, -35], LEHRE: [182, 35] });
    },
    60_000,
  );

  it.each(IST.flatMap((fall) => [false, true].map((alt) => ({ ...fall, alt }))))(
    "$kontenrahmen/Ist, Leistung $leistung, vor #4180 gebucht $alt: Eine Korrektur nach dem Schritt ändert seine EÜR nicht",
    async ({ alt, ...fall }) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(await korrektur(id, [{ ...LEHRE, netto: -4_000 }]), -4_760, "2026-09-20");
      altfall.an = alt;
      await schritt(id, "2026-10-06");
      const davor = await euer(2026);
      expect(davor).toEqual(alt ? { PV: [98_182, 18_655], LEHRE: [5_818, 1_105] } : { PV: [98_116, 18_642], LEHRE: [5_884, 1_118] });
      // Eine zweite Korrektur, noch nicht erstattet, lässt „PV“ 600,00 €: Zu 600,00 € und 60,00 € passt die alte Teilung, nicht die neue
      await beleg([{ ...PV, netto: -40_000 }], "2026-11-02", id);
      expect(await euer(2026)).toEqual(davor);
    },
    60_000,
  );

  /** `erhalten` kommen, der Rest wird im selben Schritt zum Forderungsausfall; 2027 folgt eine Korrektur, die gleich erstattet wird */
  async function erstattungImFolgejahr(id: string, erhalten: number) {
    const transactionId = await umsatz(u, erhalten, "2026-10-06");
    await u.bank.allocateWithRest(actor, { transactionId, offen: erhalten, target: { kind: "invoice", invoiceId: id }, rest: "forderungsausfall" });
    await zahle(await beleg([{ ...PV, netto: -10_000 }], "2027-01-10", id), -11_900, "2027-01-15");
  }

  // Nach der Korrektur bleiben 1.309,00 €, die Hälfte davon kommt
  it.each(IST)(
    "$kontenrahmen/Ist, Leistung $leistung: Eine Erstattung im Folgejahr ändert einen Schritt ohne erstattete Korrektur nicht",
    async (fall) => {
      await firma(fall);
      const ohne: Position = { netto: 100_000, satz: 1900 };
      const id = await rechnung([PV, LEHRE, ohne]);
      await verrechne(id, await korrektur(id, [minus(ohne)]), 119_000);
      await erstattungImFolgejahr(id, 65_450);
      expect(await euer(2026)).toEqual({ PV: [50_000, 9_500], LEHRE: [5_000, 950] });
    },
    60_000,
  );

  // Nach der Korrektur bleiben 1.362,50 €, bei „LEHRE“ von 100,00 € also 1.000,00 / 1.362,50. Zählte die Erstattung 2027 mit, wären es 0,02 € weniger
  it.each(IST)(
    "$kontenrahmen/Ist, Leistung $leistung: Eine Erstattung im Folgejahr ändert einen Schritt nach umgehängter Kostenstelle nicht",
    async (fall) => {
      await firma(fall);
      const id = await rechnung([PV, OHNE, SIEBEN]);
      await verrechne(id, await korrektur(id, NACHGETRAGEN), 5_350);
      await erstattungImFolgejahr(id, 100_000);
      expect(await euer(2026)).toEqual({ PV: [77_065, 14_202], LEHRE: [7_339, 1_394] });
    },
    60_000,
  );
});
