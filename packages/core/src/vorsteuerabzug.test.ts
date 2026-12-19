import { describe, expect, it } from "vitest";
import { abziehbareSteuerDesSatzes, abziehbarerAnteil, gemischterAbzug, keinGemischterAbzug, uebernommeneAnteile, VOLLER_ABZUG } from "./vorsteuerabzug.ts";

describe("abziehbarerAnteil", () => {
  const regulaer = { kleinunternehmer: false, ohneVorsteuerabzug: false };
  const ohneAbzug = { kleinunternehmer: false, ohneVorsteuerabzug: true };
  const ku = { kleinunternehmer: true, ohneVorsteuerabzug: false };

  it.each([
    { name: "reguläre Firma ohne Angabe: voll", firma: regulaer, amBeleg: null, erwartet: VOLLER_ABZUG },
    { name: "Firma ohne Vorsteuerabzug ohne Angabe: keiner", firma: ohneAbzug, amBeleg: null, erwartet: 0 },
    { name: "Firma ohne Vorsteuerabzug, am Beleg voll gewählt", firma: ohneAbzug, amBeleg: VOLLER_ABZUG, erwartet: VOLLER_ABZUG },
    { name: "reguläre Firma, am Beleg ohne gewählt", firma: regulaer, amBeleg: 0, erwartet: 0 },
    { name: "Kleinunternehmer zieht nie ab, auch gegen die Angabe am Beleg", firma: ku, amBeleg: VOLLER_ABZUG, erwartet: 0 },
  ])("$name", ({ firma, amBeleg, erwartet }) => {
    expect(abziehbarerAnteil(firma, amBeleg)).toBe(erwartet);
  });
});

describe("uebernommeneAnteile (Beleg duplizieren, #1295)", () => {
  const halb = 5_000;
  it.each([
    {
      name: "gebucht mit der Firmenvorgabe: das Duplikat erbt",
      beleg: { gebucht: true, vorsteuerAnteil: VOLLER_ABZUG },
      saetze: [VOLLER_ABZUG],
      vorgabe: VOLLER_ABZUG,
      erwartet: { beleg: null, saetze: [null] },
    },
    {
      name: "gebucht mit Teilabzug: bleibt am Beleg, die Sätze erben ihn",
      beleg: { gebucht: true, vorsteuerAnteil: halb },
      saetze: [halb, halb],
      vorgabe: VOLLER_ABZUG,
      erwartet: { beleg: halb, saetze: [null, null] },
    },
    {
      name: "gebucht, nur ein Satz mit Teilabzug",
      beleg: { gebucht: true, vorsteuerAnteil: VOLLER_ABZUG },
      saetze: [VOLLER_ABZUG, halb],
      vorgabe: VOLLER_ABZUG,
      erwartet: { beleg: null, saetze: [null, halb] },
    },
    {
      name: "Entwurf ohne Angabe, ein Satz gewählt",
      beleg: { gebucht: false, vorsteuerAnteil: null },
      saetze: [null, halb],
      vorgabe: VOLLER_ABZUG,
      erwartet: { beleg: null, saetze: [null, halb] },
    },
    {
      name: "heute Kleinunternehmer, gebucht ohne Abzug: erbt",
      beleg: { gebucht: true, vorsteuerAnteil: 0 },
      saetze: [0],
      vorgabe: 0,
      erwartet: { beleg: null, saetze: [null] },
    },
    {
      // Am gebuchten Beleg nicht von einer eigenen Angabe 0 % zu unterscheiden; der Hinweis am Entwurf lässt ihn prüfen
      name: "als Kleinunternehmer gebucht, heute regelbesteuert: bleibt ohne Abzug",
      beleg: { gebucht: true, vorsteuerAnteil: 0, vorsteuerAbzug: false },
      saetze: [0],
      vorgabe: VOLLER_ABZUG,
      erwartet: { beleg: 0, saetze: [null] },
    },
    {
      // Umgekehrt zum Wechsel aus der Kleinunternehmerregelung: voll gebucht, heute „ohne Vorsteuerabzug“ in den Firmendaten.
      // Der volle Anteil kommt als eigene Angabe mit und geht der Vorgabe vor; der Hinweis am Entwurf lässt ihn prüfen
      name: "voll gebucht, heute ohne Vorsteuerabzug: bleibt voll",
      beleg: { gebucht: true, vorsteuerAnteil: VOLLER_ABZUG },
      saetze: [VOLLER_ABZUG],
      vorgabe: 0,
      erwartet: { beleg: VOLLER_ABZUG, saetze: [null] },
    },
    {
      name: "ältere Buchung ohne Anteil und ohne Abzug: bleibt ohne Abzug",
      beleg: { gebucht: true, vorsteuerAnteil: null, vorsteuerAbzug: false },
      saetze: [null],
      vorgabe: VOLLER_ABZUG,
      erwartet: { beleg: 0, saetze: [null] },
    },
  ])("$name", ({ beleg, saetze, vorgabe, erwartet }) => {
    expect(uebernommeneAnteile(beleg, saetze, vorgabe)).toEqual(erwartet);
  });
});

