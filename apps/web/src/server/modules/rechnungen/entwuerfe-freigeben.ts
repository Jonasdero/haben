import { issueDateBeforeLastFinalized } from "@haben/core";
import { and, asc, desc, eq, isNotNull, notInArray, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../../db/index.ts";
import { reportInternalError, userMessage } from "../../errors.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { listInvoiceAttachments } from "./attachments.ts";
import { cancelledIds } from "./cancelled-invoices.ts";
import { withDraftVersion } from "./draft-version.ts";
import { pruefeEuSchwelle } from "./eu-schwelle.ts";
import { finalizeChecked, mailProblem, sendOnce, type Versand } from "./external-finalize.ts";
import { KI_ASSISTENT_QUELLE } from "./external-reference.ts";
import { InvoiceError } from "./invoice-error.ts";
import { finalizeIssues } from "./invoice-finalize.ts";
import { invoiceTotalsById } from "./invoice-taxes.ts";
import { getInvoice, type Invoice } from "./invoices.ts";
import { lastFinalizedByCircle } from "./number-counter.ts";
import { pruefeNullsatz } from "./nullsatz.ts";
import { pruefeUmsatzgrenze, type UmsatzStand } from "./umsatzgrenze.ts";

/*
 * Entwürfe einer Quelle gemeinsam prüfen, festschreiben und versenden (#2638). Ein Lauf sind die Rechnungsentwürfe, die ein
 * Fremdsystem über die REST-API mit derselben Quelle (externalSource) und demselben Rechnungsdatum angelegt hat, etwa die
 * Abos eines Monats. Festgeschrieben, gebucht und versendet wird über dieselben Funktionen wie einzeln (finalizeInvoice,
 * sendOnce); hier steht nur, was in den Lauf gehört und was von Hand bleibt.
 *
 * Prüfen schreibt nichts und liefert zu jedem Entwurf den Stand (draft-version.ts). Freigegeben wird genau dieser Stand:
 * Hat jemand den Entwurf danach geändert, bleibt er Entwurf. Jeder Entwurf hat seine eigene Transaktion; scheitert einer,
 * gehen die übrigen weiter. Was inzwischen festgeschrieben ist, sei es im Editor oder vor einer abgerissenen Verbindung,
 * bekommt keine zweite Nummer und keine Mail von selbst: Ob es der geprüfte Stand war, ist nicht mehr zu sehen.
 */

export type Lauf = { quelle: string; datum: string };

const NICHT_IM_LAUF = "Gehört nicht mehr zu diesem Lauf.";
const GEAENDERT = "Der Entwurf wurde seit der Prüfung geändert. Prüfe den Lauf noch einmal.";

const SCHON_FEST = "Ist inzwischen schon festgeschrieben. Eine fehlende E-Mail sendest du unten nach.";
const MIT_ANHAENGEN = "Hat zusätzliche Anhänge. Sie gehen nur mit, wenn du die Rechnung einzeln sendest.";

const { invoices, contacts, mailLog } = schema;

/**
 * Quellen ohne gemeinsame Freigabe: Mit FREMDSYSTEM stehen dort festgeschriebene und versendete Rechnungen, für die hier nichts
 * zu tun ist. Entwürfe eines KI-Assistenten liest der Inhaber einzeln, bevor er sie festschreibt (#3885). Wie in freigabeWeg.
 */
const OHNE_FREIGABE: readonly string[] = [schema.FREMDSYSTEM, KI_ASSISTENT_QUELLE];

/** Rechnungen aus der REST-API */
const ausQuelle = and(eq(invoices.kind, "rechnung"), isNotNull(invoices.externalSource), notInArray(invoices.externalSource, [...OHNE_FREIGABE]));
const imLauf = ({ quelle, datum }: Lauf) => and(ausQuelle, eq(invoices.externalSource, quelle), eq(invoices.issueDate, datum));

const mailVersuch = (ok: boolean) =>
  sql`exists (select 1 from ${mailLog} where ${mailLog.invoiceId} = ${invoices.id} and ${mailLog.kind} = 'rechnung' and ${mailLog.ok} = ${ok})`;
const ohneMail = sql`${invoices.status} = 'final' and not ${mailVersuch(true)} and ${invoices.id} not in (${cancelledIds})`;

/** Läufe mit offenen Entwürfen oder gescheiterten E-Mails, der jüngste zuerst */
export async function freigabeLaeufe(): Promise<(Lauf & { entwuerfe: number; fehlgeschlagen: number })[]> {
  const entwuerfe = sql<number>`(count(*) filter (where ${invoices.status} = 'draft'))::int`;
  const fehlgeschlagen = sql<number>`(count(*) filter (where ${ohneMail} and ${mailVersuch(false)}))::int`;
  return db
    .select({ quelle: sql<string>`${invoices.externalSource}`, datum: invoices.issueDate, entwuerfe, fehlgeschlagen })
    .from(invoices)
    .where(ausQuelle)
    .groupBy(invoices.externalSource, invoices.issueDate)
    .having(sql`${entwuerfe} > 0 or ${fehlgeschlagen} > 0`)
    .orderBy(desc(invoices.issueDate), asc(invoices.externalSource));
}

/** Schon festgeschriebene Rechnung mit späterem Datum im selben Nummernkreis, für die Rückfrage wie im Editor (#713) */
async function spaeterFestgeschrieben(datum: string, kunden: readonly (string | null)[]) {
  const [company, letzte] = await Promise.all([loadCompany(db), lastFinalizedByCircle()]);
  const kreise = company.invoiceCounterPerCustomer ? kunden : [null];
  const { invoiceCounterRunning: laufend, invoiceCounterMonthly: monatlich } = company;
  return kreise.map((kunde) => issueDateBeforeLastFinalized(letzte, laufend, datum, kunde, monatlich)).find((r) => r !== null) ?? null;
}

/** Die Entwürfe eines Laufs und die festgeschriebenen Rechnungen, die noch nicht per E-Mail gegangen sind */
export async function freigabeLauf(lauf: Lauf) {
  const kunde = sql<string>`coalesce(${invoices.buyer} ->> 'name', ${contacts.name}, '')`;
  const kennung = sql<string>`${invoices.externalId}`;
  // Kennungen wie 9 und 10 der Reihe nach, sonst nach dem Alphabet
  const reihenfolge = [asc(kunde), sql`length(${invoices.externalId})`, asc(invoices.externalId), asc(invoices.id)];
  const [entwuerfe, offen] = await Promise.all([
    db
      .select({
        id: invoices.id,
        contactId: invoices.contactId,
        kunde,
        kennung,
        net: invoices.net,
        tax: invoices.tax,
        gross: invoices.gross,
        zahlungsart: invoices.paymentMethod,
      })
      .from(invoices)
      .leftJoin(contacts, eq(contacts.id, invoices.contactId))
      .where(and(imLauf(lauf), eq(invoices.status, "draft")))
      .orderBy(...reihenfolge),
    db
      .select({
        id: invoices.id,
        kunde,
        nummer: sql<string>`${invoices.number}`,
        fehler: sql<string | null>`(select ${mailLog.error} from ${mailLog} where ${mailLog.invoiceId} = ${invoices.id} and ${mailLog.kind} = 'rechnung'
          and not ${mailLog.ok} order by ${mailLog.createdAt} desc limit 1)`,
      })
      .from(invoices)
      .leftJoin(contacts, eq(contacts.id, invoices.contactId))
      .where(and(imLauf(lauf), ohneMail))
      .orderBy(asc(invoices.number)),
  ]);
  const spaeter = await spaeterFestgeschrieben(
    lauf.datum,
    entwuerfe.map((e) => e.contactId),
  );
  return { entwuerfe: entwuerfe.map(({ contactId: _, ...entwurf }) => entwurf), ohneMail: offen, spaeter };
}

const gehoertDazu = (invoice: Invoice, { quelle, datum }: Lauf) =>
  invoice.kind === "rechnung" && invoice.externalSource === quelle && !OHNE_FREIGABE.includes(quelle) && invoice.issueDate === datum;

/** Was beim Festschreiben von Hand noch etwas fragt oder verrechnet und deshalb nicht gemeinsam geht */
function nurEinzeln(invoice: Invoice): string | null {
  if (invoice.variant) return "Abschlags- und Schlussrechnungen schreibst du einzeln fest.";
  if (invoice.taxTreatment === "reverse_charge" || invoice.taxTreatment === "ig_lieferung") {
    return "Die USt-IdNr. des Kunden wird beim Festschreiben bestätigt. Schreibe diese Rechnung einzeln fest.";
  }
  return null;
}

/** Hinweise und Rückfragen des Festschreibens, ohne zu schreiben; null, wenn es ohne Rückfrage geht */
async function hinweise(tx: Tx, invoice: Invoice, umsatzStand: UmsatzStand): Promise<string | null> {
  const issues = await finalizeIssues(invoice.id, tx);
  if (issues.length > 0) return issues.join(", ");
  const totals = (await invoiceTotalsById([invoice.id], tx)).get(invoice.id)!;
  try {
    await pruefeNullsatz(tx, invoice, totals.taxes, undefined);
    const company = await loadCompany(tx);
    await pruefeUmsatzgrenze(tx, invoice, totals.net, company, umsatzStand);
    // finalizeIssues lässt keinen Entwurf ohne Kunden durch
    const [kunde] = await tx.select().from(contacts).where(eq(contacts.id, invoice.contactId!));
    await pruefeEuSchwelle(tx, invoice, kunde!, totals.net, company);
    return null;
  } catch (error) {
    if (error instanceof InvoiceError) return error.message;
    throw error;
  }
}

/** Was gegen den Versand mit der Vorlage spricht: Er nimmt nur Anhänge mit, die in der E-Rechnung stecken (sendInvoiceMailWithTemplate) */
async function versandProblem(invoice: Invoice): Promise<string | null> {
  const problem = await mailProblem(invoice);
  if (problem || invoice.attachmentsInEInvoice) return problem;
  return (await listInvoiceAttachments(invoice.id)).length > 0 ? MIT_ANHAENGEN : null;
}

/** Ein Fehler bei einer Rechnung hält die übrigen nicht auf; was am Fehler nicht für Menschen ist, geht nur ins Protokoll */
async function einzeln<T>(wobei: string, arbeit: () => Promise<T>, gescheitert: (grund: string) => T): Promise<T> {
  try {
    return await arbeit();
  } catch (error) {
    return gescheitert(userMessage(error) ?? reportInternalError(wobei, error));
  }
}

/** Ein geprüfter Entwurf: `grund` steht dem Festschreiben entgegen, `mailGrund` nur dem Versand */
export type Pruefung = { id: string; version: string; grund: string | null; mailGrund: string | null };

async function pruefeEntwurf(id: string, lauf: Lauf, umsatzStand: UmsatzStand): Promise<Pruefung> {
  const { version, result } = await withDraftVersion("rechnung", id, () =>
    db.transaction(
      async (tx) => {
        const invoice = (await getInvoice(id, tx))?.invoice;
        if (invoice?.status !== "draft" || !gehoertDazu(invoice, lauf)) return { invoice: null, grund: NICHT_IM_LAUF };
        return { invoice, grund: nurEinzeln(invoice) ?? (await hinweise(tx, invoice, umsatzStand)) };
      },
      { accessMode: "read only" },
    ),
  );
  return { id, version: version ?? "", grund: result.grund, mailGrund: result.invoice && (await versandProblem(result.invoice)) };
}

/** Prüft Entwürfe eines Laufs, ohne etwas zu schreiben. Der vereinnahmte Umsatz wird je Aufruf nur einmal gerechnet. */
export async function pruefeFreigabe(ids: readonly string[], lauf: Lauf, umsatzStand: UmsatzStand): Promise<Pruefung[]> {
  const jeTag = new Map<string, ReturnType<UmsatzStand>>();
  const einmal: UmsatzStand = (heute, ...rest) => {
    const stand = jeTag.get(heute) ?? umsatzStand(heute, ...rest);
    jeTag.set(heute, stand);
    return stand;
  };
  const ergebnis: Pruefung[] = [];
  for (const id of ids) {
    const kaputt = (grund: string): Pruefung => ({ id, version: "", grund, mailGrund: null });
    ergebnis.push(await einzeln("Prüfen bei der gemeinsamen Freigabe", () => pruefeEntwurf(id, lauf, einmal), kaputt));
  }
  return ergebnis;
}

/** `fehler` steht, wenn dieser Lauf die Rechnung nicht festgeschrieben hat; `versand` nur, wenn sie per E-Mail gehen sollte */
export type Freigabe = { id: string; nummer: string | null; fehler: string | null; versand: Versand | null };

const abgelehnt = (id: string, fehler: string, nummer: string | null = null): Freigabe => ({ id, nummer, fehler, versand: null });

type FreigabeOptionen = Lauf & { senden: boolean; umsatzStand: UmsatzStand };

async function gibFrei(actor: string, { id, version }: { id: string; version: string }, optionen: FreigabeOptionen): Promise<Freigabe> {
  const { senden, umsatzStand } = optionen;
  const invoice = (await getInvoice(id))?.invoice;
  if (!invoice || !gehoertDazu(invoice, optionen)) return abgelehnt(id, NICHT_IM_LAUF);
  if (invoice.status !== "draft") return abgelehnt(id, SCHON_FEST, invoice.number);
  const grund = nurEinzeln(invoice) ?? (senden ? await versandProblem(invoice) : null);
  if (grund) return abgelehnt(id, grund);
  const fertig = await finalizeChecked(actor, id, umsatzStand, version);
  if (fertig === "geaendert") return abgelehnt(id, GEAENDERT);
  if (fertig === "festgeschrieben") return abgelehnt(id, SCHON_FEST, (await getInvoice(id))?.invoice.number);
  return { id, nummer: fertig.number, fehler: null, versand: senden ? await sendOnce(actor, id) : null };
}

/** Schreibt die geprüften Entwürfe nacheinander fest und versendet sie auf Wunsch gleich danach */
export async function gibEntwuerfeFrei(actor: string, entwuerfe: readonly { id: string; version: string }[], optionen: FreigabeOptionen): Promise<Freigabe[]> {
  const ergebnis: Freigabe[] = [];
  for (const entwurf of entwuerfe) {
    const kaputt = (grund: string) => abgelehnt(entwurf.id, grund);
    ergebnis.push(await einzeln("Festschreiben bei der gemeinsamen Freigabe", () => gibFrei(actor, entwurf, optionen), kaputt));
  }
  return ergebnis;
}

async function sendeNach(actor: string, id: string, lauf: Lauf): Promise<Freigabe> {
  const invoice = (await getInvoice(id))?.invoice;
  if (!invoice || invoice.status === "draft" || !gehoertDazu(invoice, lauf)) return abgelehnt(id, NICHT_IM_LAUF);
  const problem = await versandProblem(invoice);
  return { id, nummer: invoice.number, fehler: null, versand: problem ? { status: "fehlgeschlagen", fehler: problem } : await sendOnce(actor, id) };
}

/** Holt den Versand festgeschriebener Rechnungen des Laufs nach; was schon gegangen oder storniert ist, bleibt liegen */
export async function sendeFreigegebene(actor: string, ids: readonly string[], lauf: Lauf): Promise<Freigabe[]> {
  const ergebnis: Freigabe[] = [];
  for (const id of ids) {
    const kaputt = (grund: string) => abgelehnt(id, grund);
    ergebnis.push(await einzeln("Nachsenden bei der gemeinsamen Freigabe", () => sendeNach(actor, id, lauf), kaputt));
  }
  return ergebnis;
}
