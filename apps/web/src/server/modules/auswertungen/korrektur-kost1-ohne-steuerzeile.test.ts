import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { FAELLE, kost1Korrektur, LEHRE, minus, OHNE, type Position, PV } from "./test-kost1-korrektur.ts";
import { actor, umgebung } from "./test-korrektur-ausbuchung.ts";

/*
 * Umsätze zu 0 % und steuerfreie Umsätze je Betrieb nach einer Korrektur (#4241). Sie haben keine Umsatzsteuerzeile; was ohne
 * Kostenstelle gebucht ist, bleibt im Bericht ohne Kostenstelle, auch wenn die Rechnung daneben Erlöse mit Kostenstelle hat.
 */
describe.skipIf(!testDatabaseUrl)("Umsatzsteuer je Betrieb nach einer Korrektur, Umsätze ohne Steuerzeile (Postgres, #4241)", () => {
  const u = umgebung();
  const { firma, beleg, verrechne, zahle } = kost1Korrektur(u);
  const LEHRE_0: Position = { ...LEHRE, satz: 0 };
  const OHNE_0: Position = { ...OHNE, satz: 0 };

  /** Kennzahl je Gruppe des Berichts, nur Gruppen mit einem Betrag, dazu die Summe laut Voranmeldung; das Journal trägt sie ohne Rest */
  async function jeBetrieb(kz: "kz87" | "kz48", monate = [9, 10, 11, 12]) {
    const { betriebeUmsatzsteuer } = await import("./betriebe-umsatzsteuer.ts");
    const { computeVatFigures } = await import("../umsatzsteuer/index.ts");
    const summen = new Map<string, number>([["Voranmeldung", 0]]);
    const dazu = (name: string, betrag: number) => summen.set(name, (summen.get(name) ?? 0) + betrag);
    for (const month of monate) {
      const { gruppen, rest } = (await betriebeUmsatzsteuer({ year: 2026, month }))!;
      for (const { name, kennzahlen } of gruppen) dazu(name, kennzahlen[kz]);
      expect(rest?.[kz] ?? 0).toBe(0);
      dazu("Voranmeldung", (await computeVatFigures({ year: 2026, month }))[kz]);
    }
    return Object.fromEntries([...summen].filter(([, betrag]) => betrag !== 0));
  }

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Die Korrektur mindert nur die Position ohne Kostenstelle",
    async (fall) => {
      await firma(fall);
      const id = await beleg([PV, LEHRE_0, OHNE_0], "2026-09-01");
      await zahle(await beleg([{ ...OHNE_0, netto: -5_000 }], "2026-09-10", id), -5_000, "2026-09-12");
      await zahle(id, 139_000, "2026-10-06");
      expect(await jeBetrieb("kz87")).toEqual({ LEHRE: 10_000, "Ohne KOST1": 5_000, Voranmeldung: 15_000 });
    },
    60_000,
  );

  // Die erste Zahlung hat die 50,00 € von „LEHRE“ schon gemeldet, die zweite meldet nur noch 50,00 € ohne Kostenstelle
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Teilzahlung vor der Verrechnung, die Korrektur mindert „LEHRE“",
    async (fall) => {
      await firma(fall);
      const id = await beleg([PV, LEHRE_0, OHNE_0], "2026-09-01");
      await zahle(id, 69_500, "2026-09-05");
      await verrechne(id, await beleg([{ ...LEHRE_0, netto: -5_000 }], "2026-09-10", id), 5_000);
      await zahle(id, 64_500, "2026-10-06");
      expect(await jeBetrieb("kz87")).toEqual({ LEHRE: 5_000, "Ohne KOST1": 10_000, Voranmeldung: 15_000 });
    },
    60_000,
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Erst die Korrektur berechnet bei „LEHRE“",
    async (fall) => {
      await firma(fall);
      const id = await beleg([PV, OHNE_0], "2026-09-01");
      await verrechne(id, await beleg([minus(OHNE_0), { ...LEHRE_0, netto: 4_000 }], "2026-09-10", id), 6_000);
      await zahle(id, 123_000, "2026-10-06");
      expect(await jeBetrieb("kz87")).toEqual({ LEHRE: 4_000, Voranmeldung: 4_000 });
    },
    60_000,
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: steuerfrei, erst die Korrektur berechnet bei „LEHRE“",
    async (fall) => {
      await firma(fall);
      const steuerfrei = { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" } as const;
      const id = await beleg([OHNE_0, { ...OHNE_0, netto: 6_000 }], "2026-09-01", undefined, steuerfrei);
      await verrechne(id, await beleg([minus(OHNE_0), { ...LEHRE_0, netto: 4_000 }], "2026-09-10", id, steuerfrei), 6_000);
      await zahle(id, 10_000, "2026-10-06");
      expect(await jeBetrieb("kz48")).toEqual({ LEHRE: 4_000, "Ohne KOST1": 6_000, Voranmeldung: 10_000 });
    },
    60_000,
  );

  // Die Erlösschmälerung selbst trägt nie eine Kostenstelle: Sie teilt sich weiter nach den Erlösen, die die Korrektur lässt
  it.each(FAELLE.flatMap((fall) => (["skonto", "forderungsausfall"] as const).map((kind) => ({ ...fall, kind }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung: $kind im Monat der Korrektur steht ganz bei „LEHRE“",
    async ({ kind, ...fall }) => {
      await firma(fall);
      const id = await beleg([PV, LEHRE_0, OHNE_0], "2026-09-01");
      await verrechne(id, await beleg([minus(OHNE_0)], "2026-09-10", id), 10_000);
      await zahle(id, 116_100, "2026-09-20");
      await u.bank.writeOff(actor, { kind, invoiceId: id, date: "2026-09-21" });
      expect(await jeBetrieb("kz87", [9])).toEqual({ LEHRE: 9_000, Voranmeldung: 9_000 });
    },
    60_000,
  );

  // Von Hand: bezahlt sind 90 %, also 90,00 € zu 0 %; die übrigen 10,00 € kommen im Oktober nach der Aufhebung des Ausfalls
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Der aufgehobene Forderungsausfall steht im Folgemonat wieder bei „LEHRE“",
    async (fall) => {
      await firma(fall);
      const id = await beleg([PV, LEHRE_0, OHNE_0], "2026-09-01");
      await verrechne(id, await beleg([minus(OHNE_0)], "2026-09-10", id), 10_000);
      await zahle(id, 116_100, "2026-09-20");
      await u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: id, date: "2026-09-21" });
      const [ausfall] = await u.bank.listWriteOffs({ invoiceId: id });
      await u.bank.reverseWriteOff(actor, ausfall!.id, "2026-10-02");
      await zahle(id, 12_900, "2026-10-06");
      expect(await jeBetrieb("kz87", [9])).toEqual({ LEHRE: 9_000, Voranmeldung: 9_000 });
      expect(await jeBetrieb("kz87", [10])).toEqual({ LEHRE: 1_000, Voranmeldung: 1_000 });
    },
    60_000,
  );
});
