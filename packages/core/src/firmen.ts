import { ACCENT_PATTERN } from "./accent.ts";

/*
 * Firmen wechseln (#504): Jede Firma ist eine eigene Instanz von Haben mit eigener Adresse. Haben (HABEN_FIRMEN) und das
 * Firmenportal (PORTAL_FIRMEN, apps/firmenportal) kennen dabei nur Namen, Adressen und Gruppen, keine Daten der Firmen. Ohne
 * Serverbezug, damit beide dieselben Regeln prüfen.
 */

export interface Firma {
  name: string;
  /** Origin der Instanz, z. B. https://nord.example.de */
  url: string;
}

/** Eintrag in HABEN_FIRMEN: ohne Gruppe für jeden Inhaber, mit Gruppe (#3918) nur für ihre Mitglieder beim Anmeldedienst */
export interface InstanzFirma extends Firma {
  /** Inhaber-Gruppe der Instanz unter `url` */
  gruppe?: string;
  /** #RRGGBB in Großbuchstaben, für die Kachel vor dem Namen */
  farbe?: string;
}

/** Kachel einer Firma im Firmenportal (#1036): Farbe und Logo, wie sie die Instanz als Zeichen der Navigation gewählt hat */
export interface PortalZeile extends Firma {
  /** #RRGGBB in Großbuchstaben; null: Kachel in der Farbe des Firmenportals */
  farbe: string | null;
  /** Dateiname im Verzeichnis PORTAL_LOGOS; null: Anfangsbuchstabe statt Logo */
  logo: string | null;
}

/** Eine Firma im Firmenportal: wer in `gruppe` ist (die Inhaber-Gruppe der Instanz beim Anmeldedienst), sieht sie */
export interface PortalFirma extends PortalZeile {
  gruppe: string;
}

/** Nur für HABEN_FIRMEN, das Firmenportal hat keine Obergrenze (#1284) */
const MAX_FIRMEN = 50;
const MAX_NAME = 60;
/** Gruppennamen beim Anmeldedienst; Authelia, Keycloak und Co. lassen längere zu, Haben braucht sie nicht */
const MAX_GRUPPE = 100;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
// Zeichen einer Domain (Umlaute stehen nach new URL als Punycode da). Die URL-Norm lässt im Host auch ' " ! und
// ähnliche zu; so bliebe ein Anführungszeichen aus der .env unbemerkt an der letzten Adresse hängen
const DOMAIN = /^[a-z0-9._-]+$/;
/** Nur ein Dateiname, kein Pfad: Das Firmenportal liest Logos nur direkt aus PORTAL_LOGOS */
const LOGO_DATEI = /^[a-z0-9][a-z0-9_-]*\.(png|jpg)$/;

/**
 * Die Origin einer Instanz oder des Firmenportals: nur https://domain ohne Pfad, Query, Fragment und Zugangsdaten, HTTP nur
 * für localhost. `null`, wenn die Adresse das nicht ist.
 */
export function parseOrigin(adresse: string): string | null {
  if (!URL.canParse(adresse)) return null;
  const url = new URL(adresse);
  const https = url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
  const host = DOMAIN.test(url.hostname) || LOOPBACK.has(url.hostname);
  if (!https || !host || url.username || url.password || url.search || url.hash || url.pathname !== "/" || adresse.includes("?") || adresse.includes("#")) {
    return null;
  }
  return url.origin;
}

