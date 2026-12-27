import { fixedRate, type OutgoingTaxDetails, type TaxTreatment, zahlungsVorgabe } from "@haben/core";
import { useMemo } from "react";
import { flushSync } from "react-dom";
import { POSITIONS_FELDER, positionsSchluessel } from "../lib/editor-lines.ts";
import { euFrage, nurEuKundeGeaendert, ohneEuKunde } from "../lib/eu-kunde.ts";
import { kostenNachWechsel, kostenstellenDesProfils } from "../lib/marken-kostenstellen.ts";
import { texteImProfil } from "../lib/standard-texte.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { steuerBeiKundenwechsel, vorgewaehlterAnsprechpartner } from "../lib/invoice.ts";
import type { ContactChoice } from "./ContactCombobox.tsx";
import type { SavedContact } from "./ContactForm.tsx";
import { steuerVorgabeHinweis } from "./ContactSteuerVorgabe.tsx";
import { deliveryNachKundenwechsel } from "./DeliveryAddressFields.tsx";
import { toSkontoRows } from "./SkontoFields.tsx";
import type { ContactOption } from "./invoice-editor-types.ts";
import { abschnitteFuerFelder } from "./invoice-editor-abschnitte.ts";
import { editorFieldErrors, editorLines, editorNumber, editorPayment, pflichtfelderZumFestschreiben } from "./invoice-editor-figures.ts";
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
  const { kind, kleinunternehmer, taxDetails: details, taxTreatment: treatment } = state;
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
  /** Wie `pruefe`, aber ohne die Pflichtfelder der Artikel (#1142): für alles, was den Entwurf nicht festschreibt */
  const pruefeEntwurf = (ohne: readonly string[] = []) => pruefe([...ohne, ...Object.keys(pflichtfelderZumFestschreiben(state))]);
  /** Nur die Felder einer Position, etwa vor „Als Artikel speichern“; Fehler anderer Felder bleiben, wie sie sind */
  const pruefePosition = (key: number) => {
    if (checkNur(POSITIONS_FELDER.map((feld) => positionsSchluessel(key, feld)))) return true;
    // Das erste Feld mit Fehler dieser Position, nicht das des Formulars: Andere Positionen können schon markiert sein
    document.querySelector<HTMLElement>(`[data-line-key="${key}"] [aria-invalid="true"]`)?.focus();
    return false;
  };
  const choices = editorChoices(state, lineFigures.schluss, payment.lastschrift, number);

  /** Unter „Kunde“: Seine Vorgabe passt nicht mehr zur Kleinunternehmerregelung (#3502); nicht, wenn die Umsatzsteuer feststeht */
  const vorgabeHinweis = state.steuerFest ? undefined : steuerVorgabeHinweis(contact?.taxTreatment, state.kleinunternehmer);

  /** Kunde im EU-Ausland: Frage nach Privatkunde und Art der Leistung (#3656), nur auf der Rechnung */
  const { kleinunternehmerAmLeistungstag, leistungstag } = payment;
  const euKunde = kind === "rechnung" ? euFrage({ treatment, details, kunde: contact, kleinunternehmer, kleinunternehmerAmLeistungstag, leistungstag }) : null;

  return {
    contact,
    contactChoices,
    vorgabeHinweis,
    euKunde,
    ...lineFigures,
    ...number,
    ...payment,
    form,
    error,
    pruefe,
    pruefeEntwurf,
    pruefePosition,
    ...choices,
  };
}

export type InvoiceEditorFigures = InvoiceEditorState & ReturnType<typeof useInvoiceEditorFigures>;

/** Zahlungsziel: selbst eingetragen oder vom Kunden (#2585), dann mit seinem Skonto */
function zahlungszielChoices(state: InvoiceEditorState, { term, termValid }: { term: number; termValid: boolean }) {
  const { companyPaymentTermDays, companySkonto, setPaymentTermDays, setSkontoRows, setZielFest, touch, zielFest } = state;

  /** Eigene Eingabe: Das Zahlungsziel folgt danach nicht mehr dem Kunden */
  function choosePaymentTerm(value: string) {
    setZielFest(true);
    touch(setPaymentTermDays)(value);
  }

  /**
   * Zahlungsziel des neuen Kunden, solange es niemand selbst eingetragen hat, und sein Skonto, gemessen am geltenden Ziel. Ein
   * geleertes Kundenfeld bringt beides aus den Firmendaten zurück: Stufen des alten Kunden wären länger als deren Ziel.
   */
  function zahlungNachKunde(chosen: ContactOption | SavedContact | undefined) {
    // Ein ungültig eingetragenes Ziel filtert nicht; „Zahlungsziel“ zeigt dann den Fehler
    const festes = zielFest ? (termValid ? term : Number.POSITIVE_INFINITY) : undefined;
    const firma = { paymentTermDays: companyPaymentTermDays, skonto: companySkonto };
    const vorgabe = zahlungsVorgabe(firma, chosen && { paymentTermDays: chosen.paymentTermDays, skonto: chosen.skonto ?? null }, festes);
    if (!zielFest) setPaymentTermDays(String(vorgabe.paymentTermDays));
    if (chosen || !zielFest) setSkontoRows(toSkontoRows(vorgabe.skonto));
  }

  return { choosePaymentTerm, zahlungNachKunde };
}

