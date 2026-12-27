import { type KontaktSteuer, type OutgoingTaxDetails, type TaxTreatment, type VatTerritory, zahlungsVorgabe } from "@haben/core";
import { type Dispatch, type SetStateAction, useState } from "react";
import { linesInLanguage } from "../lib/editor-lines.ts";
import { euFrage, nurEuKundeGeaendert, ohneEuKunde } from "../lib/eu-kunde.ts";
import { steuerBeiKundenwechsel, vorgewaehlterAnsprechpartner } from "../lib/invoice.ts";
import type { ContactPersonOption } from "./ContactPersonField.tsx";
import { steuerVorgabeHinweis } from "./ContactSteuerVorgabe.tsx";
import type { FormState } from "./RecurringFormParts.tsx";
import type { LineState } from "./RecurringLines.tsx";

/** Was eine Vorlage vom Kunden übernimmt, dazu sein Land für die Frage nach Privatkunden im EU-Ausland (#3656) */
export type VorlageVorgaben = Partial<KontaktSteuer> & {
  paymentTermDays?: number | null;
  language?: "de" | "en" | undefined;
  land?: string | undefined;
  plz?: string | undefined;
  vatTerritory?: VatTerritory | null | undefined;
};

/** Frage nach Privatkunden im EU-Ausland (#3656) für den Kunden einer Vorlage; null = keine Frage */
const vorlageEuFrage = (
  kunde: VorlageVorgaben | undefined,
  steuer: { taxTreatment: TaxTreatment; taxDetails: OutgoingTaxDetails | null },
  kleinunternehmer: boolean,
) =>
  euFrage({
    treatment: steuer.taxTreatment,
    details: steuer.taxDetails,
    kunde: kunde?.land ? { land: kunde.land, plz: kunde.plz, vatTerritory: kunde.vatTerritory } : null,
    kleinunternehmer,
  });

/** Abschnitt, der beim Öffnen einer Vorlage schon aufsteht: Auch eine aus der Zeit vor der Frage (#3656) muss sie beantworten */
export const vorlageZuTun = (
  contacts: readonly ({ id: string } & VorlageVorgaben)[],
  vorlage: { contactId: string; taxTreatment: TaxTreatment; taxDetails: OutgoingTaxDetails | null },
  kleinunternehmer: boolean,
) => {
  const kunde = contacts.find((c) => c.id === vorlage.contactId);
  return vorlageEuFrage(kunde, vorlage, kleinunternehmer)?.offen ? "steuer" : undefined;
};

/**
 * Umsatzsteuer (#2512) und Zahlungsziel (#2585) einer Vorlage beim Kundenwechsel, wie im Rechnungseditor: In einer neuen
 * Vorlage folgen sie der Vorgabe des Kunden; selbst gewählt oder schon an der gespeicherten Vorlage bleiben sie, jedes für
 * sich. `setAbschnitte` ersetzt `set` für die Abschnitte, damit eine Änderung an Umsatzsteuer, Vorschrift, Hinweis oder
 * Zahlungsziel sie festhält. Das Skonto wählt erst jede erzeugte Rechnung (runOne in rechnungen/recurring.ts), ebenso die
 * Sprache: `language` ist die des Kunden, und Positionen aus dem Katalog wechseln mit ihr (#2150, #3826).
 * Der Ansprechpartner gehört zum Kunden und wechselt deshalb immer mit, auch in einer gespeicherten Vorlage (#3465), mit der
 * Vorauswahl wie in Rechnung und Angebot (vorgewaehlterAnsprechpartner)
 */
export function useVorlageSteuer({
  gespeichert,
  contacts,
  contactPersons,
  articles,
  kleinunternehmer,
  firmenZahlungsziel,
  steuerAufklappen,
  v,
  set,
  setLines,
}: {
  /** Die Vorlage hat schon einen Kunden, ist also gespeichert */
  gespeichert: boolean;
  contacts: readonly ({ id: string } & VorlageVorgaben)[];
  contactPersons: readonly ContactPersonOption[];
  articles: Parameters<typeof linesInLanguage>[1];
  kleinunternehmer: boolean;
  /** Zahlungsziel aus den Firmendaten, für Kunden ohne eigenes */
  firmenZahlungsziel: number;
  /** Öffnet den Abschnitt „Steuer“, wenn der neue Kunde die Frage nach Privatkunden im EU-Ausland auslöst (#3656) */
  steuerAufklappen: () => void;
  v: FormState;
  set: (patch: Partial<FormState>) => void;
  setLines: Dispatch<SetStateAction<LineState[]>>;
}) {
  const [steuerFest, setSteuerFest] = useState(gespeichert);
  const [zielFest, setZielFest] = useState(gespeichert);
  /** Der zuletzt gewählte Kunde: Gerade angelegt steht er erst nach dem Neuladen in `contacts`, danach gilt sein Stand dort */
  const [gewaehlt, setGewaehlt] = useState<VorlageVorgaben | undefined>(undefined);
  const kunde = contacts.find((c) => c.id === v.contactId) ?? gewaehlt;
  const language = kunde?.language ?? "de";
  const euKunde = vorlageEuFrage(kunde, v, kleinunternehmer);

  function setAbschnitte(patch: Partial<FormState>) {
    // Die Antwort zum Privatkunden gehört zum Kunden und hält die Umsatzsteuer nicht fest, wie im Rechnungseditor
    const steuerangaben = patch.taxDetails && !nurEuKundeGeaendert(v.taxDetails, patch.taxDetails);
    if ("taxTreatment" in patch || steuerangaben || "exemptionReason" in patch) setSteuerFest(true);
    if ("paymentTermDays" in patch) setZielFest(true);
    set(patch);
  }

  function chooseContact(contactId: string, chosen: VorlageVorgaben | undefined = contacts.find((c) => c.id === contactId)) {
    if (contactId === v.contactId) return;
    const sprache = chosen?.language ?? "de";
    // Aus der jeweils anderen Sprache: Nach dem Bearbeiten des Kunden können die Texte noch in der alten stehen
    setLines((prev) => linesInLanguage(prev, articles, sprache === "en" ? "de" : "en", sprache));
    setGewaehlt(chosen);
    const firma = { paymentTermDays: firmenZahlungsziel, skonto: [] };
    const ziel = zielFest ? {} : { paymentTermDays: String(zahlungsVorgabe(firma, { ...chosen, skonto: null }).paymentTermDays) };
    const neu = { contactId, contactPersonId: vorgewaehlterAnsprechpartner(contactPersons, contactId), ...ziel };
    // Die Sätze der Positionen bleiben: 0 % setzt erst das Lesen (parseLine), danach gilt wieder der Satz des Artikels
    const { lines: _lines, ...vorgabe } = steuerBeiKundenwechsel(chosen, kleinunternehmer, v.taxTreatment, []);
    const steuer = steuerFest ? { taxTreatment: v.taxTreatment, taxDetails: ohneEuKunde(v.taxDetails) } : vorgabe;
    if (vorlageEuFrage(chosen, steuer, kleinunternehmer)) steuerAufklappen();
    set({ ...neu, ...steuer });
  }

  /** Unter „Kunde“: Die Vorgabe passt nicht mehr zur Kleinunternehmerregelung (#3502); nicht, wenn die Umsatzsteuer feststeht */
  const vorgabeHinweis = steuerFest ? undefined : steuerVorgabeHinweis(contacts.find((c) => c.id === v.contactId)?.taxTreatment, kleinunternehmer);

  return { setAbschnitte, chooseContact, vorgabeHinweis, language, euKunde };
}
