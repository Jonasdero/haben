import {
  computeUstva,
  filingPeriodOfMonth,
  frequencyAt,
  isZmJahr,
  kleinunternehmerAm,
  monthOfDate,
  monthsOfPeriod,
  openFilingPeriods,
  parsePeriodKey,
  periodLabel,
  periodMatchesFrequency,
  settingAt,
  suggestFrequency,
  wechseltZurRegelbesteuerung,
  ZM_JAHR,
  zmJaehrlich,
  type Cents,
  type FrequencySuggestion,
  type VatFrequency,
  type VatFrequencySetting,
  type VatPeriod,
  kalenderjahr,
} from "@haben/core";
import { and, eq, gte } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { beginnDerBuecher } from "../buchhaltung/index.ts";
import { type Company, kleinunternehmerHistory, kleinunternehmerStand, lastDayOfMonth, loadCompany, loadFrequencies } from "../stammdaten/index.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { today } from "../../today.ts";
import { sendesperrenFreiHalten, SPERRE } from "../elster/index.ts";
import { computeVatFigures } from "./vat-figures.ts";
import { VatError } from "./vat.ts";
import { gemeldeteZmZeitraeume } from "./zm-gemeldet.ts";
import { zmJahrGrenzen } from "./zm-jahr.ts";

/*
 * Voranmeldungszeitraum je Jahr (§ 18 Abs. 2 UStG). Das Finanzamt legt ihn fest; Haben speichert, was der Nutzer einträgt,
 * und schlägt aus der Steuer des Vorjahres einen Zeitraum vor. Gesendete Voranmeldungen bleiben, wie sie sind: Eine
 * Einstellung, zu der eine gesendete nicht mehr passt, lehnt Haben ab.
 */

export { loadFrequencies };

/**
 * Der Voranmeldungszeitraum, zu dem ein Tag gehört, nach der Einstellung benannt („Januar 2026“, „1. Quartal 2026“); null,
 * wenn für den Monat keine Voranmeldung abzugeben ist
 */
export async function voranmeldungDesTags(datum: string, q: Db | Tx = db): Promise<string | null> {
  const monat = monthOfDate(datum);
  const zeitraum = filingPeriodOfMonth(monat, frequencyAt(await loadFrequencies(q), monat));
  return zeitraum ? periodLabel(zeitraum) : null;
}

/**
 * Erster Buchungsmonat (JJJJ-MM): davor war noch nichts in Haben, eine stornierte Eröffnung zählt nicht (#3892); ohne
 * Buchung der Monat von `today` (JJJJ-MM-TT)
 */
export async function ersterBuchungsmonat(today: string, q: Db | Tx = db): Promise<string> {
  const { date } = await beginnDerBuecher(q);
  return (date ?? today).slice(0, 7);
}

/**
 * Monat (JJJJ-MM), ab dem Voranmeldungen zählen: die erste aus Haben laut Firmendaten (#3662), sonst der erste Buchungsmonat.
 * Dieselbe Regel für Fristen, Übersicht, /umsatzsteuer und Überfälliges in der Liquiditätsvorschau (#2103).
 */
export function voranmeldungenAb(company: Pick<Company, "ersteVoranmeldung">, buchungsmonat: string): string {
  return company.ersteVoranmeldung ?? buchungsmonat;
}

/** `voranmeldungenAb` als Zeitraum, für `zeitraumZaehlt` und `zaehlendeZeitraeume` im Kern */
export async function ersterVoranmeldungszeitraum(today: string, q: Db | Tx = db): Promise<VatPeriod> {
  return parsePeriodKey(voranmeldungenAb(await loadCompany(q), await ersterBuchungsmonat(today, q)))!;
}

/**
 * Die abgelaufenen Zeiträume ohne Abgabe ab `voranmeldungenAb`, älteste zuerst, wie bei den Fristen (#2103); leer, wenn alle
 * abgegeben sind. `today` als JJJJ-MM-TT.
 */
