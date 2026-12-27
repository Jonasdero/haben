import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Frage zum Privatkunden im EU-Ausland (#3656) im Formular für fremde Rechnungen; dieselbe kleine Hook-Laufzeit wie in invoice-editor-kundenwechsel.test.ts */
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
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ invalidate: async () => {}, navigate: async () => {} }),
}));
vi.mock("../server/functions/fremdrechnung.ts", () => ({ adoptForeignInvoiceFn: vi.fn(), previewForeignInvoice: vi.fn(), readForeignInvoice: vi.fn() }));

const { ForeignInvoiceForm } = await import("./ForeignInvoiceForm.tsx");

type El = ReactElement<Record<string, unknown>>;
/** Erstes Element, dessen Eigenschaften passen; Kinder ohne sie zu rendern */
function finde(knoten: unknown, passt: (e: El) => boolean): El | undefined {
  if (Array.isArray(knoten)) return knoten.map((k) => finde(k, passt)).find(Boolean);
  if (!knoten || typeof knoten !== "object" || !("props" in knoten)) return undefined;
  const e = knoten as El;
  return passt(e) ? e : finde(e.props.children, passt);
}

const digital = { isPrivateCustomer: true, supplyKind: "electronic_or_distance" };
const read = {
  proposal: {
    from: "zugferd",
    number: "SHOP-1",
    issueDate: "2026-09-20",
    dueDate: "2026-10-04",
    art: "rechnung",
    serviceFrom: null,
    serviceTo: null,
    taxTreatment: "regulaer",
    taxes: [{ rate: 1900, net: 10_000, tax: 1_900 }],
    assetDisposal: false,
    euConsumer: digital,
    kost1Id: null,
    kost2Id: null,
    contactId: "wien",
    buyerName: null,
    buyerContact: null,
    warnings: [],
    buyerOrderReference: "",
    sellerOrderReference: "",
    paymentReference: "",
  },
  customers: [
    { id: "wien", name: "Leopold", land: "AT", plz: "1010" },
    { id: "lyon", name: "Camille", land: "FR", plz: "69002" },
    { id: "bonn", name: "Bonn", land: "DE", plz: "53111" },
  ],
  kostenstellen: [],
  kleinunternehmer: false,
  kleinunternehmerStand: { heute: false, aenderungen: [], regelbesteuerungAb: null },
  voranmeldung: null,
} as never;

function formular() {
  laufzeit.anwenden();
  laufzeit.beginne();
  const baum = ForeignInvoiceForm({ file: {} as File, read, onClose: () => {} });
  const vorschau = finde(baum, (e) => "stand" in e.props && "angaben" in e.props)!;
  const kunde = finde(baum, (e) => "onContactId" in e.props)!;
  const steuer = finde(baum, (e) => "steuer" in e.props && "basics" in e.props)!;
  const abschnitt = (steuer.type as (p: object) => El)(steuer.props);
  return {
    angaben: vorschau.props.angaben as { taxDetails: unknown },
    waehle: kunde.props.onContactId as (id: string) => void,
    euKunde: abschnitt.props.euKunde,
    antworte: finde((abschnitt.type as (p: object) => El)(abschnitt.props), (e) => "land" in e.props && "abschluss" in e.props)?.props.update as
      | ((patch: object) => void)
      | undefined,
  };
}

describe("Fremde Rechnung an einen Kunden im EU-Ausland (#3656)", () => {
  beforeEach(() => {
    laufzeit.slots.length = 0;
  });

  it("übernimmt die Antwort der REST-API in die Angaben und zeigt die Frage", () => {
    const f = formular();
    expect(f.euKunde).toMatchObject({ land: "AT", antwort: digital });
    expect(f.angaben.taxDetails).toMatchObject({ euConsumer: digital });
  });
  it("verwirft sie beim Kundenwechsel und fragt neu", () => {
    formular().waehle("lyon");
    const f = formular();
    expect(f.euKunde).toMatchObject({ land: "FR", antwort: undefined });
    expect(f.angaben.taxDetails).toBeNull();
  });
  it("übernimmt die Antwort aus dem Formular in die Angaben", () => {
    formular().waehle("lyon");
    formular().antworte!({ euConsumer: digital });
    expect(formular().angaben.taxDetails).toMatchObject({ euConsumer: digital });
  });
  it("fragt bei einem Kunden in Deutschland nicht", () => {
    formular().waehle("bonn");
    expect(formular().euKunde).toBeUndefined();
  });
});
