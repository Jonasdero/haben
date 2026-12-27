import { describe, expect, it } from "vitest";
import { kostenstelleText, kostenstellenToCsv, type KostenstellenExport } from "./kostenstellen-export.ts";

/* CSV der Kostenstellenauswertung (#3669). Alle Daten sind erfunden. */

const beispiel: KostenstellenExport = {
  firma: "Muster; Werkstatt",
  zeitraum: "01.01.2025–31.12.2026",
  modus: "buchung",
  kost1: undefined,
  kost2: "",
  auswahl: { kost1: [{ code: "100", name: "Werkstatt" }], kost2: [] },
  gruppen: [
    { kost1: null, kost2: null, betrag: 2_500, ertrag: 0 },
    { kost1: "100", kost2: null, betrag: 1_000, ertrag: 10_000 },
  ],
  buchungen: [
    { datum: "2026-03-02", text: "=Material", konto: "4970", kost1: "100", kost2: null, betrag: 1_000, ertrag: 0 },
    { datum: null, text: "EÜR-Jahreswert 2025", konto: null, kost1: null, kost2: null, betrag: 2_500, ertrag: 0 },
  ],
};

const zeilen = (csv: string) => csv.replace(/^\ufeff/, "").split("\r\n");

describe("kostenstellenToCsv", () => {
  it("nennt Zeitraum und Filter im Kopf, KOST1 und KOST2 in eigenen Spalten, Summen und Buchungen", () => {
    expect(zeilen(kostenstellenToCsv(beispiel))).toEqual([
      "Kostenstellen;01.01.2025–31.12.2026",
      'Firma;"Muster; Werkstatt"',
      "Auswertung nach;Buchungsdatum",
      "KOST1;Alle",
      "KOST2;Ohne Kostenstelle",
      "",
      "KOST1;KOST1 Bezeichnung;KOST2;KOST2 Bezeichnung;Ertrag;Aufwand;Ergebnis",
      ";Ohne Kostenstelle;;Ohne Kostenstelle;0,00;25,00;-25,00",
      "100;Werkstatt;;Ohne Kostenstelle;100,00;10,00;90,00",
      "Gesamt;;;;100,00;35,00;65,00",
      "",
      "Datum;Buchung;Konto;KOST1;KOST1 Bezeichnung;KOST2;KOST2 Bezeichnung;Ertrag;Aufwand",
      "2026-03-02;'=Material;4970;100;Werkstatt;;Ohne Kostenstelle;0,00;10,00",
      ";EÜR-Jahreswert 2025;;;Ohne Kostenstelle;;Ohne Kostenstelle;0,00;25,00",
      "",
    ]);
  });

  it.each([
    ["beleg", "Belegdatum"],
    ["leistung", "Leistungsdatum"],
  ] as const)("nennt den Datumsbezug %s im Kopf, mit Ertrag und Aufwand", (modus, name) => {
    const csv = zeilen(kostenstellenToCsv({ ...beispiel, modus }));
    expect(csv).toContain(`Auswertung nach;${name}`);
    expect(csv).toContain("KOST1;KOST1 Bezeichnung;KOST2;KOST2 Bezeichnung;Ertrag;Aufwand;Ergebnis");
  });

  it("heißt nach EÜR-Datum Einnahmen und Ausgaben und nennt eine gefilterte Kostenstelle mit Namen", () => {
    const csv = zeilen(kostenstellenToCsv({ ...beispiel, modus: "euer", kost1: "100" }));
    expect(csv).toContain("Auswertung nach;EÜR-Datum");
    expect(csv).toContain("KOST1;100 · Werkstatt");
    expect(csv).toContain("KOST1;KOST1 Bezeichnung;KOST2;KOST2 Bezeichnung;Einnahmen;Ausgaben;Ergebnis");
  });
});

it("nennt eine Kennung ohne Stammsatz nur einmal", () => {
  expect(kostenstelleText("X1", [])).toBe("X1");
});
