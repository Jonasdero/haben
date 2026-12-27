/*
 * Zahlungslink eines Zahlungsdienstes (#1912), etwa PayPal.me: eine Adresse mit Platzhaltern aus den Firmendaten, die Haben
 * als QR-Code neben den GiroCode druckt und in die Mail einsetzt. Haben ruft sie nie auf und löst keine Zahlung aus.
 */

import { z } from "zod";
import type { Cents } from "./money.ts";
import { type PlaceholderCatalog, placeholderNames, unknownPlaceholders } from "./placeholders.ts";

/** Platzhalter in der Adresse, für die Oberfläche (PlaceholderField) */
export const ZAHLUNGSLINK_PLATZHALTER = {
  betrag: { label: "Zahlbetrag", group: "Beleg", description: "mit Punkt, etwa 1234.50" },
  waehrung: { label: "Währung", group: "Beleg", description: "etwa EUR" },
  nummer: { label: "Rechnungsnummer", group: "Beleg" },
} as const satisfies PlaceholderCatalog;

/** Längste Vorlage und längste Beschriftung; der Code ist auf dem Blatt 24 mm breit und muss lesbar bleiben */
export const MAX_ZAHLUNGSLINK = 300;
export const MAX_ZAHLUNGSLINK_TEXT = 40;
/** Längste fertige Adresse; eine Nummer aus vielen kodierten Zeichen darf das Festschreiben nicht am QR-Code scheitern lassen */
const MAX_ADRESSE = 400;

/** Die Einstellung aus den Firmendaten; ohne eigene Beschriftung und auf englischen Belegen gilt die aus i18n.ts */
export interface Zahlungslink {
  vorlage: string;
  text: string;
}

export interface ZahlungslinkWerte {
  betrag: Cents;
  nummer: string;
  waehrung: string;
}

const einsetzen = (vorlage: string, werte: Record<string, string>) => vorlage.replace(/\{(\w+)\}/g, (treffer, name: string) => werte[name] ?? treffer);

/** Pfadteile „.“ und „..“, auch als %2E: URL löste sie auf, und der Link zeigte auf einen anderen Pfad, etwa ohne den Händlernamen */
const hatPunktSegment = (adresse: string) =>
  adresse
    .split(/[?#]/, 1)[0]!
    .split("/")
    .some((teil) => /^(?:\.|%2e){1,2}$/i.test(teil));

/**
 * Was an der Vorlage nicht stimmt, null wenn sie passt oder leer ist. Nur https mit festem Host: Der Link steht auf Belegen
 * und in Mails an Kunden, ein Wert aus dem Beleg darf weder Schema noch Ziel ändern.
 */
export function zahlungslinkProblem(vorlage: string): string | null {
  if (vorlage === "") return null;
  if (vorlage.length > MAX_ZAHLUNGSLINK) return `Höchstens ${MAX_ZAHLUNGSLINK} Zeichen.`;
  if (!/^https:\/\/[^/?#\\]/i.test(vorlage)) return "Gib die vollständige Adresse mit https:// an.";
  const unbekannt = unknownPlaceholders(vorlage, Object.keys(ZAHLUNGSLINK_PLATZHALTER));
  if (unbekannt.length > 0) return `{${unbekannt[0]}} gibt es hier nicht. Möglich sind {betrag}, {waehrung} und {nummer}.`;
  if (/[\s\p{C}{}\\"<>^`|]/u.test(einsetzen(vorlage, { betrag: "", waehrung: "", nummer: "" }))) {
    return "Die Adresse enthält ein Leerzeichen oder ein Zeichen, das dort nicht erlaubt ist.";
  }
  const host = vorlage.slice("https://".length).split(/[/?#]/, 1)[0]!;
  if (host.includes("@")) return "Vor dem Namen der Website darf kein @ stehen.";
  if (placeholderNames(host).length > 0) return "Platzhalter gehören hinter den Namen der Website.";
  const probe = einsetzen(vorlage, { betrag: "1.00", waehrung: "EUR", nummer: "1" });
  return URL.canParse(probe) && !hatPunktSegment(probe) ? null : "Das ist keine gültige Adresse.";
}

/** Vorlage aus Formular oder Einstellungsdatei; leer = kein Zahlungslink */
export const zahlungslinkSchema = z
  .string()
  .trim()
  .superRefine((vorlage, ctx) => {
    const problem = zahlungslinkProblem(vorlage);
    if (problem) ctx.addIssue({ code: "custom", message: `Zahlungslink: ${problem}` });
  });

/**
 * Fertige Adresse für einen Beleg oder null, wenn es keine gibt: ohne Vorlage oder Zahlbetrag, mit ungültiger Vorlage oder
 * einer Nummer, die den Pfad änderte, und in Fremdwährung mit Betrag, aber ohne Währung im Link, denn der Dienst nähme den
 * Betrag dann in seiner eigenen.
 */
export function zahlungslinkAdresse(vorlage: string, { betrag, nummer, waehrung }: ZahlungslinkWerte): string | null {
  if (!vorlage || zahlungslinkProblem(vorlage) || !Number.isSafeInteger(betrag) || betrag < 1) return null;
  const namen = placeholderNames(vorlage);
  if (waehrung !== "EUR" && namen.includes("betrag") && !namen.includes("waehrung")) return null;
  const adresse = einsetzen(vorlage, {
    betrag: `${Math.floor(betrag / 100)}.${String(betrag % 100).padStart(2, "0")}`,
    waehrung: encodeURIComponent(waehrung),
    nummer: encodeURIComponent(nummer),
  });
  if (hatPunktSegment(adresse)) return null;
  const { href } = new URL(adresse);
  return href.length <= MAX_ADRESSE ? href : null;
}
