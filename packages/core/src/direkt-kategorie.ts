import { classifyTurnover, type Section4Provision } from "./gesamtumsatz.ts";
import { kontoImBuchungsjahr } from "./kontenaenderungen.ts";
import { taxIncluded, type BasisPoints, type Cents } from "./money.ts";
import { LAND_DE } from "./laenderpaket.ts";
import { outgoingTaxIssues } from "./outgoing-tax-policy.ts";
import {
  ACCOUNT_NAMES,
  ACCOUNTS,
  BELEGKATEGORIEN,
  EXPENSE_CATEGORIES,
  hatEigenschaft,
  kategorieMitKonto,
  kategorienMit,
  side,
  type ExpenseCategory,
  type Kontenrahmen,
  type PostingLine,
} from "./posting.ts";

/*
 * Direkt buchen mit Kategorie und Steuersatz (Roadmap Platz 1, #324): Ein Bankumsatz ohne Beleg geht auf eine Einnahme-
 * oder Ausgabekategorie, nicht frei auf ein Konto mit Steuerschlüssel („Bewusst nicht“ in docs/roadmap.md). EÜR,
 * Voranmeldung und E-Bilanz hängen an den Kategorien und ihren Konten.
 *
 * - Einnahme (Erlöse): Die Umsatzsteuer entsteht bei Soll mit der Leistung (§ 13 Abs. 1 Nr. 1 Buchst. a UStG).
 *   Rechnungspflicht an Privatkunden: § 14 Abs. 2 Satz 2 Nr. 3 UStG (steuerpflichtige Grundstücksleistungen). Haben bucht sie am Tag der Zahlung, bei
 *   Ist- wie bei Soll-Versteuerung: Ohne Rechnung kennt Haben keinen anderen Zeitpunkt, und eine vor der Leistung
 *   vereinnahmte Zahlung ist auch bei Soll im Monat der Zahlung zu versteuern (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4 UStG).
 *   Reverse Charge, innergemeinschaftliche Lieferungen und Ausfuhren bleiben im Rechnungsweg. Kleinunternehmer buchen ohne Steuer (§ 19 UStG).
 * - Für steuerfreie Umsätze nach § 4 Nr. 8–29 besteht die Rechnungspflicht nach § 14 Abs. 2 Satz 2 UStG nicht.
 *   https://www.gesetze-im-internet.de/ustg_1980/__14.html
 *   Bei der Direktbuchung nur inländische steuerfreie Umsätze ohne Vorsteuerabzug, dafür die Vorschrift ausdrücklich erfassen.
 * - Sonstige betriebliche Erträge (#2347): steuerpflichtige Erträge außerhalb der Umsatzerlöse. Steuer wie bei „Erlöse“,
 *   gebucht auf SKR03 8603 bzw. SKR04 4830. Als Kleinunternehmer nicht angeboten.
 * - Nicht steuerbare Einnahme (#1131): Echter Schadenersatz ist kein Entgelt, es fehlt am Leistungsaustausch (UStAE 1.3
 *   Abs. 1 Satz 1 bis 3), etwa die Erstattung einer Plattform für verlorene Ware. Ohne Umsatzsteuer und ohne Kennzahl; in
 *   der EÜR „nicht umsatzsteuerbare Betriebseinnahmen“ und bei Kleinunternehmern Zeile 12 sowie nachrichtlich Zeile 13.
 *   https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Einkommensteuer/2026-09-01-anlage-EUER-2026.pdf?__blob=publicationFile&v=4 (S. 15–16)
 *   Ob eine Einnahme ohne Leistungsaustausch vorliegt, entscheidet der Nutzer anhand des Belegs.
 * - Spende und Zuschuss ohne Gegenleistung (#3769): echter Zuschuss, kein Leistungsaustausch (UStAE 10.2 Abs. 7), auch in
 *   der Kasse (bareinnahme.ts). Nur mit eingeschalteten Sphären. SKR03 8603 bzw. SKR04 4830 ist eine Vorgabe von Haben,
 *   beide Kontenrahmen haben dafür kein eigenes Ertragskonto.
 * - Ausgabe: brutto als Aufwand, ohne Vorsteuer. Den Vorsteuerabzug gibt es nur mit einer Rechnung nach §§ 14, 14a UStG
 *   (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 2 UStG); mit Rechnung gehört die Ausgabe als Beleg unter Belege.
 */

