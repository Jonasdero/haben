import type { Cents } from "./money.ts";
import { ACCOUNTS, REVERSE_CHARGE_IN, type Kontenrahmen, type Versteuerung } from "./posting.ts";
import { isLegacyLineOnNewInputTaxAccount } from "./legacy-input-tax-lines.ts";
import { DATEV_13B_OHNE_SATZ, istUstVerrechnung } from "./ust-verrechnung.ts";

/*
 * Kennzahlen der Umsatzsteuer-Voranmeldung aus Konto und Steuerschlüssel der Journalzeilen (#542): die Quelle der
 * Voranmeldung (vat-journal.ts, docs/adr/journal-als-quelle.md). Die Felder heißen wie in VatFigures. Was das Journal nicht
 * trägt, etwa die Privatnutzung von Fahrzeugen im Monat der Nutzung, ergänzt die Voranmeldung aus Anlagenverzeichnis und
 * Nebenbüchern (vat-figures.ts); ältere Buchungen ohne Bemessungsgrundlage rechnet sie wie heute nach (beleg-alte-version.ts,
 * zahlung-alte-version.ts).
 */

export const JOURNAL_KENNZAHLEN = [
  "kz81",
  "tax81",
  "kz86",
  "tax86",
  "kz21",
  /** Steuerpflichtige Umsätze, für die der Leistungsempfänger die Steuer nach § 13b Abs. 5 UStG schuldet (Zeile 34) */
  "kz60",
  "kz45",
  "kz48",
  "kz66",
  "kz46",
  "kz47",
  "kz84",
  "kz85",
  "kz67",
  "kz41",
  "kz43",
  "kz89",
  "tax89",
  "kz93",
  "tax93",
  "kz61",
  "kz62",
  /**
   * Minderung der Bemessungsgrundlage, weil das Entgelt uneinbringlich ist (§ 17 Abs. 2 Nr. 1 Satz 1 UStG), zusätzlich zur
   * Minderung von Kz 81 bzw. 86: der Forderungsausfall auf steuerpflichtige Umsätze (Anleitung zur UStVA 2026, Kz 50)
   */
  "kz50",
  /** Regulär besteuerte Umsätze zu 0 %: gebucht, aber in keiner Kennzahl gemeldet */
  "steuerfrei",
] as const;

export type JournalKennzahl = (typeof JOURNAL_KENNZAHLEN)[number];

export type JournalKennzahlen = Record<JournalKennzahl, Cents>;

export interface JournalZeile {
  account: string;
  debit: Cents;
  credit: Cents;
  taxCode: string | null;
  /** Bemessungsgrundlage, wenn sie nicht der Betrag der Zeile ist (Ist-Versteuerung an der Zahlung), mit Vorzeichen: positiv erhöht die Kennzahl */
  basis?: Cents | null;
}

/** Welche Seite eine Kennzahl erhöht: Umsätze und geschuldete Steuer im Haben, Vorsteuer und Bezüge im Soll */
type Seite = "haben" | "soll";

interface Ziel {
  feld: JournalKennzahl;
  seite: Seite;
}

/** Steuerschlüssel der Bemessungsgrundlage (Erlös- bzw. Aufwandszeile) → Kennzahl */
const BEMESSUNG: Record<string, Ziel> = {
  USt19: { feld: "kz81", seite: "haben" },
  USt7: { feld: "kz86", seite: "haben" },
  RC: { feld: "kz21", seite: "haben" },
  RC13bBau: { feld: "kz60", seite: "haben" },
  Drittland: { feld: "kz45", seite: "haben" },
  NichtSteuerbar: { feld: "kz45", seite: "haben" },
  Steuerfrei: { feld: "kz48", seite: "haben" },
  IGL: { feld: "kz41", seite: "haben" },
  Ausfuhr: { feld: "kz43", seite: "haben" },
  SteuerfreiVSt: { feld: "kz43", seite: "haben" },
  frei: { feld: "steuerfrei", seite: "haben" },
  RC13bEU: { feld: "kz46", seite: "soll" },
  RC13bDrittland: { feld: "kz84", seite: "soll" },
  RC13bInland: { feld: "kz84", seite: "soll" },
  IGE19: { feld: "kz89", seite: "soll" },
  IGE7: { feld: "kz93", seite: "soll" },
  EUSt: { feld: "kz62", seite: "soll" },
};

