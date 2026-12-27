import { SATZ_VORGABE, gruppierteIban, inCents } from "@haben/core";
import { z } from "zod";
import { texts } from "./i18n.ts";

const centValue = inCents(z.number().int()).parse;

type BelegtextPlatzhalterDefinition = {
  label: string;
  parser: "datum" | "betrag" | "prozent" | "iban" | "zahlungsart" | "text";
  dummy: string | number;
};

/** Parser und Rohwert für die Vorschau; dieselben Parser formatierten auch die Werte des fertigen Belegs. */
export const BELEGTEXT_PLATZHALTER: Record<string, BelegtextPlatzhalterDefinition> = {
  kundennummer: { label: "Kundennummer", parser: "text", dummy: "K-0001" },
  faellig: { label: "Fälligkeit", parser: "datum", dummy: "2027-01-04" },
  gueltig: { label: "Gültig bis", parser: "datum", dummy: "2027-01-04" },
  bezahlt_am: { label: "Zahlungsdatum", parser: "datum", dummy: "2027-01-04" },
  bezahlt_ueber: { label: "Zahlungsart", parser: "zahlungsart", dummy: "Karte" },
  betrag: { label: "Gesamtbetrag", parser: "betrag", dummy: 123456 },
  einzugsdatum: { label: "Einzugsdatum", parser: "datum", dummy: "2027-01-04" },
  iban: { label: "IBAN", parser: "iban", dummy: "DE89370400440532013000" },
  mandatsreferenz: { label: "Mandatsreferenz", parser: "text", dummy: "M-2026-001" },
  glaeubiger_id: { label: "Gläubiger-ID", parser: "text", dummy: "DE98ZZZ09999999999" },
  skonto_prozent: { label: "Skonto in Prozent", parser: "prozent", dummy: 200 },
  skonto_faellig: { label: "Skonto fällig bis", parser: "datum", dummy: "2027-01-04" },
  skonto_betrag: { label: "Skontobetrag", parser: "betrag", dummy: 2469 },
  zu_zahlen: { label: "Zu zahlender Betrag", parser: "betrag", dummy: 121031 },
};

/** Formatiert einen Platzhalter wie in `server/modules/rechnungen/beleg-platzhalter.ts`. */
export function parseBelegtextPlatzhalter(name: string, value: string | number, sprache: BelegtextSprache, waehrung = "EUR"): string {
  const definition = BELEGTEXT_PLATZHALTER[name];
  if (!definition) return String(value);
  const t = texts(sprache, waehrung);
  switch (definition.parser) {
    case "datum":
      return t.date(String(value));
    case "betrag":
      return t.money(centValue(Number(value)));
    case "prozent":
      return t.percent(Number(value));
    case "iban":
      return gruppierteIban(String(value));
    case "zahlungsart":
      return sprache === "de"
        ? String(value).toLowerCase() === "bar"
          ? " bar bezahlt"
          : ` über ${value} bezahlt`
        : String(value).toLowerCase() === "bar"
          ? "paid in cash"
          : `paid via ${value}`;
    case "text":
      return String(value);
  }
}

/** Setzt Platzhalter ein; unbekannte Namen bleiben wie auf dem Beleg sichtbar stehen. */
export function fillBelegtextTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}

/** Vorschautext mit denselben Ersetzungs- und Formatierungsfunktionen wie beim Festschreiben des Belegs. */
export function belegtextBeispiel(template: string, sprache: BelegtextSprache): string {
  const values = Object.fromEntries(
    [...template.matchAll(/\{(\w+)\}/g)].flatMap(([, name]) => {
      const definition = BELEGTEXT_PLATZHALTER[name!];
      return definition ? [[name!, parseBelegtextPlatzhalter(name!, definition.dummy, sprache)]] : [];
    }),
  );
  return fillBelegtextTemplate(template, values);
}

