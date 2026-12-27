import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { land } from "../../lib/land.ts";
import { Route } from "./pauschalen.tsx";

vi.mock("../../server/functions/pauschalen.ts", () => ({ getPauschalen: vi.fn(), createPauschaleFn: vi.fn(), reversePauschaleFn: vi.fn() }));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  useServerFn: () => vi.fn(),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useRouter: () => ({}),
  Link: ({ children, to }: { children: ReactNode; to: string }) => createElement("a", { href: to }, children),
}));
// Die Auswahlliste rendert ihre Einträge erst beim Öffnen; hier zählt, welche Arten sie bekommt
vi.mock("../../components/Select.tsx", () => ({
  Select: ({ options }: { options: { value: string; label: string }[] }) =>
    createElement(
      "ul",
      null,
      options.map((o) => createElement("li", { key: o.value }, `Auswahl: ${o.label}`)),
    ),
}));

// Ein vorhandener Eintrag von früher; alle Angaben erfunden
const wege = {
  id: "1",
  art: "entfernung",
  date: "2026-03-31",
  description: "Atelier Musterstadt",
  details: { tage: 15, km: 12 },
  amount: 6840,
  storniert: false,
  kost1: null,
};
const data = {
  year: 2026,
  today: "2026-10-03",
  entries: [wege],
  totals: { homeoffice: 0, fahrt: 0, verpflegung: 0, entfernung: 6840, arbeitszimmer: 0 },
  summe: { gezahlt: 6840, einkommenswirksam: 6840 },
  ausschluss: { betrag: 0, monate: [] },
  homeoffice: { tage: 0, maxTage: 210, proTag: 600 },
  kostenstellen: [],
  auslandsorte: [],
};

function seite(entries: object[] = [wege]): string {
  vi.spyOn(Route, "useLoaderData").mockImplementation(() => ({ ...data, entries }) as unknown as ReturnType<typeof Route.useLoaderData>);
  vi.spyOn(Route, "useRouteContext").mockImplementation(() => ({ rechtsform: "einzelunternehmen" }) as unknown as ReturnType<typeof Route.useRouteContext>);
  return renderToStaticMarkup(createElement(Route.options.component!)).replace(/\u00a0/g, " ");
}

const deutsch = { ...land };
afterEach(() => {
  Object.assign(land, deutsch);
  vi.restoreAllMocks();
});

describe("Seite Pauschalen nach Land (#3957)", () => {
  it("zeigt in Deutschland Kurztext, Auswahl, Kachel und Einleitung wie bisher", () => {
    const html = seite();
    expect(html).toContain("0,30 € je km mit dem Auto");
    expect(html).toContain("Auswahl: Wege zur Betriebsstätte");
    expect(html).toContain('<div class="kpi-label">Wege zur Betriebsstätte</div>');
    expect(html).toContain("Homeoffice-Tage, Fahrten mit dem eigenen Auto, Wege zur Betriebsstätte und Verpflegung auf Geschäftsreisen");
  });

  it("nimmt den Kurztext der Kachel „Fahrten“ vom Kilometergeld des Landes", () => {
    land.kilometergeld = { ...land.kilometergeld, kurz: "0,77 je km im Testland" };
    const html = seite();
    expect(html).toContain("0,77 je km im Testland");
    expect(html).not.toContain("0,30 € je km mit dem Auto");
  });

  it("lässt ohne Entfernungspauschale Auswahl, Kachel und Erwähnung weg, vorhandene Einträge bleiben stornierbar", () => {
    land.entfernungspauschale = false;
    const html = seite();
    expect(html).not.toContain("Auswahl: Wege zur Betriebsstätte");
    expect(html).not.toContain('<div class="kpi-label">Wege zur Betriebsstätte</div>');
    expect(html).toContain("Homeoffice-Tage, Fahrten mit dem eigenen Auto und Verpflegung auf Geschäftsreisen");
    expect(html).toContain("Atelier Musterstadt");
    expect(html).toContain("Stornieren</button>");
  });
});

// Vorhandene Einträge von früher; alle Angaben erfunden
const vonFrueher = [
  { ...wege, id: "2", art: "homeoffice", date: "2026-02-28", description: "Notiz Februar", details: { tage: 4 }, amount: 2400 },
  { ...wege, id: "3", art: "arbeitszimmer", date: "2025-12-31", description: "Notiz Vorjahr", details: { jahr: 2025, monate: [1] }, amount: 10_500 },
];

