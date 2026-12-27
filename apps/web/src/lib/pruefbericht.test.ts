import { describe, expect, it } from "vitest";
import type { IntegrityReport } from "../server/modules/auswertungen/index.ts";
import { kettenbefundeAnzahl, kettenbefundText, dateiBefund, dateienText, integrityNotice, pruefwertNotice, verwaisteDateienText } from "./pruefbericht.ts";

const fehlt = { tabelle: "documents", art: "Beleg", zeile: "1", datei: "hosting.pdf", sha256: "ab".repeat(32), befund: "fehlt" as const, weitere: 0 };
const dateien = { at: new Date(), files: 4, problemCount: 0, problems: [], orphanCount: 0, orphanBytes: 0 };

const bericht = (aenderung: Partial<IntegrityReport> = {}): IntegrityReport => ({
  head: null,
  entries: 7,
  seals: 2,
  problems: [],
  erklaert: [],
  truncated: false,
  abgleich: { abweichungen: [], hinweise: [] },
  accountCollisions: [],
  triggerHints: [],
  inventoryChecksum: { own: "a".repeat(64), shipped: "a".repeat(64) },
  files: null,
  ...aenderung,
});

const abweichung = {
  bereich: "euer",
  zeitraum: "2026",
  posten: "Betriebsausgaben",
  journal: 100,
  quelle: 200,
} as IntegrityReport["abgleich"]["abweichungen"][number];

