import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  data: {} as Record<string, unknown>,
  search: {} as { betrag?: number },
  context: { rechtsform: "einzelunternehmen" },
}));

// Die Seite zieht die Server Functions nach; hier wird die Vorbelegung des Formulars aus der gespeicherten Vorlage geprüft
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
// Das Formular selbst zieht Kontakt- und Bankauswahl nach; gebraucht wird hier nur sein HTML
vi.mock("../../../server/functions/contacts.ts", () => ({ getContactDetail: vi.fn(), saveContact: vi.fn() }));
vi.mock("../../../server/functions/company.ts", () => ({ getKontaktVorgaben: vi.fn() }));
vi.mock("../../../server/functions/bankverbindungen.ts", () => ({ getBankverbindungAuswahl: vi.fn() }));
vi.mock("../../../server/functions/markenprofile.ts", () => ({ getMarkenprofilAuswahl: vi.fn() }));
// Der Kopf bleibt echt; festgehalten wird, ob er vor ungespeicherten Änderungen warnt
const kopf = vi.hoisted(() => ({ dirty: false }));
vi.mock("./-dauerbeleg-kopf.tsx", async (original) => {
  const echt = await original<typeof import("./-dauerbeleg-kopf.tsx")>();
  return {
    ...echt,
    useDauerbelegKopf: (angaben: Parameters<typeof echt.useDauerbelegKopf>[0]) => {
      kopf.dirty = angaben.dirty;
      return echt.useDauerbelegKopf(angaben);
    },
  };
});
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useLoaderData: () => state.data,
    useSearch: () => state.search,
    useRouteContext: () => state.context,
  }),
  notFound: () => new Error("notFound"),
  useRouter: () => ({ invalidate: async () => {} }),
  useNavigate: () => async () => {},
  Link: ({ children, to, params, className }: { children: ReactNode; to: string; params?: { id?: string }; className?: string }) =>
    createElement("a", { href: params?.id ? to.replace("$id", params.id) : to, className }, children),
}));

import type { getDauerbelegDetail } from "../../../server/functions/dauerbelege.ts";
import { Route as DetailRoute } from "./$id.tsx";

type Vorlage = Awaited<ReturnType<typeof getDauerbelegDetail>>["vorlage"];

/* Gespeicherter Ankertag einer bestehenden Vorlage (#3390): Das Formular belegt ihn aus anchorDay vor, nicht aus dem
   Tag des nächsten Termins. Sonst würde aus Anker 31 bei Termin 28.02. beim Speichern still der 28. */

const vorlage = (felder: Partial<Vorlage> = {}): Vorlage => ({
  id: "aaaaaaaa-1111-4111-8111-111111111111",
  name: "Testvorlage Miete",
  status: "aktiv",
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
  anchorDay: 31,
  startDate: "2027-01-31",
  nextDate: "2027-02-28",
  endDate: null,
  dueDays: 3,
  sha256: null,
  filename: null,
  mimeType: null,
  size: null,
  sevdeskId: null,
  lastRunAt: null,
  lastError: null,
  createdAt: new Date("2027-01-31T10:00:00Z"),
  updatedAt: new Date("2027-02-01T10:00:00Z"),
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
  kostenstellen: [],
  kleinunternehmer: false,
  today: "2027-02-01",
});

const renderDetail = () => renderToStaticMarkup(createElement((DetailRoute as unknown as { options: { component: ComponentType } }).options.component));

describe("Bestehende Vorlage: gespeicherter Ankertag bleibt in Formular und Vorschau (#3390)", () => {
  beforeEach(() => {
    state.data = detail(vorlage());
  });

  it("belegt das Ankertagfeld mit dem gespeicherten Anker 31, nicht mit dem Tag des Termins 28.02.", () => {
    const html = renderDetail();
    expect(html).toMatch(/name="anchorDay"[^>]*value="31"/);
    expect(html).not.toMatch(/name="anchorDay"[^>]*value="28"/);
  });

  it("zeigt in der Vorschau den 31.03. und 30.04. als Folgetermine", () => {
    const html = renderDetail();
    expect(html).toContain("Danach am 31.03.2027 und 30.04.2027.");
  });

  it("belegt auch einen anderen gespeicherten Anker aus der Vorlage vor", () => {
    state.data = detail(vorlage({ anchorDay: 15, nextDate: "2027-02-15" }));
    const html = renderDetail();
    expect(html).toMatch(/name="anchorDay"[^>]*value="15"/);
    expect(html).toContain("Danach am 15.03.2027 und 15.04.2027.");
  });
});

