import { Link } from "@tanstack/react-router";
import type { previewCsvImportFn } from "../server/functions/csv-import.ts";
import { type Choice, type Choices, NameChoice } from "./CsvNameChoice.tsx";
import { Status, type StatusLook } from "./Status.tsx";

/*
 * Vorschau des CSV-Imports (docs/csv-import.md): je Zeile, was der Import damit macht, und die Wahl bei Vorschlägen aus
 * DATEV-Stammdaten und bei Kontakten, die nur die E-Mail-Adresse mit einem anderen teilen (#4167).
 */

export type Preview = Awaited<ReturnType<typeof previewCsvImportFn>>;
type Row = Preview["rows"][number];

const STATUS: Record<Row["status"], StatusLook> = {
  neu: { text: "Neu", tone: "ok" },
  zuordnen: { text: "Vorschlag", tone: "info", emphasis: "notice" },
  dublette: { text: "Dublette", tone: "info" },
  geaendert: { text: "Geändert", tone: "warn", emphasis: "notice" },
  unveraendert: { text: "Unverändert", tone: "info" },
  fehler: { text: "Fehler", tone: "danger", emphasis: "urgent" },
};

/** So viele Zeilen zeigt die Vorschau; Fehler, Dubletten und neue Zeilen mit Hinweis stehen vorn, damit keine im Rest untergeht */
const SHOWN_ROWS = 200;
const ORDER = { fehler: 0, zuordnen: 1, dublette: 2, geaendert: 3, unveraendert: 4, neu: 5 } as const;

const hasChoice = (row: Row) => row.status === "zuordnen" || row.canCreate;
const isShared = (row: Row) => row.status === "dublette" && row.canCreate;

function visibleRows(preview: Preview): Row[] {
  const rows = preview.rows.toSorted(
    (a, b) => ORDER[a.status] - ORDER[b.status] || Number(!hasChoice(a)) - Number(!hasChoice(b)) || Number(!a.message) - Number(!b.message) || a.line - b.line,
  );
  // Zeilen mit einer Wahl stehen alle in der Liste, sonst ließe sich eine jenseits der Grenze nicht wählen; die Grenze gilt für den Rest
  const limited = new Set(rows.filter((r) => !hasChoice(r)).slice(0, SHOWN_ROWS));
  return rows.filter((r) => hasChoice(r) || limited.has(r));
}

function PreviewSummary({ preview, shared }: { preview: Preview; shared: number }) {
  const { counts } = preview;
  const proposals = counts.zuordnen ?? 0;
  const changed = counts.geaendert ?? 0;
  const unchanged = counts.unveraendert ?? 0;
  return (
    <p style={{ margin: 0 }} role="status">
      {counts.neu} neu, {changed > 0 && `${changed} geändert, `}
      {unchanged > 0 && `${unchanged} unverändert, `}
      {proposals > 0 && `${proposals} ${proposals === 1 ? "Vorschlag" : "Vorschläge"} zum Bestätigen, `}
      {counts.dublette} {counts.dublette === 1 ? "Dublette" : "Dubletten"}, {counts.fehler} mit Fehlern. Übernommen werden die neuen
      {changed > 0 && " und die geänderten Artikel"}
      {proposals > 0 && " und die bestätigten Vorschläge"}
      {shared > 0 && " und die gewählten"}; Dubletten und fehlerhafte Zeilen überspringt Haben.
      {shared > 0 && " Stimmt nur die E-Mail-Adresse überein, kannst du den Kontakt trotzdem anlegen."}
    </p>
  );
}

/** Wahl in der Spalte „Hinweis“; ohne sie überspringt der Import die Zeile */
function RowChoice({ row, value, busy, onChange }: { row: Row; value: Choice | null; busy: boolean; onChange: (choice: Choice | null) => void }) {
  if (!hasChoice(row)) return null;
  if (row.status === "zuordnen" && row.canCreate) return <NameChoice line={row.line} title={row.title} value={value} busy={busy} onChange={onChange} />;
  const choice: Choice = row.status === "zuordnen" ? "zuordnen" : "neu";
  return (
    <label className="checkbox" style={{ overflowWrap: "normal", hyphens: "auto" }}>
      <input
        type="checkbox"
        checked={value === choice}
        disabled={busy}
        aria-describedby={`csv-title-${row.line} csv-hint-${row.line}`}
        onChange={(e) => onChange(e.target.checked ? choice : null)}
      />
      {choice === "neu" ? "Trotzdem anlegen" : "Bestätigen"}
    </label>
  );
}

