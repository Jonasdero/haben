import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { ORDER_KINDS, ORDER_STATUSES } from "../../../components/archiv/OrderDocuments.tsx";
import { FilePicker } from "../../../components/FilePicker.tsx";
import { orderSourceName } from "../../../lib/auftraege.ts";
import { errorMessage, formatDate, formatDateTime } from "../../../lib/format.ts";
import { getOrderDocument, uploadOrderPdf } from "../../../server/functions/archive.ts";
import styles from "../../../styles/archiv.css?url";
import { Field } from "../../../components/Field.tsx";
import { nachPruefung } from "../../../lib/felder-pruefen.ts";
import { FormDialog } from "../../../components/FormDialog.tsx";
import { type HistoryEntry, HistoryList, outcomeStatus } from "../../../components/HistoryList.tsx";

export const Route = createFileRoute("/_app/archiv/auftrag/$id")({
  loader: ({ params }) => getOrderDocument({ data: { id: params.id } }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.document.number || "Auftragsdokument"} · Archiv · Haben` }],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  component: OrderDocumentPage,
});

function OrderDocumentPage() {
  const { document, files, attempts } = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/archiv" search={{ ansicht: "auftraege", jahr: Number(document.date.slice(0, 4)) }}>
              Archiv
            </Link>{" "}
            › {ORDER_KINDS[document.kind]} aus {document.sourceName}
          </div>
          <h1>{document.number || "Auftragsdokument"}</h1>
        </div>
      </div>
      <p className="banner banner-info">Unveränderliche Archivkopie ohne Buchungswirkung. Kein bearbeitbarer Haben-Entwurf.</p>
      <div className="grid-main">
        <OrderFiles files={files} id={document.id} />
        <OrderFacts document={document} />
      </div>
      {attempts.length > 0 && (
        <section className="card" aria-labelledby="abrufprotokoll">
          <h2 id="abrufprotokoll">PDF-Abrufprotokoll</h2>
          {/* Wie jeder Verlauf (DESIGN.md, Verlauf): der neueste Versuch oben, der Rohzustand im Dialog */}
          <HistoryList entries={[...attempts].reverse().map(abrufEintrag)} noun="Versuche" title="PDF-Abrufprotokoll" />
        </section>
      )}
    </>
  );
}

function OrderPdfUpload({ id }: { id: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fileVersion, setFileVersion] = useState(0);
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = event.currentTarget;
    try {
      await uploadOrderPdf({ data: new FormData(form) });
      form.reset();
      setFileVersion((value) => value + 1);
      await router.invalidate();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form noValidate onSubmit={nachPruefung(upload)} className="stack">
      <input type="hidden" name="id" value={id} />
      <fieldset className="fieldset-plain" disabled={busy}>
        <Field label="Original-PDF ergänzen">
          {(control) => <FilePicker {...control} key={fileVersion} name="file" accept="application/pdf,.pdf" required />}
        </Field>
      </fieldset>
      <button type="submit" className="btn btn-secondary" disabled={busy}>
        {busy ? "Wird gespeichert …" : "PDF anhängen"}
      </button>
      <p className="small muted">Bestehende Dateien und Quelldaten bleiben erhalten.</p>
      {error && (
        <p role="alert" className="banner banner-danger">
          {error}
        </p>
      )}
    </form>
  );
}

type OrderDetail = Awaited<ReturnType<typeof getOrderDocument>>;

function OrderFiles({ files, id }: { files: OrderDetail["files"]; id: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const file = files.find((f) => f.id === selected) ?? files[0];
  return (
    <section className="card stack" aria-label="Dateien">
      {files.length > 1 && (
        <Field label="Datei auswählen">
          {(control) => (
            <select {...control} value={file?.id} onChange={(event) => setSelected(event.target.value)}>
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.filename}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {file ? (
        <>
          <iframe className="doc-preview" src={`/api/archiv/auftragsdatei/${file.id}#view=Fit`} title={file.filename} />
          <a className="btn btn-secondary" href={`/api/archiv/auftragsdatei/${file.id}?download`}>
            PDF herunterladen
          </a>
          <p className="small muted archive-fingerprint">
            {file.origin === "manuell"
              ? "Manuell nachgereicht"
              : file.origin === "import"
                ? "Geprüftes Original übernommen"
                : `Aus ${orderSourceName(file.origin)} abgerufen`}{" "}
            am {formatDateTime(file.createdAt)} · SHA-256 {file.sha256}
          </p>
        </>
      ) : (
        <p className="banner banner-info">PDF noch nicht übernommen. Das Original-PDF kann unten nachgereicht werden.</p>
      )}
      <OrderPdfUpload id={id} />
    </section>
  );
}

