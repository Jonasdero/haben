import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { INVOICE_PREVIEW } from "../lib/vorschau.ts";
import type { DocumentPreview } from "./DocumentPreview.tsx";

/* Privatkunde im EU-Ausland (#3656) in einer gespeicherten Vorlage: was beim Öffnen zu sehen ist */

vi.mock("../server/functions/contacts.ts", () => ({ getContactDetail: vi.fn(), saveContact: vi.fn() }));
vi.mock("../server/functions/bankverbindungen.ts", () => ({ getBankverbindungAuswahl: vi.fn() }));
vi.mock("../server/functions/company.ts", () => ({ getKontaktVorgaben: vi.fn() }));
vi.mock("../server/functions/markenprofile.ts", () => ({ getMarkenprofilAuswahl: vi.fn() }));
vi.mock("./InvoiceAttachments.tsx", () => ({ InvoiceAttachments: () => null }));
vi.mock("../server/functions/recurring.ts", () => ({ renderRecurringPreview: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: async () => {} }), Link: () => null }));
vi.mock("./LineRows.tsx", () => ({ LineRows: () => null }));
vi.mock("./RenderedSheet.tsx", () => ({ RenderedSheet: () => null }));

const { RecurringForm } = await import("./RecurringForm.tsx");
type Props = Parameters<typeof RecurringForm>[0];
type Werte = Props["initial"];

const digital = {
  ...{ exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false },
  euConsumer: { isPrivateCustomer: true, supplyKind: "electronic_or_distance" as const },
};
const kunde = (id: string, land: string, plz: string) => ({ id, name: id, land, plz, taxTreatment: null, taxExemption: null });
const contacts = [kunde("wien", "AT", "1010"), kunde("bonn", "DE", "53111")] as unknown as Props["contacts"];

function formular(patch: Partial<Werte>) {
  const initial: Werte = {
    ...{ name: "Onlinekurs", active: true, contactId: "wien", format: "zugferd", paymentTermDays: 14, intro: "", note: "" },
    ...{ propertyRetention: false, groupedNumbering: false, taxTreatment: "regulaer", taxDetails: null, exemptionReason: "", priceMode: "netto" },
    lines: [{ description: "Onlinekurs", detail: "", quantity: 1000, unit: "Stk.", unitPrice: 20_000, taxRate: 1900 }],
    ...{ recurrence: "P1M", nextDate: "2026-12-31", endDate: null, servicePeriod: "laufend", mode: "festschreiben" },
    ...{ sendByMail: false, paymentMethod: "ueberweisung", letterheadProfileId: null, contactPersonId: null },
    ...patch,
  } as Werte;
  const preview = {
    ...{ config: INVOICE_PREVIEW, layoutRef: { current: null }, paneFocusRef: { current: null } },
    ...{ pinned: false, canPin: true, overlayOpen: false, paneMotion: null },
  } as unknown as DocumentPreview;
  const html = renderToStaticMarkup(
    createElement(RecurringForm, {
      ...{ initial, contactPersons: [], articles: [], contacts, kostenstellen: [], kleinunternehmer: false, busy: false },
      ...{ run: async () => true, preview, onSubmit: async () => undefined },
    }),
  );
  /** Der Abschnitt „Steuer“ bis zum nächsten Abschnitt */
  const steuer = html.match(/<details[^>]*><summary><h2 id="serie-steuer">.*?(?=<h2 id="serie-format">)/)![0];
  return { html, steuer, offen: /^<details[^>]* open/.test(steuer) };
}

describe("Gespeicherte Vorlage an einen Kunden im EU-Ausland (#3656)", () => {
  it("steht mit offener Frage beim Öffnen schon bei „Steuer“ auf, wie ein Rechnungsentwurf", () => {
    expect(formular({}).offen).toBe(true);
  });

  it.each([
    ["mit Antwort", { taxDetails: digital }],
    ["an einen Kunden in Deutschland", { contactId: "bonn" }],
  ])("bleibt %s zu", (_fall, patch) => {
    expect(formular(patch as Partial<Werte>).offen).toBe(false);
  });

  it("zeigt Frage, Zusatz in der Überschrift und den Hinweis unter „Neue Rechnung“, nur solange die Antwort fehlt", () => {
    const offen = formular({});
    expect(offen.steuer).toContain("Kunde in Österreich");
    expect(offen.steuer).toContain("noch nicht geklärt");
    expect(offen.html).toContain("bis dahin zählt jede Rechnung als ungeklärt");
    expect(formular({ taxDetails: digital }).html).not.toContain("bis dahin zählt jede Rechnung als ungeklärt");
    expect(formular({ contactId: "bonn" }).steuer).not.toContain("Kunde in ");
  });
});
