import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";

const { lage, menues, freiePunkte } = vi.hoisted(() => ({
  lage: { gbrPartners: null as { number: number; name: string }[] | null, mode: undefined as string | undefined },
  menues: [] as string[][],
  freiePunkte: [] as string[],
}));
vi.mock("@tanstack/react-router", () => ({
  // Ziel, Kennung und Suche als Adresse, damit ein Test sieht, wohin ein Link führt
  Link: ({ children, to = "#", params, search }: { children: unknown; to?: string; params?: { id?: string }; search?: { betrag?: number } }) =>
    createElement("a", { href: to.replace("$id", params?.id ?? "$id") + (search?.betrag ? `?betrag=${search.betrag}` : "") }, children as never),
  getRouteApi: () => ({
    useLoaderData: () => ({ accounts: [], kostenstellen: [], allAccounts: false, gemeldeteMonate: [], gbrPartners: lage.gbrPartners, kontenrahmen: "SKR03" }),
    useRouteContext: () => ({ rechtsform: lage.gbrPartners ? "gbr" : "einzelunternehmen", wirtschaftsjahrBeginn: 1 }),
    useSearch: () => ({}),
  }),
  useNavigate: () => vi.fn(),
  useRouter: () => ({ invalidate: vi.fn() }),
}));
vi.mock("@tanstack/react-start", async (original) => ({ ...(await original<object>()), useServerFn: () => vi.fn() }));
vi.mock("./-bank-zuordnung-aufrufe.ts", () => ({ useZuordnungsAufrufe: () => ({}) }));
vi.mock("../../server/functions/bank-von-hand.ts", () => ({ fundstelleSetzenFn: vi.fn(), umsatzEintragenFn: vi.fn(), umsatzStornierenFn: vi.fn() }));
vi.mock("../../server/functions/belegseiten.ts", () => ({ getBelegSeiten: vi.fn(), getBelegSeitentext: vi.fn() }));
vi.mock("../../server/functions/bank.ts", () => ({ resolveBankConflict: vi.fn() }));
vi.mock("../../server/functions/stores.ts", () => ({ takeOverStorePayoutFn: vi.fn() }));
vi.mock("../../components/MoreActionsMenu.tsx", () => ({
  MoreActionsMenu: ({ items }: { items: ActionMenuItem[] }) => {
    menues.push(items.map((i) => i.label));
    freiePunkte.push(...items.filter((i) => !i.disabled).map((i) => i.label));
    return null;
  },
}));
// Der Stand nach einem Klick auf „Direkt buchen“: Ein Rendern ohne Browser kann nicht klicken
vi.mock("./-bank-zuordnung-zustand.ts", async (original) => {
  const echt = await original<typeof import("./-bank-zuordnung-zustand.ts")>();
  return {
    ...echt,
    useZuordnung: (...args: Parameters<typeof echt.useZuordnung>) => {
      const z = echt.useZuordnung(...args);
      return lage.mode ? { ...z, wahl: { ...z.wahl, mode: lage.mode } } : z;
    },
  };
});
import type { Detail } from "./-bank-daten.ts";
import { AllocationPanel } from "./-bank-zuordnung.tsx";

const beleg = (selfAssessed: boolean) => ({
  selfAssessed,
  amount: -500_00,
  score: 50,
  reasons: ["Betrag stimmt exakt"],
  item: { type: "document", id: "miete", number: "M-11", date: "2026-11-01", dueDate: null, open: -500_00, partyName: "Hausverwaltung", partyIbans: [] },
});
const detail = (d: object) =>
  ({
    transaction: {
      id: "t",
      bankAccountId: "k",
      bookingDate: "2026-11-02",
      valueDate: null,
      amount: -500_00,
      open: -500_00,
      purpose: "Miete",
      counterpartyName: "Hausverwaltung",
    },
    allocations: [],
    reassignment: [],
    duplicateReviews: [],
    suggestions: [],
    candidates: [],
    splitCandidates: [],
    dauerbelege: [],
    dauerbelegPreise: [],
    freieGegenbuchungen: [],
    neutralization: { candidates: [], active: null, reversed: [] },
    direct: null,
    lastschrift: null,
    sammelrechnung: null,
    storePayout: null,
    klaerung: null,
    vonHand: null,
    privat: false,
    privatKonto: false,
    ...d,
  }) as unknown as Detail;
