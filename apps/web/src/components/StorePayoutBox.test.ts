import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Die Verdrahtung der Komponente, nicht nur die Logik in store-payout-auswahl.ts (#1851, aus dem TDD-Review).
 * Ohne DOM: useState wird durch Zellen je Hook ersetzt, die Komponente als Funktion aufgerufen und der Elementbaum gelesen.
 */

const zustand = vi.hoisted(() => ({ index: 0, zellen: [] as unknown[] }));
const gesendet = vi.hoisted(() => [] as { transactionId: string; monthIds: string[]; partnerNumber?: number }[]);

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: () => ({ current: null }),
  useState: (start: unknown) => {
    const index = zustand.index++;
    if (index >= zustand.zellen.length) zustand.zellen.push(typeof start === "function" ? (start as () => unknown)() : start);
    const setzen = (neu: unknown) => {
      zustand.zellen[index] = typeof neu === "function" ? (neu as (alt: unknown) => unknown)(zustand.zellen[index]) : neu;
    };
    return [zustand.zellen[index], setzen];
  },
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../server/functions/stores.ts", () => ({
  takeOverStorePayoutFn: async ({ data }: { data: { transactionId: string; monthIds: string[] } }) => {
    gesendet.push(data);
  },
}));

const { GbrPartnerSelect } = await import("./GbrPartnerSelect.tsx");
const { StorePayoutBox } = await import("./StorePayoutBox.tsx");

type Monat = { id: string; bookingDate: string; amount: number; purpose: string; suggested: boolean };
const monat = (id: string, amount: number, suggested = false): Monat => ({ id, bookingDate: "2026-09-30", amount, purpose: `Monat ${id}`, suggested });
const angebot = (months: Monat[], store: "appstore" | "googleplay" = "appstore") => ({
  store,
  label: "App Store",
  accountName: "App Store",
  privat: false,
  openingBalance: null as { amount: number; cutoff: string } | null,
  months,
});

function elemente(knoten: ReactNode, typ: ReactElement["type"], treffer: ReactElement<Record<string, unknown>>[] = []) {
  if (Array.isArray(knoten)) for (const kind of knoten) elemente(kind, typ, treffer);
  else if (knoten && typeof knoten === "object" && "props" in knoten) {
    const element = knoten as ReactElement<Record<string, unknown>>;
    if (element.type === typ) treffer.push(element);
    elemente(element.props.children as ReactNode, typ, treffer);
  }
  return treffer;
}

/** Text eines Elements samt verschachtelter Elemente; die Absätze enthalten etwa <span className="amount"> */
function text(knoten: ReactNode): string {
  if (Array.isArray(knoten)) return knoten.map(text).join("");
  if (typeof knoten === "string" || typeof knoten === "number") return String(knoten);
  if (knoten && typeof knoten === "object" && "props" in knoten) return text((knoten as ReactElement<Record<string, unknown>>).props.children as ReactNode);
  return "";
}

function box(view: ReturnType<typeof angebot>, amount = 1000, partners: { number: number; name: string }[] | null = null) {
  zustand.index = 0;
  const baum = StorePayoutBox({ partners, view, amount, transactionId: "tx", busy: false, run: (work) => void work() });
  const haken = elemente(baum, "input");
  const knopf = elemente(baum, "button")[0]!;
  return {
    partner: elemente(baum, GbrPartnerSelect)[0]?.props,
    gewaehlt: view.months.filter((_, i) => haken[i]!.props.checked).map((m) => m.id),
    umschalten: (id: string) => (haken[view.months.findIndex((m) => m.id === id)]!.props.onChange as () => void)(),
    gesperrt: knopf.props.disabled as boolean,
    buchen: () => (elemente(baum, "form")[0]!.props.onSubmit as (event: { preventDefault(): void }) => void)({ preventDefault() {} }),
  };
}

const veraltet = () => angebot([monat("a", 400, true), monat("b", 600, true), monat("c", 700), monat("d", 300)]);
const frisch = () => angebot([monat("c", 700, true), monat("d", 300)]);

