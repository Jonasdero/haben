import { type Zahlungslink, zahlungslinkAdresse, type ZahlungslinkWerte } from "@haben/core";
import { activeFactoring, collectedByDirectDebit, paidInvoicePayment } from "./format.ts";
import type { Texts } from "./i18n.ts";
import { qrSvgNeben } from "./qr.ts";
import type { InvoiceDocument, Letterhead } from "./types.ts";

/** Zahlungslink für die Vorlagen (#1912): Adresse, QR-Code und Beschriftung; alles null ohne Link oder mit ausgeschaltetem Schalter */
export function paymentLinkData(
  link: Zahlungslink | undefined,
  werte: ZahlungslinkWerte,
  t: Pick<Texts, "paymentLink">,
  { options, language }: Pick<Letterhead, "options"> & { language?: "de" | "en" },
  girocode: string | null,
) {
  // Ältere gespeicherte Gestaltung kennt den Schalter nicht
  const adresse = link && options?.paymentLink !== false ? zahlungslinkAdresse(link.vorlage, werte) : null;
  if (!link || !adresse) return { paymentLink: null, paymentLinkQr: null, paymentLinkLabel: null };
  // Die eigene Beschriftung ist deutsch wie der eigene Zahlungssatz (#1211)
  return { paymentLink: adresse, paymentLinkQr: qrSvgNeben(adresse, girocode), paymentLinkLabel: (language !== "en" && link.text) || t.paymentLink };
}

/** Wie der GiroCode nur, wo der Kunde noch überweisen soll; nicht bei Abtretung, sonst zahlte er an den Verkäufer statt an den Factor */
export function invoicePaymentLink(doc: InvoiceDocument, t: Texts, girocode: string | null) {
  const zahlbar = doc.kind === "rechnung" && !paidInvoicePayment(doc) && !collectedByDirectDebit(doc) && !activeFactoring(doc);
  return paymentLinkData(zahlbar ? doc.paymentLink : undefined, { betrag: doc.totals.gross, nummer: doc.number, waehrung: doc.currency }, t, doc, girocode);
}
