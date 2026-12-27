import type { Logo } from "@haben/dokumente";
import { createHash } from "node:crypto";
import { db } from "../../db/index.ts";
import { loadLogo, type MarkenVersand } from "../stammdaten/index.ts";
import { escapeHtml, textToHtml } from "./html.ts";
import type { MailBild, MailSettingsRow } from "./transport.ts";

/*
 * Signatur unter Mails an Kunden und unter der Test-Mail (#4021): reiner Text aus den Einstellungen oder dem Markenprofil,
 * auf Wunsch mit dem Logo der Beleggestaltung darüber. Bei GmbH, UG und e.K. stehen die Pflichtangaben immer darunter.
 */

export interface Signatur {
  /** leer: keine eigene */
  text: string;
  /** `alt` steht da, solange das Mailprogramm keine Bilder zeigt */
  logo: (Logo & { alt: string }) | null;
}

/** Breite des Logos in Pixeln, die Höhe folgt */
const LOGO_BREITE = 160;

/**
 * Signatur für Mails einer Marke; was am Profil leer ist, kommt aus den Einstellungen. Das Logo ist immer das des Profils:
 * Fehlt es dort, geht die Mail ohne Bild hinaus statt mit dem einer anderen Marke. Ein gelöschtes Profil ersetzt wie bei Absender
 * und Vorlagen das Standardprofil (markenprofil-zeile.ts).
 */
export async function ladeSignatur(
  settings: Pick<MailSettingsRow, "signature" | "signatureLogo"> | null,
  marke: Pick<MarkenVersand, "id" | "brand" | "mailSignature"> | null,
  firma: string,
): Promise<Signatur> {
  const logo = settings?.signatureLogo ? await loadLogo(db, marke?.id) : undefined;
  return { text: marke?.mailSignature || settings?.signature || "", logo: logo ? { ...logo, alt: marke?.brand || firma } : null };
}

/** Was im Textteil unter der Mail steht: nach dem Trennzeichen „-- “ (RFC 3676, 4.3) die Signatur, dann die Pflichtangaben */
export function signaturText({ text }: Pick<Signatur, "text">, pflichtangaben = ""): string {
  const teile = [text, pflichtangaben].filter(Boolean);
  return teile.length > 0 ? `-- \n${teile.join("\n\n")}` : "";
}

function eingebettet({ data, format }: Logo): MailBild {
  return {
    // Aus dem Inhalt: Dasselbe Logo behält seine Kennung, ein anderes bekommt eine neue
    cid: `logo-${createHash("sha256").update(data).digest("hex").slice(0, 16)}@haben`,
    filename: `logo.${format}`,
    content: Buffer.from(data),
    contentType: format === "png" ? "image/png" : "image/jpeg",
  };
}

/** Der weiße Grund hält dunkle Logos im Dunkelmodus lesbar; `width` als Attribut, weil Outlook die Breite im Stil übergeht */
const logoHtml = (cid: string, alt: string) =>
  `<p><img src="cid:${cid}" alt="${escapeHtml(alt)}" width="${LOGO_BREITE}" style="display:block;width:${LOGO_BREITE}px;height:auto;background:#ffffff"></p>`;

/**
 * Text- und HTML-Teil einer Mail mit Signatur und Pflichtangaben. Das Logo steht nur im HTML-Teil, als Bild in `bilder`. Ohne
 * eigene Signatur ist der HTML-Teil der Textteil in Absätzen.
 */
export function mitSignatur(body: string, signatur: Signatur, pflichtangaben = ""): { text: string; html: string; bilder?: MailBild[] } {
  const text = [body, signaturText(signatur, pflichtangaben)].filter(Boolean).join("\n\n");
  if (!signatur.text && !signatur.logo) return { text, html: textToHtml(text) };
  const bild = signatur.logo && eingebettet(signatur.logo);
  const html = [
    textToHtml(body),
    ...(bild ? [logoHtml(bild.cid, signatur.logo!.alt)] : []),
    ...[signatur.text, pflichtangaben].filter(Boolean).map(textToHtml),
  ].join("\n");
  return { text, html, ...(bild ? { bilder: [bild] } : {}) };
}