describe("Prüfbericht", () => {
  it("trennt erklärte Befunde von neuen und sagt nicht „unverändert“, wo es welche gibt", () => {
    const befund: IntegrityReport["problems"][number] = {
      art: "siegel",
      tabelle: "invoices",
      zeile: "1",
      seq: 94,
      befund: "Siegel fehlt, steht aber im Audit-Log",
      stand: "a".repeat(64),
    };
    const erklaert = [{ ...befund, erklaerung: { begruendung: "Geklärt", von: "Max", am: new Date(), nr: 95 } }];
    expect(kettenbefundText(befund)).toBe("Rechnung Nr. 94 1: Siegel fehlt, steht aber im Audit-Log");
    expect(kettenbefundText({ ...befund, art: "kette", tabelle: "audit_log", befund: "Inhalt passt nicht zum Hash" })).toBe(
      "Audit-Log Nr. 94: Inhalt passt nicht zum Hash",
    );

    expect(integrityNotice(bericht({ erklaert }))).toEqual({
      tone: "info",
      text: "Kette, Siegel und Sperren zeigen keinen neuen Befund, 1 ist erklärt. Geprüft: 7 Einträge, 2 Siegel. Die geprüften Journal-, Steuer- und OPOS-Werte stimmen überein.",
    });
    expect(integrityNotice(bericht({ erklaert: [...erklaert, ...erklaert], files: { ...dateien, problemCount: 1, problems: [fehlt] } }))).toEqual({
      tone: "danger",
      text: "Kette, Siegel und Sperren zeigen keinen neuen Befund, 2 sind erklärt, aber 1 Datei fehlt oder ist verändert.",
    });
    expect(kettenbefundeAnzahl(bericht({ problems: [befund] }))).toBe("1 Befund");
    expect(kettenbefundeAnzahl(bericht({ problems: [befund, befund] }))).toBe("2 Befunde");
    expect(kettenbefundeAnzahl(bericht({ problems: [befund, befund], erklaert, truncated: true }))).toBe("2 oder mehr neue Befunde");
    expect(integrityNotice(bericht({ erklaert, problems: [befund] }))).toEqual({
      tone: "danger",
      text: "1 neuer Befund. Die Datenbank wurde außerhalb von Haben verändert. 1 weiterer ist erklärt.",
    });
  });

  it("nennt fehlende Dateien in Einzahl und Mehrzahl", () => {
    expect(dateienText(1)).toBe("1 Datei fehlt oder ist verändert");
    expect(dateienText(3)).toBe("3 Dateien fehlen oder sind verändert");
  });

  it("beschreibt einen Befund mit Art, Dateiname und weiteren Datensätzen", () => {
    expect(dateiBefund(fehlt)).toBe("Beleg hosting.pdf: fehlt");
    // Den Namen einer Unterlage am Kontakt sieht nur der Inhaber, die Mail kann woanders ankommen (#4066)
    expect(dateiBefund({ ...fehlt, tabelle: "contact_files", art: "Unterlage am Kontakt", datei: "Vollmacht.pdf" })).toBe("Unterlage am Kontakt: fehlt");
    expect(dateiBefund({ ...fehlt, weitere: 1 })).toBe("Beleg hosting.pdf: fehlt (und 1 weiterer Datensatz)");
    expect(dateiBefund({ ...fehlt, weitere: 36 })).toBe("Beleg hosting.pdf: fehlt (und 36 weitere Datensätze)");
  });

  it("meldet fehlende Dateien rot und verschweigt daneben keine Abweichung", () => {
    const files = { ...dateien, problemCount: 2, problems: [fehlt] };
    expect(integrityNotice(bericht({ files }))).toEqual({
      tone: "danger",
      text: "Kette, Siegel und Sperren sind unverändert, aber 2 Dateien fehlen oder sind verändert.",
    });
    const beides = integrityNotice(bericht({ files, abgleich: { abweichungen: [abweichung], hinweise: [] } }));
    expect(beides.tone).toBe("danger");
    expect(beides.text).toContain("2 Dateien fehlen oder sind verändert");
    expect(beides.text).toContain("Der Abgleich im Journal zeigt eine Abweichung.");
  });

  it("bleibt grün ohne Befund, auch wenn die Dateien noch nie geprüft wurden", () => {
    expect(integrityNotice(bericht()).tone).toBe("ok");
    expect(integrityNotice(bericht({ files: dateien })).tone).toBe("ok");
  });

  it("unterscheidet ältere Läufe ohne Zählung von null verwaisten Dateien und leeren Dateien", () => {
    expect(verwaisteDateienText({ orphanCount: null, orphanBytes: null })).toBe("");
    expect(verwaisteDateienText(dateien)).toBe("Keine verwaisten Dateien (0 B).");
    expect(verwaisteDateienText({ orphanCount: 1, orphanBytes: 0 })).toBe("Dazu kommt 1 verwaiste Datei (0 B).");
    expect(verwaisteDateienText({ orphanCount: 3, orphanBytes: 1572864 })).toBe("Dazu kommen 3 verwaiste Dateien (1,5 MB).");
  });

  it("meldet verwaiste Dateien als Hinweis und bewahrt daneben den Alarm bei fehlenden Dateien", () => {
    const files = { ...dateien, orphanCount: 1, orphanBytes: 97 };
    const hinweis = integrityNotice(bericht({ files }));
    expect(hinweis.tone).toBe("info");
    expect(hinweis.text).toContain("Auf 1 verwaiste Datei (97 B) verweist kein Datensatz.");
    expect(hinweis.text).toContain("haben dateien-aufraeumen");
    const alarm = integrityNotice(bericht({ files: { ...files, problemCount: 1, problems: [fehlt] } }));
    expect(alarm.tone).toBe("danger");
    expect(alarm.text).toContain("1 Datei fehlt oder ist verändert");
    expect(alarm.text).toContain("1 verwaiste Datei (97 B)");
    expect(alarm.text).toContain("haben dateien-aufraeumen");
  });

  it("nennt auch im vorgelesenen Status die Anzahl mit Tausenderpunkten und den Platzbedarf", () => {
    const files = { ...dateien, orphanCount: 12345, orphanBytes: 1572864 };
    expect(verwaisteDateienText(files)).toContain("12.345 verwaiste Dateien (1,5 MB)");
    expect(integrityNotice(bericht({ files })).text).toContain("Auf 12.345 verwaiste Dateien (1,5 MB) verweist kein Datensatz.");
  });

  // Abweichender Sollbestand: Der Prüfwert stimmt, das Nachrechnen der Kette ist aber nicht verlässlich
  it("bestätigt einen Prüfwert bei abweichendem Sollbestand nicht und nennt Zahl und ersten Befund", () => {
    const befund = "Funktionen: Funktion public.haben_audit_hash(prev bytea, r public.audit_log) wurde verändert";
    expect(pruefwertNotice({ status: "unbestaetigt", seq: 46, befunde: [befund] })).toEqual({
      tone: "danger",
      text: `Prüfwert Nr. 46 stimmt, die Kette lässt sich aber nicht bestätigen: Die Datenbank weicht vom Sollbestand ab (ein Befund, etwa „${befund}“). Wer Trigger oder Funktionen ändern kann, kann auch das Nachrechnen fälschen. „Kette prüfen“ nennt alle Befunde.`,
    });
    expect(
      pruefwertNotice({ status: "unbestaetigt", seq: 46, befunde: [befund, "vat_returns: Zeilensicherheit auf vat_returns eingeschaltet"] }).text,
    ).toContain("(2 Befunde, etwa");
  });

  // Nur das Nachrechnen ist abgebrochen, der Sollbestand stimmt (#1716)
  it("sagt bei einem Abbruch des Nachrechnens nicht, der Sollbestand weiche ab", () => {
    const befund = "haben_integrity_problems: Prüfung von Kette und Siegeln abgebrochen: Integritätsprüfung kennt x im Siegel von y nicht";
    const { text } = pruefwertNotice({ status: "unbestaetigt", seq: 46, befunde: [befund] });
    expect(text).toContain("Das Nachrechnen der Kette ist abgebrochen (ein Befund, etwa");
    expect(text).not.toContain("Sollbestand");
  });

  // Den Namen eines fremden Objekts wählt, wer die Datenbank ändert; er macht aus einer Abweichung keinen Abbruch (#1716)
  it("nennt den Sollbestand, wenn nur ein Objektname im Befund wie ein Abbruch klingt oder ein Abbruch dazukommt", () => {
    const fremd = "Datenbank: Zusätzliche Relation Prüfung von Kette und Siegeln abgebrochen im Systemschema pg_catalog";
    const abbruch = "haben_integrity_problems: Prüfung von Kette und Siegeln abgebrochen: function haben_integrity_problems(integer) does not exist";
    expect(pruefwertNotice({ status: "unbestaetigt", seq: 46, befunde: [fremd] }).text).toContain("Die Datenbank weicht vom Sollbestand ab (ein Befund");
    expect(pruefwertNotice({ status: "unbestaetigt", seq: 46, befunde: [fremd, abbruch] }).text).toContain(
      "Die Datenbank weicht vom Sollbestand ab (2 Befunde",
    );
  });

  it("meldet die übrigen Ergebnisse des Prüfwert-Vergleichs wie bisher", () => {
    expect(pruefwertNotice({ status: "ok", seq: 7 }).tone).toBe("ok");
    expect(pruefwertNotice({ status: "beschaedigt", seq: 7, first: 2, befund: "Inhalt passt nicht zum Hash" }).text).toBe(
      "Prüfwert Nr. 7 stimmt, aber Eintrag Nr. 2 davor passt nicht mehr zur Kette (Inhalt passt nicht zum Hash). Er wurde nachträglich verändert.",
    );
    expect(pruefwertNotice({ status: "abweichend", seq: 7, expected: "aa", actual: "bb" }).tone).toBe("danger");
    expect(pruefwertNotice({ status: "fehlt", seq: 9, head: 7 }).text).toContain("Eintrag Nr. 9 fehlt, das Protokoll endet bei Nr. 7.");
  });
});