/** Die Kennzahlkarten der Seite, in ihrer Reihenfolge */
const karten = (html: string) => [...html.matchAll(/<div class="kpi-label">([^<]*)<\/div>/g)].map((m) => m[1]);
const auswahl = (html: string) => [...html.matchAll(/<li>Auswahl: ([^<]*)<\/li>/g)].map((m) => m[1]);
const formulare = (html: string) => [...html.matchAll(/<form[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);
const verweis = '<a href="/jahreserklaerung">Anlage EÜR</a>';

describe("Seite Pauschalen ohne Homeoffice und Arbeitszimmer (#4073)", () => {
  it("zeigt in Deutschland alle Arten, wählt Homeoffice vor und verweist auf die Jahreserklärung", () => {
    const html = seite();
    expect(auswahl(html)).toEqual(["Homeoffice", "Fahrt", "Verpflegung", "Wege zur Betriebsstätte", "Arbeitszimmer (Jahr)"]);
    expect(karten(html)).toEqual(["Homeoffice", "Fahrten", "Verpflegung", "Wege zur Betriebsstätte", "Arbeitszimmer", "Zusammen 2026"]);
    expect(formulare(html)).toEqual(["Homeoffice-Pauschale"]);
    expect(html).toContain("Jahrespauschale von 1.260 € an");
    expect(html).toContain("1.260 € im Jahr, je Monat 105 € weniger");
    expect(html).toContain(`in die richtigen Zeilen der ${verweis} ein.`);
  });

  it("lässt ohne beide Pauschalen Auswahl, Kacheln und Texte weg und wählt die erste vorhandene Art vor", () => {
    Object.assign(land, { homeofficePauschale: false, arbeitszimmerPauschale: false });
    const html = seite();
    expect(auswahl(html)).toEqual(["Fahrt", "Verpflegung", "Wege zur Betriebsstätte"]);
    expect(karten(html)).toEqual(["Fahrten", "Verpflegung", "Wege zur Betriebsstätte", "Zusammen 2026"]);
    expect(formulare(html)).toEqual(["Fahrt mit dem Privatfahrzeug"]);
    expect(html).toContain("Ausgaben ohne Beleg: Fahrten mit dem eigenen Auto, Wege zur Betriebsstätte und Verpflegung");
    expect(html).not.toMatch(/Homeoffice|Arbeitszimmer|1\.260/);
  });

  it("richtet sich ohne Homeoffice-Pauschale nur beim Homeoffice danach, das Arbeitszimmer bleibt", () => {
    land.homeofficePauschale = false;
    const html = seite();
    expect(auswahl(html)).toEqual(["Fahrt", "Verpflegung", "Wege zur Betriebsstätte", "Arbeitszimmer (Jahr)"]);
    expect(karten(html)).toEqual(["Fahrten", "Verpflegung", "Wege zur Betriebsstätte", "Arbeitszimmer", "Zusammen 2026"]);
    expect(html).not.toContain("Homeoffice");
  });

  it("lässt vorhandene Einträge beider Arten stehen und stornierbar", () => {
    Object.assign(land, { homeofficePauschale: false, arbeitszimmerPauschale: false });
    const html = seite(vonFrueher);
    expect(html).toContain("Notiz Februar");
    expect(html).toContain("Notiz Vorjahr");
    expect(html.match(/Stornieren<\/button>/g)).toHaveLength(2);
  });

  it("nennt im Homeoffice-Formular ohne Arbeitszimmerpauschale keine", () => {
    land.arbeitszimmerPauschale = false;
    const html = seite();
    expect(auswahl(html)).toEqual(["Homeoffice", "Fahrt", "Verpflegung", "Wege zur Betriebsstätte"]);
    expect(karten(html)).toEqual(["Homeoffice", "Fahrten", "Verpflegung", "Wege zur Betriebsstätte", "Zusammen 2026"]);
    expect(html).toContain("Ausgaben ohne Beleg: Homeoffice-Tage, Fahrten");
    expect(formulare(html)).toEqual(["Homeoffice-Pauschale"]);
    expect(html).not.toMatch(/Arbeitszimmer|1\.260 € an/);
    expect(html).toContain("Trag die Tage am besten jeden Monat ein.");
  });

  it("nennt das Formular des Landes, ohne Link, wenn es die deutsche Jahreserklärung nicht gibt", () => {
    Object.assign(land, { inland: "NL", gewinnFormular: "Testbeilage" });
    const html = seite();
    expect(html).toContain("in die richtigen Zeilen der Testbeilage ein.");
    expect(html).not.toContain("/jahreserklaerung");
    expect(html).not.toContain("Anlage EÜR");
  });
});
