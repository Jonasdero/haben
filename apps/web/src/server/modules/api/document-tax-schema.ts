import { inBasisPoints, inCents } from "@haben/core";
import { z } from "zod";

/** Steuerfelder der Belegantwort; die Satzanteile bleiben neben der ausgewiesenen Originalsteuer sichtbar. */
export const documentTaxShape = {
  vorsteuerAnteil: inBasisPoints(z.number().int().min(0).max(10_000))
    .nullable()
    .describe(
      "Abziehbarer Anteil in Basispunkten; bei Entwürfen null = Vorgabe von Firma oder Betrieb, gebucht historisch festgehalten. Gebucht null bei gemischtem Abzug (Positionen verschiedener Betriebe): je Position, siehe lines[].vorsteuerAnteil",
    ),
  vorsteuerAbzug: z
    .boolean()
    .describe(
      "Gespeichert: wenigstens ein Steuersatz oder eine Position erlaubt Vorsteuerabzug; Rückfall für Altbelege ohne Anteil. Bei gemischtem Abzug (vorsteuerAnteil null, lines[].vorsteuerAnteil gesetzt) gilt der Anteil je Position, nicht 100 %",
    ),
  amounts: z
    .array(
      z.object({
        taxRate: inBasisPoints(z.number().int()).describe("Basispunkte"),
        net: inCents(z.number().int()),
        tax: inCents(z.number().int()),
        vorsteuerAnteil: inBasisPoints(z.number().int().min(0).max(10_000))
          .nullable()
          .describe(
            "Abziehbarer Anteil in Basispunkten; null erbt den Beleganteil, bei gemischtem Abzug gilt der Anteil je Position (lines[].vorsteuerAnteil)",
          ),
      }),
    )
    .describe("Beträge je Steuersatz in Euro-Cent"),
};
