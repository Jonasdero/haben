import {
  compactIban,
  ibanProblem,
  isKapitalgesellschaft,
  gewinnermittlungImJahr,
  rechtsformBuchungsgleich,
  regelbesteuerungAbNach,
  kalenderjahrZeitraum,
  kalenderjahr,
} from "@haben/core";
import { and, count, eq, gte, lt, ne, sql } from "drizzle-orm";
import { offeneAfa } from "../buchhaltung/index.ts";
import { listInvoices } from "../rechnungen/index.ts";
import { bankverbindungNachIban, loadBankverbindung, loadCompany, offeneFragenErledigt, type Company, type CompanyInput } from "../stammdaten/index.ts";
import { wartendeVorsteuer } from "../umsatzsteuer/index.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { inVorlageSql } from "../../db/vorlagegrundlage.ts";
import { regelbesteuerungAbProblem } from "./regelbesteuerung-ab.ts";

/** Warum sich Kontenrahmen, Versteuerung, Kleinunternehmer oder Rechtsform gerade nicht ändern lassen; null = frei */
export interface SettingsLocks {
  kontenrahmen: string | null;
  versteuerung: string | null;
  /** Nur das Einschalten; ausschalten geht immer, weil der Status mitten im Jahr enden kann */
  kleinunternehmer: string | null;
  /** Fest ab der ersten Buchung oder einer festgeschriebenen neuen Anzahlungsanforderung, unabhängig vom Jahr */
  rechtsform: string | null;
  /** Beginn des Wirtschaftsjahres: fest ab der ersten Buchung oder einem Jahresabschluss (wie drizzle/0491) */
  wirtschaftsjahr: string | null;
}

/** Offene Rechnungen wie in der Rechnungsliste und im Bankabgleich (listInvoices, @haben/core lebenszyklus.ts), nur gezählt */
async function openInvoiceCount(today: string, q: Db | Tx): Promise<number> {
  return (await listInvoices(today, undefined, q)).filter((i) => i.status === "final" && i.open !== 0).length;
}

/** Was im Vorjahr noch zu buchen ist: AfA bzw. Privatnutzung der Anlagen und Fahrzeuge und Belege mit Datum im Vorjahr */
async function previousYearOpen(year: number, q: Db | Tx): Promise<string[]> {
  const { anlagen: pendingAssets, fahrzeuge } = await offeneAfa(year - 1, q);
  // Kalenderjahr: Versteuerung, Kleinunternehmer und Kontenrahmen wechseln zum Jahreswechsel (Umsatzsteuer)
  const [documents] = await q
    .select({ n: count() })
    .from(schema.documents)
    .where(
      and(
        ne(schema.documents.status, "gebucht"),
        gte(schema.documents.documentDate, kalenderjahrZeitraum(year - 1).von),
        lt(schema.documents.documentDate, kalenderjahrZeitraum(year).von),
        // Vorlagegrundlagen bleiben `neu` und werden nie gebucht (#3298): Sie sperren den Wechsel nicht
        sql`${schema.documents.abgelegtAm} is null and not ${inVorlageSql(schema.documents)}`,
      ),
    );
  const unbooked = documents?.n ?? 0;
  return [
    pendingAssets > 0 && `AfA für ${pendingAssets === 1 ? "eine Anlage" : `${pendingAssets} Anlagen`}`,
    fahrzeuge > 0 && `Privatnutzung für ${fahrzeuge === 1 ? "ein Fahrzeug" : `${fahrzeuge} Fahrzeuge`}`,
    unbooked > 0 && `${unbooked === 1 ? "ein Beleg" : `${unbooked} Belege`}`,
  ].filter((text): text is string => Boolean(text));
}

/**
 * Kontenrahmen, Versteuerungsart und Kleinunternehmerstatus gelten für ein ganzes Kalenderjahr (Umsatzsteuer; bei einer
 * GmbH oder UG ist der Kontenrahmen bei Bilanzierung ab der ersten Buchung fest, bei abweichendem Wirtschaftsjahr schon davor).
 * Gibt es im laufenden Jahr schon Buchungen, passen alte und neue Buchungen nicht mehr zusammen.
 * Dasselbe gilt, solange im Vorjahr noch etwas zu buchen ist (AfA zum 31.12., Dezember-Belege).
 * Beim Wechsel der Versteuerung würden offene Rechnungen zusätzlich doppelt oder gar nicht
 * angemeldet (Ist: bei Zahlung, Soll: bei Rechnung). Kleinunternehmer sperrt außerdem, solange Vorsteuer auf ihre
 * Umbuchung in dieses Jahr oder ein späteres wartet (#2201): Sie wird erst dann abziehbar, als Kleinunternehmer entfiele
 * der Abzug.
 */
