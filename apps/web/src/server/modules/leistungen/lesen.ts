import type { Discount } from "@haben/core";
import { and, asc, count, desc, eq, gte, ilike, isNull, lte, or, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { articleHourPrice, contactPriceMode, hourDiscount } from "./artikel.ts";

/* Zeiteinträge lesen (#417): Liste mit Filter, ein Eintrag, die Summen für Kontakt und Kundenauswahl. */

export interface ServiceEntry {
  id: string;
  contactId: string;
  workedOn: string;
  minutes: number;
  startMinute: number | null;
  endMinute: number | null;
  description: string;
  hourlyRateCents: number | null;
  nonBillable: boolean;
  billableMinutes: number | null;
  project: string;
  articleId: string | null;
  articleName: string | null;
  /** Rabatt des Kunden auf den Artikel, für die Vorschau beim Abrechnen */
  discount: Discount | null;
  source: string | null;
  externalId: string | null;
  /** Rechnung, auf der der Eintrag steht (Entwurf oder festgeschrieben); null = offen, auch nach dem Storno der Rechnung */
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: "draft" | "final" | null;
}

/** Rechnungen, die durch eine festgeschriebene Stornorechnung aufgehoben sind (wie bei der Abrechnung von Angeboten) */
const cancelledInvoices = sql`select corrects_id from invoices where kind = 'storno' and status = 'final' and corrects_id is not null`;

/** Der Eintrag steht auf einer Rechnung, die gilt: Entwurf oder festgeschrieben und nicht storniert */
export const onActiveInvoice = sql<boolean>`(${schema.serviceEntries.invoiceId} is not null and ${schema.serviceEntries.invoiceId} not in (${cancelledInvoices}))`;

const columns = {
  articleId: schema.serviceEntries.articleId,
  articleName: schema.articles.description,
  billedRateCents: schema.serviceEntries.billedRateCents,
  articlePrice: { unitPrice: schema.articles.unitPrice, taxRate: schema.articles.taxRate, priceIncludesTax: schema.articles.priceIncludesTax },
  discountPercent: schema.articleDiscounts.discountPercent,
  discountAmount: schema.articleDiscounts.discountAmount,
  taxTreatment: schema.contacts.taxTreatment,
  taxExemption: schema.contacts.taxExemption,
  id: schema.serviceEntries.id,
  contactId: schema.serviceEntries.contactId,
  workedOn: schema.serviceEntries.workedOn,
  minutes: schema.serviceEntries.minutes,
  startMinute: schema.serviceEntries.startMinute,
  endMinute: schema.serviceEntries.endMinute,
  description: schema.serviceEntries.description,
  hourlyRateCents: schema.serviceEntries.hourlyRateCents,
  nonBillable: schema.serviceEntries.nonBillable,
  billableMinutes: schema.serviceEntries.billableMinutes,
  project: schema.serviceEntries.project,
  source: schema.serviceEntries.externalSource,
  externalId: schema.serviceEntries.externalId,
  invoiceId: sql<string | null>`case when ${onActiveInvoice} then ${schema.serviceEntries.invoiceId} end`,
  invoiceNumber: sql<string | null>`case when ${onActiveInvoice} then ${schema.invoices.number} end`,
  invoiceStatus: sql<"draft" | "final" | null>`case when ${onActiveInvoice} then ${schema.invoices.status} end`,
};

export const withInvoice = eq(schema.invoices.id, schema.serviceEntries.invoiceId);
const withArticle = eq(schema.articles.id, schema.serviceEntries.articleId);

const withDiscount = and(
  eq(schema.articleDiscounts.articleId, schema.serviceEntries.articleId),
  eq(schema.articleDiscounts.contactId, schema.serviceEntries.contactId),
);

const selectEntries = () =>
  db
    .select(columns)
    .from(schema.serviceEntries)
    .innerJoin(schema.contacts, eq(schema.contacts.id, schema.serviceEntries.contactId))
    .leftJoin(schema.invoices, withInvoice)
    .leftJoin(schema.articles, withArticle)
    .leftJoin(schema.articleDiscounts, withDiscount);

/** Mit Artikel zeigt der Eintrag dessen Satz: auf einer Rechnung den beim Abrechnen, offen den aktuellen */
function toEntry(
  { billedRateCents, articlePrice, discountPercent, discountAmount, taxTreatment, taxExemption, ...row }: Awaited<ReturnType<typeof selectEntries>>[number],
  kleinunternehmer: boolean,
): ServiceEntry {
  if (row.articleId === null || !articlePrice) return { ...row, discount: null };
  const mode = contactPriceMode({ taxTreatment, taxExemption }, kleinunternehmer);
  const current = articleHourPrice(articlePrice, mode);
  return {
    ...row,
    hourlyRateCents: row.invoiceId === null ? current : (billedRateCents ?? current),
    discount: hourDiscount(articlePrice, discountPercent, discountAmount, mode),
  };
}

export interface ServiceEntryFilter {
  contactId?: string;
  articleId?: string;
  /** Arbeitstage von bis einschließlich, JJJJ-MM-TT */
  from?: string;
  to?: string;
  /** offen = abrechenbar und auf keiner Rechnung; abgerechnet = auf einer Rechnung (Entwurf oder festgeschrieben); nicht abrechenbar */
  status?: "offen" | "abgerechnet" | "nicht-abrechenbar";
  /** Teil des Projekts oder der Tätigkeit, ohne Rücksicht auf Groß- und Kleinschreibung (#1933) */
  project?: string;
  description?: string;
}

/** Suchmuster „enthält“ für ilike; %, _ und \ aus der Eingabe zählen als Zeichen */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

/** Einträge, die neuesten Arbeitstage zuerst */
export async function listServiceEntries(filter: ServiceEntryFilter = {}): Promise<ServiceEntry[]> {
  const rows = await selectEntries()
    .where(
      and(
        filter.status === "offen" ? and(eq(schema.serviceEntries.nonBillable, false), sql`not ${onActiveInvoice}`) : undefined,
        filter.status === "abgerechnet" ? onActiveInvoice : undefined,
        filter.status === "nicht-abrechenbar" ? eq(schema.serviceEntries.nonBillable, true) : undefined,
        filter.contactId ? eq(schema.serviceEntries.contactId, filter.contactId) : undefined,
        filter.articleId ? eq(schema.serviceEntries.articleId, filter.articleId) : undefined,
        filter.from ? gte(schema.serviceEntries.workedOn, filter.from) : undefined,
        filter.to ? lte(schema.serviceEntries.workedOn, filter.to) : undefined,
        filter.project ? ilike(schema.serviceEntries.project, containing(filter.project)) : undefined,
        filter.description ? ilike(schema.serviceEntries.description, containing(filter.description)) : undefined,
      ),
    )
    .orderBy(desc(schema.serviceEntries.workedOn), sql`${schema.serviceEntries.startMinute} desc nulls last`, desc(schema.serviceEntries.createdAt));
  const { kleinunternehmer } = await loadCompany();
  return rows.map((row) => toEntry(row, kleinunternehmer));
}

/** Für die Kontaktseite (#1557): Zahl aller Einträge des Kunden und die offene, abrechenbare Zeit (wie billableMinutes in @haben/core) */
export async function serviceSummaryOfContact(contactId: string): Promise<{ entries: number; openMinutes: number }> {
  const e = schema.serviceEntries;
  const [row] = await db
    .select({
      entries: sql<number>`count(*)::int`,
      openMinutes: sql<number>`coalesce(sum(coalesce(${e.billableMinutes}, ${e.minutes})) filter (where not ${e.nonBillable} and not ${onActiveInvoice}), 0)::int`,
    })
    .from(e)
    .where(eq(e.contactId, contactId));
  return row ?? { entries: 0, openMinutes: 0 };
}

export interface EntryCustomer {
  eintraege: number;
  id: string;
  name: string;
  hourlyRateCents: number | null;
  /** Belege ohne Umsatzsteuer: Artikelpreise gelten unverändert */
  ohneUmsatzsteuer: boolean;
  /** Archiviert oder kein Kunde mehr, aber mit Einträgen: steht in der Liste und im Filter, wird für neue Einträge nicht angeboten */
  inactive: boolean;
}

/** Die Kunden der Seite: alle aktiven und die archivierten oder nicht mehr als Kunde geführten, bei denen noch Einträge liegen; nach Name */
export async function listEntryCustomers(): Promise<EntryCustomer[]> {
  const c = schema.contacts;
  const eintraege = count(schema.serviceEntries.id);
  const rows = await db
    .select({
      eintraege,
      id: c.id,
      name: c.name,
      hourlyRateCents: c.hourlyRateCents,
      archivedAt: c.archivedAt,
      isCustomer: c.isCustomer,
      taxTreatment: c.taxTreatment,
      taxExemption: c.taxExemption,
    })
    .from(c)
    .leftJoin(schema.serviceEntries, eq(schema.serviceEntries.contactId, c.id))
    .groupBy(c.id)
    .having(or(and(eq(c.isCustomer, true), isNull(c.archivedAt)), sql`${eintraege} > 0`))
    .orderBy(asc(c.name));
  const { kleinunternehmer } = await loadCompany();
  return rows.map(({ archivedAt, isCustomer, taxTreatment, taxExemption, ...rest }) => ({
    ...rest,
    ohneUmsatzsteuer: contactPriceMode({ taxTreatment, taxExemption }, kleinunternehmer) === null,
    inactive: archivedAt !== null || !isCustomer,
  }));
}

/** Ein Eintrag; null, wenn es ihn nicht gibt */
export async function getServiceEntry(id: string): Promise<ServiceEntry | null> {
  const [row] = await selectEntries().where(eq(schema.serviceEntries.id, id));
  return row ? toEntry(row, (await loadCompany()).kleinunternehmer) : null;
}
