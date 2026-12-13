import { currentYear } from "@haben/core";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState, type FormEvent } from "react";
import { z } from "zod/mini";
import { FilePicker } from "../../components/FilePicker.tsx";
import { csvImportNotice } from "../../components/CsvImportNotice.ts";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { previewCsvImportFn, runCsvImportFn } from "../../server/functions/csv-import.ts";
import { getFastbillArticlesCsv } from "../../server/functions/fastbill.ts";
import styles from "../../styles/auswertungen.css?url";
import { Field } from "../../components/Field.tsx";
import { CsvExistingArticleMode, type ExistingArticleMode } from "../../components/CsvExistingArticleMode.tsx";
import { type Choice, type Choices, NameChoice } from "../../components/CsvNameChoice.tsx";
import { Status, type StatusLook } from "../../components/Status.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";

type Kind = "kontakte" | "artikel" | "anlagen";
type Preview = Awaited<ReturnType<typeof previewCsvImportFn>>;
type ImportResult = Awaited<ReturnType<typeof runCsvImportFn>>;
type Settings = {
  encoding: "auto" | "utf-8" | "windows-1252";
  delimiter: "auto" | ";" | "," | "\t";
  stichtag: string;
  existingArticles: ExistingArticleMode;
};

export const Route = createFileRoute("/_app/csv-import")({
  // quelle=fastbill: Artikel aus dem Umzug aus FastBill statt aus einer Datei (docs/fastbill.md#artikel)
  validateSearch: z.object({
    art: z.optional(z.enum(["kontakte", "artikel", "anlagen"])),
    quelle: z.optional(z.enum(["fastbill"])),
    stichtag: z.optional(z.iso.date()),
  }),
  head: () => ({ meta: [{ title: "CSV-Import · Haben" }], links: [{ rel: "stylesheet", href: styles }] }),
  component: CsvImportPage,
});

const KINDS: { kind: Kind; label: string; list: "/kontakte" | "/artikel" | "/anlagen"; back: string; singular: string; plural: string }[] = [
  { kind: "kontakte", label: "Kontakte", list: "/kontakte", back: "Zu den Kontakten", singular: "Kontakt", plural: "Kontakte" },
  { kind: "artikel", label: "Artikel", list: "/artikel", back: "Zum Artikelkatalog", singular: "Artikel", plural: "Artikel" },
  { kind: "anlagen", label: "Anlagen", list: "/anlagen", back: "Zum Anlagenverzeichnis", singular: "Anlage", plural: "Anlagen" },
];

const INTRO: Record<Kind, string> = {
  kontakte:
    "Kunden und Lieferanten aus einer Liste übernehmen, etwa aus dem Kontakt-Export von Lexware Office oder aus Excel, auch Debitoren und Kreditoren aus einem DATEV-Export (EXTF_GP_Stamm). Ohne Kundennummer vergibt Haben die nächste, wenn in den Einstellungen ein Format steht.",
  artikel: "Artikel und Leistungen mit Preis, Einheit und Steuersatz übernehmen, etwa aus „Produkte und Services“ von Lexware Office.",
  anlagen:
    "Anlagen aus der bisherigen Buchhaltung mit dem Restbuchwert zum Vortag übernehmen, wie unter „Anlage übernehmen“. Der Import bucht nichts; die Eröffnung bucht Haben mit der ersten AfA.",
};

const STATUS: Record<Preview["rows"][number]["status"], StatusLook> = {
  neu: { text: "Neu", tone: "ok" },
  zuordnen: { text: "Vorschlag", tone: "info", emphasis: "notice" },
  dublette: { text: "Dublette", tone: "info" },
  geaendert: { text: "Geändert", tone: "warn", emphasis: "notice" },
  unveraendert: { text: "Unverändert", tone: "info" },
  fehler: { text: "Fehler", tone: "danger", emphasis: "urgent" },
};

/** So viele Zeilen zeigt die Vorschau; Fehler und Dubletten stehen vorn, damit keiner im Rest untergeht */
const SHOWN_ROWS = 200;

