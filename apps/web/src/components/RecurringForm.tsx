import {
  groupedQuoteLineNumbers,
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
  type KontaktSteuer,
  TAX_TREATMENTS,
  type TaxTreatment,
  lineAmount,
  befreiungFehlt,
} from "@haben/core";
import { land } from "../lib/land.ts";
import { type Dispatch, type FormEvent, type ReactNode, type SetStateAction, useState } from "react";
import { positionenFehler, updateEditorLine } from "../lib/editor-lines.ts";
import { gueltigesZahlungsziel, type InvoiceFormat } from "../lib/invoice.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import type { ContactChoice } from "./ContactCombobox.tsx";
import { NewContactDialog } from "./NewContactDialog.tsx";
import { RecurringAbschnitte, RECURRING_ABSCHNITT_ID, RECURRING_FELDER } from "./RecurringAbschnitte.tsx";
import { type FormState, RecurringDetails, RecurringPreview, RecurringSchedule } from "./RecurringFormParts.tsx";
import { type LineState, lineState, type ParsedLine, parseLine, type RecurringLine } from "./RecurringLines.tsx";
import { useArbeitskostenSchalter } from "./ArbeitskostenField.tsx";
import { PREIS_AUSBLENDEN_HINWEIS } from "./LineLayout.tsx";
import { LinesCard } from "./LinesCard.tsx";
import { EinklappAbschnitt } from "./firma/EinklappAbschnitt.tsx";
import { Rechnungskostenstelle } from "./InvoiceEditorKostenstellen.tsx";
import type { KostenstellenWahlwert } from "./KostenstelleWahl.tsx";
import { SERIE_NAMEN, SERIE_PLATZHALTER } from "./beleg-platzhalter-werte.ts";
import type { TextBlockOption } from "./TextBlockField.tsx";
import { useAbschnitte } from "./use-abschnitte.ts";
import { useVorlageSteuer } from "./use-vorlage-steuer.ts";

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
};

/** ID des Formulars: Speichern steht im Seitenkopf (`form`) */
export const RECURRING_FORM_ID = "recurring-form";

/** Aus `run` von useAction: führt die Arbeit aus, zeigt einen Fehler als Meldung und sagt, ob es geklappt hat */
type Aktion = (work: () => Promise<unknown>, success?: string) => Promise<boolean>;

/**
 * Formular für eine Vorlage wie der Rechnungseditor (DESIGN.md, Beleg-Editoren): Vorlagedaten, Positionen, das Seltene
 * eingeklappt; daneben die nächste Rechnung und `seite`. Platzhalter wie {monat} werden in der Vorschau ersetzt
 */
