import { createServerFn } from "@tanstack/react-start";
import { sphaerenAktiv } from "@haben/core";
import { z } from "zod";
import {
  addCashEntryFile,
  cashBalance,
  cashBook,
  cashCountInputSchema,
  cashCounts,
  cashInputSchema,
  cashInvoiceCandidates,
  cashInvoiceInputSchema,
  createCashCount,
  createCashEntry,
  createCashInvoiceEntry,
  cashIncomeInputSchema,
  createCashIncome,
  latestCashCount,
  reverseCashEntry,
} from "../modules/bank/index.ts";
import { countDocuments, listDocuments } from "../modules/belege/index.ts";
import { kostenstellenZurWahl } from "../modules/kostenstellen/index.ts";
import { kleinunternehmerStand, listGbrPartners, loadCompany } from "../modules/stammdaten/index.ts";
import { UserError } from "../errors.ts";
import { MAX_DOCUMENT_SIZE } from "../grenzen.ts";
import { authMiddleware } from "../middleware.ts";
import { type FormDatei, formDateien } from "../teil-upload.ts";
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
      counts: await cashCounts(zeitraum),
      latestCount: await latestCashCount(),
      today: today(),
      /** Bar bezahlt, aber ohne Zeile im Kassenbuch: noch nicht gebucht oder freigegeben und wartend auf den Kurs der Fremdwährung */
      unbookedDocuments: {
        open: await countDocuments({ status: "neu", payment: "kasse" }),
        waiting: await countDocuments({ status: "wartend", payment: "kasse" }),
      },
      /** Steuer einer Bareinnahme ohne Rechnung: Das Formular bietet an, was der Server für den Monat der Bareinnahme annimmt */
      kleinunternehmer: await kleinunternehmerStand(),
      /** Spende und Zuschuss bietet das Formular nur mit Sphären an (#3769) */
      mitSphaeren: sphaerenAktiv(await loadCompany()),
    };
  });

/** Die Datei eines Formulars, ohne Auswahl keine; der Browser schickt dann eine leere ohne Namen mit */
function belegAus(form: FormData): FormDatei | undefined {
  const [file] = formDateien(form, "file");
  if (file && file.size > MAX_DOCUMENT_SIZE) throw new UserError("Die Datei ist größer als 20 MB.");
  return file && (file.size > 0 || file.name) ? file : undefined;
}

const gelesen = async (file: FormDatei) => ({ bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name });

/** Einlage, Entnahme, Abhebung oder Einzahlung, auf Wunsch mit Beleg (#3377) */
export const createCashEntryFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    return { file: belegAus(data), angaben: cashInputSchema.parse(JSON.parse(String(data.get("angaben")))) };
  })
  .handler(async ({ data, context }) => {
    const row = await createCashEntry(context.user.id, data.angaben, today(), data.file && (await gelesen(data.file)));
    return { number: row.number };
  });

/** Beleg nachträglich an eine Kassenzeile hängen (#3377) */
export const addCashEntryFileFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const id = z.uuid().safeParse(data.get("id"));
    if (!id.success) throw new UserError("Kassenzeile fehlt.");
    const file = belegAus(data);
    if (!file) throw new UserError("Keine Datei ausgewählt.");
    return { id: id.data, file };
  })
  .handler(async ({ data, context }) => {
    await addCashEntryFile(context.user.id, data.id, await gelesen(data.file));
    return { ok: true };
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

/** So viele fehlende Belege nennt die Seite „Kasse zählen“ einzeln */
const MISSING_DOCUMENTS_SHOWN = 5;

/** Zum Zählen (#3364): Bestand laut Kassenbuch und bar bezahlte Belege, die darin noch fehlen */
export const getCashCountForm = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    // Noch nicht gebucht und freigegeben, aber wartend auf den Kurs der Fremdwährung
    const fehlend = (["neu", "wartend"] as const).map((status) => ({ status, payment: "kasse" as const }));
    const anzahlen = await Promise.all(fehlend.map((filter) => countDocuments(filter)));
    const belege = await Promise.all(fehlend.map((filter) => listDocuments(filter, { limit: MISSING_DOCUMENTS_SHOWN, offset: 0 })));
    return {
      expected: await cashBalance(),
      missingCount: anzahlen.reduce((summe, n) => summe + n, 0),
      missingDocuments: belege
        .flat()
        .slice(0, MISSING_DOCUMENTS_SHOWN)
        .map(({ id, supplierName, filename, documentDate, gross, currency, status }) => ({
          id,
          supplierName,
          filename,
          documentDate,
          gross,
          currency,
          status,
        })),
    };
  });

/** Zählung speichern; sie lässt sich danach nicht ändern oder löschen */
export const createCashCountFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(cashCountInputSchema)
  .handler(({ data, context }) => createCashCount(context.user.id, data));
