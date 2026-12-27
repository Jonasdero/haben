import { describe, expect, it } from "vitest";
import { deliveredPeriod, deliveryOutsideServiceMonths, deliveryRemainder, deliveryStatus, overDeliveries } from "./lieferung.ts";

describe("Lieferung aus dem Auftrag (#2479)", () => {
  it("Restmenge ist bestellt minus geliefert, nie unter null", () => {
    expect(deliveryRemainder(10_000, 4_000)).toBe(6_000);
    expect(deliveryRemainder(10_000, 0)).toBe(10_000);
    expect(deliveryRemainder(10_000, 12_000)).toBe(0);
  });

  it("Übermenge nennt Position und Restmenge, sperrt aber nichts", () => {
    const lines = [
      { position: 1, ordered: 10_000, delivered: 4_000, quantity: 6_000 },
      { position: 2, ordered: 4_000, delivered: 0, quantity: 5_000 },
      { position: 3, ordered: 2_000, delivered: 2_000, quantity: 1_000 },
    ];
    expect(overDeliveries(lines)).toEqual([
      { position: 2, remainder: 4_000, quantity: 5_000 },
      { position: 3, remainder: 0, quantity: 1_000 },
    ]);
  });
});

describe("Lieferstand einer Auftragsbestätigung (#2712)", () => {
  const position = (ordered: number, delivered: number) => ({ ordered, delivered });

  it("nichts, ein Teil oder alles geliefert", () => {
    expect(deliveryStatus([position(10_000, 0), position(4_000, 0)])).toBe("none");
    expect(deliveryStatus([position(10_000, 4_000), position(4_000, 0)])).toBe("partial");
    expect(deliveryStatus([position(10_000, 10_000), position(4_000, 0)])).toBe("partial");
    expect(deliveryStatus([position(10_000, 10_000), position(4_000, 4_000)])).toBe("complete");
  });

  it("Übermenge an einer Position gleicht keine offene an einer anderen aus", () => {
    expect(deliveryStatus([position(10_000, 14_000), position(4_000, 0)])).toBe("partial");
    expect(deliveryStatus([position(10_000, 12_000)])).toBe("complete");
  });
});

describe("Lieferdatum gegen die Leistungsangabe der Rechnung (§ 14 Abs. 4 Nr. 6 UStG, § 31 Abs. 4 UStDV)", () => {
  const juni = { belegdatum: "2026-07-03", leistungVon: "2026-06-10", leistungBis: "2026-06-20" };

  it("im selben Kalendermonat passt auch ein anderer Tag", () => {
    expect(deliveryOutsideServiceMonths("2026-06-01", juni)).toBe(false);
    expect(deliveryOutsideServiceMonths("2026-06-30", juni)).toBe(false);
  });

  it("davor oder danach passt nicht, auch nicht im selben Monat eines anderen Jahres", () => {
    expect(deliveryOutsideServiceMonths("2026-05-31", juni)).toBe(true);
    expect(deliveryOutsideServiceMonths("2026-07-01", juni)).toBe(true);
    expect(deliveryOutsideServiceMonths("2025-06-15", juni)).toBe(true);
  });

  it("ein Zeitraum über mehrere Monate deckt alle dazwischen", () => {
    expect(deliveryOutsideServiceMonths("2027-01-15", { belegdatum: "2027-03-01", leistungVon: "2026-12-20", leistungBis: "2027-02-10" })).toBe(false);
  });

  it("nur ein Tag eingetragen gilt dieser, ohne Angabe das Rechnungsdatum", () => {
    expect(deliveryOutsideServiceMonths("2026-06-30", { belegdatum: "2026-07-03", leistungVon: "2026-06-10", leistungBis: null })).toBe(false);
    expect(deliveryOutsideServiceMonths("2026-07-01", { belegdatum: "2026-07-03", leistungVon: null, leistungBis: "2026-06-10" })).toBe(true);
    expect(deliveryOutsideServiceMonths("2026-07-31", { belegdatum: "2026-07-03", leistungVon: null, leistungBis: null })).toBe(false);
    expect(deliveryOutsideServiceMonths("2026-06-30", { belegdatum: "2026-07-03" })).toBe(true);
  });
});

