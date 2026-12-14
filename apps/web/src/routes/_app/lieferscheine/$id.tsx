import { formatQuantity, parseQuantity } from "@haben/core";
import { MehrAlsOffen, MengenTabelle, mehrAlsOffen, mengeMitEinheit, zusatzFehler } from "./-mengen.tsx";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import {
  DeliveryAddressFields,
  type DeliveryValues,
  deliveryAddressInput,
  deliveryErrors,
  deliveryValues,
} from "../../../components/DeliveryAddressFields.tsx";
import { Field } from "../../../components/Field.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { PdfVorschau } from "../../../components/PdfVorschau.tsx";
import { BillingStatus } from "../../../components/QuoteStatus.tsx";
import { formatDate } from "../../../lib/format.ts";
import { ERSTES_JAHR, LETZTES_JAHR } from "../../../lib/jahre.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useFokusNachSperre } from "../../../lib/use-fokus-nach-sperre.ts";
import { datumFehler, useSubmitCheck } from "../../../lib/use-submit-check.ts";
import reportStyles from "../../../styles/auswertungen.css?url";
import { finalizeDeliveryNoteDraft, getDeliveryNoteDetail, removeDeliveryNote, saveDeliveryNote } from "../../../server/functions/delivery-notes.ts";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import { FreierEntwurf } from "./-freier-entwurf.tsx";
import { LieferscheinKorrigieren } from "./-lieferschein-korrigieren.tsx";

/**
 * Lieferschein zur Auftragsbestätigung (#2479): Entwurf mit Mengen je Position, festgeschrieben mit eigener Nummer. Ohne
 * Bestätigung (#390) trägt der Entwurf Empfänger und Positionen selbst (-freier-entwurf.tsx).
 * Festgeschriebene lassen sich stornieren oder durch eine Korrektur ersetzen (#2711).
 */
export const Route = createFileRoute("/_app/lieferscheine/$id")({
  loader: ({ params }) => getDeliveryNoteDetail({ data: params.id }),
  head: ({ loaderData }) => ({
    meta: [
      {
        title: `${loaderData?.number ? `Lieferschein ${loaderData.number}` : loaderData?.replaces ? "Lieferscheinkorrektur" : "Lieferscheinentwurf"} · Haben`,
      },
    ],
    // Mengentabelle: Karten am Handy und Felder in der Tabelle (.stack-table, .report-table td input)
    links: [{ rel: "stylesheet", href: reportStyles }],
  }),
  component: DeliveryNotePage,
});

type Detail = Awaited<ReturnType<typeof getDeliveryNoteDetail>>;

function DeliveryNotePage() {
  const data = Route.useLoaderData();
  const pdf = `/api/dokument/lieferschein/${data.id}`;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            {data.confirmation ? (
              <>
                <Link to="/auftragsbestaetigungen/$id" params={{ id: data.confirmation.id }}>
                  Auftragsbestätigung {data.confirmation.number}
                </Link>{" "}
                › Lieferschein
              </>
            ) : (
              // Freier Lieferschein ohne Auftragsbestätigung (#390)
              <Link to="/lieferscheine">Lieferscheine</Link>
            )}
          </div>
          <div className="title-with-status">
            {/* Nach dem Festschreiben ersetzt die Seite das Formular; der Fokus geht auf die Überschrift mit der neuen Nummer */}
            <h1 id="lieferschein-titel" tabIndex={-1}>
              {data.number ? `Lieferschein ${data.number}` : data.replaces ? "Lieferscheinkorrektur" : "Lieferscheinentwurf"}
            </h1>
            <BillingStatus
              cancelled={data.status === "final" && data.cancelled !== null}
              replaced={data.status === "final" && data.replacedBy !== null}
              final={data.status === "final"}
            />
          </div>
        </div>
        {data.status === "final" && (
          <div className="actions">
            <a className="btn" href={`${pdf}?download`}>
              PDF herunterladen
            </a>
          </div>
        )}
      </div>
      <div className="grid-main">
        {/* Der Entwurf setzt das PDF bei jedem Speichern neu; der Schlüssel lädt den Rahmen dann neu */}
        {data.status === "draft" && data.frei && !data.contactId && !data.recipient ? (
          <section className="card" aria-label="PDF des Lieferscheins (Entwurf)">
            <p className="muted" style={{ margin: 0 }}>
              Das PDF erscheint, sobald der Entwurf mit Empfänger gespeichert ist.
            </p>
          </section>
        ) : (
          <PdfVorschau key={JSON.stringify(data)} src={pdf} title={`PDF des Lieferscheins ${data.number ?? "(Entwurf)"}`} />
        )}
        <div className="stack">
          {data.status === "draft" ? (
            data.confirmation ? (
              <DraftForm data={data} confirmation={data.confirmation} />
            ) : (
              data.frei && <FreierEntwurf data={data} frei={data.frei} />
            )
          ) : (
            <>
              {data.cancelled && (
                <div className="banner banner-danger" role="status">
                  <Icon name="alert" />
                  <span>
                    Storniert am {formatDate(data.cancelled)}. Der Lieferschein bleibt erhalten
                    {data.confirmation ? "; seine Mengen zählen nicht mehr als geliefert." : "."}
                  </span>
                </div>
              )}
              {data.replacedBy && (
                <div className="banner banner-info" role="status">
                  <Icon name="info" />
                  <span>
                    Ersetzt durch{" "}
                    <Link to="/lieferscheine/$id" params={{ id: data.replacedBy.id }}>
                      Lieferschein {data.replacedBy.number}
                    </Link>
                    .{data.confirmation && " Seine Mengen zählen nicht mehr als geliefert."}
                  </span>
                </div>
              )}
              <section className="card" aria-labelledby="facts-heading">
                <h2 id="facts-heading">Angaben</h2>
                <dl className="facts">
                  {/* Ohne Bestätigung und Kontakt eingetippt (#390) */}
                  <dt>{data.confirmation || data.contactId ? "Kunde" : "Empfänger"}</dt>
                  <dd>{data.customer}</dd>
                  <dt>Datum</dt>
                  <dd>{formatDate(data.issueDate)}</dd>
                  <dt>Lieferdatum</dt>
                  <dd>{formatDate(data.deliveryDate)}</dd>
                  {data.replaces && (
                    <>
                      <dt>Korrektur zu</dt>
                      <dd>
                        <Link to="/lieferscheine/$id" params={{ id: data.replaces.id }}>
                          Lieferschein {data.replaces.number}
                        </Link>
                      </dd>
                    </>
                  )}
                </dl>
                <p className="small muted" style={{ margin: 0 }}>
                  {!data.confirmation
                    ? "Festgeschrieben: Das PDF bleibt unverändert."
                    : data.cancelled || data.replacedBy
                      ? "Das PDF bleibt unverändert. Seine Mengen zählen bei der Auftragsbestätigung nicht mehr als geliefert."
                      : "Festgeschrieben: Das PDF bleibt unverändert. Die Mengen zählen bei der Auftragsbestätigung als geliefert."}
                </p>
              </section>
              {!data.cancelled && !data.replacedBy && <LieferscheinKorrigieren data={data} />}
            </>
          )}
        </div>
      </div>
    </>
  );
}

