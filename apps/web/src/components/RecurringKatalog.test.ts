import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LineState } from "../lib/editor-lines.ts";
import { INVOICE_PREVIEW } from "../lib/vorschau.ts";
import type { ArticleOption } from "./ArticleCombobox.tsx";

type Auswahl = { articles: ArticleOption[]; onPick: (article: ArticleOption) => void };
const katalog = vi.hoisted(() => ({ position: null as unknown, unten: null as unknown, sprache: null as unknown, kundenwechsel: null as unknown }));

vi.mock("../server/functions/contacts.ts", () => ({ getContactDetail: vi.fn(), saveContact: vi.fn() }));
vi.mock("../server/functions/bankverbindungen.ts", () => ({ getBankverbindungAuswahl: vi.fn() }));
vi.mock("../server/functions/company.ts", () => ({ getKontaktVorgaben: vi.fn() }));
vi.mock("../server/functions/markenprofile.ts", () => ({ getMarkenprofilAuswahl: vi.fn() }));
vi.mock("./InvoiceAttachments.tsx", () => ({ InvoiceAttachments: () => null }));
vi.mock("../server/functions/recurring.ts", () => ({ renderRecurringPreview: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ invalidate: async () => {} }),
  Link: ({ children }: { children?: unknown }) => createElement("span", null, children as never),
}));
// Die echte Karte; gemerkt wird nur, mit welcher Sprache das Formular sie aufruft
vi.mock("./LinesCard.tsx", async (original) => {
  const echt = await original<typeof import("./LinesCard.tsx")>();
  return {
    LinesCard: (props: Parameters<typeof echt.LinesCard>[0]) => {
      katalog.sprache = props.catalog.language;
      return createElement(echt.LinesCard, props);
    },
  };
});
vi.mock("./use-vorlage-steuer.ts", async (original) => {
  const echt = await original<typeof import("./use-vorlage-steuer.ts")>();
  return {
    ...echt,
    useVorlageSteuer: (props: Parameters<typeof echt.useVorlageSteuer>[0]) => {
      katalog.kundenwechsel = props.articles;
      return echt.useVorlageSteuer(props);
    },
  };
});
// Ziehen und Ablegen (dnd-kit) läuft nicht im Rendern ohne DOM
vi.mock("./LineRows.tsx", () => ({
  LineRows: ({ lines, renderLine }: { lines: LineState[]; renderLine: (line: LineState, index: number, griff: null) => unknown }) =>
    lines.map((line, index) => renderLine(line, index, null)),
}));
vi.mock("./ArticleCombobox.tsx", () => ({
  ArticleCombobox: (props: Auswahl) => {
    katalog.position = props;
    return createElement("input", { "data-katalog": "position" });
  },
  CatalogCombobox: (props: Auswahl) => {
    katalog.unten = props;
    return createElement("input", { "data-katalog": "unten" });
  },
}));

import type { DocumentPreview } from "./DocumentPreview.tsx";
import { LinesCard } from "./LinesCard.tsx";
import { RecurringForm, type RecurringValues } from "./RecurringForm.tsx";
import { lineState, parseLine } from "./RecurringLines.tsx";

/* Artikelkatalog in der Vorlage einer wiederkehrenden Rechnung (#3826), mit derselben Karte wie in der direkten Auftragsbestätigung */

const KUNDE = "kunde-1";
const artikel: ArticleOption = {
  id: "artikel-1",
  number: "W-100",
  description: "Wartung",
  detail: "Mit Protokoll",
  descriptionEn: "Maintenance",
  detailEn: "",
  unit: "Std.",
  unitPrice: 20_000,
  taxRate: 1900,
  priceIncludesTax: false,
  arbeitskosten: true,
  requiredFields: [],
  arbeitsanteil: { kind: "prozent", value: 6000 },
  discounts: [{ contactId: KUNDE, discount: { kind: "prozent", value: 1000 } }],
};
const kunde = { id: KUNDE, name: "Nordwerk GmbH", ort: "Hamburg", nummer: null, ustId: "", isCustomer: true, isSupplier: false, lastUsed: null };
const position = { description: "", detail: "", quantity: 1000, unit: "Psch.", unitPrice: 0, taxRate: 1900 as const };

const vorlage = (patch: Partial<RecurringValues> = {}): RecurringValues => ({
  ...{ name: "Wartungsvertrag", active: true, contactId: KUNDE, format: "zugferd", paymentTermDays: 14, intro: "", note: "" },
  ...{ propertyRetention: false, groupedNumbering: false, taxTreatment: "regulaer", taxDetails: null, exemptionReason: "", priceMode: "netto" },
  ...{ lines: [position], recurrence: "P1Y", nextDate: "2027-03-01", endDate: null, servicePeriod: "laufend", mode: "entwurf" },
  ...{ sendByMail: false, paymentMethod: "ueberweisung", letterheadProfileId: null, contactPersonId: null },
  ...patch,
});

