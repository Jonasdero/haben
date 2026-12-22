import { describe, expect, it, vi } from "vitest";

/*
 * Kundenwechsel im Rechnungseditor mit Umsatzsteuer-Vorgabe (#2512). Ohne DOM spielt eine kleine Hook-Laufzeit React nach: Updates eines Hooks werden
 * wie in React der Reihe nach angewandt, eine Funktion auf den Stand davor, ein Wert ersetzt ihn.
 */

const laufzeit = vi.hoisted(() => {
  const slots: { value: unknown; queue: unknown[] }[] = [];
  let index = 0;
  return {
    slots,
    beginne() {
      index = 0;
    },
    useState(init: unknown) {
      const i = index++;
      if (!slots[i]) slots[i] = { value: typeof init === "function" ? (init as () => unknown)() : init, queue: [] };
      const slot = slots[i]!;
      return [slot.value, (update: unknown) => slot.queue.push(update)];
    },
    useRef(init: unknown) {
      const i = index++;
      if (!slots[i]) slots[i] = { value: { current: init }, queue: [] };
      return slots[i]!.value;
    },
    anwenden() {
      let geaendert = false;
      for (const slot of slots) {
        for (const update of slot.queue.splice(0)) {
          slot.value = typeof update === "function" ? (update as (prev: unknown) => unknown)(slot.value) : update;
          geaendert = true;
        }
      }
      return geaendert;
    },
  };
});

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: laufzeit.useState,
  useRef: laufzeit.useRef,
  useCallback: (fn: unknown) => fn,
  useMemo: (fn: () => unknown) => fn(),
  useEffect: () => {},
  useLayoutEffect: () => {},
}));
vi.mock("react-dom", () => ({ flushSync: (fn: () => void) => fn() }));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: async () => {} }) }));

const { useInvoiceEditorState } = await import("./use-invoice-editor-state.ts");
const { useInvoiceEditorFigures } = await import("./use-invoice-editor-figures.ts");

const artikel = {
  id: "a1",
  number: "A-1",
  description: "Schulung",
  detail: "Ein Tag vor Ort",
  descriptionEn: "Training",
  detailEn: "One day on site",
  unitPrice: 90_000,
  unit: "Tag",
  taxRate: 1900,
};
const kunde = (id: string, mehr: object) => ({
  id,
  name: `Kunde ${id}`,
  ort: "Tübingen",
  kundennummer: null,
  ustId: "",
  isCustomer: true,
  land: "DE",
  leitwegId: "",
  defaultFormat: null,
  skonto: null,
  language: "de",
  lastUsed: null,
  ...mehr,
});

const kontext = {
  contacts: [kunde("london", { language: "en", land: "GB" }), kunde("bau", { taxTreatment: "bauleistung_13b", taxExemption: null })],
  company: {},
  sellerIssues: [],
  letterIssues: [],
  numberCounters: {},
  numberFormat: "RE-{JJJJ}-{NNN}",
  numberRunning: false,
  numberPerCustomer: false,
  bundesland: "BW",
  kleinunternehmer: false,
  articles: [artikel],
  textBlocks: [],
  units: [],
  abschlaege: [],
  quotes: [],
  tageskurs: false,
  companySkonto: [],
  planTemplates: [],
  mandates: [],
  contactPersons: [],
  bankverbindungen: [],
  standardIban: "",
};

const initial = {
  contactId: null,
  issueDate: "2026-12-18",
  serviceFrom: null,
  serviceTo: null,
  paymentTermDays: 14,
  skonto: [],
  format: "zugferd",
  intro: "",
  note: "",
  propertyRetention: false,
  groupedNumbering: false,
  attachmentsInEInvoice: false,
  deliveryAddress: null,
  taxTreatment: "regulaer",
  exemptionReason: "",
  priceMode: "netto",
  language: "de",
  variant: null,
  deducts: [],
  lines: [{ itemNumber: "A-1", description: "Schulung", detail: "Ein Tag vor Ort", quantity: 1000, unit: "Tag", unitPrice: 90_000, taxRate: 1900 }],
};

/** Die Hooks laufen hier in der nachgespielten Laufzeit, nicht in React; ohne „use“ im Namen gilt die Hook-Regel nicht für sie */
const editorZustand = useInvoiceEditorState;
const editorZahlen = useInvoiceEditorFigures;

