import { abschluss } from "@haben/core";
import { ebilanzTaxonomie } from "@haben/elster";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock("../../../server/functions/eric.ts", () => ({ getElsterAuftrag: {} }));
vi.mock("../../../server/functions/abschluss.ts", () => ({
  getJahresabschluss: {},
  closeYearFn: {},
  submitEbilanzFn: {},
  saveKapgAngabenFn: {},
  bookSteuerrueckstellungenFn: {},
  saveRestlaufzeitenFn: {},
  vermerkeAbschlussFn: {},
  nimmAbschlussVermerkZurueckFn: {},
}));
vi.mock("../../../server/functions/gesellschafterbeschluss.ts", () => ({ erstelleBeschlussFn: {}, unterschreibeBeschlussFn: {} }));
vi.mock("../../../lib/heute.ts", () => ({ useHeute: () => "2027-03-01" }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => async () => ({}) }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options, useLoaderData: () => state.data, useRouteContext: () => ({ wirtschaftsjahrBeginn: 1 }) }),
  Link: ({ children, to }: { children: ReactNode; to: string }) => createElement("a", { href: to }, children),
  notFound: () => new Error("notFound"),
  useNavigate: () => async () => {},
  useRouter: () => ({ invalidate: async () => {} }),
}));
import { EricHinweis } from "../../../components/EricHinweis.tsx";
import type { getJahresabschluss } from "../../../server/functions/abschluss.ts";
import { Route } from "./$jahr.tsx";

type Daten = Awaited<ReturnType<typeof getJahresabschluss>>;
type Kapitalgesellschaft = Extract<Daten, { bilanzierend: true }>;

const HINWEIS = renderToStaticMarkup(createElement(EricHinweis));
const SENDEKASTEN = "E-Bilanz übermitteln";

const ebilanz = (year: number, issues: NonNullable<Kapitalgesellschaft["ebilanz"]>["issues"] = []): NonNullable<Kapitalgesellschaft["ebilanz"]> => ({
  taxonomie: ebilanzTaxonomie(year),
  issues,
  history: [],
  sent: null,
  iabBerichtigung: false,
  vermerk: null,
});

/** Wie `getJahresabschluss` für eine GmbH: leere Bilanz, Steuern und Hinterlegung wie im ersten Jahr ohne Angaben */
const gmbh = (year: number, rechtsform: "gmbh" | "ug", status: Kapitalgesellschaft["status"]): Kapitalgesellschaft => ({
  year,
  stichtag: `${year}-12-31`,
  rechtsform,
  kapitalgesellschaft: true,
  bilanzierend: true,
  beschluss: null,
  kontenrahmen: "SKR03",
  name: "Muster GmbH",
  report: abschluss("SKR03", []),
  names: {},
  issues: [],
  status,
  vermerke: [],
  restlaufzeiten: null,
  ebilanz: ebilanz(year),
  hinterlegung: { frist: `${year + 1}-12-31`, fristAbgelaufen: false, maengel: [], vorjahr: false, hinterlegt: null, festgestelltAm: null },
  steuern: { angaben: null, gespeichert: false, angehobenVon: null, steuern: null, konten: {} } as unknown as Kapitalgesellschaft["steuern"],
  elster: { mode: "simuliert", certificate: null, herstellerIdConfigured: false },
});
const abgeschlossen = { closedAt: new Date("2027-02-01T10:00:00Z"), entries: 12, intact: true };

const seite = (daten: Daten) => {
  state.data = daten;
  const Seite = (Route as unknown as { options: { component: ComponentType } }).options.component;
  return renderToStaticMarkup(createElement(Seite));
};
const mit = (daten: Kapitalgesellschaft, ueberschreiben: Partial<Kapitalgesellschaft> = {}): Daten => ({ ...daten, ...ueberschreiben });

it("verweist bei nicht bestätigtem Abschluss auf das Änderungsprotokoll, auch wenn nur ein Siegeldokument fehlt", () => {
  const html = seite(
    mit(gmbh(2025, "gmbh", { ...abgeschlossen, intact: false }), {
      beschluss: { vorlagen: [], gesellschafter: "", ort: "Hamburg", hinweis: null },
    }),
  );
  expect(html.match(/Haben kann den Jahresabschluss nicht bestätigen\./g)).toHaveLength(2);
  expect(html).toContain("Prüfe das Änderungsprotokoll");
});

