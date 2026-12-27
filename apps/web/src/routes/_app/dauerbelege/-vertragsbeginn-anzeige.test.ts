import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  data: {} as Record<string, unknown>,
  context: { rechtsform: "einzelunternehmen" },
}));

// Die Seite zieht die Server Functions nach; hier wird nur ihre Anzeige geprüft
vi.mock("../../../server/functions/dauerbelege.ts", () => ({
  getDauerbelegDetail: vi.fn(),
  getDauerbelegList: vi.fn(),
  getDauerbelegForm: vi.fn(),
  pruefeVorlagegrundlagen: vi.fn(),
  saveDauerbeleg: vi.fn(),
  changeDauerbelegStatus: vi.fn(),
  changeBeendetenDauerbeleg: vi.fn(),
  removeDauerbeleg: vi.fn(),
  runDauerbelegeNow: vi.fn(),
}));
vi.mock("../../../server/functions/contacts.ts", () => ({ getContactDetail: vi.fn(), saveContact: vi.fn() }));
vi.mock("../../../server/functions/company.ts", () => ({ getKontaktVorgaben: vi.fn() }));
vi.mock("../../../server/functions/bankverbindungen.ts", () => ({ getBankverbindungAuswahl: vi.fn() }));
vi.mock("../../../server/functions/markenprofile.ts", () => ({ getMarkenprofilAuswahl: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useLoaderData: () => state.data,
    useRouteContext: () => state.context,
    useSearch: () => ({}),
  }),
  notFound: () => new Error("notFound"),
  useRouter: () => ({ invalidate: async () => {} }),
  useNavigate: () => async () => {},
  Link: ({ children, to, params, className }: { children: ReactNode; to: string; params?: { id?: string }; className?: string }) =>
    createElement("a", { href: params?.id ? to.replace("$id", params.id) : to, className }, children),
}));

import type { getDauerbelegDetail } from "../../../server/functions/dauerbelege.ts";
import { BEENDEN_HINWEIS, kopfMenue, useDauerbelegKopf } from "./-dauerbeleg-kopf.tsx";
import { Route as DetailRoute } from "./$id.tsx";
import { Route as ListRoute } from "./index.tsx";

type Vorlage = Awaited<ReturnType<typeof getDauerbelegDetail>>["vorlage"];

/* Vertragszeitraum („gilt ab … bis …“) einer Vorlage an der Seite (#3274) */

const vorlage = (felder: Partial<Vorlage> = {}): Vorlage => ({
  id: "aaaaaaaa-1111-4111-8111-111111111111",
  name: "Testvorlage Miete",
  status: "beendet",
  supplierName: "Beispielimmobilien",
  supplierUstId: "",
  supplierContactId: null,
  reference: "",
  payment: "bank",
  amounts: [{ taxRate: 1900, net: 100_00, tax: 19_00, category: "miete" }],
  taxShown: true,
  kleinbetrag: false,
  note: "",
  recurrence: "P1M",
  anchorDay: 1,
  startDate: "2026-03-01",
  nextDate: "2026-12-01",
  endDate: "2026-12-31",
  dueDays: 3,
  sha256: null,
  filename: null,
  mimeType: null,
  size: null,
  sevdeskId: null,
  lastRunAt: null,
  lastError: null,
  createdAt: new Date("2026-02-01T10:00:00Z"),
  updatedAt: new Date("2026-12-01T10:00:00Z"),
  ...felder,
});

const detail = (v: Vorlage) => ({
  vorlage: v,
  belege: [],
  termine: [],
  sevdesk: null,
  suppliers: [],
  categories: [],
  ownAccounts: [],
  kleinunternehmer: false,
  today: "2026-12-16",
});

function Seite({ component }: { component: ComponentType }) {
  return createElement(component);
}

const renderDetail = () =>
  renderToStaticMarkup(createElement(Seite, { component: (DetailRoute as unknown as { options: { component: ComponentType } }).options.component }));
const renderListe = () =>
  renderToStaticMarkup(createElement(Seite, { component: (ListRoute as unknown as { options: { component: ComponentType } }).options.component }));

/** Kopf der Seite über den Hook, wie ihn $id.tsx und neu.tsx bauen */
function Kopf({ v, ohneBelege = false }: { v: Vorlage; ohneBelege?: boolean }) {
  const { kopf } = useDauerbelegKopf({ vorlage: v, ohneBelege, dirty: false, busy: false, run: async () => true });
  return kopf;
}

