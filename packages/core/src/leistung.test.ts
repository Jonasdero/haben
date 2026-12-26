import { describe, expect, it } from "vitest";
import type { Discount } from "./rabatt.ts";
import {
  billableAmount,
  billableMinutes,
  billingPreview,
  formatDuration,
  formatTimeRange,
  minutesToMillis,
  parseClockTime,
  parseDuration,
  serviceAmount,
  timesheetMismatches,
  type OffeneLeistung,
} from "./leistung.ts";

describe("Dauer von Leistungseinträgen (#417)", () => {
  it("liest Stunden und Minuten in den üblichen Schreibweisen", () => {
    expect(parseDuration("1:30")).toBe(90);
    expect(parseDuration("0:45")).toBe(45);
    expect(parseDuration("12:05")).toBe(725);
    expect(parseDuration("1,5")).toBe(90);
    expect(parseDuration("1.5")).toBe(90);
    expect(parseDuration("2")).toBe(120);
    expect(parseDuration("0,25")).toBe(15);
    expect(parseDuration(" 1h 30min ")).toBe(90);
    expect(parseDuration("45 min")).toBe(45);
    expect(parseDuration("2 Std")).toBe(120);
  });

  it("lehnt Unsinn, null, Minuten über 59 und mehr als einen Tag ab", () => {
    for (const bad of ["", "abc", "0", "0:00", "1:60", "-1", "25", "24:01", "1:5", "1,5,5", "1h 90min"]) expect(parseDuration(bad), bad).toBeNull();
    expect(parseDuration("24")).toBe(1440);
  });

  it("zeigt die Dauer als Stunden:Minuten", () => {
    expect(formatDuration(90)).toBe("1:30");
    expect(formatDuration(45)).toBe("0:45");
    expect(formatDuration(725)).toBe("12:05");
    expect(formatDuration(1440)).toBe("24:00");
  });
});

describe("Betrag eines Leistungseintrags (#417)", () => {
  it("rechnet Minuten mal Stundensatz auf ganze Cent, halbe Cent weg von null", () => {
    expect(serviceAmount(60, 9500)).toBe(9500);
    expect(serviceAmount(90, 9500)).toBe(14250);
    expect(serviceAmount(1, 9500)).toBe(158); // 158,33
    expect(serviceAmount(10, 9500)).toBe(1583); // 1583,33
    expect(serviceAmount(1, 50)).toBe(1); // 0,83 → 1
    expect(serviceAmount(3, 50)).toBe(3); // 2,5 → 3
    expect(serviceAmount(30, 0)).toBe(0);
  });
});

describe("abrechenbarer Betrag eines Eintrags (#417)", () => {
  it("nimmt die abrechenbare Dauer, wenn es eine gibt, sonst die erfasste", () => {
    expect(billableMinutes({ minutes: 90, billableMinutes: null, nonBillable: false })).toBe(90);
    expect(billableMinutes({ minutes: 90, billableMinutes: 60, nonBillable: false })).toBe(60);
  });

  it("ein nicht abrechenbarer Eintrag hat keine abrechenbare Zeit und keinen Betrag", () => {
    expect(billableMinutes({ minutes: 90, billableMinutes: 60, nonBillable: true })).toBe(0);
    expect(billableAmount({ minutes: 90, billableMinutes: null, nonBillable: true, hourlyRateCents: 9500 })).toBe(0);
  });

  it("rechnet den Betrag aus der abrechenbaren Dauer, ohne Satz null", () => {
    expect(billableAmount({ minutes: 90, billableMinutes: 60, nonBillable: false, hourlyRateCents: 9500 })).toBe(9500);
    expect(billableAmount({ minutes: 90, billableMinutes: null, nonBillable: false, hourlyRateCents: 9500 })).toBe(14250);
    expect(billableAmount({ minutes: 90, billableMinutes: null, nonBillable: false, hourlyRateCents: null })).toBe(0);
  });
});

