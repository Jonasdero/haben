import { formatEuro, formatQuantity, ITEM_NUMBER_MAX, lineAmount, parseEuro, parseQuantity } from "@haben/core";
import { type ReactNode, useState } from "react";
import { nullPosition, type PositionsFeld, preisEingabe } from "../lib/editor-lines.ts";
import { unitOptions } from "../lib/units.ts";
import { LineArbeitskosten } from "./ArbeitskostenField.tsx";
import { ComboField } from "./ComboField.tsx";
import { Field } from "./Field.tsx";
import { einzelpreisKopf, STEUERSAETZE } from "./InvoiceEditorLineRow.tsx";
import { LineAmount } from "./LineCell.tsx";
import { AddDescription, LineDescription } from "./LineDescription.tsx";
import { ZeroHint, zeroHintId } from "./LineErrors.tsx";
import { LineActions, LineHeader } from "./LineHeader.tsx";
import { lineLayoutActions, type LineLayoutState } from "./LineLayout.tsx";
import { KindTag } from "./QuoteLines.tsx";
import { Select } from "./Select.tsx";

/*
 * Positionen einer Vorlage für wiederkehrende Rechnungen (RecurringForm.tsx) und einer Auftragsbestätigung: Stand, Lesen und
 * die Zeile. Sie steht wie im Rechnungseditor (InvoiceEditorLineRow.tsx, DESIGN.md, Positionen im Editor), ohne Rabatt und
 * Artikelsuche, die Vorlage und Bestätigung nicht kennen
 */

export type Rate = 1900 | 700 | 0;

export type RecurringLine = {
  description: string;
  detail: string;
  itemNumber?: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  taxRate: Rate;
  /** § 35a EStG (#712); fehlt bei Vorlagen von vor dem Feld */
  arbeitskosten?: boolean;
  /** Überschrift, Zwischensumme und ausgeblendeter Preis auf dem Blatt (#2084); fehlen bei Vorlagen von vor den Feldern */
  heading?: string;
  subtotalAfter?: boolean;
  hidePrice?: boolean;
};

export interface LineState extends LineLayoutState {
  key: number;
  description: string;
  /** Mehrzeilige Beschreibung unter der Bezeichnung */
  detail: string;
  /** Artikelnummer (BT-155), geht in jede Rechnung aus der Vorlage */
  itemNumber: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  taxRate: Rate;
  /** Arbeits-, Maschinen- und Fahrtkosten (§ 35a EStG), geht in jede Rechnung aus der Vorlage */
  arbeitskosten: boolean;
}

let nextKey = 1;

export const lineState = (line: RecurringLine): LineState => ({
  key: nextKey++,
  description: line.description,
  detail: line.detail,
  itemNumber: line.itemNumber ?? "",
  quantity: formatQuantity(line.quantity),
  unit: line.unit,
  unitPrice: preisEingabe(line),
  taxRate: line.taxRate,
  arbeitskosten: line.arbeitskosten ?? false,
  heading: line.heading ? line.heading : null,
  subtotalAfter: line.subtotalAfter ?? false,
  hidePrice: line.hidePrice ?? false,
});

/** Neue Position mit Einheit und Steuersatz der letzten */
export const newLine = (last: LineState | undefined): LineState => ({
  key: nextKey++,
  description: "",
  detail: "",
  itemNumber: "",
  quantity: "1",
  unit: last?.unit ?? "Psch.",
  unitPrice: "",
  taxRate: last?.taxRate ?? 1900,
  arbeitskosten: false,
  heading: null,
  subtotalAfter: false,
  hidePrice: false,
});

export type ParsedLine = RecurringLine & {
  itemNumber: string;
  arbeitskosten: boolean;
  heading: string;
  subtotalAfter: boolean;
  hidePrice: boolean;
  valid: boolean;
};

/** Position mit gelesenen Zahlen; special: die Behandlung lässt nur 0 % zu (`fixedRate`), dann immer 0 % */
export function parseLine(line: LineState, special: boolean): ParsedLine {
  const quantity = parseQuantity(line.quantity);
  const unitPrice = parseEuro(line.unitPrice);
  return {
    description: line.description.trim(),
    detail: line.detail.trim(),
    itemNumber: line.itemNumber.trim(),
    quantity: quantity ?? 0,
    unit: line.unit,
    unitPrice: unitPrice ?? 0,
    taxRate: special ? (0 as Rate) : line.taxRate,
    arbeitskosten: line.arbeitskosten,
    heading: line.heading?.trim() ?? "",
    subtotalAfter: line.subtotalAfter,
    hidePrice: line.hidePrice,
    valid: quantity !== null && quantity > 0 && unitPrice !== null && line.description.trim() !== "",
  };
}

type RowProps = {
  line: LineState;
  parsed: ParsedLine;
  /** Nummer wie auf dem Blatt, gegliedert 2.1 (#2259) */
  nummer: string;
  special: boolean;
  /** Einzelpreise brutto (Name über dem Preis) */
  grossPrices: boolean;
  /** Name über dem Betrag: „Gesamt netto“ oder „Gesamt brutto“ */
  amountLabel: string;
  units: readonly string[];
  /** Fehler je Feld der Position aus der Prüfung beim Speichern */
  meldung: (feld: PositionsFeld) => string | undefined;
  /** Ohne weitere Position fehlt „Entfernen“, eine Vorlage braucht eine (DESIGN.md, Gesperrte Knöpfe) */
  removable: boolean;
  /** Griff zum Verschieben vorn in der Linie (#358); null, solange es nur eine Position gibt */
  griff: ReactNode;
  /** Auswahl „Material oder Arbeit“ zeigen (§ 35a EStG) */
  arbeitskosten: boolean;
  /** Unter „Preis ausblenden“: was die E-Rechnung dann nennt; nur, wo eine Rechnung entsteht */
  preisHinweis?: string;
  update: (patch: Partial<LineState>) => void;
  remove: () => void;
};

