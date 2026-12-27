import type { Cents } from "./money.ts";
import { ACCOUNTS, REVERSE_CHARGE_IN, type Kontenrahmen, type Versteuerung } from "./posting.ts";
import { isLegacyLineOnNewInputTaxAccount } from "./legacy-input-tax-lines.ts";
import { istForderungskonto } from "./personenkonten.ts";
import { nachKost1, type Kost1Betrag } from "./steuer-kost1.ts";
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
  /** Umsätze zum Steuersatz von 0 % nach § 12 Abs. 3 UStG (Photovoltaik, Zeile 15, #3407) */
  "kz87",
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
   * Minderung von Kz 81, 86 bzw. 87: der Forderungsausfall auf steuerpflichtige Umsätze (Anleitung zur UStVA 2026, Kz 50)
   */
  "kz50",
  /**
   * Umsätze zu 0 % mit dem Schlüssel „frei“: gebucht, aber in keiner Kennzahl gemeldet (freie Buchung, Rechnungen von vor
   * #3407 und aus der Vorgänger-Buchhaltung)
   */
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
  /** KOST1 der Zeile (#484): Die Auswertung je Betrieb gruppiert danach, die Kennzahlen insgesamt ändert sie nicht */
  kost1?: string | null;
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
  USt0: { feld: "kz87", seite: "haben" },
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
  // Forderungsausfall auf einen steuerpflichtigen Umsatz (Kz 81, 86, 87; Vordruck 2026 Zeile 51: „in den Zeilen 13 bis 18
  // enthalten“): zusätzlich Kz 50, mit umgekehrtem Vorzeichen
  if (zeile.account === ACCOUNTS[kontenrahmen].forderungsverluste && STEUERPFLICHTIG.has(bemessung.feld))
    treffer.push({ feld: "kz50", betrag: -treffer[0]!.betrag });
  return treffer;
}

/**
 * Teilt die Zeilen einer Buchung, die ihre Bemessungsgrundlage über den Steuerschlüssel tragen (kein Steuerkonto, etwa
 * Erlösschmälerung bei Skonto, Forderungsverluste) und keine KOST1 haben, auf die KOST1 der Steuerzeilen desselben
 * Steuerschlüssels (#484, Stufe 2a): im Verhältnis der Beträge dieser Steuerzeilen mit Vorzeichen (eine gegenläufige Position bekommt eine Bemessung
 * mit dem Vorzeichen ihrer Steuer), ein Steueranteil ohne KOST1 zählt als
 * Gruppe `null` mit. Das gilt nur, wenn keine Bemessungszeile desselben Schlüssels eine KOST1 trägt (Skonto, Ausfall und
 * deren Aufhebung). Soll, Haben und `basis` werden je Teil gerundet geteilt (nachKost1) und ergeben genau die Zeile.
 * Ohne Steuerzeile desselben Schlüssels (steuerfrei, 0 %) nimmt die Zeile `erloese`, die Erlöse der ausgebuchten Rechnung je
 * KOST1 (leer, wenn die Rechnung keine KOST1 trägt). Nur eine Ausbuchung (istAusbuchung) bekommt sie: Rechnung und Zahlung
 * tragen ihre KOST1 selbst. Zeilen mit eigener KOST1 oder bei der Gewichtssumme 0 bleiben, wie sie sind. Die Kennzahlen
 * insgesamt ändert das nicht; es entscheidet nur, in welche Gruppe die Bemessungsgrundlage fällt.
 */
export function bemessungNachSteuerteilen(kontenrahmen: Kontenrahmen, zeilen: readonly JournalZeile[], erloese: readonly Kost1Betrag[] = []): JournalZeile[] {
  return zeilen.flatMap((zeile) => {
    if (zeile.kost1 || zeile.taxCode === null || !BEMESSUNG[zeile.taxCode] || steuerkonto(kontenrahmen, zeile) !== undefined) return [zeile];
    // Trägt eine Bemessungszeile desselben Schlüssels eine KOST1, hat jede ihre eigene Steuerzeile: nichts zu teilen
    if (zeilen.some((b) => b.kost1 && b.taxCode === zeile.taxCode && steuerkonto(kontenrahmen, b) === undefined)) return [zeile];
    const gewichte = new Map<string | null, number>();
    for (const s of zeilen)
      if (s !== zeile && s.taxCode === zeile.taxCode && steuerkonto(kontenrahmen, s) !== undefined)
        gewichte.set(s.kost1 ?? null, (gewichte.get(s.kost1 ?? null) ?? 0) + s.debit - s.credit);
    if (gewichte.size === 0) for (const e of erloese) gewichte.set(e.kost1, (gewichte.get(e.kost1) ?? 0) + e.betrag);
    const teile = [...gewichte].map(([kost1, betrag]) => ({ kost1, betrag }));
    if (teile.reduce((a, g) => a + g.betrag, 0) === 0) return [zeile];
    const teilen = (betrag: Cents) => new Map(nachKost1(betrag, teile).map((t) => [t.kost1, t.betrag]));
    const soll = teilen(zeile.debit);
    const haben = teilen(zeile.credit);
    const basis = zeile.basis == null ? null : teilen(zeile.basis);
    return teile
      .map(({ kost1 }) => ({
        ...zeile,
        debit: soll.get(kost1) ?? 0,
        credit: haben.get(kost1) ?? 0,
        basis: basis ? (basis.get(kost1) ?? 0) : zeile.basis,
        kost1,
      }))
      .filter((t) => t.debit !== 0 || t.credit !== 0 || (t.basis ?? 0) !== 0);
  });
}

