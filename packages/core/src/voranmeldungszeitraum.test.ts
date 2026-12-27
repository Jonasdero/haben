import { describe, expect, it } from "vitest";
import {
  filingPeriodOfMonth,
  filingPeriodsOfYear,
  frequencyAt,
  latestEndedPeriod,
  laufenderZeitraum,
  openFilingPeriods,
  periodMatchesFrequency,
  recentFilingPeriods,
  standardPeriodImJahr,
  suggestFrequency,
  zaehlendeZeitraeume,
  zeitraumZaehlt,
  type VatFrequencySetting,
} from "./voranmeldungszeitraum.ts";

const quartal2026: VatFrequencySetting[] = [{ year: 2026, fromMonth: 1, frequency: "vierteljaehrlich" }];

describe("laufenderZeitraum", () => {
  it("nimmt Monat oder Quartal nach der Einstellung", () => {
    expect(laufenderZeitraum([], { year: 2026, month: 5 })).toEqual({ year: 2026, month: 5 });
    expect(laufenderZeitraum(quartal2026, { year: 2026, month: 5 })).toEqual(filingPeriodOfMonth({ year: 2026, month: 5 }, "vierteljaehrlich"));
  });

  it("bleibt ohne Voranmeldung im laufenden Jahr, statt den letzten Zeitraum davor zu nehmen (#3656)", () => {
    const befreit: VatFrequencySetting[] = [
      { year: 2025, fromMonth: 1, frequency: "vierteljaehrlich" },
      { year: 2026, fromMonth: 1, frequency: "keine" },
    ];
    expect(laufenderZeitraum(befreit, { year: 2026, month: 1 })).toEqual({ year: 2026, month: 1 });
    expect(laufenderZeitraum(befreit, { year: 2026, month: 12 })).toEqual({ year: 2026, month: 12 });
  });
});

describe("frequencyAt", () => {
  it("ohne Einstellung monatlich, wie bisher", () => {
    expect(frequencyAt([], { year: 2026, month: 5 })).toBe("monatlich");
  });
  it("gilt ab dem Jahr und wird in Folgejahre übernommen", () => {
    expect(frequencyAt(quartal2026, { year: 2025, month: 12 })).toBe("monatlich");
    expect(frequencyAt(quartal2026, { year: 2026, month: 1 })).toBe("vierteljaehrlich");
    expect(frequencyAt(quartal2026, { year: 2027, month: 6 })).toBe("vierteljaehrlich");
  });
  it("Wechsel im Jahr ab einem Quartal, etwa wenn das Finanzamt ihn festlegt", () => {
    const settings: VatFrequencySetting[] = [...quartal2026, { year: 2026, fromMonth: 7, frequency: "monatlich" }];
    expect(frequencyAt(settings, { year: 2026, month: 6 })).toBe("vierteljaehrlich");
    expect(frequencyAt(settings, { year: 2026, month: 7 })).toBe("monatlich");
    expect(filingPeriodsOfYear(settings, 2026)).toEqual([
      { year: 2026, month: 41 },
      { year: 2026, month: 42 },
      ...[7, 8, 9, 10, 11, 12].map((month) => ({ year: 2026, month })),
    ]);
  });
  it("die letzte Einstellung bis zum Monat, unabhängig von der Reihenfolge der Liste; bei gleichem Beginn die erste", () => {
    const settings: VatFrequencySetting[] = [
      { year: 2026, fromMonth: 7, frequency: "monatlich" },
      { year: 2027, fromMonth: 1, frequency: "keine" },
      ...quartal2026,
    ];
    expect(frequencyAt(settings, { year: 2026, month: 8 })).toBe("monatlich");
    expect(frequencyAt(settings, { year: 2026, month: 6 })).toBe("vierteljaehrlich");
    const gleich: VatFrequencySetting[] = [...quartal2026, { year: 2026, fromMonth: 1, frequency: "keine" }];
    expect(frequencyAt(gleich, { year: 2026, month: 3 })).toBe("vierteljaehrlich");
  });
});