export const EINNAHME_KATEGORIEN = {
  erloese: { label: "Erlöse", hint: "Erlöse aus Lieferungen und Leistungen, z. B. Zahlung eines Privatkunden" },
  nichtSteuerbar: {
    label: "Nicht steuerbare Einnahme (z. B. Schadenersatz)",
    hint: "Echter Schadenersatz oder Entschädigung ohne Leistungsaustausch, z. B. Erstattung einer Plattform für verlorene Ware",
  },
  kartenCashback: {
    label: "Karten-Cashback",
    hint: "Eigenständige Cashback-Gutschrift des Kartenanbieters ohne Leistungsaustausch",
  },
  spendeErhalten: {
    label: "Spende (erhalten)",
    hint: "Geldspende ohne Gegenleistung. Sponsoring mit Gegenleistung, etwa Werbung, gehört zu den Erlösen.",
  },
  zuschuss: {
    label: "Zuschuss (ohne Gegenleistung)",
    hint: "Geld für die laufende Arbeit, etwa von der Gemeinde. Nicht für Investitionszuschüsse, rückzahlbare Mittel und Zahlungen für eine Leistung.",
  },
  steuerfrei: {
    label: "Steuerfreie Erlöse (§ 4 Nr. 8–29 UStG)",
    hint: "Inländische steuerfreie Umsätze ohne Vorsteuerabzug, z. B. Heilbehandlung oder Unterricht",
  },
  sonstigeErtraege: {
    label: "Sonstige betriebliche Erträge",
    hint: "Steuerpflichtige Erträge außerhalb der Umsatzerlöse, z. B. eine gelegentliche Dienstleistung neben dem Hauptgeschäft",
  },
} as const;

export type EinnahmeKategorie = keyof typeof EINNAHME_KATEGORIEN;

/** Einnahmen mit 19 % oder 7 % Umsatzsteuer; als Kleinunternehmer gehen davon nur die Erlöse, ohne Satz */
export function istDirekteinnahmeMitSteuersatz(kategorie: string | null): kategorie is "erloese" | "sonstigeErtraege" {
  return kategorie === "erloese" || kategorie === "sonstigeErtraege";
}

/** Einnahmen, die es nur mit eingeschalteten Sphären gibt (#3769); in der Kasse sind es die gleichnamigen Behandlungen */
export const SPHAEREN_EINNAHMEN = ["spendeErhalten", "zuschuss"] as const;

export type SphaerenEinnahme = (typeof SPHAEREN_EINNAHMEN)[number];

export function istSphaerenEinnahme(kategorie: string | null | undefined): kategorie is SphaerenEinnahme {
  return SPHAEREN_EINNAHMEN.some((eintrag) => eintrag === kategorie);
}

/** Was eine Spende oder einen Zuschuss ohne Sphären verhindert; null = buchbar. mitSphaeren: sphaerenAktiv(firma) */
export function sphaerenEinnahmeFehler(kategorie: string, mitSphaeren: boolean): string | null {
  if (mitSphaeren || !istSphaerenEinnahme(kategorie)) return null;
  return `„${EINNAHME_KATEGORIEN[kategorie].label}“ gibt es nur mit eingeschalteten Sphären.`;
}

export const NICHT_STEUERBARE_DIREKTEINNAHMEN = ["nichtSteuerbar", "kartenCashback", ...SPHAEREN_EINNAHMEN] as const;

export function istNichtSteuerbareDirekteinnahme(kategorie: string | null): boolean {
  return kategorie !== null && NICHT_STEUERBARE_DIREKTEINNAHMEN.some((eintrag) => eintrag === kategorie);
}

/** Ausgabekategorien unter „Direkt buchen“: alle mit der Eigenschaft `direkt` im Steckbrief (kontenplan.ts) */
export const DIREKT_AUSGABE_KATEGORIEN = kategorienMit("direkt");

export type DirektKategorie = EinnahmeKategorie | ExpenseCategory;

