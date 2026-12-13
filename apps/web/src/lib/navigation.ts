import { type SettingsArea, settingsAreas } from "./settings-areas.ts";
import { ACCENT_PATTERN, inkOnAccent, needsEdgeOnNav } from "@haben/core";
import type { IconName } from "../components/Icon.tsx";
import { STEUERBERATUNG_START } from "./rollen.ts";

/** Bedingungen, unter denen ein Menüpunkt der Hauptnavigation erscheint */
export interface NavBedingung {
  nurEinzelunternehmen?: true;
  nurKapitalgesellschaft?: true;
  /** Erst mit dem ersten Mitarbeiter; ausgetretene zählen mit, ihre Ab- und Jahresmeldungen stehen noch an */
  nurMitMitarbeitern?: true;
}

export interface NavKontext {
  /** GmbH oder UG */
  gesellschaft: boolean;
  /** GbR (#639): wie ein Einzelunternehmen mit EÜR, aber ohne Pauschalen */
  gbr?: boolean;
  hatMitarbeiter: boolean;
  /** Ausgeblendete Menüpunkte und Funktionen (#266, lib/bereiche.ts); fehlt = alle sichtbar */
  ausgeblendet?: readonly string[];
}

export function navLinkSichtbar(
  link: NavBedingung & { to?: string; fest?: true },
  { gesellschaft, gbr, hatMitarbeiter, ausgeblendet = [] }: NavKontext,
): boolean {
  if (link.to && !link.fest && ausgeblendet.includes(link.to)) return false;
  if ((gesellschaft || gbr) && link.nurEinzelunternehmen) return false;
  if (!gesellschaft && link.nurKapitalgesellschaft) return false;
  return !(link.nurMitMitarbeitern && !hatMitarbeiter);
}

/** Die Gruppen mit den Menüpunkten, die navLinkSichtbar zeigt; eine Gruppe ohne sichtbaren Punkt fällt weg */
export function sichtbareNavGruppen(groups: readonly NavGroup[], kontext: NavKontext): NavGroup[] {
  return groups.map((group) => ({ ...group, links: group.links.filter((link) => navLinkSichtbar(link, kontext)) })).filter((group) => group.links.length > 0);
}

/** Zeichen der Firma in der Navigation (#504): Logo der Belege, „H“ in eigener Farbe oder null für das „H“ des Themes */
/** `kante`: helle Innenkante, wenn sich die Farbe in einem Theme nicht mit 3 : 1 von der Navigation abhebt */
export type NavMark = { logo: string } | { background: string; ink: "#FFFFFF" | "#000000"; kante: boolean } | null;

/**
 * Was die Navigation zeigt: das Logo, wenn es gewählt ist und es eins gibt (`logoSha256`), sonst die eigene Farbe mit
 * der Schrift nach dem höheren Kontrast. Die Prüfsumme in der Adresse lädt ein neues Logo, ohne dass ein Cache stört.
 */
export function navMark(setting: { color: string | null; logo: boolean }, logoSha256: string | null): NavMark {
  if (setting.logo && logoSha256) return { logo: `/api/kennzeichen?v=${logoSha256.slice(0, 16)}` };
  if (setting.color && ACCENT_PATTERN.test(setting.color))
    return { background: setting.color.toUpperCase(), ink: inkOnAccent(setting.color), kante: needsEdgeOnNav(setting.color) };
  return null;
}

/** Name der Firma unter „Haben“, damit man sieht, in welcher Instanz man bucht (#504); ohne Namen nichts */
export function firmaInNavigation(name: string): string | null {
  return name.trim() || null;
}

export interface NavLink extends NavBedingung {
  to: string;
  icon: IconName;
  label: string;
  /** Weitere Pfade, unter denen der Link als aktiv gilt, etwa eine Seite, die zu ihm gehört, aber nicht unter ihm liegt */
  auch?: readonly string[];
  /** Steht immer im Menü, Einstellungen › Bereiche blendet ihn nicht aus: Ohne ihn geht keine Buchhaltung (#266) */
  fest?: true;
}

const liegtUnter = (pathname: string, pfad: string) => pathname === pfad || pathname.startsWith(`${pfad}/`);

/**
 * Der eine aktive Link der Navigation: der, dessen Pfad (`to` oder `auch`) am genauesten zur Adresse passt. Ohne diese
 * Auswahl wäre auf /lieferscheine/… kein Link markiert, obwohl sie zu den Auftragsbestätigungen gehören.
 */