describe("Positionen beim Abrechnen (#417)", () => {
  const eintrag = (workedOn: string, minutes: number, hourlyRateCents: number | null, project = ""): OffeneLeistung => ({
    workedOn,
    minutes,
    billableMinutes: null,
    nonBillable: false,
    hourlyRateCents,
    project,
  });

  it("fasst Einträge eines Stundensatzes zu einer Position zusammen, Projekte ohne Doppel", () => {
    const preview = billingPreview([
      eintrag("2026-03-02", 90, 9500, "Relaunch Shop"),
      { ...eintrag("2026-03-03", 120, 9500, "Relaunch Shop"), billableMinutes: 60 },
      eintrag("2026-03-04", 30, 9500),
    ]);
    expect(preview).toEqual({
      entries: 3,
      minutes: 180,
      net: 28_500,
      withoutRate: 0,
      lines: [{ rateCents: 9500, minutes: 180, quantity: 3000, net: 28_500, projects: ["Relaunch Shop"] }],
      from: "2026-03-02",
      to: "2026-03-04",
    });
  });

  it("rundet die Menge einmal je Position auf Tausendstel und das Netto halb weg von null", () => {
    // 100 Minuten = 1,6667 Std. → 1667; 1667 × 95 € = 15.836,5 Cent → 15.837
    expect(billingPreview([eintrag("2026-03-02", 100, 9500)]).lines[0]).toMatchObject({ quantity: 1667, net: 15_837 });
    // dreimal 20 Minuten sind 1,000 Std., nicht dreimal 0,333
    expect(billingPreview([eintrag("2026-03-02", 20, 9500), eintrag("2026-03-03", 20, 9500), eintrag("2026-03-04", 20, 9500)]).lines[0]).toMatchObject({
      quantity: 1000,
      net: 9500,
    });
    // 1,5 Std. × 0,33 € = 49,5 Cent → 50
    expect(billingPreview([eintrag("2026-03-02", 90, 33)]).lines[0]).toMatchObject({ quantity: 1500, net: 50 });
  });

  it("eine Position je Stundensatz, aufsteigend; Einträge ohne Satz zählen nur für Zeitraum und Hinweis", () => {
    const preview = billingPreview([
      eintrag("2026-03-01", 45, null),
      eintrag("2026-03-02", 100, 12_000, "Support"),
      eintrag("2026-03-03", 100, 9500, "Relaunch Shop"),
      eintrag("2026-03-05", 60, 12_000, "Wartung"),
    ]);
    expect(preview.lines).toEqual([
      { rateCents: 9500, minutes: 100, quantity: 1667, net: 15_837, projects: ["Relaunch Shop"] },
      { rateCents: 12_000, minutes: 160, quantity: 2667, net: 32_004, projects: ["Support", "Wartung"] },
    ]);
    expect(preview).toMatchObject({ entries: 3, minutes: 260, net: 47_841, withoutRate: 1, from: "2026-03-01", to: "2026-03-05" });
  });

  it("ohne Einträge keine Position und kein Zeitraum", () => {
    expect(billingPreview([])).toEqual({ entries: 0, minutes: 0, net: 0, withoutRate: 0, lines: [], from: null, to: null });
  });
});

describe("Stundennachweis gegen Rechnung (#417)", () => {
  const entries = [
    { minutes: 50, hourlyRateCents: 9500 },
    { minutes: 50, hourlyRateCents: 9500 },
    { minutes: 60, hourlyRateCents: 12_000 },
  ];
  const std = (unitPrice: number, quantity: number) => ({ unit: "Std.", unitPrice, quantity });

  it("Minuten als Tausendstel Stunden, einmal gerundet", () => {
    expect(minutesToMillis(100)).toBe(1667);
    expect(minutesToMillis(90)).toBe(1500);
  });

  it("passt, wenn je Satz die Positionen in Std. die gerundete Menge haben; weitere Positionen stören nicht", () => {
    expect(timesheetMismatches(entries, [std(9500, 1667), std(12_000, 1000), { unit: "km", unitPrice: 30, quantity: 120_000 }])).toEqual([]);
    // Zwei Positionen zum selben Satz zählen zusammen
    expect(timesheetMismatches(entries, [std(9500, 1000), std(9500, 667), std(12_000, 1000)])).toEqual([]);
  });

  it("meldet je Satz geänderte Stunden, einen geänderten Satz und eine fehlende Position", () => {
    expect(timesheetMismatches(entries, [std(9500, 1500), std(11_000, 500)])).toEqual([
      { rateCents: 9500, entries: 1667, invoiced: 1500 },
      { rateCents: 12_000, entries: 1000, invoiced: 0 },
    ]);
    // Eine Position in Tagen zum selben Preis ist keine Stundenposition
    expect(timesheetMismatches([{ minutes: 60, hourlyRateCents: 9500 }], [{ unit: "Tag", unitPrice: 9500, quantity: 1000 }])).toEqual([
      { rateCents: 9500, entries: 1000, invoiced: 0 },
    ]);
  });

  it("Einträge ohne Satz zählen nicht", () => {
    expect(timesheetMismatches([{ minutes: 60, hourlyRateCents: null }], [])).toEqual([]);
  });
});