describe("Vertragszeitraum einer beendeten Vorlage auf der Seite (#3274)", () => {
  beforeEach(() => {
    state.data = detail(vorlage());
  });

  it("zeigt „gilt ab … bis …“ im Block der beendeten Vorlage, ohne Formular", () => {
    const html = renderDetail();
    expect(html).toContain("Beispielimmobilien");
    expect(html).toContain("gilt ab 01.03.2026 bis 31.12.2026");
    // Der Kopf lässt den Zeitraum bei einer beendeten Vorlage aus, daher steht er genau einmal da
    expect(html.match(/gilt ab 01\.03\.2026 bis 31\.12\.2026/g)).toHaveLength(1);
    expect(html).not.toContain('id="dauerbeleg-form"');
  });

  it("zeigt nur den Beginn, wenn kein Ende eingetragen ist", () => {
    state.data = detail(vorlage({ endDate: null }));
    const html = renderDetail();
    expect(html).toContain("gilt ab 01.03.2026");
    expect(html).not.toContain("bis ");
  });

  it("zeigt keine Zeile, wenn weder Beginn noch Ende eingetragen sind", () => {
    state.data = detail(vorlage({ startDate: null, endDate: null }));
    const html = renderDetail();
    expect(html).not.toContain("gilt ab");
    expect(html).not.toContain("bis 31.12.2026");
  });
});

describe("Vertragszeitraum im Seitenkopf und in der Liste (#3274)", () => {
  it("offene Vorlage: der Kopf zeigt den Vertragszeitraum", () => {
    const html = renderToStaticMarkup(createElement(Kopf, { v: vorlage({ status: "aktiv" }), ohneBelege: true }));
    expect(html).toContain("gilt ab 01.03.2026 bis 31.12.2026");
  });

  it("beendete Vorlage: der Kopf lässt den Zeitraum aus, der Block der Seite zeigt ihn", () => {
    const html = renderToStaticMarkup(createElement(Kopf, { v: vorlage({ status: "beendet" }), ohneBelege: true }));
    expect(html).not.toContain("gilt ab 01.03.2026 bis 31.12.2026");
  });

  it("Liste zeigt den Vertragszeitraum der Vorlage", () => {
    state.data = {
      items: [{ vorlage: vorlage({ status: "aktiv" }), belege: 2, zuPruefen: 0 }],
      ownAccounts: [],
      categories: [{ value: "miete", label: "Miete" }],
      today: "2026-12-16",
    };
    const html = renderListe();
    expect(html).toContain("Testvorlage Miete");
    expect(html).toContain("gilt ab 01.03.2026 bis 31.12.2026");
  });
});

describe("Eigenes Konto in der Liste (#3673)", () => {
  it("steht unter der Kategorie", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const amounts = [{ taxRate: 1900, net: 20_00, tax: 3_80, category: "telefon", ownAccountId: id }] as Vorlage["amounts"];
    state.data = {
      items: [{ vorlage: vorlage({ status: "aktiv", amounts }), belege: 0, zuPruefen: 0 }],
      ownAccounts: [{ id, account: "4926", name: "Mobilfunk" }],
      categories: [{ value: "telefon", label: "Telefon (4920)" }],
      today: "2026-12-16",
    };
    expect(renderListe()).toContain('Telefon (4920)<div class="muted">4926 Mobilfunk</div>');
  });
});

describe("Beendete Vorlage ändern und fortsetzen (#3111)", () => {
  beforeEach(() => {
    state.data = { ...detail(vorlage()), sevdesk: { id: "4711", hinweise: [] } };
  });

  it("Menü bei beendet zeigt Fortsetzen und Löschen, nicht Pausieren oder Beenden", () => {
    expect(kopfMenue("beendet", true)).toEqual(["fortsetzen", "loeschen"]);
    expect(kopfMenue("beendet", false)).toEqual(["fortsetzen"]);
    expect(kopfMenue("aktiv", true)).toEqual(["pausieren", "beenden", "loeschen"]);
    expect(kopfMenue("pausiert", true)).toEqual(["fortsetzen", "beenden", "loeschen"]);
  });

  it("Block zeigt Ende-Feld, Datei-Feld und Speichern; keinen Fortsetzen-Knopf und kein großes Formular", () => {
    const html = renderDetail();
    expect(html).toContain("Ende verschieben");
    expect(html).toContain("Ende und Datei ändern; alles andere erst nach dem Fortsetzen");
    expect(html).toContain("Endet nach dem (optional)");
    expect(html).toContain("Vertrag oder Dauerrechnung");
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Speichern<\/button>/);
    expect(html).not.toContain(">Fortsetzen</button>");
    expect(html).not.toContain('id="dauerbeleg-form"');
  });

  it("Statustext nennt das Fortsetzen, und der Hinweis vor dem Fortsetzen steht auch bei beendet da", () => {
    const html = renderDetail();
    expect(html).toContain("Fortsetzen nimmt die Vorlage wieder auf.");
    expect(html).toContain("Prüfe die Angaben, bevor du fortsetzt.");
  });

  it("Beenden-Dialog verweist auf das Fortsetzen statt auf ein Ende", () => {
    expect(BEENDEN_HINWEIS).toContain("Beenden: Es entstehen keine Belege mehr");
    expect(BEENDEN_HINWEIS).toContain("lässt sich fortsetzen");
    expect(BEENDEN_HINWEIS).toContain("Ende und Datei ändern; alles andere erst nach dem Fortsetzen");
    expect(BEENDEN_HINWEIS).not.toContain("endgültig");
    expect(BEENDEN_HINWEIS).not.toContain("nicht mehr ändern");
  });
});