describe("Zeitraum der Lieferungen, die eine Rechnung berechnet", () => {
  type Version = { date: string; recordedAt: number };
  const geliefert = (date: string, recordedAt: number, { position = 1, quantity = 1_000, vorher = [] as Version[] } = {}) => ({
    position,
    quantity,
    versions: [...vorher, { date, recordedAt }],
  });
  const deliveries = [
    geliefert("2026-07-05", 1, { quantity: 3_000 }),
    geliefert("2026-06-10", 1, { quantity: 6_000 }),
    geliefert("2026-08-01", 1, { position: 2, quantity: 4_000 }),
  ];

  // Nennt einen Monat, in dem nichts geliefert wurde: Dann gelten die ältesten Lieferungen als berechnet
  const andererMonat = (position: number, quantity: number) => ({ position, quantity, from: "2026-12-31", to: "2026-12-31", createdAt: 2 });

  it("alles Gelieferte: vom ersten bis zum letzten Lieferdatum", () => {
    expect(
      deliveredPeriod(
        deliveries,
        [],
        new Map([
          [1, 9_000],
          [2, 4_000],
        ]),
      ),
    ).toEqual({ from: "2026-06-10", to: "2026-08-01" });
  });

  it("schon Berechnetes verbraucht die ältesten Lieferungen zuerst", () => {
    expect(deliveredPeriod(deliveries, [andererMonat(1, 6_000)], new Map([[1, 3_000]]))).toEqual({ from: "2026-07-05", to: "2026-07-05" });
    expect(deliveredPeriod(deliveries, [andererMonat(1, 5_000)], new Map([[1, 4_000]]))).toEqual({ from: "2026-06-10", to: "2026-07-05" });
  });

  it("eine Teilmenge aus der ersten Lieferung nimmt die spätere nicht mit", () => {
    expect(deliveredPeriod(deliveries, [], new Map([[1, 6_000]]))).toEqual({ from: "2026-06-10", to: "2026-06-10" });
  });

  it("ohne passende Lieferung gibt es keinen Zeitraum", () => {
    expect(deliveredPeriod([], [], new Map([[1, 1_000]]))).toBeNull();
    expect(deliveredPeriod(deliveries, [], new Map())).toBeNull();
  });

  it("eine Rechnung verbraucht zuerst die Lieferungen aus ihrem eigenen Zeitraum, auch wenn eine ältere wieder offen ist", () => {
    // Die Junirechnung ist storniert, die über Juli bleibt: offen ist der Juni, nicht noch einmal der Juli
    const juli = { position: 1, quantity: 3_000, from: "2026-07-05", to: "2026-07-05", createdAt: 2 };
    expect(deliveredPeriod(deliveries, [juli], new Map([[1, 6_000]]))).toEqual({ from: "2026-06-10", to: "2026-06-10" });
  });

  it("berechnet eine Rechnung mehr, als in ihren Zeitraum fällt, nimmt der Rest die ältesten übrigen", () => {
    const juli = { position: 1, quantity: 5_000, from: "2026-07-01", to: "2026-07-31", createdAt: 2 };
    expect(deliveredPeriod(deliveries, [juli], new Map([[1, 4_000]]))).toEqual({ from: "2026-06-10", to: "2026-06-10" });
    expect(deliveredPeriod(deliveries, [{ ...juli, quantity: 9_000 }], new Map([[1, 1_000]]))).toBeNull();
  });

  it("eine Rechnung über mehrere Monate nimmt einer über einen Monat nichts weg", () => {
    const jeMonat = ["2026-05-10", "2026-06-10", "2026-07-10"].map((date) => geliefert(date, 1, { quantity: 3_000 }));
    const beide = { position: 1, quantity: 3_000, from: "2026-06-01", to: "2026-07-31", createdAt: 2 };
    const juni = { position: 1, quantity: 3_000, from: "2026-06-10", to: "2026-06-10", createdAt: 2 };
    expect(deliveredPeriod(jeMonat, [beide, juni], new Map([[1, 3_000]]))).toEqual({ from: "2026-05-10", to: "2026-05-10" });
  });

  it("eine nach der Rechnung festgeschriebene Lieferung mitten in ihrem Zeitraum bleibt offen", () => {
    const lieferungen = [
      geliefert("2026-08-01", 1),
      geliefert("2026-09-10", 2, { quantity: 2_000 }),
      geliefert("2026-08-20", 3),
      geliefert("2026-09-15", 1, { quantity: 2_000 }),
    ];
    const rechnung = { position: 1, quantity: 5_000, from: "2026-08-01", to: "2026-09-15", createdAt: 2 };
    expect(deliveredPeriod(lieferungen, [rechnung], new Map([[1, 1_000]]))).toEqual({ from: "2026-08-20", to: "2026-08-20" });
  });

  it("nennt die Rechnung einen anderen Tag im Monat der Lieferung, gehört ihr trotzdem diese Lieferung", () => {
    const ende = { position: 1, quantity: 3_000, from: "2026-07-31", to: "2026-07-31", createdAt: 2 };
    expect(deliveredPeriod(deliveries, [ende], new Map([[1, 6_000]]))).toEqual({ from: "2026-06-10", to: "2026-06-10" });
  });

  it("gab es die Lieferung bei der Rechnung noch nicht, zählt sie trotzdem für ihren Zeitraum, vor einer früheren aus einem anderen Monat", () => {
    // Eine Integration berechnet beim Versand, der Lieferschein wird erst danach festgeschrieben
    const lieferungen = [geliefert("2026-08-10", 1, { quantity: 3_000 }), geliefert("2026-10-05", 3, { quantity: 3_000 })];
    const rechnung = { position: 1, quantity: 3_000, from: "2026-10-05", to: "2026-10-05", createdAt: 2 };
    expect(deliveredPeriod(lieferungen, [rechnung], new Map([[1, 3_000]]))).toEqual({ from: "2026-08-10", to: "2026-08-10" });
  });

  it("überlappen sich zwei Rechnungen, nimmt die spätere der früheren keine Lieferung weg", () => {
    const lieferungen = [
      geliefert("2026-05-10", 1),
      geliefert("2026-07-10", 1),
      geliefert("2026-10-10", 1),
      geliefert("2026-06-10", 3),
      geliefert("2026-09-10", 3),
      geliefert("2026-08-10", 5),
    ];
    const a = { position: 1, quantity: 3_000, from: "2026-05-10", to: "2026-10-10", createdAt: 2 };
    const b = { position: 1, quantity: 2_000, from: "2026-06-10", to: "2026-09-10", createdAt: 4 };
    expect(deliveredPeriod(lieferungen, [b, a], new Map([[1, 1_000]]))).toEqual({ from: "2026-08-10", to: "2026-08-10" });
  });

  it("ein korrigierter Lieferschein passt auch mit dem Datum vor der Korrektur zur Rechnung", () => {
    const lieferungen = [
      geliefert("2026-07-10", 1),
      geliefert("2026-09-01", 3, { vorher: [{ date: "2026-08-20", recordedAt: 1 }] }),
      geliefert("2026-07-14", 3),
    ];
    const rechnung = { position: 1, quantity: 2_000, from: "2026-07-10", to: "2026-08-20", createdAt: 2 };
    expect(deliveredPeriod(lieferungen, [rechnung], new Map([[1, 1_000]]))).toEqual({ from: "2026-07-14", to: "2026-07-14" });
  });

  it("das heutige Lieferdatum geht vor dem Datum vor einer Korrektur", () => {
    const lieferungen = [
      geliefert("2026-08-05", 2, { vorher: [{ date: "2026-09-05", recordedAt: 1 }] }),
      geliefert("2026-09-03", 3),
      geliefert("2026-09-20", 3),
    ];
    const september = { position: 1, quantity: 2_000, from: "2026-09-03", to: "2026-09-20", createdAt: 4 };
    expect(deliveredPeriod(lieferungen, [september], new Map([[1, 1_000]]))).toEqual({ from: "2026-08-05", to: "2026-08-05" });
  });

  it("eine Rechnung am Monatsanfang steht für die Lieferung vom Vortag, nicht für eine spätere im selben Monat", () => {
    const lieferungen = [geliefert("2026-08-31", 1), geliefert("2026-09-10", 3)];
    const rechnung = { position: 1, quantity: 1_000, from: "2026-09-01", to: "2026-09-01", createdAt: 2 };
    expect(deliveredPeriod(lieferungen, [rechnung], new Map([[1, 1_000]]))).toEqual({ from: "2026-09-10", to: "2026-09-10" });
  });

  it("eine erst nach der Rechnung festgeschriebene Lieferung aus ihrem Monat geht vor einer älteren aus dem Vormonat", () => {
    const lieferungen = [geliefert("2026-08-31", 1), geliefert("2026-09-10", 3)];
    const rechnung = { position: 1, quantity: 1_000, from: "2026-09-15", to: "2026-09-15", createdAt: 2 };
    expect(deliveredPeriod(lieferungen, [rechnung], new Map([[1, 1_000]]))).toEqual({ from: "2026-08-31", to: "2026-08-31" });
  });

  it("tauschen zwei Korrekturen nach der Rechnung die Daten, zählt, was die Rechnung kannte", () => {
    const lieferungen = [
      geliefert("2026-08-29", 3, { vorher: [{ date: "2026-09-05", recordedAt: 1 }] }),
      geliefert("2026-09-05", 3, { vorher: [{ date: "2026-08-31", recordedAt: 1 }] }),
    ];
    const rechnung = { position: 1, quantity: 1_000, from: "2026-09-05", to: "2026-09-05", createdAt: 2 };
    expect(deliveredPeriod(lieferungen, [rechnung], new Map([[1, 1_000]]))).toEqual({ from: "2026-09-05", to: "2026-09-05" });
  });

  it("ein erst nach der Rechnung festgeschriebener und dann korrigierter Lieferschein bleibt berechnet", () => {
    const lieferungen = [geliefert("2026-08-10", 1), geliefert("2026-10-05", 4, { vorher: [{ date: "2026-09-05", recordedAt: 3 }] })];
    const rechnung = { position: 1, quantity: 1_000, from: "2026-09-05", to: "2026-09-05", createdAt: 2 };
    expect(deliveredPeriod(lieferungen, [rechnung], new Map([[1, 1_000]]))).toEqual({ from: "2026-08-10", to: "2026-08-10" });
  });
});