function CsvImportPage() {
  const { art, quelle, stichtag } = Route.useSearch();
  const kind: Kind = art ?? "kontakte";
  const meta = KINDS.find((k) => k.kind === kind)!;
  const initialCutoff = kind === "anlagen" ? stichtag : undefined;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to={meta.list}>{meta.label}</Link> › Import
          </div>
          <h1>CSV-Import</h1>
        </div>
      </div>
      {/* Reiter: Jede Art hat eigene Spalten, eine eigene Vorschau und eine eigene Adresse (DESIGN.md › Filter über Listen) */}
      <nav className="tabs" aria-label="Was importieren">
        {KINDS.map((k) => (
          <Link
            key={k.kind}
            to="/csv-import"
            search={{ art: k.kind }}
            activeProps={{}}
            className={k.kind === kind ? "tab active" : "tab"}
            aria-current={k.kind === kind ? "page" : undefined}
          >
            {k.label}
          </Link>
        ))}
      </nav>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        {INTRO[kind]}
      </p>
      {/* Neu aufbauen beim Wechsel der Art: Zuordnung und Vorschau gehören zur Art */}
      <CsvImport key={`${kind}:${initialCutoff ?? ""}`} kind={kind} fastbill={kind === "artikel" && quelle === "fastbill"} initialCutoff={initialCutoff} />
    </>
  );
}

function CsvImport({ kind, fastbill, initialCutoff }: { kind: Kind; fastbill: boolean; initialCutoff: string | undefined }) {
  const meta = KINDS.find((k) => k.kind === kind)!;
  const previewFn = useServerFn(previewCsvImportFn);
  const importFn = useServerFn(runCsvImportFn);
  const fastbillFn = useServerFn(getFastbillArticlesCsv);
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [settings, setSettings] = useState<Settings>({
    encoding: "auto",
    delimiter: "auto",
    stichtag: initialCutoff ?? `${currentYear()}-01-01`,
    existingArticles: "ueberspringen",
  });
  const [preview, setPreview] = useState<Preview | null>(null);
  // DATEV-Stammdaten: je Vorschlag (erste Zeile) die Wahl; fehlt die Zeile, wird sie übersprungen
  const [choices, setChoices] = useState<Choices>(new Map());
  const { busy, notice, setNotice, run } = useAction();
  // Die Vorschau gilt nur für die Einstellungen, mit denen sie gerechnet ist; der Import schickt die aktuellen
  const changeSettings = (patch: Partial<Settings>) => {
    setSettings({ ...settings, ...patch });
    setPreview(null);
  };

  const send = (fn: typeof previewFn | typeof importFn, chosen: File, mapping: Record<string, number | null> | null) => {
    const form = new FormData();
    form.set("file", chosen);
    const options = {
      kind,
      encoding: settings.encoding,
      delimiter: settings.delimiter,
      mapping,
      stichtag: kind === "anlagen" ? settings.stichtag : null,
      confirm: [...choices].flatMap(([line, choice]) => (choice === "zuordnen" ? [line] : [])),
      createNew: [...choices].flatMap(([line, choice]) => (choice === "neu" ? [line] : [])),
      existingArticles: settings.existingArticles,
    };
    form.set("options", JSON.stringify(options));
    return fn({ data: form });
  };

  const showPreview = (chosen: File, mapping: Record<string, number | null> | null) =>
    void run(async () => {
      setPreview((await send(previewFn, chosen, mapping)) as Preview);
      setChoices(new Map());
    });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const chosen = fileRef.current?.files?.[0] ?? null;
    if (!chosen) {
      setNotice({ tone: "danger", text: "Wähle zuerst eine CSV-Datei." });
      return;
    }
    setFile(chosen);
    showPreview(chosen, null);
  };

  // Die CSV aus FastBill geht wie eine gewählte Datei durch Vorschau und Import
  const onFastbill = () =>
    void run(async () => {
      const { csv, filename, count } = await fastbillFn();
      const chosen = new File([csv], filename, { type: "text/csv" });
      setFile(chosen);
      setPreview((await send(previewFn, chosen, null)) as Preview);
      setChoices(new Map());
      setNotice({ tone: "info", text: `${count} Artikel aus FastBill geholt. Prüf die Vorschau; übernommen wird erst mit dem Knopf darunter.` });
    });

  const onImport = () => {
    if (!file || !preview) return;
    void run(async () => {
      const result = (await send(importFn, file, preview.mapping)) as ImportResult;
      setPreview(null);
      setNotice({
        tone: "ok",
        text: csvImportNotice(result, meta),
      });
    });
  };

  return (
    <div className="stack">
      <form noValidate className="card stack" onSubmit={nachPruefung(onSubmit)} aria-labelledby="csv-file-heading">
        <h2 id="csv-file-heading">Datei</h2>
        <div className="form-grid">
          <Field label="CSV-Datei" hint="Bis 5 MB und 5.000 Zeilen, erste Zeile mit den Spaltennamen." style={{ gridColumn: "1 / -1" }}>
            {(control) => <FilePicker {...control} inputRef={fileRef} name="file" accept=".csv,.txt,text/csv" required />}
          </Field>
          <Field label="Trennzeichen">
            {(control) => (
              <select {...control} value={settings.delimiter} onChange={(e) => changeSettings({ delimiter: e.target.value as Settings["delimiter"] })}>
                <option value="auto">Automatisch erkennen</option>
                <option value=";">Semikolon</option>
                <option value=",">Komma</option>
                <option value={"\t"}>Tabulator</option>
              </select>
            )}
          </Field>
          <Field label="Kodierung">
            {(control) => (
              <select {...control} value={settings.encoding} onChange={(e) => changeSettings({ encoding: e.target.value as Settings["encoding"] })}>
                <option value="auto">Automatisch erkennen</option>
                <option value="utf-8">UTF-8</option>
                <option value="windows-1252">Windows-1252 (Excel unter Windows)</option>
              </select>
            )}
          </Field>
          {kind === "anlagen" && (
            <Field label="Erster Tag in Haben" hint="Ein Monatserster, in der Regel der 01.01. des ersten Jahres in Haben; Restbuchwert zum Vortag.">
              {(control) => <DatumFeld {...control} value={settings.stichtag} required onChange={(wert) => changeSettings({ stichtag: wert })} />}
            </Field>
          )}
          {kind === "artikel" && (
            <CsvExistingArticleMode value={settings.existingArticles} onChange={(existingArticles) => changeSettings({ existingArticles })} />
          )}
        </div>
        {fastbill && (
          <p className="muted small" style={{ margin: 0 }}>
            Statt einer Datei: „Aus FastBill holen“ ruft den Artikelkatalog mit dem API-Schlüssel aus dem Umzug ab, je 100 Artikel eine Anfrage.
          </p>
        )}
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Vorschau
          </button>
          {fastbill && (
            <button type="button" className="btn" disabled={busy} onClick={onFastbill}>
              Aus FastBill holen
            </button>
          )}
        </div>
      </form>
      <NoticeBanner notice={notice} />
      {preview && file && (
        <>
          {preview.source === "csv" && <MappingCard preview={preview} busy={busy} onChange={(mapping) => showPreview(file, mapping)} />}
          <PreviewCard preview={preview} busy={busy} meta={meta} onImport={onImport} choices={choices} onChoose={setChoices} />
        </>
      )}
    </div>
  );
}

