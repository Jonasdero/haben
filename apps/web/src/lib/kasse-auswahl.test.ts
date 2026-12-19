import { afterEach, describe, expect, it, vi } from "vitest";
import { kasseDateiAdresse, kasseWahl, kasseWahlAusAbfrage } from "./kasse-auswahl.ts";

describe("Zeitraum des Kassenbuchs in der Adresse (#3363)", () => {
  it.each([
    ["jahr", "2026-01-01", "2026-12-31"],
    ["q4", "2026-10-01", "2026-12-31"],
    ["m2", "2026-02-01", "2026-02-28"],
  ])("%s: Seite und Download meinen dieselben Tage", (art, von, bis) => {
    const wahl = kasseWahl({ jahr: 2026, zeitraum: art }, 1);
    expect(wahl.zeitraum).toEqual({ von, bis });
    const adresse = new URL(kasseDateiAdresse("pdf", wahl), "http://haben.test");
    expect(adresse.pathname).toBe("/api/kasse/pdf");
    expect(kasseWahlAusAbfrage(adresse.searchParams, 1)).toEqual(wahl);
  });

  it.each([
    ["jahr", "2025-10-01", "2026-09-30"],
    ["q1", "2025-10-01", "2025-12-31"],
    ["m2", "2026-02-01", "2026-02-28"],
  ])("Wirtschaftsjahr ab Oktober (#2880), %s: Jahr und Quartale ab dem 1. Oktober", (art, von, bis) => {
    const wahl = kasseWahl({ jahr: 2026, zeitraum: art }, 10);
    expect(wahl.zeitraum).toEqual({ von, bis });
    expect(kasseWahlAusAbfrage(new URL(kasseDateiAdresse("csv", wahl), "http://haben.test").searchParams, 10)).toEqual(wahl);
  });

  describe("ohne Jahr in der Adresse: das laufende Jahr der Bücher", () => {
    afterEach(() => vi.useRealTimers());

    it("Kalenderjahr: im Oktober 2026 das Jahr 2026", () => {
      vi.useFakeTimers({ now: new Date("2026-10-15T10:00:00Z") });
      const wahl = kasseWahl({}, 1);
      expect(wahl.jahr).toBe(2026);
      expect(wahl.zeitraum).toEqual({ von: "2026-01-01", bis: "2026-12-31" });
    });

    it("Wirtschaftsjahr ab Oktober: im Oktober 2026 das Jahr 2027, im September 2026 das Jahr 2026", () => {
      vi.useFakeTimers({ now: new Date("2026-10-15T10:00:00Z") });
      expect(kasseWahl({}, 10)).toMatchObject({ jahr: 2027, zeitraum: { von: "2026-10-01", bis: "2027-09-30" } });
      vi.setSystemTime(new Date("2026-09-15T10:00:00Z"));
      expect(kasseWahl({}, 10)).toMatchObject({ jahr: 2026, zeitraum: { von: "2025-10-01", bis: "2026-09-30" } });
    });
  });

  it("lehnt unbekannte Zeiträume und Jahre ab", () => {
    for (const abfrage of ["jahr=2026&zeitraum=m13", "jahr=1999", "jahr=abc", "jahr="]) {
      expect(kasseWahlAusAbfrage(new URLSearchParams(abfrage), 1), abfrage).toBeNull();
    }
  });
});
