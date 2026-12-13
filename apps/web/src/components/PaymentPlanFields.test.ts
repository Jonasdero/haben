import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PaymentPlanFields, parsePlanRows, type PlanRowState } from "./PaymentPlanFields.tsx";

const zeile = (kind: PlanRowState["kind"], value: string): PlanRowState => ({ key: 1, label: " Anzahlung ", kind, value, due: " bei Auftrag " });

it.each([
  ["CHF", "CHF", "CHF"],
  ["EUR", "€", "Euro"],
])("beschriftet feste Beträge im %s-Zahlungsplan", (currency, symbol, name) => {
  const html = renderToStaticMarkup(
    createElement(PaymentPlanFields, {
      id: "plan",
      rows: [zeile("betrag", "150,00"), { ...zeile("rest", ""), key: 2 }],
      onChange: () => undefined,
      currency,
    }),
  );
  expect(html).toContain(`aria-label="Anteil Zahlung 1 in ${name}"`);
  expect(html).toContain(`<span class="select-value">${symbol} netto</span>`);
});

describe("parsePlanRows", () => {
  it("liest Prozent als Basispunkte und Beträge als Cent", () => {
    expect(parsePlanRows([zeile("prozent", "30"), zeile("betrag", "1.500,00"), zeile("rest", "")])).toEqual({
      rows: [
        { label: "Anzahlung", due: "bei Auftrag", share: { kind: "prozent", value: 3000 } },
        { label: "Anzahlung", due: "bei Auftrag", share: { kind: "betrag", value: 150_000 } },
        { label: "Anzahlung", due: "bei Auftrag", share: { kind: "rest" } },
      ],
      valid: true,
    });
  });

  it.each([
    ["prozent", "0"],
    ["prozent", "100,01"],
    ["prozent", "abc"],
    ["betrag", "0"],
    ["betrag", "-5"],
    ["betrag", "abc"],
  ] as const)("%s „%s“ ist ungültig", (kind, value) => {
    expect(parsePlanRows([zeile(kind, value)]).valid).toBe(false);
  });

  it("liest den Anteil wie jedes Prozentfeld, auch mit „%“ und Dezimalpunkt (#1222)", () => {
    expect(parsePlanRows([zeile("prozent", "30 %")]).rows[0]?.share).toEqual({ kind: "prozent", value: 3000 });
    expect(parsePlanRows([zeile("prozent", "33.33")]).rows[0]?.share).toEqual({ kind: "prozent", value: 3333 });
  });

  it("100 % ist gültig, ein Betrag hat keine Obergrenze", () => {
    expect(parsePlanRows([zeile("prozent", "100")]).valid).toBe(true);
    expect(parsePlanRows([zeile("betrag", "250,00")]).valid).toBe(true);
  });
});

describe("Zahlung hinzufügen bei der Höchstzahl (#2233)", () => {
  const html = (zahlungen: number) =>
    renderToStaticMarkup(
      createElement(PaymentPlanFields, {
        id: "plan",
        rows: Array.from({ length: zahlungen }, (_, i) => ({ ...zeile(i === zahlungen - 1 ? "rest" : "prozent", "5"), key: i })),
        onChange: () => undefined,
      }),
    );

  it("bei 12 Zahlungen fehlt der Knopf, an seiner Stelle steht die Grenze", () => {
    expect(html(12)).not.toContain("Zahlung hinzufügen");
    expect(html(12)).toContain(">Höchstens 12 Zahlungen.</p>");
    // „Zahlungsplan entfernen“ bleibt
    expect(html(12)).toContain(">Zahlungsplan entfernen</button>");
  });

  it("darunter steht der Knopf, ohne den Satz", () => {
    expect(html(11)).toContain("</svg> Zahlung hinzufügen</button>");
    expect(html(11)).not.toContain("Höchstens 12 Zahlungen.");
  });
});
