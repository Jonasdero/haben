import { advanceUsesPayments, CURRENCY_CODE, TAX_TREATMENTS, vatTerritory } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { searchOptions } from "../lib/combobox.ts";
import { Combobox } from "./Combobox.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import { EditorHeaderGrid } from "./EditorHeaderGrid.tsx";
import { Field } from "./Field.tsx";
import { Select } from "./Select.tsx";
import { InvoiceCustomerFields, InvoiceDateFields } from "./InvoiceEditorFields.tsx";
import { VatTerritoryHint } from "./VatTerritoryHint.tsx";
import { ForeignCurrencyHint, ServiceHint, serviceHintIds, serviceHintState } from "./InvoiceEditorHinweise.tsx";
import type { InvoiceEditorModel } from "./use-invoice-editor.ts";

// Karte „Rechnungsdaten“ bzw. „Angebotsdaten“: nur, was jeder Beleg braucht (Kunde, Datum, Leistung); alles mit guter Vorgabe
// steht eingeklappt in InvoiceEditorAbschnitte

export function InvoiceEditorDetails({ editor }: { editor: InvoiceEditorModel }) {
  const {
    advanceType,
    contact,
    contacts,
    currencyCode,
    editable,
    error,
    hasIssueDate,
    issueDate,
    kind,
    quote,
    serviceFrom,
    serviceTo,
    setServiceFrom,
    setServiceTo,
    taxTreatment,
    touch,
    variant,
  } = editor;
  const serviceHint = serviceHintState({ kind, variant, advanceType, currency: currencyCode, taxTreatment });
  const serviceHintFor = serviceHintIds(serviceHint);
  const territoryDescription = editable && vatTerritory(contact?.land, contact?.plz) ? TERRITORY_HINT_ID : undefined;
  return (
    <section className="card card-editor" aria-labelledby="details-heading">
      <h2 id="details-heading">{quote ? "Angebotsdaten" : "Rechnungsdaten"}</h2>
      <EditorHeaderGrid>
        <InvoiceCustomerFields editor={editor} territoryDescription={territoryDescription} />
        <InvoiceDateFields editor={editor} />
        {/* Unter Kunde und Datum, nicht im zugeklappten Abschnitt „Steuer“: Er betrifft die Anschrift des Kunden */}
        {territoryDescription && <VatTerritoryHint id={territoryDescription} country={contact?.land} postalCode={contact?.plz} />}
        <Field label="Leistung von" describedBy={serviceHintFor.von} error={error("serviceFrom")} className="ek-datum ek-leistung">
          {(control) => (
            <DatumFeld
              {...control}
              name="serviceFrom"
              value={serviceFrom}
              onChange={touch(setServiceFrom)}
              required={variant === "abschlag" && advanceType === "teilleistung"}
            />
          )}
        </Field>
        <Field label="Leistung bis" describedBy={serviceHintFor.bis} className="ek-datum">
          {(control) => <DatumFeld {...control} name="serviceTo" value={serviceTo} onChange={touch(setServiceTo)} />}
        </Field>
        <ServiceHint state={serviceHint} dates={{ issueDate: hasIssueDate ? issueDate : "", serviceFrom, serviceTo }} />
      </EditorHeaderGrid>
      {!contacts.length && (
        <p className="small muted" style={{ margin: 0 }}>
          Noch keine Kontakte. <Link to="/kontakte/neu">Kunden anlegen</Link>
        </p>
      )}
    </section>
  );
}

/** Kennung des Hinweises zum Umsatzsteuergebiet; Kunde (oben) und Umsatzsteuer (eingeklappt) verweisen beide darauf */
export const TERRITORY_HINT_ID = "invoice-territory-hint";

/**
 * Anhänge in die E-Rechnung (#1279): Anhänge und Stundennachweis als rechnungsbegründende Unterlagen (BG-24) ins XML, etwa für
 * Portale, die nur die XRechnung annehmen. Die Grenze nennt MAX_E_RECHNUNG_BYTES (e-rechnung-groesse.ts).
 */
export function AttachmentsInEInvoiceField({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  const hintId = useId();
  return (
    <div className="checkbox-hinted" style={{ gridColumn: "1 / -1" }}>
      <label className="checkbox">
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} aria-describedby={hintId} />
        Anhänge in die E-Rechnung
      </label>
      <span id={hintId} className="field-hint">
        Beim Festschreiben kommen die Anhänge und der Stundennachweis als rechnungsbegründende Unterlagen ins XML, etwa für Portale, die nur die E-Rechnung
        annehmen. Das XML darf damit höchstens 10 MB groß werden, die Anhänge zusammen also etwa 7 MB.
      </span>
    </div>
  );
}

const RECHNUNGSARTEN = [
  { value: "", label: "Rechnung", description: "Über eine Leistung, ohne Abschläge." },
  { value: "abschlag", label: "Abschlagsrechnung", description: "Anzahlung vor der Leistung oder über eine erbrachte Teilleistung." },
  { value: "schluss", label: "Schlussrechnung", description: "Über die gesamte Leistung; zieht die Abschlagsrechnungen ab." },
];

