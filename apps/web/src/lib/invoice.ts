import type { DeliveryAddress } from "@haben/dokumente";
import type { DraftInput } from "../server/modules/rechnungen/index.ts";

/** Zahlungsziel aus einem Formularfeld, einschließlich sofortiger Fälligkeit bei ausdrücklich eingetragener Null. */
export function gueltigesZahlungsziel(eingabe: string): boolean {
  const tage = Number(eingabe);
  return eingabe.trim() !== "" && Number.isInteger(tage) && tage >= 0 && tage <= 120;
}

export type InvoiceFormat = DraftInput["format"];

export const FORMAT_LABEL: Record<InvoiceFormat, string> = {
  zugferd: "ZUGFeRD · EN 16931 (PDF mit XML)",
  "xrechnung-cii": "XRechnung 3.0 (CII)",
  "xrechnung-ubl": "XRechnung 3.0 (UBL)",
};
export const FORMATS = Object.keys(FORMAT_LABEL) as InvoiceFormat[];
/** Einträge der Auswahl „E-Rechnungsformat“: kurzer Name, darunter wofür (#355) */
export const FORMAT_OPTIONEN: { value: InvoiceFormat; label: string; closedLabel: string; description: string }[] = [
  {
    value: "zugferd",
    label: "ZUGFeRD (EN 16931)",
    closedLabel: FORMAT_LABEL.zugferd,
    description: "PDF mit eingebettetem XML, lesbar für Menschen und Programme.",
  },
  { value: "xrechnung-cii", label: "XRechnung 3.0 (CII)", closedLabel: FORMAT_LABEL["xrechnung-cii"], description: "Nur XML, etwa für Behörden; Syntax CII." },
  { value: "xrechnung-ubl", label: "XRechnung 3.0 (UBL)", closedLabel: FORMAT_LABEL["xrechnung-ubl"], description: "Nur XML, etwa für Behörden; Syntax UBL." },
];

export const KIND_TITLE = { rechnung: "Rechnung", storno: "Stornorechnung", korrektur: "Rechnungskorrektur", angebot: "Angebot" } as const;
export const VARIANT_TITLE = { abschlag: "Abschlagsrechnung", schluss: "Schlussrechnung" } as const;

/** Überschrift einer Rechnung: Abschlags- und Schlussrechnung heißen so, sonst nach Art */
export function invoiceTitle(kind: keyof typeof KIND_TITLE, variant?: keyof typeof VARIANT_TITLE | null): string {
  return kind === "rechnung" && variant ? VARIANT_TITLE[variant] : KIND_TITLE[kind];
}

/** Ansprechpartner eines Kunden, wie der Entwurf sie zur Auswahl hat (ContactPersonOption) */
interface DraftPerson {
  id: string;
  contactId: string;
  deactivated: boolean;
}

/**
 * Der einzige aktive Ansprechpartner des Kunden, sonst leer (#1335): Hat der Kunde genau einen, ist er im Entwurf von
 * Rechnung und Angebot gleich ausgewählt und lässt sich mit „Keiner“ abwählen.
 */
export function einzigerAnsprechpartner(persons: readonly DraftPerson[], contactId: string): string {
  const aktive = persons.filter((p) => p.contactId === contactId && !p.deactivated);
  return aktive.length === 1 ? aktive[0]!.id : "";
}

interface DraftContact<S, L> {
  id: string;
  isCustomer: boolean;
  defaultFormat: InvoiceFormat | null;
  leitwegId: string | null;
  language: L;
  skonto: S[] | null;
  bankverbindungId?: string | null;
  lieferanschriften?: readonly (DeliveryAddress & { vorgabe: boolean })[];
}

/** Höchstzahl gespeicherter Lieferanschriften je Kontakt (#913): eine Grenze gegen versehentliche Massen, keine fachliche */
export const MAX_LIEFERANSCHRIFTEN = 50;

/** Die gespeicherte Lieferanschrift, die Vorgabe des Kunden ist (#913), als Kopie für den Beleg; sonst null */
export function lieferVorgabe(saved: DraftContact<unknown, unknown>["lieferanschriften"]): DeliveryAddress | null {
  const vorgabe = saved?.find((s) => s.vorgabe);
  if (!vorgabe) return null;
  const { vorgabe: _vorgabe, ...address } = vorgabe;
  return address;
}

/**
 * Neuer Entwurf für einen Kunden (Kontaktseite, #1557; Schlussrechnung) mit seinen Vorgaben wie beim Wählen im Editor
 * (chooseContact in use-invoice-editor-figures.ts): Format (mit Leitweg-ID XRechnung), Sprache, Skonto ohne Fristen über das
 * Zahlungsziel hinaus, der einzige aktive Ansprechpartner (einzigerAnsprechpartner), das bevorzugte Zahlungskonto (#1887), die Lieferanschrift aus der Vorgabe (#913). null, wenn der Kontakt fehlt (archiviert, unbekannt) oder kein Kunde ist.
 */
export function customerDraft<S extends { days: number }, L, D extends { format: InvoiceFormat; paymentTermDays: number }>(
  draft: D,
  contacts: readonly DraftContact<S, L>[],
  contactId: string | null | undefined,
  companySkonto: readonly S[],
  persons: readonly DraftPerson[] = [],
  /** Weitere Zahlungskonten (#1887): das bevorzugte des Kunden, solange es das Konto gibt */
  bankverbindungen: readonly { id: string }[] = [],
):
  | (Omit<D, "contactId" | "language" | "format" | "skonto"> & {
      contactId: string;
      language: L;
      format: InvoiceFormat;
      skonto: S[];
      contactPersonId: string;
      bankverbindungId: string | null;
      deliveryAddress: DeliveryAddress | null;
    })
  | null {
  const contact = contacts.find((c) => c.id === contactId && c.isCustomer);
  if (!contact) return null;
  return {
    ...draft,
    contactId: contact.id,
    language: contact.language,
    format: contact.defaultFormat ?? (contact.leitwegId ? ("xrechnung-cii" as const) : draft.format),
    skonto: (contact.skonto ?? companySkonto).filter((s) => s.days <= draft.paymentTermDays),
    contactPersonId: einzigerAnsprechpartner(persons, contact.id),
    bankverbindungId: bankverbindungen.some((b) => b.id === contact.bankverbindungId) ? contact.bankverbindungId! : null,
    deliveryAddress: lieferVorgabe(contact.lieferanschriften),
  };
}

/** Ob Seite und Vorschaufenster einer festgeschriebenen Rechnung die Karte „Zahlungen“ zeigen: etwas gezahlt oder noch offen */
export function zeigtZahlungskarte(kind: string, zahlungen: number, offen: number): boolean {
  return zahlungen > 0 || (offen > 0 && kind !== "storno");
}
