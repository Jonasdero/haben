import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { FAELLE, kost1Korrektur, LEHRE, minus, OHNE, type Position, PV } from "./test-kost1-korrektur.ts";
import { actor, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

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

  /*
   * Erst das Skonto, dann die Korrektur (#4280). 139,00 € Skonto sind 10 % der Rechnung, zu 0 % also 10,00 € bei „LEHRE“ und
   * 10,00 € ohne Kostenstelle. Die Korrektur ändert daran nichts, sie mindert nur ihre eigene Position.
   */
  const SKONTO = 13_900;
  const MIT_LEISTUNG = FAELLE.filter(({ leistung }) => leistung);
  const skonto = (invoiceId: string) => u.bank.writeOff(actor, { kind: "skonto", invoiceId, amount: SKONTO, date: "2026-09-05" });

  async function bezahltMitSkonto() {
    const id = await beleg([PV, LEHRE_0, OHNE_0], "2026-09-01");
    await zahle(id, 125_100, "2026-09-05");
    await skonto(id);
    return id;
  }

  it.each(
    FAELLE.flatMap((fall) => [
      { ...fall, position: OHNE_0, gruppe: "Ohne KOST1" },
      { ...fall, position: LEHRE_0, gruppe: "LEHRE" },
    ]),
  )(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Skonto, dann mindert eine erstattete Korrektur nur „$gruppe“",
    async ({ position, gruppe, ...fall }) => {
      await firma(fall);
      const id = await bezahltMitSkonto();
      await zahle(await beleg([{ ...position, netto: -5_000 }], "2026-09-10", id), -5_000, "2026-10-06");
      expect(await jeBetrieb("kz87", [9])).toEqual({ LEHRE: 9_000, "Ohne KOST1": 9_000, Voranmeldung: 18_000 });
      expect(await jeBetrieb("kz87", [10])).toEqual({ [gruppe]: -5_000, Voranmeldung: -5_000 });
    },
    60_000,
  );

  it.each(MIT_LEISTUNG)(
    "$kontenrahmen/$versteuerung: Skonto, dann eine verrechnete Korrektur und die Zahlung",
    async (fall) => {
      await firma(fall);
      const id = await beleg([PV, LEHRE_0, OHNE_0], "2026-09-01");
      await skonto(id);
      await verrechne(id, await beleg([{ ...OHNE_0, netto: -5_000 }], "2026-09-10", id), 5_000);
      await zahle(id, 120_100, "2026-10-06");
      expect(await jeBetrieb("kz87")).toEqual({ LEHRE: 9_000, "Ohne KOST1": 4_000, Voranmeldung: 13_000 });
    },
    60_000,
  );

  it.each(MIT_LEISTUNG)(
    "$kontenrahmen/$versteuerung: Das Skonto von vor der Korrektur ist aufgehoben und nachgezahlt",
    async (fall) => {
      await firma(fall);
      const id = await bezahltMitSkonto();
      await zahle(await beleg([{ ...OHNE_0, netto: -5_000 }], "2026-09-10", id), -5_000, "2026-10-06");
      const [ausbuchung] = await u.bank.listWriteOffs({ invoiceId: id });
      await u.bank.reverseWriteOff(actor, ausbuchung!.id, "2026-11-02");
      await zahle(id, SKONTO, "2026-11-03");
      expect(await jeBetrieb("kz87", [11])).toEqual({ LEHRE: 1_000, "Ohne KOST1": 1_000, Voranmeldung: 2_000 });
    },
    60_000,
  );

  it.each(MIT_LEISTUNG)(
    "$kontenrahmen/$versteuerung: Zahlung, Forderungsausfall und Korrektur vor der Leistung",
    async (fall) => {
      await firma({ ...fall, leistung: "2026-11-02" });
      const id = await beleg([PV, LEHRE_0, OHNE_0], "2026-09-01");
      await zahle(id, 125_100, "2026-09-05");
      await u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: id, amount: SKONTO, date: "2026-09-05" });
      await zahle(await beleg([{ ...OHNE_0, netto: -5_000 }], "2026-09-10", id), -5_000, "2026-10-06");
      expect(await jeBetrieb("kz87", [10])).toEqual({ "Ohne KOST1": -5_000, Voranmeldung: -5_000 });
      expect(await jeBetrieb("kz87")).toEqual({ LEHRE: 9_000, "Ohne KOST1": 4_000, Voranmeldung: 13_000 });
    },
    60_000,
  );

  // Nach der Korrektur sind von 1.290,00 € noch 100,00 € zu 0 %, alle ohne Kostenstelle: Von zusammen 278,00 € Skonto treffen sie 21,55 €.
  // Das zweite nimmt „LEHRE“ die 10,00 € wieder ab, die das erste dort gemindert hat
  it.each(MIT_LEISTUNG)(
    "$kontenrahmen/$versteuerung: Skonto, „LEHRE“ zurückgenommen und erstattet, dann Zahlung und noch ein Skonto in einem Schritt",
    async (fall) => {
      await firma(fall);
      const id = await beleg([PV, LEHRE_0, OHNE_0], "2026-09-01");
      await skonto(id);
      await zahle(await beleg([minus(LEHRE_0)], "2026-09-10", id), -10_000, "2026-09-20");
      const transactionId = await umsatz(u, 111_200, "2026-10-06");
      await u.bank.allocateWithRest(actor, { transactionId, offen: 111_200, target: { kind: "invoice", invoiceId: id }, rest: "skonto" });
      expect(await jeBetrieb("kz87")).toEqual({ "Ohne KOST1": 7_845, Voranmeldung: 7_845 });
    },
    60_000,
  );

  // Bei Ist räumt ein einzeln gebuchtes Skonto über den ganzen Rest je Kostenstelle auf (ausbuchungKost1, ganzerRest), auch zu 0 %
  const IST = MIT_LEISTUNG.filter(({ versteuerung }) => versteuerung === "ist");
  async function erstattetDannBezahltMitSkonto() {
    const id = await beleg([PV, LEHRE_0, OHNE_0], "2026-09-01");
    await zahle(await beleg([{ ...OHNE_0, netto: -5_000 }], "2026-09-02", id), -5_000, "2026-09-03");
    const zahlung = await zahle(id, 125_100, "2026-09-05");
    await skonto(id);
    expect(await jeBetrieb("kz87", [9])).toEqual({ LEHRE: 9_000, "Ohne KOST1": 4_000, Voranmeldung: 13_000 });
    return { id, zahlung };
  }

  it.each(IST)(
    "$kontenrahmen/$versteuerung: erstattete Korrektur, Zahlung, Skonto, dann kommt die Zahlung zurück",
    async (fall) => {
      await firma(fall);
      const { zahlung } = await erstattetDannBezahltMitSkonto();
      const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${zahlung} and reverses_id is null`;
      await u.bank.reverseAllocation(actor, zuordnung!.id, "2026-10-06");
      expect(await jeBetrieb("kz87", [10])).toEqual({ LEHRE: -9_000, "Ohne KOST1": -9_000, Voranmeldung: -18_000 });
    },
    60_000,
  );

  it.each(IST)(
    "$kontenrahmen/$versteuerung: erstattete Korrektur, Zahlung, Skonto, dann mindert eine zweite nur „LEHRE“",
    async (fall) => {
      await firma(fall);
      const { id } = await erstattetDannBezahltMitSkonto();
      await zahle(await beleg([{ ...LEHRE_0, netto: -5_000 }], "2026-09-10", id), -5_000, "2026-10-06");
      expect(await jeBetrieb("kz87", [10])).toEqual({ LEHRE: -5_000, Voranmeldung: -5_000 });
      // Was das Skonto geräumt hat, bleibt: Die Umbuchung danach zählt dafür nicht
      await zahle(await beleg([{ ...PV, netto: -10_000 }], "2026-10-10", id), -11_900, "2026-11-06");
      expect(await jeBetrieb("kz87", [11])).toEqual({});
    },
    60_000,
  );

  // Zahlung und Skonto eines Schritts haben denselben Zeitpunkt; das Skonto räumt, was nach der Umbuchung der Zahlung offen ist
  it.each(IST.flatMap((fall) => (["Bank", "Kasse"] as const).map((weg) => ({ ...fall, weg }))))(
    "$kontenrahmen/$versteuerung: letzte Zahlung mit Skonto ($weg), dann mindert eine Korrektur nur „PV“ zu 19 %",
    async ({ weg, ...fall }) => {
      await firma(fall);
      const id = await beleg([PV, LEHRE_0, OHNE_0], "2026-09-01");
      await skonto(id);
      await verrechne(id, await beleg([{ ...OHNE_0, netto: -5_000 }], "2026-09-10", id), 5_000);
      if (weg === "Kasse")
        await u.bank.createCashInvoiceEntry(actor, { invoiceId: id, date: "2026-09-20", amount: 107_200, skonto: true, restBetrag: 12_900 }, "2026-12-31");
      else {
        const transactionId = await umsatz(u, 107_200, "2026-09-20");
        await u.bank.allocateWithRest(actor, { transactionId, offen: 107_200, target: { kind: "invoice", invoiceId: id }, rest: "skonto" });
      }
      await zahle(await beleg([{ ...PV, netto: -10_000 }], "2026-10-01", id), -11_900, "2026-10-06");
      expect(await jeBetrieb("kz87", [10])).toEqual({});
    },
    60_000,
  );

  // Die Korrektur nimmt „LEHRE“ die 100,00 €, erstattet sind nur 75,00 €: 25,00 € bleiben dort
  it.each(MIT_LEISTUNG)(
    "$kontenrahmen/$versteuerung: Eine Ausbuchung auf der Korrektur bleibt bei deren Kostenstelle",
    async (fall) => {
      await firma(fall);
      const id = await beleg([PV, LEHRE_0, OHNE_0], "2026-09-01");
      const korrektur = await beleg([minus(LEHRE_0)], "2026-09-10", id);
      await u.bank.writeOff(actor, { kind: "skonto", invoiceId: korrektur, amount: -2_500, date: "2026-09-12" });
      await zahle(korrektur, -7_500, "2026-09-15");
      await zahle(id, 139_000, "2026-10-06");
      expect(await jeBetrieb("kz87")).toEqual({ LEHRE: 2_500, "Ohne KOST1": 10_000, Voranmeldung: 12_500 });
    },
    60_000,
  );
});
