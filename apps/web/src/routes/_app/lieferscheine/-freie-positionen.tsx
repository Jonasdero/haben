import { formatQuantity, ITEM_NUMBER_MAX, LINE_DESCRIPTION_MAX, parseQuantity } from "@haben/core";
import { useState } from "react";
import { ArticleCombobox, type ArticleOption } from "../../../components/ArticleCombobox.tsx";
import { ComboField } from "../../../components/ComboField.tsx";
import { Field } from "../../../components/Field.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { AddDescription, LineDescription } from "../../../components/LineDescription.tsx";
import { LineHeader, RemoveButton } from "../../../components/LineHeader.tsx";
import { Select } from "../../../components/Select.tsx";
import { unitOptions } from "../../../lib/units.ts";

/*
 * Positionen des freien Lieferscheins (#390): Bezeichnung frei oder aus den Artikeln, Menge, Einheit, Artikelnummer und
 * Beschreibung, ohne Preise. Ein Artikel füllt Bezeichnung, Beschreibung, Einheit und Artikelnummer.
 */

export interface FreieZeile {
  key: string;
  description: string;
  detail: string;
  itemNumber: string;
  quantity: string;
  unit: string;
}

export const freieZeile = (line?: { description?: string; detail?: string; itemNumber?: string; quantity: number; unit?: string }): FreieZeile => ({
  key: crypto.randomUUID(),
  description: line?.description ?? "",
  detail: line?.detail ?? "",
  itemNumber: line?.itemNumber ?? "",
  quantity: formatQuantity(line?.quantity ?? 1_000),
  unit: line?.unit || "Stk.",
});

/** Höchstens so viele Positionen nimmt der Server an (freeDeliveryNoteDraftSchema) */
const MAX_POSITIONEN = 500;

/** Fehler je Position: Bezeichnung und eine Menge über 0; eine Position ohne Menge stünde nicht auf dem Lieferschein */
export function freieZeilenFehler(lines: FreieZeile[]) {
  return Object.fromEntries(
    lines.flatMap((line, i) => [
      [`b${i}`, line.description.trim() ? null : "Trag ein, was geliefert wird."],
      [`m${i}`, (parseQuantity(line.quantity) ?? 0) > 0 ? null : "Menge muss eine Zahl über 0 sein, etwa 2 oder 0,5."],
    ]),
  ) as Record<`b${number}` | `m${number}`, string | null>;
}

/** Was der Entwurf speichert */
export const freieZeilenInput = (lines: FreieZeile[]) =>
  lines.map((line) => ({
    description: line.description.trim(),
    detail: line.detail.trim(),
    itemNumber: line.itemNumber.trim(),
    quantity: parseQuantity(line.quantity) ?? 0,
    unit: line.unit,
  }));

type Props = {
  lines: FreieZeile[];
  setLines: (update: (prev: FreieZeile[]) => FreieZeile[]) => void;
  units: readonly string[];
  articles: ArticleOption[];
  error: (key: `b${number}` | `m${number}`) => string | undefined;
};

/**
 * Positionen wie im Rechnungseditor, ohne Preise (DESIGN.md, Karte „Positionen“): Linie mit Nummer vorn und Mülleimer am
 * Ende, an der einzigen Position keiner. Die Anordnung der Felder bleibt einfach, bis beide Lieferschein-Entwürfe auf die
 * Bausteine des Rechnungseditors umziehen (#355)
 */
export function FreiePositionen(props: Props) {
  const { lines, setLines } = props;
  const voll = lines.length >= MAX_POSITIONEN;
  return (
    <section className="stack" aria-labelledby="freie-positionen">
      <h2 id="freie-positionen" style={{ margin: 0 }}>
        Positionen
      </h2>
      <div className="positionen delivery-lines">
        {lines.map((line, i) => (
          <FreiePosition key={line.key} {...props} line={line} index={i} />
        ))}
      </div>
      {voll ? (
        <p className="small muted" style={{ margin: 0 }}>
          Höchstens {MAX_POSITIONEN} Positionen.
        </p>
      ) : (
        <div className="actions">
          <button id="freie-position-neu" type="button" className="btn" onClick={() => setLines((prev) => [...prev, freieZeile()])}>
            <Icon name="plus" size={16} /> Position hinzufügen
          </button>
        </div>
      )}
    </section>
  );
}

function FreiePosition({ line, index, lines, setLines, units, articles, error }: Props & { line: FreieZeile; index: number }) {
  const nummer = String(index + 1);
  const update = (patch: Partial<FreieZeile>) => setLines((prev) => prev.map((l) => (l.key === line.key ? { ...l, ...patch } : l)));
  // Wie im Rechnungseditor: eine leere Beschreibung steht als Knopf da; einmal gezeigt, bleibt das Feld
  const [offen, setOffen] = useState(false);
  const zeigt = line.detail !== "" || offen;
  return (
    <div className="position-row stack" data-line-key={line.key}>
      <LineHeader
        griff={null}
        nummer={nummer}
        pos
        aktionen={
          lines.length > 1 && (
            <div className="line-actions">
              <RemoveButton
                name={`Position ${nummer} entfernen`}
                tip="Position entfernen"
                onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                // Bleibt nur eine Position, hat sie keinen Mülleimer mehr; dann nimmt „Position hinzufügen“ den Fokus
                danach={lines.length === 2 ? () => document.getElementById("freie-position-neu") : undefined}
              />
            </div>
          )
        }
      />
      <div className="form-grid">
        <Field label="Bezeichnung" error={error(`b${index}`)} style={{ gridColumn: "1 / -1" }}>
          {(control) => (
            <ArticleCombobox
              id={control.id}
              label={`Bezeichnung Position ${nummer}`}
              placeholder="etwa Messgerät (Leihgerät)"
              value={line.description}
              articles={articles}
              invalid={control["aria-invalid"] === true}
              describedBy={control["aria-describedby"]}
              onInput={(description) => update({ description: description.slice(0, LINE_DESCRIPTION_MAX) })}
              onPick={(a) => update({ description: a.description, detail: a.detail, itemNumber: a.number, unit: a.unit || "Stk." })}
            />
          )}
        </Field>
        <Field label="Menge" error={error(`m${index}`)}>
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
        <Field label="Art.-Nr.">
          {(control) => (
            <input
              {...control}
              aria-label={`Artikelnummer Position ${nummer} (optional)`}
              maxLength={ITEM_NUMBER_MAX}
              autoComplete="off"
              value={line.itemNumber}
              onChange={(e) => update({ itemNumber: e.target.value })}
            />
          )}
        </Field>
        <div className="line-unter-name" style={{ gridColumn: "1 / -1" }}>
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
  );
}