/**
 * Ein eigenes Aufwandskonto (#270), aufgelöst: Die ID ist die Heimat für den Vorschlagsweg (die Historie gruppiert
 * darüber), Nummer, Elternkategorie und Name kommen mit, weil Anzeige und Prüfung sie brauchen — `ACCOUNT_NAMES` kennt
 * eigene Konten nicht. Aufgelöst wird dort, wo Datenbankzugriff ist, nicht im Kern.
 */
export interface EigenesKonto {
  id: string;
  account: string;
  parentCategory: string;
  name: string;
}

/** Kategorie und Steuerangaben einer Direktbuchung */
export interface KategorieAngabe {
  kategorie: DirektKategorie;
  /** Basispunkte; Erlöse 1900 oder 700, als Kleinunternehmer 0; nicht steuerbare Einnahme und Ausgaben immer 0 */
  steuersatz: BasisPoints;
  exemption?: Section4Provision | null;
  ancillary?: boolean | null;
  /**
   * Nur bei Ausgaben: das eigene Aufwandskonto, dessen Nummer die Aufwandszeile trägt (#270). Leer heißt Konto der
   * Kategorie. Einnahmen und die Aufladung eines Guthabens tragen keines.
   */
  ownAccount?: EigenesKonto | null;
}

export const DIREKT_STEUERSAETZE = [1900, 700] as const;

const istEinnahme = (k: string): k is EinnahmeKategorie => Object.hasOwn(EINNAHME_KATEGORIEN, k);

export function kategorieArt(kategorie: string): "einnahme" | "ausgabe" | null {
  if (istEinnahme(kategorie)) return "einnahme";
  // Die Privatentnahme entsteht nur als Zeile einer Aufteilung (#1975) und ist ohne Beleg nicht buchbar
  return (BELEGKATEGORIEN as readonly string[]).includes(kategorie) ? "ausgabe" : null;
}

/** Auswahl unter „Direkt buchen“: erst die Einnahmen, dann die Ausgabekategorien, die ohne Beleg gehen */
export function direktKategorienFuer(): { value: DirektKategorie; label: string; art: "einnahme" | "ausgabe" }[] {
  return [
    ...(Object.keys(EINNAHME_KATEGORIEN) as EinnahmeKategorie[]).map((value) => ({
      value,
      label: EINNAHME_KATEGORIEN[value].label,
      art: "einnahme" as const,
    })),
    ...DIREKT_AUSGABE_KATEGORIEN.map((value) => ({ value, label: EXPENSE_CATEGORIES[value].label, art: "ausgabe" as const })),
  ];
}

/** Die Buchstaben der geltenden Befreiungen in § 4 UStG. Nicht mehr anwendbare Tatbestände stehen hier nicht. */
const DIREKTE_BEFREIUNGEN: Readonly<Record<string, string>> = {
  "8": "abcdefghi",
  "9": "ab",
  "10": "ab",
  "11": "",
  "11b": "",
  "12": "abc",
  "13": "",
  "14": "abcef",
  "15": "ab",
  "15a": "",
  "15b": "abc",
  "15c": "",
  "16": "abcdefghijklmn",
  "17": "ab",
  "18": "",
  "18a": "",
  "19": "ab",
  "20": "ab",
  "21": "abc",
  "22": "ab",
  "23": "abc",
  "24": "",
  "25": "abcd",
  "26": "ab",
  "27": "ab",
  "28": "",
  "29": "",
};

function direkteBefreiungFehler({ exemption, ancillary, steuersatz }: KategorieAngabe, kleinunternehmer: boolean): string | null {
  if (steuersatz !== 0) return "Steuerfreie Erlöse haben keine Umsatzsteuer.";
  if (!exemption || !Object.hasOwn(DIREKTE_BEFREIUNGEN, exemption.number)) {
    return "Bitte eine Befreiungsvorschrift nach § 4 Nr. 8–29 UStG wählen.";
  }
  const letter = exemption.letter;
  if (letter && (letter.length !== 1 || !DIREKTE_BEFREIUNGEN[exemption.number]!.includes(letter))) {
    return "Der Buchstabe gehört nicht zur gewählten Befreiungsvorschrift.";
  }
  const classification = { kind: "section4", provision: exemption, ancillary: ancillary ?? null } as const;
  if (classifyTurnover({ ...classification, ancillary: false }).decision === "unknown") return "Bitte die Befreiungsvorschrift vollständig angeben.";
  if (classifyTurnover(classification).decision === "unknown") return "Bitte angeben, ob ein Hilfsumsatz vorliegt.";
  // Ohne Leistungsort vergleicht outgoingTaxIssues nichts mit dem Inland
  const details = { exemption, ancillary: ancillary ?? null, foreignPlace: null, assetDisposal: false };
  return outgoingTaxIssues("steuerfrei", details, kleinunternehmer, LAND_DE.inland)[0] ?? null;
}