export function RecurringForm({
  initial,
  contacts,
  textBlocks = [],
  units = [],
  kostenstellen,
  kleinunternehmer,
  busy,
  run,
  erfolg,
  seite,
  onSubmit,
}: {
  initial: RecurringValues;
  /** Nur Kunden stehen zur Auswahl; der gewählte bleibt sichtbar. Mit der Umsatzsteuer-Vorgabe des Kunden (#2512) */
  contacts: (ContactChoice & Partial<KontaktSteuer>)[];
  /** Kopf- und Fußtexte zum Einfügen */
  textBlocks?: TextBlockOption[];
  /** Eigene Einheiten (#748) neben den festen */
  units?: readonly string[];
  kostenstellen: readonly KostenstellenWahlwert[];
  kleinunternehmer: boolean;
  busy: boolean;
  run: Aktion;
  /** Meldung nach dem Speichern */
  erfolg?: string;
  /** In der Spalte neben dem Formular, unter der nächsten Rechnung: erzeugte Rechnungen, Herkunft aus dem Umzug */
  seite?: ReactNode;
  onSubmit: (values: RecurringValues) => Promise<unknown>;
}) {
  const [v, setV] = useState<FormState>(() => formState(initial));
  const set = (patch: Partial<FormState>) => setV((prev) => ({ ...prev, ...patch }));
  /** Getippter Name, wenn der Dialog für einen neuen Kunden offen ist; null = geschlossen */
  const [newContactName, setNewContactName] = useState<string | null>(null);
  const [lines, setLines] = useState<LineState[]>(() => initial.lines.map(lineState));
  // § 35a EStG (#712), dieselbe Regel wie im Rechnungseditor
  const [arbeitskosten, setArbeitskosten] = useArbeitskostenSchalter(lines, setLines);
  const { setAbschnitte, chooseContact, vorgabeHinweis } = useVorlageSteuer({
    gespeichert: initial.contactId !== "",
    contacts,
    kleinunternehmer,
    v,
    set,
    setLines,
  });
  const abschnitte = useAbschnitte({ ids: RECURRING_ABSCHNITT_ID, felder: RECURRING_FELDER, formId: RECURRING_FORM_ID, busy, runAction: run });

  const treatment = TAX_TREATMENTS[v.taxTreatment];
  /** Nur 0 % je Position, ohne Auswahl */
  const zeroRateOnly = fixedRate(v.taxTreatment) === 0;
  /** Bruttopreise nur mit Steuerausweis */
  const grossPrices = treatment.showsVat && v.priceMode === "brutto";
  const amountLabel = grossPrices ? "Brutto" : "Netto";
  const parsed = lines.map((line) => parseLine(line, zeroRateOnly));
  const taxNote = v.taxTreatment === "steuerfrei" ? (section4Note(v.taxDetails?.exemption) ?? v.exemptionReason) : v.exemptionReason;
  const { recurrence, schedule, fehler } = recurringScheduleState(v, lines, kleinunternehmer, taxNote);
  const valid = parsed.length > 0 && parsed.every((l) => l.valid) && Object.values(fehler).every((e) => e === null);
  const { form, error, check } = useSubmitCheck(fehler);
  // Nach einem Fehler beim Speichern steht der Fokus wieder im gesperrten Feld
  useFokusNachSperre(busy);

  const period = schedule?.period ?? null;
  const reference = schedule && !fehler.term ? (period ?? { from: v.nextDate, to: v.nextDate }) : null;
  const sum = parsed.reduce((s, l) => s + (l.valid ? lineAmount(l.quantity, l.unitPrice) : 0), 0);

  function submit(event: FormEvent) {
    event.preventDefault();
    abschnitte.vorPruefung(fehler);
    if (!check() || !valid || recurrence === null) return;
    void abschnitte.run(() => onSubmit(vorlageWerte(v, { recurrence, parsed, taxNote, grossPrices })), erfolg);
  }

  return (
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
            kundeHinweis={vorgabeHinweis}
            onChooseContact={chooseContact}
            onCreateContact={setNewContactName}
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
            error={error}
            textBlocks={textBlocks}
            arbeitskosten={arbeitskosten}
          />
          <RecurringAbschnitte
            v={v}
            set={setAbschnitte}
            error={error}
            kleinunternehmer={kleinunternehmer}
            abschnitt={abschnitte.abschnitt}
            arbeitskosten={arbeitskosten}
            setArbeitskosten={setArbeitskosten}
            kostenstellen={<SerienKostenstellen kostenstellen={kostenstellen} lines={lines} setLines={setLines} grouped={v.groupedNumbering} />}
          />
        </fieldset>
      </form>
      <div className="stack">
        {reference && (
          <RecurringPreview
            nextDate={v.nextDate}
            period={period}
            reference={reference}
            amountLabel={amountLabel}
            sum={sum}
            parsed={parsed}
            taxTreatment={v.taxTreatment}
            taxNote={taxNote}
          />
        )}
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
  );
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
  };
}

