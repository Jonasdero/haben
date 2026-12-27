import {
  type OutgoingTaxDetails,
  outgoingTaxIssues,
  type PaymentMethod,
  type PriceMode,
  invoiceRecurrenceDueDate,
  invoiceRecurrenceSchedule,
  isInvoiceRecurrence,
  isRecurrence,
  isRecurringCalendarDate,
  RECURRING_CALENDAR_ERROR,
  RECURRING_DUE_DATE_ERROR,
  type ServicePeriodMode,
  section4Note,
  fixedRate,
  TAX_TREATMENTS,
  type TaxTreatment,
  befreiungFehlt,
} from "@haben/core";
import { land } from "../lib/land.ts";
import { type FormEvent, type ReactNode, useState } from "react";
import { positionenFehler } from "../lib/editor-lines.ts";
import { formatDate } from "../lib/format.ts";
import { pflichtfelderDerVorlage } from "../lib/pflichtfelder-editor.ts";
import { kostenstellenDesProfils, type ProfilKostenstellen } from "../lib/marken-kostenstellen.ts";
import { gueltigesZahlungsziel, type InvoiceFormat, ZAHLUNGSZIEL_FEHLER } from "../lib/invoice.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import type { ArticleOption } from "./ArticleCombobox.tsx";
import type { ContactChoice } from "./ContactCombobox.tsx";
import type { ContactPersonOption } from "./ContactPersonField.tsx";
import { type DocumentPreview, PreviewLayout } from "./DocumentPreview.tsx";
import { NewContactDialog } from "./NewContactDialog.tsx";
import { type RecurringAnhaenge, RecurringAbschnitte, RECURRING_ABSCHNITT_ID, RECURRING_FELDER } from "./RecurringAbschnitte.tsx";
import { type FormState, RecurringDetails, RecurringPreview, RecurringSchedule } from "./RecurringFormParts.tsx";
import { type LineState, lineState, type ParsedLine, parseLine, type RecurringLine } from "./RecurringLines.tsx";
import { useArbeitskostenSchalter } from "./ArbeitskostenField.tsx";
import { SerienKostenstellen } from "./RecurringKostenstellen.tsx";
import { RecurringLinesCard } from "./RecurringLinesCard.tsx";
import { RecurringSheet } from "./RecurringSheet.tsx";
import type { KostenstellenWahlwert } from "./KostenstelleWahl.tsx";
import type { TextBlockOption } from "./TextBlockField.tsx";
import type { MarkenprofilOption } from "./ContactWeitereAngaben.tsx";
import { useAbschnitte } from "./use-abschnitte.ts";
import { useVorlageSteuer, vorlageZuTun, type VorlageVorgaben } from "./use-vorlage-steuer.ts";

export type RecurringValues = {
  name: string;
  active: boolean;
  contactId: string;
  format: InvoiceFormat;
  paymentTermDays: number;
  intro: string;
  note: string;
  propertyRetention: boolean;
  /** Gegliederte Positionsnummern 1, 2.1, 2.2 (#2259) */
  groupedNumbering: boolean;
  taxTreatment: TaxTreatment;
  exemptionReason: string;
  taxDetails: OutgoingTaxDetails | null;
  priceMode: PriceMode;
  lines: RecurringLine[];
  recurrence: string;
  nextDate: string;
  endDate: string | null;
  servicePeriod: ServicePeriodMode;
  mode: "entwurf" | "festschreiben";
  sendByMail: boolean;
  /** Überweisung oder Lastschrift (#445); das Mandat wählt jeder Lauf selbst */
  paymentMethod: PaymentMethod;
  /** Markenprofil (#245); null = das des Kunden bei jedem Lauf */
  letterheadProfileId: string | null;
  /** Ansprechpartner des Kunden (#3465); null = keiner */
  contactPersonId: string | null;
};

/** ID des Formulars: Speichern steht im Seitenkopf (`form`) */
export const RECURRING_FORM_ID = "recurring-form";

/** Aus `run` von useAction: führt die Arbeit aus, zeigt einen Fehler als Meldung und sagt, ob es geklappt hat */
type Aktion = (work: () => Promise<unknown>, success?: string) => Promise<boolean>;

