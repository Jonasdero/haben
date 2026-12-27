import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { kost1Korrektur, type Fall } from "./test-kost1-korrektur.ts";
import { actor, umgebung } from "./test-korrektur-ausbuchung.ts";
import { frei, korrektur, SKR03_IST, SKR03_SOLL, SKR04_IST, SKR04_SOLL, STORNO, stornoNachKorrektur, zahlung } from "./test-storno-nach-korrektur.ts";

/*
 * Kz 43 und 48 je Betrieb im Monat einer Schlussrechnung (#4287): Sie zählt mit ihrer ganzen Leistung bei den Betrieben ihrer
 * Positionen, auch mit dem Teil, den eine abgezogene Anzahlung schon bezahlt hat. Erwartete Werte von Hand aus den Positionen.
 */
describe.skipIf(!testDatabaseUrl)("Kz 43 und 48 je Betrieb: Schlussrechnung über 200,00 € „PV“ und 100,00 € „LEHRE“ (Postgres)", { timeout: 60_000 }, () => {
  const { pruefe } = stornoNachKorrektur(umgebung());

  it.each([
    { fall: SKR03_IST, anzahlung: 30_000, kennzahl: "kz48" },
    { fall: SKR03_SOLL, anzahlung: 30_000, kennzahl: "kz43" },
    { fall: SKR04_IST, anzahlung: 30_000, kennzahl: "kz43" },
    { fall: SKR04_SOLL, anzahlung: 30_000, kennzahl: "kz48" },
    { fall: SKR03_IST, anzahlung: 20_000, kennzahl: "kz48" },
    { fall: SKR04_SOLL, anzahlung: 20_000, kennzahl: "kz48" },
  ] as const)(
    "$fall.kontenrahmen $fall.versteuerung: nach einer Anzahlung über $anzahlung Cent zählt sie in $kennzahl wie ihre Positionen",
    ({ fall, anzahlung, kennzahl }) => pruefe(fall, [], { PV: [20_000, 0, 0, 0], LEHRE: [10_000, 0, 0, 0] }, { anzahlung, kennzahl }),
  );

  // Die Teilleistung zählt schon im August, für September bleibt nichts
  it.each([SKR03_IST, SKR04_SOLL])("$kontenrahmen $versteuerung: Eine Teilleistung über alles bleibt in ihrem Monat", (fall) =>
    pruefe(fall, [], { PV: [0, 0, 0, 0], LEHRE: [0, 0, 0, 0] }, { anzahlung: 30_000, teilleistung: true }),
  );

  it.each([SKR03_IST, SKR04_SOLL])("$kontenrahmen $versteuerung: Die Korrektur der „LEHRE“ mindert mit der Erstattung, dort", (fall) =>
    pruefe(
      fall,
      [zahlung("2026-09-05", "Rechnung", 10_000), korrektur("2026-09-10", frei(-5_000, "LEHRE")), zahlung("2026-11-10", "Korrektur 1", -5_000)],
      { PV: [20_000, 0, 0, 0], LEHRE: [10_000, 0, -5_000, 0] },
      { anzahlung: 20_000 },
    ),
  );

  it.each([
    { fall: SKR03_IST, anzahlung: 30_000 },
    { fall: SKR04_SOLL, anzahlung: 30_000 },
    { fall: SKR04_IST, anzahlung: 20_000 },
    { fall: SKR03_SOLL, anzahlung: 20_000 },
  ])("$fall.kontenrahmen $fall.versteuerung: Storno, Anzahlung über $anzahlung Cent erstattet: Bei keinem Betrieb bleibt etwas stehen", ({ fall, anzahlung }) =>
    pruefe(
      fall,
      [STORNO, { stornoDerAnzahlung: "2026-10-12" }, zahlung("2026-11-10", "Storno der Anzahlung", -anzahlung)],
      anzahlung === 30_000
        ? { PV: [20_000, 0, -20_000, 0], LEHRE: [10_000, 0, -10_000, 0] }
        : { PV: [20_000, -6_667, -13_333, 0], LEHRE: [10_000, -3_333, -6_667, 0] },
      { anzahlung },
    ),
  );
});