function MappingCard({ preview, busy, onChange }: { preview: Preview; busy: boolean; onChange: (mapping: Record<string, number | null>) => void }) {
  return (
    <section className="card stack" aria-labelledby="csv-mapping-heading">
      <h2 id="csv-mapping-heading">Spalten zuordnen</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Erkannt: {preview.encoding}, {preview.delimiter}, {preview.header.length} Spalten. Haben schlägt die Zuordnung nach den Spaltennamen vor; ändere sie
        hier, die Vorschau rechnet neu.
      </p>
      <div className="form-grid">
        {preview.fields.map((field) => (
          <Field label={field.label} hint={field.hint && field.hint} key={field.key}>
            {(control) => (
              <select
                {...control}
                value={preview.mapping[field.key] ?? ""}
                disabled={busy}
                onChange={(e) => onChange({ ...preview.mapping, [field.key]: e.target.value === "" ? null : Number(e.target.value) })}
              >
                <option value="">– nicht übernehmen –</option>
                {preview.header.map((name, index) => (
                  <option key={index} value={index}>
                    {name || `Spalte ${index + 1}`}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ))}
      </div>
    </section>
  );
}

function PreviewCard({
  preview,
  busy,
  meta,
  onImport,
  choices,
  onChoose,
}: {
  preview: Preview;
  busy: boolean;
  meta: (typeof KINDS)[number];
  onImport: () => void;
  choices: Choices;
  onChoose: (choices: Choices) => void;
}) {
  const { counts } = preview;
  const proposals = counts.zuordnen ?? 0;
  const changed = counts.geaendert ?? 0;
  const unchanged = counts.unveraendert ?? 0;
  const taken = counts.neu + changed + choices.size;
  const choose = (line: number, choice: Choice | null) => {
    const next = new Map(choices);
    if (choice) next.set(line, choice);
    else next.delete(line);
    onChoose(next);
  };
  const order = { fehler: 0, zuordnen: 1, dublette: 2, geaendert: 3, unveraendert: 4, neu: 5 } as const;
  const rows = [...preview.rows].sort((a, b) => order[a.status] - order[b.status] || a.line - b.line);
  // Vorschläge stehen alle in der Liste, sonst ließe sich einer jenseits der Grenze nicht bestätigen; die Grenze gilt für den Rest
  const limited = new Set(rows.filter((r) => r.status !== "zuordnen").slice(0, SHOWN_ROWS));
  const shown = rows.filter((r) => r.status === "zuordnen" || limited.has(r));
  return (
    <section className="card stack" aria-labelledby="csv-preview-heading">
      <h2 id="csv-preview-heading">Vorschau</h2>
      {preview.source === "datev" && (
        <p className="small muted" style={{ margin: 0 }}>
          Erkannt: DATEV-Stammdaten Debitoren/Kreditoren, {preview.encoding}. Haben liest die Spalten nach dem DATEV-Format; das Personenkonto ist der
          Schlüssel, die Rolle folgt aus dem Kontenbereich.
        </p>
      )}
      <p style={{ margin: 0 }} role="status">
        {counts.neu} neu, {changed > 0 && `${changed} ${changed === 1 ? "geändert" : "geändert"}, `}
        {unchanged > 0 && `${unchanged} unverändert, `}
        {proposals > 0 && `${proposals} ${proposals === 1 ? "Vorschlag" : "Vorschläge"} zum Bestätigen, `}
        {counts.dublette} {counts.dublette === 1 ? "Dublette" : "Dubletten"}, {counts.fehler} mit Fehlern. Übernommen werden die neuen
        {changed > 0 && " und die geänderten Artikel"}
        {proposals > 0 && " und die bestätigten Vorschläge"}; Dubletten und fehlerhafte Zeilen überspringt Haben.
      </p>
      {preview.problem && (
        <div className="banner banner-danger" role="alert">
          {preview.problem}
        </div>
      )}
      <table className="report-table stack-table csv-preview">
        <thead>
          <tr>
            <th scope="col" className="num">
              Zeile
            </th>
            <th scope="col">{meta.singular}</th>
            <th scope="col">Hinweis</th>
            <th scope="col" className="csv-status">
              Ergebnis
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={row.line}>
              <td className="num">{row.lines.join(", ")}</td>
              <td style={{ overflowWrap: "anywhere" }}>{row.title}</td>
              <td className="small" style={{ overflowWrap: "anywhere" }}>
                {row.message && <span id={`csv-hint-${row.line}`}>{row.message}</span>}
                {row.status === "zuordnen" && !row.canCreate && (
                  <label className="checkbox" style={{ overflowWrap: "normal", hyphens: "auto" }}>
                    <input
                      type="checkbox"
                      checked={choices.get(row.line) === "zuordnen"}
                      disabled={busy}
                      aria-describedby={`csv-hint-${row.line}`}
                      onChange={(e) => choose(row.line, e.target.checked ? "zuordnen" : null)}
                    />
                    Bestätigen
                  </label>
                )}
                {row.status === "zuordnen" && row.canCreate && (
                  <NameChoice line={row.line} title={row.title} value={choices.get(row.line) ?? null} busy={busy} onChange={(c) => choose(row.line, c)} />
                )}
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
      {rows.length > shown.length && (
        <p className="small muted" style={{ margin: 0 }}>
          Weitere {rows.length - shown.length} neue Zeilen sind nicht aufgeführt.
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
