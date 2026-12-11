import { readFileSync } from "node:fs";
import { NAV_BACKGROUNDS } from "@haben/core";
import { describe, expect, it } from "vitest";
import type { IconName } from "../components/Icon.tsx";
import { BEREICHE } from "./bereiche.ts";
import {
  aktiverNavLink,
  firmaInNavigation,
  NAV_GROUPS,
  type NavBedingung,
  navLinkSichtbar,
  navMark,
  STEUERBERATUNG_NAV,
  sichtbareNavGruppen,
  sichtbareNavSeiten,
} from "./navigation.ts";

/** Lohn ohne Bedingung */
const lohn: NavBedingung = {};
const svMeldeportal = { to: "/sv-meldeportal", nurMitMitarbeitern: true } as const;
const pauschalen = { to: "/pauschalen", nurEinzelunternehmen: true } as const;
const ausschuettungen = { to: "/ausschuettungen", nurKapitalgesellschaft: true } as const;

describe("navLinkSichtbar", () => {
  it("zeigt das SV-Meldeportal erst, wenn es einen Mitarbeiter gibt; Lohn immer", () => {
    expect(navLinkSichtbar(svMeldeportal, { gesellschaft: false, hatMitarbeiter: false })).toBe(false);
    expect(navLinkSichtbar(svMeldeportal, { gesellschaft: false, hatMitarbeiter: true })).toBe(true);
    expect(navLinkSichtbar(svMeldeportal, { gesellschaft: true, hatMitarbeiter: true })).toBe(true);
    expect(navLinkSichtbar(lohn, { gesellschaft: false, hatMitarbeiter: false })).toBe(true);
    expect(navLinkSichtbar(lohn, { gesellschaft: true, hatMitarbeiter: false })).toBe(true);
  });

  it("richtet Pauschalen und Ausschüttungen nach der Rechtsform", () => {
    expect(navLinkSichtbar(pauschalen, { gesellschaft: false, hatMitarbeiter: false })).toBe(true);
    expect(navLinkSichtbar(pauschalen, { gesellschaft: true, hatMitarbeiter: false })).toBe(false);
    expect(navLinkSichtbar(ausschuettungen, { gesellschaft: false, hatMitarbeiter: false })).toBe(false);
    expect(navLinkSichtbar(ausschuettungen, { gesellschaft: true, hatMitarbeiter: false })).toBe(true);
  });

  it("zeigt der GbR weder Pauschalen noch Ausschüttungen (#639)", () => {
    expect(navLinkSichtbar(pauschalen, { gesellschaft: false, gbr: true, hatMitarbeiter: false })).toBe(false);
    expect(navLinkSichtbar(ausschuettungen, { gesellschaft: false, gbr: true, hatMitarbeiter: false })).toBe(false);
    expect(navLinkSichtbar({ to: "/kasse" }, { gesellschaft: false, gbr: true, hatMitarbeiter: false })).toBe(true);
  });
});

describe("sichtbareNavGruppen", () => {
  it("lässt eine Gruppe ohne sichtbaren Menüpunkt weg und filtert die übrigen", () => {
    const nurPauschalen = { ...NAV_GROUPS[0]!, links: NAV_GROUPS.flatMap((g) => g.links).filter((l) => l.to === "/pauschalen") };
    expect(nurPauschalen.links).toHaveLength(1);
    const gbr = { gesellschaft: false, gbr: true, hatMitarbeiter: false };
    expect(sichtbareNavGruppen([nurPauschalen], gbr)).toEqual([]);
    expect(sichtbareNavGruppen([nurPauschalen], { gesellschaft: false, hatMitarbeiter: false })).toEqual([nurPauschalen]);
    const gruppen = sichtbareNavGruppen(NAV_GROUPS, gbr);
    expect(gruppen.flatMap((g) => g.links).map((l) => l.to)).not.toContain("/pauschalen");
    expect(gruppen.every((g) => g.links.length > 0)).toBe(true);
  });
});

