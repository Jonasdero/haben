import {
  fillPlaceholders,
  formatEuro,
  type OutgoingTaxDetails,
  type PaymentMethod,
  type PriceMode,
  RECURRENCE_KEYS,
  RECURRENCES,
  RECURRING_DATE_MAX,
  RECURRING_DATE_MIN,
  type Recurrence,
  recurrenceParts,
  servicePeriodModes,
  type ServicePeriodMode,
  type TaxTreatment,
  treatmentNote,
} from "@haben/core";
import { formatDate } from "../lib/format.ts";
import type { InvoiceFormat } from "../lib/invoice.ts";
import { ContactCombobox, type ContactChoice } from "./ContactCombobox.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import { EditorHeaderGrid } from "./EditorHeaderGrid.tsx";
import { Field } from "./Field.tsx";
import { FormattedText } from "./FormattedText.tsx";
import type { ParsedLine } from "./RecurringLines.tsx";
import { Select } from "./Select.tsx";

/* Karte „Vorlagedaten“ und die Vorschau der nächsten Rechnung im Formular für wiederkehrende Rechnungen (RecurringForm.tsx);
   das Seltene steht eingeklappt in RecurringAbschnitte.tsx */

type IntervalChoice = Recurrence | "months" | "years";

type Fehler = (key: string) => string | undefined;

/** Bearbeitbarer Stand des Formulars; Zahlen und Datum ohne Wert als Text */
export type FormState = {
  name: string;
  active: boolean;
  contactId: string;
  format: InvoiceFormat;
  paymentTermDays: string;
  intro: string;
  note: string;
  propertyRetention: boolean;
  groupedNumbering: boolean;
  taxTreatment: TaxTreatment;
  exemptionReason: string;
  taxDetails: OutgoingTaxDetails | null;
  priceMode: PriceMode;
  interval: IntervalChoice;
  intervalCount: string;
  nextDate: string;
  endDate: string;
  servicePeriod: ServicePeriodMode;
  mode: "entwurf" | "festschreiben";
  sendByMail: boolean;
  paymentMethod: PaymentMethod;
};

export type TeilProps = { v: FormState; set: (patch: Partial<FormState>) => void; error: Fehler };

/** Wer (DESIGN.md, Beleg-Editoren): Name der Vorlage und Kunde */
export function RecurringDetails({
  v,
  set,
  error,
  contacts,
  kundeHinweis,
  onChooseContact,
  onCreateContact,
}: TeilProps & {
  contacts: ContactChoice[];
  kundeHinweis: string | undefined;
  onChooseContact: (contactId: string) => void;
  onCreateContact: (name: string) => void;
}) {
  return (
    <section className="card card-editor" aria-labelledby="recurring-basics">
      <h2 id="recurring-basics">Vorlagedaten</h2>
      <EditorHeaderGrid>
        <Field label="Name der Vorlage" error={error("name")} className="ek-halb">
          {(control) => (
            <input
              {...control}
              name="name"
              value={v.name}
              onChange={(e) => set({ name: e.target.value })}
              maxLength={200}
              placeholder="z. B. Wartungsvertrag Nordwerk"
              required
            />
          )}
        </Field>
        <Field label="Kunde" error={error("contact")} hint={kundeHinweis} announceHint className="ek-halb">
          {(control) => (
            <ContactCombobox
              {...control}
              rolle="kunde"
              contacts={contacts}
              contactId={v.contactId}
              required
              onChoose={onChooseContact}
              onCreate={onCreateContact}
            />
          )}
        </Field>
      </EditorHeaderGrid>
    </section>
  );
}

