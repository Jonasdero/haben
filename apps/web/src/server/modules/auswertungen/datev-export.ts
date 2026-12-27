import { UserError } from "../../errors.ts";
import {
  ACCOUNTS,
  addDays,
  germanDay,
  kalenderjahr,
  PERSONENKONTO_LABEL,
  personenkontenBetroffen,
  personenkontenIm,
  personenkontoProblem,
  sammelkreditorBetroffen,
  wirtschaftsjahrZu,
} from "@haben/core";
import { aufSammelkreditor, buildDatevBuchungsstapel, type DatevExportEntry, personenkontenEinsetzen } from "@haben/import";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { ledgerRange } from "../buchhaltung/index.ts";
import {
  type Company,
  loadCompany,
  lockContacts,
  lockLedgerAccounts,
  personenkontoKey,
  sammelkreditorFreihalten,
  sammelkreditorVergeben,
  vergibPersonenkonten,
  wirtschaftsjahrEinstellung,
} from "../stammdaten/index.ts";
import { ReadOnlyError, withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { darf, type Rolle } from "../../../lib/rollen.ts";
import { datevVorgaenge } from "./datev-vorgaenge.ts";
import { DatevExportError, datevJournal, exportZeilen, zeilenJeBuchung } from "./datev-journal.ts";

/** DATEV-Buchungsstapel eines Jahres für die Steuerberatung */

export { DatevExportError };

export const datevNumbersSchema = z.object({
  beraterNr: z
    .string()
    .trim()
    .regex(/^\d{4,7}$/, "Die Beraternummer hat 4 bis 7 Ziffern."),
  mandantNr: z
    .string()
    .trim()
    .regex(/^\d{1,5}$/, "Die Mandantennummer hat 1 bis 5 Ziffern."),
  /** DATEV-Personenkonten ab diesem Jahr (#327); null = Sammelkonten, fehlt = unverändert */
  personenkontenAb: z.optional(z.nullable(z.number().int().min(2000, "Jahr zwischen 2000 und 2100").max(2100, "Jahr zwischen 2000 und 2100"))),
  /** Sammelkreditor für Belege ohne Lieferant (#1439); null = solche Belege lehnt der Export ab, fehlt = unverändert */
  sammelkreditor: z.optional(z.nullable(z.number().int())),
  /** Personenkonten aus Kunden- und Lieferantennummer vergeben (#4174); fehlt = unverändert */
  personenkontoAusNummer: z.optional(z.boolean()),
  /** Bestätigt, dass die Änderung schon gebuchte Jahre bis heute betrifft */
  bestaetigt: z.boolean().optional(),
});

/** Berater- und Mandantennummer mit Kontenrahmen und gebuchten Jahren für die Karte DATEV-Export der Einstellungen */
export async function datevNumbers(now = new Date()) {
  const company = await loadCompany();
  return {
    /** Laufendes Wirtschaftsjahr; bis dahin zählen gebuchte Jahre für die Bestätigung */
    aktuellesJahr: wirtschaftsjahrZu(germanDay(now), wirtschaftsjahrEinstellung(company)).jahr,
    beraterNr: company.datevBeraterNr,
    mandantNr: company.datevMandantNr,
    kontenrahmen: company.kontenrahmen,
    personenkontenAb: company.datevPersonenkontenAb,
    sammelkreditor: company.datevSammelkreditor,
    personenkontoAusNummer: company.datevPersonenkontoAusNummer,
    gebuchteJahre: await gebuchteJahre(),
    /** Jahre mit Storno-Paaren ohne Lieferanten; für die Bestätigung beim ersten Eintragen des Sammelkreditors */
    stornoJahre: await stornoOhneLieferantJahre(),
  };
}

/** Wirtschaftsjahre mit Buchungen; für die Bestätigung beim Schalter „DATEV-Personenkonten“ */
export async function gebuchteJahre(): Promise<number[]> {
  const rows = await db.selectDistinct({ year: sql<number>`haben_wirtschaftsjahr(${schema.journalEntries.date})` }).from(schema.journalEntries);
  return rows.map((r) => r.year).sort((a, b) => a - b);
}

/**
 * Wirtschaftsjahre mit Buchung oder Storno eines stornierten Belegs ohne Lieferanten aus den Kontakten, auch mit einer
 * aufgehobenen Zahlung dazu (Storno-Paar). Ohne Sammelkreditor stehen sie auf dem Sammelkonto (#452), mit ihm auf ihm
 * (#1439); das erste Eintragen ändert also deren Stapel. Dieselbe Bedingung wie im Export (aufSammelkreditor).
 */
export async function stornoOhneLieferantJahre(): Promise<number[]> {
  const j = schema.journalEntries;
  const entries = await db
    .select({ id: j.id, sourceType: j.sourceType, sourceId: j.sourceId, kontenrahmen: j.kontenrahmen, year: sql<number>`haben_wirtschaftsjahr(${j.date})` })
    .from(j)
    .where(and(ne(j.sourceType, "eroeffnung"), sql`(${j.reversesId} is not null or exists (select 1 from journal_entries r where r.reverses_id = ${j.id}))`));
  if (entries.length === 0) return [];
  const byEntry = await zeilenJeBuchung(entries);
  const vorgaenge = await datevVorgaenge(entries);
  const jahre = new Set<number>();
  for (const e of entries) {
    const vorgang = vorgaenge.get(e.sourceId);
    if (!vorgang || vorgang.inEroeffnung) continue;
    const zeilen = exportZeilen(e.kontenrahmen, byEntry.get(e.id) ?? []);
    if (aufSammelkreditor(zeilen, vorgang.bezug, ACCOUNTS[e.kontenrahmen])) jahre.add(Number(e.year));
  }
  return [...jahre].sort((a, b) => a - b);
}

const jahreText = (years: number[]) =>
  years.length === 1 ? `den Buchungsstapel für ${years[0]}` : `die Buchungsstapel für ${years.slice(0, -1).join(", ")} und ${years.at(-1)}`;

export async function saveDatevNumbers(actor: string, input: z.input<typeof datevNumbersSchema>, now = new Date()): Promise<void> {
  const { beraterNr, mandantNr, personenkontenAb, sammelkreditor, personenkontoAusNummer, bestaetigt } = datevNumbersSchema.parse(input);
  const bereich = sammelkreditor == null ? null : personenkontoProblem("kreditor", sammelkreditor);
  if (bereich) throw new DatevExportError(bereich, { felder: ["sammelkreditor"] });
  const company = await loadCompany();
  // Ohne Personenkonten ist das Feld ausgeblendet: keine neue Nummer freihalten; ein gespeicherter bleibt, leeren geht
  const ab = personenkontenAb === undefined ? company.datevPersonenkontenAb : personenkontenAb;
  if (ab === null && sammelkreditor != null && sammelkreditor !== company.datevSammelkreditor) {
    throw new DatevExportError("Den Sammelkreditor gibt es nur mit DATEV-Personenkonten; wähle dafür zuerst ein Jahr.");
  }
  const years = await betroffeneJahre(company, { personenkontenAb, sammelkreditor }, now);
  if (years.length > 0 && !bestaetigt) {
    throw new DatevExportError(
      `Die Änderung betrifft ${jahreText(years)}, der schon Buchungen ${years.length === 1 ? "hat" : "haben"}. Ein schon an die Steuerberatung gegebener Stapel sieht danach anders aus; bestätige das ausdrücklich.`,
    );
  }
  await withActor(actor, async (tx) => {
    if (sammelkreditor != null && sammelkreditor !== company.datevSammelkreditor) await sammelkreditorSetzen(tx, sammelkreditor);
    await tx
      .update(schema.company)
      .set({
        datevBeraterNr: beraterNr,
        datevMandantNr: mandantNr,
        ...(personenkontenAb === undefined ? {} : { datevPersonenkontenAb: personenkontenAb }),
        ...(sammelkreditor === undefined ? {} : { datevSammelkreditor: sammelkreditor }),
        ...(personenkontoAusNummer === undefined ? {} : { datevPersonenkontoAusNummer: personenkontoAusNummer }),
      })
      .where(eq(schema.company.id, 1));
  });
}

/**
 * Gebuchte Jahre bis heute, deren Stapel die Änderung anders aussehen ließe: beim Schalter „DATEV-Personenkonten“ und beim
 * Sammelkreditor (#1439), dort nach dem bisherigen Schalter, mit dem ein abgegebener Stapel entstand; beim ersten Eintragen
 * nur Jahre mit Storno-Paaren ohne Lieferanten
 */
async function betroffeneJahre(
  company: { datevPersonenkontenAb: number | null; datevSammelkreditor: number | null } & Parameters<typeof wirtschaftsjahrEinstellung>[0],
  neu: { personenkontenAb?: number | null; sammelkreditor?: number | null },
  now: Date,
): Promise<number[]> {
  if (neu.personenkontenAb === undefined && neu.sammelkreditor === undefined) return [];
  const heute = wirtschaftsjahrZu(germanDay(now), wirtschaftsjahrEinstellung(company)).jahr;
  const gebucht = await gebuchteJahre();
  const ab = company.datevPersonenkontenAb;
  return [
    ...new Set([
      ...(neu.personenkontenAb === undefined ? [] : personenkontenBetroffen(ab, neu.personenkontenAb, gebucht, heute)),
      ...(neu.sammelkreditor === undefined
        ? []
        : sammelkreditorBetroffen(
            company.datevSammelkreditor,
            neu.sammelkreditor,
            ab,
            gebucht,
            heute,
            company.datevSammelkreditor === null && neu.sammelkreditor !== null ? await stornoOhneLieferantJahre() : [],
          )),
    ]),
  ].sort((a, b) => a - b);
}

/**
 * Neuer Sammelkreditor (#1439): nur eine Nummer, die nie an einem Kontakt stand, nicht freigehalten ist und auf die keine
 * Buchung geht; danach freigehalten, auch wenn die Einstellung später wechselt. Unter der Sperre der Firmenzeile wie die
 * Vergabe, damit sie nicht gleichzeitig an einen Kontakt geht.
 */
async function sammelkreditorSetzen(tx: Tx, nr: number): Promise<void> {
  await lockLedgerAccounts(tx);
  const vergeben = await sammelkreditorVergeben(tx, nr);
  if (vergeben) throw new DatevExportError(vergeben, { felder: ["sammelkreditor"] });
  await sammelkreditorFreihalten(tx, nr);
}

/** Höchstens so viele Vorgänge nennt die Ablehnung, damit die Meldung lesbar bleibt */
const MAX_PROBLEME = 30;

function personenkontenProblem(probleme: string[]): DatevExportError {
  const shown = probleme.slice(0, MAX_PROBLEME).map((p) => `- ${p}`);
  if (probleme.length > MAX_PROBLEME) shown.push(`- und ${probleme.length - MAX_PROBLEME} weitere`);
  return new DatevExportError(
    ["Für die Personenkonten fehlen Angaben. Ordne den Vorgängen einen Kontakt zu bzw. trage am Kontakt die Nummer ein:", ...shown].join("\n"),
  );
}

/** Wer exportiert; festschreiben darf nur eine Rolle mit Zugriff „inhaber“ */
export interface DatevExporteur {
  id: string;
  role: Rolle;
}

/**
 * Mit Personenkonten (Schalter in den Firmendaten) hält der Export fest, welche Nummern er geschrieben hat; ab dann sind
 * sie am Kontakt fest (datev_personenkonten, Trigger in 0172). Neue Nummern festschreiben darf nur der Inhaber; wer nur
 * lesen darf, bekommt den Stapel, solange alle Nummern darin schon festgeschrieben sind, und schreibt dabei nichts (#452).
 */
export async function datevExport(
  year: number,
  now = new Date(),
  exporteur?: DatevExporteur,
  /** Monat „m3“ oder Quartal „q1“ im Wirtschaftsjahr wie in der Saldenliste; fehlt = das ganze Jahr */
  zeitraum?: string,
): Promise<{ bytes: Uint8Array; filename: string; bookings: number; warnings: string[] }> {
  const company = await loadCompany();
  if (!company.datevBeraterNr || !company.datevMandantNr) throw new DatevExportError("Berater- und Mandantennummer fehlen.");
  const { journal, header, key } = await grundlage(company, year, now, zeitraum);
  const { kontenrahmen } = header;
  let exportEntries: DatevExportEntry[] = journal;
  let verwendet: { rolle: "debitor" | "kreditor"; nummer: number }[] = [];
  if (personenkontenIm(company.datevPersonenkontenAb, year)) {
    const { forderungen, verbindlichkeiten } = ACCOUNTS[kontenrahmen];
    const sammelkonto = { debitor: forderungen, kreditor: verbindlichkeiten } as const;
    // Fehlende Nummern vergeben, aber nur für Kontakte, deren Buchungen ein Sammelkonto berühren und nicht wie die
    // Eröffnung dort bleiben
    const fehlend = journal.flatMap((e) =>
      !e.eroeffnung && e.contactId && e.bezug?.kontakt?.nummer === null && e.lines.some((l) => l.account === sammelkonto[e.bezug!.rolle])
        ? [{ contactId: e.contactId, rolle: e.bezug.rolle }]
        : [],
    );
    // Vergeben schreibt wie das Festschreiben, deshalb nur durch den Inhaber (#452)
    if (fehlend.length > 0 && (!exporteur || !darf(exporteur.role, "inhaber"))) throw ohneNummer(journal, fehlend);
    const vergeben = fehlend.length > 0 ? await vergibFuerExport(exporteur!.id, fehlend) : new Map<string, number>();
    for (const e of journal) {
      const nummer = e.contactId && e.bezug?.kontakt ? vergeben.get(personenkontoKey(e.contactId, e.bezug.rolle)) : undefined;
      if (nummer !== undefined && e.bezug?.kontakt) e.bezug = { ...e.bezug, kontakt: { ...e.bezug.kontakt, nummer } };
    }
    const result = personenkontenEinsetzen(journal, { forderungen, verbindlichkeiten }, company.datevSammelkreditor);
    if ("probleme" in result) throw personenkontenProblem(result.probleme);
    exportEntries = result.entries;
    verwendet = result.verwendet;
  }
  const { bytes, rows, warnings } = buildDatevBuchungsstapel(
    { ...header, beraterNr: company.datevBeraterNr, mandantNr: company.datevMandantNr },
    exportEntries,
  );
  if (verwendet.length > 0) await festschreiben(exporteur, verwendet, year);
  return { bytes, filename: `EXTF_Buchungsstapel_${key}.csv`, bookings: rows.length, warnings };
}

/** Ablehnung für jemanden ohne Recht zum Vergeben: welche Kontakte noch keine Nummer haben */
function ohneNummer(
  journal: readonly { contactId: string | null; bezug: { kontakt: { name: string } | null } | null }[],
  fehlend: readonly { contactId: string; rolle: "debitor" | "kreditor" }[],
): DatevExportError {
  const namen = new Map(journal.flatMap((e) => (e.contactId && e.bezug?.kontakt ? [[e.contactId, e.bezug.kontakt.name] as const] : [])));
  const liste = [...new Set(fehlend.map((f) => `${PERSONENKONTO_LABEL[f.rolle]} für ${namen.get(f.contactId) ?? "einen Kontakt"}`))].join(", ");
  return new DatevExportError(
    `Der erste Export mit neuen Personenkonten muss vom Inhaber kommen, weil er fehlende Nummern vergibt und festschreibt. Noch ohne Nummer: ${liste}.`,
  );
}

/** Vergabe für den Export; ein voller Bereich kommt als DatevExportError, damit der Download die Meldung zeigt statt eines 500 */
async function vergibFuerExport(actor: string, fehlend: Parameters<typeof vergibPersonenkonten>[1]): Promise<Map<string, number>> {
  try {
    return await vergibPersonenkonten(actor, fehlend);
  } catch (error) {
    if (error instanceof UserError && !(error instanceof ReadOnlyError)) throw new DatevExportError(error.message);
    throw error;
  }
}

/**
 * Exportierte Nummern festhalten, je Kontakt und Rolle einmal; der Trigger prüft, dass die Nummer noch am Kontakt steht.
 * Sind alle schon festgeschrieben, schreibt der Export nichts; sonst nur, wenn er vom Inhaber kommt.
 */
async function festschreiben(
  exporteur: DatevExporteur | undefined,
  verwendet: { rolle: "debitor" | "kreditor"; nummer: number }[],
  year: number,
): Promise<void> {
  const neu: { contactId: string; name: string; rolle: "debitor" | "kreditor"; nummer: number }[] = [];
  for (const rolle of ["debitor", "kreditor"] as const) {
    const nummern = verwendet.filter((v) => v.rolle === rolle).map((v) => v.nummer);
    if (nummern.length === 0) continue;
    const column = rolle === "debitor" ? schema.contacts.debitorNr : schema.contacts.kreditorNr;
    const owners = await db
      .select({ contactId: schema.contacts.id, name: schema.contacts.name, nummer: column })
      .from(schema.contacts)
      .where(inArray(column, nummern));
    const fest = new Set(
      (
        await db
          .select({ nummer: schema.datevPersonenkonten.nummer })
          .from(schema.datevPersonenkonten)
          .where(and(eq(schema.datevPersonenkonten.rolle, rolle), inArray(schema.datevPersonenkonten.nummer, nummern)))
      ).map((r) => r.nummer),
    );
    neu.push(...owners.filter((o) => o.nummer !== null && !fest.has(o.nummer)).map((o) => ({ ...o, rolle, nummer: o.nummer! })));
  }
  if (neu.length === 0) return;
  if (!exporteur || !darf(exporteur.role, "inhaber")) {
    const liste = neu.map((n) => `${PERSONENKONTO_LABEL[n.rolle]} ${n.nummer} (${n.name})`).join(", ");
    throw new DatevExportError(
      `Der erste Export mit neuen Personenkonten muss vom Inhaber kommen, weil er die Nummern festschreibt. Noch nicht festgeschrieben: ${liste}.`,
    );
  }
  await withActor(exporteur.id, async (tx) => {
    // Der Fremdschlüssel sperrt die Kontakte erst je Zeile, ab der zweiten mit gehaltener Audit-Kette (#4049)
    await lockContacts(
      tx,
      neu.map((n) => n.contactId),
    );
    await tx
      .insert(schema.datevPersonenkonten)
      .values(neu.map((n) => ({ contactId: n.contactId, rolle: n.rolle, nummer: n.nummer, jahr: year })))
      .onConflictDoNothing();
  });
}

async function grundlage(company: Company, year: number, now: Date, zeitraum?: string) {
  const einstellung = wirtschaftsjahrEinstellung(company);
  const { from: start, to: end } = ledgerRange(einstellung, year, zeitraum);
  // Ein Monat heißt nach seinem Kalendermonat, ein Quartal nach dem Wirtschaftsjahr, in dem es liegt
  const key = zeitraum?.startsWith("m") ? start.slice(0, 7) : zeitraum ? `${year}-Q${zeitraum.slice(1)}` : String(year);
  // DATEV Dok.-Nr. 1003221 (Felder 15/16): Datum vom/bis einschließlich; letzter Tag des Zeitraums ist der Vortag von `end`
  const dateTo = addDays(end, -1);
  const { kontenrahmen, journal } = await datevJournal(year, start, end, company.kontenrahmen);
  return {
    key,
    journal,
    header: {
      // DATEV Dok.-Nr. 1003221 (Feld 13) WJ-Beginn: erster Tag des Wirtschaftsjahres, auch beim Export eines Monats
      fiscalYearStart: ledgerRange(einstellung, year).from,
      dateFrom: start,
      dateTo,
      description: `Haben ${key}`,
      kontenrahmen,
      createdAt: now,
    },
  };
}

/** Nur für das Backup. Bei einer einzigen fehlenden oder noch veränderlichen Nummer bleibt das ganze Jahr auf Sammelkonten. */
export async function datevBackup(kalenderJahr: number, now: Date) {
  const company = await loadCompany();
  // Bei abweichendem Beginn braucht die Kanzlei auch den Stapel des bereits laufenden, erst nächstes Jahr endenden Wirtschaftsjahrs.
  const heute = germanDay(now);
  const year = wirtschaftsjahrZu(heute, wirtschaftsjahrEinstellung(company)).jahr - (kalenderjahr(heute) - kalenderJahr);
  const { journal, header } = await grundlage(company, year, now);
  const hinweise = [`DATEV-Buchungsstapel für das Wirtschaftsjahr vom ${header.dateFrom} bis ${header.dateTo} (Windows-1252).`];
  if (!company.datevBeraterNr) hinweise.push("Platzhalter 1000 vor dem Import durch die Beraternummer ersetzen.");
  if (!company.datevMandantNr) hinweise.push("Platzhalter 1 vor dem Import durch die Mandantennummer ersetzen.");
  const personen = personenkontenIm(company.datevPersonenkontenAb, year) ? await festeKonten(journal, header.kontenrahmen) : undefined;
  if (personen === null) hinweise.push("Es fehlen festgeschriebene Personenkonten. Für das ganze Jahr gelten die Sammelkonten.");
  const { bytes, warnings } = buildDatevBuchungsstapel(
    { ...header, beraterNr: company.datevBeraterNr || "1000", mandantNr: company.datevMandantNr || "1" },
    personen ?? journal,
  );
  return { bytes, hinweise: [...hinweise, ...warnings] };
}

async function festeKonten(journal: Awaited<ReturnType<typeof datevJournal>>["journal"], rahmen: keyof typeof ACCOUNTS) {
  const result = personenkontenEinsetzen(journal, ACCOUNTS[rahmen]);
  if ("probleme" in result) return null;
  const t = schema.datevPersonenkonten;
  const fest = await db.select({ contactId: t.contactId, rolle: t.rolle, nummer: t.nummer }).from(t);
  const nummern = new Map(fest.map((n) => [personenkontoKey(n.contactId, n.rolle), n.nummer]));
  // Auch bei einem Storno-Paar darf der Backup-Stapel keine ungesicherte Nummer enthalten (#1093).
  // DATEV-Kontenrahmen 2026, SKR03 (Art.-Nr. 11174) und SKR04 (11175), Sammelkonten S 1400/1600 bzw. S 1200/3300.
  const { forderungen, verbindlichkeiten } = ACCOUNTS[rahmen];
  for (const e of journal) {
    if (e.eroeffnung || !e.lines.some((l) => l.account === forderungen || l.account === verbindlichkeiten)) continue;
    if (!e.contactId || !e.bezug?.kontakt || nummern.get(personenkontoKey(e.contactId, e.bezug.rolle)) !== e.bezug.kontakt.nummer) return null;
  }
  return result.entries;
}