export function aktiverNavLink(pathname: string, gruppen: readonly NavGroup[]): string | null {
  let aktiv: string | null = null;
  let laenge = -1;
  for (const group of gruppen) {
    for (const link of group.links) {
      for (const pfad of [link.to, ...(link.auch ?? [])]) {
        if (pfad.length > laenge && liegtUnter(pathname, pfad)) {
          aktiv = link.to;
          laenge = pfad.length;
        }
      }
    }
  }
  return aktiv;
}

export interface NavGroup {
  label: string;
  /** Symbol des Flyout-Knopfs in der eingeklappten Seitenleiste */
  icon: IconName;
  /** Ein Satz in Klartext, was in der Gruppe liegt; steht im Flyout und unter der Seite in der Schnellsuche (#1253) */
  hinweis: string;
  links: readonly NavLink[];
}

/** Hauptnavigation nach Arbeitsbereichen; geteilt von Seitenleiste und Befehlspalette (#617) */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    label: "Verkauf",
    icon: "store",
    hinweis: "Was du anbietest und in Rechnung stellst, samt allem, was du dafür brauchst",
    links: [
      { to: "/angebote", icon: "quote", label: "Angebote" },
      { to: "/auftragsbestaetigungen", icon: "order-confirmation", label: "Auftragsbestätigungen" },
      { to: "/lieferscheine", icon: "delivery-note", label: "Lieferscheine" },
      { to: "/rechnungen", icon: "invoice", label: "Rechnungen", fest: true },
      { to: "/lastschriften", icon: "debit", label: "Lastschriften" },
      { to: "/kontakte", icon: "contacts", label: "Kontakte" },
      { to: "/artikel", icon: "article", label: "Artikel" },
      { to: "/leistungen", icon: "clock", label: "Zeiteinträge" },
      { to: "/textbausteine", icon: "textblock", label: "Textbausteine" },
    ],
  },
  {
    label: "Ausgaben",
    icon: "cart",
    hinweis: "Was du ausgibst, belegst und überweist",
    links: [
      { to: "/belege", icon: "receipt", label: "Belege", fest: true },
      { to: "/dauerbelege", icon: "repeat", label: "Dauerbelege" },
      { to: "/ueberweisungen", icon: "transfer", label: "Überweisungen" },
      // Pauschalen ersetzen Ausgaben des Inhabers, eine GmbH oder UG hat sie nicht
      { to: "/pauschalen", icon: "pauschale", label: "Pauschalen", nurEinzelunternehmen: true },
      { to: "/anlagen", icon: "assets", label: "Anlagen" },
    ],
  },
  {
    label: "Geld",
    icon: "wallet",
    hinweis: "Wo dein Geld liegt, auf der Bank und in der Kasse, und was du als Darlehen schuldest",
    links: [
      { to: "/bank", icon: "bank", label: "Bank", fest: true },
      { to: "/kasse", icon: "cash", label: "Kasse" },
      { to: "/darlehen", icon: "loan", label: "Darlehen" },
    ],
  },
  {
    label: "Personal",
    icon: "badge",
    hinweis: "Was deine Mitarbeiter bekommen und was du dafür an Lohnsteuer und Sozialversicherung meldest",
    links: [
      { to: "/lohn", icon: "payroll", label: "Lohn" },
      // Lohn bleibt immer sichtbar, dort entsteht der erste Mitarbeiter
      { to: "/sv-meldeportal", icon: "mail", label: "SV-Meldeportal", nurMitMitarbeitern: true },
    ],
  },
  {
    label: "Steuern",
    icon: "calculator",
    hinweis: "Was du dem Finanzamt meldest, was es dir schickt und bis wann",
    links: [
      { to: "/umsatzsteuer", icon: "vat", label: "Umsatzsteuer", fest: true },
      { to: "/jahreserklaerung", icon: "annual", label: "Jahreserklärung", fest: true },
      // Gewinnausschüttung und Kapitalertragsteuer gibt es nur für GmbH und UG
      { to: "/ausschuettungen", icon: "cash", label: "Ausschüttungen", nurKapitalgesellschaft: true },
      { to: "/finanzamt", icon: "mail", label: "Finanzamt" },
      { to: "/fristen", icon: "calendar", label: "Fristen" },
    ],
  },
  {
    label: "Buchhaltung",
    icon: "book",
    hinweis: "Wie deine Zahlen gebucht, ausgewertet, abgeschlossen und aufbewahrt werden",
    links: [
      { to: "/auswertungen", icon: "reports", label: "Auswertungen" },
      { to: "/buchungen", icon: "journal", label: "Buchungen" },
      { to: "/konten", icon: "ledger", label: "Konten" },
      // Bilanz und Abschluss gibt es nur für GmbH und UG
      { to: "/abschluss", icon: "annual", label: "Jahresabschluss", fest: true, nurKapitalgesellschaft: true },
      { to: "/archiv", icon: "archive", label: "Archiv" },
    ],
  },
];