/**
 * Kostenstellen der Marke (#245) nach einem Wechsel von Profil oder Rechnungsart: Vorgabe und Positionen gehen mit, solange
 * sie die bisherige haben. Eine Ersatzrechnung behält die ihres Originals.
 */
function kostenstellenWechseln(state: InvoiceEditorState, neu: Partial<Pick<InvoiceEditorState, "letterheadProfileId" | "variant" | "advanceType">>) {
  const { kind, kostenvorgabe, markenprofile, replaces, setKostenvorgabe, setLines } = state;
  if (kind !== "rechnung" || replaces) return;
  const vorgabe = (stand: Pick<InvoiceEditorState, "letterheadProfileId" | "variant" | "advanceType">) =>
    kostenstellenDesProfils(markenprofile, stand.letterheadProfileId, stand);
  const wechsel = (lines: InvoiceEditorState["lines"]) => kostenNachWechsel({ ...kostenvorgabe, lines }, vorgabe(state), vorgabe({ ...state, ...neu }));
  const { defaultKost1Id, defaultKost2Id } = wechsel([]);
  setKostenvorgabe({ defaultKost1Id, defaultKost2Id });
  setLines((prev) => wechsel(prev).lines);
}

/** Markenprofil (#245), selbst gewählt oder mit dem Kunden; Einleitung und Hinweis wechseln mit, solange sie der Standard des bisherigen sind */
function markenprofilWahl(state: InvoiceEditorState) {
  const { intro, kind, letterheadProfileId, markenprofile, note, setIntro, setLetterheadProfileId, setNote, textBlocks, touch } = state;
  return function chooseMarkenprofil(value: string) {
    touch(setLetterheadProfileId)(value);
    if (value === letterheadProfileId || (kind !== "rechnung" && kind !== "angebot")) return;
    const texte = texteImProfil({ intro, note }, { markenprofile, textBlocks }, kind, letterheadProfileId, value);
    setIntro(texte.intro);
    setNote(texte.note);
    kostenstellenWechseln(state, { letterheadProfileId: value });
  };
}

/** Rechnungsart: Die Kostenstellen der Marke wechseln mit, eine Schlussrechnung bekommt die offenen Abschläge vorgeschlagen */
function rechnungsartWahl(state: InvoiceEditorState, suggestedDeducts: (forQuote: string) => string[]) {
  const { deducts, quoteId, setAdvanceType, setDeducts, setVariant, touch } = state;

  function chooseVariant(value: "abschlag" | "schluss" | null) {
    touch(setVariant)(value);
    kostenstellenWechseln(state, { variant: value });
    if (value === "schluss" && deducts.length === 0) setDeducts(suggestedDeducts(quoteId));
  }

  function chooseAdvanceType(value: "anzahlung" | "teilleistung") {
    touch(setAdvanceType)(value);
    kostenstellenWechseln(state, { advanceType: value });
  }

  return { chooseVariant, chooseAdvanceType };
}

