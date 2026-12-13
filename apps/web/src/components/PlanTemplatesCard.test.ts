import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlanTemplatesCard } from "./PlanTemplatesCard.tsx";

vi.mock("../server/functions/company.ts", () => ({ savePlanTemplateSettings: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: vi.fn() }) }));

const karte = (vorlagen: number) =>
  renderToStaticMarkup(
    createElement(PlanTemplatesCard, {
      templates: Array.from({ length: vorlagen }, (_, i) => ({
        name: `Vorlage ${i + 1}`,
        rows: [
          { label: "Anzahlung", share: { kind: "prozent" as const, value: 5000 }, due: "Auftrag" },
          { label: "Schluss", share: { kind: "rest" as const }, due: "Abnahme" },
        ],
      })),
    }),
  );

describe("Vorlage hinzufügen bei der Höchstzahl (#2233)", () => {
  it("bei 20 Vorlagen fehlt der Knopf, an seiner Stelle steht die Grenze; „Vorlagen speichern“ bleibt", () => {
    expect(karte(20)).not.toContain("Vorlage hinzufügen");
    expect(karte(20)).toContain(">Höchstens 20 Vorlagen.</p>");
    expect(karte(20)).toContain(">Vorlagen speichern</button>");
  });

  it("darunter steht der Knopf, ohne den Satz", () => {
    expect(karte(19)).toContain("</svg> Vorlage hinzufügen</button>");
    expect(karte(19)).not.toContain("Höchstens 20 Vorlagen.");
  });
});