type Feld = "issueDate" | "deliveryDate" | `q${number}` | `z${number}` | keyof ReturnType<typeof deliveryErrors>;

/** Fehler je Feld des Entwurfs, wie der Server sie prüft */
function entwurfFehler(
  werte: { lines: Detail["lines"]; issueDate: string; deliveryDate: string; parsed: (number | null)[]; zusatz: string[]; delivery: DeliveryValues },
  min: string,
  max: string,
) {
  return Object.fromEntries([
    ["issueDate", datumFehler(werte.issueDate, min, max)],
    ["deliveryDate", datumFehler(werte.deliveryDate, min, max)],
    ...werte.parsed.map((q, i) => [`q${i}`, q === null ? "Menge als Zahl, etwa 2 oder 0,5." : null]),
    // Wie der Server: Positionstext und Zusatztext zusammen höchstens LINE_DETAIL_MAX Zeichen
    ...werte.lines.map((line, i) => [`z${i}`, zusatzFehler(line, werte.zusatz[i] ?? "")]),
    ...Object.entries(deliveryErrors(werte.delivery)),
  ]) as Record<Feld, string | null>;
}

/** Entwurf zur Auftragsbestätigung: Mengen je Position der Bestätigung */
function DraftForm({ data, confirmation }: { data: Detail; confirmation: NonNullable<Detail["confirmation"]> }) {
  const router = useRouter();
  const navigate = useNavigate();
  const save = useServerFn(saveDeliveryNote);
  const remove = useServerFn(removeDeliveryNote);
  const finalize = useServerFn(finalizeDeliveryNoteDraft);
  const { busy, notice, run } = useAction();
  useFokusNachSperre(busy);
  const [issueDate, setIssueDate] = useState(data.issueDate);
  const [deliveryDate, setDeliveryDate] = useState(data.deliveryDate);
  const [note, setNote] = useState(data.note);
  const [mengen, setMengen] = useState(data.lines.map((line) => formatQuantity(line.quantity)));
  // Text je Position und Lieferanschrift wie über die REST-API (#2433), damit beide dasselbe speichern
  const [zusatz, setZusatz] = useState(data.lines.map((line) => line.addedDetail));
  const [delivery, setDelivery] = useState(deliveryValues(data.deliveryAddress, data.lieferanschriften));
  const [confirm, setConfirm] = useState<"delete" | "finalize" | null>(null);
  const min = `${ERSTES_JAHR}-01-01`;
  const max = `${LETZTES_JAHR}-12-31`;
  const parsed = mengen.map(parseQuantity);
  const check = useSubmitCheck<Feld>(entwurfFehler({ lines: data.lines, issueDate, deliveryDate, parsed, zusatz, delivery }, min, max));
  const draft = () => ({
    issueDate,
    deliveryDate,
    note,
    deliveryAddress: deliveryAddressInput(delivery),
    lines: data.lines.map((line, i) => ({ position: line.position, quantity: parsed[i] ?? 0, ...(zusatz[i]?.trim() ? { detail: zusatz[i]!.trim() } : {}) })),
  });

  const onSave = () =>
    check.check() &&
    run(async () => {
      await save({ data: { id: data.id, draft: draft() } });
      await router.invalidate();
    }, "Entwurf gespeichert.");
  const onFinalize = () =>
    run(async () => {
      setConfirm(null);
      await save({ data: { id: data.id, draft: draft() } });
      await finalize({ data: data.id });
      await router.invalidate();
      document.getElementById("lieferschein-titel")?.focus();
    });
  const onDelete = () =>
    run(async () => {
      setConfirm(null);
      await remove({ data: data.id });
      await navigate({ to: "/auftragsbestaetigungen/$id", params: { id: confirmation.id } });
    });

  return (
    <form
      ref={check.form}
      noValidate
      className="card"
      aria-label="Lieferscheinentwurf"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave();
      }}
    >
      <NoticeBanner notice={notice} />
      {data.replaces && (
        <div className="banner banner-info" role="status">
          <Icon name="info" />
          <span>
            Korrektur zu{" "}
            <Link to="/lieferscheine/$id" params={{ id: data.replaces.id }}>
              Lieferschein {data.replaces.number}
            </Link>
            : Beim Festschreiben ersetzt er ihn, seine Mengen zählen dann nicht mehr als geliefert.
          </span>
        </div>
      )}
      <fieldset className="fieldset-plain stack" disabled={busy}>
        <div className="form-grid">
          <Field label="Datum" error={check.error("issueDate")}>
            {(control) => <DatumFeld {...control} min={min} max={max} value={issueDate} onChange={(wert) => setIssueDate(wert)} required />}
          </Field>
          <Field label="Lieferdatum" error={check.error("deliveryDate")}>
            {(control) => <DatumFeld {...control} min={min} max={max} value={deliveryDate} onChange={(wert) => setDeliveryDate(wert)} required />}
          </Field>
        </div>
        <DeliveryAddressFields
          value={delivery}
          onChange={setDelivery}
          customerLand={confirmation.land}
          saved={data.lieferanschriften}
          error={(key) => check.error(key)}
        />
        <MengenTabelle
          lines={data.lines}
          mengen={mengen}
          setMengen={setMengen}
          zusatz={zusatz}
          setZusatz={setZusatz}
          error={(i) => check.error(`q${i}`)}
          zusatzError={(i) => check.error(`z${i}`)}
        />
        <MehrAlsOffen lines={data.lines} mengen={parsed} />
        <Field label="Hinweis auf dem Lieferschein (optional)">
          {(control) => <textarea {...control} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <div className="actions">
          <button type="button" className="btn btn-danger" onClick={() => setConfirm("delete")}>
            Entwurf löschen
          </button>
          <button type="submit" className="btn">
            Entwurf speichern
          </button>
          <button type="button" className="btn btn-primary" onClick={() => check.check() && setConfirm("finalize")}>
            Festschreiben
          </button>
        </div>
      </fieldset>
      <Rueckfragen
        confirm={confirm}
        data={data}
        deliveryDate={deliveryDate}
        mengen={parsed}
        onFinalize={() => void onFinalize()}
        onDelete={() => void onDelete()}
        onClose={() => setConfirm(null)}
      />
    </form>
  );
}