describe("Uhrzeiten eines Eintrags (#2572)", () => {
  it.each([
    ["9:00", 540],
    ["09:00", 540],
    ["9.30", 570],
    ["930", 570],
    ["0930", 570],
    ["9", 540],
    [" 17:45 ", 1065],
    ["0:00", 0],
    ["23:59", 1439],
  ])("liest %s", (text, minutes) => {
    expect(parseClockTime(text)).toBe(minutes);
  });

  it.each(["", "24:00", "9:60", "9:5", "-1:00", "neun", "9,5", "12345"])("lehnt %s ab", (text) => {
    expect(parseClockTime(text)).toBeNull();
  });

  it("zeigt Von und Bis mit Halbgeviertstrich", () => {
    expect(formatTimeRange(540, 630)).toBe("9:00–10:30");
    expect(formatTimeRange(0, 1439)).toBe("0:00–23:59");
  });

  it("ohne Uhrzeit nichts", () => {
    expect(formatTimeRange(null, null)).toBe("");
    expect(formatTimeRange(undefined, undefined)).toBe("");
  });
});

describe("billingPreview mit Artikel (#2920)", () => {
  const eintrag = (minutes: number, hourlyRateCents: number, articleId: string | null = null, discount: Discount | null = null) => ({
    workedOn: "2026-03-02",
    minutes,
    billableMinutes: null,
    nonBillable: false,
    hourlyRateCents,
    project: "",
    articleId,
    discount,
  });

  it("bildet je Artikel eine Position, Einträge ohne Artikel je Satz", () => {
    const preview = billingPreview([eintrag(390, 12_000, "beratung"), eintrag(600, 9_500, "software"), eintrag(240, 9_500, "software"), eintrag(60, 9_500)]);
    expect(preview.lines.map((l) => [l.articleId ?? null, l.quantity, l.rateCents, l.net])).toEqual([
      ["software", 14_000, 9_500, 133_000],
      [null, 1000, 9_500, 9_500],
      ["beratung", 6500, 12_000, 78_000],
    ]);
    expect(preview.net).toBe(220_500);
  });

  it("rechnet den Rabatt des Kunden in den Betrag: Prozent auf die Zeile, fester Betrag je Stunde", () => {
    const preview = billingPreview([
      eintrag(120, 10_000, "prozent", { kind: "prozent", value: 1000 }),
      eintrag(90, 10_000, "betrag", { kind: "betrag", value: 500 }),
    ]);
    expect(Object.fromEntries(preview.lines.map((l) => [l.articleId, [l.discount, l.net]]))).toEqual({
      prozent: [{ kind: "prozent", value: 1000 }, 18_000],
      betrag: [{ kind: "betrag", value: 750 }, 14_250],
    });
  });
});

describe("timesheetMismatches mit Artikel (#2920)", () => {
  const eintrag = (minutes: number, billedDescription: string | null) => ({ minutes, hourlyRateCents: 9_500, billedDescription });
  const zeile = (quantity: number, description: string) => ({ unit: "Std.", unitPrice: 9_500, quantity, description });
  const eintraege = [eintrag(60, "Beratung"), eintrag(120, "Software"), eintrag(60, null)];

  it("unterscheidet Artikel mit gleichem Preis nach der Bezeichnung", () => {
    expect(timesheetMismatches(eintraege, [zeile(1000, "Beratung"), zeile(2000, "Software"), zeile(1000, "Leistungen")])).toEqual([]);
    // Stunden von einem Artikel zum anderen verschoben: die Summe zum Preis stimmt, die Zuordnung nicht
    expect(timesheetMismatches(eintraege, [zeile(2000, "Beratung"), zeile(1000, "Software"), zeile(1000, "Leistungen")])).toEqual([
      { rateCents: 9_500, description: "Beratung", entries: 1000, invoiced: 2000 },
      { rateCents: 9_500, description: "Software", entries: 2000, invoiced: 1000 },
    ]);
  });

  it("meldet Stunden ohne Artikel, die auf einen Artikel umgebucht sind", () => {
    expect(timesheetMismatches(eintraege, [zeile(2000, "Beratung"), zeile(2000, "Software")])).toEqual([
      { rateCents: 9_500, description: "Beratung", entries: 1000, invoiced: 2000 },
    ]);
  });

  it.each(["Leistungen", "Services"])("lässt unter „%s“ auch die Stunden ohne Artikel zu, wenn ein Artikel so heißt", (titel) => {
    expect(timesheetMismatches([eintrag(60, titel), eintrag(120, null)], [zeile(1000, titel), zeile(2000, titel)])).toEqual([]);
  });

  it("lässt bei nur einem Artikel zum Preis eine geänderte Bezeichnung zu", () => {
    expect(timesheetMismatches([eintrag(60, "Beratung")], [zeile(1000, "Beratung März")])).toEqual([]);
  });
});