/** Steuerkonto → Kennzahl der Steuer und, wenn die Zeile eine Bemessungsgrundlage trägt, deren Kennzahl */
function steuerkonto(
  kontenrahmen: Kontenrahmen,
  zeile: JournalZeile,
): { steuer: JournalKennzahl; seite: Seite; bemessung?: JournalKennzahl } | null | undefined {
  const a = ACCOUNTS[kontenrahmen];
  switch (zeile.account) {
    case a.ust[1900]:
      return { steuer: "tax81", seite: "haben", bemessung: "kz81" };
    case a.ust[700]:
      return { steuer: "tax86", seite: "haben", bemessung: "kz86" };
    case a.ustNichtFaellig[1900]:
    case a.ustNichtFaellig[700]:
      return null;
    case a.vorsteuer[1900]:
    case a.vorsteuer[700]:
      return { steuer: "kz66", seite: "soll" };
    case a.vorsteuer[1600]:
    case a.vorsteuer[500]:
    case a.vorsteuer.custom:
      // Eine Umbuchung von vor #696 ohne den Schlüssel des Kontos bleibt, was sie war: kein Steuerkonto
      return isLegacyLineOnNewInputTaxAccount(kontenrahmen, zeile) ? undefined : { steuer: "kz66", seite: "soll" };
    // Zwischenkonto einer Gutschrift, die bereits Bezahltes erstattet: keine Kennzahl, auch wenn die Zeile einen
    // Steuerschlüssel trägt. Kz 66 mindert erst die Umbuchung beim Ausgleich (#786).
    case a.vorsteuerNochNichtAbziehbar:
      return null;
    // Umsatzsteuer nach § 13b, die erst mit Ablauf des Monats der Leistung bzw. der Zahlung entsteht (#2181): keine
    // Kennzahl, Kz 46/47 zählt erst die Umbuchung auf ustRc
    case a.ustRcNochNichtEntstanden:
      return null;
    case a.vorsteuerRc:
    case DATEV_13B_OHNE_SATZ[kontenrahmen].vorsteuer:
      return { steuer: "kz67", seite: "soll" };
    case a.vorsteuerIge[1900]:
    case a.vorsteuerIge[700]:
      return { steuer: "kz61", seite: "soll" };
    // Die Umbuchung der geparkten Steuer (#2181) trägt die Bemessungsgrundlage an dieser Zeile; Belegbuchungen tragen sie
    // an der Aufwandszeile, nie hier
    case a.ustRc:
    case DATEV_13B_OHNE_SATZ[kontenrahmen].ust:
      // Kennzahlen des Falls aus REVERSE_CHARGE_IN: 46/47 (EU) oder 84/85 (Drittland, Bauleistung im Inland)
      return Object.values(REVERSE_CHARGE_IN).find((f) => f.code === zeile.taxCode)?.taxKz === "85"
        ? { steuer: "kz85", seite: "haben", bemessung: "kz84" }
        : { steuer: "kz47", seite: "haben", bemessung: "kz46" };
    case a.ustIge[1900]:
      return { steuer: "tax89", seite: "haben" };
    case a.ustIge[700]:
      return { steuer: "tax93", seite: "haben" };
  }
  return undefined;
}

/**
 * Die Kennzahlen einer Journalzeile, leer, wenn die Zeile in keine Kennzahl gehört (Forderungen, Bank, Aufwand mit
 * Vorsteuer, Kleinunternehmer, „Umsatzsteuer nicht fällig“, die erst mit der Umbuchung bei Zahlung zählt). Steuerkonten
 * gehen vor dem Steuerschlüssel: Die Steuer zählt nach dem Konto, auf dem sie steht. Trägt die Zeile eine
 * Bemessungsgrundlage (`basis`), zählt diese statt des Betrags, an der Umsatzsteuer zusätzlich zur Steuer.
 */
export function kennzahlenDerZeile(kontenrahmen: Kontenrahmen, zeile: JournalZeile): { feld: JournalKennzahl; betrag: Cents }[] {
  const betrag = (seite: Seite) => (seite === "haben" ? zeile.credit - zeile.debit : zeile.debit - zeile.credit);
  const konto = steuerkonto(kontenrahmen, zeile);
  if (konto === null) return [];
  if (konto) {
    const treffer = [{ feld: konto.steuer, betrag: betrag(konto.seite) }];
    if (konto.bemessung && zeile.basis != null) treffer.push({ feld: konto.bemessung, betrag: zeile.basis });
    return treffer;
  }
  const bemessung = zeile.taxCode === null ? undefined : BEMESSUNG[zeile.taxCode];
  if (!bemessung) return [];
  const treffer = [{ feld: bemessung.feld, betrag: zeile.basis ?? betrag(bemessung.seite) }];
  // Forderungsausfall auf einen steuerpflichtigen Umsatz (Kz 81, 86): zusätzlich Kz 50, mit umgekehrtem Vorzeichen
  if (zeile.account === ACCOUNTS[kontenrahmen].forderungsverluste && (bemessung.feld === "kz81" || bemessung.feld === "kz86"))
    treffer.push({ feld: "kz50", betrag: -treffer[0]!.betrag });
  return treffer;
}

