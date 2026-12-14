import { computeInvoiceTotals, formatCurrency, type PriceMode } from "@haben/core";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useRef, useState } from "react";
import { z } from "zod";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { savedAsChoice } from "../../../components/ContactCombobox.tsx";
import { NewContactDialog } from "../../../components/NewContactDialog.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { newLine } from "../../../components/RecurringLines.tsx";
import { useAbschnitte } from "../../../components/use-abschnitte.ts";
import { parseLine, positionenFehler } from "../../../lib/editor-lines.ts";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useFokusNachSperre } from "../../../lib/use-fokus-nach-sperre.ts";
import { datumFehler, useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { finalizeOrderConfirmation, getNewOrderConfirmation } from "../../../server/functions/order-confirmations.ts";
import {
  CONFIRMATION_ABSCHNITT_ID,
  CONFIRMATION_FELDER,
  CONFIRMATION_FORM_ID,
  ConfirmationAbschnitte,
  ConfirmationDetails,
  ConfirmationLines,
  MAX_ISSUE_DATE,
  MIN_ISSUE_DATE,
  QuotePositions,
} from "./-bestaetigung-karten.tsx";

export const Route = createFileRoute("/_app/auftragsbestaetigungen/neu")({
  validateSearch: z.object({ angebot: z.uuid().optional() }),
  loaderDeps: ({ search }) => ({ angebot: search.angebot }),
  loader: ({ deps }) => getNewOrderConfirmation({ data: deps.angebot ?? null }),
  head: () => ({ meta: [{ title: "Neue Auftragsbestätigung · Haben" }] }),
  component: OrderConfirmationPage,
});

export type NewConfirmation = Awaited<ReturnType<typeof getNewOrderConfirmation>>;

function OrderConfirmationPage() {
  const data = Route.useLoaderData();
  return <ConfirmationForm key={data.quote?.id ?? "direkt"} data={data} />;
}

/** Je geöffnetem Formular ein Schlüssel; getRandomValues funktioniert auch auf lokalen HTTP-Installationen. */
function newRequestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Felder der direkten Bestätigung; beim Formular zum Angebot bleiben sie ungenutzt */
function useDirectFields(direct: NewConfirmation["direct"]) {
  const [contactId, setContactId] = useState("");
  const [newName, setNewName] = useState<string | null>(null);
  const [newContact, setNewContact] = useState<ReturnType<typeof savedAsChoice> | null>(null);
  const [serviceFrom, setServiceFrom] = useState("");
  const [serviceTo, setServiceTo] = useState("");
  const [orderNumber, setOrderNumber] = useState("");
  const [priceMode, setPriceMode] = useState<PriceMode>("netto");
  const [intro, setIntro] = useState(direct?.texts.kopf ?? "");
  const [note, setNote] = useState(direct?.texts.fuss ?? "");
  const [lines, setLines] = useState(() => [newLine(undefined)]);
  const special = direct?.kleinunternehmer ?? false;
  const parsed = lines.map((line) => parseLine(special ? { ...line, taxRate: 0 } : line));
  const contacts = direct?.contacts ?? [];
  const allContacts = newContact && !contacts.some((contact) => contact.id === newContact.id) ? [...contacts, newContact] : contacts;
  return {
    contactId,
    setContactId,
    newName,
    setNewName,
    setNewContact,
    allContacts,
    serviceFrom,
    setServiceFrom,
    serviceTo,
    setServiceTo,
    orderNumber,
    setOrderNumber,
    priceMode,
    setPriceMode,
    intro,
    setIntro,
    note,
    setNote,
    lines,
    setLines,
    special,
    parsed,
  };
}

type DirectFields = ReturnType<typeof useDirectFields>;

function directInput(fields: DirectFields, issueDate: string) {
  return {
    contactId: fields.contactId,
    issueDate,
    serviceFrom: fields.serviceFrom || null,
    serviceTo: fields.serviceTo || null,
    buyerOrderReference: fields.orderNumber,
    priceMode: fields.priceMode,
    intro: fields.intro,
    note: fields.note,
    lines: fields.parsed.map(({ valid: _valid, kind: _kind, discountError: _error, ...line }) => line),
  };
}

function useConfirmation(data: NewConfirmation) {
  const navigate = Route.useNavigate();
  const finalize = useServerFn(finalizeOrderConfirmation);
  const { busy, notice, run: runAction } = useAction();
  const { direct, quote } = data;
  const abschnitte = useAbschnitte({ ids: CONFIRMATION_ABSCHNITT_ID, felder: CONFIRMATION_FELDER, formId: CONFIRMATION_FORM_ID, busy, runAction });
  // Nach dem Neuladen der Kundenauswahl bleibt der Schlüssel für einen erneuten Schreibversuch gleich.
  const requestId = useRef<string | null>(null);
  const fields = useDirectFields(direct);
  const [issueDate, setIssueDate] = useState(data.issueDate);
  const [confirming, setConfirming] = useState(false);
  // Aus dem Angebot frühestens am Tag der Annahme, wie der Server prüft
  const minDate = quote?.decidedOn ?? MIN_ISSUE_DATE;
  const { contactId, serviceFrom, serviceTo, lines } = fields;
  const fehler: Record<string, string | null> = {
    contact: direct && !contactId ? "Kunde fehlt." : null,
    date: datumFehler(issueDate, minDate, MAX_ISSUE_DATE),
    serviceTo: serviceFrom && serviceTo && serviceFrom > serviceTo ? "Leistung bis darf nicht vor Leistung von liegen." : null,
    ...(direct ? positionenFehler(lines) : {}),
  };
  const check = useSubmitCheck<string>(fehler);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    abschnitte.vorPruefung(fehler);
    if (check.check()) setConfirming(true);
  }

  function save() {
    const input = quote ? { quoteId: quote.id, issueDate } : directInput(fields, issueDate);
    void abschnitte.run(async () => {
      requestId.current ??= newRequestId();
      const confirmation = await finalize({ data: { requestId: requestId.current, input, selection: quote?.selection } });
      await navigate({ to: "/auftragsbestaetigungen", search: { suche: confirmation.number } });
    });
  }

  return {
    ...fields,
    busy,
    notice,
    direct,
    quote,
    issueDate,
    setIssueDate,
    minDate,
    check,
    submit,
    save,
    confirming,
    setConfirming,
    abschnitt: abschnitte.abschnitt,
  };
}

