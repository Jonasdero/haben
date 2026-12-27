import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { FAELLE, kost1Korrektur, LEHRE, minus, OHNE, type Position } from "./test-kost1-korrektur.ts";
import { umgebung } from "./test-korrektur-ausbuchung.ts";

/*
 * Rechnung über 1.000,00 € „LEHRE“ und 1.000,00 € ohne Kostenstelle zu 19 % (2.380,00 €). Die Korrektur mindert nur die Position ohne
 * Kostenstelle, um 500,00 € (−595,00 €). Ohne Kostenstelle zählt Umsatz beim ersten Betrieb, „PV“.
 */
const lehre: Position = { ...LEHRE, netto: 100_000 };
const ohne: Position = { ...OHNE, netto: 100_000 };
const gemindert: Position = { ...ohne, netto: -50_000 };
const zuSieben = (p: Position): Position => ({ ...p, satz: 700 });

/** Je zweimal SKR03 und SKR04, Ist und Soll, mit und ohne Leistungsdatum; alle acht Fälle nur im ersten Test */
const AUSWAHL = FAELLE.filter((f) => ((f.kontenrahmen === "SKR03") === (f.versteuerung === "ist")) === (f.leistung === null));

describe.skipIf(!testDatabaseUrl)("EÜR je Betrieb, wenn eine verrechnete Korrektur keine Kostenstelle trägt (Postgres)", { timeout: 60_000 }, () => {
  const u = umgebung();
  const { firma, rechnung, korrektur, verrechne, zahle, kennzahlen, euer } = kost1Korrektur(u);

  it.each(FAELLE)("$kontenrahmen/$versteuerung, Leistung $leistung: verrechnet, Rest bezahlt", async (fall) => {
    await firma(fall);
    const id = await rechnung([lehre, ohne]);
    await verrechne(id, await korrektur(id, [gemindert]), 59_500);
    await zahle(id, 178_500, "2026-10-06");
    expect(await euer()).toEqual({ PV: [50_000, 9_500], LEHRE: [100_000, 19_000] });
    expect(await kennzahlen()).toEqual({ PV: [0, 0], LEHRE: [100_000, 19_000], zusammen: [150_000, 28_500] });
  });

  const ABLAEUFE: { ablauf: string; buche: (id: string, gegen: string) => Promise<unknown> }[] = [
    {
      ablauf: "Teilzahlung, verrechnet, Rest bezahlt",
      buche: async (id, gegen) => {
        await zahle(id, 100_000, "2026-09-12");
        await verrechne(id, gegen, 59_500);
        await zahle(id, 78_500, "2026-10-06");
      },
    },
    {
      ablauf: "zum Teil verrechnet, zum Teil erstattet",
      buche: async (id, gegen) => {
        await verrechne(id, gegen, 23_800);
        await zahle(id, 214_200, "2026-10-06");
        await zahle(gegen, -35_700, "2026-10-07");
      },
    },
    {
      ablauf: "voll bezahlt und erstattet",
      buche: async (id, gegen) => {
        await zahle(id, 238_000, "2026-09-12");
        await zahle(gegen, -59_500, "2026-10-06");
      },
    },
  ];

  it.each(AUSWAHL.flatMap((fall) => ABLAEUFE.map((ablauf) => ({ ...fall, ...ablauf }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung: $ablauf",
    async ({ buche, ...fall }) => {
      await firma(fall);
      const id = await rechnung([lehre, ohne]);
      await buche(id, await korrektur(id, [gemindert]));
      expect(await euer()).toEqual({ PV: [50_000, 9_500], LEHRE: [100_000, 19_000] });
    },
  );

  it.each(AUSWAHL)("$kontenrahmen/$versteuerung, Leistung $leistung: Position ohne Kostenstelle ganz zurückgenommen", async (fall) => {
    await firma(fall);
    const id = await rechnung([lehre, ohne]);
    await verrechne(id, await korrektur(id, [minus(ohne)]), 119_000);
    await zahle(id, 119_000, "2026-10-06");
    expect(await euer()).toEqual({ PV: [0, 0], LEHRE: [100_000, 19_000] });
  });

  // Die Zahlung verteilt sich noch auf die ganze Rechnung, je 750,00 €. Bei Soll berichtigt die Verrechnung das, bei Ist erst die nächste Zahlung
  it.each(AUSWAHL)("$kontenrahmen/$versteuerung, Leistung $leistung: erst bezahlt, dann verrechnet", async (fall) => {
    await firma(fall);
    const id = await rechnung([lehre, ohne]);
    const gegen = await korrektur(id, [gemindert]);
    await zahle(id, 178_500, "2026-09-12");
    await verrechne(id, gegen, 59_500);
    expect(await euer()).toEqual(
      fall.versteuerung === "soll" ? { PV: [50_000, 9_500], LEHRE: [100_000, 19_000] } : { PV: [75_000, 14_250], LEHRE: [75_000, 14_250] },
    );
  });

  // Hat die Rechnung zu wenig oder keinen Umsatz ohne Kostenstelle, steht dort ein Minus, wie in der Umsatzsteuer je Betrieb
  const MINUS = [
    { umsatz: "keinen Umsatz", positionen: [lehre], rest: 59_500, pv: [-50_000, -9_500], zusammen: [50_000, 9_500] },
    { umsatz: "100,00 €", positionen: [lehre, OHNE], rest: 71_400, pv: [-40_000, -7_600], zusammen: [60_000, 11_400] },
  ];
  it.each(AUSWAHL.flatMap((fall) => MINUS.map((minusFall) => ({ ...fall, ...minusFall }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Rechnung hat $umsatz ohne Kostenstelle",
    async ({ positionen, rest, pv, zusammen, ...fall }) => {
      await firma(fall);
      const id = await rechnung(positionen);
      await verrechne(id, await korrektur(id, [gemindert]), 59_500);
      await zahle(id, rest, "2026-10-06");
      expect(await euer()).toEqual({ PV: pv, LEHRE: [100_000, 19_000] });
      expect(await kennzahlen()).toMatchObject({ LEHRE: [100_000, 19_000], zusammen });
    },
  );

  // 4.520,00 € zu 19 % und 7 %, die Korrektur nimmt ohne Kostenstelle 500,00 € zu 19 % und 200,00 € zu 7 % zurück (−809,00 €)
  it.each(AUSWAHL)("$kontenrahmen/$versteuerung, Leistung $leistung: zwei Steuersätze", async (fall) => {
    await firma(fall);
    const id = await rechnung([lehre, ohne, zuSieben(lehre), zuSieben(ohne)]);
    await verrechne(id, await korrektur(id, [gemindert, { ...zuSieben(ohne), netto: -20_000 }]), 80_900);
    await zahle(id, 371_100, "2026-10-06");
    expect(await euer()).toEqual({ PV: [130_000, 15_100], LEHRE: [200_000, 26_000] });
  });

  // Von 1.000,00 € zu 19 % und 1.000,00 € zu 7 %, beide „LEHRE“, nimmt die Korrektur ohne Kostenstelle die 19 % ganz zurück. Offen bleiben
  // 1.070,00 €, bezahlt sind 428,00 €: zwei Fünftel von 2.000,00 € „LEHRE“ und von −1.000,00 € ohne Kostenstelle
  it.each(AUSWAHL)("$kontenrahmen/$versteuerung, Leistung $leistung: ein Steuersatz ganz zurückgenommen, zum Teil bezahlt", async (fall) => {
    await firma(fall);
    const id = await rechnung([lehre, zuSieben(lehre)]);
    await verrechne(id, await korrektur(id, [minus(ohne)]), 119_000);
    await zahle(id, 42_800, "2026-10-06");
    expect(await euer()).toEqual({ PV: [-40_000, -7_600], LEHRE: [80_000, 10_400] });
  });

  // −200,00 € zu 19 % und 200,00 € zu 7 %, die es in der Rechnung nicht gab: netto null, Steuer −38,00 € und 14,00 €
  it.each(AUSWAHL)("$kontenrahmen/$versteuerung, Leistung $leistung: neuer Steuersatz ohne Kostenstelle", async (fall) => {
    await firma(fall);
    const id = await rechnung([lehre]);
    await verrechne(
      id,
      await korrektur(id, [
        { ...ohne, netto: -20_000 },
        { ...zuSieben(ohne), netto: 20_000 },
      ]),
      2_400,
    );
    await zahle(id, 116_600, "2026-10-06");
    expect(await euer()).toEqual({ PV: [0, -2_400], LEHRE: [100_000, 19_000] });
  });
});
