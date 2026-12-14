import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  articleInputSchema,
  createArticle,
  customerDiscountsSchema,
  discountsForContact,
  listCatalogArticles,
  listContactChoices,
  setArticleArchived,
  updateArticle,
} from "../modules/stammdaten/index.ts";
import { authMiddleware } from "../middleware.ts";
import { detailId } from "./schemas.ts";

export const getArticles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => listCatalogArticles(true));

export const getArticleCustomers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => (await listContactChoices("kunde")).filter((c) => c.isCustomer));

export const getArticleDiscounts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ data }) => discountsForContact(data));

export const saveArticle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().nullable(), article: articleInputSchema, discounts: customerDiscountsSchema.optional() }))
  .handler(async ({ data, context }) => {
    const row = data.id
      ? await updateArticle(context.user.id, data.id, data.article, data.discounts)
      : await createArticle(context.user.id, data.article, data.discounts);
    return { id: row.id };
  });

export const archiveArticle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), archived: z.boolean() }))
  .handler(async ({ data, context }) => {
    await setArticleArchived(context.user.id, data.id, data.archived);
    return { ok: true };
  });