export type ConfirmationFormState = ReturnType<typeof useConfirmation>;

function ConfirmationForm({ data }: { data: NewConfirmation }) {
  const form = useConfirmation(data);
  const { busy, quote, direct, check, notice } = form;
  useFokusNachSperre(busy);
  const buyer = quote?.customer ?? form.allContacts.find((contact) => contact.id === form.contactId)?.name ?? "";
  const total = quote?.gross ?? computeInvoiceTotals(form.parsed, form.priceMode).gross;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/auftragsbestaetigungen")}</div>
          <h1>Neue Auftragsbestätigung</h1>
        </div>
        {/* Wie im Rechnungseditor oben statt unter dem Formular (DESIGN.md, Beleg-Editoren) */}
        <div className="actions editor-actions">
          {quote ? (
            <Link to="/angebote/$id" params={{ id: quote.id }} className="btn">
              Abbrechen
            </Link>
          ) : (
            <Link to="/auftragsbestaetigungen" className="btn">
              Abbrechen
            </Link>
          )}
          <button type="submit" form={CONFIRMATION_FORM_ID} className="btn btn-primary" disabled={busy}>
            Festschreiben
          </button>
        </div>
      </div>
      <NoticeBanner notice={notice} />
      <form ref={check.form} id={CONFIRMATION_FORM_ID} className="stack" onSubmit={form.submit} noValidate>
        <fieldset className="stack fieldset-plain" disabled={busy}>
          <ConfirmationDetails form={form} />
          {quote && <QuotePositions quote={quote} />}
          {direct && <ConfirmationLines form={form} direct={direct} />}
          {direct && <ConfirmationAbschnitte form={form} />}
        </fieldset>
      </form>
      <ConfirmDialog
        open={form.confirming}
        title="Auftragsbestätigung festschreiben?"
        confirmLabel="Festschreiben"
        onClose={() => form.setConfirming(false)}
        onConfirm={form.save}
        facts={[
          { label: "Kunde", value: buyer },
          { label: "Brutto", value: formatCurrency(total, quote?.currency ?? "EUR"), strong: true },
        ]}
      >
        {quote && quote.existing.length > 0 && (
          <div className="banner banner-warn" role="status">
            Zu diesem Angebot gibt es schon die Auftragsbestätigung{quote.existing.length > 1 ? "en" : ""}{" "}
            {quote.existing.map((confirmation) => confirmation.number).join(", ")}. Festschreiben legt eine weitere an.
          </div>
        )}
        <p>Haben vergibt eine Bestätigungsnummer und speichert das PDF dauerhaft.</p>
      </ConfirmDialog>
      <NewContactDialog
        rolle="kunde"
        name={form.newName}
        onClose={() => form.setNewName(null)}
        onPickExisting={form.setContactId}
        onSaved={(contact) => {
          form.setNewContact(savedAsChoice(contact));
          form.setContactId(contact.id);
        }}
      />
    </>
  );
}
