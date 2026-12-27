import { describe, expect, it } from "vitest";
import { TEXTS } from "./i18n.ts";
import { BELEGTEXT_PLATZHALTER, BELEGTEXT_VORLAGEN, belegtextBeispiel, belegtextProblem, parseBelegtextPlatzhalter } from "./belegtexte.ts";

describe("Belegtext-Vorlagen", () => {
  it("führt stabile Slugs mit vollständigen DE- und EN-Standardtexten", () => {
    expect(BELEGTEXT_VORLAGEN.map(({ slug }) => slug)).toEqual([
      "rechnung.zahlung.ueberweisung",
      "rechnung.zahlung.bereits_bezahlt",
      "rechnung.zahlung.lastschrift",
      "rechnung.storno",
      "rechnung.korrektur",
      "rechnung.zahlung.keine",
      "rechnung.zahlung.skonto",
      "angebot.schlusssatz",
    ]);
    for (const vorlage of BELEGTEXT_VORLAGEN) {
      for (const sprache of ["de", "en"] as const) {
        expect(belegtextProblem(vorlage.standard[sprache], vorlage.slug)).toBeNull();
      }
    }
  });

  it("erfordert alle für den Slug vorgesehenen Platzhalter", () => {
    expect(belegtextProblem("Bitte bis {faellig} mit Kundennummer {kundennummer} zahlen.", "rechnung.zahlung.ueberweisung")).toBeNull();
    expect(belegtextBeispiel("Customer no. {kundennummer}", "en")).toBe("Customer no. K-0001");
    expect(belegtextProblem("Bitte {faellig} zahlen.", "rechnung.zahlung.ueberweisung")).toBeNull();
    expect(belegtextProblem("Bitte zahlen.", "rechnung.zahlung.ueberweisung")).toMatch(/\{faellig\} fehlt/);
    expect(belegtextProblem("Bitte {faellig} und {unbekannt} zahlen.", "rechnung.zahlung.ueberweisung")).toMatch(/Unbekannter Platzhalter/);
    expect(belegtextProblem("{faellig} {faellig}", "rechnung.zahlung.ueberweisung")).toBeNull();
  });

  it("weist unvollständige oder kaputte Platzhalter zurück", () => {
    expect(belegtextProblem("{betrag} am {einzugsdatum}", "rechnung.zahlung.lastschrift")).toMatch(/\{iban\} fehlt/);
    expect(belegtextProblem("Text {kaputt", "rechnung.storno")).toBe("Ungültiger Platzhalter.");
  });

  it("formatiert Beispielwerte mit denselben Platzhalterparsern wie die Belegansicht", () => {
    expect(BELEGTEXT_VORLAGEN.flatMap(({ platzhalter }) => platzhalter).every((name) => BELEGTEXT_PLATZHALTER[name])).toBe(true);
    expect(parseBelegtextPlatzhalter("faellig", "2027-01-04", "en")).toBe("4 Jan 2027");
    expect(belegtextBeispiel("Please transfer the amount by {faellig}, quoting the invoice number.", "en")).toBe(
      "Please transfer the amount by 4 Jan 2027, quoting the invoice number.",
    );
  });

  it("behält die bisherigen Sätze als Vorgabe in beiden Sprachen bei", () => {
    const text = (slug: (typeof BELEGTEXT_VORLAGEN)[number]["slug"], sprache: "de" | "en", werte: Record<string, string>) => {
      const standard = BELEGTEXT_VORLAGEN.find((vorlage) => vorlage.slug === slug)!.standard[sprache];
      return standard.replace(/\{(\w+)\}/g, (_token, name: string) => werte[name]!);
    };
    for (const [sprache, datum, bar] of [
      ["de", "02.11.2026", " bar bezahlt"],
      ["en", "2 Nov 2026", "paid in cash"],
    ] as const) {
      expect(text("rechnung.zahlung.ueberweisung", sprache, { faellig: datum })).toBe(TEXTS[sprache].payBy(datum));
      expect(text("rechnung.zahlung.bereits_bezahlt", sprache, { bezahlt_am: datum, bezahlt_ueber: bar })).toBe(TEXTS[sprache].paidOn(datum, "bar"));
      expect(text("rechnung.zahlung.keine", sprache, {})).toBe(TEXTS[sprache].noPayment);
      expect(text("rechnung.storno", sprache, {})).toBe(TEXTS[sprache].cancellation);
      expect(text("rechnung.korrektur", sprache, {})).toBe(TEXTS[sprache].correction);
      expect(text("angebot.schlusssatz", sprache, { gueltig: datum })).toBe(TEXTS[sprache].quoteValid(datum));
    }
  });
});
