import { describe, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { umgebung } from "./test-korrektur-ausbuchung.ts";
import {
  frei,
  korrektur,
  type Schritt,
  SKR03_IST,
  SKR03_SOLL,
  SKR04_IST,
  SKR04_SOLL,
  STORNO,
  stornoNachKorrektur,
  zahlung,
} from "./test-storno-nach-korrektur.ts";

/*
 * Kz 43 und 48 je Betrieb (#4266): Storniert der Nutzer eine bezahlte steuerfreie Rechnung über „PV“ 200,00 € und „LEHRE“
 * 100,00 €, storniert Haben ihre Korrekturen mit. Beide Stornos mindern oder erhöhen die Kennzahl erst mit der Zahlung,
 * jedes bei den Kostenstellen seiner Positionen. Mit abgezogener Anzahlung: betriebe-umsatzsteuer-storno-anzahlung.test.ts.
 */

/** Der Fall aus dem Issue bis zum Storno: bezahlt, „LEHRE“ −50,00 € korrigiert und erstattet */
const KORRIGIERT_UND_STORNIERT: Schritt[] = [
  zahlung("2026-09-05", "Rechnung", 30_000),
  korrektur("2026-09-10", frei(-5_000, "LEHRE")),
  zahlung("2026-09-15", "Korrektur 1", -5_000),
  STORNO,
];
/** Nur 270,00 € bezahlt: Von der Korrektur sind 20,00 € zu erstatten, der Rest mindert die offene Forderung */
const NICHT_VOLL_BEZAHLT: Schritt[] = [
  zahlung("2026-09-05", "Rechnung", 27_000),
  korrektur("2026-09-10", frei(-5_000, "LEHRE")),
  zahlung("2026-09-12", "Korrektur 1", -2_000),
  STORNO,
  zahlung("2026-11-05", "Storno der Korrektur 1", 2_000),
];

describe.skipIf(!testDatabaseUrl)("Kz 43 und 48 je Betrieb nach Storno und Korrektur (Postgres)", { timeout: 60_000 }, () => {
  const { pruefe } = stornoNachKorrektur(umgebung());

  describe.each([SKR03_IST, SKR04_SOLL])("$kontenrahmen $versteuerung, Leistung $leistung: Korrektur der „LEHRE“ erstattet, dann Storno", (fall) => {
    it("beide Stornos am selben Tag ausgeglichen: jeder Betrieb mindert um seinen Rest", () =>
      pruefe(
        fall,
        [...KORRIGIERT_UND_STORNIERT, zahlung("2026-11-10", "Storno der Rechnung", -30_000), zahlung("2026-11-10", "Storno der Korrektur 1", 5_000)],
        { PV: [20_000, 0, -20_000, 0], LEHRE: [5_000, 0, -5_000, 0] },
      ));

    it("zuerst zahlt der Kunde das Storno der Korrektur: Es erhöht nur „LEHRE“", () =>
      pruefe(
        fall,
        [...KORRIGIERT_UND_STORNIERT, zahlung("2026-11-10", "Storno der Korrektur 1", 5_000), zahlung("2026-12-12", "Storno der Rechnung", -30_000)],
        { PV: [20_000, 0, 0, -20_000], LEHRE: [5_000, 0, 5_000, -10_000] },
      ));

    it("zuerst geht die Rechnung zurück: Die Minderung endet bei dem, was noch steht", () =>
      pruefe(
        fall,
        [...KORRIGIERT_UND_STORNIERT, zahlung("2026-11-12", "Storno der Rechnung", -30_000), zahlung("2026-12-10", "Storno der Korrektur 1", 5_000)],
        { PV: [20_000, 0, -20_000, 0], LEHRE: [5_000, 0, -5_000, 0] },
      ));
  });

  it("Kz 43 (steuerfrei mit Vorsteuerabzug) teilt genauso", () =>
    pruefe(
      SKR04_SOLL,
      [...KORRIGIERT_UND_STORNIERT, zahlung("2026-11-10", "Storno der Rechnung", -30_000), zahlung("2026-11-10", "Storno der Korrektur 1", 5_000)],
      { PV: [20_000, 0, -20_000, 0], LEHRE: [5_000, 0, -5_000, 0] },
      { kennzahl: "kz43" },
    ));

  it("zwei Korrekturen erstattet, dann Storno: Jede Zahlung zählt bei der Kostenstelle ihres Belegs", () =>
    pruefe(
      SKR03_SOLL,
      [
        zahlung("2026-09-05", "Rechnung", 30_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        korrektur("2026-09-11", frei(-3_000, "PV")),
        zahlung("2026-09-12", "Korrektur 1", -5_000),
        zahlung("2026-09-12", "Korrektur 2", -3_000),
        STORNO,
        zahlung("2026-11-05", "Storno der Korrektur 2", 3_000),
        zahlung("2026-12-05", "Storno der Rechnung", -30_000),
        zahlung("2026-12-07", "Storno der Korrektur 1", 5_000),
      ],
      { PV: [17_000, 0, 3_000, -20_000], LEHRE: [5_000, 0, 0, -5_000] },
    ));

  it("Korrektur mit Position ohne KOST1 (−80,00 € „LEHRE“, +30,00 € ohne): Ihr Storno kehrt beide um", () =>
    pruefe(
      SKR04_IST,
      [
        zahlung("2026-09-05", "Rechnung", 30_000),
        korrektur("2026-09-10", frei(-8_000, "LEHRE"), frei(3_000)),
        zahlung("2026-09-12", "Korrektur 1", -5_000),
        STORNO,
        zahlung("2026-11-05", "Storno der Korrektur 1", 5_000),
        zahlung("2026-12-05", "Storno der Rechnung", -30_000),
      ],
      { PV: [20_000, 0, 0, -20_000], LEHRE: [2_000, 0, 8_000, -10_000], "Ohne KOST1": [3_000, 0, -3_000, 0] },
    ));

  it("Korrektur der „LEHRE“ am Tag erstattet, an dem die der „PV“ entsteht: „PV“ mindert erst mit ihrer Rückzahlung", () =>
    pruefe(
      SKR03_IST,
      [
        zahlung("2026-09-05", "Rechnung", 30_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        korrektur("2026-10-05", frei(-2_000, "PV")),
        zahlung("2026-10-05", "Korrektur 1", -5_000),
        zahlung("2026-11-05", "Korrektur 2", -2_000),
      ],
      { PV: [20_000, 0, -2_000, 0], LEHRE: [10_000, -5_000, 0, 0] },
    ));

  it("Storno in drei gleichen Raten: Am Ende bleibt kein Cent stehen", () =>
    pruefe(
      SKR04_SOLL,
      [zahlung("2026-09-05", "Rechnung", 30_000), STORNO, ...["05", "06", "07"].map((tag) => zahlung(`2026-11-${tag}`, "Storno der Rechnung", -10_000))],
      { PV: [20_000, 0, -20_000, 0], LEHRE: [10_000, 0, -10_000, 0] },
    ));

  describe.each([SKR03_IST, SKR04_SOLL])("$kontenrahmen $versteuerung: Rechnung nicht voll bezahlt, Korrektur der „LEHRE“ erstattet, dann Storno", (fall) => {
    it("zuerst zahlt der Kunde das Storno der Korrektur: Es erhöht nur „LEHRE“", () =>
      pruefe(fall, [...NICHT_VOLL_BEZAHLT, zahlung("2026-12-05", "Storno der Rechnung", -27_000)], {
        PV: [20_000, 0, 0, -20_000],
        LEHRE: [5_000, 0, 2_000, -7_000],
      }));

    it("am selben Tag die erste Rate der Rechnung zurück: Jede Zahlung zählt bei ihrem Beleg", () =>
      pruefe(fall, [...NICHT_VOLL_BEZAHLT, zahlung("2026-11-05", "Storno der Rechnung", -13_500), zahlung("2026-12-05", "Storno der Rechnung", -13_500)], {
        PV: [20_000, 0, -9_000, -11_000],
        LEHRE: [5_000, 0, -2_500, -2_500],
      }));
  });

  // Bezahlt sind 250,00 €, genau die korrigierte Rechnung: Das Storno mindert erst mit der Rückzahlung (UStAE 17.1 Abs. 8 Satz 5)
  it("offener Rest so hoch wie die Korrektur, 250,00 € bezahlt: Das Storno mindert erst mit der Rückzahlung", () =>
    pruefe(
      SKR03_IST,
      [
        zahlung("2026-09-05", "Rechnung", 25_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        STORNO,
        zahlung("2026-11-05", "Storno der Rechnung", -25_000),
      ],
      { PV: [20_000, 0, -20_000, 0], LEHRE: [5_000, 0, -5_000, 0] },
    ));

  // Von Hand: Im November hält Haben 270,00 €. Alle Belege nennen „PV“ und „LEHRE“ im Verhältnis 2 : 1
  it("270,00 € bezahlt, ganz korrigiert, 300,00 € erstattet, Storno, der Kunde zahlt sie zurück: Jeder Betrieb trägt seinen Teil", () =>
    pruefe(
      SKR03_IST,
      [
        zahlung("2026-09-05", "Rechnung", 27_000),
        korrektur("2026-09-10", frei(-20_000, "PV"), frei(-10_000, "LEHRE")),
        zahlung("2026-09-12", "Korrektur 1", -30_000),
        STORNO,
        zahlung("2026-11-05", "Storno der Korrektur 1", 30_000),
        zahlung("2026-12-05", "Storno der Rechnung", -27_000),
      ],
      { PV: [0, 0, 18_000, -18_000], LEHRE: [0, 0, 9_000, -9_000] },
    ));

  // 28.09. erstattet, Korrektur vom 02.10. Bezahlt 270,00 €: Die offenen 30,00 € gehen von der Korrektur der „PV“ ab
  it.each([
    { bezahlt: 30_000, PV: 20_000 },
    { bezahlt: 27_000, PV: 17_000 },
  ])("Korrektur der „LEHRE“ schon vor ihrem Datum erstattet, die der „PV“ noch offen, $bezahlt Cent bezahlt: Es mindert nur „LEHRE“", ({ bezahlt, PV }) =>
    pruefe(
      SKR04_SOLL,
      [
        zahlung("2026-09-05", "Rechnung", bezahlt),
        korrektur("2026-09-06", frei(-8_000, "PV")),
        korrektur("2026-10-02", frei(-5_000, "LEHRE")),
        zahlung("2026-09-28", "Korrektur 2", -5_000),
      ],
      { PV: [PV, 0, 0, 0], LEHRE: [5_000, 0, 0, 0] },
    ),
  );

  it("Korrektur vor ihrem Datum erstattet, sonst keine: Sie mindert erst an ihrem Tag, bei ihrer Kostenstelle", () =>
    pruefe(
      SKR03_SOLL,
      [zahlung("2026-09-05", "Rechnung", 30_000), korrektur("2026-10-02", frei(-5_000, "LEHRE")), zahlung("2026-09-28", "Korrektur 1", -5_000)],
      { PV: [20_000, 0, 0, 0], LEHRE: [10_000, -5_000, 0, 0] },
    ));

  // Ende September sind 220,00 € bezahlt und 250,00 € berechnet, gehalten wird nichts. Mit der Korrektur der „PV“ sind es 20,00 € der „LEHRE“
  it("zwei Korrekturen, die jüngere vor ihrem Datum erstattet, zusammen mehr als überzahlt: Bis dahin wird bei keinem Betrieb etwas gehalten", () =>
    pruefe(
      SKR03_IST,
      [
        zahlung("2026-09-05", "Rechnung", 30_000),
        korrektur("2026-09-06", frei(-5_000, "LEHRE")),
        zahlung("2026-09-07", "Korrektur 1", -3_000),
        korrektur("2026-10-02", frei(-5_000, "PV")),
        zahlung("2026-09-28", "Korrektur 2", -5_000),
      ],
      { PV: [20_000, -5_000, 0, 0], LEHRE: [5_000, 2_000, 0, 0] },
    ));

  // Die Verrechnung deckt den offenen Rest mit der Korrektur der „PV“, zu erstatten bleiben 40,00 € der „LEHRE“
  it("nicht voll bezahlt, jüngere Korrektur verrechnet: Danach zählt die Rückzahlung allein bei der älteren", () =>
    pruefe(
      SKR03_SOLL,
      [
        zahlung("2026-09-05", "Rechnung", 27_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        korrektur("2026-09-11", frei(-2_000, "PV")),
        { verrechnung: "Korrektur 2", betrag: 2_000, tag: "2026-10-05" },
        zahlung("2026-11-05", "Korrektur 1", -4_000),
      ],
      { PV: [20_000, -2_000, 0, 0], LEHRE: [7_000, 2_000, -4_000, 0] },
    ));

  it("nicht voll bezahlt, zwei Korrekturen vom selben Tag: Der offene Rest geht von der zuerst festgeschriebenen ab", () =>
    pruefe(
      SKR03_IST,
      [zahlung("2026-09-05", "Rechnung", 27_000), korrektur("2026-09-10", frei(-5_000, "LEHRE")), korrektur("2026-09-10", frei(-5_000, "PV"))],
      { PV: [20_000, 0, 0, 0], LEHRE: [7_000, 0, 0, 0] },
    ));

  // Von Hand: Nach dem Storno sind 60,00 € zu erstatten, sie verteilen sich wie die korrigierte Rechnung (200 : 50)
  it("nur 60,00 € bezahlt, Korrektur nie erstattet, dann Storno: Der Rest teilt sich wie die korrigierte Rechnung", () =>
    pruefe(
      SKR04_SOLL,
      [zahlung("2026-09-05", "Rechnung", 6_000), korrektur("2026-09-10", frei(-5_000, "LEHRE")), STORNO, zahlung("2026-11-05", "Storno der Rechnung", -6_000)],
      { PV: [20_000, -15_200, -4_800, 0], LEHRE: [5_000, -3_800, -1_200, 0] },
    ));

  it("Korrektur der „LEHRE“ am Tag erstattet, an dem eine gleich hohe der „PV“ entsteht: Jede zählt in ihrem Monat", () =>
    pruefe(
      SKR03_SOLL,
      [
        zahlung("2026-09-05", "Rechnung", 30_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        korrektur("2026-10-05", frei(-5_000, "PV")),
        zahlung("2026-10-05", "Korrektur 1", -5_000),
        zahlung("2026-11-05", "Korrektur 2", -5_000),
      ],
      { PV: [20_000, 0, -5_000, 0], LEHRE: [10_000, -5_000, 0, 0] },
    ));

  it("nicht voll bezahlt, zweite Korrektur am Tag der ersten Erstattung: Der offene Rest geht von der ältesten Korrektur ab", () =>
    pruefe(
      SKR03_IST,
      [
        zahlung("2026-09-05", "Rechnung", 27_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        korrektur("2026-10-05", frei(-5_000, "PV")),
        zahlung("2026-10-05", "Korrektur 1", -2_000),
        zahlung("2026-11-05", "Korrektur 2", -5_000),
      ],
      { PV: [20_000, 0, -5_000, 0], LEHRE: [7_000, -2_000, 0, 0] },
    ));
});
