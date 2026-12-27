import type { OutgoingTaxDetails, TaxTreatment } from "@haben/core";
import type { ForeignInvoiceInput, ForeignInvoiceProposal, ForeignRead } from "./fremdrechnung.ts";

/*
 * „Alle eindeutigen übernehmen“ unter „Zu übernehmen“ (#2628): Eine Ausgangsrechnung aus dem Fremdsystem ist eindeutig, wenn das
 * Formular nichts zu entscheiden hätte. Dann übernimmt eine Bestätigung für alle, was sonst je ein Klick auf „Übernehmen“ im
 * unveränderten Formular wäre; gebucht wird mit denselben Prüfungen (adoptForeignInvoiceFile). Sonst bleibt die Datei mit Grund
 * beim Formular.
 *
 * Eindeutig ist die Steuer nur, wenn die Kategorien der E-Rechnung (EN 16931, UNCL 5305) genau eine Behandlung zulassen: S zu 19 %
 * oder 7 % ist regulär, E ist beim Kleinunternehmer § 19 UStG. O ist es nicht: Auch beim Kleinunternehmer kann der Umsatz nicht
 * im Inland steuerbar sein (Leistungsort im Ausland, § 3a UStG), und das bucht auf ein anderes Konto. Z, AE, K, G, O sowie E ohne
 * Kleinunternehmer verlangen eine Angabe, die nur der Mensch macht (Befreiungsvorschrift, Leistungsort, Lieferung oder Leistung),
 * und bleiben beim Formular. Ebenso eine Rechnung ins EU-Ausland, solange Privatkunde und Art der Leistung offen sind (#3656;
 * eindeutigeFremdrechnung kennt das Land des Kunden).
 */

/** Ob die Datei ohne Formular übernommen werden kann, und wenn nicht, warum */
export type Eindeutig =
  | { eindeutig: true; angaben: ForeignInvoiceInput; nummer: string; kunde: string; steuer: string; kostenstellen: string[]; brutto: number }
  | { eindeutig: false; nummer: string | null; grund: string };

const REGULAERE_SAETZE = new Set([700, 1900]);
const KLEINUNTERNEHMER_KATEGORIEN = new Set(["E"]);

/** Die eine Behandlung, die die Steuerkategorien zulassen, oder der Grund, warum es keine eindeutige gibt */
function behandlung(read: Exclude<ForeignRead, null | "unlesbar">, kleinunternehmer: boolean): { treatment: TaxTreatment } | { grund: string } {
  const taxes = read.invoice.taxes;
  if (kleinunternehmer) {
    const fremd = taxes.find((t) => !KLEINUNTERNEHMER_KATEGORIEN.has(t.category));
    if (!fremd) return { treatment: "kleinunternehmer" };
    return { grund: `Steuerkategorie ${fremd.category} passt nicht eindeutig zur Kleinunternehmerregelung (§ 19 UStG).` };
  }
  const fremd = taxes.find((t) => t.category !== "S" || !REGULAERE_SAETZE.has(t.rate));
  if (!fremd) return { treatment: "regulaer" };
  return { grund: `Steuerkategorie ${fremd.category} zu ${fremd.rate / 100} % ist nicht eindeutig: Die Steuerbehandlung wählst du im Formular.` };
}

function steuerangaben({ assetDisposal, euConsumer }: ForeignInvoiceProposal): OutgoingTaxDetails | null {
  if (!assetDisposal && !euConsumer) return null;
  return { exemption: null, ancillary: null, foreignPlace: null, assetDisposal, ...(euConsumer ? { euConsumer } : {}) };
}

/** Die Steuerbehandlung für die Rückfrage, wie das Formular sie zeigt: „§ 19 UStG“ oder die Sätze, etwa „19 % und 7 % USt“ */
export function steuerText(angaben: Pick<ForeignInvoiceInput, "taxTreatment" | "taxes">): string {
  if (angaben.taxTreatment === "kleinunternehmer") return "§ 19 UStG";
  const saetze = [...new Set(angaben.taxes.map((t) => t.rate))].sort((a, b) => b - a);
  return `${saetze.map((r) => `${r / 100} %`).join(" und ")} USt`;
}

/**
 * Die Angaben, mit denen das Formular die Datei unverändert übernähme, oder der Grund, warum es etwas zu entscheiden gäbe.
 * `faelligkeitGenannt`: Ohne Fälligkeit in Datei oder Angaben schlägt der Vorschlag 14 Tage vor, eine Annahme, die der Mensch bestätigt.
 * Ebenso ohne Leistungsdatum: Dann gälte das Rechnungsdatum als Monat der Leistung (§ 13 Abs. 1 Nr. 1 a UStG, leistungsdatum.ts).
 */
export function eindeutigeAngaben(
  proposal: ForeignInvoiceProposal,
  read: ForeignRead,
  { kleinunternehmer, faelligkeitGenannt }: { kleinunternehmer: boolean; faelligkeitGenannt: boolean },
): { angaben: ForeignInvoiceInput } | { grund: string } {
  if (read === null) return { grund: "Das PDF enthält keine E-Rechnung." };
  if (read === "unlesbar") return { grund: "Die E-Rechnung im PDF lässt sich nicht lesen." };
  if (proposal.cancels || proposal.korrigiert || proposal.vorStart || read.invoice.isCreditNote)
    return { grund: "Ein Storno oder eine Rechnungskorrektur übernimmst du einzeln." };
  // Eine Gutschrift prüft man einzeln: Ihre Steuer muss zur eigenen Versteuerung passen, und das entscheidet der Mensch
  if (proposal.art === "gutschrift") return { grund: "Eine Gutschrift übernimmst du einzeln." };
  if (proposal.warnings.length > 0) return { grund: proposal.warnings.join(" ") };
  if (!proposal.contactId) {
    return {
      grund: proposal.buyerName
        ? `Zu „${proposal.buyerName}“ gibt es keinen eindeutigen Kunden.`
        : "Die E-Rechnung nennt keinen Kunden, der zu einem Kontakt passt.",
    };
  }
  if (!faelligkeitGenannt) return { grund: "Die Rechnung nennt kein Fälligkeitsdatum." };
  // Ohne Leistungsdatum (BT-72) oder -zeitraum (BG-14) in Datei oder Angaben gälte das Rechnungsdatum als Monat der Leistung
  if (proposal.serviceFrom === null && proposal.serviceTo === null) return { grund: "Die Rechnung nennt kein Leistungsdatum und keinen Leistungszeitraum." };
  const steuer = behandlung(read, kleinunternehmer);
  if ("grund" in steuer) return steuer;
  return {
    angaben: {
      number: proposal.number,
      issueDate: proposal.issueDate,
      dueDate: proposal.dueDate,
      serviceFrom: proposal.serviceFrom,
      serviceTo: proposal.serviceTo,
      contactId: proposal.contactId,
      taxTreatment: steuer.treatment,
      exemptionReason: "",
      // Wie im Formular: Verkauf aus dem Anlagevermögen (#2873) und Privatkunde im EU-Ausland (#3656) nennen nur die Angaben der REST-API
      taxDetails: steuerangaben(proposal),
      taxes: proposal.taxes,
      buyerOrderReference: proposal.buyerOrderReference,
      sellerOrderReference: proposal.sellerOrderReference,
      paymentReference: proposal.paymentReference,
      kost1Id: proposal.kost1Id,
      kost2Id: proposal.kost2Id,
    },
  };
}