describe.skipIf(!testDatabaseUrl)("Kz 48 je Betrieb: mehrere Anzahlungen, Teilleistung und Fremdwährung (Postgres)", { timeout: 60_000 }, () => {
  const u = umgebung();
  const { firma, beleg, zahle } = kost1Korrektur(u);
  const STEUERFREI = { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" } as const;

  async function kz48(month: number) {
    const { betriebeUmsatzsteuer } = await import("./betriebe-umsatzsteuer.ts");
    const { computeVatFigures } = await import("../umsatzsteuer/index.ts");
    const gruppen = (await betriebeUmsatzsteuer({ year: 2026, month }))!.gruppen.map(({ name, kennzahlen }) => [name, kennzahlen.kz48]);
    return { ...Object.fromEntries(gruppen), Voranmeldung: (await computeVatFigures({ year: 2026, month })).kz48 };
  }

  async function mitAnzahlungen(fall: Fall, betraege: number[], positionen: [number, number], waehrung = {}) {
    await firma(fall);
    const angaben = { ...STEUERFREI, ...waehrung };
    const deducts: string[] = [];
    for (const betrag of betraege)
      deducts.push(await beleg([frei(betrag)], "2026-08-20", undefined, { ...angaben, variant: "abschlag", advanceType: "anzahlung", serviceFrom: null }));
    if (!("currency" in waehrung)) for (const [i, id] of deducts.entries()) await zahle(id, betraege[i]!, "2026-08-25");
    await beleg([frei(positionen[0], "PV"), frei(positionen[1], "LEHRE")], "2026-09-01", undefined, { ...angaben, variant: "schluss", deducts });
    return kz48(9);
  }

  // Zusammen abgezogen: Jede Anzahlung für sich geteilt, wichen die Betriebe um einen Cent von ihren Positionen ab
  it.each([SKR03_IST, SKR04_SOLL])("$kontenrahmen $versteuerung: zwei Anzahlungen mit krummen Beträgen", async (fall) => {
    expect(await mitAnzahlungen(fall, [5_001, 5_001], [10_001, 10_000])).toEqual({ PV: 10_001, LEHRE: 10_000, "Ohne KOST1": 0, Voranmeldung: 20_001 });
  });

  /** Schlussrechnung über „PV“ 200,00 € und „LEHRE“ 100,00 €, davon ab eine Teilleistung der „LEHRE“ und eine Anzahlung, beide im August bezahlt */
  async function nebenTeilleistung(fall: Fall, teilleistung: number, anzahlung: number) {
    await firma(fall);
    const abschlag = { ...STEUERFREI, variant: "abschlag" } as const;
    const teil = await beleg([frei(teilleistung, "LEHRE")], "2026-08-20", undefined, {
      ...abschlag,
      advanceType: "teilleistung",
      serviceFrom: "2026-08-20",
    });
    const vorab = await beleg([frei(anzahlung)], "2026-08-20", undefined, { ...abschlag, advanceType: "anzahlung", serviceFrom: null });
    await zahle(teil, teilleistung, "2026-08-25");
    await zahle(vorab, anzahlung, "2026-08-25");
    const angaben = { ...STEUERFREI, variant: "schluss" as const, deducts: [teil, vorab] };
    return { vorab, schluss: await beleg([frei(20_000, "PV"), frei(10_000, "LEHRE")], "2026-09-01", undefined, angaben) };
  }

  // Von „LEHRE“ zählen 100,00 € schon im August, die Anzahlung über 200,00 € gehört darum ganz zu „PV“
  it.each([SKR03_IST, SKR04_SOLL])("$kontenrahmen $versteuerung: neben einer Teilleistung der „LEHRE“ zählt die Anzahlung bei „PV“", async (fall) => {
    await nebenTeilleistung(fall, 10_000, 20_000);
    expect(await kz48(8)).toEqual({ PV: 0, LEHRE: 10_000, "Ohne KOST1": 0, Voranmeldung: 10_000 });
    expect(await kz48(9)).toEqual({ PV: 20_000, LEHRE: 0, "Ohne KOST1": 0, Voranmeldung: 20_000 });
  });

  // Für September bleiben 200,00 € und 50,00 €, davon sind 80,00 € und 20,00 € die Anzahlung. Das Storno nimmt sie so zurück, wie die
  // Schlussrechnung sie gezählt hat, nicht im Verhältnis 200 zu 100
  it.each([SKR03_IST, SKR03_SOLL, SKR04_IST, SKR04_SOLL])("$kontenrahmen $versteuerung: Storno nach Teilleistung und Anzahlung", async (fall) => {
    const { vorab, schluss } = await nebenTeilleistung(fall, 5_000, 10_000);
    await zahle(schluss, 15_000, "2026-09-05");
    const storno = await u.invoices.cancelInvoice(actor, schluss, "2026-10-10");
    const stornoDerAnzahlung = await u.invoices.cancelInvoice(actor, vorab, "2026-10-12");
    await zahle(stornoDerAnzahlung.id, -10_000, "2026-11-10");
    await zahle(storno.id, -15_000, "2026-12-10");
    expect(await kz48(9)).toEqual({ PV: 20_000, LEHRE: 5_000, "Ohne KOST1": 0, Voranmeldung: 25_000 });
    expect(await kz48(10)).toEqual({ PV: 0, LEHRE: 0, "Ohne KOST1": 0, Voranmeldung: 0 });
    expect(await kz48(11)).toEqual({ PV: -8_000, LEHRE: -2_000, "Ohne KOST1": 0, Voranmeldung: -10_000 });
    expect(await kz48(12)).toEqual({ PV: -12_000, LEHRE: -3_000, "Ohne KOST1": 0, Voranmeldung: -15_000 });
  });

  // 300,00 USD zum Kurs 1,5 sind 200,00 €
  it.each([SKR03_IST, SKR04_SOLL])("$kontenrahmen $versteuerung: Anzahlung und Schlussrechnung in US-Dollar", async (fall) => {
    const usd = { currency: "USD", exchangeRate: "1.5" };
    expect(await mitAnzahlungen(fall, [30_000], [20_000, 10_000], usd)).toEqual({ PV: 13_333, LEHRE: 6_667, "Ohne KOST1": 0, Voranmeldung: 20_000 });
  });
});
