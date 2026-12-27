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
 * Kz 43 und 48 je Betrieb nach Korrektur und Storno einer Schlussrechnung (#4266): Die abgezogene Anzahlung zählt mit ihr und teilt
 * sich wie sie („PV“ 200,00 €, „LEHRE“ 100,00 €), auch wenn die Korrektur sie bei EÜR ohne Kostenstelle bucht (#4140). Das Storno
 * nimmt sie zurück, sobald sie erstattet ist oder in einer neuen Schlussrechnung zählt.
 */

describe.skipIf(!testDatabaseUrl)("Kz 43 und 48 je Betrieb: Schlussrechnung mit Anzahlung korrigiert und storniert (Postgres)", { timeout: 60_000 }, () => {
  const { pruefe } = stornoNachKorrektur(umgebung());

  it.each([
    { fall: SKR03_IST, weniger: 10_000, kennzahl: "kz48" },
    { fall: SKR04_SOLL, weniger: 5_000, kennzahl: "kz43" },
    { fall: SKR03_SOLL, weniger: 5_000, kennzahl: "kz48" },
  ] as const)("Korrektur der „LEHRE“ über $weniger Cent nach einer Anzahlung, ohne Storno: Sie mindert nur „LEHRE“", ({ fall, weniger, kennzahl }) =>
    pruefe(
      fall,
      [korrektur("2026-09-10", frei(-weniger, "LEHRE"))],
      { PV: [20_000, 0, 0, 0], LEHRE: [10_000 - weniger, 0, 0, 0] },
      { anzahlung: 15_000, kennzahl },
    ),
  );

  // Beide zählen im August ohne KOST1. Bei „LEHRE“ stehen von 100,00 € noch 50,00 €, die Korrektur nimmt auch davon die Hälfte
  it.each([
    { fall: SKR03_IST, abschlag: "Teilleistung" },
    { fall: SKR04_SOLL, abschlag: "Teilleistung" },
    { fall: SKR04_IST, abschlag: "Anzahlung ohne Kennzeichen" },
    { fall: SKR03_SOLL, abschlag: "Anzahlung ohne Kennzeichen" },
  ])("Korrektur der „LEHRE“ nach einer $abschlag, $fall.kontenrahmen $fall.versteuerung: Sie folgt der Buchung", ({ fall, abschlag }) =>
    pruefe(
      fall,
      [korrektur("2026-09-10", frei(-5_000, "LEHRE"))],
      { PV: [10_000, 0, 0, 0], LEHRE: [2_500, 0, 0, 0], "Ohne KOST1": [-2_500, 0, 0, 0] },
      { anzahlung: 15_000, teilleistung: abschlag === "Teilleistung", vorab: abschlag === "Teilleistung" ? [] : [{ ohneKennzeichen: "Anzahlung" }] },
    ),
  );

  it("Schlussrechnung nach Anzahlung (150,00 €): Das Storno teilt, was noch gehalten wird, wie die Rechnung", () =>
    pruefe(
      SKR04_IST,
      [
        zahlung("2026-09-05", "Rechnung", 15_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        zahlung("2026-09-15", "Korrektur 1", -5_000),
        STORNO,
        zahlung("2026-11-10", "Storno der Rechnung", -15_000),
      ],
      { PV: [20_000, 0, -10_000, 0], LEHRE: [5_000, 0, -5_000, 0] },
      { anzahlung: 15_000 },
    ));

  it.each([SKR03_IST, SKR04_SOLL])(
    "nur die korrigierte Rechnung bezahlt, Korrektur offen, $kontenrahmen $versteuerung: Das Storno allein ändert nichts",
    (fall) =>
      pruefe(
        fall,
        [zahlung("2026-09-05", "Rechnung", 10_000), korrektur("2026-09-10", frei(-5_000, "LEHRE")), STORNO],
        { PV: [20_000, 0, 0, 0], LEHRE: [5_000, 0, 0, 0] },
        { anzahlung: 15_000 },
      ),
  );

  // Die neue Schlussrechnung (200,00 € und 100,00 €) zieht die Anzahlung wieder ab. Ab da fehlt sie im Storno der alten, das sich
  // wie die Rechnung teilt: 150,00 € weniger gehalten sind 100,00 € und 50,00 €
  it.each([
    { fall: SKR03_IST, erstattet: 5_000, PV: [20_000, 0, 10_000, -10_000], LEHRE: [5_000, 0, 10_000, -5_000] },
    { fall: SKR04_SOLL, erstattet: 0, PV: [20_000, 0, 10_000, -10_000], LEHRE: [10_000, 0, 5_000, -5_000] },
  ] as const)("neue Schlussrechnung mit derselben Anzahlung nach dem Storno, auf die Korrektur $erstattet Cent erstattet", ({ fall, erstattet, PV, LEHRE }) =>
    pruefe(
      fall,
      [
        zahlung("2026-09-05", "Rechnung", 15_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        ...(erstattet ? [zahlung("2026-09-12", "Korrektur 1", -erstattet)] : []),
        STORNO,
        { neueSchlussrechnung: "2026-11-01" },
        ...(erstattet ? [zahlung("2026-11-15", "Storno der Korrektur 1", erstattet)] : []),
        zahlung("2026-12-10", "Storno der Rechnung", -15_000),
      ],
      { PV: [...PV], LEHRE: [...LEHRE] },
      { anzahlung: 15_000 },
    ),
  );

  // Bis zur ersten neuen Schlussrechnung hält Haben die Anzahlung, danach zählt sie dort. Die zweite ändert daran nichts
  it("neue Schlussrechnung mit derselben Anzahlung, wieder storniert, danach eine zweite: Es zählt die erste", () =>
    pruefe(
      SKR03_IST,
      [
        zahlung("2026-09-05", "Rechnung", 15_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        zahlung("2026-09-12", "Korrektur 1", -5_000),
        STORNO,
        { neueSchlussrechnung: "2026-11-01", storniertAm: "2026-11-20" },
        { neueSchlussrechnung: "2026-12-01" },
        zahlung("2026-12-05", "Storno der Korrektur 1", 5_000),
        zahlung("2026-12-10", "Storno der Rechnung", -15_000),
      ],
      { PV: [20_000, 0, 0, 0], LEHRE: [5_000, 0, 0, 5_000] },
      { anzahlung: 15_000 },
    ));

  // Ende September gibt es nur die Korrektur der „LEHRE“. Die neue Schlussrechnung zählt mit 200,00 € und 100,00 €, auf die alte sind
  // ohne die Anzahlung 210,00 € bezahlt. Mit dem Storno sind davon 140,00 € und 70,00 € zu erstatten
  it.each([
    { fall: SKR03_IST, betrag: 9_000 },
    { fall: SKR04_SOLL, betrag: 10_000 },
  ])(
    "neue Schlussrechnung mit Leistung vor dem Storno, Korrektur der „LEHRE“ über $betrag Cent offen: „PV“ ändert sich erst mit dem Storno",
    ({ fall, betrag }) =>
      pruefe(
        fall,
        [
          zahlung("2026-09-05", "Rechnung", 21_000),
          korrektur("2026-09-10", frei(-betrag, "LEHRE")),
          STORNO,
          { neueSchlussrechnung: "2026-10-12", leistung: "2026-09-01" },
          zahlung("2026-12-10", "Storno der Rechnung", -21_000),
        ],
        { PV: [40_000, -6_000, 0, -14_000], LEHRE: [11_000, 6_000, 0, -7_000] },
        { anzahlung: 9_000 },
      ),
  );

  // Das Storno der Rechnung nimmt die ganzen 300,00 € zurück. Die Anzahlung ist ein Teil davon und teilt sich wie sie
  it.each([
    { fall: SKR04_IST, erstattet: 5_000, LEHRE: [5_000, 0, -5_000, 0] },
    { fall: SKR03_SOLL, erstattet: 0, LEHRE: [10_000, 0, -5_000, -5_000] },
  ] as const)("Anzahlung auch storniert und vor der Rechnung erstattet, auf die Korrektur $erstattet Cent erstattet", ({ fall, erstattet, LEHRE }) =>
    pruefe(
      fall,
      [
        zahlung("2026-09-05", "Rechnung", 15_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        ...(erstattet ? [zahlung("2026-09-12", "Korrektur 1", -erstattet)] : []),
        STORNO,
        { stornoDerAnzahlung: "2026-10-11" },
        zahlung("2026-11-10", "Storno der Anzahlung", -15_000),
        ...(erstattet ? [zahlung("2026-12-01", "Storno der Korrektur 1", erstattet)] : []),
        zahlung("2026-12-10", "Storno der Rechnung", -15_000),
      ],
      { PV: [20_000, 0, -10_000, -10_000], LEHRE: [...LEHRE] },
      { anzahlung: 15_000 },
    ),
  );

  // Die 30,00 € fehlen schon im Abzug (120,00 €): Im Storno der Rechnung stecken 180,00 € und 120,00 €, die Anzahlung bleibt bezahlt
  const KORRIGIERT: Schritt = { anzahlungskorrektur: 3_000, tag: "2026-08-27" };
  it.each([
    { fall: SKR03_IST, tag: "2026-08-28" },
    { fall: SKR04_SOLL, tag: "2026-09-03" },
  ])("Anzahlung vor der Schlussrechnung korrigiert, am $tag erstattet: Das ändert am Storno nichts", ({ fall, tag }) => {
    const erstattung = zahlung(tag, "Anzahlungskorrektur", -3_000);
    const vorher = tag < "2026-09-01";
    return pruefe(
      fall,
      [
        ...(vorher ? [] : [erstattung]),
        zahlung("2026-09-05", "Rechnung", 18_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        zahlung("2026-09-12", "Korrektur 1", -5_000),
        STORNO,
        zahlung("2026-11-05", "Storno der Korrektur 1", 5_000),
        zahlung("2026-12-10", "Storno der Rechnung", -18_000),
      ],
      { PV: [20_000, 0, 0, -12_000], LEHRE: [5_000, 0, 5_000, -6_000] },
      { anzahlung: 15_000, vorab: [KORRIGIERT, ...(vorher ? [erstattung] : [])] },
    );
  });

  it("dasselbe, die Anzahlung danach auch storniert: Zurück gehen 120,00 €, geteilt wie die Rechnung", () =>
    pruefe(
      SKR04_IST,
      [
        zahlung("2026-09-05", "Rechnung", 18_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        zahlung("2026-09-12", "Korrektur 1", -5_000),
        STORNO,
        { stornoDerAnzahlung: "2026-10-11" },
        zahlung("2026-11-10", "Storno der Anzahlung", -15_000),
        zahlung("2026-11-10", "Storno der Anzahlungskorrektur", 3_000),
        zahlung("2026-12-01", "Storno der Korrektur 1", 5_000),
        zahlung("2026-12-10", "Storno der Rechnung", -18_000),
      ],
      { PV: [20_000, 0, -8_000, -12_000], LEHRE: [5_000, 0, -4_000, -1_000] },
      { anzahlung: 15_000, vorab: [KORRIGIERT, zahlung("2026-08-28", "Anzahlungskorrektur", -3_000)] },
    ));

  // November: 30,00 € der Anzahlung zurück, 20,00 € und 10,00 €. Die neue Schlussrechnung zieht im Dezember die übrigen 120,00 € ab
  it.each([
    { fall: SKR03_SOLL, danach: "nichts", PV: -10_000, LEHRE: 0 },
    { fall: SKR03_IST, danach: "neue Schlussrechnung", PV: 2_000, LEHRE: 6_000 },
  ])("Anzahlung nach dem Storno korrigiert und erstattet, danach $danach: Der November bleibt gleich", ({ fall, danach, PV, LEHRE }) =>
    pruefe(
      fall,
      [
        zahlung("2026-09-05", "Rechnung", 15_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        zahlung("2026-09-12", "Korrektur 1", -5_000),
        STORNO,
        { anzahlungskorrektur: 3_000, tag: "2026-10-12" },
        zahlung("2026-11-10", "Anzahlungskorrektur", -3_000),
        ...(danach === "neue Schlussrechnung" ? [{ neueSchlussrechnung: "2026-12-01" }] : []),
        zahlung("2026-12-05", "Storno der Korrektur 1", 5_000),
        zahlung("2026-12-10", "Storno der Rechnung", -15_000),
      ],
      { PV: [20_000, 0, -2_000, PV], LEHRE: [5_000, 0, -1_000, LEHRE] },
      { anzahlung: 15_000 },
    ),
  );

  // Ab November steckt von der Anzahlung nichts mehr im alten Storno (−100,00 € und −50,00 €), die neue Rechnung zählt mit 200,00 € und 100,00 €
  it("Anzahlung nach dem Storno korrigiert, erst nach der neuen Schlussrechnung erstattet: Die Erstattung ändert am alten Storno nichts", () =>
    pruefe(
      SKR04_SOLL,
      [
        zahlung("2026-09-05", "Rechnung", 15_000),
        korrektur("2026-09-10", frei(-5_000, "LEHRE")),
        zahlung("2026-09-12", "Korrektur 1", -5_000),
        STORNO,
        { anzahlungskorrektur: 3_000, tag: "2026-10-12" },
        { neueSchlussrechnung: "2026-11-01" },
        zahlung("2026-12-01", "Storno der Korrektur 1", 5_000),
        zahlung("2026-12-10", "Storno der Rechnung", -15_000),
        zahlung("2026-12-15", "Anzahlungskorrektur", -3_000),
      ],
      { PV: [20_000, 0, 10_000, -10_000], LEHRE: [5_000, 0, 5_000, 0] },
      { anzahlung: 15_000 },
    ));
});