describe("StorePayoutBox: Auswahl folgt dem Angebot (#1851)", () => {
  beforeEach(() => {
    zustand.zellen.length = 0;
    gesendet.length = 0;
  });

  it("vorgeladenes Detail, dann frisches: vorgewählt und gesendet wird der Vorschlag des frischen Angebots", () => {
    expect(box(veraltet()).gewaehlt).toEqual(["a", "b"]);
    const neu = box(frisch());
    expect(neu.gewaehlt).toEqual(["c"]);
    neu.buchen();
    expect(gesendet).toEqual([{ transactionId: "tx", monthIds: ["c"] }]);
  });

  it("im veralteten Angebot umgeschaltet, dann frisches: gesendet werden nur angezeigte Monate", () => {
    box(veraltet()).umschalten("d");
    expect(box(veraltet()).gewaehlt).toEqual(["a", "b", "d"]);
    const neu = box(frisch());
    expect(neu.gewaehlt).toEqual(["c"]);
    neu.umschalten("d");
    const danach = box(frisch());
    expect(danach.gewaehlt).toEqual(["c", "d"]);
    danach.buchen();
    expect(gesendet).toEqual([{ transactionId: "tx", monthIds: ["c", "d"] }]);
  });

  it("dasselbe Angebot neu geladen (neue Objekte): die eigene Auswahl bleibt, auch alles abgehakt", () => {
    box(frisch()).umschalten("d");
    box(frisch()).umschalten("c");
    expect(box(frisch()).gewaehlt).toEqual(["d"]);
    box(frisch()).umschalten("d");
    const leer = box(frisch());
    expect(leer.gewaehlt).toEqual([]);
    expect(leer.gesperrt).toBe(true);
  });

  it("zwei Klicks aus demselben Render gehen beide in die Auswahl", () => {
    const b = box(frisch());
    b.umschalten("d");
    b.umschalten("c");
    expect(box(frisch()).gewaehlt).toEqual(["d"]);
  });

  it("Klick im veralteten Render: nach dem frischen Angebot wird nichts Unsichtbares gesendet", () => {
    const alt = box(veraltet());
    alt.umschalten("d");
    const neu = box(frisch());
    neu.buchen();
    expect(gesendet[0]!.monthIds.every((id) => ["c", "d"].includes(id))).toBe(true);
  });

  it("Google Play: der Knopf rechnet mit der Auswahl des angezeigten Angebots", () => {
    const alt = angebot([monat("a", 1000, true), monat("c", 700), monat("d", 300)], "googleplay");
    const neu = angebot([monat("c", 700, true), monat("d", 300, true)], "googleplay");
    expect(box(alt).gesperrt).toBe(false);
    box(alt).umschalten("c");
    expect(box(alt).gesperrt).toBe(true);
    const b = box(neu);
    expect(b.gewaehlt).toEqual(["c", "d"]);
    expect(b.gesperrt).toBe(false);
  });

  it("Google Play: lässt den Eingang mit dem verfügbaren Anfangsbestand übernehmen", () => {
    const view = { ...angebot([monat("nov", 6426, true)], "googleplay"), openingBalance: { amount: 70, cutoff: "2026-08-31" } };
    expect(box(view, 6496).gesperrt).toBe(false);
    expect(box(view, 6497).gesperrt).toBe(true);
    expect(box(view, 6425).gesperrt).toBe(true);
    expect(box({ ...view, openingBalance: { amount: 70, cutoff: "2026-09-30" } }, 6496).gesperrt).toBe(true);
  });

  it("zeigt beim Absenden den fehlenden Gesellschafter am Feld und sendet nach der Auswahl seine Nummer", () => {
    const eingang = () => box({ ...angebot([monat("c", 1000, true)]), privat: true }, 1000, [{ number: 2, name: "Mira" }]);
    expect(eingang().partner?.error).toBeUndefined();
    eingang().buchen();
    expect(gesendet).toEqual([]);
    const feld = eingang().partner!;
    expect(feld.error).toBe("Wähle einen Gesellschafter.");
    (feld.onChange as (nummer: number) => void)(2);
    expect(eingang().partner?.error).toBeUndefined();
    eingang().buchen();
    expect(gesendet).toEqual([{ transactionId: "tx", monthIds: ["c"], partnerNumber: 2 }]);
  });

  it("Angebot ohne Monate und ohne Konto wirft nicht", () => {
    expect(() => StorePayoutBox({ partners: null, view: angebot([]), amount: 1, transactionId: "tx", busy: false, run: () => undefined })).not.toThrow();
  });
});

describe("StorePayoutBox: Hinweis auf die Buchung (#2461)", () => {
  const hinweis = (view: ReturnType<typeof angebot>) =>
    elemente(StorePayoutBox({ partners: null, view, amount: 1200, transactionId: "tx", busy: false, run: () => undefined }), "p")
      .map((p) => text(p.props.children as ReactNode))
      .join(" ");

  it("nennt auf einem Privatkonto die Privatentnahme statt beider Seiten als Geldtransit", () => {
    expect(hinweis({ ...angebot([monat("a", 1200, true)], "googleplay"), privat: true })).toContain(
      "bucht den Eingang auf dem Privatkonto als Privatentnahme, im Konto des Stores den Geldtransit",
    );
    // Gegenprobe: auf dem Geschäftskonto bleibt es bei beiden Seiten
    expect(hinweis(angebot([monat("a", 1200, true)], "googleplay"))).toContain("bucht beide Seiten als Geldtransit");
  });
});