describe("gemischter Abzug eines Satzes (#484)", () => {
  const zeile = (tax: number, vorsteuerAnteil: number | null, category = "telefon", taxRate = 1900) => ({ category, taxRate, tax, vorsteuerAnteil });
  const gemischt = [zeile(760, VOLLER_ABZUG), zeile(760, 0), zeile(190, null, "privatentnahme")];

  it("erkennt verschiedene Anteile der betrieblichen Zeilen, die Entnahme zählt nicht mit", () => {
    expect(gemischterAbzug(gemischt, 1900)).toEqual({ betrieblich: 1_520, abziehbar: 760 });
    expect(gemischterAbzug([zeile(760, 0), zeile(760, 0), zeile(190, null, "privatentnahme")], 1900)).toBeNull();
    expect(gemischterAbzug([zeile(760, null), zeile(760, null)], 1900)).toBeNull();
    expect(gemischterAbzug([], 1900)).toBeNull();
    // Zu 0 % gibt es keine Vorsteuer, die zu teilen wäre
    expect(gemischterAbzug([zeile(0, VOLLER_ABZUG, "versicherung", 0), zeile(0, 0, "versicherung", 0)], 0)).toBeNull();
  });

  it("lehnt Zeilen mit und ohne festgehaltenen Anteil und Teilanteile im selben Satz ab", () => {
    expect(() => gemischterAbzug([zeile(760, VOLLER_ABZUG), zeile(760, null)], 1900)).toThrow(RangeError);
    expect(() => gemischterAbzug([zeile(760, 5_000), zeile(760, 0)], 1900)).toThrow(RangeError);
  });

  it("zieht je Zeile ab: ganze Steuer = abziehbarer Teil, Teilbetrag anteilig gerundet, Gutschrift gespiegelt", () => {
    expect(abziehbareSteuerDesSatzes(1_520, VOLLER_ABZUG, gemischt, 1900)).toBe(760);
    // Drittel der Steuer: 506,67 -> 507, Spiegelung bei negativer Steuer
    expect(abziehbareSteuerDesSatzes(507, VOLLER_ABZUG, gemischt, 1900)).toBe(254);
    expect(abziehbareSteuerDesSatzes(-507, VOLLER_ABZUG, gemischt, 1900)).toBe(-254);
    expect(abziehbareSteuerDesSatzes(0, VOLLER_ABZUG, [zeile(0, 0), zeile(0, VOLLER_ABZUG)], 1900)).toBe(0);
  });

  it("nimmt ohne gemischte Zeilen den Anteil am Satz wie abziehbareSteuer", () => {
    expect(abziehbareSteuerDesSatzes(1_000, 5_000, [], 1900)).toBe(500);
    expect(abziehbareSteuerDesSatzes(1_000, 5_000, [zeile(1_000, 5_000)], 1900)).toBe(500);
  });

  it("keinGemischterAbzug wirft nur bei einem gemischten Satz", () => {
    expect(() => keinGemischterAbzug(gemischt)).toThrow(RangeError);
    expect(() => keinGemischterAbzug([zeile(760, 0), zeile(760, 0)])).not.toThrow();
    // Ein anderer Satz mit einheitlichem Anteil macht den gemischten nicht unsichtbar und umgekehrt
    expect(() => keinGemischterAbzug([zeile(70, 0, "telefon", 700), zeile(760, VOLLER_ABZUG), zeile(760, 0)])).toThrow(RangeError);
    expect(abziehbareSteuerDesSatzes(70, VOLLER_ABZUG, [zeile(70, 0, "telefon", 700), ...gemischt], 700)).toBe(70);
  });
});
