import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import { loadOverviewCards, overviewCardsSchema, saveOverviewCards } from "../modules/zugang/index.ts";

/** Karten der Übersicht (#4067), immer nur die des angemeldeten Benutzers */
export const getOverviewCards = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context }) => loadOverviewCards(context.user.id));

export const saveOverviewCardsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(overviewCardsSchema)
  .handler(async ({ data, context }) => {
    await saveOverviewCards(context.user.id, data);
    return { ok: true };
  });