type RecurringFormProps = {
  initial: RecurringValues;
  /** Nur Kunden stehen zur Auswahl; der gewählte bleibt sichtbar. Mit Umsatzsteuer (#2512) und Zahlungsziel (#2585) als Vorgabe des Kunden */
  contacts: (ContactChoice & VorlageVorgaben & { letterheadProfileId?: string | null })[];
  /** Ansprechpartner aller Kunden (#3465) */
  contactPersons: ContactPersonOption[];
  /** Kopf- und Fußtexte zum Einfügen */
  textBlocks?: TextBlockOption[];
  /** Eigene Einheiten (#748) neben den festen */
  units?: readonly string[];
  /** Artikelkatalog mit den Rabatten je Kunde */
  articles: ArticleOption[];
  kostenstellen: readonly KostenstellenWahlwert[];
  /** Markenprofile (#245); die Auswahl erst ab dem zweiten */
  markenprofile?: readonly (MarkenprofilOption & ProfilKostenstellen)[];
  kleinunternehmer: boolean;
  busy: boolean;
  run: Aktion;
  /** Vorschau der nächsten Rechnung (#3829); ihr Knopf steht im Seitenkopf */
  preview: DocumentPreview;
  /** Meldung nach dem Speichern */
  erfolg?: string;
  /** In der Spalte neben dem Formular, unter der nächsten Rechnung: erzeugte Rechnungen, Herkunft aus dem Umzug */
  seite?: ReactNode;
  /** Anhänge der gespeicherten Vorlage; an einer neuen gibt es sie noch nicht */
  anhaenge?: RecurringAnhaenge;
  onSubmit: (values: RecurringValues) => Promise<unknown>;
};

const ABSCHNITTE = { ids: RECURRING_ABSCHNITT_ID, felder: RECURRING_FELDER, formId: RECURRING_FORM_ID };

/**
 * Formular für eine Vorlage wie der Rechnungseditor (DESIGN.md, Beleg-Editoren): Vorlagedaten, Positionen, das Seltene
 * eingeklappt; daneben die nächste Rechnung und `seite`. Platzhalter wie {monat} werden in der Vorschau ersetzt
 */
export function RecurringForm({
  initial,
  contacts,
  contactPersons,
  textBlocks = [],
  units = [],
  articles,
  kostenstellen,
  markenprofile = [],
  kleinunternehmer,
  busy,
  run,
  preview,
  erfolg,
  seite,
  anhaenge,
  onSubmit,
}: RecurringFormProps) {
  const [v, setV] = useState<FormState>(() => formState(initial));
  const set = (patch: Partial<FormState>) => setV((prev) => ({ ...prev, ...patch }));
  /** Getippter Name, wenn der Dialog für einen neuen Kunden offen ist; null = geschlossen */
  const [newContactName, setNewContactName] = useState<string | null>(null);
  const [lines, setLines] = useState<LineState[]>(() => initial.lines.map(lineState));
  // § 35a EStG (#712), dieselbe Regel wie im Rechnungseditor
  const [arbeitskosten, setArbeitskosten] = useArbeitskostenSchalter(lines, setLines);
  const abschnitte = useAbschnitte({ ...ABSCHNITTE, busy, runAction: run, zuTun: vorlageZuTun(contacts, initial, kleinunternehmer) });
  const { setAbschnitte, chooseContact, vorgabeHinweis, language, euKunde } = useVorlageSteuer({
    gespeichert: initial.contactId !== "",
    contacts,
    contactPersons,
    articles,
    kleinunternehmer,
    // Eine neue Vorlage beginnt mit dem Ziel aus den Firmendaten; an einer gespeicherten bleibt es ohnehin
    firmenZahlungsziel: initial.paymentTermDays,
    steuerAufklappen: () => abschnitte.abschnitt("steuer").onOffen(true),
    v,
    set,
    setLines,
  });

  const { zeroRateOnly, grossPrices, parsed, taxNote, fehler, valid, werte, termin, beendetAm } = vorlageStand(v, lines, articles, kleinunternehmer);
  const vorgabe = kostenstellenDesProfils(markenprofile, v.letterheadProfileId || contacts.find((c) => c.id === v.contactId)?.letterheadProfileId);
  const { form, error, check } = useSubmitCheck(fehler);
  // Nach einem Fehler beim Speichern steht der Fokus wieder im gesperrten Feld
  useFokusNachSperre(busy);

  function submit(event: FormEvent) {
    event.preventDefault();
    abschnitte.vorPruefung(fehler);
    if (!check() || !valid || werte === null) return;
    void abschnitte.run(() => onSubmit(werte), erfolg);
  }

  return (
    <PreviewLayout
      preview={preview}
      label="Vorschau"
      caption={termin ? `Rechnung am ${formatDate(v.nextDate)}` : "Nächste Rechnung"}
      sheet={<RecurringSheet werte={termin && werte} parsed={parsed} beendetAm={beendetAm} />}
    >
      <div className="editor-grid serie-grid">
        <form ref={form} id={RECURRING_FORM_ID} className="stack" onSubmit={submit} noValidate>
          {/* Gesperrt, solange gespeichert wird: Danach baut die Seite das Formular mit dem neuen `updatedAt` im `key` neu auf,
              und was man bis dahin tippt, ginge verloren (#1793) */}
          <fieldset className="stack fieldset-plain" disabled={busy}>
            <RecurringDetails
              v={v}
              set={set}
              error={error}
              contacts={contacts}
              contactHint={vorgabeHinweis}
              onChooseContact={chooseContact}
              onCreateContact={setNewContactName}
              contactPersons={contactPersons}
              markenprofile={markenprofile}
            />
            <RecurringSchedule v={v} set={set} error={error} intervalProblem={fehler.recurrence ?? null} />
            <RecurringLinesCard
              v={v}
              set={set}
              lines={lines}
              setLines={setLines}
              parsed={parsed}
              special={zeroRateOnly}
              units={units}
              catalog={{ articles, language }}
              error={error}
              textBlocks={textBlocks}
              arbeitskosten={arbeitskosten}
            />
            <RecurringAbschnitte
              v={v}
              set={setAbschnitte}
              error={error}
              steuer={{ kleinunternehmer, euKunde }}
              abschnitt={abschnitte.abschnitt}
              arbeitskosten={arbeitskosten}
              setArbeitskosten={setArbeitskosten}
              anhaenge={anhaenge}
              kostenstellen={<SerienKostenstellen v={v} kostenstellen={kostenstellen} lines={lines} setLines={setLines} vorgabe={vorgabe} />}
            />
          </fieldset>
        </form>
        <div className="stack">
          <NaechsterTermin v={v} termin={termin} grossPrices={grossPrices} parsed={parsed} taxNote={taxNote} />
          {seite}
        </div>
        <NewContactDialog
          rolle="kunde"
          name={newContactName}
          onSaved={(saved) => chooseContact(saved.id, saved)}
          onPickExisting={(contactId) => chooseContact(contactId)}
          onClose={() => setNewContactName(null)}
        />
      </div>
    </PreviewLayout>
  );
}

