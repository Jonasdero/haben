import {
  computeInvoice,
  countsInTotal,
  discountSchema,
  documentDiscountProblem,
  lineDiscountProblem,
  orderRateAmounts,
  paymentPlanSchema,
  planProblem,
  quoteLineKindProblem,
  PRICE_MODES,
  TAX_TREATMENT_KEYS,
} from "@haben/core";
import { z } from "zod";
import type { schema } from "../../db/index.ts";
import { quoteDraftLineSchema } from "./draft-line.ts";
import { currencyFieldSchema, effectivePriceMode } from "./draft-schema.ts";
import { quotePlanCurrencyIssue } from "./quote-currency.ts";
import { referenceFieldsSchema } from "./order-references.ts";
import { deliveryAddressField } from "./delivery-address.ts";
import { outgoingTaxDetailsSchema } from "./tax-details.ts";

/* Angebot und Positionen, wie sie gespeichert sind, und das Eingabeschema eines Angebotsentwurfs */

export type Quote = typeof schema.quotes.$inferSelect;
export type QuoteLine = typeof schema.quoteLines.$inferSelect;

const isoDate = z.iso.date();

export const quoteDraftSchema = z
  .object({
    contactId: z.uuid().nullable(),
    /** Ansprechpartner des Kunden (#424); der Stand beim Festschreiben steht im Käufer des Angebots */
    contactPersonId: z.uuid().nullable().default(null),
    /** Zahlungskonto (#1887); null = Standard, fehlt = bisheriges bzw. bevorzugtes des Kontakts (bankverbindungFuerEntwurf) */
    bankverbindungId: z.uuid().nullable().optional(),
    issueDate: isoDate,
    validUntil: isoDate,
    serviceFrom: isoDate.nullable(),
    serviceTo: isoDate.nullable(),
    /** Einleitung über den Positionen, etwa aus einem Textbaustein */
    intro: z.string().max(2000).default(""),
    note: z.string().max(2000),
    /** Bestellnummer des Kunden, eigene Auftragsnummer und Lieferschein; gehen in die Rechnung aus dem Angebot über */
    ...referenceFieldsSchema,
    taxTreatment: z.enum(TAX_TREATMENT_KEYS).default("regulaer"),
    exemptionReason: z.string().trim().max(300).default(""),
    taxDetails: outgoingTaxDetailsSchema,
    /** Einzelpreise netto oder brutto inkl. USt; brutto nur bei regulärer Besteuerung */
    priceMode: z.enum(PRICE_MODES).default("netto"),
    /** Positionen gegliedert nummeriert (#2259): 1, 2.1, 2.2 ab Überschriften */
    groupedNumbering: z.boolean().default(false),
    /** Abweichende Lieferanschrift (#913); null = wie die Anschrift des Kunden */
    ...deliveryAddressField,
    /** Sprache des PDFs für den Kunden */
    language: z.enum(["de", "en"]).default("de"),
    /** Währung des Angebots (#2063): Beträge und Zahlungsplan in dieser Währung, ohne Kurs; die Rechnung daraus bekommt ihn */
    currency: currencyFieldSchema,
    lines: z.array(quoteDraftLineSchema).max(200),
    /** Gesamtrabatt auf die Positionen, die zählen; null = keiner */
    discount: z.nullable(discountSchema).default(null),
    /** Zahlungsplan: Prozent, fester Betrag im Preismodus oder Rest je Zeile; leer = keiner */
    paymentPlan: z._default(paymentPlanSchema, []),
    /** Zahlungsplan auch in der Auftragsbestätigung */
    paymentPlanInConfirmation: z.boolean().default(false),
  })
  .refine((d) => d.validUntil >= d.issueDate, { message: "Das Angebot muss mindestens bis zum Angebotsdatum gelten", path: ["validUntil"] })
  .refine((d) => !d.serviceFrom || !d.serviceTo || d.serviceFrom <= d.serviceTo, {
    message: "Leistungszeitraum endet vor seinem Beginn",
    path: ["serviceTo"],
  })
  .superRefine((d, ctx) => {
    const lines = d.lines.map((line, i) => ({ ...line, position: i + 1 }));
    lines.forEach((line, i) => {
      const problem = lineDiscountProblem(line);
      if (problem) ctx.addIssue({ code: "custom", message: `Position ${i + 1}: ${problem}`, path: ["lines", i, "discount"] });
    });
    const kindProblem = quoteLineKindProblem(lines);
    if (kindProblem) ctx.addIssue({ code: "custom", message: kindProblem, path: ["lines"] });
    const counted = lines.filter(countsInTotal);
    const discountProblem = documentDiscountProblem(counted, d.discount);
    if (discountProblem) ctx.addIssue({ code: "custom", message: discountProblem, path: ["discount"] });
    if (kindProblem || discountProblem) return;
    // Aus jeder Zeile des Plans entsteht eine Abschlagsrechnung; als Anzahlung mit deutscher Umsatzsteuer gibt es sie
    // in Fremdwährung nicht (#516)
    const planCurrency = quotePlanCurrencyIssue(d, counted);
    if (planCurrency) {
      ctx.addIssue({ code: "custom", message: `${planCurrency}.`, path: ["paymentPlan"] });
      return;
    }
    const priceMode = effectivePriceMode(d);
    const { totals } = computeInvoice(counted, priceMode, d.discount);
    const problem = planProblem(
      d.paymentPlan,
      orderRateAmounts(totals, priceMode).reduce((s, a) => s + a.amount, 0),
    );
    if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["paymentPlan"] });
  });

export type QuoteDraftInput = z.input<typeof quoteDraftSchema>;