/** Navigation der Steuerberatung: nur lesen */
export const STEUERBERATUNG_NAV: readonly NavGroup[] = [
  {
    label: "Steuerberatung",
    icon: "briefcase",
    hinweis: "Zum Nachlesen da sind Auswertungen, Buchungen, Konten, Belege und Rechnungen",
    links: [
      { to: "/auswertungen", icon: "reports", label: "Auswertungen" },
      { to: "/buchungen", icon: "journal", label: "Buchungen" },
      { to: "/konten", icon: "ledger", label: "Konten" },
      { to: "/belege", icon: "receipt", label: "Belege" },
      { to: "/rechnungen", icon: "invoice", label: "Rechnungen" },
    ],
  },
];

export interface SichtbareSeite {
  key: string;
  label: string;
  group: string;
  icon: IconName;
  to: string;
  params?: { id: string };
  externalUrl?: string;
  settingsArea?: SettingsArea;
  keywords?: string;
  /** Satz der Gruppe, nur bei Seiten der Navigation (#1253) */
  hinweis?: string;
}

export interface EigeneSeiteNav {
  id: string;
  name: string;
  url: string;
  openInNewTab: boolean;
}

/** Dieselben Seiten wie in der Navigation, gefiltert nach Rolle, Rechtsform, Mitarbeitern, Bereichen und eigenen Seiten (#617) */
export function sichtbareNavSeiten({
  inhaber,
  gesellschaft,
  gbr,
  hatMitarbeiter,
  ausgeblendet,
  eigeneSeiten,
  oidcOnly = false,
}: NavKontext & { inhaber: boolean; eigeneSeiten: readonly EigeneSeiteNav[]; oidcOnly?: boolean }): SichtbareSeite[] {
  const gruppen = inhaber ? NAV_GROUPS : STEUERBERATUNG_NAV;
  const seiten: SichtbareSeite[] = [
    {
      key: "uebersicht",
      label: "Übersicht",
      group: "Navigation",
      icon: "overview",
      to: inhaber ? "/" : STEUERBERATUNG_START,
    },
  ];
  for (const group of gruppen) {
    for (const link of group.links) {
      // Ausgeblendetes gilt nur für die Navigation der Firma, die Steuerberatung hat ihre eigene
      if (!navLinkSichtbar(link, { gesellschaft, gbr, hatMitarbeiter, ausgeblendet: inhaber ? ausgeblendet : [] })) continue;
      seiten.push({ key: link.to, label: link.label, group: group.label, icon: link.icon, to: link.to, hinweis: group.hinweis });
    }
  }
  if (inhaber) {
    for (const seite of eigeneSeiten) {
      if (seite.openInNewTab) {
        seiten.push({
          key: `seite-${seite.id}`,
          label: seite.name,
          group: "Eigene Seiten",
          icon: "external",
          to: seite.url,
          externalUrl: seite.url,
        });
      } else {
        seiten.push({
          key: `seite-${seite.id}`,
          label: seite.name,
          group: "Eigene Seiten",
          icon: "embed",
          to: "/seiten/$id",
          params: { id: seite.id },
        });
      }
    }
    seiten.push({
      key: "einstellungen",
      label: "Einstellungen",
      group: "Konto",
      icon: "settings",
      to: "/einstellungen",
    });
    for (const area of settingsAreas(oidcOnly)) {
      seiten.push({
        key: `einstellungen-${area.id}`,
        label: area.label,
        group: "Einstellungen",
        icon: "settings",
        to: "/einstellungen",
        settingsArea: area.id,
        keywords: area.keywords ? `${area.hint} ${area.keywords}` : area.hint,
      });
    }
  }
  return seiten;
}