const optionen = {
  directKinds: [{ value: "privat", label: "Privat" }],
  steuerOptionen: { steuerarten: [], steuerPosten: [] },
  darlehenOptionen: { loans: [], loanParts: [] },
  kategorieOptionen: { kategorien: [], ownAccounts: [], kleinunternehmer: false },
  ueberzahlungOptionen: { angeboten: false, offen: [] },
};
const panel = (d: object, props: object = {}) =>
  renderToStaticMarkup(
    createElement(AllocationPanel, {
      detail: detail(d),
      nextOpenId: undefined,
      gebuehr: null,
      naechster: null,
      laedt: false,
      ...optionen,
      ...props,
    } as unknown as Parameters<typeof AllocationPanel>[0]),
  );
/** Name aller Knöpfe und Menüpunkte, die sich drücken lassen */
const frei = (html: string) => [
  ...[...html.matchAll(/<button([^>]*)>(.*?)<\/button>/gs)]
    .filter(([, attribute = ""]) => !attribute.includes('disabled=""'))
    .map(([, attribute = "", inhalt = ""]) => /aria-label="([^"]*)"/.exec(attribute)?.[1] ?? inhalt.replace(/<[^>]*>/g, "").trim()),
  ...freiePunkte,
];

beforeEach(() => {
  lage.gbrPartners = null;
  lage.mode = undefined;
  menues.length = 0;
  freiePunkte.length = 0;
});

describe("Review #3666: Zuordnungspanel mit Vorschlag, der einen eigenen Knopf hat", () => {
  it("GbR, privates Konto: Neben „Buchen und zuordnen“ steht die Wahl des Gesellschafters, ohne die der Server ablehnt", () => {
    lage.gbrPartners = [{ number: 1, name: "Anna" }];
    const html = panel({ privatKonto: true, dauerbelege: [beleg(false)] });
    expect(html).toContain("Buchen und zuordnen");
    expect(html).toContain('name="partnerNumber"');
  });

  it("Lastschrift neben einem Dauerbeleg nach § 13b: Die übrigen Wege bleiben erreichbar", () => {
    const lastschrift = {
      kind: "ruecklastschrift",
      itemId: "i",
      invoiceId: "r",
      number: "2026-1",
      amount: 500_00,
      fee: 0,
      mandateReference: "M1",
      reason: null,
    };
    const html = panel({ lastschrift, dauerbelege: [beleg(true)] });
    expect(html).toContain("Rechnung wieder öffnen");
    expect(`${html} ${menues.flat().join(" ")}`).toContain("Direkt buchen");
  });

  it("Kontrolle: Lastschrift allein hat die übrigen Wege", () => {
    const lastschrift = {
      kind: "ruecklastschrift",
      itemId: "i",
      invoiceId: "r",
      number: "2026-1",
      amount: 500_00,
      fee: 0,
      mandateReference: "M1",
      reason: null,
    };
    const html = panel({ lastschrift });
    expect(`${html} ${menues.flat().join(" ")}`).toContain("Direkt buchen");
  });

  it("„Direkt buchen“ neben einem Dauerbeleg zeigt den Vorschlag mit der Gegenbuchung auf dem eigenen Konto", () => {
    lage.mode = "direct";
    const direct = {
      kind: "geldtransit",
      reasons: ["Gegenkonto ist ein eigenes Konto"],
      counterpart: { id: "g", bookingDate: "2026-11-02", amount: 500_00, counterpartyName: "Eigenes Konto", payoutIds: [] },
    };
    expect(panel({ direct })).toContain("Gegenkonto ist ein eigenes Konto");
    expect(panel({ direct, dauerbelege: [beleg(false)] })).toContain("Gegenkonto ist ein eigenes Konto");
  });
});

