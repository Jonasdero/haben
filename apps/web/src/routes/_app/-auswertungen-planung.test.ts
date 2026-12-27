import { VON_HAND_AUSGENOMMEN, type PlanZeile } from "@haben/core";
import { createElement, type ComponentProps, type ComponentType, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import type { NoticeBanner } from "../../components/NoticeBanner.tsx";
import type { PlanAusgenommen } from "../../components/PlanAusgenommen.tsx";
import type { PlanTabelle } from "../../components/PlanTabelle.tsx";
import type { PlanVorgaben } from "../../components/PlanVorgaben.tsx";
import type { createBwaPlan, updateBwaPlan } from "../../server/functions/bwa-plan.ts";
import type { Plan, PlanSeite } from "../../server/modules/auswertungen/index.ts";

type Suche = Record<string, unknown>;
interface Bauteile {
  tabelle: ComponentProps<typeof PlanTabelle>;
  ausgenommen: ComponentProps<typeof PlanAusgenommen>;
  vorgaben: ComponentProps<typeof PlanVorgaben>;
  meldung: ComponentProps<typeof NoticeBanner>;
  frage: ComponentProps<typeof ConfirmDialog>;
}

/* Was die Planungsseite speichert (#1611). Ohne DOM: useState behält seinen Stand über mehrere Aufrufe von `zeige`, navigate die Adresse. */
const t = vi.hoisted(() => ({
  slots: [] as unknown[],
  index: 0,
  props: {} as Record<string, unknown>,
  seite: {} as unknown,
  search: {} as Record<string, unknown>,
  gruendung: null as string | null,
  rolle: "inhaber",
  laedt: false,
  anlegen: vi.fn(),
  aendern: vi.fn(),
  laden: vi.fn(),
  loeschen: vi.fn(),
}));
const slot = vi.hoisted(() => (start: unknown) => {
  const i = t.index++;
  if (!(i in t.slots)) t.slots[i] = start;
  return i;
});
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: () => undefined,
  useRef: (start: unknown) => t.slots[slot({ current: start })],
  useState: (start: unknown) => {
    const i = slot(start);
    return [t.slots[i], (wert: unknown) => (t.slots[i] = typeof wert === "function" ? (wert as (vorher: unknown) => unknown)(t.slots[i]) : wert)];
  },
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => children,
  useNavigate:
    () =>
    ({ search }: { search: Suche | ((vorher: Suche) => Suche) }) => {
      t.search = typeof search === "function" ? search(t.search) : search;
    },
  useRouterState: ({ select }: { select: (stand: object) => unknown }) => select({ location: { pathname: "/auswertungen/planung", search: t.search } }),
  useRouter: () => ({ state: { isLoading: t.laedt }, invalidate: async () => undefined }),
  createFileRoute: () => (options: object) => ({
    ...options,
    fullPath: "/auswertungen/planung",
    useLoaderData: () => t.seite,
    useSearch: () => t.search,
    useRouteContext: () => ({ user: { role: t.rolle }, wirtschaftsjahr: { beginnMonat: 1, gruendung: t.gruendung } }),
  }),
}));
vi.mock("../../server/functions/bwa-plan.ts", () => ({
  createBwaPlan: t.anlegen,
  updateBwaPlan: t.aendern,
  deleteBwaPlan: t.loeschen,
  getBwaPlanSeite: t.laden,
}));
const merke = vi.hoisted(() => (name: string) => (props: unknown) => {
  t.props[name] = props;
  return null;
});
vi.mock("../../components/PlanTabelle.tsx", () => ({ PlanTabelle: merke("tabelle") }));
vi.mock("../../components/PlanAusgenommen.tsx", () => ({ PlanAusgenommen: merke("ausgenommen") }));
vi.mock("../../components/PlanVorgaben.tsx", async (original) => ({ ...(await original<object>()), PlanVorgaben: merke("vorgaben") }));
vi.mock("../../components/NoticeBanner.tsx", () => ({ NoticeBanner: merke("meldung") }));
vi.mock("../../components/ConfirmDialog.tsx", () => ({ ConfirmDialog: merke("frage") }));
vi.mock("../../components/Zeitraumwahl.tsx", () => ({ Zeitraumwahl: merke("jahr"), JahrAuswahl: merke("auswahl") }));
const { Route } = (await import("./auswertungen_.planung.tsx")) as unknown as {
  Route: {
    component: ComponentType;
    loader: (kontext: { deps: Suche }) => Promise<unknown>;
    loaderDeps: (kontext: { search: Suche }) => Suche;
    validateSearch: { safeParse: (suche: unknown) => { success: boolean } };
  };
};

