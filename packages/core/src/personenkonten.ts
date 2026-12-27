/**
 * DATEV-Personenkonten am Kontakt (#327): Debitor für Kunden, Kreditor für Lieferanten, getrennt von Kunden- und
 * Lieferantennummer. Bereiche bei vierstelligen Sachkonten, wie sie Haben im DATEV-Export schreibt (Sachkontenlänge 4):
 * DATEV-Kontenrahmen SKR 03 und SKR 04, gültig für 2026, jeweils Seite 36 „Personenkonten“ (10000–69999 Debitoren,
 * 70000–99999 Kreditoren). Andere Längen lehnt Haben ab, statt Nummern zu kürzen.
 */

import { ACCOUNTS, type Kontenrahmen } from "./kontenplan.ts";

export type PersonenkontoRolle = "debitor" | "kreditor";

export const PERSONENKONTO_BEREICH: Record<PersonenkontoRolle, { von: number; bis: number }> = {
  debitor: { von: 10000, bis: 69999 },
  kreditor: { von: 70000, bis: 99999 },
};

/**
 * Rolle eines fünfstelligen Personenkontos nach seinem Bereich; null = kein Personenkonto. Im Journal kommt es nur aus
 * einem Belegimport (#2777): Haben selbst bucht auf die Sammelkonten und setzt Personenkonten erst im DATEV-Export ein.
 */
export function personenkontoRolle(account: string): PersonenkontoRolle | null {
  if (!/^\d{5}$/.test(account)) return null;
  const nr = Number(account);
  return (["debitor", "kreditor"] as const).find((rolle) => nr >= PERSONENKONTO_BEREICH[rolle].von && nr <= PERSONENKONTO_BEREICH[rolle].bis) ?? null;
}

/**
 * Kunden- bzw. Lieferantennummer als Debitor bzw. Kreditor (#4174): nur, wenn sie aus genau fünf Ziffern im Bereich der Rolle
 * besteht; sonst null, dann vergibt Haben wie ohne den Schalter. Ob die Nummer frei ist, prüft die Vergabe.
 */
export const personenkontoAusNummer = (rolle: PersonenkontoRolle, nummer: string | null | undefined): number | null =>
  personenkontoRolle(nummer ?? "") === rolle ? Number(nummer) : null;

export const istPersonenkonto = (account: string): boolean => personenkontoRolle(account) !== null;

/**
 * Konto eines offenen Postens: Forderungen und Verbindlichkeiten aus Lieferungen und Leistungen oder ein Personenkonto,
 * das deren Teil je Kunde bzw. Lieferant ist. Eine Rechnung darauf wirkt in der EÜR erst mit der Zahlung (§ 11 EStG).
 */
export const istOffenerPostenKonto = (kontenrahmen: Kontenrahmen, account: string): boolean =>
  account === ACCOUNTS[kontenrahmen].forderungen || account === ACCOUNTS[kontenrahmen].verbindlichkeiten || istPersonenkonto(account);

/** Forderung aus Lieferungen und Leistungen: das Sammelkonto oder ein Debitor */
export const istForderungskonto = (kontenrahmen: Kontenrahmen, account: string): boolean =>
  account === ACCOUNTS[kontenrahmen].forderungen || personenkontoRolle(account) === "debitor";

export const PERSONENKONTO_LABEL: Record<PersonenkontoRolle, string> = { debitor: "Debitor", kreditor: "Kreditor" };

/** Meldung, wenn die Nummer nicht im Bereich der Rolle liegt; null = in Ordnung */
export function personenkontoProblem(rolle: PersonenkontoRolle, nr: number): string | null {
  const { von, bis } = PERSONENKONTO_BEREICH[rolle];
  if (Number.isInteger(nr) && nr >= von && nr <= bis) return null;
  return `${PERSONENKONTO_LABEL[rolle]}: ${von} bis ${bis} (fünfstellig, nach DATEV-Kontenrahmen)`;
}

