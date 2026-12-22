import { fixedRate, type OutgoingTaxDetails, type TaxTreatment } from "@haben/core";
import { useMemo } from "react";
import { flushSync } from "react-dom";
import { POSITIONS_FELDER, positionsSchluessel } from "../lib/editor-lines.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { einzigerAnsprechpartner, steuerBeiKundenwechsel } from "../lib/invoice.ts";
import type { ContactChoice } from "./ContactCombobox.tsx";
import type { SavedContact } from "./ContactForm.tsx";
import { steuerVorgabeHinweis } from "./ContactSteuerVorgabe.tsx";
import { deliveryNachKundenwechsel } from "./DeliveryAddressFields.tsx";
import { toSkontoRows } from "./SkontoFields.tsx";
import { abschnitteFuerFelder } from "./invoice-editor-abschnitte.ts";
import { editorFieldErrors, editorLines, editorNumber, editorPayment } from "./invoice-editor-figures.ts";
import type { InvoiceEditorState } from "./use-invoice-editor-state.ts";

// Aus dem Eingabestand abgeleitet: Summen, Nummer, Fälligkeit, Prüfung der Felder; dazu die Auswahl, die weitere Felder mitsetzt

export function useInvoiceEditorFigures(state: InvoiceEditorState) {
  const { aufklappen, contactId, contacts, setAttempted } = state;
  const contact = contacts.find((c) => c.id === contactId) ?? null;
  const contactChoices: ContactChoice[] = useMemo(
    () =>
      contacts.map((c) => ({
        id: c.id,
        name: c.name,
        ort: c.ort,
        nummer: c.kundennummer,
        ustId: c.ustId,
        isCustomer: c.isCustomer,
        isSupplier: false,
        lastUsed: c.lastUsed ?? null,
      })),
    [contacts],
  );
  const lineFigures = editorLines(state);
  const number = editorNumber(state, contact);
  const payment = editorPayment(state, lineFigures, number.term, number.termValid);
  const fehler = editorFieldErrors(state, number, payment);
  const { form, error, check, checkNur } = useSubmitCheck(fehler);
  /**
   * Wie check, dazu die Markierungen an Positionen und Skonto, die bisher erst nach einem Versuch erschienen. Liegt ein Fehler in
   * einem zugeklappten Abschnitt, klappt er zuerst auf: Sonst fände der Fokus das Feld nicht, und die Meldung bliebe unsichtbar.
   */
  const pruefe = (ohne: readonly string[] = []) => {
    setAttempted(true);
    const betroffen = abschnitteFuerFelder(Object.keys(fehler).filter((feld) => fehler[feld] && !ohne.includes(feld)));
    if (betroffen.length > 0) flushSync(() => aufklappen(betroffen.map((t) => t.abschnitt)));
    return check(ohne);
  };
  /** Nur die Felder einer Position, etwa vor „Als Artikel speichern“; Fehler anderer Felder bleiben, wie sie sind */
  const pruefePosition = (key: number) => {
    if (checkNur(POSITIONS_FELDER.map((feld) => positionsSchluessel(key, feld)))) return true;
    // Das erste Feld mit Fehler dieser Position, nicht das des Formulars: Andere Positionen können schon markiert sein
    document.querySelector<HTMLElement>(`[data-line-key="${key}"] [aria-invalid="true"]`)?.focus();
    return false;
  };
  const choices = editorChoices(state, lineFigures.schluss, payment.lastschrift, number);

  /** Unter „Kunde“: Seine Vorgabe passt nicht mehr zur Kleinunternehmerregelung (#3502); nicht, wenn die Umsatzsteuer feststeht */
  const vorgabeHinweis = state.steuerFest
    ? undefined
    : steuerVorgabeHinweis(contact?.taxTreatment, state.kleinunternehmer, payment.kleinunternehmerAmLeistungstag);

  return { contact, contactChoices, vorgabeHinweis, ...lineFigures, ...number, ...payment, form, error, pruefe, pruefePosition, ...choices };
}

export type InvoiceEditorFigures = InvoiceEditorState & ReturnType<typeof useInvoiceEditorFigures>;

