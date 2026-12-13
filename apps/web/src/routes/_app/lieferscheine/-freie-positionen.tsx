import { formatQuantity, ITEM_NUMBER_MAX, LINE_DESCRIPTION_MAX, LINE_DETAIL_MAX, parseQuantity, UNITS } from "@haben/core";
import { ArticleCombobox, type ArticleOption } from "../../../components/ArticleCombobox.tsx";
import { Field } from "../../../components/Field.tsx";
import { FormattedTextarea } from "../../../components/FormattedTextarea.tsx";
import { Icon } from "../../../components/Icon.tsx";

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

/** Fehler je Position wie der Server sie prüft: Bezeichnung und eine Menge als Zahl */
export function freieZeilenFehler(lines: FreieZeile[]) {
  return Object.fromEntries(
    lines.flatMap((line, i) => [
      [`b${i}`, line.description.trim() ? null : "Trag ein, was geliefert wird."],
      [`m${i}`, parseQuantity(line.quantity) === null ? "Menge als Zahl, etwa 2 oder 0,5." : null],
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

const einheiten = (units: readonly string[], aktuell: string) => [...new Set([...Object.keys(UNITS), ...units, aktuell])];

export function FreiePositionen({
  lines,
  setLines,
  units,
  articles,
  error,
}: {
  lines: FreieZeile[];
  setLines: (update: (prev: FreieZeile[]) => FreieZeile[]) => void;
  units: readonly string[];
  articles: ArticleOption[];
  error: (key: `b${number}` | `m${number}`) => string | undefined;
}) {
  const update = (key: string, patch: Partial<FreieZeile>) => setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const ausArtikel = (key: string, a: ArticleOption) =>
    update(key, { description: a.description, detail: a.detail, itemNumber: a.number, unit: a.unit || "Stk." });
  return (
    <section className="stack" aria-labelledby="freie-positionen">
      <h2 id="freie-positionen" style={{ margin: 0 }}>
        Positionen
      </h2>
      {lines.length === 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          Noch keine Position. Trag ein, was du lieferst, frei oder aus den Artikeln.
        </p>
      )}
      {lines.map((line, i) => (
        <fieldset key={line.key} className="fieldset-plain">
          <legend>Position {i + 1}</legend>
          <div className="form-grid">
            <Field label="Bezeichnung" error={error(`b${i}`)} style={{ gridColumn: "1 / -1" }}>
              {(control) => (
                <ArticleCombobox
                  id={control.id}
                  placeholder="etwa Messgerät (Leihgerät)"
                  value={line.description}
                  articles={articles}
                  invalid={control["aria-invalid"] === true}
                  describedBy={control["aria-describedby"]}
                  onInput={(description) => update(line.key, { description: description.slice(0, LINE_DESCRIPTION_MAX) })}
                  onPick={(a) => ausArtikel(line.key, a)}
                />
              )}
            </Field>
            <div className="form-row cols-3" style={{ gridColumn: "1 / -1" }}>
              <Field label="Menge" error={error(`m${i}`)}>
                {(control) => <input {...control} inputMode="decimal" value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} />}
              </Field>
              <Field label="Einheit">
                {(control) => (
                  <select {...control} value={line.unit} onChange={(e) => update(line.key, { unit: e.target.value })}>
                    {einheiten(units, line.unit).map((unit) => (
                      <option key={unit}>{unit}</option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Artikelnr. (optional)">
                {(control) => (
                  <input
                    {...control}
                    maxLength={ITEM_NUMBER_MAX}
                    autoComplete="off"
                    value={line.itemNumber}
                    onChange={(e) => update(line.key, { itemNumber: e.target.value })}
                  />
                )}
              </Field>
            </div>
            <Field label="Beschreibung (optional)" hint="etwa Seriennummer oder Rückgabe bis …" style={{ gridColumn: "1 / -1" }}>
              {(control) => (
                <FormattedTextarea
                  {...control}
                  className="line-detail"
                  rows={Math.min(6, Math.max(2, line.detail.split("\n").length))}
                  maxLength={LINE_DETAIL_MAX}
                  value={line.detail}
                  onChange={(e) => update(line.key, { detail: e.target.value })}
                />
              )}
            </Field>
            <div className="actions" style={{ gridColumn: "1 / -1" }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm btn-danger"
                aria-label={`Position ${i + 1} entfernen`}
                onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
              >
                <Icon name="trash" size={16} /> Entfernen
              </button>
            </div>
          </div>
        </fieldset>
      ))}
      <div className="actions">
        <button type="button" className="btn btn-dashed" onClick={() => setLines((prev) => [...prev, freieZeile()])}>
          <Icon name="plus" size={16} /> Position hinzufügen
        </button>
      </div>
    </section>
  );
}