/**
 * Eine Position wie im Rechnungseditor: die Linie mit Griff, Nummer, ⋯ und Mülleimer, darunter Art.-Nr., Bezeichnung und
 * Beschreibung, dahinter die Zahlen, jedes Feld mit seinem Namen darüber. Wie sie umbricht, entscheidet die Breite der Karte
 * (`data-breite` an `.positionen-beleg-rahmen`)
 */
export function RecurringLineRow(props: RowProps) {
  const { line, nummer, meldung, removable, griff, update, remove } = props;
  // Wie im Rechnungseditor (#2642): einmal gezeigt, bleibt das Feld, auch wieder geleert
  const [offen, setOffen] = useState(false);
  const zeigt = line.detail !== "" || offen;
  return (
    <div className="line-row with-discount" data-line-key={line.key}>
      <LineHeader
        griff={griff}
        nummer={nummer}
        pos
        zusatz={<KindTag kind={null} mainNumber={null} hidePrice={line.hidePrice} />}
        aktionen={
          <LineActions
            art="Position"
            nummer={nummer}
            menue={lineLayoutActions(line, update, line.hidePrice ? undefined : props.preisHinweis)}
            entfernen={removable ? remove : null}
          />
        }
      />
      <div className="line-main">
        <div className={props.arbeitskosten ? "line-title with-kind" : "line-title"}>
          <Field className="line-cell" label="Art.-Nr.">
            {(control) => (
              <input
                {...control}
                className="line-item"
                aria-label={`Artikelnummer Position ${nummer} (optional)`}
                value={line.itemNumber}
                maxLength={ITEM_NUMBER_MAX}
                autoComplete="off"
                onChange={(e) => update({ itemNumber: e.target.value })}
              />
            )}
          </Field>
          <Field className="line-cell" label="Bezeichnung" error={meldung("bezeichnung")}>
            {(control) => (
              <input
                {...control}
                aria-label={`Bezeichnung Position ${nummer}`}
                placeholder={`Position ${nummer}`}
                value={line.description}
                autoComplete="off"
                onChange={(e) => update({ description: e.target.value })}
              />
            )}
          </Field>
          {props.arbeitskosten && (
            <Field className="line-cell" label="§ 35a EStG">
              {(control) => (
                <LineArbeitskosten control={control} nummer={nummer} value={line.arbeitskosten} onChange={(arbeitskosten) => update({ arbeitskosten })} />
              )}
            </Field>
          )}
          <div className="line-unter-name">
            {zeigt ? (
              <LineDescription
                nummer={nummer}
                value={line.detail}
                fokus={offen && line.detail === ""}
                onChange={(detail) => {
                  setOffen(true);
                  update({ detail });
                }}
              />
            ) : (
              <div className="line-add">
                <AddDescription nummer={nummer} onClick={() => setOffen(true)} />
              </div>
            )}
          </div>
        </div>
      </div>
      <LineZahlen {...props} />
      {nullPosition(props.parsed) && <ZeroHint lineKey={line.key} />}
    </div>
  );
}

/** Menge mit Einheit, Einzelpreis, USt und Betrag, jedes Feld mit seinem Namen darüber; ohne Rabatt (`line-zahlen-ohne-rabatt`) */
function LineZahlen({ line, parsed: p, nummer, special, grossPrices, amountLabel, units, meldung, update }: RowProps) {
  return (
    <div className="line-zahlen line-zahlen-ohne-rabatt">
      <Field className="line-cell" label="Menge" error={meldung("menge")}>
        {(control) => (
          <ComboField name={`Menge und Einheit Position ${nummer}`}>
            <input
              {...control}
              className="num"
              inputMode="decimal"
              aria-label={`Menge Position ${nummer}`}
              value={line.quantity}
              onChange={(e) => update({ quantity: e.target.value })}
            />
            <Select
              label={`Einheit Position ${nummer}`}
              value={line.unit}
              options={unitOptions(units, line.unit).map((unit) => ({ value: unit, label: unit }))}
              onChange={(unit) => update({ unit })}
            />
          </ComboField>
        )}
      </Field>
      <Field
        className="line-cell"
        label={
          <>
            <span className="label-lang">{einzelpreisKopf(grossPrices)}</span>
            <span className="label-kurz">Preis {grossPrices ? "brutto" : "netto"}</span>
          </>
        }
        error={meldung("einzelpreis")}
        describedBy={nullPosition(p) ? zeroHintId(line.key) : undefined}
      >
        {(control) => (
          <span className="feld-waehrung" data-waehrung="€">
            <input
              {...control}
              className="num"
              inputMode="decimal"
              aria-label={`${einzelpreisKopf(grossPrices)} Position ${nummer} in Euro`}
              value={line.unitPrice}
              placeholder="0,00"
              onChange={(e) => update({ unitPrice: e.target.value })}
            />
          </span>
        )}
      </Field>
      <Field label="USt" className="line-cell">
        {(control) => (
          <Select
            {...control}
            label={`Steuersatz Position ${nummer}`}
            value={special ? "0" : String(line.taxRate)}
            options={STEUERSAETZE}
            disabled={special}
            onChange={(rate) => update({ taxRate: Number(rate) as Rate })}
          />
        )}
      </Field>
      {/* Der Betrag steht, sobald Menge und Preis da sind; gedämpft, solange die Position unvollständig ist */}
      <LineAmount label={amountLabel} offen={!p.valid}>
        {formatEuro(lineAmount(p.quantity, p.unitPrice))}
      </LineAmount>
    </div>
  );
}