// Ausgeblendete Bereiche (#266): nur der Menüpunkt verschwindet, auch wenn die Rechtsform oder Mitarbeiter ihn sonst zeigten
describe("navLinkSichtbar mit ausgeblendeten Bereichen", () => {
  it("blendet alle Menüpunkte eines ausgeblendeten Bereichs aus, die übrigen bleiben", () => {
    const kontext = { gesellschaft: false, hatMitarbeiter: true, ausgeblendet: ["personal", "kasse"] };
    expect(navLinkSichtbar({ to: "/lohn" }, kontext)).toBe(false);
    expect(navLinkSichtbar(svMeldeportal, kontext)).toBe(false);
    expect(navLinkSichtbar({ to: "/kasse" }, kontext)).toBe(false);
    expect(navLinkSichtbar({ to: "/angebote" }, kontext)).toBe(true);
    expect(navLinkSichtbar({ to: "/darlehen" }, kontext)).toBe(true);
  });

  it("ignoriert Unbekanntes aus älteren Ständen", () => {
    expect(navLinkSichtbar({ to: "/rechnungen" }, { gesellschaft: false, hatMitarbeiter: false, ausgeblendet: ["rechnungen"] })).toBe(true);
  });

  it("lässt mit „Rechnungen schreiben“ und „Mahnwesen“ die Rechnungen im Menü, Artikel, Zeiteinträge und Textbausteine fallen weg", () => {
    const kontext = {
      gesellschaft: false,
      hatMitarbeiter: false,
      ausgeblendet: ["rechnungserstellung", "mahnwesen", "artikel", "zeiteintraege", "textbausteine"],
    };
    expect(navLinkSichtbar({ to: "/rechnungen" }, kontext)).toBe(true);
    for (const to of ["/artikel", "/leistungen", "/textbausteine"]) expect(navLinkSichtbar({ to }, kontext)).toBe(false);
  });
});

describe("BEREICHE", () => {
  const ziele = NAV_GROUPS.flatMap((g) => g.links.map((l) => l.to));

  it("nennt nur Menüpunkte, die es in der Navigation gibt", () => {
    for (const seite of BEREICHE.flatMap((b) => b.seiten)) expect(ziele).toContain(seite);
  });

  it("lässt Rechnungen, Belege, Bank, Umsatzsteuer und Jahreserklärung nie ausblenden", () => {
    const ausblendbar = BEREICHE.flatMap((b) => b.seiten as readonly string[]);
    for (const seite of ["/rechnungen", "/belege", "/bank", "/umsatzsteuer", "/jahreserklaerung"]) expect(ausblendbar).not.toContain(seite);
  });
});

describe("navMark", () => {
  it("ab Werk das „H“ des Themes", () => {
    expect(navMark({ color: null, logo: false }, null)).toBeNull();
    expect(navMark({ color: null, logo: false }, "a".repeat(64))).toBeNull();
  });

  it("eigene Farbe mit der Schrift nach dem höheren Kontrast", () => {
    expect(navMark({ color: "#1D4ED8", logo: false }, null)).toEqual({ background: "#1D4ED8", ink: "#FFFFFF", kante: true });
    expect(navMark({ color: "#f5d90a", logo: false }, null)).toEqual({ background: "#F5D90A", ink: "#000000", kante: false });
  });

  it("das Logo nur, wenn es gewählt ist und es eins gibt; sonst wieder die Farbe", () => {
    const sha = "0123456789abcdef".repeat(4);
    expect(navMark({ color: "#1D4ED8", logo: true }, sha)).toEqual({ logo: "/api/kennzeichen?v=0123456789abcdef" });
    expect(navMark({ color: "#1D4ED8", logo: true }, null)).toEqual({ background: "#1D4ED8", ink: "#FFFFFF", kante: true });
    expect(navMark({ color: null, logo: true }, null)).toBeNull();
    expect(navMark({ color: "#1D4ED8", logo: false }, sha)).toEqual({ background: "#1D4ED8", ink: "#FFFFFF", kante: true });
  });

  it("eine ungültige Farbe ergibt das „H“ des Themes statt eines kaputten Stils", () => {
    for (const color of ["red", "#1D4ED", "url(x)", ""]) expect(navMark({ color, logo: false }, null)).toBeNull();
  });
});

// Mehrere Firmen (#504): Der Name aus den Firmendaten zeigt, in welcher Instanz man gerade arbeitet
describe("firmaInNavigation", () => {
  it("zeigt den Namen der Firma ohne Leerzeichen am Rand", () => {
    expect(firmaInNavigation("  Mustermann IT · Max Mustermann ")).toBe("Mustermann IT · Max Mustermann");
  });

  it("zeigt nichts, solange die Firmendaten keinen Namen haben", () => {
    expect(firmaInNavigation("")).toBeNull();
    expect(firmaInNavigation(" \t\n")).toBeNull();
  });
});