const MONATE = 12;
const zeile = (teil: Partial<PlanZeile>): PlanZeile => ({
  ...{ kostenart: "sonstigeKosten", herkunft: "vorjahr", herkunftId: null, bezeichnung: "", basis: Array<number>(MONATE).fill(1_000), ausgenommen: null },
  betraege: Array<number>(MONATE).fill(1_000),
  ...teil,
});
const REST = zeile({});
const NOTAR = zeile({ herkunftId: "a1", bezeichnung: "Notar", ausgenommen: "Erstattung" });
const MESSE = zeile({ kostenart: "werbeReise", herkunftId: "b2", bezeichnung: "Messe", ausgenommen: "Nur in einem Monat" });
const BASIS = { von: "2026-01-01", bis: "2026-12-31" };

type Element = ReactElement<{ children?: ReactNode; onClick?: () => void; role?: string }>;
/** Alle Elemente der Seite; eigene Komponenten werden dafür aufgerufen */
function elemente(knoten: ReactNode): Element[] {
  if (Array.isArray(knoten)) return knoten.flatMap(elemente);
  if (!knoten || typeof knoten !== "object" || !("props" in knoten)) return [];
  const el = knoten as Element;
  return [el, ...elemente(typeof el.type === "function" ? (el.type as (props: unknown) => ReactNode)(el.props) : el.props.children)];
}
function zeige() {
  t.index = 0;
  t.props = {};
  return elemente(createElement(Route.component));
}
/** Was die Seite dem Bauteil beim letzten `zeige` gegeben hat */
const bauteil = <K extends keyof Bauteile>(name: K) => t.props[name] as Bauteile[K];
const meldung = () => {
  zeige();
  return bauteil("meldung").notice?.text;
};
const knopf = (name: string) => zeige().find((e) => e.type === "button" && e.props.children === name);
const klick = async (name: string) => {
  knopf(name)!.props.onClick!();
  await new Promise((r) => setTimeout(r, 0));
};
/** Ohne DOM: Wohin der Fokus geht, prüft e2e/planung.spec.ts */
const KNOPF = { closest: () => null } as unknown as HTMLElement;
const uebernehmen = (z: PlanZeile) => {
  zeige();
  bauteil("ausgenommen").onUebernehmen!(z, KNOPF);
  zeige();
};
const ausnehmen = (z: PlanZeile) => {
  zeige();
  bauteil("tabelle").onAusnehmen!(z, KNOPF);
  zeige();
};

const vorschlagSeite = (): PlanSeite => ({
  ...{ jahr: 2027, jahre: [2026, 2027, 2028], form: "form43", planbar: true, plan: null },
  vorschlag: { basis: { ...BASIS, art: "vorjahr" }, zeilen: [REST, NOTAR, MESSE], andereGewinnermittlung: false },
});
const planSeite = (plan: Partial<Plan> = {}): PlanSeite => ({
  ...{ jahr: 2027, jahre: [2026, 2027, 2028], form: "form43", planbar: true, vorschlag: null },
  plan: {
    ...{ id: "plan-1", version: 3, jahr: 2027, zeitraum: { von: "2027-01-01", bis: "2027-12-31" }, werte: [] },
    ...{ basis: BASIS, verteilung: "gleichmaessig", regler: 250, reglerJeKostenart: { raum: 700 }, zeilen: [REST, NOTAR, MESSE] },
    ...{ monate: ["2027-01-01"], zeitraumGeaendert: false },
    ...plan,
  },
});

beforeEach(() => {
  t.slots = [];
  Object.assign(t, { search: {}, gruendung: null, rolle: "inhaber", laedt: false });
  for (const f of [t.anlegen, t.aendern, t.loeschen]) f.mockClear();
});