/** Was eine Direktbuchung auf eine Kategorie verhindert; null = buchbar. kleinunternehmer: Stand am Tag der Zahlung */
export function kategorieFehler(angabe: KategorieAngabe, kleinunternehmer: boolean): string | null {
  const art = kategorieArt(angabe.kategorie);
  if (art === null) return "Diese Kategorie gibt es nicht.";
  if (angabe.ownAccount && art !== "ausgabe") return "Ein eigenes Aufwandskonto gibt es nur bei Ausgaben.";
  if (angabe.kategorie === "steuerfrei") return direkteBefreiungFehler(angabe, kleinunternehmer);
  if (angabe.exemption != null || angabe.ancillary != null) return "Eine Befreiungsvorschrift gehört nur zu steuerfreien Erlösen.";
  if (art === "ausgabe") {
    // Kontoführung und Gebühren hat unter „Direkt buchen“ einen eigenen Eintrag, alle anderen ohne `direkt` brauchen den Beleg
    if (angabe.kategorie === "geldverkehr") return "Bankgebühren bitte als „Kontoführung und Bankgebühren“ buchen.";
    if (!hatEigenschaft(angabe.kategorie, "direkt")) {
      return `„${EXPENSE_CATEGORIES[angabe.kategorie as ExpenseCategory].label}“ geht nur mit Beleg; bitte unter Belege buchen.`;
    }
    if (angabe.steuersatz !== 0) {
      return "Ohne Rechnung gibt es keine Vorsteuer (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 2 UStG). Mit Rechnung bitte den Beleg unter Belege buchen.";
    }
    return null;
  }
  if (istNichtSteuerbareDirekteinnahme(angabe.kategorie)) {
    return angabe.steuersatz === 0 ? null : "Eine nicht steuerbare Einnahme hat keine Umsatzsteuer.";
  }
  if (kleinunternehmer && angabe.kategorie === "sonstigeErtraege") {
    return "Als Kleinunternehmer lassen sich sonstige betriebliche Erträge hier nicht buchen.";
  }
  if (kleinunternehmer) return angabe.steuersatz === 0 ? null : "Als Kleinunternehmer weist du keine Umsatzsteuer aus (§ 19 UStG).";
  if (angabe.steuersatz === 0) {
    return "Bitte eine Kategorie für steuerfreie oder nicht steuerbare Erlöse wählen. Reverse Charge, Ausfuhr und innergemeinschaftliche Lieferung bitte über eine Rechnung buchen.";
  }
  if (!(DIREKT_STEUERSAETZE as readonly number[]).includes(angabe.steuersatz)) return "Der Steuersatz muss 19 % oder 7 % sein.";
  return null;
}

/** Netto und Steuer im Betrag (Vorzeichen wie auf dem Konto); Ausgaben und Kleinunternehmer ohne Steuer */
export function kategorieAnteil(angabe: KategorieAngabe, amount: Cents): { base: Cents; tax: Cents } {
  const tax = kategorieArt(angabe.kategorie) === "einnahme" ? taxIncluded(amount, angabe.steuersatz) : 0;
  return { base: amount - tax, tax };
}

/** Das Aufwandskonto einer Ausgabe: das eigene, wenn eines gewählt ist, sonst das Konto der Kategorie */
export function aufwandskonto(angabe: KategorieAngabe, kontenrahmen: Kontenrahmen): string {
  return angabe.ownAccount?.account ?? EXPENSE_CATEGORIES[angabe.kategorie as ExpenseCategory][kontenrahmen];
}