export function InvoiceVariantFields({ editor }: { editor: InvoiceEditorModel }) {
  const { advanceType, chooseVariant, editable, kind, setAdvanceType, taxTreatment, touch, variant } = editor;
  return (
    <>
      {kind === "rechnung" && (
        <Field
          label="Rechnungsart"
          hint={
            variant &&
            (variant === "abschlag"
              ? "Anzahlung vor Leistung oder Rechnung über eine bereits erbrachte Teilleistung."
              : "Über die gesamte Leistung; die gewählten Abschlagsrechnungen werden mit Netto und Umsatzsteuer abgezogen.")
          }
          style={{ gridColumn: "1 / -1" }}
        >
          {(control) => (
            <Select
              {...control}
              name="variant"
              value={variant ?? ""}
              options={RECHNUNGSARTEN}
              onChange={(value) => chooseVariant((value || null) as "abschlag" | "schluss" | null)}
            />
          )}
        </Field>
      )}
      {kind === "rechnung" && variant === "abschlag" && (
        <div className="checkbox-hinted" style={{ gridColumn: "1 / -1" }}>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={advanceType === "teilleistung"}
              disabled={!editable}
              aria-describedby="invoice-advance-hint"
              onChange={(e) => touch(setAdvanceType)(e.target.checked ? "teilleistung" : "anzahlung")}
            />
            Teilleistung bereits erbracht
          </label>
          <span id="invoice-advance-hint" className="field-hint">
            {advanceType === "teilleistung"
              ? TAX_TREATMENTS[taxTreatment].vatPayable
                ? "Bei Soll-Versteuerung entsteht die Umsatzsteuer mit der Teilleistung."
                : "Tatsächliches Leistungsdatum der Teilleistung angeben. Der Meldezeitpunkt richtet sich nach der gewählten Steuerbehandlung."
              : TAX_TREATMENTS[taxTreatment].vatPayable
                ? "Umsatzsteuer entsteht bei Zahlungseingang; bei Soll-Versteuerung spätestens mit der Schlussleistung."
                : taxTreatment === "kleinunternehmer"
                  ? "Als Kleinunternehmer weist du auf der Anzahlung keine Umsatzsteuer aus."
                  : advanceUsesPayments(taxTreatment)
                    ? "Steuerfreie Anzahlung ohne Umsatzsteuerausweis. Der Meldezeitpunkt richtet sich nach Zahlung und Schlussleistung."
                    : "Für diese Steuerbehandlung gelten die bisherigen Meldezeitpunkte; die Zahlungsregel für inländische Anzahlungen gilt hier nicht."}
          </span>
        </div>
      )}
    </>
  );
}

const WAEHRUNGEN = ["EUR", "USD", "GBP", "CHF", "PLN", "SEK", "DKK", "JPY"];
const waehrungsName = (code: string) => new Intl.DisplayNames("de", { type: "currency" }).of(code) ?? code;

/**
 * Währung als Code (ISO 4217): getippt oder aus Vorschlägen mit Namen. Die Vorschläge sind nur Text fürs Feld, jeder
 * andere gültige Code gilt ebenso; darum ohne Pfeil (DESIGN.md: Auswahllisten). Wie beim Ort zur PLZ zeigt die Liste
 * alle, bis man tippt (#355)
 */
function WaehrungFeld({
  value,
  onChange,
  ...control
}: {
  id?: string;
  "aria-describedby"?: string | undefined;
  value: string;
  onChange: (code: string) => void;
}) {
  const [getippt, setGetippt] = useState(false);
  return (
    <Combobox
      {...control}
      freeText
      // Ein Fehler vom Server an `currency` setzt den Fokus hierher (useEditorAbschnitte)
      name="currency"
      className="combobox-no-arrow waehrung-feld"
      value={value}
      onInput={(text) => {
        setGetippt(true);
        onChange(text.toUpperCase().slice(0, 3));
      }}
      search={() => searchOptions(WAEHRUNGEN, getippt ? value : "", (code) => [code, waehrungsName(code)])}
      describe={(code: string) => ({ key: code, label: code, description: waehrungsName(code) })}
      onPick={(code) => {
        setGetippt(false);
        onChange(code);
      }}
    />
  );
}

export function InvoiceCurrencyFields({ editor }: { editor: InvoiceEditorModel }) {
  const {
    currency,
    currencyCode,
    exchangeRate,
    exchangeRateDate,
    foreign,
    quote,
    rateInfo,
    setCurrency,
    setExchangeRate,
    setExchangeRateDate,
    tageskurs,
    touch,
  } = editor;
  // Ein Angebot trägt keinen Kurs: Es wird nicht gebucht, den Kurs bekommt die Rechnung daraus (#2063)
  const withRate = !quote;
  return (
    <>
      <Field label="Währung" describedBy={foreign ? "invoice-currency-hint" : undefined}>
        {(control) => <WaehrungFeld {...control} value={currency} onChange={touch(setCurrency)} />}
      </Field>
      {foreign && withRate && (
        <Field label={<>Kurs: 1 EUR = … {CURRENCY_CODE.test(currencyCode) ? currencyCode : ""}</>} describedBy="invoice-currency-hint">
          {(control) => (
            <input
              {...control}
              name="exchangeRate"
              className="mono"
              inputMode="decimal"
              value={exchangeRate}
              placeholder="leer = USt-Umrechnungskurs"
              onChange={(e) => touch(setExchangeRate)(e.target.value)}
            />
          )}
        </Field>
      )}
      {foreign && withRate && tageskurs && (
        <Field label="Kursdatum">
          {(control) => <DatumFeld {...control} name="exchangeRateDate" value={exchangeRateDate} onChange={touch(setExchangeRateDate)} />}
        </Field>
      )}
      {foreign && <ForeignCurrencyHint currencyCode={currencyCode} rateInfo={rateInfo} quote={quote} />}
    </>
  );
}