/** Wann: nächste Rechnung, Intervall, letzte Rechnung und welcher Leistungszeitraum auf jeder steht */
export function RecurringSchedule({ v, set, error, intervalProblem }: TeilProps & { intervalProblem: string | null }) {
  const custom = v.interval === "months" || v.interval === "years";
  const preset = custom ? "P1M" : v.interval;
  const { weeks } = recurrenceParts(preset);
  const countError = custom ? (error("recurrence") ?? (v.intervalCount ? intervalProblem : null)) : null;
  return (
    <section className="card card-editor" aria-labelledby="recurring-schedule">
      <h2 id="recurring-schedule">Termine</h2>
      <EditorHeaderGrid>
        <Field
          label="Nächste Rechnung am"
          className="ek-datum"
          error={error("nextDate")}
          hint={weeks === null ? "Weitere Termine am selben Tag, in kürzeren Monaten am Monatsende." : "Weitere Termine am selben Wochentag."}
          announceHint
        >
          {(control) => (
            <DatumFeld
              {...control}
              name="nextDate"
              min={RECURRING_DATE_MIN}
              max={RECURRING_DATE_MAX}
              value={v.nextDate}
              onChange={(wert) => set({ nextDate: wert })}
              required
            />
          )}
        </Field>
        <Field label="Intervall" className="ek-datum" error={custom ? undefined : error("recurrence")}>
          {(control) => (
            <Select {...control} name="recurrence" value={v.interval} options={INTERVALLE} onChange={(value) => set({ interval: value as IntervalChoice })} />
          )}
        </Field>
        {custom && (
          <Field
            label={v.interval === "months" ? "Abstand in Monaten" : "Abstand in Jahren"}
            className="ek-datum"
            hint={countError ? undefined : "Ganze Zahl ab 1."}
            error={countError}
          >
            {(control) => (
              <input
                {...control}
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={v.intervalCount}
                onChange={(e) => set({ intervalCount: e.target.value })}
                required
              />
            )}
          </Field>
        )}
        <Field label="Letzte Rechnung bis (optional)" className="ek-datum" hint="Danach entstehen keine Rechnungen mehr." error={error("endDate")}>
          {(control) => (
            <DatumFeld
              {...control}
              name="endDate"
              min={RECURRING_DATE_MIN}
              max={RECURRING_DATE_MAX}
              value={v.endDate}
              onChange={(wert) => set({ endDate: wert })}
            />
          )}
        </Field>
        <Field label="Leistungszeitraum" className="ek-kunde">
          {(control) => (
            <Select
              {...control}
              name="servicePeriod"
              value={v.servicePeriod}
              options={Object.entries(servicePeriodModes(preset)).map(([value, wahl]) => ({ value, ...wahl }))}
              onChange={(value) => set({ servicePeriod: value as ServicePeriodMode })}
            />
          )}
        </Field>
      </EditorHeaderGrid>
    </section>
  );
}

const INTERVALLE = [
  ...RECURRENCE_KEYS.map((key) => ({ value: key, label: RECURRENCES[key] })),
  { value: "months", label: "alle … Monate" },
  { value: "years", label: "alle … Jahre" },
];

export function RecurringPreview(props: {
  nextDate: string;
  period: { from: string; to: string } | null;
  reference: { from: string; to: string };
  amountLabel: string;
  sum: number;
  parsed: ParsedLine[];
  taxTreatment: TaxTreatment;
  taxNote: string;
}) {
  const { period, reference } = props;
  const taxNote = treatmentNote(props.taxTreatment, props.taxNote);
  return (
    <section className="card stack" aria-label="Vorschau">
      <h2>Nächste Rechnung</h2>
      <p className="small" style={{ margin: 0 }}>
        Am {formatDate(props.nextDate)}
        {period ? `, Leistungszeitraum ${formatDate(period.from)} – ${formatDate(period.to)}` : ""}, {props.amountLabel.toLowerCase()} {formatEuro(props.sum)}
      </p>
      <ul className="small" style={{ margin: 0 }}>
        {props.parsed
          .filter((l) => l.description)
          .map((l, i) => (
            <li key={i}>
              {fillPlaceholders(l.description, reference)}
              {l.detail && (
                <div style={{ whiteSpace: "pre-wrap" }}>
                  <FormattedText text={fillPlaceholders(l.detail, reference)} />
                </div>
              )}
            </li>
          ))}
      </ul>
      {taxNote !== null && (
        <p className="small" style={{ margin: 0 }}>
          {taxNote}
        </p>
      )}
    </section>
  );
}