/**
 * Buchung eines Teils eines Bankumsatzes auf eine Kategorie (amount wie auf dem Konto, Eingang positiv). Einnahme: Bank
 * an Erlöse bzw. sonstige betriebliche Erträge und Umsatzsteuer, die mit der Zahlung fällig ist (kein „nicht fällig“, auch bei Ist); Kleinunternehmer auf
 * die Erlöse nach § 19 UStG. Nicht steuerbare Einnahme: Bank an Schadenersatz, ohne Steuerschlüssel. Ausgabe: Aufwand
 * brutto an Bank. Die Gegenrichtung (Erstattung) dreht die Seiten.
 * Prüft die Angabe nicht gegen den Kleinunternehmer-Stand; das macht der Aufrufer mit kategorieFehler.
 */
export function kategoriePosting(
  angabe: KategorieAngabe,
  amount: Cents,
  kontenrahmen: Kontenrahmen,
  kostenstellen?: Pick<PostingLine, "kost1" | "kost2">,
): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  const fehler = kategorieFehler(angabe, angabe.kategorie === "erloese" && angabe.steuersatz === 0);
  if (fehler) throw new RangeError(fehler);
  const lines: PostingLine[] = [side(accounts.bank, amount, true, null)];
  // KOST1 und KOST2 gehören auf die Erfolgszeile. Der DATEV-Buchungsstapel führt sie getrennt in Feld 37 und 38.
  // https://developer.datev.de/de/file-formats/details/datev-format/format-description/booking-batch
  const erfolg = (...args: Parameters<typeof side>) => ({ ...side(...args), ...kostenstellen });
  if (!istEinnahme(angabe.kategorie)) {
    // Das eigene Aufwandskonto ersetzt nur die Kontonummer; Betrag und fehlende Vorsteuer bleiben wie bei der Kategorie
    lines.push(erfolg(aufwandskonto(angabe, kontenrahmen), -amount, true, "keineVSt"));
  } else if (angabe.kategorie === "nichtSteuerbar") {
    lines.push(erfolg(accounts.schadenersatz, amount, false, null));
  } else if (angabe.kategorie === "kartenCashback") {
    lines.push(erfolg(accounts.kartenCashback, amount, false, null));
  } else if (istSphaerenEinnahme(angabe.kategorie)) {
    lines.push(erfolg(accounts.sonstigeErtraege, amount, false, null));
  } else if (angabe.kategorie === "steuerfrei") {
    lines.push(erfolg(accounts.erloeseSonder.steuerfrei, amount, false, "Steuerfrei"));
  } else if (angabe.steuersatz === 0) {
    lines.push(erfolg(accounts.erloeseSonder.kleinunternehmer, amount, false, "KU"));
  } else {
    const rate = angabe.steuersatz as (typeof DIREKT_STEUERSAETZE)[number];
    const { base, tax } = kategorieAnteil(angabe, amount);
    const code = rate === 1900 ? "USt19" : "USt7";
    const konto = angabe.kategorie === "sonstigeErtraege" ? accounts.sonstigeErtraege : accounts.erloese[rate];
    // Die Umsatzsteuer trägt die KOST1 des Erlöses (#484), KOST2 bleibt leer
    const steuerKost1 = kostenstellen?.kost1 ? { kost1: kostenstellen.kost1 } : {};
    lines.push(erfolg(konto, base, false, code), { ...side(accounts.ust[rate], tax, false, code), ...steuerKost1 });
  }
  return lines.filter((line) => line.debit !== 0 || line.credit !== 0);
}

/** Kurzer Text für Buchungstext und Anzeige: „Erlöse 19 %“, „Erlöse (Kleinunternehmer)“, „Nicht steuerbare Einnahme“, „Telefon“ */
export function kategorieText(angabe: KategorieAngabe): string {
  if (!istEinnahme(angabe.kategorie)) return EXPENSE_CATEGORIES[angabe.kategorie]?.label ?? angabe.kategorie;
  if (angabe.kategorie === "nichtSteuerbar") return "Nicht steuerbare Einnahme";
  if (angabe.kategorie === "steuerfrei") {
    const vorschrift = angabe.exemption;
    return vorschrift ? `Steuerfreie Erlöse (§ 4 Nr. ${vorschrift.number}${vorschrift.letter ? ` ${vorschrift.letter}` : ""})` : "Steuerfreie Erlöse";
  }
  const label = EINNAHME_KATEGORIEN[angabe.kategorie].label;
  if (angabe.kategorie === "kartenCashback" || istSphaerenEinnahme(angabe.kategorie)) return label;
  return angabe.steuersatz === 0 ? `${label} (Kleinunternehmer)` : `${label} ${angabe.steuersatz / 100} %`;
}