/** Ausgeblendet: Das Blatt prüft RecurringVorschau.test.ts */
const vorschauAus = {
  config: INVOICE_PREVIEW,
  layoutRef: { current: null },
  pinned: false,
  overlayOpen: false,
  paneMotion: null,
} as unknown as DocumentPreview;

const formular = (initial: RecurringValues, articles: ArticleOption[], language: "de" | "en" = "de") =>
  renderToStaticMarkup(
    createElement(RecurringForm, {
      initial,
      contactPersons: [],
      articles,
      contacts: [{ ...kunde, language }],
      kostenstellen: [],
      kleinunternehmer: false,
      busy: false,
      run: async () => true,
      preview: vorschauAus,
      onSubmit: async () => undefined,
    }),
  );

beforeEach(() => {
  katalog.position = null;
  katalog.unten = null;
});

describe("Formular der Vorlage", () => {
  it("bietet den Katalog in der Position und unter der Liste an, ohne Rabattfeld", () => {
    const html = formular(vorlage(), [artikel]);
    expect(html).toContain('data-katalog="position"');
    expect(html).toContain('data-katalog="unten"');
    expect((katalog.unten as Auswahl).articles).toEqual([artikel]);
    expect(html).not.toContain("Rabatt Position 1");
    expect(html).toContain("line-zahlen-ohne-rabatt");
  });

  it("bleibt ohne Artikel beim einfachen Feld", () => {
    const html = formular(vorlage(), []);
    expect(html).not.toContain("data-katalog");
    expect(html).toContain('aria-label="Bezeichnung Position 1"');
  });

  it("fragt die Pflichtfelder des Artikels an der Position ab (#1142)", () => {
    const mitArtikel = vorlage({ lines: [{ ...position, itemNumber: "W-100", description: "Wartung", detail: "Anlage: Halle 3" }] });
    expect(formular(mitArtikel, [{ ...artikel, requiredFields: ["Anlage"] }])).toMatch(/<input[^>]*aria-label="Anlage zu Position 1"[^>]*value="Halle 3"/);
    expect(formular(mitArtikel, [artikel])).not.toContain("Anlage zu Position 1");
  });

  it.each(["de", "en"] as const)("fügt Artikel in der Sprache des Kunden ein (%s)", (language) => {
    formular(vorlage(), [artikel], language);
    expect(katalog.sprache).toBe(language);
    // Damit wechseln die Texte beim Kundenwechsel mit (use-vorlage-steuer.test.ts)
    expect(katalog.kundenwechsel).toEqual([artikel]);
  });

  const ausKatalog = { ...position, description: "Wartung", itemNumber: "W-100", unit: "Std.", unitPrice: 20_000 };
  /** Text des Hinweises, auf den das Feld Einzelpreis zeigt */
  const hinweisAmPreis = (html: string) => {
    const id = html.match(/<input[^>]*aria-label="Einzelpreis netto Position 1 in Euro"[^>]*>/)?.[0].match(/aria-describedby="([^"]+)"/)?.[1];
    return html.match(new RegExp(`<p id="${id}"[^>]*>([^<]*)</p>`))?.[1];
  };

  it("nennt am Einzelpreis den Rabatt des Kunden, den die Vorlage nicht abzieht", () => {
    const text = hinweisAmPreis(formular(vorlage({ lines: [ausKatalog] }), [artikel]));
    expect(text).toMatch(/10\s%/);
    expect(text).toMatch(/180,00\s€/);
  });

  it("zeigt ihn nicht, wenn der Einzelpreis schon der nach Rabatt ist", () => {
    expect(hinweisAmPreis(formular(vorlage({ lines: [{ ...ausKatalog, unitPrice: 18_000 }] }), [artikel]))).toBeUndefined();
  });

  it.each(["Wartung", "Maintenance"])("nennt ihn für „%s“ unabhängig von der Sprache des Kunden", (description) => {
    const lines = [{ ...ausKatalog, description }];
    for (const language of ["de", "en"] as const) expect(hinweisAmPreis(formular(vorlage({ lines }), [artikel], language))).toMatch(/10\s%/);
  });
});