/** Anführungszeichen aus der .env um die ganze Liste, wo sie niemand entfernt; das schließende hinge sonst unbemerkt an der letzten Gruppe */
const IN_ANFUEHRUNGSZEICHEN = /^\s*(['"]).*\1\s*$/s;

/** Der Fehler zu Anführungszeichen um die ganze Liste; ohne sie null */
export const anfuehrungszeichenUm = (text: string) => (IN_ANFUEHRUNGSZEICHEN.test(text) ? { fehler: "ohne Anführungszeichen um die Liste eintragen" } : null);

const ORIGIN_FEHLER = "nur https://domain ohne Pfad, Query und Zugangsdaten (http nur für localhost)";

function eintraegeVon(text: string): string[] {
  return text
    .split(";")
    .map((e) => e.trim())
    .filter((e) => e !== "");
}

/** Name und Adresse eines Eintrags prüfen, wie sie in HABEN_FIRMEN und PORTAL_FIRMEN stehen */
function firmaAus(eintrag: string, nameRoh: string, adresseRoh: string, firmen: readonly Firma[]): Firma | { fehler: string } {
  const name = nameRoh.trim();
  const adresse = adresseRoh.trim();
  // Steuerzeichen würden in der Navigation unsichtbar oder verschoben erscheinen
  if (name === "" || name.length > MAX_NAME || /\p{Cc}/u.test(name)) return { fehler: `„${eintrag}“: Name mit 1 bis ${MAX_NAME} Zeichen` };
  if (!URL.canParse(adresse)) return { fehler: `„${name}“: keine gültige Adresse` };
  const url = parseOrigin(adresse);
  if (!url) return { fehler: `„${name}“: ${ORIGIN_FEHLER}` };
  if (firmen.some((f) => f.url === url)) return { fehler: `${url} steht mehrfach in der Liste` };
  if (firmen.some((f) => f.name === name)) return { fehler: `„${name}“ steht mehrfach in der Liste` };
  return { name, url };
}

/** Die Inhaber-Gruppe einer Firma: ohne Leerraum und je Firma eine eigene, sonst wäre jedes Mitglied Inhaber in beiden */
function gruppeAus(name: string, roh: string, firmen: readonly { gruppe?: string }[]): { gruppe: string } | { fehler: string } {
  const gruppe = roh.trim();
  if (gruppe === "" || gruppe.length > MAX_GRUPPE || /[\s\p{Cc}]/u.test(gruppe)) {
    return { fehler: `„${name}“: Gruppe mit 1 bis ${MAX_GRUPPE} Zeichen ohne Leerzeichen` };
  }
  if (firmen.some((f) => f.gruppe === gruppe)) return { fehler: `Gruppe „${gruppe}“ steht mehrfach in der Liste` };
  return { gruppe };
}

/**
 * Liest HABEN_FIRMEN: Einträge „Name|https://adresse“, getrennt durch „;“, dahinter wahlweise „|Gruppe“ oder
 * „|Gruppe|Farbe“ (#3918). Nur die Adresse der Instanz (Origin) ohne Pfad, Query, Fragment und Zugangsdaten; HTTP nur
 * für localhost. Namen, Adressen und Gruppen je einmal. Eine leere Gruppe ist ein Fehler, damit ein Tippfehler die
 * Firma nicht jedem Inhaber zeigt.
 */
export function parseFirmen(text: string): { firmen: InstanzFirma[] } | { fehler: string } {
  const inAnfuehrungszeichen = anfuehrungszeichenUm(text);
  if (inAnfuehrungszeichen) return inAnfuehrungszeichen;
  const firmen: InstanzFirma[] = [];
  const eintraege = eintraegeVon(text);
  if (eintraege.length > MAX_FIRMEN) return { fehler: `höchstens ${MAX_FIRMEN} Firmen` };
  for (const eintrag of eintraege) {
    const teile = eintrag.split("|");
    if (teile.length < 2 || teile.length > 4) {
      return { fehler: `„${eintrag}“: je Firma Name|Adresse, mit SSO wahlweise mit |Gruppe|Farbe dahinter, getrennt durch ;` };
    }
    const firma = firmaAus(eintrag, teile[0]!, teile[1]!, firmen);
    if ("fehler" in firma) return firma;
    if (teile[2] === undefined) {
      firmen.push(firma);
      continue;
    }
    const gruppe = gruppeAus(firma.name, teile[2], firmen);
    if ("fehler" in gruppe) return gruppe;
    const zeichen = zeichenAus(firma.name, teile[3]);
    if ("fehler" in zeichen) return zeichen;
    firmen.push({ ...firma, ...gruppe, ...(zeichen.farbe ? { farbe: zeichen.farbe } : {}) });
  }
  return { firmen };
}

/** Farbe und Logo hinter der Gruppe; leer heißt: keins */
function zeichenAus(name: string, farbeRoh = "", logoRoh = ""): Pick<PortalZeile, "farbe" | "logo"> | { fehler: string } {
  const farbe = farbeRoh.trim();
  const logo = logoRoh.trim();
  if (farbe !== "" && !ACCENT_PATTERN.test(farbe)) return { fehler: `„${name}“: Farbe als #RRGGBB, z. B. #1D4ED8` };
  if (logo !== "" && !LOGO_DATEI.test(logo)) {
    return { fehler: `„${name}“: Logo als Dateiname wie nord.png, mit Kleinbuchstaben, Ziffern, - und _, Endung .png oder .jpg` };
  }
  return { farbe: farbe === "" ? null : farbe.toUpperCase(), logo: logo === "" ? null : logo };
}

/**
 * Liest PORTAL_FIRMEN: Einträge „Name|https://adresse|gruppe“, getrennt durch „;“, dahinter wahlweise „|Farbe|Logo“
 * (#1036), ohne Obergrenze (#1284). Name und Adresse wie in HABEN_FIRMEN; die Gruppe ist die Inhaber-Gruppe der
 * Instanz (OIDC_GROUP_INHABER dort), ohne Leerraum und je Firma eine eigene. Teilten sich zwei Firmen eine Gruppe, wäre
 * jedes Mitglied Inhaber in beiden (#504, „Mit SSO“). Farbe als #RRGGBB, Logo als Dateiname in PORTAL_LOGOS; beide
 * dürfen leer sein.
 */
export function parsePortalFirmen(text: string): { firmen: PortalFirma[] } | { fehler: string } {
  const firmen: PortalFirma[] = [];
  for (const eintrag of eintraegeVon(text)) {
    const teile = eintrag.split("|");
    if (teile.length < 3 || teile.length > 5) {
      return { fehler: `„${eintrag}“: je Firma Name|Adresse|Gruppe, wahlweise mit |Farbe|Logo dahinter, getrennt durch ;` };
    }
    const firma = firmaAus(eintrag, teile[0]!, teile[1]!, firmen);
    if ("fehler" in firma) return firma;
    const gruppe = gruppeAus(firma.name, teile[2]!, firmen);
    if ("fehler" in gruppe) return gruppe;
    const zeichen = zeichenAus(firma.name, teile[3], teile[4]);
    if ("fehler" in zeichen) return zeichen;
    firmen.push({ ...firma, ...gruppe, ...zeichen });
  }
  return { firmen };
}

/** fehlt: kein Claim; ungueltig: kein Array aus Zeichenketten */
export type GruppenFehler = "fehlt" | "ungueltig";

/**
 * Die Gruppen aus dem Profil des Anmeldedienstes (UserInfo oder ID-Token): `claim` wörtlich nachgeschlagen, nie als
 * Pfad ausgewertet, und nur ein Array aus Zeichenketten, wie es etwa Authelia liefert
 * (https://www.authelia.com/integration/openid-connect/openid-connect-1.0-claims/#groups).
 */
export function gruppenAus(profile: Record<string, unknown>, claim: string): { gruppen: string[] } | { fehler: GruppenFehler } {
  if (!Object.hasOwn(profile, claim)) return { fehler: "fehlt" };
  const gruppen = profile[claim];
  if (!Array.isArray(gruppen) || !gruppen.every((gruppe) => typeof gruppe === "string")) return { fehler: "ungueltig" };
  return { gruppen };
}

/** Genau die Firmen, in deren Gruppe die Person ist (exakt und groß-/kleinschreibungssensitiv); ohne Gruppe keine */
export function firmenInGruppen<F extends { gruppe?: string }>(gruppen: readonly string[], firmen: readonly F[]): F[] {
  const eigene = new Set(gruppen);
  return firmen.filter((firma) => firma.gruppe !== undefined && eigene.has(firma.gruppe));
}

/** Die Firmen, die das Firmenportal einer Person zeigt: die ihrer Gruppen, nach Namen sortiert */
export function portalFirmenFuer(gruppen: readonly string[], firmen: readonly PortalFirma[]): PortalZeile[] {
  return firmenInGruppen(gruppen, firmen)
    .map(({ name, url, farbe, logo }) => ({ name, url, farbe, logo }))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
}

/**
 * Der Einstieg in eine Instanz mit SSO: Haben startet mit ?anmelden=sso die Anmeldung selbst (SsoSignIn in apps/web), ohne
 * Klick auf der Anmeldeseite. Wer dort schon angemeldet ist, landet auf der Übersicht.
 */
export const ssoEinstieg = (url: string) => `${url}/login?anmelden=sso`;
