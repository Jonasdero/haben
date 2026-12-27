import { useState } from "react";
import { CURRENCY_CODE, describeExchangeRate, parseExchangeRate } from "@haben/core";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import { Field } from "../../../components/Field.tsx";
import { FieldGroup } from "../../../components/FieldGroup.tsx";
import { FundMarke } from "../../../components/Fundstellen.tsx";
import { EinklappAbschnitt } from "../../../components/firma/EinklappAbschnitt.tsx";
import { teilleistungenWaehlbar, weitereAngabenKurz } from "../../../components/WeitereAngaben.tsx";
import { formatDate } from "../../../lib/format.ts";
import { InputTaxPreview } from "./-beleg-summen.tsx";
import type { DocumentFormState } from "./-beleg-zustand.ts";
import type { Detail } from "./-beleg-vorschau.tsx";

/**
 * „Steuer und Währung“ am Beleg: USt-IdNr., Teilleistungen, Währung und Kurs, Vorsteueranteil. Ein Abschnitt im `Accordion`
 * unter den Positionen (#355); das `fieldset` sperrt die Felder wie die Karten darüber
 */
export function SteuerUndWaehrung({ f, data }: { f: DocumentFormState; data: Detail }) {
  const { document: doc } = data;
  const {
    fieldsDisabled,
    supplierUstId,
    setSupplierUstId,
    serviceFrom,
    serviceTo,
    reverseCharge,
    teilleistungen13b,
    currency,
    setCurrency,
    exchangeRate,
    setExchangeRate,
    exchangeRateDate,
    setExchangeRateDate,
    steuerOffen,
    setSteuerOffen,
    currencyCode,
    foreign,
    rate,
    error,
    touch,
  } = f;
  const teilleistungen = teilleistungenWaehlbar(reverseCharge, serviceFrom, serviceTo, foreign, f.gross);
  return (
    <EinklappAbschnitt
      id="steuer-und-waehrung"
      titel="Steuer und Währung"
      kurz={weitereAngabenKurz({ currency, ustId: supplierUstId, teilleistungen: teilleistungen && teilleistungen13b })}
      offen={steuerOffen}
      onOffen={setSteuerOffen}
      ebene={2}
    >
      <fieldset className="form-grid beleg-weitere-felder" disabled={fieldsDisabled}>
        <Field
          label={
            <>
              USt-IdNr. des Lieferanten <FundMarke feld="supplierUstId" />
            </>
          }
        >
          {(control) => (
            <input
              {...control}
              data-fund="supplierUstId"
              value={supplierUstId}
              onChange={(e) => touch(setSupplierUstId)(e.target.value)}
              spellCheck={false}
              autoCapitalize="off"
            />
          )}
        </Field>
        {teilleistungen && <Teilleistungen f={f} />}
        <Field label="Währung" describedBy={foreign ? "currency-hint" : undefined} error={error("currency")}>
          {(control) => (
            <>
              <input
                {...control}
                value={currency}
                onChange={(e) => touch(setCurrency)(e.target.value.toUpperCase().slice(0, 3))}
                list="currency-codes"
                maxLength={3}
              />
              <datalist id="currency-codes">
                {["EUR", "USD", "GBP", "CHF", "PLN", "SEK", "DKK", "JPY"].map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        {foreign && (
          <Field label={<>Kurs: 1 EUR = … {CURRENCY_CODE.test(currencyCode) ? currencyCode : ""}</>} describedBy="currency-hint" error={error("exchangeRate")}>
            {(control) => (
              <input
                {...control}
                className="mono"
                inputMode="decimal"
                value={exchangeRate}
                placeholder="z. B. 1,0812"
                onChange={(e) => touch(setExchangeRate)(e.target.value)}
              />
            )}
          </Field>
        )}
        {foreign && data.tageskurs && (
          <Field label="Kursdatum">
            {(control) => <DatumFeld {...control} value={exchangeRateDate} onChange={touch(setExchangeRateDate)} disabled={fieldsDisabled} />}
          </Field>
        )}
        {foreign && (
          <span id="currency-hint" className="small" style={{ gridColumn: "1 / -1" }}>
            {doc.exchangeRate && doc.currency === currencyCode && rate === parseExchangeRate(doc.exchangeRate) && (
              <>
                <strong>{describeExchangeRate(doc.currency, doc.exchangeRate, doc.exchangeRateSource, doc.exchangeRateDate)}</strong>.{" "}
              </>
            )}
            Beträge unten in {currencyCode || "der Fremdwährung"}, wie auf dem Beleg. Haben rechnet sie mit dem Kurs in Euro um und bucht nur Euro. Lässt du den
            Kurs leer, nimmt Haben den Umsatzsteuer-Umrechnungskurs des BMF für den Monat der Leistung, ohne Leistungszeitraum oder bei einer Leistung nach dem
            Belegdatum für den Monat des Belegdatums, beim innergemeinschaftlichen Erwerb für den Monat, in dem die Erwerbsteuer entsteht (§ 16 Abs. 6 UStG),
            sobald er veröffentlicht ist
            {data.tageskurs ? ". Mit gestattetem Tageskurs trägst du Kurs und Kursdatum selbst ein" : ""}. Bei § 13b und beim innergemeinschaftlichen Erwerb
            wird die Steuer aus dem umgerechneten Netto berechnet.
          </span>
        )}
        {/* Anteiliger Vorsteuerabzug (§ 15 Abs. 4 UStG, #433): selten, darum hier; offen, wo er gilt (useSteuerFields) */}
        <div style={{ gridColumn: "1 / -1" }}>
          <InputTaxPreview f={f} />
        </div>
      </fieldset>
    </EinklappAbschnitt>
  );
}

/** Die Notiz am Beleg, nur für dich: eigener Abschnitt im `Accordion`, zugeklappt mit dem Anfang des Texts im Titel */
export function Notiz({ f }: { f: DocumentFormState }) {
  const { fieldsDisabled, note, setNote, notizOffen, setNotizOffen, touch } = f;
  return (
    <EinklappAbschnitt id="beleg-notiz" titel="Notiz" kurz={notizKurz(note)} offen={notizOffen} onOffen={setNotizOffen} ebene={2}>
      <fieldset className="form-grid beleg-weitere-felder" disabled={fieldsDisabled}>
        <Field label="Notiz" hideLabel style={{ gridColumn: "1 / -1" }}>
          {(control) => <textarea {...control} value={note} onChange={(e) => touch(setNote)(e.target.value)} maxLength={2000} />}
        </Field>
      </fieldset>
    </EinklappAbschnitt>
  );
}

/** Erste Zeile der Notiz für den Titel, nach 60 Zeichen gekürzt */
export function notizKurz(note: string): string {
  const zeile = note.trim().split("\n")[0]!.trim();
  return zeile.length > 60 ? `${zeile.slice(0, 59).trimEnd()}…` : zeile;
}

/**
 * Häkchen „Teilleistungen je Monat“ bei § 13b mit EU-Leistung über mehrere Monate (#2182): Abo, Wartung oder Miete, Monat
 * für Monat erbracht. Gesperrt wie die übrigen Felder über das umgebende `fieldset`.
 */
function Teilleistungen({ f }: { f: DocumentFormState }) {
  const { teilleistungen13b, setTeilleistungen13b, error, touch } = f;
  const fehler = error("teilleistungen13b");
  return (
    <div className="checkbox-hinted" style={{ gridColumn: "1 / -1" }}>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={teilleistungen13b}
          onChange={(e) => touch(setTeilleistungen13b)(e.target.checked)}
          aria-describedby={fehler ? "teilleistungen-fehler teilleistungen-hint" : "teilleistungen-hint"}
          aria-invalid={fehler ? true : undefined}
        />
        Teilleistungen je Monat (§ 13b Abs. 4 UStG)
      </label>
      {fehler && (
        <span id="teilleistungen-fehler" className="field-error">
          {fehler}
        </span>
      )}
      <span id="teilleistungen-hint" className="field-hint">
        Für eine Leistung mit einem Preis je Monat, etwa ein Abo oder eine Wartung, auch wenn eine Rechnung mehrere Monate zusammenfasst oder erst später kommt.
        Haben verteilt Netto und Steuer gleichmäßig und meldet die Steuer jeweils zum Ende eines Monats. Ohne Häkchen entsteht die Steuer mit Ablauf des Monats,
        in dem die Leistung endet.
      </span>
    </div>
  );
}

const ISO_TAG = /^\d{4}-\d{2}-\d{2}$/;
const tag = (value: string) => (ISO_TAG.test(value) ? value : null);

/**
 * Hinweis unter dem Leistungszeitraum (#355): wie in der Rechnung (`serviceHintText`) das Datum, das gerade gilt, statt der
 * Regel. Leer gilt das Belegdatum, ist nur ein Tag eingetragen, ist er das Leistungsdatum. Steht in einem Feld ein Text, der
 * kein Tag ist, nennt er die Regel statt des zuletzt gültigen Tags, den das Formular noch hält (DESIGN.md, Datumsfeld)
 */
export function leistungHinweis(dates: { documentDate: string; serviceFrom: string; serviceTo: string }, ungueltig = false): string {
  if (ungueltig) return "Leer gilt das Belegdatum.";
  const von = tag(dates.serviceFrom);
  const bis = tag(dates.serviceTo);
  const beleg = tag(dates.documentDate);
  if (!von && !bis) return `Leer gilt das Belegdatum${beleg ? ` (${formatDate(beleg)})` : ""}.`;
  if (von && bis && von !== bis) return `Leistungszeitraum ${formatDate(von)} bis ${formatDate(bis)}.`;
  return `Leistungsdatum ${formatDate((von ?? bis) as string)}.`;
}

/**
 * Leistungszeitraum in den Belegdaten (#693, #1975): von und bis nebeneinander, wo beide Daten ganz hineinpassen, sonst
 * untereinander (#4123), darunter das Datum, das gilt (`leistungHinweis`); ein Ende vor dem Beginn hält das Speichern an
 */
export function Leistung({ f }: { f: DocumentFormState }) {
  const { fieldsDisabled, documentDate, serviceFrom, setServiceFrom, serviceTo, setServiceTo, error, touch } = f;
  const fehler = error("serviceTo");
  const [vonUngueltig, setVonUngueltig] = useState(false);
  const [bisUngueltig, setBisUngueltig] = useState(false);
  return (
    <FieldGroup
      label={
        <>
          Leistung <FundMarke feld="serviceFrom" /> <FundMarke feld="serviceTo" />
        </>
      }
      id="leistung"
      className="beleg-leistung"
      error={fehler}
      hint={leistungHinweis({ documentDate, serviceFrom, serviceTo }, vonUngueltig || bisUngueltig)}
    >
      <div className="beleg-leistung-felder">
        <div className="beleg-leistung-anfang">
          <DatumFeld
            data-fund="serviceFrom"
            aria-label="Leistung von"
            value={serviceFrom}
            onChange={touch(setServiceFrom)}
            onUngueltig={setVonUngueltig}
            disabled={fieldsDisabled}
          />
        </div>
        <div className="beleg-leistung-ende">
          <span className="beleg-leistung-bis" aria-hidden="true">
            bis
          </span>
          <DatumFeld
            data-fund="serviceTo"
            aria-label="Leistung bis"
            value={serviceTo}
            disabled={fieldsDisabled}
            aria-invalid={fehler ? true : undefined}
            aria-describedby={fehler ? "leistung-error" : undefined}
            onChange={touch(setServiceTo)}
            onUngueltig={setBisUngueltig}
          />
        </div>
      </div>
    </FieldGroup>
  );
}
