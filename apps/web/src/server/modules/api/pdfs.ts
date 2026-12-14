import { invoiceFilename } from "@haben/dokumente";
import { getInvoice, getQuote, loadQuotePdf } from "../rechnungen/index.ts";
import { fail, fileResult, notFound, type ApiRequest, type ApiResult } from "./http.ts";
import { INVOICE_NOT_FOUND } from "./invoices.ts";
import { QUOTE_NOT_FOUND } from "./quotes.ts";
import type { ApiRoute } from "./routes.ts";
import { generatedPdf } from "../../erzeugtes-pdf.ts";

/*
 * PDF festgeschriebener Rechnungen und Angebote über die REST-API (#2427): genau die Datei, die Haben beim Festschreiben
 * gespeichert hat (bei ZUGFeRD mit eingebettetem XML), unter dem Namen wie im Anhang der E-Mail. Ein Shop oder eine
 * Kundenverwaltung kann sie so selbst anbieten. Entwürfe haben noch kein PDF; ihre Vorschau bleibt in Haben.
 */

const PDF = "application/pdf";

async function invoicePdfHandler(request: ApiRequest): Promise<ApiResult> {
  const found = await getInvoice(request.params.id!);
  if (!found) return notFound(INVOICE_NOT_FOUND);
  const { invoice } = found;
  if (invoice.status === "draft") return fail("conflict", "Die Rechnung ist ein Entwurf; das PDF entsteht beim Festschreiben.");
  const pdf = await generatedPdf(invoice.pdf, invoice.pdfSha256);
  if (!pdf || !invoice.number) return notFound("Zu dieser Rechnung ist kein PDF gespeichert.");
  return fileResult(new Uint8Array(pdf), PDF, invoiceFilename({ ...invoice, number: invoice.number }, "pdf"));
}

async function quotePdfHandler(request: ApiRequest): Promise<ApiResult> {
  const found = await getQuote(request.params.id!);
  if (!found) return notFound(QUOTE_NOT_FOUND);
  if (found.quote.status === "draft") return fail("conflict", "Das Angebot ist ein Entwurf; das PDF entsteht beim Festschreiben.");
  const file = await loadQuotePdf(found.quote.id);
  if (!file) return notFound("Zu diesem Angebot ist kein PDF gespeichert.");
  return fileResult(new Uint8Array(file.pdf), PDF, file.filename);
}

export const INVOICE_PDF_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path: "/rechnungen/{id}/pdf",
    scope: "rechnungen:lesen",
    tag: "Rechnungen",
    summary: "PDF einer festgeschriebenen Rechnung",
    description:
      "Das PDF, das Haben beim Festschreiben gespeichert hat, bei ZUGFeRD mit eingebettetem XML; auch Storno und Korrektur. " +
      "Als Download mit dem Dateinamen wie im Anhang der E-Mail (in der Sprache der Rechnung, etwa Rechnung-<Nummer>.pdf oder Invoice-<Nummer>.pdf).",
    responses: { 200: { schema: null, mediaType: PDF, description: "Das PDF" } },
    errors: { 409: "Die Rechnung ist ein Entwurf" },
    handler: invoicePdfHandler,
  },
];

export const QUOTE_PDF_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path: "/angebote/{id}/pdf",
    scope: "angebote:lesen",
    tag: "Angebote",
    summary: "PDF eines festgeschriebenen Angebots",
    description: "Das PDF, das Haben beim Festschreiben gespeichert hat, als Download (Angebot-<Nummer>.pdf).",
    responses: { 200: { schema: null, mediaType: PDF, description: "Das PDF" } },
    errors: { 409: "Das Angebot ist ein Entwurf" },
    handler: quotePdfHandler,
  },
];