describe("Artikel in die Karte „Positionen“ übernehmen", () => {
  type Karte = { mitRabatt: boolean; language?: "de" | "en"; special?: boolean; priceMode?: "netto" | "brutto" };
  /** Karte mit einer leeren Position oder denen aus `start`; `lines()` liest den Stand nach einer Auswahl */
  function karte({ mitRabatt, language = "de", special = false, priceMode = "netto" }: Karte, ...start: Parameters<typeof lineState>[0][]) {
    let lines: LineState[] = (start.length > 0 ? start : [position]).map(lineState);
    const html = renderToStaticMarkup(
      createElement(LinesCard, {
        positionen: {
          lines,
          setLines: (update) => {
            lines = update(lines);
          },
          parsed: lines.map((l) => parseLine(l, special)),
        },
        catalog: { articles: [artikel], language, mitRabatt },
        preise: { special, priceMode: special ? null : priceMode, setPriceMode: () => undefined },
        units: [],
        error: () => undefined,
        texte: {
          ...{ intro: "", note: "", setIntro: () => undefined, setNote: () => undefined, blocks: [], contactId: KUNDE },
          ...{ platzhalterHinweis: "", platzhalter: [], platzhalterNamen: [] },
        },
        arbeitskosten: false,
        summe: "Gesamtbetrag",
      }),
    );
    return { html, lines: () => lines };
  }

  function waehlen(ort: "position" | "unten", props: Karte) {
    const { lines } = karte(props);
    (katalog[ort] as Auswahl).onPick(artikel);
    return lines();
  }

  it("weist nur in der Vorlage auf den Rabatt hin, die Auftragsbestätigung hat ein Feld dafür", () => {
    const voll = { ...position, description: "Wartung", itemNumber: "W-100", unitPrice: 20_000 };
    expect(karte({ mitRabatt: false }, voll).html).toContain("Für diesen Kunden gilt am Artikel ein Rabatt");
    const auftrag = karte({ mitRabatt: true }, voll).html;
    expect(auftrag).not.toContain("Für diesen Kunden gilt am Artikel ein Rabatt");
    expect(auftrag).toContain("Rabatt Position 1");
  });

  it.each(["position", "unten"] as const)("ohne Rabatt in der Vorlage, mit Rabatt in der Auftragsbestätigung (%s)", (ort) => {
    const werte = {
      description: "Wartung",
      detail: "Mit Protokoll",
      itemNumber: "W-100",
      unit: "Std.",
      unitPrice: "200,00",
      taxRate: 1900,
      arbeitskosten: true,
    };
    const vorlage = waehlen(ort, { mitRabatt: false });
    expect(vorlage).toHaveLength(1);
    expect(vorlage[0]).toMatchObject({ ...werte, quantity: "1", discount: "" });
    expect(waehlen(ort, { mitRabatt: true })[0]).toMatchObject({ ...werte, discount: "10 %" });
  });

  it.each([false, true])("übernimmt den Arbeitsanteil des Artikels (mit Rabatt: %s, #3620)", (mitRabatt) => {
    expect(waehlen("position", { mitRabatt })[0]!.arbeitsanteil?.replace(/\s/g, " ")).toBe("60 %");
  });

  it("füllt nur die gewählte Position", () => {
    const hosting = { ...position, description: "Hosting", unitPrice: 5_000 };
    // Gemerkt ist die Auswahl der zuletzt gezeichneten, also der zweiten Position
    const { lines } = karte({ mitRabatt: false }, hosting, position);
    (katalog.position as Auswahl).onPick(artikel);
    expect(lines().map((line) => [line.description, line.unitPrice])).toEqual([
      ["Hosting", "50,00"],
      ["Wartung", "200,00"],
    ]);
  });

  it("rechnet den Preis in einer Vorlage mit Bruttopreisen um, auch im Hinweis", () => {
    expect(waehlen("position", { mitRabatt: false, priceMode: "brutto" })[0]!.unitPrice).toBe("238,00");
    const voll = { ...position, description: "Wartung", itemNumber: "W-100", unitPrice: 23_800 };
    expect(karte({ mitRabatt: false, priceMode: "brutto" }, voll).html).toMatch(/trag 214,20\s€/);
  });

  it("merkt sich bei 0 % den Satz des Artikels: Zurück auf „Regulär“ gelten wieder 19 %", () => {
    const [line] = waehlen("position", { mitRabatt: false, special: true });
    expect(parseLine(line!, true).taxRate).toBe(0);
    expect(parseLine(line!, false).taxRate).toBe(1900);
  });

  it("nimmt für einen Kunden mit englischen Rechnungen die englischen Texte", () => {
    expect(waehlen("position", { mitRabatt: false, language: "en" })[0]).toMatchObject({
      description: "Maintenance",
      detail: "Mit Protokoll",
      unitPrice: "200,00",
    });
  });
});
