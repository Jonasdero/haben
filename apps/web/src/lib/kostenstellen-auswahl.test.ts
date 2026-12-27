import { describe, expect, it } from "vitest";
import { kostenstellenExportAdresse, kostenstellenSucheAusAbfrage, kostenstellenZeitraum } from "./kostenstellen-auswahl.ts";

const kalenderjahr = { beginnMonat: 1 };

describe("Auswahl der Kostenstellenauswertung (#3669)", () => {
  it.each([
    [{}, { von: "2026-01-01", bis: "2026-12-31" }],
    [{ monat: 2 }, { von: "2026-02-01", bis: "2026-02-28" }],
    [{ zeitraum: "alle" as const, monat: 2 }, {}],
    [
      { zeitraum: "frei" as const, von: "2025-11-15", bis: "2026-02-10" },
      { von: "2025-11-15", bis: "2026-02-10" },
    ],
    // Ohne beide Daten oder verkehrt herum gilt das Jahr, damit eine gekürzte Adresse nicht alles zeigt
    [
      { zeitraum: "frei" as const, von: "2025-11-15" },
      { von: "2026-01-01", bis: "2026-12-31" },
    ],
    [
      { zeitraum: "frei" as const, von: "2026-03-01", bis: "2026-02-01" },
      { von: "2026-01-01", bis: "2026-12-31" },
    ],
  ])("Zeitraum zu %o", (suche, erwartet) => {
    expect(kostenstellenZeitraum({ jahr: 2026, ...suche }, kalenderjahr)).toEqual(erwartet);
  });

  it("gibt dem Export dieselbe Auswahl mit, auch „Ohne“, und liest sie wieder", () => {
    const suche = { jahr: 2026, zeitraum: "frei" as const, von: "2025-01-01", bis: "2026-12-31", kost1: "100", kost2: "", modus: "euer" as const };
    const adresse = new URL(kostenstellenExportAdresse("pdf", suche), "http://haben.invalid");
    expect(adresse.pathname).toBe("/api/auswertungen/kostenstellen/pdf");
    expect(kostenstellenSucheAusAbfrage(adresse.searchParams)).toEqual(suche);
  });

  it.each([
    "jahr=abc",
    "jahr=2026&monat=13",
    "jahr=2026&modus=zahlung",
    "jahr=2026&zeitraum=frei&von=2026-02-30&bis=2026-03-01",
    `jahr=2026&kost1=${"x".repeat(37)}`,
    "",
  ])("lehnt die Abfrage „%s“ ab", (abfrage) => {
    expect(kostenstellenSucheAusAbfrage(new URLSearchParams(abfrage))).toBeNull();
  });
});
