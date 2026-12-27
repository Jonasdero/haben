import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Detail } from "./-beleg-vorschau.tsx";
import { useDocumentForm } from "./-beleg-zustand.ts";

vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: vi.fn() }) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => vi.fn() }));
vi.mock("../../../server/functions/documents.ts", () => ({ saveDocument: vi.fn() }));
vi.mock("../../../lib/use-fokus-nach-sperre.ts", () => ({ useFokusNachSperre: () => {} }));

const container = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  addEventListener: () => {},
  removeEventListener: () => {},
  ownerDocument: { addEventListener: () => {}, removeEventListener: () => {} },
} as unknown as HTMLElement;

/** Ein Beleg nach § 13b, dessen Steuer (18,00 €) nicht zu 100,00 € und 19 % passt, wie ihn die frühere Maske zuließ */
function detail(overrides: Record<string, unknown> = {}): Detail {
  return {
    today: "2026-12-21",
    document: {
      ...{ id: "beleg-1", supplierName: "Beispiel Cloud Ltd.", supplierUstId: "", supplierContactId: null, invoiceNumber: "A-1" },
      ...{ documentDate: "2026-12-01", dueDate: null, serviceFrom: null, serviceTo: null, payment: "bank", paidAt: null, asset: null, note: "" },
      ...{ vorsteuerAnteil: null, vorsteuerAbzug: true, erstattetBezahltes: false, averageTaxRateApplies: false, teilleistungen13b: false },
      ...{ reverseCharge: "eu_leistung", currency: "EUR", exchangeRate: null, exchangeRateSource: null, exchangeRateDate: null },
      ...{ statedGross: null, extractedBy: null, abrechnung: null, gross: 10_000, status: "neu", extractionStatus: "fertig", privateShare: 0 },
      updatedAt: new Date("2026-12-01T09:00:00Z"),
      ...overrides,
    },
    amounts: [{ taxRate: 1900, net: 10_000, tax: 1_800, vorsteuerAnteil: null, originalNet: null, originalTax: null }],
    positionen: [{ category: "software", ownAccountId: null, description: "", taxRate: 1900, net: 10_000, tax: 1_800, originalNet: null }],
    lautBeleg: null,
    bewirtung: { fassungen: [], ich: "Max Mustermann" },
    issues: [],
    suppliers: [],
    privatanteilAmBeleg: false,
    kleinunternehmer: false,
    ohneVorsteuerabzug: false,
  } as unknown as Detail;
}

type Eingang = Parameters<typeof useDocumentForm>[0];

function Probe(props: Eingang) {
  useDocumentForm(props);
  return null;
}

/** Meldet das Formular den Beleg gleich nach dem Laden als geändert? */
async function geaendertBeimOeffnen(data: Detail, inhaber = true) {
  const onDirtyChange = vi.fn<NonNullable<Eingang["onDirtyChange"]>>();
  const root = createRoot(container);
  await act(async () => root.render(createElement(Probe, { data, inhaber, onDirtyChange })));
  await act(async () => root.unmount());
  return onDirtyChange.mock.lastCall?.[0];
}

describe("Wann überholte Beträge das Formular beim Öffnen als geändert zeigen", () => {
  it("der offene Entwurf des Inhabers", async () => {
    expect(await geaendertBeimOeffnen(detail())).toBe(true);
  });

  it("nicht der gebuchte Beleg, nicht die Ansicht der Steuerberatung, nicht während der Auslesung", async () => {
    expect(await geaendertBeimOeffnen(detail({ status: "gebucht" }))).toBe(false);
    expect(await geaendertBeimOeffnen(detail(), false)).toBe(false);
    expect(await geaendertBeimOeffnen(detail({ extractionStatus: "laeuft" }))).toBe(false);
    expect(await geaendertBeimOeffnen(detail({ extractionStatus: "wartet" }))).toBe(false);
  });
});
