import { type Discount, ITEM_NUMBER_MAX, parseEuro, parseQuantity } from "@haben/core";
import { type ReactNode, useState } from "react";
import { emptyLine, type LineState, nullPosition, type PositionsFeld, toLineState } from "../lib/editor-lines.ts";
import { LineArbeitskosten } from "./ArbeitskostenField.tsx";
import { ArticleCombobox, type ArticleOption } from "./ArticleCombobox.tsx";
import { Field } from "./Field.tsx";
import { LineZahlen } from "./InvoiceEditorLineRow.tsx";
import { AddDescription, LineDescription } from "./LineDescription.tsx";
import { ZeroHint } from "./LineErrors.tsx";
import { LineActions, LineHeader } from "./LineHeader.tsx";
import { lineLayoutActions } from "./LineLayout.tsx";
import { KindTag } from "./QuoteLines.tsx";

export type { LineState } from "../lib/editor-lines.ts";

// Serie und direkte Auftragsbestätigung teilen die Position. Nur im Auftrag gibt es Katalog und Rabatt.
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

export const lineState = (line: RecurringLine): LineState => toLineState(line);

/** Neue Position mit Einheit und Steuersatz der letzten */
export const newLine = (last: LineState | undefined): LineState => emptyLine(last?.unit ?? "Psch.", last?.taxRate ?? 1900);

export type ParsedLine = RecurringLine & {
  itemNumber: string;
  arbeitskosten: boolean;
  heading: string;
  subtotalAfter: boolean;
  hidePrice: boolean;
  discount?: Discount | null;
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
  catalog?: { articles: ArticleOption[]; onPick: (article: ArticleOption) => void } | undefined;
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
  const { line, nummer, meldung, removable, griff, update, remove, catalog } = props;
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
            {(control) =>
              catalog?.articles.length ? (
                <ArticleCombobox
                  id={control.id}
                  label={`Bezeichnung Position ${nummer}`}
                  placeholder={`Position ${nummer}`}
                  value={line.description}
                  articles={catalog.articles}
                  invalid={Boolean(control["aria-invalid"])}
                  describedBy={control["aria-describedby"]}
                  onInput={(description) => update({ description })}
                  onPick={catalog.onPick}
                />
              ) : (
                <input
                  {...control}
                  aria-label={`Bezeichnung Position ${nummer}`}
                  placeholder={`Position ${nummer}`}
                  value={line.description}
                  autoComplete="off"
                  onChange={(e) => update({ description: e.target.value })}
                />
              )
            }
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
      <LineZahlen
        line={line}
        parsed={props.parsed}
        nummer={nummer}
        zelle={meldung}
        units={props.units}
        amountLabel={props.amountLabel}
        currencyCode="EUR"
        grossPrices={props.grossPrices}
        fixedRate={props.special ? 0 : null}
        mitRabatt={!!catalog}
        update={update}
      />
      {nullPosition(props.parsed) && <ZeroHint lineKey={line.key} />}
    </div>
  );
}