export async function offeneZeitraeume(today: string): Promise<VatPeriod[]> {
  const [settings, start, abgegeben, kleinunternehmerAm] = await Promise.all([
    loadFrequencies(),
    ersterVoranmeldungszeitraum(today),
    abgegebeneZeitraeume(),
    kleinunternehmerHistory(),
  ]);
  return openFilingPeriods(settings, parsePeriodKey(today.slice(0, 7))!, abgegeben, start, (m) => kleinunternehmerAm(lastDayOfMonth(m.year, m.month)));
}

/** Der älteste abgelaufene Zeitraum ohne Abgabe, für /umsatzsteuer; null, wenn alle abgegeben sind */
export async function aeltesterOffenerZeitraum(today: string): Promise<VatPeriod | null> {
  return (await offeneZeitraeume(today))[0] ?? null;
}

export interface FrequencyInput {
  year: number;
  /** 1, 4, 7 oder 10: ein Wechsel im Jahr nur zu Beginn eines Quartals */
  fromMonth: number;
  frequency: VatFrequency;
  /** Zusammenfassende Meldung jährlich (§ 18a Abs. 9 UStG), nur bei „befreit“; ohne Angabe bleibt es, wie es in dem Monat gilt */
  zmJaehrlich?: boolean;
}

/** Die Einstellungen nach dem Speichern: ersetzt ab diesem Monat alles im selben Jahr */
export function withFrequency(settings: readonly VatFrequencySetting[], input: FrequencyInput): VatFrequencySetting[] {
  return [...settings.filter((s) => s.year !== input.year || s.fromMonth < input.fromMonth), input].sort(
    (a, b) => a.year - b.year || a.fromMonth - b.fromMonth,
  );
}

/**
 * Speichert den Zeitraum ab Jahr und Monat. Abgelehnt, wenn danach eine gesendete Voranmeldung nicht mehr zu ihrem
 * Zeitraum passt oder eine abgegebene Zusammenfassende Meldung nicht mehr zu ihrem. Entwürfe für Zeiträume, die es danach nicht mehr gibt, bleiben stehen (mit ihrem Prüfverlauf), lassen
 * sich aber nicht mehr senden; `orphanedDrafts` nennt sie. `zmGrenzen` warnt, wenn die Buchungen gegen die jährliche
 * Zusammenfassende Meldung sprechen.
 */
export async function saveFrequency(actor: string, input: FrequencyInput): Promise<{ orphanedDrafts: string[]; zmGrenzen: string[] }> {
  const gespeichert = await withActor(actor, async (tx) => {
    const ergebnis = await saveFrequencyIn(tx, input);
    // Nur hier: Eine Einstellungsdatei darf die Wahl mitten im Jahr tragen, sie gilt dann ab dem nächsten
    if (input.zmJaehrlich && !zmJaehrlich(await loadFrequencies(tx), input.year)) {
      throw new VatError("Die jährliche Zusammenfassende Meldung gilt für ein ganzes Kalenderjahr; wähle „Gilt ab“ Januar.");
    }
    return ergebnis;
  });
  return { ...gespeichert, zmGrenzen: input.zmJaehrlich ? await zmJahrGrenzen(input.year, db) : [] };
}

/** Die Einstellungen nach dem Speichern mit der Wahl zur Zusammenfassenden Meldung; abgelehnt, wo § 18a Abs. 9 UStG sie nicht zulässt */
function mitZmWahl(settings: readonly VatFrequencySetting[], input: FrequencyInput): { input: Required<FrequencyInput>; next: VatFrequencySetting[] } {
  if (input.zmJaehrlich && input.frequency !== "keine") {
    throw new VatError("Die Zusammenfassende Meldung gibst du nur jährlich ab, wenn du von der Voranmeldung befreit bist (§ 18a Abs. 9 UStG).");
  }
  const bisher = settingAt(settings, { year: input.year, month: input.fromMonth })?.zmJaehrlich ?? false;
  const neu = { ...input, zmJaehrlich: input.frequency === "keine" && (input.zmJaehrlich ?? bisher) };
  return { input: neu, next: withFrequency(settings, neu) };
}

