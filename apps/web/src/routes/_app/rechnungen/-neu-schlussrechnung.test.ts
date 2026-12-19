import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/* Schlussrechnung (#2512) von der Abschlagsrechnung aus (/rechnungen/neu?schluss=…) an einen Kunden mit Vorgabe */

const seite = vi.hoisted(() => ({ loader: null as unknown, search: {} as Record<string, string>, initial: null as null | Record<string, unknown> }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ ...options, useLoaderData: () => seite.loader, useSearch: () => seite.search }),
}));
vi.mock("../../../server/functions/invoices.ts", () => ({ getNewInvoice: async () => null }));
vi.mock("../../../components/InvoiceEditor.tsx", () => ({
  InvoiceEditor: (props: { initial: Record<string, unknown> }) => {
    seite.initial = props.initial;
    return null;
  },
}));

const { Route } = await import("./neu.tsx");

const draft = {
  contactId: null,
  issueDate: "2026-12-18",
  paymentTermDays: 14,
  skonto: [],
  format: "zugferd",
  taxTreatment: "regulaer",
  exemptionReason: "",
  priceMode: "netto",
  language: "de",
  variant: null,
  deducts: [],
  lines: [{ description: "", quantity: 1000, unit: "Std.", unitPrice: 0, taxRate: 1900 }],
};
const bautraeger = {
  id: "k1",
  name: "Bauträger Beispiel GmbH",
  isCustomer: true,
  leitwegId: "",
  defaultFormat: null,
  skonto: null,
  language: "de",
  taxTreatment: "bauleistung_13b",
  taxExemption: null,
};
const abschlag = {
  id: "a1",
  contactId: "k1",
  quoteId: null,
  number: "RE-2026-001",
  issueDate: "2026-10-01",
  gross: 119_000,
  rates: [1900],
  taxTreatment: "regulaer",
  currency: "EUR",
  taxDetails: null,
  exemptionReason: "",
  priceMode: "netto",
  propertyRetention: false,
  groupedNumbering: false,
};

describe("Neue Rechnung: Schlussrechnung an einen Kunden mit Vorgabe (#2512)", () => {
  it("behält Behandlung und Sätze der Abschlagsrechnung, auch wenn der Kunde eine andere Vorgabe hat", () => {
    seite.loader = {
      draft,
      kontext: { contacts: [bautraeger], abschlaege: [abschlag], companySkonto: [], contactPersons: [], bankverbindungen: [], kleinunternehmer: false },
    };
    seite.search = { schluss: "a1" };
    renderToStaticMarkup(createElement((Route as unknown as { component: () => null }).component));
    expect(seite.initial).toMatchObject({ variant: "schluss", taxTreatment: "regulaer" });
    // Regelsatz wie in der regulär besteuerten Abschlagsrechnung, nicht 0 % aus der Vorgabe § 13b
    expect(seite.initial!.lines).toEqual([expect.objectContaining({ taxRate: 1900 })]);
  });
});