export const BELEGTEXT_VORLAGEN = [
  {
    slug: "rechnung.zahlung.ueberweisung",
    label: "Zahlung per Überweisung",
    platzhalter: ["faellig"],
    optionalePlatzhalter: ["kundennummer"],
    standard: {
      de: SATZ_VORGABE.rechnung,
      en: "Please transfer the amount by {faellig}, quoting the invoice number.",
    },
  },
  {
    slug: "rechnung.zahlung.bereits_bezahlt",
    label: "Bereits bezahlte Rechnung",
    platzhalter: ["bezahlt_am", "bezahlt_ueber"],
    standard: {
      de: "Der Betrag wurde am {bezahlt_am}{bezahlt_ueber}.",
      en: "The amount was {bezahlt_ueber} on {bezahlt_am}.",
    },
  },
  {
    slug: "rechnung.zahlung.lastschrift",
    label: "SEPA-Lastschrift",
    platzhalter: ["betrag", "einzugsdatum", "iban", "mandatsreferenz", "glaeubiger_id"],
    standard: {
      de: "Den Betrag von {betrag} ziehen wir am {einzugsdatum} per SEPA-Lastschrift von Ihrem Konto {iban} ein (Mandatsreferenz {mandatsreferenz}, Gläubiger-ID {glaeubiger_id}). Bitte sorgen Sie für Deckung; überweisen Sie den Betrag nicht.",
      en: "The amount of {betrag} will be collected by SEPA direct debit on {einzugsdatum} from your account {iban} (mandate reference {mandatsreferenz}, creditor identifier {glaeubiger_id}). Please ensure sufficient funds; do not transfer the amount.",
    },
  },
  {
    slug: "rechnung.storno",
    label: "Stornorechnung",
    platzhalter: [],
    standard: {
      de: "Die ursprüngliche Rechnung wird storniert.",
      en: "The original invoice is cancelled.",
    },
  },
  {
    slug: "rechnung.korrektur",
    label: "Rechnungskorrektur",
    platzhalter: [],
    standard: {
      de: "Die ursprüngliche Rechnung wird um den ausgewiesenen Betrag korrigiert.",
      en: "The original invoice is adjusted by the amount shown.",
    },
  },
  {
    slug: "rechnung.zahlung.keine",
    label: "Keine Zahlung erforderlich",
    platzhalter: [],
    standard: { de: "Es ist keine Zahlung erforderlich.", en: "No payment is required." },
  },
  {
    slug: "rechnung.zahlung.skonto",
    label: "Skonto",
    platzhalter: ["skonto_prozent", "skonto_faellig", "skonto_betrag", "zu_zahlen"],
    standard: {
      de: "Bei Zahlung bis zum {skonto_faellig} gewähren wir {skonto_prozent} Skonto ({skonto_betrag}); Sie überweisen dann {zu_zahlen}.",
      en: "If paid by {skonto_faellig}, you may deduct a {skonto_prozent} cash discount ({skonto_betrag}) and transfer {zu_zahlen}.",
    },
  },
  {
    slug: "angebot.schlusssatz",
    label: "Schlusssatz des Angebots",
    platzhalter: ["gueltig"],
    standard: {
      de: SATZ_VORGABE.angebot,
      en: "This quote is valid until {gueltig}. We look forward to your order.",
    },
  },
] as const;

export type BelegtextSlug = (typeof BELEGTEXT_VORLAGEN)[number]["slug"];
export type BelegtextSprache = "de" | "en";

export function belegtextProblem(text: string, slug: BelegtextSlug): string | null {
  const vorlage = BELEGTEXT_VORLAGEN.find((eintrag) => eintrag.slug === slug)!;
  const benutzt = [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name!);
  const optional = "optionalePlatzhalter" in vorlage ? vorlage.optionalePlatzhalter : [];
  const erlaubt = [...vorlage.platzhalter, ...optional];
  const unbekannt = benutzt.find((name) => !erlaubt.some((platzhalter) => platzhalter === name));
  if (unbekannt) return `Unbekannter Platzhalter: {${unbekannt}}`;
  const fehlt = vorlage.platzhalter.find((platzhalter) => !benutzt.includes(platzhalter));
  if (fehlt) return `Platzhalter {${fehlt}} fehlt im Text.`;
  if (/[{}]/.test(text.replace(/\{\w+\}/g, ""))) return "Ungültiger Platzhalter.";
  return null;
}
