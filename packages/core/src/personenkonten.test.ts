import { describe, expect, it } from "vitest";
import {
  istForderungskonto,
  istOffenerPostenKonto,
  istPersonenkonto,
  naechstesPersonenkonto,
  personenkontoAusNummer,
  PERSONENKONTO_BEREICH,
  parsePersonenkonto,
  personenkontenBetroffen,
  personenkontenIm,
  personenkontoProblem,
  personenkontoRolle,
  sammelkreditorBetroffen,
} from "./personenkonten.ts";
import { ACCOUNTS } from "./posting.ts";

describe("DATEV-Personenkonten am Kontakt", () => {
  it("hat die Bereiche nach DATEV-Kontenrahmen SKR03 und SKR04 2026 bei vierstelligen Sachkonten", () => {
    expect(PERSONENKONTO_BEREICH.debitor).toEqual({ von: 10000, bis: 69999 });
    expect(PERSONENKONTO_BEREICH.kreditor).toEqual({ von: 70000, bis: 99999 });
  });

  it("nimmt Nummern an den Grenzen der Bereiche an", () => {
    for (const nr of [10000, 10042, 69999]) expect(personenkontoProblem("debitor", nr)).toBeNull();
    for (const nr of [70000, 70087, 99999]) expect(personenkontoProblem("kreditor", nr)).toBeNull();
  });

  it("lehnt Nummern außerhalb des Bereichs der Rolle ab, statt sie zu kürzen", () => {
    expect(personenkontoProblem("debitor", 9999)).toBe("Debitor: 10000 bis 69999 (fünfstellig, nach DATEV-Kontenrahmen)");
    expect(personenkontoProblem("debitor", 70087)).toMatch(/^Debitor: 10000 bis 69999/);
    expect(personenkontoProblem("kreditor", 69999)).toBe("Kreditor: 70000 bis 99999 (fünfstellig, nach DATEV-Kontenrahmen)");
    expect(personenkontoProblem("kreditor", 100000)).toMatch(/^Kreditor/);
    expect(personenkontoProblem("debitor", 10000.5)).toMatch(/^Debitor/);
  });

  it("liest eine Nummer aus Text: leer ist keine, nur Ziffern zählen", () => {
    expect(parsePersonenkonto("debitor", "")).toEqual({ ok: true, value: null });
    expect(parsePersonenkonto("debitor", " 10042 ")).toEqual({ ok: true, value: 10042 });
    expect(parsePersonenkonto("kreditor", "70087")).toEqual({ ok: true, value: 70087 });
    expect(parsePersonenkonto("debitor", "D-10042")).toEqual({ ok: false, error: "Debitor: „D-10042“ ist keine Nummer" });
    expect(parsePersonenkonto("debitor", "1004")).toEqual({ ok: false, error: "Debitor: 10000 bis 69999 (fünfstellig, nach DATEV-Kontenrahmen)" });
    expect(parsePersonenkonto("kreditor", "100000")).toMatchObject({ ok: false });
  });
});

describe("Personenkonten im Journal (#2777)", () => {
  it("erkennt fünfstellige Debitoren und Kreditoren, keine Sachkonten und keine anderen Längen", () => {
    for (const konto of ["10000", "10001", "69999", "70000", "70001", "99999"]) expect(istPersonenkonto(konto), konto).toBe(true);
    for (const konto of ["1200", "3300", "9999", "09999", "100000", "7000a", ""]) expect(istPersonenkonto(konto), konto).toBe(false);
    expect(["10000", "69999", "70000", "99999", "1400"].map(personenkontoRolle)).toEqual(["debitor", "debitor", "kreditor", "kreditor", null]);
  });

  it.each(["SKR03", "SKR04"] as const)("%s: offene Posten stehen auf den Sammelkonten oder auf Personenkonten", (kr) => {
    const a = ACCOUNTS[kr];
    for (const konto of [a.forderungen, a.verbindlichkeiten, "10001", "70001"]) expect(istOffenerPostenKonto(kr, konto), konto).toBe(true);
    for (const konto of [a.bank, a.kasse, a.erloese[1900], a.ust[1900]]) expect(istOffenerPostenKonto(kr, konto), konto).toBe(false);
    // Forderungen sind nur die Kundenseite
    for (const konto of [a.forderungen, "10000", "69999"]) expect(istForderungskonto(kr, konto), konto).toBe(true);
    for (const konto of [a.verbindlichkeiten, "70000", "99999", a.bank]) expect(istForderungskonto(kr, konto), konto).toBe(false);
  });
});

