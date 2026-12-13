import { formatEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import type { getMigration } from "../../server/functions/archive.ts";
import { importPapierkramExport, previewPapierkramExportImport } from "../../server/functions/papierkram.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { Field } from "../Field.tsx";
import { FilePicker } from "../FilePicker.tsx";
import { Icon } from "../Icon.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";

type MigrationData = Awaited<ReturnType<typeof getMigration>>;
type ImportRow = NonNullable<MigrationData["papierkramExportImport"]>;
type Preview = Awaited<ReturnType<typeof previewPapierkramExportImport>>;

export function PapierkramExportImport({ initial }: { initial: ImportRow | null }) {
  const router = useRouter();
  const previewFn = useServerFn(previewPapierkramExportImport);
  const importFn = useServerFn(importPapierkramExport);
  const previewAction = useAction();
  const importAction = useAction();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<(Preview & { imported?: number; skipped?: number; files?: number }) | null>(null);
  const [confirming, setConfirming] = useState(false);

  function formData() {
    const data = new FormData();
    if (file) data.append("file", file);
    return data;
  }

  function onPreview(event: FormEvent) {
    event.preventDefault();
    void previewAction.run(async () => setPreview(await previewFn({ data: formData() })));
  }

  const onImport = () =>
    importAction.run(async () => {
      setResult(await importFn({ data: formData() }));
      setConfirming(false);
      setPreview(null);
      await router.invalidate();
    });

  const done = result || (initial?.status === "fertig" ? initial : null);
  return (
    <section className={`card stack${done ? " step-done" : ""}`} aria-labelledby="papierkram-export-heading">
      <div className="step-head">
        <span className="step-num">{done ? <Icon name="check" /> : "1"}</span>
        <h2 id="papierkram-export-heading" style={{ margin: 0 }}>
          Papierkram-Jahres-Export prüfen und importieren
        </h2>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Lade die Jahres-ZIP aus Papierkram hoch (Kontakte, Rechnungen, Belege, Zahlungseingänge, Angebote, Lieferscheine, Mahnungen, Zeiteinträge, Artikel,
        Kontoumsätze und PDFs). Eine ZIP je Geschäftsjahr — mehrere Jahre nacheinander; Duplikate werden übersprungen. Entwürfe und SEPA-Lastschriftmandate
        bleiben draußen; Kontoumsätze, Aufträge und Mahnungen nur ins Archiv, nicht in den Bankabgleich. Der Testlauf schreibt noch nichts.
      </p>
      <form noValidate className="stack" onSubmit={nachPruefung(onPreview)}>
        <Field label="Papierkram-Jahres-Export" hint="Eine ZIP je Geschäftsjahr; Jahre nacheinander importieren.">
          {(control) => (
            <FilePicker
              {...control}
              accept=".zip"
              required
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setPreview(null);
                setResult(null);
              }}
            />
          )}
        </Field>
        <div className="actions">
          <button type="submit" className="btn" disabled={!file || previewAction.busy || importAction.busy}>
            {previewAction.busy ? "Prüfe Export …" : "Testlauf starten"}
          </button>
        </div>
      </form>
      <NoticeBanner notice={previewAction.notice} />
      {preview && <PreviewFacts preview={preview} />}
      {preview && (
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => setConfirming(true)} disabled={importAction.busy}>
            {importAction.busy ? "Importiere …" : "Diese Daten importieren"}
          </button>
        </div>
      )}
      <NoticeBanner notice={importAction.notice} />
      {result && (
        <div className="banner banner-ok" role="status">
          Import abgeschlossen: {result.imported ?? result.invoices + result.expenses} Belege übernommen
          {result.skipped ? `, ${result.skipped} übersprungen` : ""}, {result.files ?? result.withFile} PDFs
          {result.times ? `, ${result.times} Zeiteinträge` : ""}
          {result.articles ? `, ${result.articles} Artikel` : ""}
          {result.offers ? `, ${result.offers} Angebote` : ""}
          {result.deliveryNotes ? `, ${result.deliveryNotes} Lieferscheine` : ""}
          {result.dunnings ? `, ${result.dunnings} Mahnungen` : ""}.
        </div>
      )}
      {!result && initial && <LastImport run={initial} />}
      <ConfirmDialog
        open={confirming}
        title="Papierkram-Export unveränderlich importieren?"
        confirmLabel="Import starten"
        danger
        facts={
          preview
            ? [
                { label: "Kontakte", value: String(preview.contacts) },
                { label: "Rechnungen", value: String(preview.invoices) },
                { label: "Belege", value: String(preview.expenses) },
                { label: "Zahlungszeilen", value: String(preview.paymentRows) },
                { label: "Angebote", value: String(preview.offers) },
                { label: "Lieferscheine", value: String(preview.deliveryNotes) },
                { label: "Mahnungen", value: String(preview.dunnings) },
                { label: "Zeiteinträge", value: String(preview.times) },
                { label: "Artikel", value: String(preview.articles) },
                { label: "Kontoumsätze", value: String(preview.bankTransactions) },
                { label: "PDFs", value: String(preview.withFile) },
              ]
            : []
        }
        onConfirm={() => void onImport()}
        onClose={() => setConfirming(false)}
      >
        <p>
          Kontakte, Belege, Angebote, Lieferscheine, Mahnungen, PDFs, Zeiteinträge, Artikel und Kontoumsätze werden übernommen bzw. archiviert. Kontoumsätze und
          Auftragsdokumente kommen nicht in den Bankabgleich. Bereits vorhandene Belege, Zeiten und Artikel derselben Quelle bzw. Nummer werden übersprungen
          oder aktualisiert.
        </p>
      </ConfirmDialog>
    </section>
  );
}