type Stand = ReturnType<typeof vorlageStand>;

/** Zeitraum und Beträge der nächsten Rechnung, neben dem Formular */
function NaechsterTermin({ v, termin, grossPrices, parsed, taxNote }: { v: FormState } & Pick<Stand, "termin" | "grossPrices" | "parsed" | "taxNote">) {
  if (!termin) return null;
  return (
    <RecurringPreview
      nextDate={v.nextDate}
      period={termin.period}
      amountLabel={grossPrices ? "Brutto" : "Netto"}
      parsed={parsed}
      taxTreatment={v.taxTreatment}
      taxNote={taxNote}
    />
  );
}

/** Was sich aus den Eingaben ergibt: gelesene Positionen, Steuer, Feldfehler, die Werte zum Speichern und der nächste Termin */
function vorlageStand(v: FormState, lines: LineState[], articles: ArticleOption[], kleinunternehmer: boolean) {
  /** Nur 0 % je Position, ohne Auswahl */
  const zeroRateOnly = fixedRate(v.taxTreatment) === 0;
  /** Bruttopreise nur mit Steuerausweis */
  const grossPrices = TAX_TREATMENTS[v.taxTreatment].showsVat && v.priceMode === "brutto";
  const parsed = lines.map((line) => parseLine(line, zeroRateOnly));
  const taxNote = v.taxTreatment === "steuerfrei" ? (section4Note(v.taxDetails?.exemption) ?? v.exemptionReason) : v.exemptionReason;
  const { recurrence, schedule, fehler: feldFehler } = recurringScheduleState(v, lines, kleinunternehmer, taxNote);
  const fehler = { ...feldFehler, ...pflichtfelderDerVorlage(v, lines, articles) };
  const valid = parsed.length > 0 && parsed.every((l) => l.valid) && Object.values(fehler).every((e) => e === null);
  const werte = recurrence === null ? null : vorlageWerte(v, { recurrence, parsed, taxNote, grossPrices });
  // Steht erst mit Termin, Intervall und Zahlungsziel: Daraus entstehen Datum, Leistungszeitraum und Fälligkeit. Nach
  // „Letzte Rechnung bis“ legt der Lauf nichts mehr an, dann gibt es keine nächste Rechnung (#3829)
  const termin = fehler.term || fehler.endDate ? null : schedule;
  /** „Letzte Rechnung bis“, wenn der nächste Termin dahinter liegt, wie nach dem letzten Lauf */
  const beendetAm = fehler.endDate && isRecurringCalendarDate(v.endDate) ? v.endDate : null;
  return { zeroRateOnly, grossPrices, parsed, taxNote, fehler, valid, werte, termin, beendetAm };
}

