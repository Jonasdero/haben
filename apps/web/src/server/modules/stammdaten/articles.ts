import { UserError } from "../../errors.ts";
import {
  type Discount,
  discountColumns,
  discountFromColumns,
  discountSchema,
  ITEM_NUMBER_MAX,
  LINE_DETAIL_MAX,
  UNIT_LABEL_MAX,
  inCents,
  inBasisPoints,
} from "@haben/core";
import { and, asc, eq, getTableColumns, gt, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { likePattern, unaccentIlike } from "../../../lib/search.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { contactRoleProblem } from "./contacts.ts";
import { assertKnownUnit } from "./units.ts";

/** Artikel- und Leistungskatalog: Vorlagen für Positionen in Rechnungen und Angeboten */

export type Article = typeof schema.articles.$inferSelect;

export class ArticleError extends UserError {}

export const articleInputSchema = z.object({
  number: z.string().trim().max(ITEM_NUMBER_MAX).default(""),
  description: z.string().trim().min(1, "Bezeichnung fehlt").max(500),
  /** Text unter der Bezeichnung, mehrzeilig; geht beim Einfügen in den Text der Position */
  detail: z.string().trim().max(LINE_DETAIL_MAX).default(""),
  /** Texte für Belege auf Englisch (#2150); leer = die deutschen */
  descriptionEn: z.string().trim().max(500).default(""),
  detailEn: z.string().trim().max(LINE_DETAIL_MAX).default(""),
  /** Feste oder eigene Einheit (#748); ob es sie gibt, prüft assertKnownUnit beim Speichern */
  unit: z.string().trim().min(1, "Einheit fehlt").max(UNIT_LABEL_MAX),
  unitPrice: inCents(z.int()),
  taxRate: inBasisPoints(z.union([z.literal(1900), z.literal(700), z.literal(0)])),
  /** Preis inklusive Umsatzsteuer; beim Einfügen in eine Rechnung mit anderem Preismodus umgerechnet */
  priceIncludesTax: z.boolean().default(false),
  /** Vorgabe für die Position: Arbeits-, Maschinen- und Fahrtkosten (§ 35a EStG, #712) */
  arbeitskosten: z.boolean().default(false),
  note: z.string().trim().max(1000).default(""),
});

export type ArticleInput = z.input<typeof articleInputSchema>;

const articleFields = articleInputSchema.shape;
// Zod setzt Vorgaben auch bei optionalen Feldern ein. PATCH lässt ausgelassene Felder aus.
export const articlePatchSchema = articleInputSchema
  .extend({
    number: articleFields.number.unwrap(),
    detail: articleFields.detail.unwrap(),
    descriptionEn: articleFields.descriptionEn.unwrap(),
    detailEn: articleFields.detailEn.unwrap(),
    priceIncludesTax: articleFields.priceIncludesTax.unwrap(),
    arbeitskosten: articleFields.arbeitskosten.unwrap(),
    note: articleFields.note.unwrap(),
  })
  .partial()
  .strict();

/** Artikel nach Nummer und Bezeichnung */
export async function listArticles({ archived = false, q }: { archived?: boolean; q?: string } = {}): Promise<Article[]> {
  const articles = schema.articles;
  const pattern = q ? likePattern(q) : undefined;
  const search = pattern ? or(unaccentIlike(articles.number, pattern), unaccentIlike(articles.description, pattern)) : undefined;
  return db
    .select()
    .from(articles)
    .where(and(archived ? undefined : isNull(articles.archivedAt), search))
    .orderBy(asc(articles.number), asc(articles.description), asc(articles.id));
}

export async function getArticle(id: string): Promise<Article | null> {
  const [row] = await db.select().from(schema.articles).where(eq(schema.articles.id, id));
  return row ?? null;
}

export async function createArticle(actor: string, input: ArticleInput, discounts: CustomerDiscount[] = []): Promise<Article> {
  return withActor(actor, async (tx) => {
    const row = await insertArticle(tx, input);
    if (discounts.length) await saveDiscounts(tx, row, discounts);
    return row;
  });
}

/** Legt einen Artikel in der laufenden Transaktion an; auch für den CSV-Import */
export async function insertArticle(tx: Tx, input: ArticleInput): Promise<Article> {
  const values = articleInputSchema.parse(input);
  await assertKnownUnit(values.unit, tx);
  const [row] = await tx.insert(schema.articles).values(values).returning();
  return row!;
}

async function writeArticle(actor: string, id: string, values: z.output<typeof articlePatchSchema>): Promise<Article | null> {
  return withActor(actor, (tx) => writeArticleInTransaction(tx, id, values));
}

async function writeArticleInTransaction(
  tx: Tx,
  id: string,
  values: z.output<typeof articlePatchSchema>,
  discounts?: CustomerDiscount[],
): Promise<Article | null> {
  if (values.unit !== undefined) await assertKnownUnit(values.unit, tx);
  const [row] = await tx
    .update(schema.articles)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(schema.articles.id, id))
    .returning();
  if (!row) return null;
  if (discounts) await saveDiscounts(tx, row, discounts);
  else if (values.unitPrice !== undefined) {
    // PATCH und CSV ändern keine Rabatte. Nach dem Sperren des Artikels die bisherigen Beträge prüfen.
    const [zuHoch] = await tx
      .select({ id: rabatte.id })
      .from(rabatte)
      .where(and(eq(rabatte.articleId, id), gt(rabatte.discountAmount, row.unitPrice)))
      .limit(1);
    if (zuHoch) throw new ArticleError("Ein Kundenrabatt ist höher als der neue Einzelpreis.");
  }
  return row;
}