function PreviewFacts({ preview }: { preview: Preview }) {
  return (
    <div className="stack" aria-live="polite">
      <div className="progress-facts">
        <div>
          <span className="small muted">Kontakte</span>
          <strong>{preview.contacts}</strong>
        </div>
        <div>
          <span className="small muted">Rechnungen</span>
          <strong>{preview.invoices}</strong>
        </div>
        <div>
          <span className="small muted">Belege</span>
          <strong>{preview.expenses}</strong>
        </div>
        <div>
          <span className="small muted">Zahlungen</span>
          <strong>{preview.paymentRows}</strong>
        </div>
        <div>
          <span className="small muted">Zeiteinträge</span>
          <strong>{preview.times}</strong>
        </div>
        <div>
          <span className="small muted">Artikel</span>
          <strong>{preview.articles}</strong>
        </div>
        <div>
          <span className="small muted">Angebote</span>
          <strong>{preview.offers}</strong>
        </div>
        <div>
          <span className="small muted">Lieferscheine</span>
          <strong>{preview.deliveryNotes}</strong>
        </div>
        <div>
          <span className="small muted">Mahnungen</span>
          <strong>{preview.dunnings}</strong>
        </div>
        <div>
          <span className="small muted">Kontoumsätze</span>
          <strong>{preview.bankTransactions}</strong>
        </div>
        <div>
          <span className="small muted">Bankkonten</span>
          <strong>{preview.bankAccounts}</strong>
        </div>
        <div>
          <span className="small muted">Mit PDF</span>
          <strong>{preview.withFile}</strong>
        </div>
        <div>
          <span className="small muted">Ohne PDF</span>
          <strong>{preview.withoutFile}</strong>
        </div>
      </div>
      <div className="progress-facts">
        <div>
          <span className="small muted">Summe Rechnungen</span>
          <strong>{formatEuro(preview.invoiceGross)}</strong>
        </div>
        <div>
          <span className="small muted">Summe Belege</span>
          <strong>{formatEuro(preview.expenseGross)}</strong>
        </div>
        <div>
          <span className="small muted">Summe Zahlungszeilen</span>
          <strong>{formatEuro(preview.paymentsGross)}</strong>
        </div>
        <div>
          <span className="small muted">Entwürfe ausgelassen</span>
          <strong>{preview.draftsSkipped}</strong>
        </div>
      </div>
      {preview.warnings.length === 0 ? (
        <div className="banner banner-ok" role="status">
          Testlauf ohne Warnungen: CSV-Dateien und PDF-Zuordnungen passen.
        </div>
      ) : null}
      {preview.warnings.map((warning) => (
        <div className="banner banner-info" role="status" key={warning}>
          {warning}
        </div>
      ))}
    </div>
  );
}

function LastImport({ run }: { run: ImportRow }) {
  const analysis = run.progress.papierkramExport;
  return (
    <div className="small muted">
      Letzter Import: {run.status} · {run.progress.imported} übernommen, {run.progress.skipped} übersprungen, {run.progress.files} Dateien
      {analysis
        ? ` · ${analysis.invoices} Rechnungen, ${analysis.expenses} Belege, ${analysis.offers ?? 0} Angebote, ${analysis.deliveryNotes ?? 0} Lieferscheine, ${analysis.dunnings ?? 0} Mahnungen`
        : ""}
      {run.progress.papierkramTimes ? ` · ${run.progress.papierkramTimes.created + run.progress.papierkramTimes.updated} Zeiten` : ""}
      {run.progress.papierkramArticles ? ` · ${run.progress.papierkramArticles.imported} Artikel` : ""} · {formatDateTime(run.finishedAt ?? run.updatedAt)}
      {run.error && <div className="banner banner-danger">{run.error}</div>}
    </div>
  );
}
