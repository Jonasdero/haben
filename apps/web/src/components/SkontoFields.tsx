import { formatHundredths, MAX_SKONTO_STUFEN, parsePercent, type SkontoStufe } from "@haben/core";
import { Icon } from "./Icon.tsx";
import { Field } from "./Field.tsx";

/** Eine Skontostufe im Formular, wie eingegeben */
export interface SkontoRow {
  key: string;
  percent: string;
  days: string;
}

export function toSkontoRows(stufen: readonly SkontoStufe[]): SkontoRow[] {
  return stufen.map((s) => ({ key: crypto.randomUUID(), percent: formatHundredths(s.percent).replace(/,00$/, ""), days: String(s.days) }));
}

/** Satz in Basispunkten, über 0 und unter 100 %; sonst null */
function satz(text: string): number | null {
  const percent = parsePercent(text);
  return percent !== null && percent > 0 && percent < 10_000 ? percent : null;
}

/** Frist in ganzen Tagen, 1 bis 999; sonst null */
function frist(text: string): number | null {
  return /^\d{1,3}$/.test(text.trim()) && Number(text) > 0 ? Number(text) : null;
}

function parseRow(row: SkontoRow): SkontoStufe | null {
  const percent = satz(row.percent);
  const days = frist(row.days);
  return percent !== null && days !== null ? { days, percent } : null;
}

/** Stufen aus dem Formular; ganz leere Zeilen zählen nicht, eine halb ausgefüllte macht das Ganze ungültig */
export function parseSkontoRows(rows: readonly SkontoRow[]): { stufen: SkontoStufe[]; valid: boolean } {
  const filled = rows.filter((r) => r.percent.trim() !== "" || r.days.trim() !== "");
  const stufen = filled.map(parseRow);
  return { stufen: stufen.filter((s): s is SkontoStufe => s !== null), valid: stufen.every((s) => s !== null) };
}

/**
 * Skontostufen mit Satz und Frist, für Firmendaten, Kontakt und Rechnung. `describe` ergänzt je gültiger Stufe einen
 * Hinweis, etwa Datum und Betrag auf der Rechnung; `problem` steht unter allen Stufen.
 */
export function SkontoFields({
  id,
  rows,
  onChange,
  disabled = false,
  hint,
  problem = null,
  describe,
}: {
  id: string;
  rows: SkontoRow[];
  onChange: (rows: SkontoRow[]) => void;
  disabled?: boolean;
  hint?: string;
  problem?: string | null;
  describe?: (stufe: SkontoStufe) => string | null;
}) {
  const update = (key: string, patch: Partial<SkontoRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const describedBy = [hint ? `${id}-hint` : null, problem ? `${id}-problem` : null].filter(Boolean).join(" ") || undefined;
  return (
    <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 8, gridColumn: "1 / -1" }} aria-describedby={describedBy}>
      {/* Die Legende nimmt nicht am gap des Flex-Containers teil, daher der eigene Abstand */}
      <legend style={{ padding: 0, marginBottom: 8, fontWeight: 600 }}>Skonto</legend>
      {rows.map((row, index) => {
        const stufe = parseRow(row);
        // Ungültig erst mit der Meldung darunter (`problem`), sonst wäre das Feld rot ohne Text (DESIGN.md › Felder)
        const zeigtFehler = Boolean(problem) && (row.percent.trim() !== "" || row.days.trim() !== "");
        const detail = stufe && describe ? describe(stufe) : null;
        return (
          <div key={row.key} className="stack" style={{ gap: 4 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
              <Field label={<>Stufe {index + 1}: Skonto in %</>} style={{ flex: "1 1 120px" }}>
                {(control) => (
                  <input
                    {...control}
                    inputMode="decimal"
                    value={row.percent}
                    placeholder="z. B. 2"
                    onChange={(e) => update(row.key, { percent: e.target.value })}
                    aria-invalid={zeigtFehler && satz(row.percent) === null}
                    disabled={disabled}
                  />
                )}
              </Field>
              <Field label={<>Stufe {index + 1}: Frist in Tagen</>} style={{ flex: "1 1 120px" }}>
                {(control) => (
                  <input
                    {...control}
                    inputMode="numeric"
                    value={row.days}
                    placeholder="z. B. 10"
                    onChange={(e) => update(row.key, { days: e.target.value })}
                    aria-invalid={zeigtFehler && frist(row.days) === null}
                    disabled={disabled}
                  />
                )}
              </Field>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-danger"
                aria-label={`Skontostufe ${index + 1} entfernen`}
                onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
                disabled={disabled}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            {detail && <span className="small muted">{detail}</span>}
          </div>
        );
      })}
      {/* Bei der Höchstzahl steht die Grenze an der Stelle des Knopfs (DESIGN.md, Gesperrte Knöpfe) */}
      {rows.length < MAX_SKONTO_STUFEN ? (
        <div>
          {/* Wie „Zahlungsplan anlegen“: ein normaler Knopf, kein gestrichelter Rand, der gesperrt wirkt (DESIGN.md, Knöpfe) */}
          <button type="button" className="btn" onClick={() => onChange([...rows, { key: crypto.randomUUID(), percent: "", days: "" }])} disabled={disabled}>
            <Icon name="plus" size={16} /> Skontostufe hinzufügen
          </button>
        </div>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          Höchstens {MAX_SKONTO_STUFEN} Skontostufen.
        </p>
      )}
      {hint && (
        <span id={`${id}-hint`} className="small">
          {hint}
        </span>
      )}
      {problem && (
        <span id={`${id}-problem`} className="small" role="alert" style={{ color: "var(--danger-ink)" }}>
          {problem}
        </span>
      )}
    </fieldset>
  );
}