/** Nummer aus einem Textfeld oder einer CSV-Zelle; leer = keine Nummer */
export function parsePersonenkonto(rolle: PersonenkontoRolle, raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const text = raw.trim();
  if (!text) return { ok: true, value: null };
  if (!/^\d+$/.test(text)) return { ok: false, error: `${PERSONENKONTO_LABEL[rolle]}: „${text}“ ist keine Nummer` };
  const value = Number(text);
  const problem = personenkontoProblem(rolle, value);
  return problem ? { ok: false, error: problem } : { ok: true, value };
}

/** Personenkonten im DATEV-Stapel eines Jahres, wenn der Schalter ab `ab` gilt; null = Sammelkonten */
export const personenkontenIm = (ab: number | null, year: number): boolean => ab !== null && year >= ab;

/**
 * Jahre mit Buchungen bis heute, deren Stapel eine Änderung des Schalters von `alt` auf `neu` anders aussehen ließe. Der
 * Schalter gilt ab einem Jahresbeginn; ein begonnenes Jahr mit Buchungen hat womöglich schon einen Stapel bei der
 * Steuerberatung, deshalb ändert ihn Haben dafür nur mit Bestätigung (#327).
 */
export function personenkontenBetroffen(alt: number | null, neu: number | null, gebuchteJahre: readonly number[], heute: number): number[] {
  return [...new Set(gebuchteJahre)].filter((year) => year <= heute && personenkontenIm(alt, year) !== personenkontenIm(neu, year)).sort((a, b) => a - b);
}

/**
 * Jahre mit Buchungen bis heute, deren Stapel eine Änderung des Sammelkreditors für Belege ohne Lieferant (#1439) von `alt`
 * auf `neu` anders aussehen ließe, bei Personenkonten ab `ab`. Das erste Eintragen trifft nur die Jahre in `stornoJahre`:
 * Ohne Sammelkreditor lehnte der Export einen Stapel mit einem Beleg ohne Lieferanten ab, außer Buchung und Storno
 * (Storno-Paar, #452); sie standen auf dem Sammelkonto und gehen danach auf den Sammelkreditor. Ändern und Leeren
 * treffen jedes gebuchte Jahr mit Personenkonten. Der Aufrufer fragt wie beim Schalter nach einer Bestätigung; soll die
 * Nummer ab dem ersten Export fest sein, lehnt er stattdessen ab, sobald diese Liste nicht leer ist.
 */
export function sammelkreditorBetroffen(
  alt: number | null,
  neu: number | null,
  ab: number | null,
  gebuchteJahre: readonly number[],
  heute: number,
  /** Wirtschaftsjahre mit Buchung oder Storno eines stornierten Belegs ohne Lieferanten */
  stornoJahre: readonly number[],
): number[] {
  if (alt === neu) return [];
  return [...new Set(alt === null ? stornoJahre : gebuchteJahre)].filter((year) => year <= heute && personenkontenIm(ab, year)).sort((a, b) => a - b);
}

/**
 * Nummer für einen Kontakt ohne Personenkonto: nach der höchsten je vergebenen Nummer der Rolle, am Ende des Bereichs
 * die erste nie vergebene; null = Bereich voll. `vergeben` enthält alle Nummern, die je an einem Kontakt standen, exportiert
 * wurden, für einen gelöschten Kontakt aus einem Umzug freigehalten sind oder im Journal stehen, damit keine wiederverwendet
 * wird. `uebersprungen` sind freigehaltene Nummern, die nie an einem Kontakt standen, etwa der Sammelkreditor des
 * DATEV-Exports (#1439): Sie bekommt kein Kontakt, die Folge der Kontakte zählt aber nicht nach ihnen weiter.
 */
export function naechstesPersonenkonto(rolle: PersonenkontoRolle, vergeben: Iterable<number>, uebersprungen: Iterable<number> = []): number | null {
  const { von, bis } = PERSONENKONTO_BEREICH[rolle];
  const belegt = new Set([...vergeben].filter((nr) => nr >= von && nr <= bis));
  const aus = new Set(uebersprungen);
  const hoechste = Math.max(von - 1, ...belegt);
  const danach = Array.from({ length: bis - hoechste }, (_, i) => hoechste + 1 + i).find((nr) => !aus.has(nr));
  if (danach !== undefined) return danach;
  return Array.from({ length: bis - von + 1 }, (_, i) => von + i).find((nr) => !belegt.has(nr) && !aus.has(nr)) ?? null;
}
