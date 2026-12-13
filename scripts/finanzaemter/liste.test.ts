import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { finanzamtslisteJson, leseFinanzamtsliste } from "./liste.ts";
import { allgemein, finanzamtsdaten, KOPF } from "./testdaten.ts";

describe("Finanzamtsliste von ELSTER", () => {
  it("liest Nummer und Name aus allen Blättern, nach Nummer sortiert, und den Stand", () => {
    const xlsx = finanzamtsdaten(
      [KOPF, ["5215", "Neue Bezeichnung", "GEAENDERT"], ["5215 (alt)", "Alte Bezeichnung", "GEAENDERT_ALTE_VERSION"], ["5201", "Aachen-Stadt", "KEIN_DELTA"]],
      [
        KOPF,
        ["1010", "Saarlouis", "NEU"],
        ["1020", "Merzig", "GELOESCHT"],
        ["1085", "Homburg  -\n Außenst. St. Ingbert", "KEIN_DELTA"],
        ["1096", "A & B <Test>", "KEIN_DELTA"],
      ],
      allgemein("01.09.2026"),
    );
    expect(leseFinanzamtsliste(xlsx)).toEqual({
      stand: "01.09.2026",
      finanzaemter: {
        "1010": "Saarlouis",
        "1085": "Homburg - Außenst. St. Ingbert",
        "1096": "A & B <Test>",
        "5201": "Aachen-Stadt",
        "5215": "Neue Bezeichnung",
      },
    });
  });

  it("bricht ab, wenn der Aufbau nicht passt", () => {
    expect(() => leseFinanzamtsliste(finanzamtsdaten([KOPF, ["1010", "Saarlouis", "KEIN_DELTA"]]))).toThrow("Datenstand der Liste nicht gefunden");
    expect(() => leseFinanzamtsliste(finanzamtsdaten([KOPF, ["1010", "Saarlouis", "KEIN_DELTA"], ["1010", "Merzig", "NEU"]], allgemein("01.09.2026")))).toThrow(
      "Finanzamt 1010 steht doppelt in der Liste",
    );
    expect(() => leseFinanzamtsliste(new TextEncoder().encode("<html>Wartung</html>"))).toThrow();
  });

  it("bricht ab, wenn eine Spalte vor der Nummer steht", () => {
    const xlsx = finanzamtsdaten(
      [
        ["Land", ...KOPF],
        ["Saarland", "1010", "Saarlouis", "KEIN_DELTA"],
      ],
      allgemein("01.09.2026"),
    );
    expect(() => leseFinanzamtsliste(xlsx)).toThrow("Kopfzeile");
  });

  it("bricht ab, wenn die Liste kein Finanzamt enthält", () => {
    // auszug.ts schriebe sonst eine leere finanzaemter.json
    const xlsx = finanzamtsdaten([KOPF, ["1010", "Saarlouis", "GELOESCHT"]], allgemein("01.09.2026"));
    expect(() => leseFinanzamtsliste(xlsx)).toThrow("Keine Finanzämter in der Liste gefunden");
  });

  // Steht die Nummer in einem Blatt nicht mehr vorn und schlägt die Prüfung der Kopfzeile nicht an, fielen seine Finanzämter
  // sonst still weg, solange ein anderes Blatt noch passt (#2988)
  it.each([
    ["die Kopfzeile fehlt", []],
    ["die Kopfzeile umbenannt ist", [["Land", "Finanzamtsnr.", "Finanzamtsname", "ÄnderungsInformationen"]]],
    ["die Zelle über der neuen ersten Spalte leer ist", [[null, ...KOPF]]],
  ])("bricht ab, wenn in einem Blatt eine Spalte vor der Nummer steht und %s", (_, kopf: (string | null)[][]) => {
    const xlsx = finanzamtsdaten(
      [KOPF, ["1010", "Saarlouis", "KEIN_DELTA"]],
      [...kopf, ["Nordrhein-Westfalen", "5201", "Aachen-Stadt", "KEIN_DELTA"]],
      allgemein("01.09.2026"),
    );
    expect(() => leseFinanzamtsliste(xlsx)).toThrow("Keine Finanzämter in xl/worksheets/sheet2.xml");
  });

  it("nennt den fehlenden Datenstand, wenn „Allg. Information“ ihn nicht mehr in der bekannten Zeile nennt (TDD-Review #2992)", () => {
    // Sonst zeigte der Fehler auf ein Blatt, das zu Recht keine Finanzämter hat, und nicht auf den Datenstand
    const xlsx = finanzamtsdaten(
      [KOPF, ["1010", "Saarlouis", "KEIN_DELTA"]],
      [["Informationen zur Finanzamtsliste"], ["Dokumentation erstellt mit Daten vom 01.12.2026"]],
    );
    expect(() => leseFinanzamtsliste(xlsx)).toThrow("Datenstand der Liste nicht gefunden");
  });

  it("lässt das Blatt mit dem Datenstand ohne Finanzamt gelten, auch wenn es nicht das letzte ist", () => {
    const xlsx = finanzamtsdaten(allgemein("01.09.2026"), [KOPF, ["1010", "Saarlouis", "KEIN_DELTA"]]);
    expect(leseFinanzamtsliste(xlsx)).toEqual({ stand: "01.09.2026", finanzaemter: { "1010": "Saarlouis" } });
  });

  it("bricht ab, wenn eine Spalte zwischen Nummer und Name steht (Review Runde 2)", () => {
    const xlsx = finanzamtsdaten(
      [
        ["Finanzamtsnummer", "Bundesland", "Finanzamtsname", "ÄnderungsInformationen"],
        ["1010", "Saarland", "Saarlouis", "KEIN_DELTA"],
      ],
      allgemein("01.09.2026"),
    );
    expect(() => leseFinanzamtsliste(xlsx)).toThrow();
  });

  it("bricht ab, wenn nur in einem Blatt eine Spalte vor der Nummer steht (Review Runde 3)", () => {
    // Die Nummer steht dort nicht mehr in Spalte 0; ohne Prüfung jeder Kopfzeile fielen die Finanzämter des Blatts still
    // weg, solange ein anderes Blatt noch passt
    const xlsx = finanzamtsdaten(
      [KOPF, ["1010", "Saarlouis", "KEIN_DELTA"]],
      [
        ["Land", ...KOPF],
        ["Nordrhein-Westfalen", "5201", "Aachen-Stadt", "KEIN_DELTA"],
      ],
      allgemein("01.09.2026"),
    );
    expect(() => leseFinanzamtsliste(xlsx)).toThrow();
  });

  it("bricht ab, wenn eine Spalte zwischen Name und Änderung steht (Gegenprobe Review Runde 3)", () => {
    // Sonst stünde GELOESCHT nicht mehr in Spalte 2, und ein gelöschtes Finanzamt bliebe in der Liste
    const xlsx = finanzamtsdaten(
      [
        ["Finanzamtsnummer", "Finanzamtsname", "Bundesland", "ÄnderungsInformationen"],
        ["1010", "Saarlouis", "Saarland", "KEIN_DELTA"],
        ["1020", "Merzig", "Saarland", "GELOESCHT"],
      ],
      allgemein("01.09.2026"),
    );
    expect(() => leseFinanzamtsliste(xlsx)).toThrow("Kopfzeile");
  });

  it("bricht ab, wenn einem Blatt mit Finanzämtern die Kopfzeile fehlt (Gegenprobe Review Runde 3)", () => {
    const xlsx = finanzamtsdaten([["1010", "Saarlouis", "KEIN_DELTA"]], allgemein("01.09.2026"));
    expect(() => leseFinanzamtsliste(xlsx)).toThrow("Kopfzeile");
  });

  it("bricht ab, wenn im selben Blatt eine zweite Tabelle mit anderer Kopfzeile folgt", () => {
    const xlsx = finanzamtsdaten(
      [KOPF, ["1010", "Saarlouis", "KEIN_DELTA"], ["Finanzamtsnummer", "Bundesland", ...KOPF.slice(1)], ["1020", "Saarland", "Merzig", "KEIN_DELTA"]],
      allgemein("01.09.2026"),
    );
    expect(() => leseFinanzamtsliste(xlsx)).toThrow("Kopfzeile");
  });

  it("schreibt finanzaemter.json im bisherigen Format", () => {
    const datei = readFileSync(new URL("../../packages/core/src/finanzaemter.json", import.meta.url), "utf8");
    expect(finanzamtslisteJson(JSON.parse(datei))).toBe(datei);
  });
});