describe("Eigenes Konto aus einem anderen Kontenrahmen (#3673)", () => {
  const mobilfunk = { id: "11111111-1111-4111-8111-111111111111", account: "4926", name: "Mobilfunk", parentCategory: "telefon", archived: false };
  const telefon = { taxRate: 1900, net: 2_000, tax: 380, category: "telefon", ownAccountId: mobilfunk.id } as Vorlage["amounts"][number];
  const mit = (ownAccounts: (typeof mobilfunk)[], felder: Partial<Vorlage> = {}) => ({
    ...detail(vorlage({ amounts: [telefon], taxShown: true, ...felder })),
    categories: [{ value: "telefon", label: "Telefon (4920)" }],
    ownAccounts,
  });

  it("die Seite weist darauf hin, die Position zeigt nur noch ihre Kategorie", () => {
    state.data = mit([]);
    const html = renderDetail();
    expect(html).toContain("gehört zu einem anderen Kontenrahmen");
    expect(html).toContain('value="Telefon (4920)"');
  });

  it("kein Hinweis bei einem Konto der Firma und an einer beendeten Vorlage, die kein Formular zeigt", () => {
    state.data = mit([mobilfunk]);
    expect(renderDetail()).toContain('value="Mobilfunk (4926)"');
    expect(renderDetail()).not.toContain("anderen Kontenrahmen");
    state.data = mit([], { status: "beendet" });
    expect(renderDetail()).not.toContain("anderen Kontenrahmen");
  });
});

describe("Betrag aus dem Link am Hinweis im Bankabgleich (#4053)", () => {
  const software = { taxRate: 1900, net: 41_18, tax: 7_82, category: "software" } as Vorlage["amounts"][number];
  const zeige = (betrag: number | undefined, felder: Partial<Vorlage> = {}) => {
    state.search = betrag === undefined ? {} : { betrag };
    state.data = detail(vorlage({ amounts: [software], ...felder }));
    return renderDetail();
  };
  /** Wert des Felds mit diesem Namen, etwa „Netto Position 1 in Euro“ */
  const feld = (html: string, name: string) => {
    const [eingabe] = [...html.matchAll(/<input[^>]*>/g)].map(([tag]) => tag).filter((tag) => tag.includes(`aria-label="${name}"`));
    return /value="([^"]*)"/.exec(eingabe ?? "")?.[1];
  };
  beforeEach(() => {
    state.search = {};
  });

  it("trägt 59,00 € statt 49,00 € ein, bürgt nicht für den Betrag und sagt, dass noch nichts gespeichert ist", () => {
    const html = zeige(59_00);
    expect(html).toContain("Betrag aus dem Link zu dieser Seite: 59,00\u00a0€ statt 49,00\u00a0€. Vergleiche ihn vor dem Speichern mit der Abbuchung");
    expect(html).not.toContain("aus dem Bankabgleich");
    expect(html).toContain("noch nicht gespeichert");
    expect(feld(html, "Netto Position 1 in Euro")).toBe("49,58");
    expect(feld(html, "Umsatzsteuer Position 1 in Euro")).toBe("9,42");
  });

  it("ohne Betrag oder mit dem geltenden bleibt die Seite wie bisher", () => {
    for (const html of [zeige(undefined), zeige(49_00)]) {
      expect(html).not.toContain("Betrag aus dem Link");
      expect(feld(html, "Netto Position 1 in Euro")).toBe("41,18");
    }
  });

  it("mehrere Positionen: Beträge bleiben, der Hinweis nennt den neuen", () => {
    const html = zeige(70_00, { amounts: [software, { ...software, taxRate: 700, net: 10_00, tax: 70 } as Vorlage["amounts"][number]] });
    expect(html).toContain("Betrag aus dem Link zu dieser Seite: 70,00\u00a0€ statt 59,70\u00a0€. Vergleiche ihn");
    expect(html).toContain("mehrere Positionen");
    expect(feld(html, "Netto Position 1 in Euro")).toBe("41,18");
  });

  it("beendet: kein Formular, also auch kein Hinweis", () => {
    expect(zeige(59_00, { status: "beendet" })).not.toContain("Betrag aus dem Link");
  });

  it.each([
    ["eingetragen", 59_00, {}, true],
    ["eingetragen, pausiert", 59_00, { status: "pausiert" }, true],
    ["beendet, also ohne Formular", 59_00, { status: "beendet" }, false],
    ["ohne Betrag", undefined, {}, false],
    ["der geltende Betrag", 49_00, {}, false],
    ["mehrere Positionen, nichts eingetragen", 59_00, { amounts: [software, software] }, false],
  ] as const)("Rückfrage zu ungespeicherten Änderungen, %s", (_fall, betrag, felder, erwartet) => {
    zeige(betrag, felder as Partial<Vorlage>);
    expect(kopf.dirty).toBe(erwartet);
  });
});