/** Auswahl, die weitere Felder mitsetzt: Steuer, Kunde, Art, Angebot und abgezogene Abschläge */
function editorChoices(state: InvoiceEditorState, schluss: boolean, lastschrift: boolean, { term, termValid }: { term: number; termValid: boolean }) {
  const { abschlaege, bankverbindungen, companySkonto, contactId, contactPersons, contacts, deducts, delivery, kind, mandates, quoteId, quotes, touch } = state;
  const { kleinunternehmer, lines, steuerFest, taxTreatment } = state;
  const {
    setBankverbindungId,
    setContactId,
    setContactPersonId,
    setDeducts,
    setDelivery,
    setFormat,
    setLanguage,
    setLines,
    setMandateId,
    setQuoteId,
    setExemptionReason,
    setSkontoRows,
    setSteuerFest,
    setTaxDetails,
    setTaxTreatment,
    setVariant,
  } = state;
  /** Schlussrechnung zu einem Angebot: dessen Abschläge vorschlagen, sonst alle offenen des Kunden */
  const suggestedDeducts = (forQuote: string, forContact = contactId) =>
    abschlaege.filter((a) => a.contactId === forContact && (!forQuote || a.quoteId === forQuote)).map((a) => a.id);

  function chooseTreatment(value: TaxTreatment) {
    setSteuerFest(true);
    touch(setTaxTreatment)(value);
    // Ein fester Satz der Behandlung (ohne Steuerausweis 0 %) gilt für alle Positionen
    const rate = fixedRate(value);
    if (rate !== null) setLines((prev) => prev.map((line) => ({ ...line, taxRate: rate })));
  }

  /** Vorschrift, Bestätigungen und Hinweis gehören zur gewählten Umsatzsteuer: Auch sie halten sie beim Kundenwechsel fest */
  function chooseTaxDetails(value: OutgoingTaxDetails) {
    setSteuerFest(true);
    touch(setTaxDetails)(value);
  }

  function chooseExemptionReason(value: string) {
    setSteuerFest(true);
    touch(setExemptionReason)(value);
  }

  /** Umsatzsteuer des neuen Kunden (#2512), solange sie niemand selbst gewählt hat */
  function steuerNachKunde(chosen: Parameters<typeof steuerBeiKundenwechsel>[0]) {
    if (steuerFest) return;
    const neu = steuerBeiKundenwechsel(chosen, kleinunternehmer, taxTreatment, lines);
    setTaxTreatment(neu.taxTreatment);
    setTaxDetails(neu.taxDetails);
    setExemptionReason(neu.exemptionReason);
    // Auf den neuesten Stand: setLanguage hat die Positionen eben erst übersetzt (#2150)
    setLines((prev) => steuerBeiKundenwechsel(chosen, kleinunternehmer, taxTreatment, prev).lines);
  }

  /** saved: gerade im Dialog angelegt, steht also noch nicht in contacts */
  function chooseContact(value: string, saved?: SavedContact) {
    touch(setContactId)(value);
    // Ein Ansprechpartner gehört zu genau einem Kunden; hat der neue genau einen aktiven, ist er gleich gewählt (#1335)
    if (value !== contactId) setContactPersonId(einzigerAnsprechpartner(contactPersons, value));
    const chosen = saved ?? contacts.find((c) => c.id === value);
    // Bevorzugtes Zahlungskonto des Kunden, sonst der Standard (#1887), wie kontaktBankverbindung im Server
    if (value !== contactId) {
      const vorgabe = contacts.find((c) => c.id === value)?.bankverbindungId;
      setBankverbindungId(bankverbindungen.some((b) => b.id === vorgabe) ? vorgabe! : "");
    }
    // Lieferanschrift (#913)
    if (value !== contactId) setDelivery(deliveryNachKundenwechsel(delivery, contacts.find((c) => c.id === value)?.lieferanschriften));
    if (chosen?.defaultFormat) setFormat(chosen.defaultFormat);
    else if (chosen?.leitwegId) setFormat("xrechnung-cii");
    if (chosen) setLanguage(chosen.language ?? "de");
    if (value !== contactId) steuerNachKunde(chosen);
    // Skonto des Kunden, sonst aus den Firmendaten; Fristen über das Zahlungsziel hinaus entfallen (wie defaultSkonto)
    if (chosen && kind === "rechnung") {
      setSkontoRows(toSkontoRows((chosen.skonto ?? companySkonto).filter((s) => !termValid || s.days <= term)));
    }
    // Ein Mandat gehört zu genau einem Kunden: das jüngste gültige des neuen
    if (lastschrift) setMandateId(mandates.find((m) => m.contactId === value)?.id ?? "");
    // Ein Angebot gehört zu genau einem Kunden
    const keptQuote = quotes.some((q) => q.id === quoteId && q.contactId === value) ? quoteId : "";
    setQuoteId(keptQuote);
    // Schlussrechnung: alle offenen Abschläge des neuen Kunden (bzw. des Angebots) vorschlagen
    setDeducts(suggestedDeducts(keptQuote, value));
  }

  function chooseVariant(value: "abschlag" | "schluss" | null) {
    touch(setVariant)(value);
    if (value === "schluss" && deducts.length === 0) setDeducts(suggestedDeducts(quoteId));
  }

  function chooseQuote(value: string) {
    touch(setQuoteId)(value);
    if (schluss) setDeducts(suggestedDeducts(value));
  }

  function toggleDeduct(abschlagId: string, on: boolean) {
    touch(setDeducts)(on ? [...deducts, abschlagId] : deducts.filter((d) => d !== abschlagId));
  }

  return { chooseContact, chooseExemptionReason, chooseQuote, chooseTaxDetails, chooseTreatment, chooseVariant, toggleDeduct };
}
