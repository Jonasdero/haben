import { describe, expect, it, vi } from "vitest";
import type { LegacySource } from "../../db/schema.ts";

vi.mock("../../db/index.ts", () => ({ db: {}, schema: {} }));
const { hasAsset, openAccountKinds } = await import("./legacy-open-arten.ts");
const { blockerFor } = await import("./legacy-open-gruende.ts");
const { takeoverPositions } = await import("./legacy-open-positionen.ts");
const { papierkramExportAccountKinds } = await import("./papierkram-kategorie.ts");

/** Vom Namen der Kategorie bis zum Grund in der Liste (#3629), alle Beträge erfunden */
type Rechtsform = "einzelunternehmen" | "gmbh";

function grund(source: LegacySource, categoryId: string, name: string, rechtsform: Rechtsform = "einzelunternehmen", tax = 0) {
  const row = { categoryId, name, rate: tax ? 1900 : 0, net: 30_000, tax };
  const beleg = {
    source,
    direction: "ausgabe",
    type: "purchaseinvoice",
    number: "B-1",
    contactName: "Testlieferant",
    currency: "EUR",
    date: "2025-12-01",
    net: 30_000,
    tax,
    gross: 30_000 + tax,
    taxes: [{ rate: row.rate, net: 30_000, tax }],
    raw: {},
    categories: [row],
    positions: [row],
  } as never;
  return blockerFor(beleg, {
    state: { open: 30_000 + tax, issue: null, paidAfter: 0 },
    cutoff: "2025-12-31",
    hasPdf: true,
    fileState: null,
    accountKinds: openAccountKinds(beleg, papierkramExportAccountKinds(beleg), rechtsform),
    rechtsform,
    effectiveGross: 30_000 + tax,
    accountingTypeUnclear: false,
    asset: hasAsset(beleg, new Map()),
    nonDeductible: null,
    positionsProblem: takeoverPositions(beleg, new Map()).problem,
    gewinnermittlung: rechtsform === "gmbh" ? "bilanz" : "euer",
  } as never);
}

describe("Sperrgrund aus dem Namen der Kategorie", () => {
  it.each([
    ["Umsatzsteuer-Vorauszahlungen, Säumniszuschläge", "einzelunternehmen"],
    ["Umsatzsteuer-Vorauszahlungen, Säumniszuschläge", "gmbh"],
    ["Zinsabschlagsteuer, Sonstiges", "einzelunternehmen"],
    ["Kapitalertragsteuer, Sonstiges", "einzelunternehmen"],
  ] as const)("Papierkram: „%s“ gemischt (%s)", (kategorien, rechtsform) => {
    expect(grund("papierkram-export", kategorien, "", rechtsform)).toMatch(/^teils .* nur den betrieblichen Teil von Hand erfassen/);
  });

  it("sperrt Tilgung und Zinsen in einem Betrag auch bei der GmbH", () => {
    expect(grund("lexoffice", "k", "Tilgung und Zinsen", "gmbh")).toMatch(/^teils /);
    expect(grund("lexoffice", "k", "Zinsen Darlehen", "gmbh")).toBeNull();
  });

  it("nennt bei der Einkommensteuer aus Papierkram die Steuerzahlung", () => {
    expect(grund("papierkram-export", "Einkommensteuer", "")).toMatch(/^Einkommensteuer – privat, .*„Steuerzahlung“/);
  });

  it("lässt eine Beratung mit Umsatzsteuer Ausgabe, auch wenn sie die Einkommensteuer nennt", () => {
    expect(grund("lexoffice", "k", "Beratung Einkommensteuer", "einzelunternehmen", 5_700)).toBeNull();
  });
});