/** Eine Wahl für alle Kontakte, die nur die E-Mail-Adresse mit einem anderen teilen; erst ab zweien */
function SharedForAll({ lines, choices, busy, onChoose }: { lines: number[]; choices: Choices; busy: boolean; onChoose: (choices: Choices) => void }) {
  if (lines.length < 2) return null;
  const chosen = lines.filter((line) => choices.has(line)).length;
  return (
    <label className="checkbox">
      <input
        type="checkbox"
        checked={chosen === lines.length}
        disabled={busy}
        ref={(el) => {
          if (el) el.indeterminate = chosen > 0 && chosen < lines.length;
        }}
        onChange={(e) => onChoose(new Map(e.target.checked ? lines.map((line) => [line, "neu"]) : []))}
      />
      Alle {lines.length} Kontakte mit gleicher E-Mail-Adresse trotzdem anlegen
    </label>
  );
}

function PreviewTable({
  rows,
  singular,
  busy,
  choices,
  onChoose,
}: {
  rows: Row[];
  singular: string;
  busy: boolean;
  choices: Choices;
  onChoose: (choices: Choices) => void;
}) {
  const choose = (line: number, choice: Choice | null) =>
    onChoose(new Map([...[...choices].filter(([other]) => other !== line), ...(choice ? [[line, choice] as const] : [])]));
  return (
    <table className="report-table stack-table csv-preview">
      <thead>
        <tr>
          <th scope="col" className="num">
            Zeile
          </th>
          <th scope="col">{singular}</th>
          <th scope="col">Hinweis</th>
          <th scope="col" className="csv-status">
            Ergebnis
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.line}>
            <td className="num">{row.lines.join(", ")}</td>
            <td id={`csv-title-${row.line}`} style={{ overflowWrap: "anywhere" }}>
              {row.title}
            </td>
            <td className="small" style={{ overflowWrap: "anywhere" }}>
              {row.message && <span id={`csv-hint-${row.line}`}>{row.message}</span>}
              <RowChoice row={row} value={choices.get(row.line) ?? null} busy={busy} onChange={(choice) => choose(row.line, choice)} />
            </td>
            <td className="csv-status">
              <Status tone={STATUS[row.status].tone} emphasis={STATUS[row.status].emphasis}>
                {STATUS[row.status].text}
              </Status>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PreviewCard({
  preview,
  busy,
  meta,
  onImport,
  choices,
  onChoose,
}: {
  preview: Preview;
  busy: boolean;
  meta: { list: "/kontakte" | "/artikel" | "/anlagen"; back: string; singular: string; plural: string };
  onImport: () => void;
  choices: Choices;
  onChoose: (choices: Choices) => void;
}) {
  const shown = visibleRows(preview);
  const shared = shown.filter(isShared).map((row) => row.line);
  const taken = preview.counts.neu + (preview.counts.geaendert ?? 0) + choices.size;
  return (
    <section className="card stack" aria-labelledby="csv-preview-heading">
      <h2 id="csv-preview-heading">Vorschau</h2>
      {preview.source === "datev" && (
        <p className="small muted" style={{ margin: 0 }}>
          Erkannt: DATEV-Stammdaten Debitoren/Kreditoren, {preview.encoding}. Haben liest die Spalten nach dem DATEV-Format; das Personenkonto ist der
          Schlüssel, die Rolle folgt aus dem Kontenbereich.
        </p>
      )}
      <PreviewSummary preview={preview} shared={shared.length} />
      {preview.problem && (
        <div className="banner banner-danger" role="alert">
          {preview.problem}
        </div>
      )}
      <SharedForAll lines={shared} choices={choices} busy={busy} onChoose={onChoose} />
      <PreviewTable rows={shown} singular={meta.singular} busy={busy} choices={choices} onChoose={onChoose} />
      {preview.rows.length > shown.length && (
        <p className="small muted" style={{ margin: 0 }}>
          Weitere {preview.rows.length - shown.length} neue Zeilen sind nicht aufgeführt.
        </p>
      )}
      <div className="actions">
        <Link to={meta.list} className="btn">
          {meta.back}
        </Link>
        <button type="button" className="btn btn-primary" disabled={busy || taken === 0 || preview.problem !== null} onClick={onImport}>
          {taken} {taken === 1 ? meta.singular : meta.plural} übernehmen
        </button>
      </div>
    </section>
  );
}