/** Je Position wie auf der Rechnung, ohne Vorgabe für die ganze Vorlage. */
function SerienKostenstellen({
  kostenstellen,
  lines,
  setLines,
  grouped,
}: {
  kostenstellen: readonly KostenstellenWahlwert[];
  lines: readonly LineState[];
  setLines: Dispatch<SetStateAction<LineState[]>>;
  grouped: boolean;
}) {
  const [offen, setOffen] = useState<boolean | null>(null);
  const zugeordnet = lines.filter((line) => line.kost1Id || line.kost2Id).length;
  if (offen === null && zugeordnet === 0 && !kostenstellen.some((k) => !k.archivedAt)) return null;
  const nummern = groupedQuoteLineNumbers(lines, grouped);
  return (
    <EinklappAbschnitt
      id="serie-kostenstellen"
      titel="Kostenstellen je Position"
      kurz={zugeordnet ? `${zugeordnet} zugeordnet` : undefined}
      offen={offen === true}
      onOffen={setOffen}
      ebene={2}
    >
      {lines.map((zeile, i) => (
        <div className="form-row cols-2" key={zeile.key}>
          {(["kost1", "kost2"] as const).map((dimension) => {
            const feld = `${dimension}Id` as const;
            return (
              <Rechnungskostenstelle
                key={feld}
                kostenstellen={kostenstellen}
                dimension={dimension}
                label={`${dimension.toUpperCase()} Position ${nummern[i]}`}
                value={zeile[feld] ?? ""}
                onChange={(id) => setLines((prev) => prev.map((line) => (line.key === zeile.key ? updateEditorLine(line, { [feld]: id || null }) : line)))}
              />
            );
          })}
        </div>
      ))}
    </EinklappAbschnitt>
  );
}

/** Positionen der Vorlage mit Kopf- und Fußtext; die Platzhalter für den Zeitraum gelten auch in den Positionen */
function RecurringLinesCard(props: {
  v: FormState;
  set: (patch: Partial<FormState>) => void;
  lines: LineState[];
  setLines: Dispatch<SetStateAction<LineState[]>>;
  parsed: ParsedLine[];
  special: boolean;
  units: readonly string[];
  error: (key: string) => string | undefined;
  textBlocks: TextBlockOption[];
  arbeitskosten: boolean;
}) {
  const { v, set } = props;
  return (
    <LinesCard
      duplizieren
      positionen={{ lines: props.lines, setLines: props.setLines, parsed: props.parsed }}
      preise={{
        special: props.special,
        priceMode: TAX_TREATMENTS[v.taxTreatment].showsVat ? v.priceMode : null,
        setPriceMode: (priceMode) => set({ priceMode }),
      }}
      units={props.units}
      error={props.error}
      texte={{
        intro: v.intro,
        note: v.note,
        setIntro: (intro) => set({ intro }),
        setNote: (note) => set({ note }),
        blocks: props.textBlocks,
        contactId: v.contactId || null,
        platzhalterHinweis: "Platzhalter wie {monat} oder {jahr} setzt Haben in jede Rechnung ein, auch in Überschrift, Bezeichnung und Beschreibung.",
        platzhalter: SERIE_PLATZHALTER,
        platzhalterNamen: SERIE_NAMEN,
      }}
      gegliedert={{ an: v.groupedNumbering, setAn: (groupedNumbering) => set({ groupedNumbering }) }}
      arbeitskosten={props.arbeitskosten}
      preisHinweis={PREIS_AUSBLENDEN_HINWEIS}
      summe="Gesamtbetrag"
    />
  );
}

/** Stand zum Bearbeiten aus den gespeicherten Werten; die Positionen führt das Formular getrennt */
function formState({ lines: _lines, recurrence, ...values }: RecurringValues): FormState {
  const preset = isRecurrence(recurrence);
  return {
    ...values,
    paymentTermDays: String(values.paymentTermDays),
    endDate: values.endDate ?? "",
    taxDetails: values.taxDetails ?? null,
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
    term: !validTerm
      ? "Zahlungsziel muss eine ganze Zahl von 0 bis 120 sein."
      : validDate && !invoiceRecurrenceDueDate(v.nextDate, term, null)
        ? RECURRING_DUE_DATE_ERROR
        : null,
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