describe("Anders abgebucht als im Dauerbeleg (#4053)", () => {
  const preis = (felder: object = {}) => ({
    belegId: "b1",
    dauerbelegId: "d1",
    name: "Software",
    termin: "2026-06-12",
    bisher: 49_00,
    neu: 59_00,
    dauerbelegAngepasst: false,
    uebernehmbar: true,
    ...felder,
  });
  const text = (html: string) => html.replace(/<[^>]*>/g, "");

  it("nennt beide Beträge und zwei Wege, ohne einen Knopf, der bucht", () => {
    const html = panel({ dauerbelegPreise: [preis()] });
    expect(text(html)).toContain("Dauerbeleg Software: 59,00\u00a0€ statt 49,00\u00a0€");
    expect(text(html)).toContain("Ab jetzt 59,00\u00a0€");
    expect(html).toContain('<a href="/belege/b1">Beleg prüfen</a>');
    expect(html).toContain('<a href="/dauerbelege/d1?betrag=5900">');
    expect(html).not.toContain("Buchen und zuordnen");
  });

  it("zwei Dauerbelege: beide mit ihrem Betrag, Haben wählt keinen", () => {
    const markup = panel({ dauerbelegPreise: [preis(), preis({ belegId: "b2", dauerbelegId: "d2", name: "Hosting", bisher: 45_00 })] });
    for (const ziel of ["/belege/b1", "/dauerbelege/d1?betrag=5900", "/belege/b2", "/dauerbelege/d2?betrag=5900"]) expect(markup).toContain(`href="${ziel}"`);
    const html = text(markup);
    expect(html).toContain("Mehrere Dauerbelege");
    expect(html).toContain("Dauerbeleg Software: 59,00\u00a0€ statt 49,00\u00a0€");
    expect(html).toContain("Dauerbeleg Hosting: 59,00\u00a0€ statt 45,00\u00a0€");
  });

  it("trägt der Dauerbeleg den Betrag schon, bleibt nur der Beleg", () => {
    const html = text(panel({ dauerbelegPreise: [preis({ dauerbelegAngepasst: true, uebernehmbar: false })] }));
    expect(html).toContain("trägt den neuen Betrag schon");
    expect(html).toContain("Beleg prüfen");
    expect(html).not.toContain("Ab jetzt");
  });

  it("ohne Abweichung kein Hinweis", () => {
    expect(panel({})).not.toContain("Anderer Betrag als im Dauerbeleg");
  });
});

describe("Gewählt ist schon ein anderer Umsatz, seine Details laden noch", () => {
  const vonHand = { createdAt: "2026-11-02T10:00:00Z", reference: "Kontoauszug 10", storniert: false, stornoVon: null, verlauf: [] };
  const lastschrift = { kind: "ruecklastschrift", itemId: "i", invoiceId: "r", number: "2026-1", amount: 500_00, fee: 0, mandateReference: "M1", reason: null };
  // Bucht nichts: Zeile im noch nicht gebuchten Formular, Erklärung und Seitenansicht
  const HARMLOS = ["Teil hinzufügen", "Erklärung zu Dauerbeleg", "Erklärung zu Vorschlag", "Vorschau: Beleg M-11"];
  const counterpart = { id: "g", bookingDate: "2026-11-01", amount: 500_00, counterpartyName: "", kontoName: "PayPal", ueberReferenz: true, belegDort: true };
  const referenz = { kind: "geldtransit", reasons: ["Dieselbe Referenz"], counterpart };
  it.each([
    ["Rechnung oder Beleg wählen", {}, undefined, "Zuordnen"],
    ["Direkt buchen", {}, "direct", "Buchen"],
    ["Aufteilen", {}, "split", "Aufteilen und buchen"],
    ["Dauerbeleg", { dauerbelege: [beleg(false)] }, undefined, "Buchen und zuordnen"],
    ["Lastschrift", { lastschrift }, undefined, "Rechnung wieder öffnen"],
    ["Geldtransit über die Referenz", { direct: referenz }, undefined, "Beide Seiten als Geldtransit buchen"],
    ["privates Konto", { privatKonto: true }, undefined, "Zuordnen"],
    ["als privat gekennzeichnet", { privat: true, privatKonto: true }, undefined, "Kennzeichnung aufheben"],
    ["von Hand eingetragen", { vonHand }, undefined, "Umsatz stornieren"],
  ])("%s: keine Aktion lässt sich drücken, danach wieder", (_, d, mode, aktion) => {
    lage.mode = mode;
    expect(frei(panel(d, { laedt: true })).filter((name) => !HARMLOS.includes(name))).toEqual([]);
    freiePunkte.length = 0;
    expect(frei(panel(d))).toContain(aktion);
  });

  it("Weiterblättern bleibt frei", () => {
    expect(frei(panel({}, { laedt: true, naechster: () => {} }))).toEqual(["Nächsten offenen"]);
  });
});
