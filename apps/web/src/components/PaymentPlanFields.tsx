import {
  formatDecimal,
  formatCurrency,
  formatPercent,
  parseEuro,
  parsePercent,
  PLAN_ROWS_MAX,
  planProblem,
  planSchedule,
  type OrderRateAmount,
  type PaymentPlanRow,
  type PlanTemplate,
  type PriceMode,
} from "@haben/core";
import { ComboField } from "./ComboField.tsx";
import { Field } from "./Field.tsx";
import { Icon } from "./Icon.tsx";
import { Select } from "./Select.tsx";
import { AddButton } from "./AddButton.tsx";

/** Zeile im Formular: Anteil als Text, damit Zwischenstände wie „30,“ stehen bleiben */
export interface PlanRowState {
  key: number;
  label: string;
  kind: "prozent" | "betrag" | "rest";
  value: string;
  due: string;
}

let nextKey = 1;

export function toPlanRows(rows: PaymentPlanRow[]): PlanRowState[] {
  return rows.map((row) => ({
    key: nextKey++,
    label: row.label,
    kind: row.share.kind,
    value: row.share.kind === "prozent" ? formatPercent(row.share.value).replace(" %", "") : row.share.kind === "betrag" ? formatDecimal(row.share.value) : "",
    due: row.due,
  }));
}

/** Formularzeilen → Plan; valid = jeder Anteil lesbar und größer als 0 */
export function parsePlanRows(rows: PlanRowState[]): { rows: PaymentPlanRow[]; valid: boolean } {
  let valid = true;
  const parsed = rows.map((row): PaymentPlanRow => {
    const base = { label: row.label.trim(), due: row.due.trim() };
    if (row.kind === "rest") return { ...base, share: { kind: "rest" } };
    if (row.kind === "prozent") {
      const value = parsePercent(row.value);
      if (value === null || value <= 0 || value > 10_000) valid = false;
      return { ...base, share: { kind: "prozent", value: value ?? 0 } };
    }
    const value = parseEuro(row.value);
    if (value === null || value <= 0) valid = false;
    return { ...base, share: { kind: "betrag", value: value ?? 0 } };
  });
  return { rows: parsed, valid };
}

/** Betrag einer Zeile: „1.000,00 CHF netto · 1.190,00 CHF brutto“ oder nur brutto */
function scheduledText(scheduled: { net: number; gross: number } | undefined, taxed: boolean, currency: string) {
  if (!scheduled) return "";
  return taxed
    ? `${formatCurrency(scheduled.net, currency)} netto · ${formatCurrency(scheduled.gross, currency)} brutto`
    : formatCurrency(scheduled.gross, currency);
}

/** Neuer Plan ohne Vorlage: Anzahlung und Rest */
const STARTER: PaymentPlanRow[] = [
  { label: "Anzahlung", share: { kind: "prozent", value: 3000 }, due: "Auftragserteilung" },
  { label: "Schlussrechnung", share: { kind: "rest" }, due: "Abnahme" },
];

/**
 * Zeilen eines Zahlungsplans bearbeiten: Bezeichnung, Prozent oder fester Betrag, Fälligkeit als Text; die letzte Zeile
 * ist immer der Rest. Mit `amounts` (Beträge des Angebots je Satz) zeigt jede Zeile Netto und Brutto.
 */
