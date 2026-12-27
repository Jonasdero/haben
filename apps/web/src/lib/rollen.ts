/*
 * Rollen der Zugänge (Roadmap Platz 10, Stufe 1), ohne Serverbezug: Server (Middleware, API-Routen) und Oberfläche
 * (Navigation, Umleitung) nehmen dieselben Regeln.
 */

/** Inhaber (alle Rechte, mindestens einer), die Steuerberatung (nur lesen) und „vertrieb“ (Angebote und Rechnungsentwürfe, #607) */
export const ROLLEN = ["inhaber", "steuerberatung", "vertrieb"] as const;
export type Rolle = (typeof ROLLEN)[number];

export const ROLLEN_LABEL: Record<Rolle, string> = { inhaber: "Inhaber", steuerberatung: "Steuerberatung", vertrieb: "Angebote und Rechnungen" };

/** Rollen für eine Einladung. Der erste Inhaber entsteht bei der Einrichtung, weitere so (#3937) */
export const EINLADBARE_ROLLEN = ["steuerberatung", "vertrieb", "inhaber"] as const;
export type EinladbareRolle = (typeof EINLADBARE_ROLLEN)[number];

/**
 * „inhaber“: alles Schreibende, Einstellungen, Geheimnisse (Vorgabe). „lesen“: Auswertungen, Journal, Konten, Belege,
 * Exporte. „verkauf“: Angebote, Rechnungsentwürfe und was man dafür braucht (Kunden, Artikel, Zeiteinträge), auch
 * schreibend. „verkauf-lesen“: Lesen aus dem Verkauf, das auch die Steuerberatung darf.
 */
export type Zugriff = "inhaber" | "lesen" | "verkauf" | "verkauf-lesen";

export const isRolle = (value: unknown): value is Rolle => typeof value === "string" && (ROLLEN as readonly string[]).includes(value);

const ZUGRIFFE: Record<Exclude<Rolle, "inhaber">, readonly Zugriff[]> = {
  steuerberatung: ["lesen", "verkauf-lesen"],
  vertrieb: ["verkauf", "verkauf-lesen"],
};

/** Ob eine Rolle den Zugriff hat. Unbekannte Rollen haben gar keinen. */
export function darf(role: string, zugriff: Zugriff): boolean {
  if (role === "inhaber") return true;
  return isRolle(role) && ZUGRIFFE[role as Exclude<Rolle, "inhaber">].includes(zugriff);
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Seiten der Steuerberatung; alle anderen leiten auf ihre Startseite um. Der Server prüft unabhängig davon jede Anfrage. */
const STEUERBERATUNG_SEITEN = [
  /^\/steuerberatung$/,
  /^\/seiten\/betreiber-[1-9]\d*$/,
  /^\/auswertungen$/,
  /^\/auswertungen\/bwa$/,
  /^\/auswertungen\/kunden$/,
  /^\/auswertungen\/liquiditaet(\/rueckblick)?$/,
  /^\/auswertungen\/vertraege$/,
  /^\/auswertungen\/vorpruefung$/,
  /^\/auswertungen\/planung$/,
  /^\/buchungen$/,
  /^\/konten$/,
  /^\/konten\/\d{4,8}$/,
  /^\/belege$/,
  new RegExp(`^/belege/${UUID}$`, "i"),
  /^\/rechnungen$/,
  new RegExp(`^/rechnungen/${UUID}$`, "i"),
];

/** Seiten von „vertrieb“ */
const VERTRIEB_SEITEN = [
  /^\/angebote$/,
  /^\/angebote\/neu$/,
  new RegExp(`^/angebote/${UUID}$`, "i"),
  /^\/rechnungen$/,
  /^\/rechnungen\/neu$/,
  new RegExp(`^/rechnungen/${UUID}$`, "i"),
  /^\/leistungen$/,
  /^\/zugang$/,
  /^\/seiten\/betreiber-[1-9]\d*$/,
];

/** Startseite je Rolle, die nicht Inhaber ist */
export const STEUERBERATUNG_START = "/steuerberatung" as const;
export const VERTRIEB_START = "/angebote" as const;
export const startseite = (role: string) => (role === "vertrieb" ? VERTRIEB_START : role === "steuerberatung" ? STEUERBERATUNG_START : ("/" as const));

const passt = (seiten: RegExp[], pathname: string) => {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  return seiten.some((pattern) => pattern.test(path));
};

export const steuerberatungSieht = (pathname: string) => passt(STEUERBERATUNG_SEITEN, pathname);
export const vertriebSieht = (pathname: string) => passt(VERTRIEB_SEITEN, pathname);

/** Ob eine Rolle die Seite öffnen kann, statt auf ihre Startseite umgeleitet zu werden; für Links auf andere Seiten */
export const siehtSeite = (role: string, pathname: string): boolean =>
  role === "inhaber" || (role === "vertrieb" ? vertriebSieht(pathname) : role === "steuerberatung" && steuerberatungSieht(pathname));

/** Welche Rechnungen eine Rolle sieht: die Steuerberatung nur Festgeschriebenes, „vertrieb“ nur Entwürfe (#607) */
export const siehtRechnung = (role: string, status: string) => role === "inhaber" || (status === "draft") === (role === "vertrieb");

/** Bezieht sich ein Entwurf auf eine frühere Rechnung, nennen seine Hinweise Zahlungen und Ausbuchungen; „vertrieb“ sieht sie nicht (#607) */
export const siehtPruefhinweise = (role: string, invoice: { kind: string; variant: string | null; replacesInvoiceId: string | null }) =>
  role !== "vertrieb" || (invoice.kind === "rechnung" && invoice.variant === null && invoice.replacesInvoiceId === null);
