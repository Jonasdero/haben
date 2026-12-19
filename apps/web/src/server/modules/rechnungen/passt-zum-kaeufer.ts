import type { IncomingInvoice } from "@haben/dokumente";

/** USt-IdNr. ohne Leerzeichen und in Großbuchstaben, leer als undefined */
const ustIdOf = (vatId: string | null | undefined) => vatId?.replace(/\s/g, "").toUpperCase() || undefined;

/** Ob ein Kontakt der Käufer der E-Rechnung ist: über die USt-IdNr., ohne sie über den Namen (BT-44, BT-48); ein Sammelkontakt nie von selbst */
export function passtZumKaeufer(invoice: Pick<IncomingInvoice, "buyer">, kontakt: { name: string; ustId: string }): boolean {
  const buyerUst = ustIdOf(invoice.buyer?.vatId);
  const buyerName = invoice.buyer?.name?.trim().toLowerCase();
  if (buyerUst) return ustIdOf(kontakt.ustId) === buyerUst;
  return Boolean(buyerName) && kontakt.name.trim().toLowerCase() === buyerName;
}

/**
 * Ob eine genannte `contactId` zur E-Rechnung gehören darf (#3442): der Käufer, oder ein Sammelkontakt, wenn der Käufer keine
 * USt-IdNr. nennt. Ein Unternehmen mit USt-IdNr. gehört an seinen eigenen Kontakt; den Sammelkontakt wählt Haben nie von selbst,
 * nur wer ihn nennt (REST-API) oder im Formular wählt.
 */
export function zuordnungErlaubt(invoice: Pick<IncomingInvoice, "buyer">, kontakt: { name: string; ustId: string; isSammelkontakt?: boolean }): boolean {
  return passtZumKaeufer(invoice, kontakt) || (kontakt.isSammelkontakt === true && !ustIdOf(invoice.buyer?.vatId));
}