/** Was beim Speichern übergeben wird: Text zu Zahlen, und nur, was zur Umsatzsteuer und zum Modus passt */
function vorlageWerte(
  v: FormState,
  { recurrence, parsed, taxNote, grossPrices }: { recurrence: string; parsed: ParsedLine[]; taxNote: string; grossPrices: boolean },
): RecurringValues {
  const { interval: _interval, intervalCount: _count, ...values } = v;
  return {
    ...values,
    recurrence,
    name: v.name.trim(),
    paymentTermDays: Number(v.paymentTermDays),
    exemptionReason: TAX_TREATMENTS[v.taxTreatment].note === null ? "" : taxNote,
    priceMode: grossPrices ? "brutto" : "netto",
    lines: parsed.map(({ valid: _valid, ...line }) => line),
    endDate: v.endDate || null,
    sendByMail: v.mode === "festschreiben" && v.sendByMail,
    letterheadProfileId: v.letterheadProfileId || null,
    contactPersonId: v.contactPersonId || null,
  };
}

/** Stand zum Bearbeiten aus den gespeicherten Werten; die Positionen führt das Formular getrennt */
function formState({ lines: _lines, recurrence, ...values }: RecurringValues): FormState {
  const preset = isRecurrence(recurrence);
  return {
    ...values,
    paymentTermDays: String(values.paymentTermDays),
    endDate: values.endDate ?? "",
    taxDetails: values.taxDetails ?? null,
    letterheadProfileId: values.letterheadProfileId ?? "",
    contactPersonId: values.contactPersonId ?? "",
    interval: preset ? recurrence : recurrence.endsWith("Y") ? "years" : "months",
    intervalCount: preset ? "" : recurrence.slice(1, -1),
  };
}

function formRecurrence({ interval, intervalCount }: FormState): string | null {
  if (isRecurrence(interval)) return interval;
  if (!/^[0-9]+$/.test(intervalCount)) return null;
  const value = `P${Number(intervalCount)}${interval === "years" ? "Y" : "M"}`;
  return isInvoiceRecurrence(value) ? value : null;
}

/** Fehler je Feld für die Prüfung beim Speichern; null, wo alles stimmt */
function recurringErrors(v: FormState, lines: LineState[], taxIssues: string[], taxNote: string): Record<string, string | null> {
  const term = Number(v.paymentTermDays);
  const validDate = isRecurringCalendarDate(v.nextDate);
  const validTerm = gueltigesZahlungsziel(v.paymentTermDays);
  const kalender = (feld: string) => `${feld} muss zwischen dem 01.01.0001 und dem 31.12.9999 liegen.`;
  return {
    ...positionenFehler(lines),
    name: v.name.trim() === "" ? "Name der Vorlage fehlt." : null,
    contact: v.contactId === "" ? "Kunde fehlt." : null,
    nextDate: validDate ? null : v.nextDate ? kalender("Nächste Rechnung") : "Nächste Rechnung fehlt.",
    endDate: !v.endDate
      ? null
      : !isRecurringCalendarDate(v.endDate)
        ? kalender("Letzte Rechnung")
        : v.endDate < v.nextDate
          ? "Letzte Rechnung darf nicht vor der nächsten liegen."
          : null,
    term: !validTerm ? ZAHLUNGSZIEL_FEHLER : validDate && !invoiceRecurrenceDueDate(v.nextDate, term, null) ? RECURRING_DUE_DATE_ERROR : null,
    tax: taxIssues[0] ?? null,
    exemption: befreiungFehlt(v.taxTreatment, taxNote),
  };
}

/** Intervall, Terminvorschau und zugehörige Feldfehler der Vorlage */
function recurringScheduleState(v: FormState, lines: LineState[], kleinunternehmer: boolean, taxNote: string) {
  const recurrence = formRecurrence(v);
  const validDate = isRecurringCalendarDate(v.nextDate);
  const schedule = recurrence && validDate ? invoiceRecurrenceSchedule(v.nextDate, recurrence, v.servicePeriod) : null;
  const fehler: Record<string, string | null> = {
    ...recurringErrors(v, lines, outgoingTaxIssues(v.taxTreatment, v.taxDetails, kleinunternehmer, land.inland), taxNote),
    recurrence:
      recurrence === null
        ? "Abstand muss eine ganze Zahl ab 1 sein, die in den Kalender passt."
        : validDate && !schedule?.nextDate
          ? RECURRING_CALENDAR_ERROR
          : null,
  };
  return { recurrence, schedule, fehler };
}