function OrderFacts({ document }: { document: OrderDetail["document"] }) {
  const positions = document.positions;
  const relations = document.relatedObjects;
  return (
    <section className="card stack" aria-label="Angaben">
      <dl className="facts">
        <dt>Datum</dt>
        <dd>{formatDate(document.date)}</dd>
        <dt>Kontakt</dt>
        <dd>{document.contactName || "–"}</dd>
        <dt>Status bei Archivierung</dt>
        <dd>{ORDER_STATUSES[document.status] ?? document.status}</dd>
        <dt>Quell-ID</dt>
        <dd>{document.sourceExternalId}</dd>
        <dt>Archiviert am</dt>
        <dd>{formatDateTime(document.createdAt)}</dd>
      </dl>
      <h2>Positionen aus {document.sourceName}</h2>
      {positions.length ? (
        <ol>
          {positions.map((position, i) => (
            <li key={String(position.id ?? i)}>
              {String(position.name ?? "Position")} {position.quantity != null ? `· Menge ${String(position.quantity)}` : ""}
              {position.text ? <p className="small">{String(position.text)}</p> : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">Keine Positionen geliefert.</p>
      )}
      {/* Nachweis auf einer Nachweisseite: offen unter eigener Überschrift (#355) */}
      {relations !== "[]" && (
        <>
          <h2>Verknüpfungen aus {document.sourceName}</h2>
          <pre className="archive-proof">{relations}</pre>
        </>
      )}
    </section>
  );
}

type Abrufversuch = OrderDetail["attempts"][number];

/** Ein Versuch, das PDF abzurufen, als Zeile im Verlauf: Ausgang und Zeitpunkt rechts, eine Meldung darunter */
function abrufEintrag(attempt: Abrufversuch): HistoryEntry {
  return {
    id: attempt.id,
    title: <Abrufzustand attempt={attempt} />,
    facts: [`Buchhaltungsversion ${attempt.bookkeepingVersion}`],
    error: attempt.error ? { message: attempt.error } : undefined,
    status: outcomeStatus(!attempt.error, attempt.createdAt),
  };
}

/**
 * Titel einer Zeile im Abrufprotokoll: öffnet den Rohzustand vorher und nachher im Dialog. Name und Titel nennen den
 * Zeitpunkt, denn alle Versuche eines Kontos tragen dieselbe Buchhaltungsversion.
 */
function Abrufzustand({ attempt }: { attempt: Abrufversuch }) {
  const [offen, setOffen] = useState(false);
  const titel = `PDF-Abruf vom ${formatDateTime(attempt.createdAt)}`;
  return (
    <>
      <button type="button" className="link-button" aria-haspopup="dialog" onClick={() => setOffen(true)}>
        {titel}
      </button>
      <FormDialog open={offen} title={titel} onClose={() => setOffen(false)}>
        <form noValidate method="dialog" className="stack">
          <p className="small muted verlauf-dialog-kopf">Buchhaltungsversion {attempt.bookkeepingVersion}</p>
          {attempt.error && <p className="small verlauf-dialog-fehler">{attempt.error}</p>}
          <pre className="archive-proof">{attempt.states}</pre>
          <div className="actions">
            <button type="submit" className="btn">
              Schließen
            </button>
          </div>
        </form>
      </FormDialog>
    </>
  );
}