/** Auswahl, die weitere Felder mitsetzt: Steuer, Kunde, Art, Angebot und abgezogene Abschläge */
function editorChoices(state: InvoiceEditorState, schluss: boolean, lastschrift: boolean, zahlungsziel: { term: number; termValid: boolean }) {
  const { abschlaege, bankverbindungen, contactId, contactPersons, contacts, deducts, delivery, kind, mandates, quoteId, quotes, touch } = state;
  const { markenprofile } = state;
  const chooseMarkenprofil = markenprofilWahl(state);
  const { aufklappen, kleinunternehmer, lines, steuerFest, taxDetails, taxTreatment } = state;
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
    setSteuerFest,
    setTaxDetails,
    setTaxTreatment,
  } = state;
  const { choosePaymentTerm, zahlungNachKunde } = zahlungszielChoices(state, zahlungsziel);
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

  /**
   * Vorschrift, Bestätigungen und Hinweis gehören zur gewählten Umsatzsteuer: Auch sie halten sie beim Kundenwechsel fest. Die
   * Antwort zum Privatkunden (#3656) gehört zum Kunden und hält nichts fest.
   */
  function chooseTaxDetails(value: OutgoingTaxDetails) {
    if (!nurEuKundeGeaendert(taxDetails, value)) setSteuerFest(true);
    touch(setTaxDetails)(value);
  }

  function chooseExemptionReason(value: string) {
    setSteuerFest(true);
    touch(setExemptionReason)(value);
  }

  /** Umsatzsteuer des neuen Kunden (#2512), solange sie niemand selbst gewählt hat */
  function steuerNachKunde(chosen: ContactOption | SavedContact | undefined) {
    const neu = steuerFest ? null : steuerBeiKundenwechsel(chosen, kleinunternehmer, taxTreatment, lines);
    // Fragt der neue Kunde nach Privatkunde und Leistung, soll man es im sonst zugeklappten Abschnitt sehen (#3656)
    const kunde = chosen && { land: chosen.land ?? "", plz: chosen.plz, vatTerritory: chosen.vatTerritory };
    const steuer = neu ?? { taxTreatment, taxDetails: ohneEuKunde(taxDetails) };
    if (kind === "rechnung" && euFrage({ treatment: steuer.taxTreatment, details: steuer.taxDetails, kunde, kleinunternehmer })) aufklappen(["steuer"]);
    if (!neu) return setTaxDetails(steuer.taxDetails);
    setTaxTreatment(neu.taxTreatment);
    setTaxDetails(neu.taxDetails);
    setExemptionReason(neu.exemptionReason);
    // Auf den neuesten Stand: setLanguage hat die Positionen eben erst übersetzt (#2150)
    setLines((prev) => steuerBeiKundenwechsel(chosen, kleinunternehmer, taxTreatment, prev).lines);
  }

  /** saved: gerade im Dialog angelegt, steht also noch nicht in contacts */
  function chooseContact(value: string, saved?: SavedContact) {
    touch(setContactId)(value);
    // Ein Ansprechpartner gehört zu genau einem Kunden; der Standard des neuen oder sein einziger aktiver ist gleich gewählt (#1335, #3880)
    if (value !== contactId) setContactPersonId(vorgewaehlterAnsprechpartner(contactPersons, value));
    const chosen = saved ?? contacts.find((c) => c.id === value);
    // Bevorzugtes Zahlungskonto des Kunden, sonst der Standard (#1887), wie kontaktBankverbindung im Server
    if (value !== contactId) {
      const vorgabe = contacts.find((c) => c.id === value)?.bankverbindungId;
      setBankverbindungId(bankverbindungen.some((b) => b.id === vorgabe) ? vorgabe! : "");
      // Ebenso sein Markenprofil (#245), wie kontaktMarkenprofil im Server
      const profil = contacts.find((c) => c.id === value)?.letterheadProfileId;
      chooseMarkenprofil(markenprofile.some((p) => p.id === profil) ? profil! : "");
    }
    // Lieferanschrift (#913)
    if (value !== contactId) setDelivery(deliveryNachKundenwechsel(delivery, contacts.find((c) => c.id === value)?.lieferanschriften));
    if (chosen?.defaultFormat) setFormat(chosen.defaultFormat);
    else if (chosen?.leitwegId) setFormat("xrechnung-cii");
    if (chosen) setLanguage(chosen.language ?? "de");
    if (value !== contactId) steuerNachKunde(chosen);
    if (kind === "rechnung") zahlungNachKunde(chosen);
    // Ein Mandat gehört zu genau einem Kunden: das jüngste gültige des neuen
    if (lastschrift) setMandateId(mandates.find((m) => m.contactId === value)?.id ?? "");
    // Ein Angebot gehört zu genau einem Kunden
    const keptQuote = quotes.some((q) => q.id === quoteId && q.contactId === value) ? quoteId : "";
    setQuoteId(keptQuote);
    // Schlussrechnung: alle offenen Abschläge des neuen Kunden (bzw. des Angebots) vorschlagen
    setDeducts(suggestedDeducts(keptQuote, value));
  }

  function chooseQuote(value: string) {
    touch(setQuoteId)(value);
    if (schluss) setDeducts(suggestedDeducts(value));
  }

  function toggleDeduct(abschlagId: string, on: boolean) {
    touch(setDeducts)(on ? [...deducts, abschlagId] : deducts.filter((d) => d !== abschlagId));
  }

  return {
    ...rechnungsartWahl(state, suggestedDeducts),
    chooseContact,
    chooseExemptionReason,
    chooseMarkenprofil,
    choosePaymentTerm,
    chooseQuote,
    chooseTaxDetails,
    chooseTreatment,
    toggleDeduct,
  };
}