/** Eine gemeldete ZM bleibt, wie sie ist: Danach muss ihr Meldezeitraum, Quartal oder Kalenderjahr, noch gelten */
async function gemeldeteZmPruefen(tx: Tx, next: readonly VatFrequencySetting[], abJahr: number): Promise<void> {
  const unpassend = (await gemeldeteZmZeitraeume(tx)).filter((p) => p.year >= abJahr && isZmJahr(p) !== zmJaehrlich(next, p.year));
  if (unpassend.length === 0) return;
  throw new VatError(
    `Für ${unpassend.map(periodLabel).join(", ")} ist schon eine Zusammenfassende Meldung abgegeben, die zu diesem Zeitraum nicht passt. Abgegebene Meldungen bleiben, wie sie sind; wähle den Wechsel ab einem späteren Jahr.`,
  );
}

/**
 * Wechselt der Meldezeitraum der ZM, darf in diesen Jahren keine unterwegs oder ungeklärt sein: Sonst gingen dieselben
 * Umsätze für das Quartal und das Kalenderjahr hinaus. Spätere Jahre als das nächste haben noch nichts zu melden.
 */
async function zmWechselSperren(tx: Tx, settings: readonly VatFrequencySetting[], next: readonly VatFrequencySetting[], abJahr: number): Promise<void> {
  const bisJahr = Math.max(abJahr, kalenderjahr(today())) + 1;
  const jahre = Array.from({ length: bisJahr - abJahr + 1 }, (_, i) => abJahr + i).filter((jahr) => zmJaehrlich(settings, jahr) !== zmJaehrlich(next, jahr));
  await sendesperrenFreiHalten(
    tx,
    jahre.flatMap((year) => [41, 42, 43, 44, ZM_JAHR].map((month) => SPERRE.zm({ year, month }))),
  );
}

/** Wie saveFrequency, in der Transaktion des Aufrufers (Fragen zur Einrichtung, #266) */
export async function saveFrequencyIn(tx: Tx, eingabe: FrequencyInput): Promise<{ orphanedDrafts: string[] }> {
  const settings = await loadFrequencies(tx);
  const { input, next } = mitZmWahl(settings, eingabe);
  const returns = await tx
    .select({ id: schema.vatReturns.id, year: schema.vatReturns.year, month: schema.vatReturns.month, status: schema.vatReturns.status })
    .from(schema.vatReturns)
    .where(gte(schema.vatReturns.year, input.year));
  const conflicts = returns.filter((r) => !periodMatchesFrequency(next, r));
  const sent = conflicts.filter((r) => r.status === "sent");
  if (sent.length > 0) {
    const labels = [...new Set(sent.map((r) => periodLabel(r)))].join(", ");
    throw new VatError(
      `Für ${labels} ist schon eine Voranmeldung gesendet, die zu diesem Zeitraum nicht passt. Gesendete Voranmeldungen bleiben, wie sie sind; wähle den Wechsel ab einem späteren Quartal.`,
    );
  }
  // Erst sperren, dann lesen: So zählt auch eine Meldung, die eben noch unterwegs war
  await zmWechselSperren(tx, settings, next, input.year);
  await gemeldeteZmPruefen(tx, next, input.year);
  await tx.delete(schema.vatFrequencies).where(and(eq(schema.vatFrequencies.year, input.year), gte(schema.vatFrequencies.fromMonth, input.fromMonth)));
  await tx.insert(schema.vatFrequencies).values({ ...input, updatedAt: new Date() });
  return { orphanedDrafts: conflicts.map((r) => periodLabel(r)) };
}

/** Steuer eines Jahres aus den Buchungen: Summe der Zahllast der vier Quartale, negativ = Überschuss */
export async function yearTax(year: number): Promise<Cents> {
  const quarters = await Promise.all([41, 42, 43, 44].map((month) => computeVatFigures({ year, month })));
  return quarters.reduce((sum, figures) => sum + computeUstva(figures).kz83, 0);
}