// Die Kontrastregel für die Innenkante rechnet mit den Hintergründen der Navigation; sie müssen mit --nav der Themes in
// styles.css übereinstimmen, sonst stimmt die Entscheidung für ein Theme nicht
describe("NAV_BACKGROUNDS", () => {
  it("entspricht --nav aller Themes in styles.css", () => {
    const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
    const imCss = [...css.matchAll(/--nav:\s*(#[0-9a-fA-F]{6})/g)].map((m) => m[1]!.toUpperCase());
    expect([...new Set(imCss)].sort()).toEqual([...NAV_BACKGROUNDS].sort());
  });
});

describe("sichtbareNavSeiten", () => {
  it("filtert für Inhaber nach Rechtsform, Mitarbeitern und eigenen Seiten", () => {
    const euOhneMa = sichtbareNavSeiten({
      inhaber: true,
      gesellschaft: false,
      hatMitarbeiter: false,
      eigeneSeiten: [
        { id: "1", name: "Wiki", url: "https://wiki.example", openInNewTab: false },
        { id: "2", name: "Bankportal", url: "https://bank.example", openInNewTab: true },
      ],
    });
    const pfade = euOhneMa.map((s) => s.to);
    expect(pfade).toContain("/");
    expect(pfade).toContain("/pauschalen");
    expect(pfade).toContain("/einstellungen");
    expect(pfade).not.toContain("/ausschuettungen");
    expect(pfade).not.toContain("/abschluss");
    expect(pfade).not.toContain("/sv-meldeportal");
    const wiki = euOhneMa.find((s) => s.label === "Wiki");
    expect(wiki).toMatchObject({ to: "/seiten/$id", params: { id: "1" } });
    expect(wiki?.externalUrl).toBeUndefined();
    expect(euOhneMa.find((s) => s.label === "Bankportal")).toMatchObject({ externalUrl: "https://bank.example" });

    const gmbhMitMa = sichtbareNavSeiten({ inhaber: true, gesellschaft: true, hatMitarbeiter: true, eigeneSeiten: [] }).map((s) => s.to);
    expect(gmbhMitMa).not.toContain("/pauschalen");
    expect(gmbhMitMa).toContain("/ausschuettungen");
    expect(gmbhMitMa).toContain("/abschluss");
    expect(gmbhMitMa).toContain("/sv-meldeportal");
  });

  it("lässt ausgeblendete Bereiche aus der Schnellsuche weg, wie aus der Navigation", () => {
    const pfade = sichtbareNavSeiten({ inhaber: true, gesellschaft: false, hatMitarbeiter: true, ausgeblendet: ["anlagen"], eigeneSeiten: [] }).map(
      (s) => s.to,
    );
    expect(pfade).not.toContain("/anlagen");
    expect(pfade).not.toContain("/darlehen");
    expect(pfade).toContain("/lohn");
  });

  it("blendet mit den Angeboten auch die Auftragsbestätigungen aus", () => {
    const pfade = sichtbareNavSeiten({ inhaber: true, gesellschaft: false, hatMitarbeiter: false, ausgeblendet: ["angebote"], eigeneSeiten: [] }).map(
      (s) => s.to,
    );
    expect(pfade).not.toContain("/angebote");
    expect(pfade).not.toContain("/auftragsbestaetigungen");
    expect(pfade).toContain("/rechnungen");
  });

  it("begrenzt die Navigation für die Steuerberatung auf Lesepfade ohne Einstellungen und eigene Seiten", () => {
    const stb = sichtbareNavSeiten({
      inhaber: false,
      gesellschaft: true,
      hatMitarbeiter: true,
      eigeneSeiten: [{ id: "1", name: "Wiki", url: "https://wiki.example", openInNewTab: false }],
    });
    expect(stb.map((s) => s.to)).toEqual(["/steuerberatung", "/auswertungen", "/buchungen", "/konten", "/belege", "/rechnungen"]);
  });
});

// Symbole, die mehrere Menüpunkte teilen; jeder andere Menüpunkt hat ein eigenes, damit man ihn am Symbol erkennt
const GETEILTE_SYMBOLE: Partial<Record<IconName, readonly string[]>> = {
  // Post an eine Behörde, einmal an die Sozialversicherung, einmal an das Finanzamt
  mail: ["/finanzamt", "/sv-meldeportal"],
  // Abschluss des Jahres, als Steuererklärung oder als Bilanz der Gesellschaft
  annual: ["/abschluss", "/jahreserklaerung"],
  // Bargeld, in der Kasse und als Ausschüttung an die Gesellschafter
  cash: ["/ausschuettungen", "/kasse"],
};

describe("Symbole der Menüpunkte", () => {
  it("wiederholen sich nur, wo es GETEILTE_SYMBOLE nennt", () => {
    for (const gruppen of [NAV_GROUPS, STEUERBERATUNG_NAV]) {
      const nachSymbol = new Map<IconName, string[]>();
      for (const link of gruppen.flatMap((gruppe) => gruppe.links)) {
        nachSymbol.set(link.icon, [...(nachSymbol.get(link.icon) ?? []), link.to]);
      }
      for (const [symbol, pfade] of nachSymbol) {
        if (pfade.length === 1) continue;
        expect({ symbol, pfade: pfade.sort() }).toEqual({ symbol, pfade: GETEILTE_SYMBOLE[symbol] });
      }
    }
  });
});

describe("Symbole der Arbeitsbereiche", () => {
  it("sind verschieden und wiederholen keinen Menüpunkt, damit eingeklappt jede Gruppe erkennbar bleibt", () => {
    for (const gruppen of [NAV_GROUPS, STEUERBERATUNG_NAV]) {
      const gruppenSymbole = gruppen.map((gruppe) => gruppe.icon);
      expect(new Set(gruppenSymbole).size).toBe(gruppenSymbole.length);
      const linkSymbole = new Set(gruppen.flatMap((gruppe) => gruppe.links.map((link) => link.icon)));
      expect(gruppenSymbole.filter((symbol) => linkSymbole.has(symbol))).toEqual([]);
    }
  });
});

// Gruppen nach Aufgabe (#1253): Der Satz unter dem Namen trennt „Ausgaben“ von „Geld“ und „Steuern“ von „Buchhaltung“,
// eingeklappt im Flyout und in der Schnellsuche
describe("Hinweise der Arbeitsbereiche", () => {
  // Ohne eigenen Doppelpunkt, denn die Schnellsuche setzt „Gruppe: Satz“ davor
  it("hat jede Gruppe mit einem eigenen Satz in Klartext, eine Zeile ohne Klammern und Doppelpunkt", () => {
    for (const gruppen of [NAV_GROUPS, STEUERBERATUNG_NAV]) {
      for (const gruppe of gruppen) expect(gruppe.hinweis, gruppe.label).toMatch(/^[^():\n]{10,}$/);
      const saetze = gruppen.map((gruppe) => gruppe.hinweis);
      expect(new Set(saetze).size).toBe(saetze.length);
    }
  });

  it("nennt der Satz einer Gruppe keine Seite einer anderen Gruppe", () => {
    for (const gruppe of NAV_GROUPS)
      for (const fremd of NAV_GROUPS.filter((andere) => andere !== gruppe).flatMap((andere) => andere.links))
        if (!gruppe.links.some((link) => link.label === fremd.label))
          expect(gruppe.hinweis, `${gruppe.label} nennt ${fremd.label}`).not.toMatch(new RegExp(`(^|[^\\p{L}])${fremd.label}([^\\p{L}]|$)`, "iu"));
  });

  it("trägt jede Seite der Schnellsuche den Satz ihrer Gruppe, Übersicht und Einstellungen keinen", () => {
    const seiten = sichtbareNavSeiten({ inhaber: true, gesellschaft: false, hatMitarbeiter: true, eigeneSeiten: [] });
    for (const gruppe of NAV_GROUPS)
      for (const seite of seiten.filter((s) => s.group === gruppe.label)) {
        expect(seite.hinweis, seite.label).toBeTruthy();
        expect(seite.hinweis, seite.label).toBe(gruppe.hinweis);
      }
    for (const seite of seiten.filter((s) => ["Navigation", "Konto", "Einstellungen"].includes(s.group))) expect(seite.hinweis, seite.label).toBeUndefined();
  });

  it("gilt der Satz der Steuerberatung für ihre Seiten", () => {
    const stb = sichtbareNavSeiten({ inhaber: false, gesellschaft: false, hatMitarbeiter: false, eigeneSeiten: [] });
    const belege = stb.find((s) => s.to === "/belege");
    expect(belege?.hinweis).toBeTruthy();
    expect(belege?.hinweis).toBe(STEUERBERATUNG_NAV[0]?.hinweis);
  });
});

describe("aktiverNavLink", () => {
  it("zählt die Verbindungen und die geführte Einrichtung zur Bank, seit sie unter Einstellungen › Bank stehen (#2910)", () => {
    expect(aktiverNavLink("/bank", NAV_GROUPS)).toBe("/bank");
    expect(aktiverNavLink("/bank/verbindungen", NAV_GROUPS)).toBe("/bank");
    expect(aktiverNavLink("/bank/verbinden/stripe", NAV_GROUPS)).toBe("/bank");
    expect(NAV_GROUPS.flatMap((g) => g.links).some((l) => l.to === "/bank/verbindungen")).toBe(false);
  });

  it("nimmt Unterseiten zum Link darüber und ohne passenden Link keinen", () => {
    expect(aktiverNavLink("/rechnungen/abc", NAV_GROUPS)).toBe("/rechnungen");
    // Lieferscheine gehören zu ihrer Auftragsbestätigung (#2479)
    expect(aktiverNavLink("/lieferscheine/abc", NAV_GROUPS)).toBe("/auftragsbestaetigungen");
    expect(aktiverNavLink("/einstellungen", NAV_GROUPS)).toBeNull();
  });
});
