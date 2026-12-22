import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  cashBook,
  cashInputSchema,
  cashInvoiceCandidates,
  cashInvoiceInputSchema,
  createCashEntry,
  createCashInvoiceEntry,
  cashIncomeInputSchema,
  createCashIncome,
  reverseCashEntry,
} from "../modules/bank/index.ts";
import { countDocuments } from "../modules/belege/index.ts";
import { kostenstellenZurWahl } from "../modules/kostenstellen/index.ts";
import { kleinunternehmerStand, listGbrPartners } from "../modules/stammdaten/index.ts";
import { authMiddleware } from "../middleware.ts";
import { today } from "../today.ts";
import { zeitraumSchema } from "./schemas.ts";

export const getCashBook = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(zeitraumSchema)
  .handler(async ({ data: zeitraum }) => {
    const book = await cashBook(zeitraum);
    return {
      ...book,
      gbrPartners: book.rechtsform === "gbr" ? await listGbrPartners() : null,
      openInvoices: await cashInvoiceCandidates(),
      kostenstellen: await kostenstellenZurWahl(),
      today: today(),
      /** Bar bezahlt, aber ohne Zeile im Kassenbuch: noch nicht gebucht oder freigegeben und wartend auf den Kurs der Fremdwährung */
      unbookedDocuments: {
        open: await countDocuments({ status: "neu", payment: "kasse" }),
        waiting: await countDocuments({ status: "wartend", payment: "kasse" }),
      },
      /** Steuer einer Bareinnahme ohne Rechnung: Das Formular bietet an, was der Server für den Monat der Bareinnahme annimmt */
      kleinunternehmer: await kleinunternehmerStand(),
    };
  });

export const createCashEntryFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(cashInputSchema)
  .handler(async ({ data, context }) => {
    const row = await createCashEntry(context.user.id, data, today());
    return { number: row.number };
  });

/** Bareinnahme auf eine offene Ausgangsrechnung */
export const createCashInvoiceEntryFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(cashInvoiceInputSchema)
  .handler(async ({ data, context }) => {
    const row = await createCashInvoiceEntry(context.user.id, data, today());
    return { number: row.number };
  });

/** Bareinnahme ohne Rechnung, etwa die Tagessumme eines Marktstands (#276) */
export const createCashIncomeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(cashIncomeInputSchema)
  .handler(async ({ data, context }) => {
    const row = await createCashIncome(context.user.id, data, today());
    return { number: row.number };
  });

export const reverseCashEntryFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    const row = await reverseCashEntry(context.user.id, data, today());
    return { number: row.number };
  });