export interface FrequencyOverview {
  year: number;
  /** Einstellungen dieses Jahres; leer = übernommen aus einem früheren Jahr oder monatlich */
  own: VatFrequencySetting[];
  /** Zeitraum im Januar des Jahres */
  frequency: VatFrequency;
  /** Zusammenfassende Meldung für das Kalenderjahr statt je Quartal (§ 18a Abs. 9 UStG) */
  zmJaehrlich: boolean;
  /** Ohne eigene Einstellung aus einem früheren Jahr übernommen */
  inherited: boolean;
  /** Steuer des Vorjahres aus den Buchungen; null ohne Buchungen im Vorjahr */
  previousYearTax: Cents | null;
  /** Jahr, in dem die Tätigkeit beginnt; null = unbekannt, ein älterer Betrieb */
  taetigkeitAb: number | null;
  /** Kleinunternehmer in diesem Jahr laut Firmendaten: Die Regel für Neugründungen gilt dann nicht (#4038) */
  kleinunternehmer: boolean;
  suggestion: FrequencySuggestion | null;
}

/**
 * Einstellung und Vorschlag für ein Jahr, für die Seite der Voranmeldung. Beginn der Tätigkeit ist das Gründungsdatum der
 * Firmendaten, Buchungen davor ändern ihn nicht (#3879); sonst die erste Buchung. Beginnen die Bücher mit einer Eröffnung,
 * ist er unbekannt.
 */
export async function frequencyOverview(year: number, foundedOn: string | null, settings?: VatFrequencySetting[]): Promise<FrequencyOverview> {
  const all = settings ?? (await loadFrequencies());
  const beginn = await beginnDerBuecher();
  const firstEntry = beginn.date?.slice(0, 7) ?? null;
  const hasPreviousYear = firstEntry !== null && kalenderjahr(firstEntry) < year;
  const firstActivity = foundedOn?.slice(0, 7) ?? (beginn.eroeffnung ? null : firstEntry);
  const previousYearTax = hasPreviousYear ? await yearTax(year - 1) : null;
  const stand = await kleinunternehmerStand();
  const kleinunternehmer = kleinunternehmerAm(stand, lastDayOfMonth(year, 12));
  const wechselVomKleinunternehmer = wechseltZurRegelbesteuerung(stand, year);
  return {
    year,
    own: all.filter((s) => s.year === year),
    frequency: frequencyAt(all, { year, month: 1 }),
    zmJaehrlich: zmJaehrlich(all, year),
    inherited: !all.some((s) => s.year === year) && all.some((s) => s.year < year),
    previousYearTax,
    taetigkeitAb: firstActivity === null ? null : kalenderjahr(firstActivity),
    kleinunternehmer,
    suggestion: suggestFrequency({ year, previousYearTax, firstActivity, firstEntry, kleinunternehmer, wechselVomKleinunternehmer }),
  };
}

/** Passt der Zeitraum zur Einstellung? Sonst die Meldung für den Nutzer */
export function periodProblem(settings: readonly VatFrequencySetting[], period: VatPeriod): string | null {
  if (periodMatchesFrequency(settings, period)) return null;
  const frequency = frequencyAt(settings, monthsOfPeriod(period)[0]!);
  if (frequency === "keine")
    return `Für ${periodLabel(period)} ist keine Voranmeldung eingestellt (befreit). Ändere den Voranmeldungszeitraum, wenn das nicht stimmt.`;
  return `Für ${periodLabel(period)} passt die Voranmeldung nicht zum eingestellten Zeitraum (${frequency === "vierteljaehrlich" ? "vierteljährlich" : "monatlich"}).`;
}

/**
 * Abgegebene Voranmeldungszeiträume: über ERiC gesendet oder als außerhalb von Haben abgegeben vermerkt; der Vermerk
 * setzt ebenso `status = sent` (vermerk.ts). Offen ist, was keins von beiden hat (#1102).
 */
export async function abgegebeneZeitraeume(q: Db | Tx = db): Promise<VatPeriod[]> {
  return q.selectDistinct({ year: schema.vatReturns.year, month: schema.vatReturns.month }).from(schema.vatReturns).where(eq(schema.vatReturns.status, "sent"));
}