export async function settingsLocks(today: string, q: Db | Tx = db, { uebernahme = false }: { uebernahme?: boolean } = {}): Promise<SettingsLocks> {
  // Kalenderjahr, siehe oben
  const year = kalenderjahr(today);
  const [entries] = await q
    .select({ n: count() })
    .from(schema.journalEntries)
    .where(gte(schema.journalEntries.date, kalenderjahrZeitraum(year).von));
  const booked = (entries?.n ?? 0) > 0;
  const [anyEntry] = await q.select({ id: schema.journalEntries.id }).from(schema.journalEntries).limit(1);
  const [anyClosing] = await q.select({ year: schema.yearClosings.year }).from(schema.yearClosings).limit(1);
  const [advance] = await q
    .select({ id: schema.invoices.id })
    .from(schema.invoices)
    .where(and(eq(schema.invoices.status, "final"), eq(schema.invoices.advanceAccounting, "deferred")))
    .limit(1);
  const [firma] = await q
    .select({
      rechtsform: schema.company.rechtsform,
      bilanzAbJahr: schema.company.bilanzAbJahr,
      bilanzEinstieg: schema.company.bilanzEinstieg,
      wirtschaftsjahrBeginn: schema.company.wirtschaftsjahrBeginn,
    })
    .from(schema.company)
    .where(eq(schema.company.id, 1));
  const previousOpen = booked ? [] : await previousYearOpen(year, q);
  const openInvoices = await openInvoiceCount(today, q);
  const yearLock = booked
    ? `Im Jahr ${year} gibt es schon Buchungen. Umstellen nur zum Jahreswechsel, bevor im neuen Jahr gebucht wird.`
    : previousOpen.length > 0
      ? `Im Jahr ${year - 1} ist noch nicht alles gebucht (${previousOpen.join(", ")}). Erst das alte Jahr abschließen, dann umstellen.`
      : null;
  // GmbH und UG tragen Bestandskonten vor; im neuen Kontenrahmen kämen die Vorträge nicht an (drizzle/0101)
  const kapgLock =
    anyEntry && firma && gewinnermittlungImJahr(firma, year) === "bilanz"
      ? "Bei Bilanzierung ist der Kontenrahmen ab der ersten Buchung fest: Die Vorträge der Bestandskonten stehen im bisherigen Kontenrahmen. Einen Wechsel stellt die Steuerberatung mit neuer Eröffnungsbilanz um."
      : null;
  return {
    kontenrahmen: kapgLock ?? (!uebernahme && firma && firma.wirtschaftsjahrBeginn !== 1 ? KONTENRAHMEN_IM_WIRTSCHAFTSJAHR : null) ?? yearLock,
    versteuerung:
      yearLock ??
      (openInvoices > 0
        ? `${openInvoices} ${openInvoices === 1 ? "Rechnung ist" : "Rechnungen sind"} noch offen. Nach einem Wechsel würde ihre Umsatzsteuer doppelt oder gar nicht angemeldet; erst ausgleichen, dann umstellen.`
        : null),
    kleinunternehmer: yearLock ?? (await vorsteuerWartetLock(year, q)),
    // Das neue Bilanzverfahren ist schon vor der ersten Zahlung festgeschrieben; es darf nicht zur EÜR wechseln (#750).
    rechtsform: anyEntry
      ? "Es gibt schon Buchungen. Die Rechtsform lässt sich nur vor der ersten Buchung festlegen."
      : advance
        ? "Es gibt eine festgeschriebene Anzahlungsanforderung. Die Rechtsform ist damit festgelegt."
        : null,
    wirtschaftsjahr:
      anyEntry || anyClosing
        ? "Es gibt schon Buchungen oder einen Jahresabschluss. Der Beginn des Wirtschaftsjahres lässt sich nur vor der ersten Buchung festlegen; eine spätere Umstellung kann Haben noch nicht."
        : null,
  };
}

