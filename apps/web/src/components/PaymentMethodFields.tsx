import type { InvoicePaymentMethod } from "@haben/core";
import { Link } from "@tanstack/react-router";
import type { CSSProperties, ReactNode } from "react";
import { formatDate } from "../lib/format.ts";
import type { MandateOption } from "../server/modules/stammdaten/index.ts";
import { Field } from "./Field.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import { Select } from "./Select.tsx";

/**
 * Was Fälligkeit und Skontofrist sagen, solange das Rechnungsdatum ungültig oder unvollständig ist (#2915): ein Satz statt
 * eines Strichs, der ohne Zusammenhang nichts sagt und vorgelesen nur „Strich“ heißt (#355)
 */
export const OHNE_RECHNUNGSDATUM = {
  faellig: "Fälligkeit ergibt sich aus dem Rechnungsdatum.",
  skonto: "Die Frist ergibt sich aus dem Rechnungsdatum.",
} as const;

export function PaymentTermField({
  name,
  value,
  dueDate,
  valid,
  error,
  onChange,
}: {
  /** Name am Fehler des Servers, damit der Fokus das Feld findet (Vorlage einer wiederkehrenden Rechnung) */
  name?: string;
  value: string;
  dueDate: string | null;
  valid: boolean;
  error: string | null | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <Field
      label="Zahlungsziel in Tagen"
      // Ungültig steht die Regel da, solange die Meldung fehlt: rot nie ohne Text am Feld (DESIGN.md › Felder)
      hint={dueDate ? <>fällig {formatDate(dueDate)}</> : error ? undefined : valid ? OHNE_RECHNUNGSDATUM.faellig : "Ganze Tage von 0 bis 120."}
      error={error}
    >
      {(control) => (
        <input
          {...control}
          name={name}
          type="number"
          inputMode="numeric"
          min={0}
          max={120}
          step={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={!valid}
        />
      )}
    </Field>
  );
}

/** Zahlungsarten mit dem, was sie für den Kunden heißen; dieselbe Liste in Rechnung, Angebot und Vorlage */
const ZAHLUNGSARTEN: { value: InvoicePaymentMethod; label: string; description: string }[] = [
  { value: "ueberweisung", label: "Überweisung", description: "Der Kunde überweist auf dein Konto." },
  { value: "lastschrift", label: "SEPA-Lastschrift", description: "Du ziehst den Betrag mit seinem Mandat ein." },
  { value: "bereits_bezahlt", label: "Bereits bezahlt", description: "Bar oder über einen Zahlungsdienstleister, mit Datum." },
];

/**
 * Auswahl der Zahlungsart; `methods` schränkt sie ein (die Vorlage kennt „Bereits bezahlt“ nicht). `describedBy` hängt den
 * Hinweis zur Lastschrift an
 */
export function PaymentMethodField({
  value,
  methods,
  disabled = false,
  describedBy,
  hint,
  style,
  onChange,
}: {
  value: InvoicePaymentMethod;
  methods?: readonly InvoicePaymentMethod[];
  disabled?: boolean;
  describedBy?: string | undefined;
  hint?: ReactNode;
  style?: CSSProperties;
  onChange: (method: InvoicePaymentMethod) => void;
}) {
  return (
    <Field label="Zahlungsart" describedBy={describedBy} hint={hint} style={style}>
      {(control) => (
        <Select
          {...control}
          name="paymentMethod"
          value={value}
          options={methods ? ZAHLUNGSARTEN.filter((art) => methods.includes(art.value)) : ZAHLUNGSARTEN}
          disabled={disabled}
          onChange={(next) => onChange(next as InvoicePaymentMethod)}
        />
      )}
    </Field>
  );
}

/**
 * Zahlungsangaben einer Rechnung: Überweisung, Einzug per SEPA-Lastschrift oder bereits erfolgte Zahlung.
 */
export function PaymentMethodFields({
  id,
  method,
  mandateId,
  mandates,
  contactId,
  disabled = false,
  paidVia,
  paidOn,
  paidViaError,
  paidOnError,
  onPaidVia,
  onPaidOn,
  onChange,
}: {
  id: string;
  method: InvoicePaymentMethod;
  mandateId: string;
  /** Gültige Mandate des gewählten Kunden, das jüngste zuerst */
  mandates: MandateOption[];
  /** Gewählter Kunde, leer solange keiner gewählt ist */
  contactId: string;
  disabled?: boolean;
  paidVia: string;
  paidOn: string;
  paidViaError: string | null;
  paidOnError: string | null;
  onPaidVia: (value: string) => void;
  onPaidOn: (value: string) => void;
  onChange: (method: InvoicePaymentMethod, mandateId: string) => void;
}) {
  const hintId = `${id}-hint`;
  return (
    <>
      <PaymentMethodField
        value={method}
        disabled={disabled}
        describedBy={method === "lastschrift" ? hintId : undefined}
        onChange={(next) => onChange(next, next === "lastschrift" ? mandateId || mandates[0]?.id || "" : "")}
      />
      {method === "bereits_bezahlt" && (
        <>
          <Field label="Bezahlt über" hint="Zahlungsdienstleister oder „bar“" error={paidViaError}>
            {(control) => <input {...control} value={paidVia} maxLength={120} onChange={(e) => onPaidVia(e.target.value)} disabled={disabled} required />}
          </Field>
          <Field label="Bezahlt am" error={paidOnError}>
            {(control) => <DatumFeld {...control} value={paidOn} onChange={(wert) => onPaidOn(wert)} disabled={disabled} required />}
          </Field>
        </>
      )}
      {method === "lastschrift" && (
        <Field label="Mandat" describedBy={hintId}>
          {(control) => (
            <Select
              {...control}
              value={mandateId || null}
              placeholder={mandates.length === 0 ? "Kein gültiges Mandat" : "Bitte wählen"}
              options={mandates.map((m) => ({ value: m.id, label: m.reference, description: m.scheme, closedLabel: `${m.reference} (${m.scheme})` }))}
              disabled={disabled}
              onChange={(value) => onChange(method, value)}
            />
          )}
        </Field>
      )}
      {method === "lastschrift" && (
        <p id={hintId} className="field-hint" style={{ gridColumn: "1 / -1" }}>
          {contactId === "" ? (
            "Erst den Kunden wählen."
          ) : (
            <>
              {mandateId === "" &&
                "Das Mandat ist die Einzugsermächtigung deines Kunden: Er erlaubt dir damit, den Betrag per SEPA-Lastschrift von seinem Konto einzuziehen. "}
              {mandates.length === 0 ? (
                <>
                  Für diesen Kunden gibt es kein gültiges Mandat. Du legst es beim Kontakt unter{" "}
                  <Link to="/kontakte/$id" params={{ id: contactId }} hash="mandate-heading" target="_blank" rel="noopener">
                    SEPA-Lastschriftmandate
                    <span className="visually-hidden"> (öffnet in neuem Tab)</span>
                  </Link>{" "}
                  an.
                </>
              ) : (
                "Die Rechnung kündigt den Einzug am Fälligkeitstag an. Ohne andere Absprache muss sie 14 Kalendertage vorher beim Kunden sein (SEPA-Rulebook); Skonto entfällt."
              )}
            </>
          )}
        </p>
      )}
    </>
  );
}
