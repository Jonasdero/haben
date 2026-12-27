import { tabTitel } from "../../../lib/tab-titel.ts";
import { formatQuantity, formatQuantityWithUnit, LINE_QUANTITY_MAX, parseQuantity } from "@haben/core";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import {
  DeliveryAddressFields,
  type DeliveryErrors,
  type DeliveryValues,
  deliveryAddressInput,
  deliveryErrors,
  deliveryValues,
} from "../../../components/DeliveryAddressFields.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { LieferscheineAbrechnenKnopf } from "../../../components/LieferscheineAbrechnen.tsx";
import { PdfVorschau } from "../../../components/PdfVorschau.tsx";
import { TeilenKnopf } from "../../../components/Teilen.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { getDeliveryNoteDetail, saveDeliveryNote } from "../../../server/functions/delivery-notes.ts";
import { DeliveryNoteHead, DraftFrame, PREVIEW_INCOMPLETE, useDraftHeader } from "./-entwurf-rahmen.tsx";
import { FreeDraft } from "./-freier-entwurf.tsx";
import { type FinalDeliveryNote, LieferscheinKorrigieren } from "./-lieferschein-korrigieren.tsx";
import { ConfirmedLines, MehrAlsOffen, mehrAlsOffen, zusatzFehler } from "./-mengen.tsx";
import { deliveryNoteTitle } from "./-titel.ts";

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
        title: tabTitel(loaderData ? deliveryNoteTitle(loaderData) : "Lieferschein"),
      },
    ],
  }),
  component: DeliveryNotePage,
});

type Detail = Awaited<ReturnType<typeof getDeliveryNoteDetail>>;

function DeliveryNotePage() {
  const data = Route.useLoaderData();
  // Entwürfe bringen Seitenkopf, Formular und PDF im gemeinsamen Rahmen (-entwurf-rahmen.tsx)
  if (data.status === "draft") {
    return data.confirmation ? (
      <ConfirmationDraft data={data} confirmation={data.confirmation} />
    ) : (
      data.freeChoices && <FreeDraft data={data} choices={data.freeChoices} />
    );
  }
  return (
    <>
      <DeliveryNoteHead
        data={data}
        actions={
          <>
            <a className="btn" href={`/api/dokument/lieferschein/${data.id}?download`}>
              PDF herunterladen
            </a>
            <TeilenKnopf pfade={[`/api/dokument/lieferschein/${data.id}`]} />
            {data.billing?.billable && data.contactId && <LieferscheineAbrechnenKnopf vorauswahl={{ id: data.id, contactId: data.contactId }} />}
          </>
        }
      />
      <div className="grid-main">
        <PdfVorschau src={`/api/dokument/lieferschein/${data.id}`} title={`PDF des Lieferscheins ${data.number}`} />
        <div className="stack">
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
          <Angaben data={data} />
          {!data.cancelled && !data.replacedBy && <LieferscheinKorrigieren data={data} />}
        </div>
      </div>
    </>
  );
}