describe("Jahresabschluss: Hinweis bei fehlendem ERiC", () => {
  it("zeigt ohne ERiC, dass die E-Bilanz nichts ans Finanzamt schickt", () => {
    expect(seite(gmbh(2025, "gmbh", null))).toContain(HINWEIS);
  });

  it("zeigt ihn mit ERiC nicht", () => {
    const daten = gmbh(2025, "gmbh", null);
    // Mit eigener Hersteller-ID: ohne sie steht statt des Kastens nur ein Satz (#2114)
    const html = seite(mit(daten, { elster: { ...daten.elster, mode: "eric", herstellerIdConfigured: true } }));
    expect(html).toContain(SENDEKASTEN);
    expect(html).not.toContain(HINWEIS);
  });

  it("zeigt ihn im EÜR-Jahr nicht: dort gibt es keinen Sendekasten", () => {
    const { elster } = gmbh(2025, "gmbh", null);
    const html = seite({
      year: 2025,
      rechtsform: "einzelunternehmen",
      kapitalgesellschaft: false,
      bilanzierend: false,
      beschluss: null,
      vermerke: [],
      restlaufzeiten: null,
      ebilanz: null,
      hinterlegung: null,
      steuern: null,
      elster,
    });
    expect(html).toContain("Für dieses Jahr gilt die EÜR.");
    expect(html).not.toContain(SENDEKASTEN);
    expect(html).not.toContain(HINWEIS);
  });

  it.each([2024, 2025, 2026, 2027])("zeigt ihn %i genau dann, wenn die Seite den Sendekasten hat, einmal", (year) => {
    for (const rechtsform of ["gmbh", "ug"] as const) {
      for (const status of [null, abgeschlossen]) {
        const html = seite(gmbh(year, rechtsform, status));
        expect(html).toContain(`E-Bilanz ${year}`);
        expect(html.includes(HINWEIS)).toBe(html.includes(SENDEKASTEN));
        expect(html.split(HINWEIS)).toHaveLength(2);
      }
    }
  });

  it("zeigt ihn auch, wenn offene Punkte den Sendekasten sperren: er gilt für Prüfen und Senden", () => {
    const daten = gmbh(2025, "gmbh", null);
    const issues = [
      { tone: "fehler" as const, text: "In den Firmendaten fehlt Steuernummer." },
      { tone: "hinweis" as const, text: "Echt senden lässt sich die E-Bilanz erst, wenn 2025 abgeschlossen ist." },
    ];
    const html = seite(mit(daten, { ebilanz: ebilanz(2025, issues), issues: [issues[0]!] }));
    expect(html).toContain("In den Firmendaten fehlt Steuernummer.");
    expect(html).toContain(HINWEIS);
  });
});

describe("Jahresabschluss: Vermerke zu E-Bilanz und Hinterlegung (#2174)", () => {
  const vermerk = { datum: "2026-07-20", note: "Steuerberatung über DATEV", createdAt: new Date("2026-07-21T08:00:00Z") };

  it("bietet nach dem Abschluss beide Vermerke an, vorher keinen", () => {
    const offen = seite(gmbh(2025, "gmbh", null));
    expect(offen).toContain("Schon anders übermittelt?");
    expect(offen).toContain("Vermerken geht erst, wenn 2025 abgeschlossen ist.");
    expect(offen).not.toContain("Hinterlegung vermerken");
    const zu = seite(gmbh(2025, "ug", abgeschlossen));
    expect(zu).toContain("Übermittlung vermerken");
    expect(zu).toContain("Hinterlegung vermerken");
  });

  it("E-Bilanz außerhalb übermittelt: kein Sendekasten, Tag und Notiz, zurücknehmbar; der Ablauf steht bei „Hinterlegen“", () => {
    const daten = gmbh(2025, "gmbh", abgeschlossen);
    const html = seite(mit(daten, { ebilanz: { ...ebilanz(2025), vermerk }, steuern: { ...daten.steuern!, gespeichert: true } }));
    expect(html).not.toContain(SENDEKASTEN);
    expect(html).not.toContain("Schon anders übermittelt?");
    expect(html).toContain("Übermittelt am 20.07.2026");
    expect(html).toContain("Steuerberatung über DATEV");
    expect(html).toContain("Vermerk zurücknehmen");
    expect(html).toMatch(/<li aria-current="step">.*Hinterlegen<\/li>/);
  });

  it("hinterlegt: Tag statt Frist, Schritt „Hinterlegen“ erledigt", () => {
    const daten = gmbh(2025, "gmbh", abgeschlossen);
    const html = seite(
      mit(daten, {
        ebilanz: { ...ebilanz(2025), vermerk },
        hinterlegung: { ...daten.hinterlegung!, hinterlegt: { ...vermerk, datum: "2026-08-03", note: null } },
        steuern: { ...daten.steuern!, gespeichert: true },
      }),
    );
    expect(html).toContain("Hinterlegt am 03.08.2026; die Frist bis 31.12.2026 ist damit erledigt.");
    expect(html).not.toContain("Hinterlegung vermerken");
    expect(html).toContain('Hinterlegen<span class="visually-hidden"> (erledigt)</span>');
    expect(html).toContain("Alle Schritte sind erledigt");
  });

  it("hinterlegt nach der Frist: der Satz nennt die versäumte Frist statt „erledigt“", () => {
    const daten = gmbh(2025, "ug", abgeschlossen);
    const spaet = { ...vermerk, datum: "2027-01-15", note: null };
    const html = seite(mit(daten, { hinterlegung: { ...daten.hinterlegung!, fristAbgelaufen: true, hinterlegt: spaet } }));
    expect(html).toContain("Hinterlegt am 15.01.2027, nach der Frist bis 31.12.2026.");
    expect(html).not.toContain("die Frist bis 31.12.2026 ist damit erledigt");
  });
});
