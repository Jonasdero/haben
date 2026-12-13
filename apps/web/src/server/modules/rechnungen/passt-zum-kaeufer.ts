import type { IncomingInvoice } from "@haben/dokumente";

/** USt-IdNr. ohne Leerzeichen und in Großbuchstaben, leer als undefined */
const ustIdOf = (vatId: string | null | undefined) => vatId?.replace(/\s/g, "").toUpperCase() || undefined;

/** Ob ein Kontakt der Käufer der E-Rechnung ist: über die USt-IdNr., ohne sie über den Namen (BT-44, BT-48) */
export function passtZumKaeufer(invoice: Pick<IncomingInvoice, "buyer">, kontakt: { name: string; ustId: string }): boolean {
  const buyerUst = ustIdOf(invoice.buyer?.vatId);
  const buyerName = invoice.buyer?.name?.trim().toLowerCase();
  if (buyerUst) return ustIdOf(kontakt.ustId) === buyerUst;
  return Boolean(buyerName) && kontakt.name.trim().toLowerCase() === buyerName;
}