describe("Schalter „DATEV-Personenkonten“ ab einem Jahr", () => {
  it("gilt ab dem Jahresbeginn des gewählten Jahres; null = Sammelkonten", () => {
    expect(personenkontenIm(2026, 2025)).toBe(false);
    expect(personenkontenIm(2026, 2026)).toBe(true);
    expect(personenkontenIm(2026, 2030)).toBe(true);
    expect(personenkontenIm(null, 2026)).toBe(false);
  });

  it("nennt die gebuchten Jahre bis heute, die sich änderten; künftige Jahre nie", () => {
    const gebucht = [2024, 2025, 2026, 2026];
    expect(personenkontenBetroffen(null, 2027, gebucht, 2026)).toEqual([]);
    expect(personenkontenBetroffen(null, 2026, gebucht, 2026)).toEqual([2026]);
    expect(personenkontenBetroffen(null, 2025, gebucht, 2026)).toEqual([2025, 2026]);
    expect(personenkontenBetroffen(2025, null, gebucht, 2026)).toEqual([2025, 2026]);
    expect(personenkontenBetroffen(2025, 2026, gebucht, 2026)).toEqual([2025]);
    expect(personenkontenBetroffen(2026, 2026, gebucht, 2026)).toEqual([]);
    // Ein Jahr ohne Buchungen hat keinen Stapel, der sich ändern könnte
    expect(personenkontenBetroffen(null, 2023, [2025], 2026)).toEqual([2025]);
    // Buchungen im nächsten Jahr (vorab erfasst) zählen nicht als schon abgegeben
    expect(personenkontenBetroffen(null, 2027, [2027], 2026)).toEqual([]);
  });
});

describe("Sammelkreditor für Belege ohne Lieferant (#1439)", () => {
  const gebucht = [2024, 2025, 2026, 2026, 2027];
  // Jahre mit Buchung oder Storno eines stornierten Belegs ohne Lieferanten (Storno-Paar)
  const storniert = [2024, 2026, 2027];

  it("trifft beim ersten Eintragen nur Jahre mit Storno-Paaren ohne Lieferanten: Andere Belege ohne Lieferanten lehnte der Export ab", () => {
    expect(sammelkreditorBetroffen(null, 70000, 2025, gebucht, 2026, [])).toEqual([]);
    // Ein Storno-Paar stand ohne ihn auf dem Sammelkonto, mit ihm geht es auf ihn; nur Jahre mit Personenkonten bis heute
    expect(sammelkreditorBetroffen(null, 70000, 2025, gebucht, 2026, storniert)).toEqual([2026]);
    expect(sammelkreditorBetroffen(null, 70000, null, gebucht, 2026, storniert)).toEqual([]);
    expect(sammelkreditorBetroffen(70000, 70000, 2025, gebucht, 2026, storniert)).toEqual([]);
    expect(sammelkreditorBetroffen(null, null, 2025, gebucht, 2026, storniert)).toEqual([]);
  });

  it("nennt beim Ändern und Leeren die gebuchten Jahre bis heute mit Personenkonten", () => {
    expect(sammelkreditorBetroffen(70000, 70001, 2025, gebucht, 2026, [])).toEqual([2025, 2026]);
    expect(sammelkreditorBetroffen(70000, null, 2026, gebucht, 2026, [])).toEqual([2026]);
    // Ohne Personenkonten steht er in keinem Stapel
    expect(sammelkreditorBetroffen(70000, 70001, null, gebucht, 2026, storniert)).toEqual([]);
    expect(sammelkreditorBetroffen(70000, 70001, 2027, gebucht, 2026, storniert)).toEqual([]);
  });
});

describe("Nächste freie Personenkontonummer", () => {
  it("fängt am Anfang des Bereichs an und zählt nach der höchsten je vergebenen weiter", () => {
    expect(naechstesPersonenkonto("debitor", [])).toBe(10000);
    expect(naechstesPersonenkonto("kreditor", [])).toBe(70000);
    expect(naechstesPersonenkonto("debitor", [10000, 10001, 10005])).toBe(10006);
    // Nummern der anderen Rolle zählen nicht
    expect(naechstesPersonenkonto("kreditor", [10042, 70087])).toBe(70088);
  });

  it("überspringt den Sammelkreditor, ohne nach ihm weiterzuzählen (#1439)", () => {
    // Er ist freigehalten, aber nie an einen Kontakt vergeben: Die Folge der Kontakte läuft an ihm vorbei
    expect(naechstesPersonenkonto("kreditor", [70000, 70001], [90000])).toBe(70002);
    expect(naechstesPersonenkonto("kreditor", [70000], [70001])).toBe(70002);
    expect(naechstesPersonenkonto("kreditor", [], [70000])).toBe(70001);
    // Am Ende des Bereichs wie sonst die erste nie vergebene, nicht der Sammelkreditor
    expect(naechstesPersonenkonto("kreditor", [99998], [99999, 70000])).toBe(70001);
  });

  it("nimmt am Ende des Bereichs die erste nie vergebene Nummer und meldet einen vollen Bereich", () => {
    expect(naechstesPersonenkonto("debitor", [10000, 69999])).toBe(10001);
    expect(
      naechstesPersonenkonto(
        "kreditor",
        Array.from({ length: 30000 }, (_, i) => 70000 + i),
      ),
    ).toBeNull();
  });
});

describe("personenkontoAusNummer (#4174)", () => {
  it("nimmt eine fünfstellige Nummer im Bereich der Rolle", () => {
    expect(personenkontoAusNummer("debitor", "10023")).toBe(10023);
    expect(personenkontoAusNummer("debitor", "69999")).toBe(69999);
    expect(personenkontoAusNummer("kreditor", "71234")).toBe(71234);
  });

  it("nimmt nichts, was nicht nur aus Ziffern besteht, nicht fünfstellig ist oder außerhalb liegt", () => {
    for (const nummer of ["K-0001", "1 0023", "010023", "1002", "100230", "9999", "70000", "", null, undefined]) {
      expect(personenkontoAusNummer("debitor", nummer)).toBeNull();
    }
    expect(personenkontoAusNummer("kreditor", "10023")).toBeNull();
  });
});