/**
 * Vorsteuer, die erst mit einer Freigabe im Jahr `year` oder später abziehbar wird (Leistung im neuen Jahr, #693, § 13b),
 * steht noch auf dem Zwischenkonto; der stündliche Lauf bucht sie an ihrem Tag (#2201). Als Kleinunternehmer gibt es
 * keinen Vorsteuerabzug (§ 15 Abs. 2 Satz 1 Nr. 1 mit § 19 Abs. 1 UStG, UStAE 15.1 Abs. 6 Satz 1), die Freigabe wäre dann
 * falsch. Der Ausweg in der Meldung: stornieren und ohne abziehbare Vorsteuer neu erfassen, dann wartet nichts mehr.
 */
async function vorsteuerWartetLock(year: number, q: Db | Tx): Promise<string | null> {
  const belege = await q.transaction((tx) => wartendeVorsteuer(tx, kalenderjahrZeitraum(year).von));
  if (belege.length === 0) return null;
  return `Vorsteuer aus ${belege.length === 1 ? "dem Beleg" : `${belege.length} Belegen`} ${belege.join(", ")} wird erst im Jahr ${year} oder später abziehbar, mit der Leistung. Als Kleinunternehmer entfiele der Abzug (§ 15 Abs. 2 Satz 1 Nr. 1 mit § 19 Abs. 1 UStG, UStAE 15.1 Abs. 6); einschalten lässt es sich erst für ein Jahr, in das keine Vorsteuer mehr wartet. Wirst du zum 1. Januar Kleinunternehmer, storniere diese Belege und erfasse sie neu mit „Abziehbare Vorsteuer“ 0 %, solange der Zeitraum ihrer Buchung nicht gemeldet ist; sonst stünde der Storno im neuen Jahr.`;
}

/**
 * Beginn des Wirtschaftsjahres nach dem Speichern (#2881): abweichend nur bei GmbH und UG, sonst Januar; fehlt das Feld
 * (Einrichtung, ältere Formulare), bleibt der gespeicherte Beginn
 */
export function wirtschaftsjahrBeginnNach(current: Company, next: Pick<CompanyInput, "rechtsform" | "wirtschaftsjahrBeginn">): number {
  return isKapitalgesellschaft(next.rechtsform) ? (next.wirtschaftsjahrBeginn ?? current.wirtschaftsjahrBeginn) : 1;
}

/**
 * Ist ein abweichendes Wirtschaftsjahr gespeichert, bleibt der Kontenrahmen, auch vor der ersten Buchung (#2881, wie in
 * #2880 besprochen). Zusammen mit dem Beginn in den Firmendaten festlegen geht. Die Übernahme einer Einstellungsdatei
 * (`uebernahme`) überschreibt die Firmendaten einer Instanz ohne Buchung ganz (#488) und bekommt die Sperre nicht.
 */
const KONTENRAHMEN_IM_WIRTSCHAFTSJAHR =
  "Bei abweichendem Wirtschaftsjahr lässt sich der Kontenrahmen nicht wechseln: Ein Wechsel ginge nur zum Beginn eines Wirtschaftsjahres, und den kann Haben noch nicht. Vor der ersten Buchung erst den Beginn des Wirtschaftsjahres auf Januar stellen.";

/** Fehlermeldung, wenn die Eingabe eine gesperrte Einstellung ändert */
export function lockedChange(
  current: Company,
  next: Pick<CompanyInput, "kontenrahmen" | "versteuerung" | "kleinunternehmer" | "rechtsform" | "wirtschaftsjahrBeginn">,
  locks: SettingsLocks,
): string | null {
  if (next.kontenrahmen !== current.kontenrahmen && locks.kontenrahmen) return `Kontenrahmen: ${locks.kontenrahmen}`;
  if (next.versteuerung !== current.versteuerung && locks.versteuerung) return `Versteuerung: ${locks.versteuerung}`;
  if (next.kleinunternehmer && !current.kleinunternehmer && locks.kleinunternehmer) return `Kleinunternehmer: ${locks.kleinunternehmer}`;
  if (!rechtsformBuchungsgleich(current.rechtsform, next.rechtsform) && locks.rechtsform) return `Rechtsform: ${locks.rechtsform}`;
  if (wirtschaftsjahrBeginnNach(current, next) !== current.wirtschaftsjahrBeginn && locks.wirtschaftsjahr)
    return `Beginn des Wirtschaftsjahres: ${locks.wirtschaftsjahr}`;
  return null;
}

