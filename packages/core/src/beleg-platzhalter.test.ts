import { describe, expect, it } from "vitest";
import {
  ANGEBOT_PLATZHALTER,
  ANREDE_STANDARD,
  anredeVon,
  BELEG_PLATZHALTER,
  eigenerSatz,
  MAHNUNG_PLATZHALTER,
  RECHNUNG_PLATZHALTER,
  SATZ_VORGABE,
} from "./beleg-platzhalter.ts";

// Eigener Satz unter der Summe aus den Firmendaten (#1211): gespeichert wird nur, was von der Vorgabe abweicht
describe("eigenerSatz", () => {
  it("nimmt einen eigenen Satz mit Platzhaltern, getrimmt und in einer Zeile", () => {
    expect(eigenerSatz("  Bitte zahle {betrag}\nbis zum   {faellig}. ", "rechnung")).toBe("Bitte zahle {betrag} bis zum {faellig}.");
  });

  it("speichert die Vorgabe und ein leeres Feld als leer, damit eine spätere Vorgabe ankommt", () => {
    expect(eigenerSatz(SATZ_VORGABE.rechnung, "rechnung")).toBe("");
    expect(eigenerSatz(` ${SATZ_VORGABE.angebot}\n`, "angebot")).toBe("");
    expect(eigenerSatz("   ", "angebot")).toBe("");
  });

  it("vergleicht mit der Vorgabe der eigenen Belegart", () => {
    expect(eigenerSatz(SATZ_VORGABE.angebot, "rechnung")).toBe(SATZ_VORGABE.angebot);
  });

  it("hat als Vorgabe die bisherigen Sätze mit den Platzhaltern für Fälligkeit und Gültigkeit", () => {
    expect(SATZ_VORGABE).toEqual({
      rechnung: "Bitte überweisen Sie den Betrag bis zum {faellig} unter Angabe der Rechnungsnummer.",
      angebot: "Dieses Angebot gilt bis zum {gueltig}. Wir freuen uns auf Ihren Auftrag.",
    });
  });
});

// Persönliche Anrede (#3129): die hinterlegte Anrede der gewählten Person, sonst ein neutraler Standard, nie aus dem Namen abgeleitet
describe("anredeVon", () => {
  it("nimmt die hinterlegte Anrede der Person", () => {
    expect(anredeVon({ name: "Mara Muster", anrede: "Sehr geehrte Frau Muster" })).toBe("Sehr geehrte Frau Muster");
  });

  it("schneidet Leerraum am Rand ab", () => {
    expect(anredeVon({ anrede: "  Hallo Herr Beispiel \n" })).toBe("Hallo Herr Beispiel");
  });

  it("nennt ohne gewählte Person „Guten Tag“", () => {
    expect(anredeVon(undefined)).toBe("Guten Tag");
    expect(anredeVon(null)).toBe("Guten Tag");
    expect(ANREDE_STANDARD).toBe("Guten Tag");
  });

  it("nennt ohne hinterlegte oder mit leerer Anrede „Guten Tag“", () => {
    expect(anredeVon({ anrede: "" })).toBe("Guten Tag");
    expect(anredeVon({ anrede: "   " })).toBe("Guten Tag");
    expect(anredeVon({})).toBe("Guten Tag");
  });

  it("leitet nichts aus dem Namen ab: Ein Name mit „Frau“ ergibt ohne Anrede trotzdem „Guten Tag“", () => {
    expect(anredeVon({ name: "Frau Mara Muster" })).toBe("Guten Tag");
    expect(anredeVon({ name: "Herr Jonas Beispiel", anrede: "" })).toBe("Guten Tag");
  });

  // Anrede am Kontakt (#3847), etwa bei einem Einzelunternehmen ohne eigenen Ansprechpartner
  it("nimmt ohne gewählte Person die Anrede des Kunden, sonst „Guten Tag“", () => {
    const kunde = { name: "Mara Muster Fotografie", anrede: " Sehr geehrte Frau Muster " };
    expect(anredeVon(undefined, kunde)).toBe("Sehr geehrte Frau Muster");
    expect(anredeVon(null, kunde)).toBe("Sehr geehrte Frau Muster");
    expect(anredeVon(undefined, { name: "Frau Mara Muster", anrede: "" })).toBe("Guten Tag");
    expect(anredeVon(undefined, null)).toBe("Guten Tag");
  });

  it("bleibt mit gewählter Person bei deren Anrede, auch wenn sie keine hat: Der Kunde gilt nur ohne Person", () => {
    const kunde = { name: "Mara Muster Fotografie", anrede: "Sehr geehrte Frau Muster" };
    expect(anredeVon({ name: "Jonas Beispiel", anrede: "Hallo Jonas" }, kunde)).toBe("Hallo Jonas");
    expect(anredeVon({ name: "Jonas Beispiel", anrede: "" }, kunde)).toBe("Guten Tag");
    expect(anredeVon({ name: "Jonas Beispiel" }, kunde)).toBe("Guten Tag");
  });
});

describe("Platzhalter {anrede}", () => {
  it("steht in der Gruppe „Kunde und Firma“ gleich nach {ansprechpartner} und nennt den Standard", () => {
    const namen = Object.keys(BELEG_PLATZHALTER);
    expect(namen.indexOf("anrede")).toBe(namen.indexOf("ansprechpartner") + 1);
    expect(BELEG_PLATZHALTER.anrede).toMatchObject({ group: "Kunde und Firma" });
    expect(BELEG_PLATZHALTER.anrede.description).toContain(ANREDE_STANDARD);
  });

  it("gilt in Rechnung und Angebot, nicht in Mahnung", () => {
    expect(Object.keys(RECHNUNG_PLATZHALTER)).toContain("anrede");
    expect(Object.keys(ANGEBOT_PLATZHALTER)).toContain("anrede");
    expect(Object.keys(MAHNUNG_PLATZHALTER)).not.toContain("anrede");
  });
});