/** Karte „Angaben“ am festgeschriebenen Lieferschein */
function Angaben({ data }: { data: FinalDeliveryNote }) {
  return (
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
        {data.billedOn && (
          <>
            <dt>Rechnung</dt>
            <dd>
              <Link to="/rechnungen/$id" params={{ id: data.billedOn.id }}>
                {data.billedOn.number ?? "Entwurf"}
              </Link>
            </dd>
          </>
        )}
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
      {data.billing?.reason && !data.billedOn && !data.invoice && !data.cancelled && !data.replacedBy && (
        <p className="small muted" style={{ margin: 0 }}>
          {data.billing.reason}
        </p>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        {!data.confirmation
          ? "Festgeschrieben: Das PDF bleibt unverändert."
          : data.cancelled || data.replacedBy
            ? "Das PDF bleibt unverändert. Seine Mengen zählen bei der Auftragsbestätigung nicht mehr als geliefert."
            : "Festgeschrieben: Das PDF bleibt unverändert. Die Mengen zählen bei der Auftragsbestätigung als geliefert."}
      </p>
    </section>
  );
}

type FieldKey = "issueDate" | "deliveryDate" | `q${number}` | `z${number}` | keyof DeliveryErrors;

/** Menge je Position wie der Server (deliveryNoteDraftSchema): eine Zahl, 0 erlaubt, höchstens LINE_QUANTITY_MAX */
const quantityError = (q: number | null) =>
  q === null ? "Menge als Zahl, etwa 2 oder 0,5." : q > LINE_QUANTITY_MAX ? `Menge darf höchstens ${formatQuantity(LINE_QUANTITY_MAX)} sein.` : null;

/** Fehler je Feld des Entwurfs, wie der Server sie prüft */
function draftErrors(values: { lines: Detail["lines"]; parsed: (number | null)[]; addedDetails: string[]; delivery: DeliveryValues }) {
  return Object.fromEntries([
    ...values.parsed.map((q, i) => [`q${i}`, quantityError(q)]),
    // Wie der Server: Beschreibung und Ergänzung zusammen höchstens LINE_DETAIL_MAX Zeichen
    ...values.lines.map((line, i) => [`z${i}`, zusatzFehler(line, values.addedDetails[i] ?? "")]),
    ...Object.entries(deliveryErrors(values.delivery)),
  ]) as Record<Exclude<FieldKey, "issueDate" | "deliveryDate">, string | null>;
}

/** Entwurf zur Auftragsbestätigung: Mengen je Position der Bestätigung */
function ConfirmationDraft({ data, confirmation }: { data: Detail; confirmation: NonNullable<Detail["confirmation"]> }) {
  const navigate = useNavigate();
  const save = useServerFn(saveDeliveryNote);
  const header = useDraftHeader(data);
  const [quantities, setQuantities] = useState(data.lines.map((line) => formatQuantity(line.quantity)));
  // Text je Position und Lieferanschrift wie über die REST-API (#2433), damit beide dasselbe speichern
  const [addedDetails, setAddedDetails] = useState(data.lines.map((line) => line.addedDetail));
  const [delivery, setDelivery] = useState(deliveryValues(data.deliveryAddress, data.lieferanschriften));
  const parsed = quantities.map(parseQuantity);
  const errors = { ...header.errors, ...draftErrors({ lines: data.lines, parsed, addedDetails, delivery }) };
  const check = useSubmitCheck<FieldKey>(errors);
  const draft = () => ({
    ...header.values(),
    deliveryAddress: deliveryAddressInput(delivery),
    lines: data.lines.map((line, i) => ({
      position: line.position,
      quantity: parsed[i] ?? 0,
      ...(addedDetails[i]?.trim() ? { detail: addedDetails[i]!.trim() } : {}),
    })),
  });
  return (
    <DraftFrame
      data={data}
      header={header}
      check={check}
      inputs={{ header: header.values(), quantities, addedDetails, delivery }}
      save={(basis) => save({ data: { id: data.id, draft: draft(), basis } })}
      preview={Object.values(errors).some((error) => error !== null) ? { missing: PREVIEW_INCOMPLETE } : { draft: draft() }}
      afterDelete={() => navigate({ to: "/auftragsbestaetigungen/$id", params: { id: confirmation.id }, ignoreBlocker: true })}
      contactId={data.customerContactId}
      correctionSuffix=", seine Mengen zählen dann nicht mehr als geliefert"
      deliveryAddress={
        <DeliveryAddressFields
          value={delivery}
          onChange={setDelivery}
          customerLand={confirmation.land}
          saved={data.lieferanschriften}
          error={(key) => check.error(key)}
        />
      }
      lines={
        <>
          <ConfirmedLines
            lines={data.lines}
            mengen={quantities}
            setMengen={setQuantities}
            zusatz={addedDetails}
            setZusatz={setAddedDetails}
            error={(i) => check.error(`q${i}`)}
            zusatzError={(i) => check.error(`z${i}`)}
          />
          <MehrAlsOffen lines={data.lines} mengen={parsed} />
        </>
      }
      // Die Rückfrage nennt die Mengen, die danach als geliefert zählen
      finalizeFacts={[
        { label: "Kunde", value: data.customer },
        { label: "Lieferdatum", value: formatDate(header.deliveryDate) },
        ...data.lines
          .map((line, i) => ({ line, quantity: parsed[i] ?? 0 }))
          .filter(({ quantity }) => quantity > 0)
          .map(({ line, quantity }) => ({ label: `${line.position}. ${line.description}`, value: formatQuantityWithUnit(quantity, line.unit) })),
      ]}
      finalizeText={
        <>
          {data.replaces ? `Er ersetzt Lieferschein ${data.replaces.number}; dessen Mengen zählen dann nicht mehr.` : "Seine Mengen zählen dann als geliefert."}
          {mehrAlsOffen(data.lines, parsed).length > 0 && " Bei mindestens einer Position ist das mehr als offen."}
        </>
      }
    />
  );
}