/**
 * Firmendaten speichern. Prüfung und Speichern laufen in einer Transaktion mit gesperrter Firmenzeile, damit jeder
 * Zugang (Oberfläche, später eine API oder der Scheduler) dieselbe Sperre bekommt. Den Kern der Jahressperre prüft
 * zusätzlich die Datenbank (drizzle/0065), auch für Änderungen an Haben vorbei.
 */
/**
 * Automatischer Abruf des Basiszinssatzes: ohne Angabe bleibt der Haken, wie er war. Wer den Satz von Hand ändert, hebt
 * die Bestätigung durch die Bundesbank auf; der nächste Abruf prüft neu.
 */
function keptBaseRateState(current: Company, input: CompanyInput): Company["dunning"] {
  return {
    ...input.dunning,
    autoBaseRate: input.dunning.autoBaseRate ?? current.dunning.autoBaseRate ?? false,
    baseRateSince: input.dunning.baseRate === current.dunning.baseRate ? (current.dunning.baseRateSince ?? null) : null,
  };
}

export async function saveCompany(actor: string, input: CompanyInput, today: string): Promise<void> {
  await withActor(actor, (tx) => saveCompanyIn(tx, input, today));
}

/**
 * saveCompany in der Transaktion des Aufrufers, etwa für die Übernahme der Einstellungen aus einer anderen Instanz (#488).
 * `bewusst: false` nur dort, wo die Firmendaten in der alten Instanz nie bewusst gespeichert waren: Dann bleiben
 * Zeitpunkt und offene Fragen, wie sie sind, und Haben trägt keine Bestätigung ein, die niemand gegeben hat.
 */
export async function saveCompanyIn(
  tx: Tx,
  input: CompanyInput,
  today: string,
  { bewusst = true, altbestand = false, uebernahme = false }: { bewusst?: boolean; altbestand?: boolean; uebernahme?: boolean } = {},
): Promise<void> {
  if (input.foundedOn && input.foundedOn > today) {
    throw new UserError("Das Gründungsdatum darf nicht in der Zukunft liegen.");
  }
  await loadCompany(tx);
  // Dieselbe IBAN als Standard und als weiteres Zahlungskonto wäre in der Auswahl nicht zu unterscheiden (#1887)
  const weiteres = input.iban ? await loadBankverbindung(tx, await bankverbindungNachIban(tx, input.iban)) : null;
  if (weiteres) {
    throw new UserError(`Diese IBAN steht schon als weiteres Zahlungskonto „${weiteres.bezeichnung}“; lösche es dort zuerst.`, { felder: ["iban"] });
  }
  const [current] = await tx.select().from(schema.company).where(eq(schema.company.id, 1)).for("update");
  // IBAN wie beim Zahlungskonto prüfen (ISO 13616, Prüfziffer): Eine alte ungültige blockt nur, wenn jemand sie neu
  // eintippt (wie die PLZ am Kontakt, #914). `altbestand` steht bei der Übernahme (#488): Alte Instanzen haben die
  // Prüfziffer nie geprüft, und gegen den Stand der neuen Instanz ist der Wert immer „neu“ — dort prüft companySchema
  // nur die Form, so wie es alte Instanzen immer schon getan hat.
  if (!altbestand && compactIban(current!.iban) !== compactIban(input.iban)) {
    const problem = ibanProblem(input.iban);
    if (problem) throw new UserError(problem, { felder: ["iban"] });
  }
  const locked = lockedChange(current!, input, await settingsLocks(today, tx, { uebernahme }));
  if (locked) throw new UserError(locked);
  const regelbesteuerungAb = regelbesteuerungAbNach(current!, input);
  const problem = await regelbesteuerungAbProblem(tx, current!, regelbesteuerungAb, today);
  if (problem) throw new UserError(problem, { felder: ["regelbesteuerungAb"] });
  await tx
    .update(schema.company)
    .set({
      ...input,
      wirtschaftsjahrBeginn: wirtschaftsjahrBeginnNach(current!, input),
      regelbesteuerungAb,
      dunning: keptBaseRateState(current!, input),
      ...(bewusst ? { companySavedAt: sql`clock_timestamp()` } : {}),
      updatedAt: new Date(),
    })
    .where(eq(schema.company.id, 1));
  // Wer die Firmendaten speichert, hat Rechtsform und Kleinunternehmer selbst entschieden: Die Übersicht erinnert nicht mehr (#266)
  if (bewusst) await offeneFragenErledigt(tx);
}