/** Rückfragen vor Festschreiben und Löschen; die vor dem Festschreiben nennt die Mengen, die danach als geliefert zählen */
function Rueckfragen({
  confirm,
  data,
  deliveryDate,
  mengen,
  onFinalize,
  onDelete,
  onClose,
}: {
  confirm: "delete" | "finalize" | null;
  data: Detail;
  deliveryDate: string;
  mengen: (number | null)[];
  onFinalize: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  return (
    <>
      <ConfirmDialog
        open={confirm === "finalize"}
        title="Lieferschein festschreiben?"
        confirmLabel="Festschreiben"
        facts={[
          { label: "Kunde", value: data.customer },
          { label: "Lieferdatum", value: formatDate(deliveryDate) },
          ...data.lines
            .map((line, i) => ({ line, menge: mengen[i] ?? 0 }))
            .filter(({ menge }) => menge > 0)
            .map(({ line, menge }) => ({ label: `${line.position}. ${line.description}`, value: mengeMitEinheit(menge, line.unit) })),
        ]}
        onConfirm={onFinalize}
        onClose={onClose}
      >
        Er bekommt die nächste Nummer und bleibt danach unverändert.{" "}
        {data.replaces ? `Er ersetzt Lieferschein ${data.replaces.number}; dessen Mengen zählen dann nicht mehr.` : "Seine Mengen zählen dann als geliefert."}
        {mehrAlsOffen(data.lines, mengen).length > 0 && " Bei mindestens einer Position ist das mehr als offen."}
      </ConfirmDialog>
      <ConfirmDialog open={confirm === "delete"} title="Entwurf löschen?" confirmLabel="Entwurf löschen" danger onConfirm={onDelete} onClose={onClose}>
        Der Entwurf verschwindet, eine Nummer ist noch nicht vergeben.
      </ConfirmDialog>
    </>
  );
}
