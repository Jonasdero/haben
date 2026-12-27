import { reportInternalError, isUniqueViolation, userMessage } from "../../errors.ts";
import {
  invoiceRecurrenceDueDate,
  invoiceRecurrenceSchedule,
  RECURRING_CALENDAR_ERROR,
  RECURRING_DUE_DATE_ERROR,
  RECURRENCE_KEYS,
  type Recurrence,
  recurrenceParts,
} from "@haben/core";
import { and, asc, desc, eq, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { ohneEuKunde } from "../../../lib/eu-kunde.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { hatKostenstellenwahl, pruefeVorlagenKostenstellen } from "./recurring-cost-centers.ts";
import { pflichtfeldIssues } from "./pflichtfeld-pruefung.ts";
import { planRecurringRun } from "./recurring-schedule.ts";
import { recurringInputSchema, type recurringPatchSchema, type RecurringInput } from "./recurring-schema.ts";
import { rechnungenZurVorlage } from "./recurring-termin.ts";
import { contactPersonProblem, contactRoleProblem, loadCompany, markenprofilProblem } from "../stammdaten/index.ts";
import { effectivePriceMode } from "./draft-schema.ts";
import { removeFiles, unusedFiles } from "./attachment-store.ts";
import { finalizeInvoice } from "./invoice-finalize.ts";
import { sendInvoiceMailWithTemplate } from "./invoice-mail.ts";
import { createRecurringDraft, recurringAttachmentFiles } from "./recurring-attachments.ts";
import { RecurringChanged, RecurringConflict, RecurringError } from "./recurring-error.ts";
import { MailError } from "../mail/index.ts";
import { outgoingTaxColumns } from "./tax-details.ts";
import type { UmsatzStand } from "./umsatzgrenze.ts";

export { invoiceForDate } from "./recurring-invoice-for-date.ts";
export { RecurringConflict, RecurringError } from "./recurring-error.ts";
export { recurringInputSchema, type RecurringInput } from "./recurring-schema.ts";

export type RecurringInvoice = typeof schema.recurringInvoices.$inferSelect;

/** Wer die Rechnungen eines Laufs im Audit-Log angelegt hat */
export const RECURRING_ACTOR = "system:wiederkehrend";

const isoDate = z.iso.date();

function checkDates(nextDate: string, endDate: string | null) {
  if (endDate && endDate < nextDate) throw new RecurringError("Das Enddatum liegt vor dem nächsten Termin.");
}

function checkCalendar({ nextDate, recurrence, servicePeriod }: Pick<RecurringInput, "nextDate" | "recurrence" | "servicePeriod">) {
  if (!invoiceRecurrenceSchedule(nextDate, recurrence, servicePeriod)?.nextDate) {
    throw new RecurringError(RECURRING_CALENDAR_ERROR, { felder: ["recurrence"] });
  }
}

function checkDueDate({ nextDate, paymentTermDays }: Pick<RecurringInput, "nextDate" | "paymentTermDays">) {
  // Am Jahresende gibt es keine landesspezifischen Feiertage, die über die Kalendergrenze verschieben.
  if (!invoiceRecurrenceDueDate(nextDate, paymentTermDays, null)) {
    throw new RecurringError(RECURRING_DUE_DATE_ERROR, { felder: ["paymentTermDays"] });
  }
}

function values(raw: RecurringInput) {
  const input = recurringInputSchema.parse(raw);
  checkDates(input.nextDate, input.endDate);
  checkCalendar(input);
  checkDueDate(input);
  return {
    ...input,
    ...outgoingTaxColumns(input),
    priceMode: effectivePriceMode(input),
    sendByMail: input.mode === "festschreiben" && input.sendByMail,
    anchorDay: Number(input.nextDate.slice(8, 10)),
    updatedAt: new Date(),
  };
}

/** Vorlagen mit Name und Markenprofil des Kunden; mit `id` nur diese. Bei gleichem Termin nach Namen und id, sonst hinge die Reihenfolge an der Tabelle */
export async function listRecurring(id?: string) {
  const r = schema.recurringInvoices;
  return db
    .select({ recurring: r, contactName: schema.contacts.name, contactLetterheadProfileId: schema.contacts.letterheadProfileId })
    .from(r)
    .innerJoin(schema.contacts, eq(schema.contacts.id, r.contactId))
    .where(id ? eq(r.id, id) : undefined)
    .orderBy(desc(r.active), asc(r.nextDate), asc(r.name), asc(r.id));
}

export async function getRecurring(id: string) {
  const [recurring] = await db.select().from(schema.recurringInvoices).where(eq(schema.recurringInvoices.id, id));
  if (!recurring) return null;
  const invoices = await db
    .select({
      id: schema.invoices.id,
      number: schema.invoices.number,
      status: schema.invoices.status,
      issueDate: schema.invoices.issueDate,
      gross: schema.invoices.gross,
      recurringDate: schema.invoices.recurringDate,
    })
    .from(schema.invoices)
    .where(eq(schema.invoices.recurringId, id))
    .orderBy(desc(schema.invoices.recurringDate));
  return { recurring, invoices };
}

/** Vorlagen gehören zu Kunden; ein Lieferant oder ein unbekannter Kontakt passt nicht */
async function checkCustomer(tx: Tx, contactId: string) {
  const problem = await contactRoleProblem(tx, contactId, "kunde");
  if (problem) throw new RecurringError(problem);
}

/** Ein gewähltes Markenprofil muss es geben (#245) */
async function checkProfil(tx: Tx, profil: string | null | undefined) {
  const problem = await markenprofilProblem(tx, profil);
  if (problem) throw new RecurringError(problem, { felder: ["letterheadProfileId"] });
}

/** Ein gewählter Ansprechpartner gehört zum Kunden und ist aktiv; `bisher` darf inzwischen deaktiviert sein (#3465) */
async function checkAnsprechpartner(tx: Tx, contactId: string, person: string | null | undefined, bisher: string | null = null) {
  const problem = await contactPersonProblem(tx, contactId, person ?? null, bisher);
  if (problem) throw new RecurringError(problem, { felder: ["contactPersonId"] });
}

/** Zum Festschreiben braucht jede Position ihre Pflichtfelder (#1142), sonst bliebe jede Rechnung daraus als Entwurf stehen */
async function checkPflichtfelder(tx: Tx, { active, mode, lines, groupedNumbering }: Pick<RecurringInvoice, "active" | "mode" | "lines" | "groupedNumbering">) {
  if (!active || mode !== "festschreiben") return;
  const issues = await pflichtfeldIssues(tx, lines, groupedNumbering);
  if (issues.length > 0) throw new RecurringError(`${issues.join(", ")}.`, { felder: ["lines"] });
}

export async function createRecurring(actor: string, input: RecurringInput): Promise<RecurringInvoice> {
  return withActor(actor, async (tx) => {
    const row = values(input);
    await checkCustomer(tx, row.contactId);
    await checkProfil(tx, row.letterheadProfileId);
    await checkAnsprechpartner(tx, row.contactId, row.contactPersonId);
    await pruefeVorlagenKostenstellen(tx, row.lines);
    await checkPflichtfelder(tx, row);
    const [created] = await tx.insert(schema.recurringInvoices).values(row).returning();
    return created!;
  });
}

export async function updateRecurring(actor: string, id: string, input: RecurringInput): Promise<RecurringInvoice> {
  const row = { ...values(input), lastError: null };
  const updated = await saveRecurringUpdate(actor, id, () => row);
  if (!updated) throw new RecurringError("Vorlage nicht gefunden.");
  return updated;
}

export function patchPausedRecurring(actor: string, id: string, input: z.output<typeof recurringPatchSchema>) {
  return saveRecurringUpdate(actor, id, (previous) => {
    if (previous.active) throw new RecurringConflict("Aktivierte Vorlagen lassen sich nur in Haben ändern.");
    if (input.lines && hatKostenstellenwahl(previous.lines)) {
      throw new RecurringError("Die REST-API überträgt keine Kostenstellen. Bearbeite die Positionen dieser Vorlage in Haben.");
    }
    if (input.nextDate !== undefined || input.endDate !== undefined) {
      checkDates(input.nextDate ?? previous.nextDate, input.endDate === undefined ? previous.endDate : input.endDate);
    }
    const taxChanged = input.taxTreatment !== undefined || input.taxDetails !== undefined || input.exemptionReason !== undefined;
    const contactId = input.contactId?.toLowerCase();
    const neuerKunde = contactId !== undefined && contactId !== previous.contactId;
    const patched = { ...previous, ...(neuerKunde ? { taxDetails: ohneEuKunde(previous.taxDetails) } : {}), ...input };
    if (input.nextDate !== undefined || input.recurrence !== undefined || input.servicePeriod !== undefined) checkCalendar(patched);
    if (input.nextDate !== undefined || input.paymentTermDays !== undefined) checkDueDate(patched);
    return {
      ...input,
      ...(taxChanged || neuerKunde ? outgoingTaxColumns(patched) : {}),
      ...(input.priceMode !== undefined || input.taxTreatment !== undefined ? { priceMode: effectivePriceMode(patched) } : {}),
      ...(contactId !== undefined ? { contactId } : {}),
      // Der Ansprechpartner gehört zum bisherigen Kunden (#3465), ebenso die Antwort zum Privatkunden im EU-Ausland (#3656)
      ...(neuerKunde ? { contactPersonId: null } : {}),
    };
  });
}

async function saveRecurringUpdate(actor: string, id: string, changes: (previous: RecurringInvoice) => Partial<typeof schema.recurringInvoices.$inferInsert>) {
  return withActor(actor, async (tx) => {
    const [previous] = await tx.select().from(schema.recurringInvoices).where(eq(schema.recurringInvoices.id, id)).for("update");
    if (!previous) return null;
    const row = changes(previous);
    if (Object.keys(row).length === 0) return previous;
    // Nur ein neuer Kunde wird geprüft: ein Kontakt, der inzwischen kein Kunde mehr ist, bleibt an der Vorlage
    if (row.contactId !== undefined && row.contactId !== previous.contactId) await checkCustomer(tx, row.contactId);
    if (row.letterheadProfileId && row.letterheadProfileId !== previous.letterheadProfileId) await checkProfil(tx, row.letterheadProfileId);
    await checkAnsprechpartner(tx, row.contactId ?? previous.contactId, row.contactPersonId, previous.contactPersonId);
    if (row.lines) {
      await pruefeVorlagenKostenstellen(tx, row.lines, previous.lines);
      await checkPflichtfelder(tx, { ...previous, ...row, lines: row.lines });
    }
    // Unveränderter Termin: Ankertag behalten, sonst würde aus dem Monatsletzten nach dem Speichern am 30.11. der 30.
    // Nur bei Monaten: Wochenläufe schieben den Termin, nicht den Ankertag
    const nextDate = row.nextDate ?? previous.nextDate;
    const wasWeekly = recurrenceParts(previous.recurrence).weeks !== null;
    const switchesToMonthly = wasWeekly && row.recurrence !== undefined && recurrenceParts(row.recurrence).weeks === null;
    const resetAnchor = switchesToMonthly || (row.nextDate !== undefined && (wasWeekly || nextDate !== previous.nextDate));
    const anchorDay = resetAnchor ? Number(nextDate.slice(8, 10)) : previous.anchorDay;
    const [updated] = await tx
      .update(schema.recurringInvoices)
      .set({ ...row, anchorDay, updatedAt: new Date() })
      .where(eq(schema.recurringInvoices.id, id))
      .returning();
    return updated!;
  });
}

/** Felder einer Vorlage aus einem Umzug; Aktiv, Ablauf, Versand und Zahlungsart setzt importRecurringPaused. */
export type ImportedRecurring = Pick<
  RecurringInput,
  "name" | "contactId" | "paymentTermDays" | "intro" | "note" | "taxTreatment" | "priceMode" | "lines" | "nextDate" | "endDate" | "servicePeriod"
> & { recurrence: Recurrence; anchorDay: number };

const importedSchema = recurringInputSchema
  .pick({ name: true, contactId: true, paymentTermDays: true, intro: true, note: true, taxTreatment: true, priceMode: true, lines: true })
  .extend({
    servicePeriod: recurringInputSchema.shape.servicePeriod,
    recurrence: z.enum(RECURRENCE_KEYS, { error: "Intervall nicht unterstützt." }),
    nextDate: isoDate,
    endDate: isoDate.nullable(),
  });

/**
 * Vorlage aus einem Umzug (sevDesk, #472): kommt pausiert und als Entwurf an, damit Haben nichts erzeugt oder verschickt,
 * bevor jemand sie geprüft hat. Ein Enddatum vor dem nächsten Termin bleibt stehen (beendete Vorlage), der Ankertag kommt
 * vom Aufrufer (31 = Monatsende). Gibt die ID der neuen Vorlage zurück.
 */
export async function importRecurringPaused(tx: Tx, input: ImportedRecurring): Promise<string> {
  const row = importedSchema.parse(input);
  if (!Number.isInteger(input.anchorDay) || input.anchorDay < 1 || input.anchorDay > 31) throw new RecurringError("Ankertag ungültig.");
  await checkCustomer(tx, row.contactId);
  await pruefeVorlagenKostenstellen(tx, row.lines);
  const [created] = await tx
    .insert(schema.recurringInvoices)
    .values({
      ...row,
      exemptionReason: "",
      anchorDay: input.anchorDay,
      active: false,
      mode: "entwurf",
      sendByMail: false,
      paymentMethod: "ueberweisung",
    })
    .returning({ id: schema.recurringInvoices.id });
  return created!.id;
}

/** Löschen nur, solange keine Rechnung daraus entstanden ist; sonst deaktivieren */
export async function deleteRecurring(actor: string, id: string): Promise<boolean> {
  const unused = await withActor(actor, async (tx) => {
    // Der Fremdschlüssel sperrt dieselbe Zeile beim Anlegen einer Rechnung.
    const [previous] = await tx
      .select({ id: schema.recurringInvoices.id })
      .from(schema.recurringInvoices)
      .where(eq(schema.recurringInvoices.id, id))
      .for("update");
    if (!previous) return null;
    const [used] = await tx.select({ id: schema.invoices.id }).from(schema.invoices).where(eq(schema.invoices.recurringId, id)).limit(1);
    if (used) throw new RecurringConflict("Aus der Vorlage sind schon Rechnungen entstanden. Deaktiviere sie stattdessen.");
    const files = await recurringAttachmentFiles(tx, id);
    await tx.delete(schema.recurringInvoices).where(eq(schema.recurringInvoices.id, id));
    return unusedFiles(tx, files);
  });
  if (!unused) return false;
  await removeFiles(unused);
  return true;
}

export interface RunResult {
  created: number;
  finalized: number;
  /** per E-Mail an den Kunden geschickt */
  mailed: number;
  errors: string[];
}

/** Meldung für lastError: Fachfehler und Eingabefehler im Klartext, alles andere als „Interner Fehler“ mit der Fehler-ID der Zeile im Log */
function describe(error: unknown): string {
  const message = userMessage(error);
  return message ?? reportInternalError("Wiederkehrende Rechnung", error);
}

/** Legt die fälligen Termine einer Vorlage an; `earlierError` ist die Meldung eines Durchgangs, den eine Änderung an ihr unterbrochen hat */
async function runOne(
  recurring: RecurringInvoice,
  today: string,
  umsatzStand: UmsatzStand,
  result: RunResult,
  earlierError: string | null = null,
): Promise<void> {
  let lastError = earlierError;
  const company = await loadCompany();
  const { dates, nextDate, active, calendarError } = planRecurringRun(recurring, today, company.bundesland);
  const rechnungAm = await rechnungenZurVorlage(recurring, company, today);
  for (const date of dates) {
    const [existing] = await db
      .select({ id: schema.invoices.id })
      .from(schema.invoices)
      .where(and(eq(schema.invoices.recurringId, recurring.id), eq(schema.invoices.recurringDate, date)));
    if (existing) continue;
    const rechnung = await rechnungAm(date);
    let draftId: string;
    try {
      draftId = await createRecurringDraft(RECURRING_ACTOR, recurring, date, rechnung);
      result.created++;
    } catch (error) {
      // Gleichzeitiger Lauf hat den Termin schon angelegt
      if (isUniqueViolation(error, "invoices_recurring_date")) continue;
      if (error instanceof RecurringChanged) return runChanged(recurring.id, today, umsatzStand, result, lastError);
      throw error;
    }
    if (recurring.mode === "festschreiben") {
      try {
        await finalizeInvoice(RECURRING_ACTOR, draftId, umsatzStand);
        result.finalized++;
      } catch (error) {
        // Entwurf bleibt stehen, damit nichts verloren geht
        lastError = `Rechnung vom ${date} als Entwurf angelegt, Festschreiben fehlgeschlagen: ${describe(error)}`;
        result.errors.push(`${recurring.name}: ${lastError}`);
        continue;
      }
      if (recurring.sendByMail) {
        try {
          const sent = await sendInvoiceMailWithTemplate(RECURRING_ACTOR, draftId, true);
          if (sent.ok) result.mailed++;
          else throw new MailError(sent.error ?? "unbekannter Fehler");
        } catch (error) {
          // Die Rechnung ist festgeschrieben; nur der Versand fehlt, von Hand auf der Rechnungsseite nachholbar
          lastError = `Rechnung vom ${date} festgeschrieben, E-Mail nicht gesendet: ${describe(error)}`;
          result.errors.push(`${recurring.name}: ${lastError}`);
        }
      }
    }
  }
  if (calendarError) {
    result.errors.push(`${recurring.name}: ${calendarError}`);
    lastError = [lastError, calendarError].filter(Boolean).join(" ");
  }
  // Der Lauf beendet eine Vorlage nur (Enddatum, Kalender); aktiv schaltet er sie nie. Wer sie währenddessen pausiert hat, behält das.
  const r = schema.recurringInvoices;
  await withActor(RECURRING_ACTOR, (tx) =>
    tx
      .update(r)
      .set({ nextDate, active: active ? sql`${r.active}` : false, lastRunAt: new Date(), lastError })
      .where(eq(r.id, recurring.id)),
  );
}

/**
 * Jemand hat die Vorlage gespeichert, während der Lauf sie bearbeitet: Der Rest entsteht mit dem neuen Stand, schon angelegte
 * Termine überspringt runOne. Ist sie pausiert oder nicht mehr fällig, bleibt nur die Meldung des Durchgangs an ihr stehen.
 */
async function runChanged(id: string, today: string, umsatzStand: UmsatzStand, result: RunResult, lastError: string | null): Promise<void> {
  const r = schema.recurringInvoices;
  const [current] = await db.select().from(r).where(eq(r.id, id));
  if (current?.active && current.nextDate <= today) return runOne(current, today, umsatzStand, result, lastError);
  if (lastError) await withActor(RECURRING_ACTOR, (tx) => tx.update(r).set({ lastRunAt: new Date(), lastError }).where(eq(r.id, id)));
}

/**
 * Legt für alle fälligen Termine Rechnungen an, verpasste werden nachgeholt (je Termin mit seinem Datum).
 * Je Termin entsteht höchstens eine Rechnung (eindeutiger Index), auch wenn zwei Läufe gleichzeitig starten.
 * Die Vorlagen kommen nach nächstem Termin, Namen und id dran, sonst hinge an der Tabelle, welche die niedrigeren Nummern bekommt.
 * `umsatzStand` braucht das Festschreiben für die Rückfrage zur Kleinunternehmergrenze (finalizeInvoice).
 */
export async function runDueRecurring(today: string, umsatzStand: UmsatzStand): Promise<RunResult> {
  const result: RunResult = { created: 0, finalized: 0, mailed: 0, errors: [] };
  const r = schema.recurringInvoices;
  const due = await db
    .select()
    .from(r)
    .where(and(eq(r.active, true), lte(r.nextDate, today)))
    .orderBy(asc(r.nextDate), asc(r.name), asc(r.id));

  for (const recurring of due) {
    try {
      await runOne(recurring, today, umsatzStand, result);
    } catch (error) {
      // Der Lauf geht mit der nächsten Vorlage weiter; nextDate bleibt, schon angelegte Termine überspringt der nächste Lauf
      const lastError = describe(error);
      result.errors.push(`${recurring.name}: ${lastError}`);
      await withActor(RECURRING_ACTOR, (tx) =>
        tx.update(schema.recurringInvoices).set({ lastRunAt: new Date(), lastError }).where(eq(schema.recurringInvoices.id, recurring.id)),
      ).catch((e: unknown) => console.error("Wiederkehrende Rechnung: Fehler nicht gespeichert", e));
    }
  }
  return result;
}
