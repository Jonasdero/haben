import { describe, expect, it } from "vitest";
import type { RevenueSource } from "../umsatzsteuer/index.ts";
import { kz43Nr2bis7 } from "./kz43.ts";

/*
 * #2883: In der Jahreserklärung stehen Ausfuhrlieferungen (Zeile 41, ab 2026 Zeile 45, Kz 752) und Umsätze nach § 4 Nr. 2
 * bis 7 UStG (Zeile 42 bzw. 46, „Umsätze nach § ___ UStG“) getrennt; die Voranmeldung zählt beide in Kz 43.
 * Vordruck und Anleitung USt 2 A 2025 und 2026 (BMF-Schreiben vom 29.12.2025).
 */
const quelle = (treatment: RevenueSource["treatment"], base: number, exemptionReason?: string) =>
  ({ type: "invoice", date: "2026-09-15", invoiceId: "i", number: "RE-1", customer: "K", treatment, exemptionReason, rate: 0, base, tax: 0 }) as RevenueSource;

describe("kz43Nr2bis7", () => {
  it("zählt nur steuerfrei mit Vorsteuerabzug, die Ausfuhr bleibt in ihrer Zeile", () => {
    const ergebnis = kz43Nr2bis7([
      { revenue: [quelle("steuerfrei_vorsteuer", 120_000, "Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG."), quelle("ausfuhr", 50_000)] },
      { revenue: [quelle("steuerfrei_vorsteuer", 30_000, "Steuerfrei nach § 4 Nr. 5 UStG.")] },
    ]);
    expect(ergebnis).toEqual({ betrag: 150_000, vorschrift: "4 Nr. 2, 5" });
  });

  it("ohne lesbare Nummer im Hinweis steht der ganze Bereich der Befreiung", () => {
    expect(kz43Nr2bis7([{ revenue: [quelle("steuerfrei_vorsteuer", 10_000, "Steuerfreie Güterbeförderung")] }])).toEqual({
      betrag: 10_000,
      vorschrift: "4 Nr. 2 bis 7",
    });
  });

  it("ein Hinweis mit einem Bereich nennt den ganzen Bereich, nicht nur seine erste Nummer", () => {
    for (const hinweis of ["Steuerfrei nach § 4 Nr. 2 bis 7 UStG.", "Steuerfrei nach § 4 Nr. 2-7 UStG."]) {
      expect(kz43Nr2bis7([{ revenue: [quelle("steuerfrei_vorsteuer", 10_000, hinweis)] }]).vorschrift).toBe("4 Nr. 2 bis 7");
    }
  });

  it("ohne solche Umsätze nichts", () => {
    expect(kz43Nr2bis7([{ revenue: [quelle("ausfuhr", 50_000)] }])).toEqual({ betrag: 0, vorschrift: "" });
  });
});
