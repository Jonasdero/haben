import { invoicePosting, legacyCorrectionPosting, type Erloeswaehrung, type InvoiceRevenuePosition, type InvoiceTotals, type Kontenrahmen } from "@haben/core";
import type { Db, Tx } from "../../db/index.ts";
import { advanceInvoicePosting } from "./advance-invoice.ts";
import { ausDerVorgaengerBuchhaltung, invoicePostingMode, invoiceVatDate } from "./invoice-tax.ts";
import type { Invoice } from "./invoices.ts";
import { steuerDerKorrektur } from "./rechnung-kost1.ts";

/** Derselbe lesende Buchungsplan für Festschreibung und den Übergang alter EÜR-Ketten, ohne zweite Kontierungsformel. */
export async function invoiceBookings(
  tx: Db | Tx,
  invoice: Invoice,
  totals: InvoiceTotals,
  frame: Kontenrahmen,
  assetDisposal = false,
  corrects?: Invoice,
  positionen?: readonly InvoiceRevenuePosition[],
  waehrung?: Erloeswaehrung,
) {
  const versteuerung = await invoicePostingMode(invoice, tx);
  const steuer = positionen?.some(({ kost1 }) => kost1) ? await steuerDerKorrektur(tx, invoice, corrects, totals.taxes) : undefined;
  const bookings =
    invoice.advanceAccounting === "deferred"
      ? await advanceInvoicePosting(invoice, totals, frame, tx, assetDisposal, positionen, waehrung, steuer)
      : [
          {
            date: await invoiceVatDate(invoice, tx),
            // Übernommene Erlöse stehen in den alten Büchern; auch spätere Korrektur-Stornos folgen deren Ursprung.
            lines: (await ausDerVorgaengerBuchhaltung(tx, corrects))
              ? legacyCorrectionPosting(totals, frame, versteuerung)
              : invoicePosting(totals, frame, versteuerung, invoice.taxTreatment, assetDisposal, positionen, waehrung, steuer),
          },
        ];
  return bookings;
}
