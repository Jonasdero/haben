import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { PortalFirma } from "@haben/core";
import type { Ablauf } from "./oidc.ts";

/*
 * Zustandslose Sitzung des Firmenportals: Es gibt keine Datenbank, deshalb liegt alles in Cookies, die mit PORTAL_SECRET
 * signiert sind (HMAC-SHA-256). Der Ablauf (state, nonce, PKCE-Verifier) gilt zehn Minuten, die Sitzung 15 Minuten wie
 * eine Berechtigung in Haben (SSO_PROOF_MS); danach meldet der Anmeldedienst erneut an, meist ohne Rückfrage.
 */

export const ABLAUF_COOKIE = "__Host-haben-firmenportal-ablauf";
export const SITZUNG_COOKIE = "__Host-haben-firmenportal";
/** Das ID-Token als id_token_hint für die Abmeldung beim Anmeldedienst; getrennt, damit die Sitzung klein bleibt */
export const ABMELDE_COOKIE = "__Host-haben-firmenportal-abmelden";
export const ABLAUF_MS = 10 * 60_000;
export const SITZUNG_MS = 15 * 60_000;

interface Sitzung {
  sub: string;
  /** E-Mail oder Name aus dem Profil, nur für „Angemeldet als“ */
  anzeige: string;
  /** Welche Firmen der Liste die Person sieht (auswahlAus) */
  auswahl: string;
  /** Fingerabdruck der Liste: Ändert sie sich, gelten die Stellen in `auswahl` nicht mehr */
  liste: string;
}

/** `liste`: aus Haben gekommen („Zum Firmenportal“), dann auch mit einer Firma die Liste statt der Weiterleitung */
type Inhalt = { typ: "ablauf"; ablauf: Ablauf; liste?: boolean } | { typ: "sitzung"; sitzung: Sitzung } | { typ: "abmeldung"; idToken: string };

const signatur = (secret: string, wert: string) => createHmac("sha256", secret).update(wert).digest("base64url");

/** Signierter Wert mit Ablaufzeit: base64url(JSON).signatur */
export function signieren(secret: string, inhalt: Inhalt, bis: number): string {
  const wert = Buffer.from(JSON.stringify({ ...inhalt, bis })).toString("base64url");
  return `${wert}.${signatur(secret, wert)}`;
}

/** Der Inhalt, wenn Signatur, Typ und Ablaufzeit stimmen, sonst null */
export function pruefen<T extends Inhalt["typ"]>(secret: string, cookie: string | undefined, typ: T, jetzt: number): Extract<Inhalt, { typ: T }> | null {
  if (!cookie) return null;
  const [wert, sig, ...rest] = cookie.split(".");
  if (!wert || !sig || rest.length > 0) return null;
  const erwartet = Buffer.from(signatur(secret, wert));
  const erhalten = Buffer.from(sig);
  if (erwartet.length !== erhalten.length || !timingSafeEqual(erwartet, erhalten)) return null;
  try {
    const inhalt = JSON.parse(Buffer.from(wert, "base64url").toString("utf8")) as Inhalt & { bis: unknown };
    if (inhalt.typ !== typ || typeof inhalt.bis !== "number" || inhalt.bis <= jetzt) return null;
    return inhalt as unknown as Extract<Inhalt, { typ: T }>;
  } catch {
    return null;
  }
}

/**
 * Ein Bit je Firma der Liste, in ihrer Reihenfolge: Browser verwerfen ein Cookie, wenn Name und Wert zusammen länger als
 * 4096 Byte sind (draft-ietf-httpbis-rfc6265bis, 5.6). Adressen oder Stellen als Zahlen passten bei vielen Firmen nicht hinein, und die Anmeldung liefe im Kreis (#1284)
 */
export function auswahlAus(sichtbar: readonly boolean[]): string {
  const bits = Buffer.alloc(Math.ceil(sichtbar.length / 8));
  for (const [i, ja] of sichtbar.entries()) if (ja) bits[i >> 3]! |= 1 << (i & 7);
  return bits.toString("base64url");
}

/** Die Firmen aus `auswahl`, in der Reihenfolge der Liste */
export function ausgewaehlt(auswahl: string, firmen: readonly PortalFirma[]): PortalFirma[] {
  const bits = Buffer.from(auswahl, "base64url");
  return firmen.filter((_, i) => (bits[i >> 3] ?? 0) & (1 << (i & 7)));
}

/** Fingerabdruck der Liste: Name, Adresse und Gruppe jeder Firma in ihrer Reihenfolge */
export const listenAbdruck = (firmen: readonly PortalFirma[]) =>
  createHash("sha256")
    .update(JSON.stringify(firmen.map((f) => [f.name, f.url, f.gruppe])))
    .digest("base64url")
    .slice(0, 16);

export function cookieLesen(request: Request, name: string): string | undefined {
  for (const teil of (request.headers.get("cookie") ?? "").split(";")) {
    const [schluessel, ...wert] = teil.trim().split("=");
    if (schluessel === name) return wert.join("=");
  }
  return undefined;
}

/**
 * __Host-: nur über HTTPS, nur für genau diesen Host, Pfad /. Chromium speichert Secure-Cookies auch auf
 * http://localhost, Safari und WebKit nicht; lokal mit Safari braucht das Firmenportal deshalb TLS davor.
 */
export function cookieSetzen(name: string, wert: string, maxAgeMs: number): string {
  return `${name}=${wert}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
}

export const cookieLoeschen = (name: string) => `${name}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;