describe("Planungsseite: Vorschlag (#1611)", () => {
  beforeEach(() => {
    t.seite = vorschlagSeite();
    t.search = { regler: 500, verteilung: "gleichmaessig" };
  });

  it("speichert Übernommenes als zählend, wieder Ausgenommenes mit seinem Grund, dazu die Vorgaben", async () => {
    uebernehmen(NOTAR);
    uebernehmen(MESSE);
    expect(bauteil("tabelle").zeilen).toEqual([REST, { ...NOTAR, ausgenommen: null }, { ...MESSE, ausgenommen: null }]);
    ausnehmen(MESSE);
    expect(meldung()).toBe("Messe zählt im Vorschlag nicht mehr.");
    await klick("Plan anlegen");
    const gespeichert: Parameters<typeof createBwaPlan>[0] = {
      data: {
        jahr: 2027,
        plan: { basis: BASIS, verteilung: "gleichmaessig", regler: 500, reglerJeKostenart: {}, zeilen: [REST, { ...NOTAR, ausgenommen: null }, MESSE] },
      },
    };
    expect(t.anlegen).toHaveBeenCalledExactlyOnceWith(gespeichert);
  });

  it("behält Übernommenes beim Neuladen, auch wenn sich die Vorgaben ändern", () => {
    uebernehmen(NOTAR);
    bauteil("vorgaben").onVerteilung("saisonal");
    // Neu geladen: Es bleibt nur die Adresse
    t.slots = [];
    zeige();
    expect(t.search).toEqual({ regler: 500, verteilung: "saisonal", uebernommen: ["sonstigeKosten|vorjahr|a1"] });
    expect(bauteil("tabelle").zeilen).toEqual([REST, { ...NOTAR, ausgenommen: null }, MESSE]);
    ausnehmen(NOTAR);
    expect(t.search.uebernommen).toBeUndefined();
  });

  it("nimmt nicht mehr Posten in die Adresse, als sie fasst, und sagt es", () => {
    const viele = Array.from({ length: 50 }, (_, i) => `raum|vorjahr|${i}`);
    t.search = { uebernommen: viele };
    uebernehmen(NOTAR);
    expect(t.search.uebernommen).toEqual(viele);
    expect(meldung()).toMatch(/^Mehr als 50 Posten/);
    // Ausnehmen geht weiter, auch bei voller Adresse
    t.search = { uebernommen: [...viele.slice(1), "sonstigeKosten|vorjahr|a1"] };
    ausnehmen(NOTAR);
    expect(t.search.uebernommen).toEqual(viele.slice(1));
  });

  it("führt bei ungültiger Veränderung zum Feld, ohne Meldung, und der Fehler geht, sobald die Angabe stimmt", async () => {
    zeige();
    const focus = vi.fn();
    Object.assign(bauteil("vorgaben").eingabe.feld, { current: { focus } });
    bauteil("vorgaben").eingabe.setText("-120");
    await klick("Plan anlegen");
    expect(meldung()).toBeUndefined();
    expect(focus).toHaveBeenCalledOnce();
    expect(t.anlegen).not.toHaveBeenCalled();
    expect(bauteil("vorgaben").eingabe.fehler).toMatch(/^Trag Prozent/);
    bauteil("vorgaben").eingabe.setText("-20");
    zeige();
    expect(bauteil("vorgaben").eingabe.fehler).toBeNull();
  });

  it("legt nicht an, solange der neue Vorschlag lädt", async () => {
    t.laedt = true;
    await klick("Plan anlegen");
    expect(t.anlegen).not.toHaveBeenCalled();
    expect(meldung()).toMatch(/^Noch nicht angelegt/);
  });

  it("übernimmt beim Verlassen eine gültige Veränderung, eine ungültige bleibt ohne Fehler stehen", () => {
    zeige();
    bauteil("vorgaben").eingabe.setText("-120");
    zeige();
    bauteil("vorgaben").eingabe.verlassen();
    zeige();
    expect(t.search.regler).toBe(500);
    expect(bauteil("vorgaben").eingabe).toMatchObject({ text: "-120", fehler: null });
    bauteil("vorgaben").eingabe.setText("7,5");
    zeige();
    bauteil("vorgaben").eingabe.verlassen();
    expect(t.search.regler).toBe(750);
  });

  it("lässt Meldungen beim Verlassen des Felds stehen und räumt sie beim nächsten Tippen weg", async () => {
    zeige();
    bauteil("vorgaben").eingabe.setText("7,5");
    await klick("Plan anlegen");
    expect(meldung()).toMatch(/^Noch nicht angelegt/);
    // Bis der neue Vorschlag da ist, gilt noch die alte Adresse
    t.search = { ...t.search, regler: 500 };
    zeige();
    bauteil("vorgaben").eingabe.verlassen();
    expect(t.search.regler).toBe(750);
    expect(meldung()).toMatch(/^Noch nicht angelegt/);
    bauteil("vorgaben").eingabe.setText("8");
    expect(meldung()).toBeUndefined();
  });

  it("behält, was man tippt, während der Vorschlag zur letzten Veränderung lädt; „Zurück“ gleicht das Feld an", () => {
    const text = () => {
      zeige();
      return bauteil("vorgaben").eingabe.text;
    };
    zeige();
    bauteil("vorgaben").eingabe.setText("50");
    zeige();
    bauteil("vorgaben").eingabe.uebernehmen();
    const danach = t.search;
    t.search = { ...danach, regler: 500 };
    zeige();
    bauteil("vorgaben").eingabe.setText("40");
    t.search = danach;
    zeige();
    expect(text()).toBe("40");
    // Wer den alten Wert wieder eintippt, bekommt auch den alten Vorschlag, obwohl die Adresse ihn noch nennt
    bauteil("vorgaben").eingabe.uebernehmen();
    t.search = danach;
    zeige();
    bauteil("vorgaben").eingabe.setText("50");
    zeige();
    t.search = {};
    bauteil("vorgaben").eingabe.uebernehmen();
    expect(t.search.regler).toBe(5_000);
    t.search = danach;
    // Zurück und wieder vor: Beide Male steht im Feld, was in der Adresse steht
    for (const [regler, feld] of [
      [500, "5"],
      [5_000, "50"],
    ] as const) {
      t.search = { ...danach, regler };
      zeige();
      expect(text()).toBe(feld);
    }
  });

  it("zeigt im Feld den Regler der Adresse, sobald sie sich ändert", () => {
    /** Die Seite mit diesem Regler in der Adresse und was dann im Feld steht */
    const adresse = (regler: number) => {
      t.search = { regler };
      zeige();
      zeige();
      return bauteil("vorgaben").eingabe.text;
    };
    const uebernimm = (text: string) => {
      bauteil("vorgaben").eingabe.setText(text);
      zeige();
      bauteil("vorgaben").eingabe.uebernehmen();
      t.search = { regler: 500 };
      zeige();
    };
    zeige();
    uebernimm("7,50");
    expect(adresse(750)).toBe("7,5");
    // Zurück und wieder vor
    expect([adresse(500), adresse(750), adresse(500)]).toEqual(["5", "7,5", "5"]);
    // Ein anderer als der übernommene Wert gilt auch über Getipptes
    uebernimm("50");
    bauteil("vorgaben").eingabe.setText("40");
    expect(adresse(900)).toBe("9");
  });

  it("lädt nichts neu, wenn man das Feld ohne neue Veränderung verlässt, auch nicht nach einem zurückgenommenen Wert", () => {
    const verlassen = (text?: string) => {
      zeige();
      if (text !== undefined) bauteil("vorgaben").eingabe.setText(text);
      zeige();
      const vorher = t.search;
      bauteil("vorgaben").eingabe.verlassen();
      const geladen = t.search !== vorher;
      // Solange der Server rechnet, gilt noch die alte Adresse
      t.search = vorher;
      return geladen;
    };
    expect(verlassen()).toBe(false);
    expect([verlassen("50"), verlassen("5"), verlassen()]).toEqual([true, true, false]);
  });

  it("räumt „Noch nicht angelegt“ weg, sobald eine neue Vorgabe gilt", async () => {
    t.laedt = true;
    await klick("Plan anlegen");
    expect(meldung()).toMatch(/^Noch nicht angelegt/);
    bauteil("vorgaben").onVerteilung("saisonal");
    expect(meldung()).toBeUndefined();
  });

  it("sagt nur dann, dass die Veränderung nicht wirkt, wenn wirklich nichts mit ihr gerechnet ist", () => {
    const ohneWirkung = () => zeige().some((e) => String(e.props.children).startsWith("Nichts in diesem Vorschlag ist geschätzt"));
    const seite = vorschlagSeite();
    // Beendeter Dauerbeleg: Er trägt den Betrag des Vorjahres mit der Veränderung, sobald man ihn übernimmt
    const beendet = zeile({ herkunft: "dauerbeleg", herkunftId: "c3", ausgenommen: "Dauerbeleg beendet" });
    t.seite = { ...seite, vorschlag: { ...seite.vorschlag!, zeilen: [zeile({ herkunft: "dauerbeleg", herkunftId: "d4", basis: null }), beendet] } };
    expect(ohneWirkung()).toBe(true);
    uebernehmen(beendet);
    expect(ohneWirkung()).toBe(false);
  });

  it("zeigt im Rumpfjahr nur die Monate ab der Gründung", () => {
    t.gruendung = "2027-10-15";
    zeige();
    expect(bauteil("tabelle").monate).toEqual(["2027-10-01", "2027-11-01", "2027-12-01"]);
  });
});

