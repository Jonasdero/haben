import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";

/** Kunde im EU-Ausland (#3656) in der Vorlage gewählt; dieselbe kleine Hook-Laufzeit wie in invoice-editor-kundenwechsel.test.ts */
const laufzeit = vi.hoisted(() => {
  const slots: { value: unknown; queue: unknown[] }[] = [];
  let index = 0;
  const slot = (init: () => unknown) => {
    const i = index++;
    slots[i] ??= { value: init(), queue: [] };
    return slots[i]!;
  };
  return {
    slots,
    beginne: () => {
      index = 0;
    },
    useState(init: unknown) {
      const s = slot(() => (typeof init === "function" ? (init as () => unknown)() : init));
      return [s.value, (update: unknown) => s.queue.push(update)];
    },
    useRef: (init: unknown) => slot(() => ({ current: init })).value,
    anwenden() {
      for (const s of slots) for (const u of s.queue.splice(0)) s.value = typeof u === "function" ? (u as (prev: unknown) => unknown)(s.value) : u;
    },
  };
});
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: laufzeit.useState,
  useRef: laufzeit.useRef,
  useId: () => "id",
  useCallback: (fn: unknown) => fn,
  useMemo: (fn: () => unknown) => fn(),
  useEffect: () => {},
  useLayoutEffect: () => {},
}));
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
type El = ReactElement<Record<string, unknown>>;
function finde(knoten: unknown, passt: (e: El) => boolean): El | undefined {
  if (Array.isArray(knoten)) return knoten.map((k) => finde(k, passt)).find(Boolean);
  if (!knoten || typeof knoten !== "object" || !("props" in knoten)) return undefined;
  const e = knoten as El;
  return passt(e) ? e : finde(e.props.children, passt);
}

const kunde = (id: string, land: string, plz: string) => ({ id, name: id, land, plz, taxTreatment: null, taxExemption: null });
const initial = {
  ...{ name: "Onlinekurs", active: true, contactId: "", format: "zugferd", paymentTermDays: 14, intro: "", note: "" },
  ...{ propertyRetention: false, groupedNumbering: false, taxTreatment: "regulaer", taxDetails: null, exemptionReason: "", priceMode: "netto" },
  lines: [{ description: "Onlinekurs", detail: "", quantity: 1000, unit: "Stk.", unitPrice: 20_000, taxRate: 1900 }],
  ...{ recurrence: "P1M", nextDate: "2026-12-31", endDate: null, servicePeriod: "laufend", mode: "festschreiben" },
  ...{ sendByMail: false, paymentMethod: "ueberweisung", letterheadProfileId: null, contactPersonId: null },
} as Props["initial"];

function formular() {
  laufzeit.anwenden();
  laufzeit.beginne();
  const baum = RecurringForm({
    ...{ initial, contactPersons: [], articles: [], kostenstellen: [], kleinunternehmer: false, busy: false },
    contacts: [kunde("wien", "AT", "1010"), kunde("bonn", "DE", "53111")] as unknown as Props["contacts"],
    ...{ run: async () => true, preview: {} as Props["preview"], onSubmit: async () => undefined },
  });
  const abschnitte = finde(baum, (e) => "abschnitt" in e.props && "steuer" in e.props)!;
  return {
    waehle: finde(baum, (e) => "onChooseContact" in e.props)!.props.onChooseContact as (id: string) => void,
    steuerOffen: (abschnitte.props.abschnitt as (id: string) => { offen: boolean })("steuer").offen,
  };
}

beforeEach(() => {
  laufzeit.slots.length = 0;
});

it("klappt „Steuer“ auf, wenn der gewählte Kunde die Frage auslöst, sonst nicht (#3656)", () => {
  formular().waehle("bonn");
  expect(formular().steuerOffen).toBe(false);
  formular().waehle("wien");
  expect(formular().steuerOffen).toBe(true);
});