describe("Zeiträume", () => {
  it("Monat zum Quartal, befreit ohne Zeitraum", () => {
    expect(filingPeriodOfMonth({ year: 2026, month: 8 }, "vierteljaehrlich")).toEqual({ year: 2026, month: 43 });
    expect(filingPeriodOfMonth({ year: 2026, month: 8 }, "monatlich")).toEqual({ year: 2026, month: 8 });
    expect(filingPeriodOfMonth({ year: 2026, month: 8 }, "keine")).toBeNull();
  });
  it("alle Zeiträume eines Jahres", () => {
    expect(filingPeriodsOfYear(quartal2026, 2026).map((p) => p.month)).toEqual([41, 42, 43, 44]);
    expect(filingPeriodsOfYear([], 2026)).toHaveLength(12);
    expect(filingPeriodsOfYear([{ year: 2026, fromMonth: 1, frequency: "keine" }], 2026)).toEqual([]);
  });
  it("passt der Zeitraum zur Einstellung?", () => {
    expect(periodMatchesFrequency(quartal2026, { year: 2026, month: 43 })).toBe(true);
    expect(periodMatchesFrequency(quartal2026, { year: 2026, month: 8 })).toBe(false);
    expect(periodMatchesFrequency([], { year: 2026, month: 43 })).toBe(false);
    expect(periodMatchesFrequency([], { year: 2026, month: 8 })).toBe(true);
  });
  it("Auswahl der letzten Zeiträume, neueste zuerst", () => {
    const wechsel: VatFrequencySetting[] = [{ year: 2026, fromMonth: 1, frequency: "vierteljaehrlich" }];
    expect(recentFilingPeriods(wechsel, { year: 2026, month: 2 }, 4)).toEqual([
      { year: 2026, month: 41 },
      { year: 2025, month: 12 },
      { year: 2025, month: 11 },
    ]);
    expect(recentFilingPeriods([{ year: 2026, fromMonth: 1, frequency: "keine" }], { year: 2026, month: 3 }, 3)).toEqual([]);
  });
  it("zuletzt abgelaufener Zeitraum", () => {
    expect(latestEndedPeriod([], { year: 2026, month: 11 })).toEqual({ year: 2026, month: 10 });
    // Im November ist das 4. Quartal noch nicht vorbei: das 3. ist abzugeben
    expect(latestEndedPeriod(quartal2026, { year: 2026, month: 11 })).toEqual({ year: 2026, month: 43 });
    expect(latestEndedPeriod(quartal2026, { year: 2027, month: 1 })).toEqual({ year: 2026, month: 44 });
    // Im Januar nach dem Wechsel von monatlich auf vierteljährlich: der Dezember
    expect(latestEndedPeriod([{ year: 2027, fromMonth: 1, frequency: "vierteljaehrlich" }], { year: 2027, month: 2 })).toEqual({ year: 2026, month: 12 });
    // Befreit: der letzte Zeitraum davor, nach zwei Jahren keiner mehr
    const befreit: VatFrequencySetting[] = [{ year: 2026, fromMonth: 1, frequency: "keine" }];
    expect(latestEndedPeriod(befreit, { year: 2026, month: 5 })).toEqual({ year: 2025, month: 12 });
    expect(latestEndedPeriod(befreit, { year: 2028, month: 5 })).toBeNull();
  });
  it("zuletzt abgelaufener Zeitraum: genau 24 Monate zurück", () => {
    const befreit: VatFrequencySetting[] = [{ year: 2026, fromMonth: 1, frequency: "keine" }];
    expect(latestEndedPeriod(befreit, { year: 2027, month: 12 })).toEqual({ year: 2025, month: 12 });
    expect(latestEndedPeriod(befreit, { year: 2028, month: 1 })).toBeNull();
  });
  it("ohne Anzahl die Zeiträume der letzten 13 Monate, über den Jahreswechsel", () => {
    expect(recentFilingPeriods([], { year: 2026, month: 2 })).toEqual([
      { year: 2026, month: 2 },
      { year: 2026, month: 1 },
      ...[12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((month) => ({ year: 2025, month })),
    ]);
  });
});

describe("suggestFrequency (§ 18 Abs. 2 UStG)", () => {
  const basis = { year: 2027, firstActivity: "2020-01" };
  it("mehr als 9.000 € Steuer im Vorjahr: monatlich", () => {
    expect(suggestFrequency({ ...basis, previousYearTax: 900_001 })?.frequency).toBe("monatlich");
  });
  it("genau 9.000 €: vierteljährlich", () => {
    expect(suggestFrequency({ ...basis, previousYearTax: 900_000 })?.frequency).toBe("vierteljaehrlich");
  });
  it("bis 2.000 €: Befreiung möglich", () => {
    const suggestion = suggestFrequency({ ...basis, previousYearTax: 200_000 });
    expect(suggestion?.frequency).toBe("keine");
    expect(suggestion?.reason).toContain("§ 18 Abs. 2 Satz 3 UStG");
    expect(suggestFrequency({ ...basis, previousYearTax: 200_001 })?.frequency).toBe("vierteljaehrlich");
  });
  it("Überschuss über 9.000 €: Hinweis auf die Wahl nach § 18 Abs. 2a", () => {
    expect(suggestFrequency({ ...basis, previousYearTax: -1_000_000 })?.reason).toContain("§ 18 Abs. 2a UStG");
  });
  it("bis 2024 die Grenzen 7.500 € und 1.000 € (vor dem Bürokratieentlastungsgesetz IV)", () => {
    const vorher = { year: 2024, firstActivity: "2015-01" };
    expect(suggestFrequency({ ...vorher, previousYearTax: 800_000 })?.frequency).toBe("monatlich");
    expect(suggestFrequency({ ...vorher, previousYearTax: 750_000 })?.frequency).toBe("vierteljaehrlich");
    expect(suggestFrequency({ ...vorher, previousYearTax: 150_000 })?.frequency).toBe("vierteljaehrlich");
    expect(suggestFrequency({ ...vorher, previousYearTax: 100_000 })?.frequency).toBe("keine");
  });
  it("ohne Zahlen kein Vorschlag", () => {
    expect(suggestFrequency({ ...basis, previousYearTax: null })).toBeNull();
  });
  it("Neugründung ab 2027: im Gründungs- und im Folgejahr monatlich (Satz 4)", () => {
    expect(suggestFrequency({ year: 2027, previousYearTax: 10_000, firstActivity: "2026-09" })?.frequency).toBe("monatlich");
    expect(suggestFrequency({ year: 2027, previousYearTax: null, firstActivity: "2027-02" })?.frequency).toBe("monatlich");
  });
  it("Neugründung 2021–2026: Vorjahressteuer auf ein Jahr hochgerechnet (Satz 6)", () => {
    // 3.000 € in vier Monaten (September bis Dezember 2025) → 9.000 € im Jahr: vierteljährlich
    const quarterly = suggestFrequency({ year: 2026, previousYearTax: 300_000, firstActivity: "2025-09" });
    expect(quarterly?.frequency).toBe("vierteljaehrlich");
    expect(quarterly?.reason).toContain("4 Monate");
    expect(suggestFrequency({ year: 2026, previousYearTax: 300_001, firstActivity: "2025-09" })?.frequency).toBe("monatlich");
    // Im Gründungsjahr zählt die voraussichtliche Steuer, die Haben nicht kennt
    expect(suggestFrequency({ year: 2026, previousYearTax: null, firstActivity: "2026-03" })).toBeNull();
  });
  it.each([
    // [Jahr, Gründung, hochgerechnet höchstens die Befreiungsgrenze: Steuer im Vorjahr]
    [2021, "2020-01", 100_000],
    [2024, "2023-01", 100_000],
    [2025, "2024-07", 100_000],
    [2026, "2025-03", 0],
    [2026, "2025-01", 200_000],
    [2026, "2025-09", -50_000],
  ])("Jahr %s, Gründung %s: im Folgejahr keine Befreiung (Abschn. 18.7 Abs. 5 UStAE)", (year, firstActivity, previousYearTax) => {
    const vorschlag = suggestFrequency({ year, previousYearTax, firstActivity });
    expect(vorschlag?.frequency).toBe("vierteljaehrlich");
    expect(vorschlag?.reason).toContain("keine Befreiung (Abschn. 18.7 Abs. 5 UStAE)");
  });
  it("Überschuss über 9.000 € im Jahr nach der Gründung: Hinweis auf die Wahl nach § 18 Abs. 2a bleibt", () => {
    const vorschlag = suggestFrequency({ year: 2026, previousYearTax: -1_000_000, firstActivity: "2025-01" });
    expect(vorschlag?.frequency).toBe("vierteljaehrlich");
    expect(vorschlag?.reason).toContain("§ 18 Abs. 2a UStG");
  });
  it("älterer Betrieb (zwei Jahre nach der Gründung): Befreiung wie bisher möglich", () => {
    expect(suggestFrequency({ year: 2026, previousYearTax: 200_000, firstActivity: "2024-12" })?.frequency).toBe("keine");
    expect(suggestFrequency({ year: 2022, previousYearTax: 100_000, firstActivity: "2020-03" })?.frequency).toBe("keine");
    expect(suggestFrequency({ year: 2026, previousYearTax: 200_000, firstActivity: null })?.frequency).toBe("keine");
  });
  describe("Kleinunternehmer (#4038): nicht wie eine Neugründung (Abschn. 18.7 Abs. 1 Satz 4 UStAE)", () => {
    const ku = { kleinunternehmer: true, previousYearTax: 0 };
    it.each([
      [2020, "2019-06"],
      [2027, "2026-11"],
      [2028, "2027-01"],
    ])("Jahr %s, Gründung %s, 0 € Steuer: vierteljährlich statt monatlich", (year, firstActivity) => {
      expect(suggestFrequency({ ...ku, kleinunternehmer: false, year, firstActivity })?.frequency).toBe("monatlich");
      const vorschlag = suggestFrequency({ ...ku, year, firstActivity })!;
      expect(vorschlag.frequency).toBe("vierteljaehrlich");
      expect(vorschlag.reason).toContain("§ 18 Abs. 4a UStG");
      expect(vorschlag.reason).toContain("Abschn. 18.7 Abs. 1 Satz 4 UStAE");
    });
    it("es zählen die Beträge des Vorjahres ohne Hochrechnung, denn Satz 6 gilt nur 2021 bis 2026", () => {
      // 1.500 € in vier Monaten: hochgerechnet wären es 4.500 €
      const vorschlag = (previousYearTax: number) => suggestFrequency({ ...ku, year: 2027, firstActivity: "2026-09", previousYearTax });
      expect(vorschlag(150_000)?.reason).toContain("§ 18 Abs. 4a UStG");
      expect(vorschlag(150_000)?.reason).toContain("Steuer 2026: 1.500 €");
      expect(vorschlag(200_001)?.reason).toContain("§ 18 Abs. 2 Satz 1 UStG");
      expect(vorschlag(900_001)?.frequency).toBe("monatlich");
      expect(vorschlag(900_001)?.reason).toContain("§ 18 Abs. 2 Satz 2 UStG");
    });
    it.each([
      [2021, "2020-03"],
      [2026, "2025-03"],
    ])("Jahr %s, Gründung %s: bleibt vierteljährlich (Abschn. 18.7 Abs. 5 Satz 3 UStAE)", (year, firstActivity) => {
      const basis = { ...ku, year, firstActivity };
      expect(suggestFrequency(basis)?.frequency).toBe("vierteljaehrlich");
      expect(suggestFrequency(basis)).toEqual(suggestFrequency({ ...basis, kleinunternehmer: false }));
    });
    it("im Gründungsjahr und ohne Buchungen im Vorjahr kein Vorschlag", () => {
      expect(suggestFrequency({ ...ku, year: 2027, firstActivity: "2027-02" })).toBeNull();
      expect(suggestFrequency({ ...ku, year: 2027, firstActivity: "2026-02", previousYearTax: null })).toBeNull();
    });
    // Befreit nähme Haben die Voranmeldung nicht an, die für Steuer nach § 13b UStG trotzdem nötig ist
    it.each([
      [2027, "2020-01"],
      [2026, "2020-01"],
      [2024, null],
    ])("älterer Betrieb, Jahr %s, Beginn %s: vierteljährlich statt befreit", (year, firstActivity) => {
      const basis = { ...ku, year, firstActivity };
      expect(suggestFrequency({ ...basis, kleinunternehmer: false })?.frequency).toBe("keine");
      expect(suggestFrequency(basis)?.frequency).toBe("vierteljaehrlich");
      expect(suggestFrequency(basis)?.reason).not.toContain("Abschn. 18.7");
    });
    it.each([200_001, 900_001])("älterer Betrieb mit %s Cent Steuer: derselbe Vorschlag wie ohne Kleinunternehmer", (previousYearTax) => {
      const basis = { ...ku, year: 2027, firstActivity: "2020-01", previousYearTax };
      expect(suggestFrequency(basis)).toEqual(suggestFrequency({ ...basis, kleinunternehmer: false }));
    });
    it("Buchungen erst nach der Gründung: als unvollständig gekennzeichnet, ohne Hochrechnung", () => {
      const vorschlag = suggestFrequency({ ...ku, year: 2027, firstActivity: "2026-03", firstEntry: "2026-07" });
      expect(vorschlag?.unvollstaendig).toContain("Fiel davor Steuer an, rechne sie hinzu.");
    });
  });
  describe("Jahr des Wechsels vom Kleinunternehmer zur Regelbesteuerung (#4093): keine Befreiung (Abschn. 18.2 Abs. 2 Satz 3 UStAE)", () => {
    const wechsel = { previousYearTax: 0, firstActivity: "2020-01", wechselVomKleinunternehmer: true };
    it.each([
      [2025, 0],
      [2026, 200_000],
      [2027, 0],
    ])("Jahr %s, %s Cent Steuer: vierteljährlich statt befreit, mit Quelle", (year, previousYearTax) => {
      const basis = { ...wechsel, year, previousYearTax };
      expect(suggestFrequency({ ...basis, wechselVomKleinunternehmer: false })?.frequency).toBe("keine");
      expect(suggestFrequency(basis)?.frequency).toBe("vierteljaehrlich");
      expect(suggestFrequency(basis)?.reason).toContain("Abschn. 18.2 Abs. 2 Satz 3 UStAE");
    });
    it("Beginn unbekannt: ebenso vierteljährlich", () => {
      expect(suggestFrequency({ ...wechsel, year: 2026, firstActivity: null })?.frequency).toBe("vierteljaehrlich");
    });
    it.each([200_001, 900_000, 900_001])("mit %s Cent Steuer: derselbe Vorschlag wie ohne Wechsel", (previousYearTax) => {
      const basis = { ...wechsel, year: 2026, previousYearTax };
      expect(suggestFrequency(basis)).toEqual(suggestFrequency({ ...basis, wechselVomKleinunternehmer: false }));
    });
    it("Überschuss über 9.000 €: monatlich bleibt wählbar", () => {
      expect(suggestFrequency({ ...wechsel, year: 2026, previousYearTax: -900_001 })?.reason).toContain("§ 18 Abs. 2a UStG");
      expect(suggestFrequency({ ...wechsel, year: 2026, previousYearTax: -900_000 })?.reason).not.toContain("§ 18 Abs. 2a UStG");
    });
    it("unvollständige Bücher: Die Grenze, ab der monatlich gilt, steht im Hinweis; die für die Befreiung zählt nicht", () => {
      const basis = { ...wechsel, year: 2026, firstEntry: "2025-07" };
      expect(suggestFrequency(basis)?.unvollstaendig).toContain("rechne sie hinzu; über 9.000 € im Jahr gilt monatlich.");
      expect(suggestFrequency({ ...basis, wechselVomKleinunternehmer: false })?.unvollstaendig).toContain("über 2.000 € im Jahr gilt vierteljährlich");
    });
    it("bis 2024 stand der Fall nicht im Erlass: Befreiung wie bisher möglich", () => {
      expect(suggestFrequency({ ...wechsel, year: 2024 })?.frequency).toBe("keine");
    });
    it.each([
      [2026, "2025-03"],
      [2027, "2026-03"],
    ])("Jahr %s, Gründung %s: Die Regel für Neugründungen geht vor", (year, firstActivity) => {
      const basis = { ...wechsel, year, firstActivity };
      expect(suggestFrequency(basis)).toEqual(suggestFrequency({ ...basis, wechselVomKleinunternehmer: false }));
    });
  });
  it("Beginn erst nach dem Jahr: kein Vorschlag", () => {
    expect(suggestFrequency({ year: 2027, previousYearTax: null, firstActivity: "2028-01" })).toBeNull();
    // Buchungen vor dem Gründungsdatum: das Vorjahr war keine Tätigkeit, die sich hochrechnen ließe
    expect(suggestFrequency({ year: 2026, previousYearTax: 300_000, firstActivity: "2027-03" })).toBeNull();
  });

  describe("Buchungen erst nach dem Beginn der Tätigkeit (#3892)", () => {
    const hinweis = (basis: Parameters<typeof suggestFrequency>[0]) => suggestFrequency(basis)?.unvollstaendig;
    it("älterer Betrieb, in Haben ab Juli des Vorjahres: Vorschlag als unvollständig gekennzeichnet", () => {
      const basis = { year: 2027, previousYearTax: 380_000, firstActivity: "2019-04", firstEntry: "2026-07" };
      const erwartet = "Unvollständig: In Haben stehen Buchungen erst ab Juli 2026. Fiel davor Steuer an, rechne sie hinzu.";
      expect(suggestFrequency(basis)).toMatchObject({ frequency: "vierteljaehrlich", unvollstaendig: erwartet });
      // Eröffnung mitten im Jahr (Wirtschaftsjahr ab Juli), Beginn unbekannt
      expect(hinweis({ ...basis, firstActivity: null })).toBe(erwartet);
    });
    it("Befreiung möglich, aber unvollständig: nennt die Grenzen des Jahres, ab denen sie entfällt", () => {
      const basis = { year: 2027, previousYearTax: 26_800, firstActivity: "2019-04", firstEntry: "2026-11" };
      expect(suggestFrequency(basis)?.frequency).toBe("keine");
      expect(hinweis(basis)).toContain("rechne sie hinzu; über 2.000 € im Jahr gilt vierteljährlich, über 9.000 € monatlich.");
      expect(hinweis({ ...basis, year: 2024, firstEntry: "2023-11" })).toContain("über 1.000 € im Jahr gilt vierteljährlich, über 7.500 € monatlich.");
    });
    it("Gründung im Vorjahr vor der ersten Buchung: ab der Gründung hochgerechnet, fehlende Steuer gehört davor", () => {
      // 3.000 € × 12 / 10 Monate = 3.600 €
      const vorschlag = suggestFrequency({ year: 2026, previousYearTax: 300_000, firstActivity: "2025-03", firstEntry: "2025-05" });
      expect(vorschlag?.reason).toContain("(10 Monate): 3.600 €");
      expect(vorschlag?.unvollstaendig).toBe(
        "Unvollständig: In Haben stehen Buchungen erst ab Mai 2025. Fiel davor Steuer an, rechne sie vor der Hochrechnung auf das Jahr hinzu.",
      );
    });
    it("Buchungen ab Januar des Vorjahres, ab dem Beginn oder früher: vollständig", () => {
      const vollstaendig = [
        { year: 2027, firstActivity: "2019-04", firstEntry: "2026-01" },
        { year: 2027, firstActivity: null, firstEntry: "2025-07" },
        { year: 2026, firstActivity: "2025-09", firstEntry: "2025-09" },
        { year: 2026, firstActivity: "2025-09", firstEntry: "2025-04" },
      ];
      for (const basis of vollstaendig) expect(hinweis({ ...basis, previousYearTax: 380_000 })).toBeNull();
    });
    it("monatlich nach Satz 4 hängt nicht an der Steuer: kein Hinweis", () => {
      const vorschlag = suggestFrequency({ year: 2027, previousYearTax: 10_000, firstActivity: "2026-03", firstEntry: "2026-07" });
      expect(vorschlag?.reason).toContain("Tätigkeit 2026 aufgenommen");
      expect(vorschlag?.unvollstaendig).toBeNull();
    });
  });
});

/** Erster Buchungsmonat in den Tests, wo er keine Rolle spielt: vor allen Zeiträumen */
const vonAnfang = { year: 2024, month: 1 };

describe("zaehlendeZeitraeume und zeitraumZaehlt (#2103)", () => {
  it("monatlich: jeder Monat ab dem ersten Buchungsmonat bis vor `bis`, älteste zuerst", () => {
    expect(zaehlendeZeitraeume([], { year: 2025, month: 12 }, { year: 2026, month: 3 })).toEqual([
      { year: 2025, month: 12 },
      { year: 2026, month: 1 },
      { year: 2026, month: 2 },
    ]);
  });

  it("vierteljährlich: ein Quartal zählt, wenn sein letzter Monat ab dem ersten Buchungsmonat liegt, wie bei den Fristen", () => {
    // Erste Buchung im Februar: das erste Quartal zählt (endet im März), Q3 läuft im Oktober noch nicht ab
    expect(zaehlendeZeitraeume(quartal2026, { year: 2026, month: 2 }, { year: 2026, month: 10 })).toEqual([
      { year: 2026, month: 41 },
      { year: 2026, month: 42 },
      { year: 2026, month: 43 },
    ]);
    expect(zeitraumZaehlt(quartal2026, { year: 2026, month: 4 }, { year: 2026, month: 41 }, false)).toBe(false);
  });

  it("ohne Kleinunternehmer-Monate (Stand am Ende des Zeitraums) und ohne befreite Monate", () => {
    const befreitAbJuli: VatFrequencySetting[] = [{ year: 2026, fromMonth: 7, frequency: "keine" }];
    const kleinunternehmerBisMaerz = (letzterMonat: { year: number; month: number }) => letzterMonat.year === 2026 && letzterMonat.month <= 3;
    expect(zaehlendeZeitraeume(befreitAbJuli, { year: 2026, month: 1 }, { year: 2026, month: 11 }, kleinunternehmerBisMaerz)).toEqual([
      { year: 2026, month: 4 },
      { year: 2026, month: 5 },
      { year: 2026, month: 6 },
    ]);
    expect(zeitraumZaehlt(befreitAbJuli, vonAnfang, { year: 2026, month: 8 }, false)).toBe(false);
    expect(zeitraumZaehlt([], vonAnfang, { year: 2026, month: 3 }, true)).toBe(false);
  });

  it("ein Zeitraum, der nicht zur Einstellung passt, zählt nicht", () => {
    expect(zeitraumZaehlt(quartal2026, vonAnfang, { year: 2026, month: 5 }, false)).toBe(false);
    expect(zeitraumZaehlt(quartal2026, vonAnfang, { year: 2026, month: 42 }, false)).toBe(true);
  });
});

describe("openFilingPeriods: der älteste offene Zeitraum, den /umsatzsteuer öffnet", () => {
  const openFilingPeriod = (...args: Parameters<typeof openFilingPeriods>) => openFilingPeriods(...args)[0] ?? null;

  it("Quartal, im Oktober sind Q4/2025 und Q1/Q2/2026 abgegeben: Q3 ist dran, nicht das laufende Q4", () => {
    // Der Fall aus #1102: der laufende Zeitraum ist nie abzugeben (§ 18 Abs. 1 UStG); erste Buchung im Oktober 2025
    const ergebnis = openFilingPeriod(
      quartal2026,
      { year: 2026, month: 10 },
      [
        { year: 2025, month: 10 },
        { year: 2025, month: 11 },
        { year: 2025, month: 12 },
        { year: 2026, month: 41 },
        { year: 2026, month: 42 },
      ],
      { year: 2025, month: 10 },
    );
    expect(ergebnis).toEqual({ year: 2026, month: 43 });
  });

  it("Quartal, alle abgelaufenen Zeiträume abgegeben: null", () => {
    // Am 5. Oktober sind Q1 bis Q3/2026 abgegeben; Q4 läuft noch, also gibt es nichts zu öffnen
    expect(
      openFilingPeriod(
        quartal2026,
        { year: 2026, month: 10 },
        [
          { year: 2026, month: 41 },
          { year: 2026, month: 42 },
          { year: 2026, month: 43 },
        ],
        { year: 2026, month: 1 },
      ),
    ).toBeNull();
  });

  it("Quartal über den Jahreswechsel: das offene Q4 des Vorjahrs bleibt dran", () => {
    const ergebnis = openFilingPeriod(
      quartal2026,
      { year: 2027, month: 2 },
      [
        { year: 2026, month: 41 },
        { year: 2026, month: 42 },
        { year: 2026, month: 43 },
      ],
      { year: 2026, month: 1 },
    );
    expect(ergebnis).toEqual({ year: 2026, month: 44 });
  });

  it("monatlich: der älteste offene Monat, nicht der letzte", () => {
    const monatlich: VatFrequencySetting[] = [{ year: 2026, fromMonth: 1, frequency: "monatlich" }];
    // November 2025 bis Oktober 2026, alles abgegeben außer September 2026
    const abgegeben = [
      ...Array.from({ length: 2 }, (_, i) => ({ year: 2025, month: 11 + i })),
      ...Array.from({ length: 10 }, (_, i) => ({ year: 2026, month: 1 + i })).filter((p) => p.month !== 9),
    ];
    expect(openFilingPeriod(monatlich, { year: 2026, month: 11 }, abgegeben, { year: 2025, month: 11 })).toEqual({ year: 2026, month: 9 });
  });

  it("monatlich, alles abgegeben: null", () => {
    const monatlich: VatFrequencySetting[] = [{ year: 2026, fromMonth: 1, frequency: "monatlich" }];
    const alle = [
      ...Array.from({ length: 2 }, (_, i) => ({ year: 2025, month: 11 + i })),
      ...Array.from({ length: 10 }, (_, i) => ({ year: 2026, month: 1 + i })),
    ];
    expect(openFilingPeriod(monatlich, { year: 2026, month: 11 }, alle, { year: 2025, month: 11 })).toBeNull();
  });

  it("ohne Voranmeldungspflicht gibt es nichts zu öffnen", () => {
    const befreit: VatFrequencySetting[] = [{ year: 2026, fromMonth: 1, frequency: "keine" }];
    expect(openFilingPeriod(befreit, { year: 2026, month: 11 }, [], { year: 2026, month: 1 })).toBeNull();
  });

  it("ohne Abgabe in Haben: der älteste Zeitraum ab dem ersten Buchungsmonat, wie bei den Fristen (#2103)", () => {
    // Vorher der zuletzt abgelaufene; die Fristen nannten die älteren schon überfällig, /umsatzsteuer öffnete sie nicht
    expect(openFilingPeriod([], { year: 2026, month: 11 }, [], { year: 2025, month: 12 })).toEqual({ year: 2025, month: 12 });
    expect(openFilingPeriod(quartal2026, { year: 2026, month: 11 }, [], { year: 2026, month: 5 })).toEqual({ year: 2026, month: 42 });
  });

  it("Gründung im Juli, erste Buchung im Juli, vierteljährlich ab Juli, Q3 abgegeben: nichts offen, nicht Januar", () => {
    const abJuli: VatFrequencySetting[] = [{ year: 2026, fromMonth: 7, frequency: "vierteljaehrlich" }];
    expect(openFilingPeriod(abJuli, { year: 2026, month: 11 }, [{ year: 2026, month: 43 }], { year: 2026, month: 7 })).toBeNull();
    expect(openFilingPeriod(abJuli, { year: 2027, month: 2 }, [{ year: 2026, month: 43 }], { year: 2026, month: 7 })).toEqual({ year: 2026, month: 44 });
  });

  it("die erste Abgabe in Haben zählt nicht mehr als Beginn: Januar fehlt, auch wenn erst ab Mai abgegeben ist", () => {
    const monatlich: VatFrequencySetting[] = [{ year: 2026, fromMonth: 1, frequency: "monatlich" }];
    const abgegeben = [5, 7, 8, 9, 10].map((month) => ({ year: 2026, month }));
    expect(openFilingPeriod(monatlich, { year: 2026, month: 11 }, abgegeben, { year: 2026, month: 1 })).toEqual({ year: 2026, month: 1 });
    // Erste Buchung im Mai: dann Juni
    expect(openFilingPeriod(monatlich, { year: 2026, month: 11 }, abgegeben, { year: 2026, month: 5 })).toEqual({ year: 2026, month: 6 });
  });

  it("Monate als Kleinunternehmer zählen nicht, wie bei den Fristen", () => {
    const kleinunternehmer2025 = (letzterMonat: { year: number }) => letzterMonat.year === 2025;
    expect(openFilingPeriod([], { year: 2026, month: 3 }, [], { year: 2025, month: 1 }, kleinunternehmer2025)).toEqual({ year: 2026, month: 1 });
  });

  it("Rückstand über zwölf Monate: der älteste offene, nicht der älteste der letzten zwölf Monate", () => {
    // Abgegeben Januar 2024 bis Juni 2025, danach nichts; der Rückstand verjährt nicht nach einem Jahr (§ 18 Abs. 1 UStG)
    const monatlich: VatFrequencySetting[] = [{ year: 2024, fromMonth: 1, frequency: "monatlich" }];
    const abgegeben = [2024, 2025].flatMap((year) => Array.from({ length: year === 2024 ? 12 : 6 }, (_, i) => ({ year, month: i + 1 })));
    expect(openFilingPeriod(monatlich, { year: 2026, month: 11 }, abgegeben, vonAnfang)).toEqual({ year: 2025, month: 7 });
  });

  it("Rückstand über mehrere Jahre mit Wechsel monatlich, vierteljährlich, befreit, monatlich: Zeiträume je Einstellung", () => {
    const wechsel: VatFrequencySetting[] = [
      { year: 2024, fromMonth: 1, frequency: "monatlich" },
      { year: 2025, fromMonth: 1, frequency: "vierteljaehrlich" },
      { year: 2026, fromMonth: 1, frequency: "keine" },
      { year: 2027, fromMonth: 4, frequency: "monatlich" },
    ];
    const jahr2024 = Array.from({ length: 12 }, (_, i) => ({ year: 2024, month: i + 1 }));
    const today = { year: 2027, month: 8 };
    expect(openFilingPeriod(wechsel, today, [...jahr2024, { year: 2025, month: 41 }], vonAnfang)).toEqual({ year: 2025, month: 42 });
    const bis2025 = [...jahr2024, ...[41, 42, 43, 44].map((month) => ({ year: 2025, month }))];
    expect(openFilingPeriod(wechsel, today, bis2025, vonAnfang)).toEqual({ year: 2027, month: 4 });
    expect(openFilingPeriod(wechsel, today, [...bis2025, ...[4, 5, 6, 7].map((month) => ({ year: 2027, month }))], vonAnfang)).toBeNull();
  });
});

describe("openFilingPeriods: alle offenen Zeiträume", () => {
  it("nennt jeden abgelaufenen Zeitraum ohne Abgabe, älteste zuerst, den laufenden nicht", () => {
    // Mit Dauerfristverlängerung ist am 5. November der September noch nicht fällig, der Oktober aber schon abgelaufen
    const bisAugust = Array.from({ length: 8 }, (_, i) => ({ year: 2026, month: 1 + i }));
    expect(openFilingPeriods([], { year: 2026, month: 11 }, bisAugust, { year: 2026, month: 1 })).toEqual([
      { year: 2026, month: 9 },
      { year: 2026, month: 10 },
    ]);
    expect(openFilingPeriods(quartal2026, { year: 2026, month: 11 }, [{ year: 2026, month: 41 }], { year: 2026, month: 1 })).toEqual([
      { year: 2026, month: 42 },
      { year: 2026, month: 43 },
    ]);
  });
});

describe("standardPeriodImJahr", () => {
  const heute = { year: 2026, month: 11 };
  it("monatlich: im laufenden Jahr der Vormonat", () => {
    expect(standardPeriodImJahr([], 2026, heute)).toEqual({ year: 2026, month: 10 });
  });
  it("vierteljährlich: im laufenden Jahr das letzte volle Quartal", () => {
    expect(standardPeriodImJahr(quartal2026, 2026, heute)).toEqual({ year: 2026, month: 43 });
  });
  it("in einem vergangenen Jahr das letzte, in einem künftigen das erste Zeitraum des Jahres", () => {
    expect(standardPeriodImJahr(quartal2026, 2025, heute)).toEqual({ year: 2025, month: 12 });
    expect(standardPeriodImJahr(quartal2026, 2027, heute)).toEqual({ year: 2027, month: 41 });
    expect(standardPeriodImJahr(quartal2026, 2026, { year: 2027, month: 1 })).toEqual({ year: 2026, month: 44 });
  });
  it("befreit: wie bei monatlicher Abgabe der Monat", () => {
    const befreit: VatFrequencySetting[] = [{ year: 2026, fromMonth: 1, frequency: "keine" }];
    expect(standardPeriodImJahr(befreit, 2026, heute)).toEqual({ year: 2026, month: 10 });
  });
});