export function leereJournalKennzahlen(): JournalKennzahlen {
  return Object.fromEntries(JOURNAL_KENNZAHLEN.map((feld) => [feld, 0])) as JournalKennzahlen;
}

/**
 * Bemessungsgrundlagen, die das Journal bei Ist-Versteuerung erst mit der Zahlung bucht: steuerpflichtige und steuerfreie
 * inländische Umsätze (Kz 81, 86, 43, 48, 0 %), dazu Kz 50: Ein ausgefallener Rest war bei Ist nie gemeldet. Reverse
 * Charge (auch § 13b im Inland, Kz 60), innergemeinschaftliche Lieferung und Drittland zählen auch bei Ist mit der Rechnung (DATEV-Dok. 1080673;
 * AUCH_BEI_IST_NACH_RECHNUNG in umsatz-quellen-kontext.ts). Kz 43 und 48 meldet die Voranmeldung trotzdem im Zeitraum der Leistung
 * (IST_NACH_LEISTUNG).
 */
export const IST_NACH_ZAHLUNG: ReadonlySet<JournalKennzahl> = new Set(["kz81", "kz86", "kz43", "kz48", "kz50", "steuerfrei"]);

/**
 * Steuerfreie Umsätze, die die Voranmeldung auch bei Ist-Versteuerung im Zeitraum der Leistung meldet, nicht mit der
 * Zahlung (#1312). Anleitung zur UStVA 2026 unter Kz 43 und Kz 48: „Anzahlungen zu steuerfreien Umsätzen tragen Sie bitte
 * nicht ein. Den Gesamtbetrag (Anzahlungen und Restzahlung) geben Sie bitte im Voranmeldungszeitraum der
 * Leistungsausführung an.“ (https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ustva_2026)
 */
export const IST_NACH_LEISTUNG = ["kz43", "kz48"] as const satisfies readonly JournalKennzahl[];

/**
 * Der Teil von Kz 43 und 48, den Zahlungen tragen: je Kennzahl die Bemessungsgrundlage der Zeilen mit `basis` (Zahlung
 * und Bareinnahme auf eine Rechnung, deren Aufhebung, Kursdifferenz, Steuerplan einer Anzahlung). Bei Ist rechnet die
 * Voranmeldung ihn heraus und nimmt die Rechnungen nach dem Leistungstag.
 */
export function bemessungAnZahlungen(
  kontenrahmen: Kontenrahmen,
  buchungen: readonly (readonly JournalZeile[])[],
): Record<(typeof IST_NACH_LEISTUNG)[number], Cents> {
  const summe = { kz43: 0, kz48: 0 };
  for (const zeile of buchungen.flat()) {
    if (zeile.basis == null) continue;
    for (const { feld, betrag } of kennzahlenDerZeile(kontenrahmen, zeile)) if (feld === "kz43" || feld === "kz48") summe[feld] += betrag;
  }
  return summe;
}

/**
 * Summe der Kennzahlen über die Buchungen eines Zeitraums, je Buchung ihre Zeilen. Bei Ist-Versteuerung zählt wie bei
 * DATEV ein Verkauf auf Ziel (Buchung mit dem Forderungskonto, also Rechnung, Storno, Skonto, Forderungsausfall) mit
 * seiner Bemessungsgrundlage noch nicht; erst die Zahlung meldet sie mit der Bemessungsgrundlage an ihren Zeilen (`basis`,
 * seit #542 Schritt 4; ältere Zahlungen tragen sie nicht). Verkäufe direkt über Bank oder Kasse zählen sofort. Eine
 * Umbuchung der Steuersalden auf die Verrechnungskonten, etwa auf „Umsatzsteuer laufendes Jahr“ im Abschluss, meldet nichts
 * (istUstVerrechnung, #2647).
 */
export function kennzahlenAusJournal(
  kontenrahmen: Kontenrahmen,
  versteuerung: Versteuerung,
  buchungen: readonly (readonly JournalZeile[])[],
): JournalKennzahlen {
  const forderungen = ACCOUNTS[kontenrahmen].forderungen;
  const summe = leereJournalKennzahlen();
  for (const zeilen of buchungen) {
    if (istUstVerrechnung(kontenrahmen, zeilen)) continue;
    const aufZiel = versteuerung === "ist" && zeilen.some((z) => z.account === forderungen);
    for (const zeile of zeilen) {
      // Eine ausdrückliche Bemessungsgrundlage (an der Zahlung) zählt immer
      for (const { feld, betrag } of kennzahlenDerZeile(kontenrahmen, zeile))
        if (zeile.basis != null || !(aufZiel && IST_NACH_ZAHLUNG.has(feld))) summe[feld] += betrag;
    }
  }
  return summe;
}