export async function updateArticle(actor: string, id: string, input: ArticleInput, discounts?: CustomerDiscount[]): Promise<Article> {
  return withActor(actor, async (tx) => {
    const row = await writeArticleInTransaction(tx, id, articleInputSchema.parse(input), discounts);
    if (!row) throw new ArticleError("Artikel nicht gefunden.");
    return row;
  });
}

export async function patchArticle(actor: string, id: string, input: z.input<typeof articlePatchSchema>): Promise<Article | null> {
  const values = articlePatchSchema.parse(input);
  return Object.keys(values).length ? writeArticle(actor, id, values) : getArticle(id);
}

/** Aktualisiert nur die Felder, die der CSV-Artikelimport kennt, in dessen laufender Transaktion. */
export async function updateImportedArticle(tx: Tx, id: string, input: z.input<typeof articlePatchSchema>): Promise<Article> {
  const { arbeitskosten: _arbeitskosten, ...values } = articlePatchSchema.parse(input);
  const row = await writeArticleInTransaction(tx, id, values);
  if (!row) throw new ArticleError("Artikel nicht gefunden.");
  return row;
}

/** Archivieren statt löschen: alte Rechnungen behalten ihre Texte ohnehin, der Katalog bleibt nachvollziehbar */
export async function setArticleArchived(actor: string, id: string, archived: boolean): Promise<void> {
  const [row] = await withActor(actor, (tx) =>
    tx
      .update(schema.articles)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(eq(schema.articles.id, id))
      .returning({ id: schema.articles.id }),
  );
  if (!row) throw new ArticleError("Artikel nicht gefunden.");
}

export const customerDiscountsSchema = z.array(z.object({ contactId: z.uuid(), discount: discountSchema }));
type CustomerDiscount = { contactId: string; discount: Discount };

const rabatte = schema.articleDiscounts;

/** Nur der Katalog und die Belegeditoren brauchen die Rabatte. Die REST-API liefert weiterhin den Artikel allein. */
export async function listCatalogArticles(archived = false) {
  const contacts = schema.contacts;
  const [articles, rows] = await Promise.all([
    listArticles({ archived }),
    db
      .select({ ...getTableColumns(rabatte), name: contacts.name, archivedAt: contacts.archivedAt, isCustomer: contacts.isCustomer })
      .from(rabatte)
      .innerJoin(contacts, eq(contacts.id, rabatte.contactId)),
  ]);
  const byArticle = new Map<string, (CustomerDiscount & { inactiveName?: string })[]>();
  for (const row of rows) {
    const discounts = byArticle.get(row.articleId) ?? [];
    discounts.push({
      contactId: row.contactId,
      discount: discountFromColumns(row.discountPercent, row.discountAmount)!,
      ...(row.archivedAt || !row.isCustomer ? { inactiveName: row.name } : {}),
    });
    byArticle.set(row.articleId, discounts);
  }
  return articles.map((article) => ({ ...article, discounts: byArticle.get(article.id) ?? [] }));
}

export async function discountsForContact(contactId: string) {
  const { id, number, description, unit, priceIncludesTax, archivedAt } = schema.articles;
  const rows = await db
    .select({ id, number, description, unit, priceIncludesTax, archivedAt, discountPercent: rabatte.discountPercent, discountAmount: rabatte.discountAmount })
    .from(rabatte)
    .innerJoin(schema.articles, eq(id, rabatte.articleId))
    .where(eq(rabatte.contactId, contactId))
    .orderBy(asc(description), asc(id));
  return rows.map(({ discountPercent, discountAmount, ...row }) => ({ ...row, discount: discountFromColumns(discountPercent, discountAmount)! }));
}

/** Beim Speichern ist der Artikel in derselben Transaktion geschrieben und damit gesperrt. Nur Änderungen ins Protokoll. */
async function saveDiscounts(tx: Tx, article: Article, input: CustomerDiscount[]) {
  const discounts = customerDiscountsSchema.parse(input);
  const rows = await tx.select().from(rabatte).where(eq(rabatte.articleId, article.id));
  const existing = new Map(rows.map((row) => [row.contactId, row]));
  const seen = new Set<string>();
  for (const { contactId, discount } of discounts) {
    if (seen.has(contactId)) throw new ArticleError("Jeder Kunde darf nur einmal einen Rabatt auf diesen Artikel bekommen.");
    seen.add(contactId);
    if (discount.value <= 0) throw new ArticleError("Der Rabatt muss positiv sein.");
    if (discount.kind === "betrag" && discount.value > article.unitPrice) throw new ArticleError("Der Rabatt ist höher als der Einzelpreis.");
    const old = existing.get(contactId);
    const values = discountColumns(discount);
    if (old && old.discountPercent === values.discountPercent && old.discountAmount === values.discountAmount) continue;
    const problem = await contactRoleProblem(tx, contactId, "kunde");
    if (problem) throw new ArticleError(problem);
    if (old) await tx.update(rabatte).set(values).where(eq(rabatte.id, old.id));
    else await tx.insert(rabatte).values({ ...values, articleId: article.id, contactId });
  }
  const removed = rows.filter((row) => !seen.has(row.contactId)).map((row) => row.id);
  if (removed.length) await tx.delete(rabatte).where(inArray(rabatte.id, removed));
}
