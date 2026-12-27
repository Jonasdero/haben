import {
  datumDeutsch,
  DUNNING_LEVELS,
  type DunningLevel,
  formatEuro,
  formatPercent,
  type MAIL_PLACEHOLDERS,
  skontoFristen,
  type Cents,
  zahlungslinkAdresse,
} from "@haben/core";
import { invoiceKindTitle, texts } from "@haben/dokumente";
import type { schema } from "../../db/index.ts";
import { kundenNamen } from "./beleg-platzhalter.ts";
import { invoiceTitle } from "./invoice-document.ts";
import { invoiceDocumentTotals } from "./invoice-taxes.ts";

/** Werte der Platzhalter in den E-Mail-Vorlagen von Rechnung, Mahnung und Angebot, für invoice-mail.ts */

/** Gesamtbetrag in der Währung der Rechnung, wie auf dem PDF */
export async function documentGross(invoice: typeof schema.invoices.$inferSelect): Promise<Cents> {
  return invoice.currency === "EUR" ? invoice.gross : (await invoiceDocumentTotals(invoice.id)).gross;
}

/** Skontostufen der Rechnung für {zahlbar}: Frist und Satz, ohne Betrag */
function skontoTerms(invoice: typeof schema.invoices.$inferSelect) {
  return invoice.kind === "rechnung" ? skontoFristen(invoice.skonto, invoice.issueDate, invoice.gross) : [];
}

/** Werte aus dem Beleg. Firma, Marke und Absender ergänzt mailChoices für alle Vorlagen. */
type MailValues<G extends keyof typeof MAIL_PLACEHOLDERS> = Record<Exclude<keyof (typeof MAIL_PLACEHOLDERS)[G], "firma" | "marke" | "absender">, string>;

/** `gross` in der Währung der Rechnung (documentGross), `linkVorlage` ist der Zahlungslink aus den Firmendaten (#1912) */
export function invoiceValues(
  invoice: typeof schema.invoices.$inferSelect,
  gross: Cents,
  linkVorlage: string,
  language = invoice.language,
): MailValues<"rechnung"> {
  const betrag = texts(invoice.language, invoice.currency).money(gross);
  const skonto = skontoTerms(invoice);
  // #2635: Lastschriften und bereits bezahlte Rechnungen dürfen keine weitere Zahlung anfordern.
  const zahlbar = invoice.kind === "rechnung" && invoice.gross > 0 && invoice.paymentMethod === "ueberweisung";
  // Wie auf dem Blatt (invoicePaymentLink in packages/dokumente): bei Abtretung zahlte der Kunde sonst an den Verkäufer
  const zahlungslink = (zahlbar && !invoice.factoring && linkAdresse(linkVorlage, invoice, gross)) || "";
  if (language === "en") {
    const t = texts("en");
    const discounts = skonto.map((s) => ` or by ${t.date(s.until)} less ${t.percent(s.percent)} cash discount`).join("");
    return {
      art: invoiceKindTitle(t, invoice),
      nummer: invoice.number ?? "",
      datum: t.date(invoice.issueDate),
      betrag,
      faellig: t.date(invoice.dueDate),
      zahlbar: zahlbar ? `, payable by ${t.date(invoice.dueDate)}${discounts ? ` without deduction${discounts}` : ""}` : "",
      zahlungslink,
      ...kundenNamen(invoice.buyer),
    };
  }
  return {
    art: invoiceTitle(invoice),
    nummer: invoice.number ?? "",
    datum: datumDeutsch(invoice.issueDate),
    betrag,
    faellig: datumDeutsch(invoice.dueDate),
    zahlbar: zahlbar ? `, zahlbar bis zum ${datumDeutsch(invoice.dueDate)}${skonto.length > 0 ? ` ohne Abzug${germanDiscounts(skonto)}` : ""}` : "",
    zahlungslink,
    ...kundenNamen(invoice.buyer),
  };
}

const linkAdresse = (vorlage: string, invoice: typeof schema.invoices.$inferSelect, betrag: Cents) =>
  zahlungslinkAdresse(vorlage, { betrag, nummer: invoice.number ?? "", waehrung: invoice.currency });

function germanDiscounts(skonto: ReturnType<typeof skontoTerms>): string {
  return skonto.map((s) => ` oder bis zum ${datumDeutsch(s.until)} abzüglich ${formatPercent(s.percent)} Skonto`).join("");
}

/** Mahnungen sind deutsch (auch das PDF), also auch Datum und Art in der Mail, selbst bei einer englischen Rechnung */
export function dunningValues(
  dunning: typeof schema.dunnings.$inferSelect,
  invoice: typeof schema.invoices.$inferSelect,
  linkVorlage: string,
): MailValues<"mahnung"> {
  return {
    ...invoiceValues(invoice, dunning.total, "", "de"),
    // Wie auf dem Blatt der Mahnung unabhängig von der Zahlungsart: Auch eine geplatzte Lastschrift soll der Kunde jetzt selbst zahlen
    zahlungslink: linkAdresse(linkVorlage, invoice, dunning.total) ?? "",
    stufe: DUNNING_LEVELS[dunning.level as DunningLevel].label,
    betrag: formatEuro(dunning.total),
    frist: datumDeutsch(dunning.dueDate),
  };
}

export function quoteValues(quote: typeof schema.quotes.$inferSelect): MailValues<"angebot"> {
  const t = texts(quote.language, quote.currency);
  const date = quote.language === "en" ? t.date : datumDeutsch;
  return {
    nummer: quote.number ?? "",
    datum: date(quote.issueDate),
    gueltig: date(quote.validUntil),
    // In der Währung des Angebots, wie auf dem PDF (#2063); gross steht schon darin
    betrag: t.money(quote.gross),
    ...kundenNamen(quote.buyer),
  };
}
