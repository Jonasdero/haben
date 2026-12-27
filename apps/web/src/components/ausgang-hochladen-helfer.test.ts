import { describe, expect, it } from "vitest";
import type { Hochgeladen } from "../server/modules/belege/index.ts";
import { anzahlWartend, doppelteNummern, ergebnisText, hinweisOf } from "./ausgang-hochladen-helfer.ts";
import { eingeliefertOf, quelleOf } from "./postfach-ausgang-helfer.ts";

const datei = (over: Partial<Hochgeladen> = {}): Hochgeladen => ({
  filename: "a.pdf",
  stand: "neu",
  sha256: "a",
  nummer: "SHOP-1",
  nummerVergeben: false,
  rechnung: null,
  grund: null,
  ...over,
});

// #4170: Liste nach dem Hochladen mehrerer Ausgangsrechnungen
describe("Hinweise je hochgeladener Datei", () => {
  it("nennt eine Nummer doppelt nur, wenn verschiedene wartende Dateien sie tragen", () => {
    expect(doppelteNummern([datei(), datei({ stand: "wartet" })])).toEqual(new Set());
    expect(doppelteNummern([datei(), datei({ sha256: "b", stand: "wieder" })])).toEqual(new Set(["SHOP-1"]));
    expect(doppelteNummern([datei(), datei({ sha256: "b", stand: "vorhanden" })])).toEqual(new Set());
    expect(doppelteNummern([datei({ nummer: null }), datei({ nummer: null, sha256: "b" })])).toEqual(new Set());
  });

  it("nennt das Ergebnis in Einzahl und Mehrzahl", () => {
    expect(ergebnisText([datei()], 2)).toBe("1 von 2 Dateien wartet unter „Zu übernehmen“. Gebucht ist noch nichts.");
    expect(ergebnisText([datei(), datei({ sha256: "b" })], 2)).toBe("2 von 2 Dateien warten unter „Zu übernehmen“. Gebucht ist noch nichts.");
  });

  it("zeigt Wartendes ruhig (DESIGN.md › Status)", () => {
    expect(hinweisOf(datei(), new Set()).tone).toBe("neutral");
  });

  it("zählt jede wartende Datei einmal", () => {
    const liste = [datei(), datei({ stand: "wartet" }), datei({ sha256: "b" }), datei({ sha256: null, stand: "abgelehnt" })];
    expect(anzahlWartend(liste)).toBe(2);
  });

  it.each([
    [datei(), "Wartet", null],
    [datei({ stand: "wieder" }), "Wartet", "war verworfen"],
    [datei({ nummerVergeben: true }), "Nummer gibt es schon", null],
    [datei({ stand: "wieder", nummerVergeben: true }), "Nummer gibt es schon", "war verworfen"],
    [datei({ stand: "wartet" }), "Dieselbe Datei", "wartet schon"],
    [datei({ stand: "wartet", nummerVergeben: true }), "Dieselbe Datei", "wartet schon, Nummer gibt es schon"],
    [datei({ stand: "uebernommen" }), "Dieselbe Datei", "schon übernommen"],
    [datei({ stand: "vorhanden", rechnung: "SHOP-9" }), "Dieselbe Datei", "liegt schon als Rechnung SHOP-9 in Haben"],
    [datei({ stand: "abgelehnt", grund: "a.pdf: Die Datei ist leer." }), "Abgelehnt", "a.pdf: Die Datei ist leer."],
  ])("%o → %s", (eintrag, text, detail) => {
    expect(hinweisOf(eintrag, new Set())).toMatchObject({ text, detail });
  });

  it("nennt die doppelte Nummer, wenn sie in Haben noch nicht vergeben ist", () => {
    expect(hinweisOf(datei(), new Set(["SHOP-1"]))).toMatchObject({ text: "Nummer doppelt", tone: "warn" });
  });

  it("nennt als Quelle „Hochgeladen“", () => {
    const eintrag = { herkunft: "upload" as const, sender: "" };
    expect([quelleOf(eintrag), eingeliefertOf(eintrag)]).toEqual(["Hochgeladen", "Hochgeladen"]);
  });
});
