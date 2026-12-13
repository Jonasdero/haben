import { describe, expect, it } from "vitest";
import { AUSBLENDBAR, antwortNachAusblendung, ausblendungLesen, ausblendungNachAntworten } from "./bereiche.ts";

describe("ausblendungLesen", () => {
  it("übersetzt die Fragen alter Stände in ihre Menüpunkte", () => {
    expect(ausblendungLesen(["personal", "angebote", "anlagen", "zeiteintraege", "mahnwesen"])).toEqual([
      "/angebote",
      "/anlagen",
      "/auftragsbestaetigungen",
      "/darlehen",
      "/leistungen",
      "/lieferscheine",
      "/lohn",
      "/sv-meldeportal",
      "mahnwesen",
    ]);
  });

  it("nimmt Menüpunkte und Funktionen, wie sie sind, ohne Doppelte, und lässt Unbekanntes und Festes weg", () => {
    expect(ausblendungLesen(["/kasse", "kasse", "/rechnungen", "/gibt-es-nicht", 42, "rechnungserstellung"])).toEqual(["/kasse", "rechnungserstellung"]);
  });

  it("lässt jeden ausblendbaren Wert stehen", () => {
    expect(ausblendungLesen(AUSBLENDBAR)).toEqual([...AUSBLENDBAR].sort());
  });
});

describe("antwortNachAusblendung", () => {
  it("„nein“ nur, wenn alle Menüpunkte der Frage ausgeblendet sind, offen bei einem Teil", () => {
    expect(antwortNachAusblendung("anlagen", ["/anlagen", "/darlehen"])).toBe(false);
    expect(antwortNachAusblendung("anlagen", ["/darlehen"])).toBeUndefined();
    expect(antwortNachAusblendung("anlagen", ["/kasse"])).toBe(true);
  });
});

describe("ausblendungNachAntworten", () => {
  it("„nein“ blendet alle Menüpunkte der Frage aus, „ja“ zeigt sie, ohne Antwort bleibt die Auswahl einzelner Punkte", () => {
    const vorher = ["/darlehen", "/kasse", "/ueberweisungen"];
    expect(ausblendungNachAntworten(vorher, { personal: false, kasse: true })).toEqual(["/darlehen", "/lohn", "/sv-meldeportal", "/ueberweisungen"]);
  });

  it("übersetzt dabei alte Stände", () => {
    expect(ausblendungNachAntworten(["angebote"], { kasse: false })).toEqual(["/angebote", "/auftragsbestaetigungen", "/kasse", "/lieferscheine"]);
  });
});