describe("Planungsseite: gespeicherter Plan (#1611)", () => {
  beforeEach(() => {
    t.seite = planSeite();
  });
  const kopf = { basis: BASIS, verteilung: "gleichmaessig" as const, regler: 250, reglerJeKostenart: { raum: 700 } };

  it("übernimmt genau den gewählten Posten, der Rest und die Vorgaben bleiben", () => {
    uebernehmen(NOTAR);
    const gespeichert: Parameters<typeof updateBwaPlan>[0] = {
      data: { id: "plan-1", version: 3, plan: { ...kopf, zeilen: [REST, { ...NOTAR, ausgenommen: null }, MESSE] } },
    };
    expect(t.aendern).toHaveBeenCalledExactlyOnceWith(gespeichert);
  });

  it("nimmt einen Posten mit Grund wieder heraus", () => {
    ausnehmen(REST);
    expect(t.aendern).toHaveBeenCalledExactlyOnceWith({
      data: { id: "plan-1", version: 3, plan: { ...kopf, zeilen: [{ ...REST, ausgenommen: VON_HAND_AUSGENOMMEN }, NOTAR, MESSE] } },
    });
  });

  it("nennt in der Meldung einen Posten ohne Namen nach seiner Kostenart, wie Zeile und Knopf", async () => {
    ausnehmen(zeile({ kostenart: "neutralAufwand" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(meldung()).toBe("Sonstiger neutraler Aufwand zählt im Plan nicht mehr.");
  });

  it("nennt Vorgaben mit Komma und Minus", () => {
    t.seite = planSeite({ regler: -250 });
    zeige();
    expect(bauteil("tabelle").herkunft).toBe("Angelegt aus Buchungen vom 01.01.2026 bis 31.12.2026, Veränderung −2,5 %, gleichmäßig verteilt.");
  });

  it("verspricht vor dem Löschen einen Vorschlag nur, solange sich das Jahr noch planen lässt", () => {
    const vorherSehen = (planbar: boolean) => {
      t.seite = { ...planSeite({ zeitraumGeaendert: true }), planbar };
      const hinweis = zeige().find((e) => e.props.role === "note")!.props.children;
      return [bauteil("frage").children, [hinweis].flat().join("")];
    };
    const [frage, hinweis] = vorherSehen(true);
    expect(frage).toBe("Buchungen sind nicht betroffen. Danach zeigt die Seite wieder den Vorschlag.");
    expect(hinweis).toMatch(/Lösche den Plan und leg ihn neu an\.$/);
    const [endgueltig, ohneRat] = vorherSehen(false);
    expect(endgueltig).toBe(
      "Der Plan ist danach endgültig weg: Für 2027 lässt sich keiner mehr anlegen, und einen neuen Vorschlag gibt es nicht. Buchungen sind nicht betroffen.",
    );
    expect(ohneRat).toMatch(/Neu anlegen lässt er sich für dieses Jahr nicht mehr\.$/);
  });

  it("rät der Steuerberatung nach einer Umstellung nicht zum Löschen", () => {
    t.rolle = "steuerberatung";
    t.seite = planSeite({ zeitraumGeaendert: true });
    const hinweis = zeige().find((e) => e.props.role === "note")!.props.children;
    expect([hinweis].flat().filter(Boolean).join("")).toMatch(/die Monate passen nicht mehr\.$/);
  });

  it("gibt der Steuerberatung nichts zum Ändern", () => {
    t.rolle = "steuerberatung";
    expect(knopf("Plan löschen")).toBeUndefined();
    expect([bauteil("tabelle").onAusnehmen, bauteil("ausgenommen").onUebernehmen]).toEqual([undefined, undefined]);
  });
});

describe("Planungsseite: Adresse (#1611)", () => {
  it("lädt Jahr, Regler und Verteilung aus der Adresse", async () => {
    await Route.loader({ deps: { jahr: 2028, regler: 500, verteilung: "gleichmaessig" } });
    expect(t.laden).toHaveBeenLastCalledWith({ data: { jahr: 2028, vorgaben: { regler: 500, verteilung: "gleichmaessig", reglerJeKostenart: {} } } });
  });

  it("rechnet nicht neu, wenn sich nur Zeile oder Übernommenes ändern", () => {
    expect(Route.loaderDeps({ search: { jahr: 2028, zeile: "raum", uebernommen: ["raum|vorjahr|"] } })).toEqual({ jahr: 2028 });
  });

  it("lässt in die Adresse nur Schlüssel von Planzeilen, höchstens 50", () => {
    const gilt = (uebernommen: unknown) => Route.validateSearch.safeParse({ uebernommen }).success;
    const schluessel = "raum|vorjahr|723bf34b-f8ab-48f0-b391-656af4b72a96";
    expect([gilt([schluessel]), gilt(["neutralAufwand|vorjahr|"]), gilt(Array(50).fill(schluessel))]).toEqual([true, true, true]);
    expect([gilt(schluessel), gilt(["raum"]), gilt(["miete|vorjahr|"]), gilt([`${schluessel}<b>`]), gilt(Array(51).fill(schluessel))]).toEqual(
      Array(5).fill(false),
    );
  });
});