export function PaymentPlanFields({
  id,
  rows,
  onChange,
  templates = [],
  amounts = null,
  priceMode = "netto",
  taxed = true,
  currency = "EUR",
}: {
  id: string;
  rows: PlanRowState[];
  onChange: (rows: PlanRowState[]) => void;
  templates?: PlanTemplate[];
  amounts?: OrderRateAmount[] | null;
  priceMode?: PriceMode;
  /** Mit Steuerausweis: Netto und Brutto, sonst ein Betrag */
  taxed?: boolean;
  /** Währung der Beträge, etwa CHF im Angebot (#516) */
  currency?: string;
}) {
  const parsed = parsePlanRows(rows);
  const total = amounts?.reduce((s, a) => s + a.amount, 0) ?? null;
  const problem = !parsed.valid
    ? "Je Zeile einen Anteil angeben, z. B. 30 (Prozent) oder 2.000,00 (Betrag)."
    : total !== null
      ? planProblem(parsed.rows, total)
      : null;
  const schedule = amounts && parsed.valid && !problem && rows.length > 0 ? planSchedule(parsed.rows, amounts, priceMode) : null;
  const update = (key: number, patch: Partial<PlanRowState>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => {
    const row: PlanRowState = { key: nextKey++, label: "Abschlag", kind: "prozent", value: "", due: "" };
    onChange([...rows.slice(0, -1), row, ...rows.slice(-1)]);
  };

  return (
    <div className="stack" style={{ gap: 8 }}>
      {templates.length > 0 && (
        <Field label="Vorlage übernehmen">
          {(control) => (
            // Wählen übernimmt die Vorlage; das Feld bleibt danach leer, die Zahlungen stehen darunter
            <Select
              {...control}
              value={null}
              placeholder="Vorlage wählen …"
              options={templates.map((t) => ({ value: t.name, label: t.name }))}
              onChange={(name) => {
                const template = templates.find((t) => t.name === name);
                if (template) onChange(toPlanRows(template.rows));
              }}
            />
          )}
        </Field>
      )}
      {rows.length === 0 ? (
        <div className="actions">
          {/* Kein gestrichelter Rand: Der wirkt im Editor gesperrt (DESIGN.md, Knöpfe) */}
          <button type="button" className="btn" onClick={() => onChange(toPlanRows(STARTER))}>
            <Icon name="plus" size={16} />
            Zahlungsplan anlegen
          </button>
        </div>
      ) : (
        <>
          {rows.map((row, index) => {
            const rest = index === rows.length - 1;
            const scheduled = schedule?.[index];
            const n = index + 1;
            return (
              <fieldset key={row.key} className="plan-row">
                <legend className="visually-hidden">Zahlung {n}</legend>
                <Field label="Bezeichnung">
                  {(control) => <input {...control} value={row.label} maxLength={100} onChange={(e) => update(row.key, { label: e.target.value })} />}
                </Field>
                {/* Die Auswahl der Einheit daneben hat ihren eigenen zugänglichen Namen */}
                <Field label="Anteil" describedBy={rest ? `${id}-rest` : undefined}>
                  {(control) =>
                    rest ? (
                      <input {...control} value="Rest" readOnly />
                    ) : (
                      <ComboField name={`Anteil Zahlung ${n}`}>
                        <input
                          {...control}
                          className="amount"
                          inputMode="decimal"
                          value={row.value}
                          aria-label={`Anteil Zahlung ${n} in ${row.kind === "prozent" ? "Prozent" : currency === "EUR" ? "Euro" : currency}`}
                          onChange={(e) => update(row.key, { value: e.target.value })}
                        />
                        <Select
                          label={`Art des Anteils Zahlung ${n}`}
                          value={row.kind}
                          options={[
                            { value: "prozent", label: "%" },
                            { value: "betrag", label: `${currency === "EUR" ? "€" : currency} ${priceMode}` },
                          ]}
                          onChange={(kind) => update(row.key, { kind: kind as "prozent" | "betrag" })}
                        />
                      </ComboField>
                    )
                  }
                </Field>
                <Field label="Fällig bei">
                  {(control) => (
                    <input
                      {...control}
                      value={row.due}
                      maxLength={100}
                      placeholder="z. B. Lieferung"
                      onChange={(e) => update(row.key, { due: e.target.value })}
                    />
                  )}
                </Field>
                <div className="plan-amount small">{scheduledText(scheduled, taxed, currency)}</div>
                {!rest && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-danger"
                    aria-label={`Zahlung ${n} entfernen`}
                    onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
                  >
                    <Icon name="close" size={16} />
                  </button>
                )}
              </fieldset>
            );
          })}
          <span id={`${id}-rest`} className="small muted">
            Die letzte Zahlung ist der Rest; ihn rechnet die Schlussrechnung ab. Feste Beträge gelten {priceMode === "brutto" ? "brutto" : "netto"} wie die
            Preise.
          </span>
          {problem && (
            <span className="field-error" role="alert">
              {problem}
            </span>
          )}
          {/* Bei der Höchstzahl steht die Grenze an der Stelle des Knopfs, über der Knopfzeile (DESIGN.md, Gesperrte Knöpfe) */}
          {rows.length >= PLAN_ROWS_MAX && (
            <p className="small muted" style={{ margin: 0 }}>
              Höchstens {PLAN_ROWS_MAX} Zahlungen.
            </p>
          )}
          {rows.length < PLAN_ROWS_MAX && (
            <AddButton flush onClick={addRow}>
              Zahlung hinzufügen
            </AddButton>
          )}
          <div className="actions">
            <button type="button" className="btn" onClick={() => onChange([])}>
              Zahlungsplan entfernen
            </button>
          </div>
        </>
      )}
    </div>
  );
}