function render(mehr: { kleinunternehmer?: boolean; kleinunternehmerStand?: object; initial?: object } = {}) {
  laufzeit.beginne();
  const state = editorZustand({
    kontext: { ...kontext, kleinunternehmer: mehr.kleinunternehmer ?? false, kleinunternehmerStand: mehr.kleinunternehmerStand },
    kind: "rechnung",
    initial: { ...initial, ...mehr.initial },
  } as never);
  return { ...state, ...editorZahlen(state) };
}

/** Neuer Entwurf, vorher etwas im Editor tun, einmal den Kunden wählen, dann den Stand nach allen Updates lesen */
function nachKundenwahl(contactId: string, vorher?: (editor: ReturnType<typeof render>) => void) {
  laufzeit.slots.length = 0;
  if (vorher) {
    vorher(render());
    laufzeit.anwenden();
  }
  render().chooseContact(contactId);
  laufzeit.anwenden();
  const editor = render();
  return { language: editor.language, taxTreatment: editor.taxTreatment, lines: editor.lines };
}

describe("Rechnungseditor: Kundenwechsel im neuen Entwurf (#2512)", () => {
  it("ein englischer Kunde übersetzt die Artikelposition weiterhin (#2150)", () => {
    const stand = nachKundenwahl("london");
    expect(stand.language).toBe("en");
    expect(stand.lines[0]).toMatchObject({ description: "Training", detail: "One day on site" });
  });

  it("die Vorgabe § 13b setzt Behandlung und 0 %", () => {
    const stand = nachKundenwahl("bau");
    expect(stand.taxTreatment).toBe("bauleistung_13b");
    expect(stand.lines[0]).toMatchObject({ taxRate: 0 });
  });

  it("selbst gewählte Umsatzsteuer bleibt beim Kundenwechsel", () => {
    expect(nachKundenwahl("bau", (e) => e.chooseTreatment("regulaer")).taxTreatment).toBe("regulaer");
  });

  it("auch ein selbst geänderter Hinweis oder geänderte Angaben halten die Umsatzsteuer fest", () => {
    expect(nachKundenwahl("bau", (e) => e.chooseExemptionReason("Eigener Hinweis")).taxTreatment).toBe("regulaer");
    expect(
      nachKundenwahl("bau", (e) => e.chooseTaxDetails({ exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false } as never)).taxTreatment,
    ).toBe("regulaer");
  });
});

describe("Rechnungseditor: Vorgabe passt nach dem Wechsel zur Kleinunternehmerregelung nicht mehr (#3502)", () => {
  const klein = {
    kleinunternehmer: true,
    initial: { taxTreatment: "kleinunternehmer", lines: [{ ...initial.lines[0], taxRate: 0 }] },
  };
  /** Wie nachKundenwahl, als Kleinunternehmer */
  function alsKleinunternehmer(contactId: string, mehr: Parameters<typeof render>[0] = klein) {
    laufzeit.slots.length = 0;
    render(mehr).chooseContact(contactId);
    laufzeit.anwenden();
    return render(mehr);
  }

  it("die Rechnung nimmt § 19 mit 0 % und nennt, dass die Vorgabe nicht gilt", () => {
    const editor = alsKleinunternehmer("bau");
    expect(editor.taxTreatment).toBe("kleinunternehmer");
    expect(editor.lines[0]).toMatchObject({ taxRate: 0 });
    expect(editor.vorgabeHinweis).toContain("gilt nicht, weil du die Kleinunternehmerregelung nutzt");
  });

  it("auch bei einer Leistung vor dem Wechsel, denn die Vorgabe wird dort ebenso wenig übernommen", () => {
    const editor = alsKleinunternehmer("bau", {
      kleinunternehmer: true,
      kleinunternehmerStand: { aenderungen: [{ date: "2026-01-01", value: true, ab: true }], aktuell: true },
      initial: { ...klein.initial, serviceFrom: "2025-12-01", serviceTo: "2025-12-15" },
    });
    expect(editor.kleinunternehmerAmLeistungstag).toBe(false);
    expect(editor.taxTreatment).toBe("kleinunternehmer");
    expect(editor.vorgabeHinweis).toContain("gilt nicht");
  });

  it("ohne Hinweis bei einem Kunden ohne Vorgabe, bei passender Vorgabe und nach eigener Wahl der Umsatzsteuer", () => {
    expect(alsKleinunternehmer("london").vorgabeHinweis).toBeUndefined();
    expect(alsKleinunternehmer("bau", {}).vorgabeHinweis).toBeUndefined();
    alsKleinunternehmer("bau").chooseTreatment("steuerfrei");
    laufzeit.anwenden();
    expect(render(klein).vorgabeHinweis).toBeUndefined();
  });
});