/**
 * Aufladung eines Guthabens (#1356): Eine Zahlung ohne Beleg an einen Anbieter, bei dem das Geld als Guthaben liegt und
 * erst über eine spätere Rechnung verbraucht wird (etwa die Aufladung eines Mobilfunk-Guthabens). Bei der EÜR ist sie
 * im Monat der Zahlung Betriebsausgabe (§ 11 Abs. 2 EStG). Die Aufladung selbst trägt keine Umsatzsteuer: Beim
 * Mehrzweck-Gutschein unterliegt die vorangegangene Übertragung nicht der Umsatzsteuer (§ 3 Abs. 15 UStG); die Vorsteuer
 * entsteht erst mit der Rechnung über die Leistung (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 2 UStG). Beim Einzweck-Gutschein ist schon die
 * Aufladung die Leistung (§ 3 Abs. 14 UStG) — dann der Weg über Belege. Gebucht wird wie „Direkt buchen“ auf eine
 * Ausgabekategorie: Bank gegen Aufwandskonto, kein Beleg.
 */
export const AUFLADUNG = {
  /** Schlüssel der Zuordnungsart in Zuordnung, Journal und Angebot */
  kind: "aufladung",
  /** Bezeichnung der Zuordnungsart in Listen, Abgleich und Auswertungen */
  label: "Guthaben aufladen, Ausgabe ohne Vorsteuer",
  /** Kurztext im Zuordnungsdialog und im Buchungstext */
  text: "Aufladung Guthaben",
} as const;

/** Was eine Aufladung verhindert; null = buchbar. Sie ist immer eine Ausgabe und trägt nie einen Steuersatz. */
export function aufladungFehler(angabe: KategorieAngabe): string | null {
  if (kategorieArt(angabe.kategorie) !== "ausgabe") return "Eine Aufladung ist eine Ausgabe; bitte eine Ausgabekategorie wählen.";
  if (angabe.ownAccount) return "Eine Aufladung bucht auf das Konto ihrer Kategorie; ein eigenes Aufwandskonto gibt es hier nicht.";
  if (angabe.steuersatz !== 0) {
    return "Eine Aufladung trägt keine Vorsteuer, weil sie selbst nicht der Umsatzsteuer unterliegt (§ 3 Abs. 15 UStG); sie entsteht erst mit der Rechnung über die Leistung (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 2 UStG).";
  }
  return kategorieFehler(angabe, false);
}

/** Buchung einer Aufladung: Bruttobetrag als Aufwand ohne Vorsteuer, Bank gegen das Konto der Ausgabekategorie */
export function aufladungPosting(angabe: KategorieAngabe, amount: Cents, kontenrahmen: Kontenrahmen): PostingLine[] {
  const fehler = aufladungFehler(angabe);
  if (fehler) throw new RangeError(fehler);
  return kategoriePosting(angabe, amount, kontenrahmen);
}

/**
 * Verrechnung eines Belegs mit einer Aufladung (#1908): Die Rechnung verbraucht das Guthaben, es fließt kein Geld mehr.
 * Verbindlichkeiten an das Aufwandskonto der Aufladung, brutto und ohne Steuer: Der Beleg trägt Aufwand und Vorsteuer, die
 * Aufladung gibt denselben Betrag her. So zählt der Aufwand einmal, im Jahr der Zahlung (§ 11 Abs. 2 Satz 1 EStG, R 4.5
 * Abs. 2 Satz 2 EStR), und die Verrechnung ändert den Gewinn auch über den Jahreswechsel nicht. `amount` trägt das
 * Vorzeichen der Zeile in `document_settlements`: negativ, die Verbindlichkeit sinkt; eine Gegenzeile dreht es um.
 */
