import {
  belegartWorte,
  DUNNING_LEVELS,
  formatEuro,
  parseTextBlocks,
  parseTextFormatting,
  splitDunningSalutation,
  type Cents,
  type DunningAmounts,
  type DunningLevel,
  type InvoiceDocumentType,
  type Zahlungslink,
} from "@haben/core";
import { dunningLayoutData, dunningRate } from "./dunning-layout-data.ts";
import { accountHolder, formatDate, formatIban } from "./format.ts";
import { TEXTS } from "./i18n.ts";
import { authorData, recipientLines, senderData, senderLine } from "./anschrift.ts";
import { asDraft, draftFilename, footerData, renderDunningPdf, showsCustomerNumber, type DraftPdf } from "./pdf.ts";
import { girocodeSvg } from "./qr.ts";
import { paymentLinkData } from "./zahlungslink.ts";
import type { Buyer, Letterhead, Seller } from "./types.ts";

export interface DunningDocument extends Letterhead {
  level: DunningLevel;
  /** ISO-Datum der Mahnung */
  date: string;
  /** Neue Zahlungsfrist */
  dueDate: string;
  seller: Seller;
  buyer: Buyer;
  /**
   * skontoExpired: Die Rechnung bot Skonto an; nach Fristablauf weist die Mahnung darauf hin, dass es entfallen ist.
   * documentType: Zu einer erhaltenen Gutschrift nennt die Mahnung diese statt der Rechnung (#3744).
   */
  invoice: { number: string; issueDate: string; dueDate: string; skontoExpired?: boolean; gross?: Cents; documentType?: InvoiceDocumentType | null };
  /** Zugeordnete Bank- und Barzahlungen; aufgehobene Originalzeilen bleiben gekennzeichnet erhalten. */
  payments?: { date: string; amount: Cents; via: "bank" | "bar"; text: string; reversed: boolean }[];
  amounts: DunningAmounts;
  /** Zahlungslink aus den Firmendaten (#1912); fehlt = keiner */
  paymentLink?: Zahlungslink;
  intro: string;
  closing: string;
}

/** Druckfertige Texte für templates/mahnung.typ */
export function dunningPdfData(doc: DunningDocument) {
  const { seller, buyer, amounts } = doc;
  const details = dunningLayoutData(doc);
  const { salutation, intro } = splitDunningSalutation(doc.intro.trim());
  const title = DUNNING_LEVELS[doc.level].title;
  const { documentType } = doc.invoice;
  const worte = belegartWorte(documentType);
  const meta = [
    { label: "Datum", value: formatDate(doc.date) },
    { label: worte.nummer, value: doc.invoice.number },
  ];
  if (showsCustomerNumber(doc)) meta.push({ label: "Kundennummer", value: buyer.kundennummer! });

  const rows = [{ label: `Offener ${worte.betrag}`, value: formatEuro(amounts.open) }];
  // Mit Pauschale ist amounts.fee nur der Teil der Mahngebühr, der die Pauschale übersteigt (§ 288 Abs. 5 Satz 3 BGB)
  if (amounts.fee) rows.push({ label: amounts.flatFee ? "Mahngebühr, soweit über der Pauschale" : "Mahngebühr", value: formatEuro(amounts.fee) });
  if (amounts.flatFee) rows.push({ label: "Verzugspauschale (§ 288 Abs. 5 BGB)", value: formatEuro(amounts.flatFee) });
  if (amounts.interest) {
    rows.push({
      label: `Verzugszinsen ${dunningRate(amounts.interestRate)} p. a. für ${amounts.interestDays} Tage`,
      value: formatEuro(amounts.interest),
    });
  }

  const account = seller.iban ? ` auf das Konto IBAN ${formatIban(seller.iban)}${seller.bic ? ` (BIC ${seller.bic})` : ""}` : "";
  const girocode =
    seller.iban && doc.options?.giroCode !== false
      ? girocodeSvg({
          name: accountHolder(seller),
          iban: seller.iban,
          ...(seller.bic ? { bic: seller.bic } : {}),
          amount: amounts.total,
          text: details.paymentDetails.reference,
        })
      : null;
  return {
    ...details,
    docTitle: `${title} zur ${worte.wort} ${doc.invoice.number}`,
    ...authorData(seller),
    title,
    reference: `zur ${worte.wort} ${doc.invoice.number} vom ${formatDate(doc.invoice.issueDate)}`,
    senderLine: senderLine(seller),
    sender: senderData(seller),
    recipient: recipientLines(buyer, seller.land),
    meta,
    salutation,
    intro,
    introFormatted: parseTextFormatting(intro),
    introBlocks: parseTextBlocks(intro),
    invoiceLabels: { number: worte.wort, date: worte.datum },
    invoices: [
      {
        number: doc.invoice.number,
        date: formatDate(doc.invoice.issueDate),
        due: formatDate(doc.invoice.dueDate),
        open: formatEuro(amounts.open),
      },
    ],
    rows,
    total: { label: "Zu zahlen", value: formatEuro(amounts.total) },
    payment: [
      `Bitte überweisen Sie ${formatEuro(amounts.total)} bis zum ${formatDate(doc.dueDate)}${account} unter Angabe der ${documentType ? worte.wort : worte.nummer} ${doc.invoice.number}.`,
      ...(doc.invoice.skontoExpired ? [`Das Skonto aus der ${worte.wort} ist mit Ablauf der Skontofrist entfallen.`] : []),
    ].join(" "),
    qr: girocode,
    ...paymentLinkData(doc.paymentLink, { betrag: amounts.total, nummer: doc.invoice.number, waehrung: "EUR" }, TEXTS.de, doc, girocode),
    totalAmount: amounts.total,
    closing: doc.closing.trim(),
    closingFormatted: parseTextFormatting(doc.closing.trim()),
    closingBlocks: parseTextBlocks(doc.closing.trim()),
    greeting: `Mit freundlichen Grüßen\n${seller.name}`,
    ...footerData(seller, TEXTS.de, doc),
  };
}

export function buildDunningPdf(doc: DunningDocument): Uint8Array {
  return renderDunningPdf(dunningPdfData(doc), doc.date, doc);
}

export function dunningDraftPdfData(doc: DunningDocument) {
  const data = dunningPdfData(doc);
  return asDraft({ ...data, docTitle: `${TEXTS.de.draft.file} – ${data.docTitle}` }, TEXTS.de);
}

/** Mahnung als Entwurf: „ENTWURF“ über jeder Seite, statt der QR-Codes Platzhalter; Mahnungen sind deutsch */
export function buildDunningDraftPdf(doc: DunningDocument): DraftPdf {
  const data = dunningDraftPdfData(doc);
  return { pdf: renderDunningPdf(data, doc.date, doc), filename: draftFilename(data.title, doc.date, TEXTS.de) };
}