const STEUERPFLICHTIG: ReadonlySet<JournalKennzahl> = new Set(["kz81", "kz86", "kz87"]);

export function leereJournalKennzahlen(): JournalKennzahlen {
  return Object.fromEntries(JOURNAL_KENNZAHLEN.map((feld) => [feld, 0])) as JournalKennzahlen;
}

/**
 * Bemessungsgrundlagen, die das Journal bei Ist-Versteuerung erst mit der Zahlung bucht: steuerpflichtige und steuerfreie
 * inländische Umsätze (Kz 81, 86, 87, 43, 48, 0 % ohne Kennzahl), dazu Kz 50: Ein ausgefallener Rest war bei Ist nie gemeldet. Reverse
 * Charge (auch § 13b im Inland, Kz 60), innergemeinschaftliche Lieferung und Drittland zählen auch bei Ist mit der Rechnung (DATEV-Dok. 1080673;
 * AUCH_BEI_IST_NACH_RECHNUNG in umsatz-quellen-kontext.ts). Kz 43 und 48 meldet die Voranmeldung trotzdem im Zeitraum der Leistung
 * (IST_NACH_LEISTUNG).
 */
export const IST_NACH_ZAHLUNG: ReadonlySet<JournalKennzahl> = new Set(["kz81", "kz86", "kz87", "kz43", "kz48", "kz50", "steuerfrei"]);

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
 * Summe der Kennzahlen über die Buchungen eines Zeitraums, je Buchung ihre Zeilen, nach `gruppe` der Zeile getrennt (#484:
 * die KOST1 einer Zeile bestimmt ihren Betrieb). Bei Ist-Versteuerung zählt wie bei
 * DATEV ein Verkauf auf Ziel (Buchung mit dem Forderungskonto oder einem Debitor aus einem Belegimport, #2777, also
 * Rechnung, Storno, Skonto, Forderungsausfall) mit seiner Bemessungsgrundlage noch nicht; erst die Zahlung meldet sie mit
 * der Bemessungsgrundlage an ihren Zeilen (`basis`, seit #542 Schritt 4; ältere Zahlungen tragen sie nicht). Verkäufe
 * direkt über Bank oder Kasse zählen sofort. Eine Umbuchung der Steuersalden auf die Verrechnungskonten, etwa auf
 * „Umsatzsteuer laufendes Jahr“ im Abschluss, meldet nichts (istUstVerrechnung, #2647). Ob eine Buchung auf Ziel läuft oder
 * eine Verrechnung ist, gilt je Buchung, nie je Gruppe; so ist die Summe über alle Gruppen genau `kennzahlenAusJournal`.
 * Eine Gruppe erscheint nur, wenn eine ihrer Zeilen in eine Kennzahl zählt.
 */
export function kennzahlenAusJournalJeGruppe<K>(
  kontenrahmen: Kontenrahmen,
  versteuerung: Versteuerung,
  buchungen: readonly (readonly JournalZeile[])[],
  gruppe: (zeile: JournalZeile) => K,
): Map<K, JournalKennzahlen> {
  const summen = new Map<K, JournalKennzahlen>();
  for (const zeilen of buchungen) {
    if (istUstVerrechnung(kontenrahmen, zeilen)) continue;
    const aufZiel = versteuerung === "ist" && zeilen.some((z) => istForderungskonto(kontenrahmen, z.account));
    for (const zeile of zeilen) {
      // Eine ausdrückliche Bemessungsgrundlage (an der Zahlung) zählt immer
      for (const { feld, betrag } of kennzahlenDerZeile(kontenrahmen, zeile)) {
        if (zeile.basis == null && aufZiel && IST_NACH_ZAHLUNG.has(feld)) continue;
        const g = gruppe(zeile);
        const summe = summen.get(g) ?? leereJournalKennzahlen();
        summen.set(g, summe);
        summe[feld] += betrag;
      }
    }
  }
  return summen;
}

/** Summe der Kennzahlen über die Buchungen eines Zeitraums (kennzahlenAusJournalJeGruppe mit einer einzigen Gruppe) */
export function kennzahlenAusJournal(
  kontenrahmen: Kontenrahmen,
  versteuerung: Versteuerung,
  buchungen: readonly (readonly JournalZeile[])[],
): JournalKennzahlen {
  return kennzahlenAusJournalJeGruppe(kontenrahmen, versteuerung, buchungen, () => 0).get(0) ?? leereJournalKennzahlen();
}