export function guthabenVerrechnungPosting(amount: Cents, kategorie: DirektKategorie, kontenrahmen: Kontenrahmen): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  // Die Aufladung rückwärts, mit der Verbindlichkeit an Stelle der Bank. Ohne ihren Schlüssel keineVSt: Vor der Ausführung
  // zieht dieselbe Buchung auch die Steuer nach § 13b um, und dort hieße er „nicht abziehbare Steuer“ (journal-euer.ts)
  return aufladungPosting({ kategorie, steuersatz: 0 }, -amount, kontenrahmen).map((zeile) => ({
    ...zeile,
    account: zeile.account === accounts.bank ? accounts.verbindlichkeiten : zeile.account,
    taxCode: null,
  }));
}

/** Wie `kategorieText`, nur für die Oberfläche: Ausgaben mit der Nummer des Kontos („Telefon (6805)“, #1438); der Buchungstext bleibt bei `kategorieText` */
export function kategorieAnzeige(angabe: KategorieAngabe, kontenrahmen: Kontenrahmen): string {
  if (istEinnahme(angabe.kategorie)) return kategorieText(angabe);
  // Ein eigenes Konto steht nicht im Kontenplan: Nummer und Name kommen aus der aufgelösten Angabe (#270)
  return angabe.ownAccount ? `${angabe.ownAccount.name} (${angabe.ownAccount.account})` : kategorieMitKonto(kontenrahmen, angabe.kategorie);
}

/** Die Kategorien der Auswahl „Direkt buchen“ mit der Nummer des Kontos vor der Bezeichnung der Ausgaben (#1438); Einnahmen bleiben ohne */
export function kategorienMitKonto(kategorien: ReturnType<typeof direktKategorienFuer>, kontenrahmen: Kontenrahmen): ReturnType<typeof direktKategorienFuer> {
  return kategorien.map((k) => (k.art === "ausgabe" ? { ...k, label: kategorieMitKonto(kontenrahmen, k.value) } : k));
}

/** Eine Zeile des Buchungsvorschlags in der Bankliste (#1440): Konto mit Nummer, Betrag mit Vorzeichen wie auf dem Bankkonto, Steuer */
export interface VorschlagZeile {
  konto: string;
  kontoName: string;
  /** Einnahme positiv, Ausgabe negativ; die Bankzeile selbst fehlt, sie ist der Umsatz */
  betrag: Cents;
  /** „19 %“, „7 %“, „ohne“ (Kleinunternehmer, nicht steuerbar, Ausgabe ohne Vorsteuer) */
  steuer: string;
}

const STEUER_ANZEIGE: Partial<Record<string, string>> = { USt19: "19 %", USt7: "7 %" };

/**
 * Was Direkt buchen auf eine Kategorie bucht, als Zeilen für die Oberfläche; die Umsatzsteuer steht als eigene Zeile. Mit
 * dem Konto des Buchungsjahres, wie es beim Buchen ins Journal kommt (kontenaenderungen.ts): Kleinunternehmererlöse für
 * 2024 auf dem Konto von 2024.
 */
export function kategorieVorschlag(angabe: KategorieAngabe, amount: Cents, kontenrahmen: Kontenrahmen, jahr: number): VorschlagZeile[] {
  const bank = ACCOUNTS[kontenrahmen].bank;
  const aufwand = istEinnahme(angabe.kategorie) ? null : aufwandskonto(angabe, kontenrahmen);
  return kategoriePosting(angabe, amount, kontenrahmen)
    .filter((line) => line.account !== bank)
    .map((line) => {
      const konto = kontoImBuchungsjahr(kontenrahmen, line.account, jahr, "allocation");
      return {
        konto,
        // Das Aufwandskonto einer Kategorie steht nicht in ACCOUNT_NAMES; dort gilt die Bezeichnung der Kategorie,
        // bei einem eigenen Aufwandskonto sein Name (#270)
        kontoName: ACCOUNT_NAMES[kontenrahmen][konto] ?? (aufwand === line.account ? (angabe.ownAccount?.name ?? kategorieText(angabe)) : ""),
        betrag: line.credit - line.debit,
        steuer: (line.taxCode && STEUER_ANZEIGE[line.taxCode]) || "ohne",
      };
    });
}
